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
# unless it forces mate.
DECIDED_CP = 500
# With a forced mate already on the board, only a sacrifice that mates this soon is brilliant.
MATE_SAC_MAX_MOVES = 5
# A sacrifice that threatens mate in one gets more room, as on chess.com: it needn't be the engine's
# move and the mover may already be winning, as long as it keeps a clear win.
MATE_THREAT_MAX_LOSS = 0.10
MATE_THREAT_MIN_WP = 0.85
MATE_THREAT_DECIDED_CP = 1000
# A move in the opening database still ends the book phase if it loses this much win probability
# (as much as an inaccuracy): being played by masters doesn't make 7...Qb6 at +3 a book move.
BOOK_MAX_LOSS = 0.06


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


def _offer(board: chess.Board, move: chess.Move) -> tuple[int, set[chess.Square]]:
    """What the mover offers with `move`: the net material (0 if nothing is really given up)
    and the squares of the pieces on offer.

    After the move, find the mover's piece the opponent can win the most from by SEE,
    then subtract whatever the move itself captured. Pawns and kings don't count as
    sacrificed pieces (a pawn sac is not a "brilliant" piece sacrifice). A piece that was
    already hanging just as badly before the move isn't offered by it: that is ignoring a
    threat (often because the piece was lost anyway), not a sacrifice.
    """
    mover = board.turn
    captured = board.piece_at(move.to_square)
    if captured is None and board.is_en_passant(move):
        captured_value = PIECE_VALUES[chess.PAWN]
    else:
        captured_value = PIECE_VALUES[captured.piece_type] if captured else 0

    after = board.copy(stack=False)
    after.push(move)
    offered_squares: set[chess.Square] = set()
    if after.is_checkmate():
        return 0, offered_squares

    before_probe = board.copy(stack=False)
    before_probe.turn = not mover
    before_probe.ep_square = None

    worst = 0
    for sq in chess.SquareSet(after.occupied_co[mover]):
        piece = after.piece_at(sq)
        if piece is None or piece.piece_type in (chess.PAWN, chess.KING):
            continue
        hanging = see(after, sq)
        if hanging and sq != move.to_square and see(before_probe, sq) >= hanging:
            continue
        if hanging - captured_value >= SACRIFICE_MIN_CP:
            offered_squares.add(sq)
        worst = max(worst, hanging)
    return max(0, worst - captured_value), offered_squares


def sacrificed_material(board: chess.Board, move: chess.Move) -> int:
    """Net material the mover offers with `move`, by SEE alone (see `_offer`)."""
    return _offer(board, move)[0]


def mate_threat(board: chess.Board, move: chess.Move) -> str | None:
    """The mate in one (SAN) that a quiet, non-checking `move` threatens, or None."""
    probe = board.copy(stack=False)
    probe.push(move)
    if probe.is_check() or probe.is_game_over():
        return None
    probe.turn = board.turn
    probe.ep_square = None
    for m in list(probe.legal_moves):
        probe.push(m)
        mate = probe.is_checkmate()
        probe.pop()
        if mate:
            return probe.san(m)
    return None


def material_balance(board: chess.Board, color: chess.Color) -> int:
    """`color`'s material minus the opponent's, in centipawns (kings excluded)."""
    total = 0
    for piece_type, value in PIECE_VALUES.items():
        total += value * (len(board.pieces(piece_type, color)) - len(board.pieces(piece_type, not color)))
    return total


def _threat(board: chess.Board, color: chess.Color) -> int:
    """Most material `color` could win by SEE if it were its turn in `board`."""
    probe = board.copy(stack=False)
    probe.turn = color
    probe.ep_square = None
    best = 0
    for sq in chess.SquareSet(probe.occupied_co[not color]):
        piece = probe.piece_at(sq)
        if piece is not None and piece.piece_type != chess.KING:
            best = max(best, see(probe, sq))
    return best


# Plies of the opponent's best line to follow before judging how much material was really given up.
SACRIFICE_PV_PLIES = 8


def sacrifice_value(board: chess.Board, move: chess.Move, reply_pv: list[chess.Move] | None) -> int:
    """Material genuinely sacrificed by `move`, confirmed against the engine's best reply line.

    SEE alone mistakes tactics for sacrifices: a knight move that uncovers an attack on your
    own queen while hitting theirs "hangs" the queen, and a capture-with-check that wins the
    piece back a few moves later "hangs" the knight. Follow `reply_pv` (up to 8 plies) and
    judge at its last quiet position:
      - still down ≥ SACRIFICE_MIN_CP → that's the sacrifice;
      - the opponent took material but the mover is (nearly) level again → a tactic, not a sac;
      - the offer was declined → still a sacrifice when the move doesn't simply threaten
        equal material back (a check forces the reply, so a checking offer stands);
      - the move threatens mate in one and the opponent never gets to take the offered piece → a
        sacrifice, even if other pieces are traded on the way (17.Qh6 with Be2 hanging to a check).
    """
    offered, offered_squares = _offer(board, move)
    if offered < SACRIFICE_MIN_CP:
        return 0
    if not reply_pv:
        return offered

    mover = board.turn
    start = material_balance(board, mover)
    after = board.copy(stack=False)
    after.push(move)
    line = after.copy(stack=False)
    accepted = False
    offered_taken = False
    quiet_deficit = None
    for k, reply in enumerate(reply_pv[:SACRIFICE_PV_PLIES]):
        if reply not in line.legal_moves:
            break
        taken = line.piece_at(reply.to_square)
        if line.turn != mover and taken is not None and taken.piece_type not in (chess.PAWN, chess.KING):
            accepted = True
        if line.turn != mover and reply.to_square in offered_squares:
            offered_taken = True
        if line.turn == mover:
            offered_squares.discard(reply.from_square)
        capture = line.is_capture(reply)
        line.push(reply)
        if k >= 1 and not capture and not line.is_check():
            quiet_deficit = start - material_balance(line, mover)
    deficit = quiet_deficit if quiet_deficit is not None else start - material_balance(line, mover)

    if deficit >= SACRIFICE_MIN_CP:
        return deficit
    if accepted and not offered_taken and mate_threat(board, move):
        return offered
    if accepted:
        # Taken, and the mover is no more than a pawn down by the end of the line.
        return offered if deficit >= PIECE_VALUES[chess.PAWN] else 0
    if not after.is_check() and _threat(after, mover) >= offered:
        return 0
    return offered


# ---------------------------------------------------------------------------
# Classification
# ---------------------------------------------------------------------------

def book_length(theory_plies: int, scores: list[int]) -> int:
    """How many of the first `theory_plies` moves count as book: theory stops at the first move that
    loses BOOK_MAX_LOSS or more. scores[i] is the engine's eval of position i for the side to move,
    so move i (0-based) goes from scores[i] to -scores[i + 1] for its mover."""
    for i in range(min(theory_plies, len(scores) - 1)):
        if win_prob(scores[i]) - win_prob(-scores[i + 1]) >= BOOK_MAX_LOSS:
            return i
    return min(theory_plies, len(scores) - 1)


def classify(
    score_before: int,      # engine's best eval for the mover, before the move
    score_after: int,       # eval for the mover after the played move
    *,
    is_top_move: bool,      # played move == engine's first choice
    sacrifice_cp: int,      # from sacrificed_material()
    second_best: int | None,  # engine's second-best eval for the mover (None = only one legal move)
    threatens_mate: bool = False,  # mate_threat() found a mate in one
) -> str:
    wp_best = win_prob(score_before)
    wp_played = win_prob(score_after)
    expected_loss = max(0.0, wp_best - wp_played)
    loss_cp = cp_loss(score_before, score_after)

    # Miss: had a winning advantage and let most of it go
    if expected_loss >= 0.20 and wp_best >= 0.85 and wp_played < 0.75:
        return "miss"

    near_top = is_top_move or loss_cp <= BRILLIANT_MAX_CP_LOSS
    # The before and after positions are separate searches, so even the engine's own move can
    # look slightly worse than itself; that noise must not cost a top move its brilliancy.
    sac_loss = 0.0 if is_top_move else expected_loss

    # Brilliant: a real piece sacrifice that is (practically) the engine's move, in a
    # position that was not already decided, and that doesn't leave the mover worse off.
    if sacrifice_cp >= SACRIFICE_MIN_CP and near_top and sac_loss < 0.02 and wp_played >= 0.45:
        # A sacrifice that forces mate is brilliant even when the game was already won
        # (Morphy's 16.Qb8+!! in the Opera Game); other sacs in won positions are not, nor is
        # letting a piece go on the way to a long mate that was there anyway.
        forced_mate = is_mate(score_after) and score_after > 0 and (
            not is_mate(score_before) or score_after - MATE_BASE <= MATE_SAC_MAX_MOVES)
        if score_before < DECIDED_CP or forced_mate:
            return "brilliant"

    # Also brilliant: leaving a piece to be taken because of a mate threat, when that keeps a clear win.
    if (threatens_mate and sacrifice_cp >= SACRIFICE_MIN_CP and expected_loss < MATE_THREAT_MAX_LOSS
            and wp_played >= MATE_THREAT_MIN_WP and score_before < MATE_THREAT_DECIDED_CP):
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


# Rough "played like" rating from average centipawn loss (non-book moves, losses capped at
# 1000 cp): ≈ 3100·e^(−ACPL/100), so ACPL 15 ≈ 2650, 45 ≈ 2000, 75 ≈ 1450, 120 ≈ 950.
# The old accuracy breakpoints rated a World Championship game at 1200. One game is a noisy
# sample — treat it as a vibe, not a rating.
def elo_from_acpl(acpl: float | None) -> int:
    if acpl is None:
        return 3000
    elo = 3100 * math.exp(-max(0.0, acpl) / 100)
    return max(100, min(3100, round(elo / 50) * 50))
