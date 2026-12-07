"""Maia-2 plus a model of one player.

Maia-2 tells the network who is moving through an embedding of the mover's rating band. A personal
model adds a learned "you" vector to that embedding (one per time class), so the network reads the
position as "a player of this rating, who is specifically you". At zero it is exactly Maia-2, which
makes the comparison honest: everything the personal model gains, it learned from your games.

Modes:
  vector  only the "you" vectors train (128 numbers per time class); the network is frozen
  top     the vectors plus the transformer and output heads train; the CNN trunk stays frozen
"""
from __future__ import annotations

import shutil
from pathlib import Path

import chess
import torch
from torch import nn

from maia2 import model as maia_model
from maia2.utils import board_to_tensor, create_elo_dict, get_all_possible_moves, map_to_category, mirror_move

CLASSES = ["blitz", "rapid"]
ALL_MOVES = get_all_possible_moves()
MOVE_INDEX = {m: i for i, m in enumerate(ALL_MOVES)}
ELO_DICT = create_elo_dict()


def device_auto() -> torch.device:
    if torch.backends.mps.is_available():
        return torch.device("mps")        # Apple silicon GPU
    if torch.cuda.is_available():
        return torch.device("cuda")
    return torch.device("cpu")


MAIA2_DIR = Path(__file__).resolve().parent / "maia2_models"      # shared with the backend (services/personal.py)


def load_base(kind: str, device: torch.device, root: Path = MAIA2_DIR) -> nn.Module:
    """Maia-2's released blitz or rapid weights (downloaded once from Google Drive by the maia2 package).
    The architecture config ships in backend/maia2_config.yaml, so only the weights are downloaded."""
    root.mkdir(parents=True, exist_ok=True)
    if not (root / "config.yaml").exists():
        shutil.copy(Path(__file__).resolve().parent.parent / "backend" / "maia2_config.yaml", root / "config.yaml")
    return maia_model.from_pretrained(type=kind, device=str(device), save_root=str(root))


def encode(fen: str, my_rating: int, opp_rating: int, move: str | None = None):
    """The tensors Maia-2 expects. Black's positions are mirrored so the side to move is always White."""
    board = chess.Board(fen)
    black = board.turn == chess.BLACK
    if black:
        board = board.mirror()
    legal = torch.zeros(len(ALL_MOVES), dtype=torch.bool)
    legal[[MOVE_INDEX[m.uci()] for m in board.legal_moves]] = True
    label = MOVE_INDEX[mirror_move(move) if black else move] if move else -1
    return (board_to_tensor(board), map_to_category(my_rating, ELO_DICT), map_to_category(opp_rating, ELO_DICT),
            legal, label, black)


def encode_rows(rows: list[dict]) -> dict[str, torch.Tensor]:
    enc = [encode(r["fen"], r["my_rating"], r["opp_rating"], r["move"]) for r in rows]
    return {
        "boards": torch.stack([e[0] for e in enc]),
        "elo_self": torch.tensor([e[1] for e in enc]),
        "elo_oppo": torch.tensor([e[2] for e in enc]),
        "legal": torch.stack([e[3] for e in enc]),
        "label": torch.tensor([e[4] for e in enc]),
        "tc": torch.tensor([CLASSES.index(r["time_class"]) for r in rows]),
        "value": torch.tensor([float(r["result"]) for r in rows]),
    }


class PersonalMaia(nn.Module):
    def __init__(self, base: nn.Module):
        super().__init__()
        self.base = base
        self.you = nn.Embedding(len(CLASSES), base.elo_embedding.embedding_dim)
        nn.init.zeros_(self.you.weight)

    def forward(self, boards, elo_self, elo_oppo, tc):
        """Maia-2's forward pass (maia2/main.py MAIA2Model.forward), with the "you" vector added to the mover's rating embedding."""
        m = self.base
        b = boards.size(0)
        x = m.chess_cnn(boards.view(b, m.cfg.input_channels, 8, 8))
        x = m.to_patch_embedding(x.view(b, x.size(1), 64)) + m.pos_embedding
        x = m.dropout(x)
        e_self = m.elo_embedding(elo_self) + self.you(tc)
        e_oppo = m.elo_embedding(elo_oppo)
        x = m.transformer(x, torch.cat((e_self, e_oppo), dim=1)).mean(dim=1)
        x = m.last_ln(x)
        policy = m.fc_1(x)
        value = m.fc_3(m.dropout(torch.relu(m.fc_3_1(x)))).squeeze(dim=-1)
        return policy, value

    def set_mode(self, mode: str) -> list[nn.Parameter]:
        """Freeze everything except what `mode` trains; returns the trainable parameters."""
        for p in self.base.parameters():
            p.requires_grad = False
        train = [self.you.weight]
        if mode == "top":
            m = self.base
            for mod in (m.to_patch_embedding, m.transformer, m.last_ln, m.fc_1, m.fc_3_1, m.fc_3):
                for p in mod.parameters():
                    p.requires_grad = True
                    train.append(p)
            m.pos_embedding.requires_grad = True
            train.append(m.pos_embedding)
        elif mode != "vector":
            raise ValueError(f"unknown mode {mode!r}")
        return train


def masked_log_probs(policy: torch.Tensor, legal: torch.Tensor) -> torch.Tensor:
    return policy.masked_fill(~legal, float("-inf")).log_softmax(dim=-1)


def move_probs(model: PersonalMaia, fen: str, my_rating: int, opp_rating: int, time_class: str, device, top: int = 5,
               personal: bool = True) -> list[tuple[str, float]]:
    """The likeliest moves in a position, as played moves (UCI, un-mirrored)."""
    board_t, es, eo, legal, _, black = encode(fen, my_rating, opp_rating)
    tc = torch.tensor([CLASSES.index(time_class)], device=device)
    model.eval()
    with torch.no_grad():
        saved = model.you.weight.data.clone()
        if not personal:
            model.you.weight.data.zero_()
        policy, _ = model(board_t[None].to(device), torch.tensor([es], device=device), torch.tensor([eo], device=device), tc)
        model.you.weight.data.copy_(saved)
    probs = masked_log_probs(policy, legal[None].to(device)).exp()[0]
    best = probs.topk(min(top, int(legal.sum()))).indices.tolist()
    out = []
    for i in best:
        uci = mirror_move(ALL_MOVES[i]) if black else ALL_MOVES[i]
        out.append((uci, probs[i].item()))
    return out
