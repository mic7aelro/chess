"""Move classification, sacrifice detection and accuracy — pure functions, no engine.

Score convention (shared with the frontend and stored analyses):
  centipawns from the side-to-move's POV; a mate is encoded as 10000 + n (mate in n)
  or -10000 - n (mated in n). Use `score_rank()` before comparing two scores, because
  in that encoding a longer mate looks numerically larger than a shorter one.
"""
from __future__ import annotations

import math

import chess

MATE_BASE = 10000

PIECE_VALUES = {
    chess.PAWN: 100,
    chess.KNIGHT: 300,
    chess.BISHOP: 300,
    chess.ROOK: 500,
    chess.QUEEN: 900,
    chess.KING: 0,
}

# Brilliant / great need the played move to be (practically) the engine's choice.
BRILLIANT_MAX_CP_LOSS = 30
GREAT_MAX_CP_LOSS = 15
# Net material the mover must give up (after any exchange on the square) for a sacrifice.
SACRIFICE_MIN_CP = 200
# A sacrifice in a position that is already decided is not brilliant (≈ +5 pawns),
# unless it is the start of a forced mate.
DECIDED_CP = 500


# ---------------------------------------------------------------------------
# Scores and win probability
# ---------------------------------------------------------------------------

def is_mate(score: int) -> bool:
    return abs(score) >= MATE_BASE


def score_rank(score: int) -> int:
    """Map an encoded score onto a scale where bigger is always better.

    Mate in 1 > mate in 5 > any centipawn score > mated in 5 > mated in 1.
    """
    if score >= MATE_BASE:
        return 2 * MATE_BASE - (score - MATE_BASE)
    if score <= -MATE_BASE:
        return -2 * MATE_BASE + (-score - MATE_BASE)
    return score


def cp_loss(best: int, played: int) -> int:
    """Centipawns lost by the played move, capped so mate swings don't dwarf everything."""
    return min(1000, max(0, score_rank(best) - score_rank(played)))


def win_prob(cp: int) -> float:
    """Win probability [0, 1] used for classification thresholds (400 cp ≈ 91%)."""
    if cp >= MATE_BASE:
        return 1.0
    if cp <= -MATE_BASE:
        return 0.0
    return 1.0 / (1.0 + 10.0 ** (-cp / 400.0))


def lichess_win_percent(cp: int) -> float:
    """Lichess WinPercent.fromCentiPawns: [0, 100], cp clamped to ±1000, mate = ±1000."""
    if cp >= MATE_BASE:
        cp = 1000
    elif cp <= -MATE_BASE:
        cp = -1000
    cp = max(-1000, min(1000, cp))
    return 50 + 50 * (2 / (1 + math.exp(-0.00368208 * cp)) - 1)


# ---------------------------------------------------------------------------
# Static exchange evaluation / sacrifice detection
# ---------------------------------------------------------------------------

def _least_valuable_capture(board: chess.Board, square: chess.Square) -> chess.Move | None:
    best: chess.Move | None = None
    best_value = 10**6
    for move in board.legal_moves:
        if move.to_square != square or move.promotion:
            continue
        piece = board.piece_at(move.from_square)
        if piece is None:
            continue
        value = PIECE_VALUES[piece.piece_type] if piece.piece_type != chess.KING else 10**5
        if value < best_value:
            best, best_value = move, value
    return best


def see(board: chess.Board, square: chess.Square) -> int:
    """Material the side to move can win by starting a capture sequence on `square`.

    Swap-off with legal moves only (pins respected), each side free to stop. Never < 0.
    """
    target = board.piece_at(square)
    if target is None or target.color == board.turn:
        return 0
    move = _least_valuable_capture(board, square)
    if move is None:
        return 0
    gained = PIECE_VALUES[target.piece_type]
    board.push(move)
    try:
        reply = see(board, square)
    finally:
        board.pop()
    return max(0, gained - reply)


def sacrificed_material(board: chess.Board, move: chess.Move) -> int:
    """Net material the mover offers with `move` (0 if nothing is really given up).

    After the move, find the mover's piece the opponent can win the most from by SEE,
    then subtract whatever the move itself captured. Pawns and kings don't count as
    sacrificed pieces (a pawn sac is not a "brilliant" piece sacrifice).
    """
    mover = board.turn
    captured = board.piece_at(move.to_square)
    if captured is None and board.is_en_passant(move):
        captured_value = PIECE_VALUES[chess.PAWN]
    else:
        captured_value = PIECE_VALUES[captured.piece_type] if captured else 0

    after = board.copy(stack=False)
    after.push(move)
    if after.is_checkmate():
        return 0

    worst = 0
    for sq in chess.SquareSet(after.occupied_co[mover]):
        piece = after.piece_at(sq)
        if piece is None or piece.piece_type in (chess.PAWN, chess.KING):
            continue
        worst = max(worst, see(after, sq))
    return max(0, worst - captured_value)


# ---------------------------------------------------------------------------
# Classification
# ---------------------------------------------------------------------------

def classify(
    score_before: int,      # engine's best eval for the mover, before the move
    score_after: int,       # eval for the mover after the played move
    *,
    is_top_move: bool,      # played move == engine's first choice
    sacrifice_cp: int,      # from sacrificed_material()
    second_best: int | None,  # engine's second-best eval for the mover (None = only one legal move)
) -> str:
    wp_best = win_prob(score_before)
    wp_played = win_prob(score_after)
    expected_loss = max(0.0, wp_best - wp_played)
    loss_cp = cp_loss(score_before, score_after)

    # Miss: had a winning advantage and let most of it go
    if expected_loss >= 0.20 and wp_best >= 0.85 and wp_played < 0.75:
        return "miss"

    near_top = is_top_move or loss_cp <= BRILLIANT_MAX_CP_LOSS

    # Brilliant: a real piece sacrifice that is (practically) the engine's move, in a
    # position that was not already decided, and that doesn't leave the mover worse off.
    if sacrifice_cp >= SACRIFICE_MIN_CP and near_top and expected_loss < 0.02 and wp_played >= 0.45:
        forced_mate = is_mate(score_after) and score_after > 0 and not is_mate(score_before)
        if score_before < DECIDED_CP or forced_mate:
            return "brilliant"

    # Great: the only move that holds, in a position that is genuinely contested
    if (second_best is not None
            and (is_top_move or loss_cp <= GREAT_MAX_CP_LOSS)
            and wp_best - win_prob(second_best) > 0.25
            and 0.12 < wp_best < 0.88):
        return "great"

    # Best threshold is slightly relaxed to absorb depth-18 noise between two engine calls
    if is_top_move or expected_loss < 0.008:
        return "best"
    if expected_loss < 0.025:
        return "excellent"
    if expected_loss < 0.06:
        return "good"
    if expected_loss < 0.12:
        return "inaccuracy"
    if expected_loss < 0.22:
        return "mistake"
    return "blunder"


# ---------------------------------------------------------------------------
# Accuracy (lichess AccuracyPercent)
# ---------------------------------------------------------------------------

def move_accuracy(before_cp: int, after_cp: int) -> float:
    """Per-move accuracy from the mover's evals (mover POV), lichess constants."""
    before = lichess_win_percent(before_cp)
    after = lichess_win_percent(after_cp)
    if after >= before:
        return 100.0
    diff = before - after
    raw = 103.1668100711649 * math.exp(-0.04354415386753951 * diff) - 3.166924740191411
    return max(0.0, min(100.0, raw + 1))


def _stdev(xs: list[float]) -> float:
    mean = sum(xs) / len(xs)
    return math.sqrt(sum((x - mean) ** 2 for x in xs) / len(xs))


def game_accuracy(evals_white: list[int], plies: list[tuple[int, bool]]) -> dict[str, float | None]:
    """Lichess-style game accuracy per colour.

    evals_white: White-POV eval of every position, starting position first
                 (len = number of moves + 1).
    plies:       (ply, counted) per move, in order; counted=False skips the move
                 (book moves) without breaking the volatility windows.
    Returns {'white': pct | None, 'black': pct | None}.
    """
    wps = [lichess_win_percent(e) for e in evals_white]
    n = len(wps)
    if n < 2:
        return {"white": None, "black": None}

    window = max(2, min(8, (n - 1) // 10))
    windows = [wps[:window]] * max(0, min(window, n) - 2) + [
        wps[i:i + window] for i in range(0, n - window + 1)
    ]
    weights = [max(0.5, min(12.0, _stdev(w))) for w in windows]

    out: dict[str, float | None] = {}
    for colour, parity in (("white", 1), ("black", 0)):
        weighted: list[tuple[float, float]] = []
        plain: list[float] = []
        for i, (ply, counted) in enumerate(plies):
            if ply % 2 != parity or not counted:
                continue
            before, after = evals_white[i], evals_white[i + 1]
            if parity == 0:  # black mover POV
                before, after = -before, -after
            acc = move_accuracy(before, after)
            weight = weights[i] if i < len(weights) else weights[-1]
            weighted.append((acc, weight))
            plain.append(acc)
        if not plain:
            out[colour] = None
            continue
        w_mean = sum(a * w for a, w in weighted) / sum(w for _, w in weighted)
        h_mean = len(plain) / sum(1 / max(a, 0.01) for a in plain)
        out[colour] = (w_mean + h_mean) / 2
    return out


# Rough "played like" rating from lichess-style accuracy (which runs higher than the
# old exp(-0.003·cp) score). A single game is a noisy sample — treat it as a vibe.
_ELO_BREAKPOINTS = [
    (100.0, 3000),
    (97.0, 2500),
    (93.0, 2000),
    (88.0, 1600),
    (82.0, 1300),
    (75.0, 1000),
    (65.0, 700),
    (50.0, 400),
    (0.0, 100),
]


def elo_from_accuracy(pct: float) -> int:
    for (hi_pct, hi_elo), (lo_pct, lo_elo) in zip(_ELO_BREAKPOINTS, _ELO_BREAKPOINTS[1:]):
        if pct >= lo_pct:
            t = (pct - lo_pct) / (hi_pct - lo_pct)
            return round((lo_elo + t * (hi_elo - lo_elo)) / 50) * 50
    return 100
