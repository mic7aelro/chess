# Attacking trainer: style bots, a Tal/Kasparov coach, a Black repertoire

Design for discussion (2026-12-06). Builds on the model-of-you work in `ml/` and `services/personal.py`.

## 1. Bots that play like famous players

**What Maia can and can't do.** Maia-1 is nine networks, one per rating band (1100–1900). They play like *a typical player of that rating*, not like a particular person. Maia-2 is one network that takes the mover's rating as an input. Its bands top out at "2000+". So a "Tal bot" means fine-tuning on Tal's games, and even then it is "a strong player with Tal's habits", not Tal at 2700 strength.

**What we already have.** `ml/personal.py` (`PersonalMaia --mode vector`) learns a 128-number style vector on top of frozen Maia-2. On your 300 games it lifted move-match from 52.5% to 55.0%. The same pipeline works for any player:

| Needed | Work |
|---|---|
| A PGN loader | `games.py`/`build_dataset.py` read chess.com archives today. Add `load_pgn(path, player)` that keeps only that player's moves |
| A time class | Classical games train on the **rapid** base, rated as "2000+" |
| Training | Tal has ~2,500 games and ~100k positions where he moved. Vector mode runs in minutes on the Mac's GPU; `--mode top` (more style, more risk of overfitting) takes ~1 h |
| Serving | `/api/personal/{player}/moves` already serves any profile in `backend/models/personal/`. A bot just samples from the top moves. **Local only** (torch), like the habit model. Running in the browser via ONNX is possible later (~90 MB of weights) |

**Where the games come from.** Moves of published games are generally treated as facts. Annotated collections and curated databases may carry rights. **You supply the PGNs**, for example downloaded from a site whose terms allow it or exported from your own database. They stay under gitignored `ml/data/` with comments stripped and are never committed. Only the 128-number vector is committed. No scraping.

**Cheaper fallback that ships today, in the browser:** a **style bot**. Stockfish runs MultiPV 5. Among moves within a margin of the best, it picks with a bonus for:
- checks
- moves into the enemy king's zone
- captures near the king
- pawn storms
- sacrifices whose eval holds

The margin sets the strength: at a tight margin it plays sound attacking moves, and at a wide one it takes Tal-style risks. Personalities like "Tal" (wide margin, big sacrifice bonus) and "Kasparov" (tight margin, initiative and king-zone bonus) are tuning presets, not imitations.

## 2. Attacking coach / trainer

1. **Model games.** Step through annotated attacking classics (Tal, Kasparov, and Black wins in your openings) with short notes on the plan: which pieces join the attack, and when the sacrifice comes.
2. **Find the attacking move.** Drills built from those games: positions just before a sacrifice or a decisive king attack. Stockfish checks that your answer keeps the eval, so a sound alternative also counts. Spaced repetition, like the Repertoire drills.
3. **Sparring.** Start from a chosen position in your repertoire (say Najdorf, move 12) against the style bot, then review the game.
4. **Missed attacks in your own reviews.** The review already stores `top_lines`, Miss and Brilliant. A "Missed attack" flag would mark positions where the best move was a check, a king-zone move or a sacrifice and you played quietly. It counts them per game in the summary, which shows over time whether you are getting sharper.

## 3. Repertoire, honestly

**The Sicilian and the King's Indian are already among the most aggressive choices there are.** Kasparov's Black repertoire *was* the Najdorf and the King's Indian. Whether you play aggressively depends far more on middlegame plans than on move 1. The real gaps are where these openings don't happen:

- **vs 1.e4.** The Sicilian label covers both ends of the spectrum. Sharpest first:
  - **Najdorf** (Kasparov, Fischer): the most theory, the richest counterattack.
  - **Dragon** (fianchetto, …Rc8, exchange sacrifice on c3): the most Tal-like, with forcing races in the Yugoslav Attack.
  - **Sveshnikov / Kalashnikov**: dynamic and concrete, with less sacrificial play.
  - **Accelerated Dragon**: the safest, and the least aggressive.

  The anti-Sicilians are where club games actually go, and they need prepared aggressive answers:
  - Alapin (2.c3)
  - Rossolimo (3.Bb5)
  - Grand Prix (2.Nc3 / f4)
  - Smith-Morra gambit
- **vs 1.d4.** The **King's Indian** main lines (…e5 and …f5, a pawn storm against White's king) are textbook Kasparov. The alternatives:
  - **Modern Benoni**: sharper, which Tal loved.
  - **Benko Gambit**: long-term pressure, less of a king attack.

  The real gap is **1.d4 without c4**: London, Trompowsky, Colle. The KID setup gets dull there, so you need a plan against each one.
- **As White with 1.e4:** open Sicilians with opposite-side castling (English Attack, Yugoslav) give the attacking games you want.

**How the trainer helps.** The Repertoire tab already builds a move tree and drills it:
- a **starter line** for your chosen Sicilian and d4 defence, every move checked against the Lichess masters database and not written from memory, loaded into your Black tree in one click
- a **"plan" note** per line ("…f5, …f4, …g5: storm the king")
- **sparring** from the end of each line against the style bot
- **anti-Sicilian / London coverage** flagged as gaps in your tree

## Order

You asked for an all-in-one trainer, built around the **Dragon** and the **King's Indian**. It lives in the **Train** tab and grows piece by piece.

**Built (2026-12-06):** A (Tal / Kasparov style bots in Play), C (Dragon, King's Indian and sideline lines with plans, add-to-repertoire, sparring from each line), and `lib/attack.ts`, the shared attacking-move detector that B and D will reuse.

**Also built:** B (missed-attack flag in reviews, including forced mates let go by moves graded good).

**Also built:** D (find-the-attacking-move drills: your own missed attacks, then Lichess attacking puzzles, with spaced repetition).

**Also built:** strength calibration for the style bots (`frontend/scripts/calibrateBots.calib.ts`). Each level plays within about 100 Elo of the same Stockfish level. Play's own Stockfish ladder was fixed first: its Hard and Expert used UCI_Elo, which played below Medium, and now use Skill Level 5 and 8 (`lib/engine/strength.ts`), each level beating the one below about 90% of the time.

**Next:** drills from classic attacking games (once you supply PGNs), E (Maia trained on Tal / Kasparov).

| Piece | Needs | Effort |
|---|---|---|
| A. Style bot in Play (Tal / Kasparov presets) | Browser only | Small |
| B. Missed-attack flag in reviews | Browser only | Small |
| C. Starter lines + plans + gap check in Repertoire | MongoDB, Lichess explorer | Medium |
| D. Find-the-attacking-move drills + model games | Curated positions (from PGNs you supply) | Medium |
| E. Maia fine-tuned on Tal / Kasparov | PGNs you supply, local GPU, local backend | Medium–large |
