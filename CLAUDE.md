# mic7aelr/chess ♟️

*A Chess.com-style Game Review System*

---

## Overview

Mercury is a chess game analysis tool that analyses games move-by-move using Stockfish, classifies every move, calculates accuracy, detects openings via the Lichess API, and delivers a clean interactive review interface.

---

## Tech Stack

| Layer    | Technology |
|----------|------------|
| Frontend | Next.js 16, React 19, TypeScript, Tailwind CSS 4, zustand, react-chessboard, chess.js, lucide-react |
| Backend  | Python 3.12+, FastAPI 0.115, Uvicorn, python-chess, Motor (async MongoDB), python-dotenv, requests |
| Database | MongoDB Atlas — `chess` DB with `folders`, `games`, `analyses`, `repertoire` collections |
| Engine   | Stockfish 19 WebAssembly in the browser (Web Workers, `public/stockfish`); server Stockfish via python-chess as fallback |
| Openings | Lichess Explorer API (Masters + general DB, optional `LICHESS_TOKEN`) |
| Desktop  | Tauri 2 (`desktop/`): the frontend's static export in a window; library in SQLite via `rusqlite` |
| Hosting  | Vercel (frontend) · Railway (backend) · desktop app built locally (`npm run build` in `desktop/`) |

---

## Project Structure

```
chess/
├── backend/
│   ├── main.py                  # FastAPI app, CORS, router registration
│   ├── db.py                    # Motor/MongoDB client (lazy singleton)
│   ├── requirements.txt
│   ├── routers/
│   │   ├── analysis.py          # /api/analysis/ — batch, streaming SSE, background jobs, eval, best-move, opening
│   │   ├── personal.py, coach.py # /api/personal (habit model) · /api/coach (GPT-6 Luna move explanations)
│   │   └── library.py           # /library/ — folders + games CRUD
│   └── services/
│       ├── engine.py            # Stockfish pool, live analysis, review pipeline
│       └── classify.py          # Classification, sacrifice detection, accuracy (mirrors frontend/src/lib/analysis/classify.ts)
├── scripts/                    # setup-local.sh (once) + local.sh: run everything locally with the AI tools
│   └── vision/                 # retrain the board-recognition square classifier (see its README)
├── ml/                         # Model of you: Maia-2 fine-tuned on your chess.com games (see ml/README.md)
│   ├── games.py                 # fetch / load the chess.com archive, positions where it was your move
│   ├── fetch_games.py, stats.py # download the archive; count games and positions per time control
│   ├── build_dataset.py         # positions you moved in → dataset.jsonl, split by game date (train / val / test)
│   ├── personal.py              # PersonalMaia: Maia-2 + a learned "you" vector per time class on the mover's Elo embedding
│   ├── finetune.py, predict.py  # train (vector / top modes, early stopping) and score vs Maia-2; query one position
│   └── data/, maia2_models/     # archives, dataset, checkpoints, Maia-2 weights (gitignored). Python 3.12
├── desktop/                     # Tauri 2 app (macOS first): package.json has the Tauri CLI
│   └── src-tauri/               # Cargo.toml, tauri.conf.json, src/lib.rs (commands), src/library.rs (SQLite store + tests)
├── docs/
│   ├── TODO.md                  # Roadmap and backlog
│   ├── FRONTEND_SPEC.md
│   ├── commands.md              # Slash command reference
│   └── move-classifications.md  # Full classification logic
├── frontend/
│   ├── src/
│   │   ├── app/
│   │   │   ├── page.tsx         # App shell: rail / mobile tabs, view switch, keyboard shortcuts
│   │   │   ├── layout.tsx
│   │   │   └── globals.css      # Design tokens + primitives (.btn, .card, .field, .segmented, .move-cell)
│   │   ├── store/               # zustand: review.ts (game, cursor, side line, review run), play.ts, live.ts
│   │   ├── views/               # ReviewBoard / ReviewPanel, PlayView, TrainView, GamesPanel (board + panel per view)
│   │   ├── components/
│   │   │   ├── Board.tsx        # react-chessboard wrapper: highlights, arrows, classification badge
│   │   │   ├── BoardArea.tsx    # Player strips + eval bar + board + nav, sized by ResizeObserver
│   │   │   ├── EngineLines.tsx  # Live engine lines (click a line to play it as a side line)
│   │   │   ├── EvalGraph.tsx    # Hand-rolled SVG eval graph, scrub/click to navigate
│   │   │   ├── MoveList.tsx     # Move list with inline side line
│   │   │   ├── ReviewSummary.tsx# Accuracy, played-like rating, classification counts
│   │   │   ├── LibraryPanel.tsx # Folder/game browser (lite listing, analysis fetched on open)
│   │   │   ├── SaveDialog.tsx, Dialog.tsx, EvalBar.tsx, RepertoirePanel.tsx, Toast.tsx
│   │   ├── lib/
│   │   │   ├── api.ts           # SSE client (review + live), engine/opening/tablebase calls
│   │   │   ├── chess.ts         # FEN/SAN helpers, eval formatting, classification labels
│   │   │   ├── sources.ts       # Browser-side fetches: Lichess broadcast (World Championship), chess.com archives
│   │   │   ├── analysis/        # classify.ts (+ .test.ts, vitest) — port of backend classify.py
│   │   │   ├── vision/          # screenshot → position: detect.ts (find the board), model.ts + weights.json (square CNN), position.ts (FEN, orientation, validation)
│   │   │   └── engine/          # uci.ts (Stockfish worker), engines.ts (review pool, live/play), review.ts, live.ts, book.ts, assets.ts
│   │   │   └── library.ts       # Library + repertoire endpoints
│   │   └── types/
│   │       └── index.ts         # Shared TypeScript interfaces
│   └── package.json
└── .claude/
    └── commands/                # Slash commands: /commit /push /bump /deploy /review /analyse-perf /pr
```

---

## Features (built)

- **Full game review** — paste PGN → SSE streaming analysis with progress bar
- **Move classification** — Book, Brilliant, Great, Best, Excellent, Good, Inaccuracy, Mistake, Miss, Blunder
- **Win-probability model** — `P(win) = 1 / (1 + 10^(−cp/400))` — mirrors Chess.com approach
- **Brilliant detection** — SEE-verified piece sacrifice (≥ 200cp net) that is the engine's move, in an undecided position (see docs/move-classifications.md)
- **Great detection** — only viable resource; WP gap to second-best > 25%; contested position
- **Miss detection** — had ≥ 85% WP, dropped below 75%, lost ≥ 20% WP
- **Accuracy score** — lichess AccuracyPercent (win%-based, volatility-weighted + harmonic mean), book moves excluded
- **Elo estimation** — interpolated across fixed breakpoints from accuracy %
- **Opening detection** — Lichess Masters → Lichess general DB fallback; book moves marked, excluded from accuracy; theory ends at the first move that loses ≥ 6% win probability, even if it's in the database
- **SSE streaming** — `/api/analysis/stream` streams progress events then final result
- **Stockfish 19 on the device** — reviews, live lines and play run in the browser (WASM workers): Lite (2 MB, bundled, default) or full strength (99 MB from unpkg, cached in Cache Storage). The review pool is cores−2 single-thread workers (3 max for full). Falls back to the server endpoints only if the engine can't load
- **Reviews survive the phone going to the background** — `lib/engine/background.ts`: Wake Lock while a review runs; every searched position saved to localStorage (`pending-review`) so a review resumes where it stopped, also after iOS reloads the tab (`resumeReview` on mount); when the page is hidden on a touch device it hands the game to the server (`POST /api/analysis/jobs`, a text/plain beacon with a client-chosen id) and on return polls `GET /jobs/{id}` — whichever finishes first wins, the other is cancelled; workers that don't answer 8 s after return are restarted
- **Habits vs slips (model of you)** — `ml/` fine-tunes Maia-2 on your chess.com games (a learned 128-number "you" vector per time class on the mover's Elo embedding); `ml/export_profile.py` writes it to `backend/models/personal/<user>.json`. A **local tool** (not in the Railway image): `scripts/setup-local.sh` installs torch + maia2 (`--no-deps`: its pyzstd pin breaks on Python 3.13+) and downloads Maia-2's weights into `ml/maia2_models` (shared with training); `scripts/local.sh` runs backend + frontend. The backend (`services/personal.py`, `/api/personal/{user}/moves`, Apple GPU when present) returns how likely you were to play each move; without torch it reports unavailable. In reviews of your own blitz/rapid games (remembered chess.com username), each mistake is tagged **Habit** (your model's top pick or ≥ 25%) or **Slip**, and the summary counts them (`lib/personal.ts`)
- **Explain (GPT-6 Luna)** — `services/coach.py`, `/api/coach/explain`: python-chess replays the best and played lines into verified facts (captures, checks, material, evals, habit) and GPT-6 Luna (Responses API, reasoning effort low, `store=False`) writes 2–4 sentences from those facts only; cached per position+move. Needs `OPENAI_API_KEY` in `backend/.env`; without it `/api/coach/status` reports unavailable and the Explain button stays hidden (`lib/coach.ts`). Railway has no key, so the desktop app (built against Railway) asks the local backend on :8000 first for Explain and the habit model (`lib/aiServer.ts`), re-checks on focus, and says to run `scripts/local.sh` when neither has it
- **Server engine (fallback)** — `/api/analysis/stream`, `GET /api/analysis/live?fen=`, `/api/analysis/best-move`; `GET /api/analysis/book?fen=` tells in-browser reviews whether a position is still theory (uses `LICHESS_TOKEN`; the browser falls back to Lichess masters, and offline there is no book)
- **Tablebase probe** — `/api/analysis/tablebase` proxies Lichess Syzygy (≤7 pieces); shown inline with DTM/DTZ
- **Move explanations + lines** — each reviewed move keeps the engine's best two lines (`top_lines`) and the played move's continuation (`played_line`); the verdict shows a plain-language explanation built only from those lines (`lib/analysis/explain.ts`: material won/lost vs the best line, mates, what the better move achieves — material claims must agree with the eval) and clickable Best / Played / Also lines
- **Side lines** — drag pieces, click an engine line, or "Best: …" on a mistake to branch; Esc to return
- **Live engine** — one SSE stream per position (debounced 90 ms, aborted on navigation)
- **Installable, works offline (PWA)** — `app/manifest.ts`, icons in `public/icons` + `app/icon.svg` / `app/apple-icon.png`, hand-written service worker `public/sw.js` (registered in production only by `components/ServiceWorker.tsx`; dev unregisters it). Caches the page, every `/_next/static` asset and the Lite engine; reviews, play and live lines work offline, the library, Games tab and opening book need a connection. Bump `VERSION` in sw.js to drop old caches. Safe areas: read insets only through `--safe-top/right/bottom/left` (globals.css; asymmetric on iPhone Duo) and `--tabbar-h`; the shell pads top/sides, the tab bar the bottom. On the iPhone Duo the home-screen app never gets its status strip (checked in the iOS Simulator; `viewport-fit=cover` doesn't change it): cover 382×678 of 466 (84 pt column on the right), open landscape 867×669 of 951, open portrait 669×869 of 951 (strip at the bottom, status bar inside the top inset). iOS paints the page background there; no page setting fills it, so use the area you get: `--panel-w` goes down to 300 px and the board column pads less below lg so the open screen's board is ≈ 440 pt, and on phones (< 768) `BoardArea` caps the board by the height visible above the tab bar so strips and controls stay on screen (folded landscape is only 466 pt tall)
- **Library** — save/load games with folder organisation. `lib/library.ts` is one `LibraryStore` interface with two stores: the website's on the server (`libraryServer.ts` → MongoDB Atlas), the desktop app's on the computer (`libraryLocal.ts` → Tauri commands → SQLite). The Library's … menu (`components/LibraryActions.tsx`, `lib/libraryTransfer.ts`) exports every game as one PGN or a JSON backup (folders, games with analyses, repertoire), restores a backup without duplicating, and in the desktop app copies the website's library over. Repertoire suggestions from saved games run in the browser (`suggestFromGames`)
- **Desktop app** — `desktop/` (Tauri 2): `DESKTOP=1 next build` makes a static export (`output: 'export'`, no `headers()`) that the app loads; no service worker there (`isDesktop()` in `lib/desktop.ts`). Library in `library.db` in the app data folder (`~/Library/Application Support/com.mic7aelr.chess/` on macOS); schema and upsert rules in `desktop/src-tauri/src/library.rs` mirror `backend/routers/library.py` — change both together. "Copy games from the website" reads the server through the Rust side (`server_get`, limited to the backend's `/library/` and `/repertoire` URLs), so it needs no CORS; the backend also allows the app's origins (`tauri://localhost`, `http://tauri.localhost`) for the other API calls (book, tablebase). `npm run dev` / `npm run build` in `desktop/` (needs `frontend/node_modules`; build makes `.app` + `.dmg` in `src-tauri/target/release/bundle/`); `cargo test` in `desktop/src-tauri`
- **Free play mode** — play from start position, then hit Review to analyse
- **Attacking trainer (Train tab)** — `views/TrainView.tsx`: Black repertoire lines for the Sicilian Dragon, the King's Indian and the anti-Sicilian / London / Trompowsky sidelines (`lib/trainerLines.ts`, every move checked against the Lichess masters DB), each with a plan and idea chips; one click adds a line to the Black repertoire (stops where your repertoire already plays something else) or spars from its end against a style bot. Plan and next pieces: `docs/ATTACKING_TRAINER_PLAN.md`
- **Style bots (Tal / Kasparov)** — Play's Opponent picker. Stockfish at full strength, MultiPV 5–6; per level (`STYLE_LEVELS`) a search depth, a margin below the best move, noise and a chance of a loose move, calibrated against Play's Stockfish levels by `frontend/scripts/calibrateBots.calib.ts` (native Stockfish on node budgets; `npx vitest run --config scripts/vitest.calib.config.ts`, env `BOTS`/`LEVELS`/`GAMES`; the measured strength is shown next to the picker, `STYLE_STRENGTH`). `lib/styleBots.ts` picks among moves within that margin, with bonuses from `lib/attack.ts` (checks, king-zone pressure, pawn storms, SEE-confirmed sacrifices; queen trades penalised). Inspired-by styles, not models of the players. Play also starts from any FEN (`usePlay.spar`) and reviews from your side
- **Missed attacks** — `lib/missedAttacks.ts`: a mistake where the review's best move (`top_lines[0]`) was attacking by `lib/attack.ts` and the move played wasn't, or a good/excellent move that let a forced mate go. Flame note on the move (click to play the line), per-side count in the summary (click to jump)
- **Attack drills (Train → Attack drills)** — `views/AttackDrills.tsx`, `lib/drills.ts`: find-the-attacking-move drills from your own missed attacks (scans the last 40 saved reviews plus the one on screen; your side = chess.com name or "You") and Lichess puzzles with attacking themes (`/api/puzzle/next`, straight from the browser; As Black by default). Leitner spaced repetition in localStorage (`attack-drills`). Game drills accept another attacking move if Stockfish rates it within 50 cp (`lib/engine/drillCheck.ts`); puzzles accept any mate when the answer mates
- **Coach (Train → Coach)** — `views/CoachView.tsx`, `lib/coachReport.ts` (pure, tested), `lib/coachLog.ts`: every finished review of one of your games (side = chess.com name or "You") is summarized into localStorage (`coach-games`, 200 max; ReviewPanel's `useCoachLog`, again when habit tags arrive); "Add my saved games" reads the last 40 library games (read-only). Over your last 30 games: Work on next (ranked suggestions: drills due, weakest phase, blunders, missed attacks / wins, habits, an opening you go wrong in → its Train line; nothing claimed under 5 games), a report (accuracy trend, accuracy by phase, per-game counts, habits vs slips, openings) and your costliest moves with filters, the board, rule-based text, Explain (`CoachNote`) and Open in Review
- **Puzzle Ladder (Train → Puzzles)** — `views/PuzzleLadder.tsx`, `lib/lichessPuzzles.ts`: survival-style run of Lichess puzzles that get harder one at a time (8 each from the easiest…harder bands, ≈ 650→1830, then the hardest band climbing), one wrong move = a miss, 3 misses end it. Puzzles come from `/api/puzzle/batch/mix?nb=20&difficulty=` (CORS-open, no token; batch items have no fen, so the position is the end of `game.pgn`); all Lichess requests go through one queue (`lichessGet`). Lichess rate-limits the puzzle API per IP (a burst of a few dozen requests is enough): after a 429 nothing is sent for max(60 s, Retry-After), kept in localStorage (`lichess-blocked-until`); the ladder shows a countdown, and mid-run it waits and carries on. Best 10 runs on this device (`puzzle-ladder-runs`); the summary lists missed puzzles to replay, and they join the attack-drill deck. The solve flow (`lib/puzzleSolver.ts`, `usePuzzleSolver`) is shared with Attack drills. Premoves: while the opponent's reply is on its way (`replying`), you can drag or click your next move; the piece is shown on its target square over a blue highlight (`Board`'s `premove` prop), played as soon as the reply lands (the reply takes `REPLY_DELAY` = 600 ms, long enough to premove; a drag that ends after the reply is played at once) and judged like any other move; right-click or a click elsewhere cancels it. **Practice** (Puzzles → Practice, `views/PuzzlePractice.tsx`): any Lichess theme (`THEME_GROUPS`) at one of the five difficulties, 20 fetched at a time (`PuzzleQueue`), a wrong move means look again; theme and difficulty kept in localStorage
- **World Championship 2026** — Games view loads Gukesh–Sindarov live from the Lichess broadcast (`WORLD_CHAMPIONSHIP.tourId` in `lib/sources.ts`), shows the match score, polls every 60 s while a game is live; one click reviews a game
- **Chess.com import** — Games view fetches a player's monthly archives from the chess.com public API (CORS-enabled, straight from the browser); username remembered in localStorage, board oriented to the player's colour
- **Position from a picture** — paste (⌘V anywhere on the Review tab while the import card shows), drop or pick a screenshot or diagram. `lib/vision` reads it entirely in the browser, so it works offline and in the desktop app:
  1. `detect.ts` finds the board: the 14 inner grid lines whose light/dark step alternates square by square. It does a coarse search on a ≤ 300 px copy, then refines at full size, and ignores frames, coordinates and the app around the board.
  2. Each square goes as a 32×32 crop to a small CNN. `model.ts` is a hand-written forward pass. `weights.json` is int8, about 55 KB, loaded as a lazy chunk and prefetched when a service worker runs. It is trained on synthetic boards from 39 Lichess piece sets; see `scripts/vision/README.md`.
  3. `decide` keeps one king per colour and no pawns on the edge rows. `guessBlackAtBottom` reads the orientation from where the pawns and kings are.
  4. `components/PositionFromImage.tsx` shows the crop beside an editable board: low-confidence squares are outlined, and you can flip the orientation and set side to move and castling. `position.ts` `problems()` explains illegal positions in plain words. Analyse calls `openPgn(fen, { flipped })`.
  Fixtures with expected FENs are in `lib/vision/__fixtures__`. In the desktop app the window has `dragDropEnabled: false` (`tauri.conf.json`) so drops reach the page; nothing uses Tauri's own drag-drop events.
- **Auto-open finished chess.com games** — `lib/autoOpen.ts` (mounted in `page.tsx`): chess.com has no webhooks, so while the site is visible it polls the remembered player's current month (`fetchRecentGames`; the current month's URL gets `?t=` per 15 s, `monthFetchUrl`, because chess.com's Cloudflare copy can be minutes old and `no-cache` only revalidates against it): immediately on returning to the tab/app, every 15 s for 3 min, then every 60 s. A game newer than `chesscom-last-seen:<user>` (and < 2 h old) opens and starts its review; during play, a drill or another review it shows a toast with a Review button instead. First run only records a baseline. Toggle in the Chess.com tab (`chesscom-auto-open`, on by default)
- **Chess.com games in the library** — `lib/saveGames.ts`: games opened from the Games view or by auto-open carry a `source` (`{ kind: 'chesscom', url, own }`, in `store/review.ts`, also kept in the pending review). A reviewed chess.com game gets a one-click "Add to library" in the review header; your own games (`own`: the remembered player played it) are saved automatically when their review finishes (toggle `chesscom-auto-save`, on by default). Both go in a "Chess.com" folder. `POST /library/games` with `sourceUrl` is idempotent: an existing entry with that URL (or a PGN whose `[Link]` header is that URL) gets the new analysis instead of a duplicate

---

## Backend: Key Implementation Details

### In-browser engine (`frontend/src/lib/engine`)
- `REVIEW_DEPTH = 18`, MultiPV 2, `ucinewgame` per position (deterministic), same pipeline as `analyse_game`
- Classification lives in `lib/analysis/classify.ts`; change it together with `backend/services/classify.py` and both test suites (`npm test`, `python -m unittest discover -s tests`)
- Engine choice persisted in `store/engine.ts` (`engine-settings` in localStorage), picked from the engine-lines header
- Play's strength levels: `lib/engine/strength.ts` (`PLAY_STRENGTH`, mirrored by `_SKILL_CONFIG` in `backend/services/engine.py`): Skill Level + think time, no UCI_Elo (UCI_Elo 1500 lost to Skill 3); each level beats the one below ~90% in engine matches

### Server engine (`services/engine.py`, fallback)
- `ANALYSIS_DEPTH = 18` — batch review depth; every position searched in parallel on `ENGINE_WORKERS` single-thread engines, hash cleared per position (deterministic)
- `ENGINE_THREADS` (default cpus−1, max 12) — live-analysis threads, and the default for `ENGINE_WORKERS`
- `ENGINE_HASH_MB = 256` (live engine), `WORKER_HASH_MB = 64` (per batch worker) — safe defaults; raise in backend/.env
- Async python-chess engines; disconnecting from `/stream` cancels the review

### Classification thresholds (WP loss)
| Classification | Threshold |
|----------------|-----------|
| Best | < 0.8% |
| Excellent | 0.8–2.5% |
| Good | 2.5–6% |
| Inaccuracy | 6–12% |
| Mistake | 12–22% |
| Blunder | ≥ 22% |

### Opening detection
- Tries Lichess Masters first, then general Lichess DB
- Persistent `requests.Session` with optional `LICHESS_TOKEN` auth
- Capped at ply 20 (move 10)

### MongoDB schema
- `folders` — `{ name, createdAt }`
- `games` — `{ name, pgn, white, black, date, savedAt, folderId?, analysisId? }`
- `analyses` — `{ result, analyzedAt }` (heavy JSON stored separately from game doc)

---

## Frontend: Key Implementation Details

### State (zustand, `src/store/`)
| Store | Holds |
|-------|-------|
| `useReview` | `view`, `result`, `pgn`, `reviewId`, `cursor` (0 = start, i = after move i), `branch`/`branchIdx` (side line), review run status |
| `usePlay` | play-vs-engine phase, colour, level, frames, engine thinking |
| `useLive` | live engine output for the position on screen (`useLiveEngine(fen)` drives it) |

Components subscribe with `useShallow` selectors so a new engine depth re-renders only the eval bar and lines.

### Views
- `review` — analysis board / import → review report, eval graph, moves, side lines
- `play` — play Stockfish, then send the game to review
- `games` — World Championship match + chess.com import (board keeps showing the current review)
- `library` — saved games (board keeps showing the current review)
- `repertoire` — opening repertoire builder and drills

### API base URL
Set via `NEXT_PUBLIC_API_URL` env var (falls back to `http://localhost:8000`).

---

## Environment Variables

### Backend (Railway)
| Var | Description |
|-----|-------------|
| `MONGODB_URI` | MongoDB Atlas connection string |
| `CORS_ORIGINS` | `https://chess.mic7aelr.com` |
| `PORT` | `8000` — must match Railway public networking port |
| `LICHESS_TOKEN` | Optional — higher Lichess API rate limits |
| `ENGINE_THREADS` | `2` — tune to Railway vCPU count (also the default batch worker count) |
| `ENGINE_HASH_MB` | Optional — live engine hash, default 256 |
| `OPENAI_API_KEY` | Local `backend/.env` only — enables the Explain button (GPT-6 Luna); `COACH_MODEL` / `COACH_EFFORT` override `gpt-6-luna` / `low` |
| `MAIA2_DIR` | Local, optional — Maia-2 weights for the habit model (default `ml/maia2_models`); `PERSONAL_THREADS` caps CPU threads |

### Frontend (Vercel)
| Var | Description |
|-----|-------------|
| `NEXT_PUBLIC_API_URL` | Railway backend URL |

### Deployment
- Backend: Railway, Dockerfile builder (`python:3.12-slim` + apt stockfish), auto-deploys on merge to `main`
- Frontend: Vercel, auto-deploys on merge to `main`
- Desktop app: built locally (needs Rust): `cd frontend && npm ci`, then `cd ../desktop && npm ci && npm run build` (the build runs `next build` in `frontend/` with `DESKTOP=1`). Unsigned, so open it the first time with right-click → Open
- Live at: `https://chess.mic7aelr.com`
- Backend URL: `https://chess-production-5b01.up.railway.app`

---

## Slash Commands

See `docs/commands.md` for full reference.

| Command | What it does |
|---------|-------------|
| `/commit` | Stage and commit, no push |
| `/push` | Commit if needed, then push to current branch (never main) |
| `/bump patch\|minor\|major` | Create next version branch from current `vX.Y.Z` |
| `/deploy` | Run deployment readiness checklist |
| `/review` | Pre-push diff review with go/no-go verdict |
| `/analyse-perf` | Audit frontend + backend for real performance issues |
| `/pr` | Push branch and open PR into main |
