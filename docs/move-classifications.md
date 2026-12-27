# Move Classification Logic

Every played move gets one of 10 classifications. The rules live in `backend/services/classify.py` (pure functions, unit-tested in `backend/tests/test_classify.py`); `backend/services/engine.py` gathers the engine data and calls them.

---

## Engine data per move

Every position of the game (start + one after each move) is searched at **depth 18, MultiPV 2** on a pool of single-threaded Stockfish workers. Each search starts from an empty hash, so the same game always produces the same classifications.

For the move played from position *i*:

| Value | Meaning |
|---|---|
| `score_before` | best eval in position *i*, mover's POV |
| `score_after` | `-(best eval in position i+1)`, mover's POV |
| `second_best` | second MultiPV line in position *i* (None if only one legal move) |
| `is_top_move` | played move == engine's first line |
| `cp_loss` | `score_rank(before) − score_rank(after)`, clamped to [0, 1000] |
| `sacrifice_cp` | material genuinely given up by the move (`sacrifice_value`, below) |

Scores are centipawns; mate in *n* is encoded `10000 + n`, mated in *n* `−10000 − n`. `score_rank()` reorders that encoding so a shorter mate always ranks higher before anything is subtracted.

### Win probability

```
win_prob = 1 / (1 + 10^(−cp / 400))        # mates → 1.0 / 0.0
expected_loss = max(0, win_prob(score_before) − win_prob(score_after))
```

### Sacrifice detection (`sacrifice_value`)

Two steps, both in `classify.py` / `classify.ts` (kept in step, with mirrored tests):

1. **Offered material (`sacrificed_material`).** After the move, each of the mover's pieces (not pawns, not the king) gets a **static exchange evaluation**: the opponent captures with its least valuable legal attacker and either side may stop when continuing loses material. The most the opponent can win, minus what the move itself captured, is what's offered. A piece that was already hanging just as badly *before* the move doesn't count: that is ignoring a threat, not a sacrifice. Checkmating moves are never sacrifices. This keeps 22.Nd2 (attacked only by a queen, defended by a queen) at 0, and 48...Kxf5 in WC 2026 game 3 (a rook that was lost anyway) at 0.
2. **Confirmed against the engine's reply line.** SEE can't see counter-threats or regained material, so the opponent's best line (the PV from the search of the position after the move) is followed for up to 8 plies and judged at its last quiet position:
   - still down ≥ 200 cp → that's the sacrifice (WC 2026 game 6, 13...Rxf3: an exchange sac);
   - the opponent took material and the mover is level again by the end → a tactic, not a sacrifice (game 1, 27.Nxf5+);
   - the offer was declined → still a sacrifice, unless the move simply threatens equal material back (game 6, 18.Nc5 uncovered an attack on White's queen but hit Black's queen, so it's an exchange offer). A checking offer stands, since the check forces the reply.
   - the move threatens mate in one (`mate_threat`) and the offered piece is never taken in the line → a sacrifice, even if other pieces are traded on the way (17.Qh6 with the bishop on e2 left hanging to a check, because of Qg7#).

## Cascade (first match wins)

| # | Class | Rule |
|---|---|---|
| — | **Book** | Position is in the Lichess explorer (Masters, then rated Lichess DB), first 20 plies, until the game leaves theory. Theory also ends at the first move that loses `BOOK_MAX_LOSS` (6%) win probability or more, as much as an inaccuracy, even if masters have played it (`book_length` / `bookLength`); that move and the rest are classified normally. Excluded from accuracy. |
| 1 | **Miss** | `expected_loss ≥ 0.20`, `win_prob(before) ≥ 0.85`, `win_prob(after) < 0.75` — had it, let it go. |
| 2 | **Brilliant** | `sacrifice_cp ≥ 200` **and** the move is the engine's top move or within 30 cp of it **and** `expected_loss < 0.02` (0 for the engine's own top move: the before/after searches are separate, so the top move can look a few cp worse than itself) **and** `win_prob(after) ≥ 0.45` **and** the position was not already decided (`score_before < +500`) unless the sacrifice forces mate, which counts even when the game was already won (Morphy's 16.Qb8+ in the Opera Game). If a forced mate was already on the board, the sacrifice must mate within 5 more moves (`MATE_SAC_MAX_MOVES`). **Or** a sacrifice that threatens mate in one, keeps a clear win (`win_prob(after) ≥ 0.85`, `expected_loss < 0.10`) and starts below +1000: chess.com doesn't require those to be the engine's first choice. |
| 3 | **Great** | Top move (or within 15 cp), the gap to the second-best line is > 25% win probability, and the position is contested (`0.12 < win_prob(before) < 0.88`). |
| 4 | **Best** | Top move, or `expected_loss < 0.008`. |
| 5 | **Excellent** | `< 0.025` |
| 6 | **Good** | `< 0.06` |
| 7 | **Inaccuracy** | `< 0.12` |
| 8 | **Mistake** | `< 0.22` |
| 9 | **Blunder** | `≥ 0.22` |

Because win probability saturates, losing a couple of pawns at +10 can still be "Excellent". That's deliberate (it rarely changes the result), and the same saturation is why a sacrifice in an already-won position is not called brilliant.

---

## Accuracy (lichess `AccuracyPercent`)

Per move, from the mover's evals:

```
win% = 50 + 50 · (2 / (1 + e^(−0.00368208 · cp)) − 1)      # cp clamped to ±1000, mate = ±1000
acc  = 103.1668100711649 · e^(−0.04354415386753951 · (win%_before − win%_after)) − 3.166924740191411 + 1
       → 100 if win% didn't drop; clamped to [0, 100]
```

Per colour, game accuracy = (volatility-weighted mean + harmonic mean) / 2, where each move's weight is the standard deviation of win% over a sliding window of `clamp((positions − 1) / 10, 2, 8)` positions, clamped to [0.5, 12]. Book moves are skipped but keep their place in the windows.

The "played like" rating is `3100·e^(−ACPL/100)` from the average centipawn loss of non-book moves (`elo_from_acpl`): ACPL 15 ≈ 2650, 45 ≈ 2000, 75 ≈ 1450. The old accuracy breakpoints rated a 2710's bad World Championship game at 1200. One game is a small sample.
