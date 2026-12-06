# ml/ — a model of you

Fine-tuning Maia-2 on one player's chess.com games so the app can tell habits from slips.
The plan, in pictures: the "A Model of You" explainer artifact.

```bash
cd ml
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
export CHESSCOM_CONTACT="you@example.com"   # optional, chess.com asks API clients to identify themselves
python fetch_games.py mic7aelro             # download / refresh the archive -> data/mic7aelro/raw/ (gitignored)
python stats.py mic7aelro                   # games and positions per time control, and whether there are enough
```

`games.py` holds the shared pieces: `fetch()`, `load()` (parsed games with your colour, ratings and result)
and `my_positions()` (every position where it was your move, with the move you played and your clock).

Next: `build_dataset.py` (positions → Maia-2 tensors, split by date), `finetune.py`, `evaluate.py`, `export_onnx.py`.
