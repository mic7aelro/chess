"""Turn a player's games into training examples, split by date.

    python build_dataset.py mic7aelro                  # blitz + rapid -> data/mic7aelro/dataset.jsonl
    python build_dataset.py mic7aelro --classes rapid

One row per position where it was the player's move: the position (FEN, as played), the move (UCI),
both ratings at the time, the result from the player's side, time class, ply and clock.
Encoding for the network (mirroring Black's positions, rating bands) happens at training time,
with Maia-2's own helpers, so this file stays readable.

Split per time class by game date, never by position: the newest games are the test set, the ones
just before them the validation set (for early stopping), the rest training. Positions from one game
never land in two splits.
"""
from __future__ import annotations

import argparse
import json
from collections import Counter

from games import DATA, load, my_positions

RESULT = {"win": 1, "draw": 0, "loss": -1}


def build(user: str, classes: list[str], test_frac: float, val_frac: float, min_clock: float) -> None:
    games = [g for g in load(user) if g.time_class in classes]
    if not games:
        raise SystemExit(f"No {'/'.join(classes)} games for {user}. Run: python fetch_games.py {user}")

    rows = []
    for tc in classes:
        gs = [g for g in games if g.time_class == tc]          # oldest first
        n = len(gs)
        n_test = max(1, round(n * test_frac))
        n_val = max(1, round(n * val_frac))
        for i, g in enumerate(gs):
            split = "test" if i >= n - n_test else "val" if i >= n - n_test - n_val else "train"
            for p in my_positions(g):
                if p.clock is not None and p.clock < min_clock:
                    continue                                    # panic moves say little about style
                rows.append({
                    "fen": p.fen, "move": p.move, "ply": p.ply, "clock": p.clock,
                    "my_rating": g.my_rating, "opp_rating": g.opp_rating,
                    "result": RESULT[g.result], "time_class": tc,
                    "game": g.url, "end": g.end.isoformat(), "split": split,
                })

    out = DATA / user.lower() / "dataset.jsonl"
    with out.open("w") as f:
        for r in rows:
            f.write(json.dumps(r) + "\n")

    counts = Counter((r["time_class"], r["split"]) for r in rows)
    print(f"{len(rows)} positions -> {out.relative_to(DATA.parent)}")
    for tc in classes:
        first_test = min((r["end"] for r in rows if r["time_class"] == tc and r["split"] == "test"), default="")
        print(f"  {tc:<6} train {counts[tc, 'train']:>5}   val {counts[tc, 'val']:>4}   test {counts[tc, 'test']:>4}"
              f"   (test = games from {first_test[:10]} on)")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("user")
    ap.add_argument("--classes", default="blitz,rapid", help="time classes to include (comma-separated)")
    ap.add_argument("--test-frac", type=float, default=0.15, help="newest share of games held out for testing")
    ap.add_argument("--val-frac", type=float, default=0.10, help="share of games before those, for early stopping")
    ap.add_argument("--min-clock", type=float, default=10, help="drop moves made with less than this many seconds left")
    a = ap.parse_args()
    build(a.user, a.classes.split(","), a.test_frac, a.val_frac, a.min_clock)
