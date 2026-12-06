# ml/ — a model of you

Fine-tuning Maia-2 on one player's chess.com games, so the app can tell habits from slips.
The plan, in pictures: the "A Model of You" explainer artifact.

## Run it (on the Mac: uses the Apple GPU automatically)

```bash
cd ml
python3.12 -m venv .venv && source .venv/bin/activate      # maia2 supports Python 3.10–3.12
pip install -r requirements.txt
export CHESSCOM_CONTACT="you@example.com"                 # optional; chess.com asks API clients to identify themselves

python fetch_games.py mic7aelro       # download / refresh the archive      -> data/mic7aelro/raw/
python stats.py mic7aelro             # games and positions per time control
python build_dataset.py mic7aelro     # positions + your moves, split by date -> data/mic7aelro/dataset.jsonl
python finetune.py mic7aelro          # "you" vectors on Maia-2 blitz; prints Maia-2 vs you on your newest games
python finetune.py mic7aelro --mode top                   # also retrain the transformer + heads (needs more games)
python predict.py mic7aelro "<FEN>" --rating 1300         # what would you play here?
```

Everything under `data/` and `maia2_models/` is gitignored.

## How it works

| File | Does |
|------|------|
| `games.py` | `fetch()` the chess.com archive, `load()` it as parsed games (your colour, ratings, result), `my_positions()` every position where it was your move |
| `build_dataset.py` | One row per position you moved in (FEN, your move, both ratings, result, clock). Drops moves made with < 10 s left. Splits **by game date** per time class: newest 15% test, the 10% before that validation, rest train |
| `personal.py` | `PersonalMaia`: Maia-2's forward pass with a learned "you" vector (one per time class) added to the mover's rating embedding. At zero it *is* Maia-2 (checked on every run) |
| `finetune.py` | `--mode vector` trains only those vectors (256 numbers); `--mode top` also the transformer and heads (the CNN trunk stays frozen, BatchNorm untouched). Early stopping on validation, then one look at the test games |
| `predict.py` | Maia-2 vs. you, top moves for one position |

The score that matters is **top-1 on your newest games, compared with plain Maia-2**: how often the model's first guess is the move you actually played.
