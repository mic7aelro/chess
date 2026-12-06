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

Next to your text the player already sees the classification, the evaluations, the engine's best line and the line after their move. Don't repeat them: give the idea behind them, in words.

You receive verified facts: the position, the move played, its classification, engine evaluations, and the engine's lines replayed move by move with every capture and check, the enemy pieces each move newly attacks (listed only when they could really be won: undefended, or attacked by something cheaper), the pieces each side loses along the line, and the material balance at the end. Explain why the move earned its classification, using only those facts.

Rules:
- Start with the point: what the move allows (or achieves), named by the one moment in the line that decides it, such as the piece that falls or the fork. Never retell a line move by move: quote at most three moves in all.
- Then the better move and what it achieves, as the facts show it, in one sentence.
- Keep the order of events: when the deciding moment comes several moves into a line, say it comes later in the engine's line (e.g. "d4, and later dxe5 hits ..."), never as the move's immediate effect.
- Describe positions with the words given beside each evaluation (level, slightly better, clearly better, winning); never call a position level when its words say otherwise.
- Every concrete claim (a piece is lost, a square is attacked, a line wins material, mate follows) must be visible in the facts. Never invent tactics, threats or squares the lines don't show. If the lines don't make the reason concrete, describe it through the evaluation change and the better move instead.
- Use the attacks to say why a move works or fails (a fork, a hanging piece, a piece left undefended). Most attacks are answered at once (the piece moves or the attacker is taken): mention only those that change the outcome. An attack on the last move of a line is unresolved: say it threatens the piece, not that it wins it.
- Material counts cover only the moves shown, and lines are cut short. When a line's material change disagrees with its evaluation, trust the evaluation: never say a move wins material when the evaluation says it loses.
- Write to the player as "you" when the facts say it is their move; otherwise say White or Black.
- Two or three sentences, under 60 words, plain prose: no headings, lists or markdown. Use move notation as given (e.g. Rxb3, 27.d4)."""


def _material(board: chess.Board, colour: chess.Color) -> int:
    return sum(VALUES.get(p.piece_type, 0) * (1 if p.color == colour else -1) for p in board.piece_map().values())


def _targets(board: chess.Board, side: chess.Color) -> set[chess.Square]:
    """Squares of the opponent's pieces (king aside) that `side` attacks."""
    return {sq for sq in chess.SquareSet(board.occupied_co[not side])
            if board.piece_type_at(sq) != chess.KING and board.is_attacked_by(side, sq)}


def _winnable(board: chess.Board, side: chess.Color, sq: chess.Square) -> bool:
    """Would `side` win material on `sq` by static exchange if it were its move?"""
    probe = board.copy(stack=False)
    probe.turn = side
    probe.ep_square = None
    return see(probe, sq) > 0


def _new_attacks(before: set[chess.Square], board: chess.Board, side: chess.Color, skip: chess.Square,
                 reply: chess.Move | None = None) -> list[str]:
    """What `side`'s last move newly attacks (moved piece or uncovered line) that it could actually win.

    Only targets that static exchange says `side` would win if it were its move: undefended pieces, or ones
    attacked by something cheaper. A queen eyeing a well-defended pawn is not listed, so the model has no
    idle "attack" to build a threat from. Nor is an attack the line's next move answers (the piece moves,
    the attacker is taken, the piece gets defended): models narrate those as if they mattered.
    """
    after = None
    if reply is not None:
        after = board.copy(stack=False)
        after.push(reply)
    found = []
    for sq in _targets(board, side) - before - {skip}:
        if not _winnable(board, side, sq):
            continue
        if after is not None and (after.piece_at(sq) != board.piece_at(sq) or not _winnable(after, side, sq)):
            continue
        piece = board.piece_type_at(sq)
        name = f"{NAMES[piece]} on {chess.square_name(sq)}"
        defended = bool(board.attackers(not side, sq))
        found.append((VALUES[piece], f"attacks the {name}" if defended else f"attacks the undefended {name}"))
    return [text for _, text in sorted(found, key=lambda f: -f[0])[:3]]


def _replay(fen: str, sans: list[str], mover: chess.Color, max_plies: int = 8) -> tuple[str, int, dict] | None:
    """A line as numbered moves with what each one does, the mover's material balance at its end, and the
    pieces each side loses along it ({colour: ["pawn on a3", ...]})."""
    board = chess.Board(fen)
    parts = []
    lost: dict[chess.Color, list[str]] = {chess.WHITE: [], chess.BLACK: []}
    plies = sans[:max_plies]
    for i, san in enumerate(plies):
        try:
            move = board.parse_san(san)
        except ValueError:
            break
        side = board.turn
        num = f"{board.fullmove_number}." if side == chess.WHITE else (f"{board.fullmove_number}..." if not parts else "")
        notes = []
        captured = board.piece_at(move.to_square) or (board.piece_at(chess.square(chess.square_file(move.to_square), chess.square_rank(move.from_square))) if board.is_en_passant(move) else None)
        if captured:
            what = f"{NAMES[captured.piece_type]} on {chess.square_name(move.to_square)}"
            notes.append(f"takes the {what}")
            lost[captured.color].append(what)
        if move.promotion:
            notes.append(f"promotes to a {NAMES[move.promotion]}")
        before = _targets(board, side)
        board.push(move)
        if board.is_checkmate():
            notes.append("checkmate")
        else:
            if board.is_check():
                notes.append("check")
            reply = None
            if i + 1 < len(plies):
                try:
                    reply = board.parse_san(plies[i + 1])
                except ValueError:
                    pass
            notes += _new_attacks(before, board, side, skip=move.to_square, reply=reply)
        parts.append(f"{num}{san}" + (f" ({', '.join(notes)})" if notes else ""))
    if not parts:
        return None
    return " ".join(parts), _material(board, mover), lost


def _cp(cp: int, mover: chess.Color) -> str:
    """Eval (White's point of view, centipawns, mate encoded as ±10000+n) from the mover's side, in pawns."""
    v = cp if mover == chess.WHITE else -cp
    if abs(v) >= 9000:
        return "a forced mate for them" if v > 0 else "a forced mate against them"
    p = abs(v) / 100
    word = "level" if p < 0.3 else ("slightly " if p < 1.0 else "clearly " if p < 2.5 else "") + (
        ("better" if p < 2.5 else "winning") if v > 0 else ("worse" if p < 2.5 else "losing"))
    return "0.0, level" if round(v / 100, 1) == 0 else f"{v / 100:+.1f} for them, {word}"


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
            text, end, lost = replay
            losses = "; ".join(f"{'White' if c == chess.WHITE else 'Black'} loses the {', the '.join(l)}" for c, l in lost.items() if l)
            lines.append(f"{label} (eval {_cp(line['eval'], mover)}): {text}. Pieces taken: {losses or 'none'}. "
                         f"{side}'s material at the end: {end:+d} (change {end - start:+d}).")
    # The Habit/Slip tag is shown beside the explanation, so the personal model is not repeated in it.
    return "\n".join(lines)


_client: openai.AsyncOpenAI | None = None
_cache: "OrderedDict[str, str]" = OrderedDict()   # keyed by the facts, so a new analysis (other lines) asks again
CACHE_SIZE = 1024


def configured() -> bool:
    return bool(os.environ.get("OPENAI_API_KEY"))


class CoachUnavailable(Exception):
    pass


async def explain(req: dict, fresh: bool = False) -> str:
    """`fresh` skips the cache: the player asked to explain again."""
    key = facts(req)
    if not fresh and key in _cache:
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
            input=key,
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
