"""Explain a move in plain language with OpenAI's GPT-6 Luna, from facts the engine already established.

Language models are poor at calculating chess, so the model is never asked to find anything: python-chess
replays Stockfish's lines here and lists exactly what happens in them (moves, captures, checks, the
pieces each move newly attacks and could win, material at the end, evals). The model's only job is to
put those facts into two to four clear sentences, and the prompt forbids anything the facts don't show. Answers are cached per position and move.

Needs OPENAI_API_KEY; without it the endpoint reports 503 and the app shows no Explain button.
"""
from __future__ import annotations

import logging
import os
from collections import OrderedDict

import openai
import chess

from services.classify import see

log = logging.getLogger("coach")

MODEL = os.environ.get("COACH_MODEL", "gpt-6-luna")
EFFORT = os.environ.get("COACH_EFFORT", "low")   # reasoning effort: none / low / medium (default) / high ...
VALUES = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9}
NAMES = {chess.PAWN: "pawn", chess.KNIGHT: "knight", chess.BISHOP: "bishop", chess.ROOK: "rook", chess.QUEEN: "queen", chess.KING: "king"}

SYSTEM = """You are a chess coach explaining one move from a player's game review.

You receive verified facts: the position, the move played, its classification, engine evaluations, and the engine's lines replayed move by move with every capture and check, the enemy pieces each move newly attacks (listed only when they could really be won: undefended, or attacked by something cheaper), and the material balance at the end. Explain why the move earned its classification, using only those facts.

Rules:
- Every concrete claim (a piece is lost, a square is attacked, a line wins material, mate follows) must be visible in the facts. Never invent tactics, threats or squares the lines don't show. If the lines don't make the reason concrete, describe it through the evaluation change and the better move instead.
- Use the attacks to say why a move works or fails (a fork, a hanging piece, a piece left undefended). An attack on the last move of a line is unresolved: say it threatens the piece, not that it wins it.
- Material counts cover only the moves shown, and lines are cut short. When a line's material change disagrees with its evaluation, trust the evaluation: never say a move wins material when the evaluation says it loses.
- Name the better move and what it achieves, as the facts show it.
- If a "personal model" fact is given, add one short sentence on what it means for the player: a habit (they tend to play this) is worth training; a slip (not their usual choice) was a one-off.
- Write to the player as "you" when the facts say it is their move; otherwise say White or Black.
- Two to four sentences, under 80 words, plain prose: no headings, lists or markdown. Use move notation as given (e.g. Rxb3, 27.d4)."""


def _material(board: chess.Board, colour: chess.Color) -> int:
    return sum(VALUES.get(p.piece_type, 0) * (1 if p.color == colour else -1) for p in board.piece_map().values())


def _targets(board: chess.Board, side: chess.Color) -> set[chess.Square]:
    """Squares of the opponent's pieces (king aside) that `side` attacks."""
    return {sq for sq in chess.SquareSet(board.occupied_co[not side])
            if board.piece_type_at(sq) != chess.KING and board.is_attacked_by(side, sq)}


def _new_attacks(before: set[chess.Square], board: chess.Board, side: chess.Color, skip: chess.Square) -> list[str]:
    """What `side`'s last move newly attacks (moved piece or uncovered line) that it could actually win.

    Only targets that static exchange says `side` would win if it were its move: undefended pieces, or ones
    attacked by something cheaper. A queen eyeing a well-defended pawn is not listed, so the model has no
    idle "attack" to build a threat from.
    """
    probe = board.copy(stack=False)
    probe.turn = side
    probe.ep_square = None
    found = []
    for sq in _targets(board, side) - before - {skip}:
        gain = see(probe, sq)
        if gain <= 0:
            continue
        piece = board.piece_type_at(sq)
        name = f"{NAMES[piece]} on {chess.square_name(sq)}"
        defended = bool(board.attackers(not side, sq))
        found.append((VALUES[piece], f"attacks the {name}" if defended else f"attacks the undefended {name}"))
    return [text for _, text in sorted(found, key=lambda f: -f[0])[:3]]


def _replay(fen: str, sans: list[str], mover: chess.Color, max_plies: int = 8) -> tuple[str, int] | None:
    """A line as numbered moves with what each one does, and the mover's material balance at its end."""
    board = chess.Board(fen)
    parts = []
    for san in sans[:max_plies]:
        try:
            move = board.parse_san(san)
        except ValueError:
            break
        side = board.turn
        num = f"{board.fullmove_number}." if side == chess.WHITE else f"{board.fullmove_number}..."
        notes = []
        captured = board.piece_at(move.to_square) or (board.piece_at(chess.square(chess.square_file(move.to_square), chess.square_rank(move.from_square))) if board.is_en_passant(move) else None)
        if captured:
            notes.append(f"takes the {NAMES[captured.piece_type]} on {chess.square_name(move.to_square)}")
        if move.promotion:
            notes.append(f"promotes to a {NAMES[move.promotion]}")
        before = _targets(board, side)
        board.push(move)
        if board.is_checkmate():
            notes.append("checkmate")
        else:
            if board.is_check():
                notes.append("check")
            notes += _new_attacks(before, board, side, skip=move.to_square)
        parts.append(f"{num}{san}" + (f" ({', '.join(notes)})" if notes else ""))
    if not parts:
        return None
    return " ".join(parts), _material(board, mover)


def _cp(cp: int, mover: chess.Color) -> str:
    """Eval (White's point of view, centipawns, mate encoded as ±10000+n) from the mover's side, in pawns."""
    v = cp if mover == chess.WHITE else -cp
    if abs(v) >= 9000:
        return "a forced mate for them" if v > 0 else "a forced mate against them"
    return f"{v / 100:+.1f} for them"


def facts(req: dict) -> str:
    board = chess.Board(req["fen_before"])
    mover = board.turn
    side = "White" if mover == chess.WHITE else "Black"
    who = "the player you are coaching" if req.get("is_player") else side
    start = _material(board, mover)
    lines = [
        f"Position (FEN): {req['fen_before']}",
        f"Board:\n{board.unicode(empty_square='·')}",
        f"Move {board.fullmove_number}, {side} to move ({who}).",
        f"Played: {req['played_san']}, classified as {req['classification']}.",
        f"Evaluation before the move: {_cp(req['eval_before'], mover)}; after it: {_cp(req['eval_after'], mover)}.",
        f"Material now (pawn=1, knight/bishop=3, rook=5, queen=9), {side}'s balance: {start:+d}.",
    ]
    if req.get("opening_name"):
        lines.append(f"Opening: {req['opening_name']}.")
    for label, key in (("Engine's best line", "best_line"), ("What follows the move played", "played_line")):
        line = req.get(key)
        if not line or not line.get("moves"):
            continue
        replay = _replay(req["fen_before"], line["moves"], mover)
        if replay:
            text, end = replay
            lines.append(f"{label} (eval {_cp(line['eval'], mover)}): {text}. {side}'s material at the end: {end:+d} (change {end - start:+d}).")
    habit = req.get("habit")
    if habit:
        top = ", ".join(f"{t['san']} {t['p']:.0%}" for t in habit.get("top", [])[:3])
        kind = "a habit: they tend to play this" if habit["rank"] == 1 or habit["p"] >= 0.25 else "a slip: not their usual choice"
        lines.append(f"Personal model (trained on this player's own games): it gave {req['played_san']} {habit['p']:.0%} (rank {habit['rank']}); its top picks: {top}. So this is {kind}.")
    return "\n".join(lines)


_client: openai.AsyncOpenAI | None = None
_cache: "OrderedDict[tuple, str]" = OrderedDict()
CACHE_SIZE = 1024


def configured() -> bool:
    return bool(os.environ.get("OPENAI_API_KEY"))


class CoachUnavailable(Exception):
    pass


async def explain(req: dict) -> str:
    key = (req["fen_before"], req["played_san"], bool(req.get("is_player")), bool(req.get("habit")))
    if key in _cache:
        _cache.move_to_end(key)
        return _cache[key]

    global _client
    if _client is None:
        _client = openai.AsyncOpenAI(timeout=30.0)
    try:
        # Reasoning model: no temperature (only accepted with effort "none"). store=False: OpenAI keeps no copy.
        response = await _client.responses.create(
            model=MODEL,
            instructions=SYSTEM,
            input=facts(req),
            reasoning={"effort": EFFORT},
            max_output_tokens=2000,               # room for reasoning plus a short answer
            store=False,
        )
    except openai.AuthenticationError as e:
        raise CoachUnavailable("OpenAI API key is invalid") from e
    except openai.RateLimitError as e:
        raise CoachUnavailable("OpenAI is rate limited; try again shortly") from e
    except openai.APIStatusError as e:
        log.warning("coach: OpenAI API error %s (request %s)", e.status_code, getattr(e, "request_id", None))
        raise CoachUnavailable(f"OpenAI API error ({e.status_code})") from e
    except openai.APIConnectionError as e:
        raise CoachUnavailable("Couldn't reach the OpenAI API") from e

    if response.status == "incomplete":
        reason = getattr(response.incomplete_details, "reason", None)
        raise CoachUnavailable("The explanation was cut off" if reason == "max_output_tokens" else "No explanation came back")
    text = (response.output_text or "").strip()
    if not text:                                  # a refusal comes back as a refusal item, not output text
        raise CoachUnavailable("No explanation came back")

    _cache[key] = text
    if len(_cache) > CACHE_SIZE:
        _cache.popitem(last=False)
    return text
