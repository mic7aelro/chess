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
| `sacrifice_cp` | net material offered by the move (below) |

Scores are centipawns; mate in *n* is encoded `10000 + n`, mated in *n* `−10000 − n`. `score_rank()` reorders that encoding so a shorter mate always ranks higher before anything is subtracted.

### Win probability

```
win_prob = 1 / (1 + 10^(−cp / 400))        # mates → 1.0 / 0.0
expected_loss = max(0, win_prob(score_before) − win_prob(score_after))
```

### Sacrifice detection (`sacrificed_material`)

After the move, every one of the mover's pieces (not pawns, not the king) is checked with a **static exchange evaluation**: the opponent captures with its least valuable legal attacker, each side may stop whenever continuing loses material. The biggest amount the opponent can win, minus anything the move itself captured, is `sacrifice_cp`. Checkmating moves are never sacrifices.

This is what keeps a retreat like 22.Nd2 (attacked only by a queen, defended by a queen) from counting: Black capturing loses the queen, so SEE is 0.

---

## Cascade (first match wins)

| # | Class | Rule |
|---|---|---|
| — | **Book** | Position is in the Lichess explorer (Masters, then rated Lichess DB), first 20 plies, until the game leaves theory. Excluded from accuracy. |
| 1 | **Miss** | `expected_loss ≥ 0.20`, `win_prob(before) ≥ 0.85`, `win_prob(after) < 0.75` — had it, let it go. |
| 2 | **Brilliant** | `sacrifice_cp ≥ 200` **and** the move is the engine's top move or within 30 cp of it **and** `expected_loss < 0.02` **and** `win_prob(after) ≥ 0.45` **and** the position was not already decided (`score_before < +500`) unless the sacrifice starts a forced mate. |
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

The "played like" Elo is a rough interpolation from accuracy (`elo_from_accuracy`). One game is a small sample.
