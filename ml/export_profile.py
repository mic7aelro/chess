"""Publish a trained model of you to the backend: the "you" vectors (and their test scores) as JSON.

    python export_profile.py mic7aelro      # data/mic7aelro/personal-vector-blitz.pt -> backend/models/personal/mic7aelro.json

Only vector-mode models export this way (they are Maia-2 plus 128 numbers per time class); the
backend downloads Maia-2's public weights itself.
"""
import json
import sys
from datetime import date
from pathlib import Path

import torch

from games import DATA

OUT = Path(__file__).resolve().parent.parent / "backend" / "models" / "personal"


def main(user: str, path: str | None = None) -> None:
    src = Path(path) if path else DATA / user.lower() / "personal-vector-blitz.pt"
    saved = torch.load(src, map_location="cpu")
    if saved["mode"] != "vector":
        raise SystemExit("Only vector-mode models can be exported to the backend.")
    you = saved["state"]["you"]
    test = {k: {m: round(v, 4) for m, v in s.items()} for k, s in saved["test"].items()}
    base = {k: {m: round(v, 4) for m, v in s.items()} for k, s in saved["baseline_test"].items()}
    profile = {
        "user": user.lower(), "base": saved["base"], "classes": saved["classes"], "trained": date.today().isoformat(),
        "test": {"model": test, "maia2": base},
        "you": [[round(x, 6) for x in row] for row in you.tolist()],
    }
    OUT.mkdir(parents=True, exist_ok=True)
    dest = OUT / f"{user.lower()}.json"
    dest.write_text(json.dumps(profile, indent=1) + "\n")
    t, b = test["all"], base["all"]
    print(f"wrote {dest.relative_to(OUT.parent.parent.parent)}  (top-1 on newest games: Maia-2 {b['top1']:.1%} -> you {t['top1']:.1%})")


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        raise SystemExit(__doc__)
    main(*sys.argv[1:])
