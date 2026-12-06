"""A model of one player: Maia-2 plus that player's learned "you" vectors (trained in ml/, see ml/README.md).

Maia-2's weights are public (MIT) and downloaded into MAIA2_DIR at image build time; what is personal is
just 128 numbers per time class, committed in models/personal/<username>.json. Torch and maia2 are
optional: without them (or without the weights) the model reports itself unavailable and the app
simply shows no habit labels.

The forward pass and the encoding mirror ml/personal.py, which the vectors were trained with.
"""
from __future__ import annotations

import json
import logging
import os
import threading
from functools import lru_cache
from pathlib import Path

import chess

log = logging.getLogger("personal")

MODELS = Path(__file__).resolve().parent.parent / "models" / "personal"
MAIA2_DIR = os.environ.get("MAIA2_DIR", str(Path(__file__).resolve().parent.parent / "maia2_models"))
THREADS = int(os.environ.get("PERSONAL_THREADS", "2"))
MAX_POSITIONS = 300

_lock = threading.Lock()
_base_cache: dict[str, object] = {}


def _username_ok(user: str) -> bool:
    return 3 <= len(user) <= 25 and all(c.isalnum() or c in "_-" for c in user)


@lru_cache(maxsize=16)
def profile(user: str) -> dict | None:
    """The trained vectors and their test scores, or None when there is no model for this player."""
    user = user.lower()
    if not _username_ok(user):
        return None
    path = MODELS / f"{user}.json"
    return json.loads(path.read_text()) if path.exists() else None


def _base(kind: str):
    """Maia-2's released weights (blitz or rapid), loaded once. Raises if torch / maia2 / weights are missing."""
    with _lock:
        if kind not in _base_cache:
            import torch
            from maia2 import model as maia_model

            torch.set_num_threads(THREADS)
            m = maia_model.from_pretrained(type=kind, device="cpu", save_root=MAIA2_DIR)
            m.eval()
            _base_cache[kind] = m
        return _base_cache[kind]


def available(user: str) -> bool:
    p = profile(user)
    if not p:
        return False
    try:
        _base(p["base"])
        return True
    except Exception as exc:  # torch / maia2 not installed, or weights not downloaded
        log.warning("personal model unavailable: %s", exc)
        return False


def _forward(base, you, boards, elo_self, elo_oppo):
    """Maia-2's forward pass (maia2/main.py MAIA2Model.forward) with `you` added to the mover's rating embedding."""
    import torch

    b = boards.size(0)
    x = base.chess_cnn(boards.view(b, base.cfg.input_channels, 8, 8))
    x = base.to_patch_embedding(x.view(b, x.size(1), 64)) + base.pos_embedding
    e_self = base.elo_embedding(elo_self) + you
    e_oppo = base.elo_embedding(elo_oppo)
    x = base.transformer(x, torch.cat((e_self, e_oppo), dim=1)).mean(dim=1)
    return base.fc_1(base.last_ln(x))


def predict(user: str, positions: list[dict], top: int = 3) -> list[dict]:
    """For each position ({fen, move, my_rating, opp_rating, time_class}): how likely this player was to play
    `move`, where it ranked, and the moves the model expected. Moves are UCI as played."""
    import torch
    from maia2.utils import board_to_tensor, create_elo_dict, get_all_possible_moves, map_to_category, mirror_move

    p = profile(user)
    if not p:
        raise LookupError(user)
    base = _base(p["base"])
    all_moves = get_all_possible_moves()
    index = {m: i for i, m in enumerate(all_moves)}
    elo_dict = create_elo_dict()

    boards, es, eo, legal, played, flips, yous = [], [], [], [], [], [], []
    for pos in positions[:MAX_POSITIONS]:
        board = chess.Board(pos["fen"])
        black = board.turn == chess.BLACK
        if black:
            board = board.mirror()
        mask = torch.zeros(len(all_moves), dtype=torch.bool)
        mask[[index[m.uci()] for m in board.legal_moves]] = True
        move = pos["move"]
        boards.append(board_to_tensor(board))
        es.append(map_to_category(pos["my_rating"], elo_dict))
        eo.append(map_to_category(pos["opp_rating"], elo_dict))
        legal.append(mask)
        played.append(index[mirror_move(move) if black else move])
        flips.append(black)
        tc = pos.get("time_class", "blitz")
        yous.append(p["you"][p["classes"].index(tc) if tc in p["classes"] else 0])

    with torch.no_grad():
        logits = _forward(base, torch.tensor(yous), torch.stack(boards), torch.tensor(es), torch.tensor(eo))
        probs = logits.masked_fill(~torch.stack(legal), float("-inf")).softmax(dim=-1)

    out = []
    for i, black in enumerate(flips):
        row = probs[i]
        p_played = row[played[i]].item()
        rank = int((row > p_played).sum().item()) + 1
        best = row.topk(top).indices.tolist()
        out.append({
            "p_played": round(p_played, 4),
            "rank": rank,
            "top": [{"uci": mirror_move(all_moves[j]) if black else all_moves[j], "p": round(row[j].item(), 4)} for j in best],
        })
    return out
