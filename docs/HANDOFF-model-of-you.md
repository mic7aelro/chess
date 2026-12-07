# Handoff: model of you, habits, Explain (branch `claude/trusting-feynman-mpcejx`)

Picked up from a cloud session. Everything below is committed on this branch; production (`main`, Railway, Vercel) is untouched by it and **this is a local tool** (not planned for deploy).

## What exists
- **Model of you** (`ml/`): Maia-2 (MIT, CSSLab) fine-tuned on mic7aelro's chess.com games by learning a 128-number "you" vector per time class (blitz, rapid) added to the mover's Elo embedding; the network stays frozen. `fetch_games.py` → `stats.py` → `build_dataset.py` (split by game date) → `finetune.py` → `export_profile.py` (→ `backend/models/personal/mic7aelro.json`). `predict.py` for one position.
  - Result on the newest games (never trained on): top-1 move match 52.5% → 55.0% overall; blitz 51.2% → 54.6%, rapid 55.2% → 55.8% (top-3 82.6% → 86.2%); log loss 1.470 → 1.323. Trained on 207 blitz + 92 rapid games (9,546 positions) on 2026-12-06.
  - Not enough games yet for `--mode top` (retrain top layers) or separate blitz/rapid models; retrain monthly.
- **Habit / Slip tags** in reviews of your own blitz/rapid games: backend `/api/personal/{user}/moves` (`services/personal.py`), frontend `lib/personal.ts`. Habit = your model's top pick or ≥ 25%. Summary card counts habits vs slips.
- **Explain button** (GPT-6 Luna via OpenAI Responses API, `services/coach.py`, `/api/coach/explain`, `lib/coach.ts`): python-chess replays Stockfish's best and played lines into verified facts; the model only rewords them (2–4 sentences). Needs `OPENAI_API_KEY` in `backend/.env`.
- **Local run**: `./scripts/setup-local.sh` once, then `./scripts/local.sh` (backend :8000 + frontend :3000). Habit model runs on the Apple GPU (MPS) if present. Not yet run on macOS itself.
- Also on this branch earlier: mobile fixes (reviews survive backgrounding via `/api/analysis/jobs`, no scroll jump, move type + accuracy by the board), larger desktop board, auto-open finished chess.com games. Some of these merged in PRs #33/#34.

## Open next steps (in the order suggested)
1. **Sharper explanations**: add to the facts in `services/coach.py` what each move in the lines *attacks* (e.g. "4...Qg5 attacks the knight on e5 and the pawn on g2"), not only captures. Today GPT-6 Luna is accurate but flat.
2. **"Your habits" drill deck**: collect positions where a mistake was tagged Habit into the Repertoire drills (spaced repetition).
3. **Fact-check guard** (optional): TypeSafe Jev yes/no "does this explanation claim anything the facts don't support?" before showing it; and Jev choice questions to label mistake types for pattern summaries.
4. **Later**: separate blitz/rapid models once there are a few hundred games of each; `--base rapid` experiment; the searchless model reuses the same `ml/` pipeline.

## Notes
- Python ≥ 3.10. maia2 is installed with `--no-deps` (its pinned pyzstd breaks on 3.13+); real deps are in `backend/requirements-local.txt`.
- The OpenAI key saved in the cloud session lives only in that cloud environment; locally it goes in `backend/.env` (gitignored).
- The explainer page "A Model of You" (claude.ai artifact) describes the plan with the real numbers.
