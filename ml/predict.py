"""What would you play here? Plain Maia-2 next to the model of you, for one position.

    python predict.py mic7aelro "r1bqkbnr/pppp1ppp/8/4p3/2BnP3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4" --rating 1300
"""
import argparse

import chess
import torch

from games import DATA
from personal import PersonalMaia, device_auto, load_base, move_probs


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("user")
    ap.add_argument("fen")
    ap.add_argument("--rating", type=int, required=True, help="your rating")
    ap.add_argument("--opp", type=int, help="opponent's rating (default: yours)")
    ap.add_argument("--tc", choices=["blitz", "rapid"], default="blitz")
    ap.add_argument("--model", help="saved model (default: data/<user>/personal-vector-blitz.pt)")
    a = ap.parse_args()

    path = a.model or DATA / a.user.lower() / "personal-vector-blitz.pt"
    saved = torch.load(path, map_location="cpu")
    device = device_auto()
    model = PersonalMaia(load_base(saved["base"], device)).to(device)
    if saved["mode"] == "vector":
        model.you.weight.data.copy_(saved["state"]["you"].to(device))
    else:
        model.load_state_dict(saved["state"])

    board = chess.Board(a.fen)
    san = lambda uci: board.san(chess.Move.from_uci(uci))
    opp = a.opp or a.rating
    base = move_probs(model, a.fen, a.rating, opp, a.tc, device, personal=False)
    you = move_probs(model, a.fen, a.rating, opp, a.tc, device)
    print(f"{'Maia-2 at ' + str(a.rating):<22}{'You (' + a.tc + ')':<22}")
    for (bm, bp), (ym, yp) in zip(base, you):
        print(f"{san(bm):<8}{bp:>6.1%}        {san(ym):<8}{yp:>6.1%}")


if __name__ == "__main__":
    main()
