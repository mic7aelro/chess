"""Explain a move in plain language with OpenAI's GPT-6 Luna, from facts the engine already established.

Language models are poor at calculating chess, so the model is never asked to find anything: python-chess
replays Stockfish's lines here and lists exactly what happens in them (moves, captures, checks, the
pieces each move newly attacks and could win, material at the end, evals). The model's only job is to
put those facts into two to four clear sentences, and the prompt forbids anything the facts don't show. Answers are cached per position and move.

Needs OPENAI_API_KEY; without it the endpoint reports 503 and the app shows no Explain button.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
from collections import OrderedDict

import openai
import chess

from services.classify import see

log = logging.getLogger("coach")

MODEL = os.environ.get("COACH_MODEL", "gpt-6-luna")
EFFORT = os.environ.get("COACH_EFFORT", "low")   # reasoning effort: none / low / medium (default) / high ...
# Lines are played out to this many plies with the server's Stockfish before the model sees them: the stored
# review lines stop after 10, often before the point shows (a rook that wins pawns, a passer that runs).
LINE_PLIES = int(os.environ.get("COACH_LINE_PLIES", "20"))
# ...and further, up to this, while nothing happens in them: in a closed endgame the point (a king that breaks in)
# can be 15 moves away, and a line that stays quiet that long is itself the fact (the position is locked).
MAX_LINE_PLIES = int(os.environ.get("COACH_MAX_LINE_PLIES", "40"))
QUIET_PLIES = 12               # this many moves without a capture or pawn move at a line's end: it's locked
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
- Every concrete claim (a piece is lost, a square is attacked, a line wins material, mate follows) must be visible in the facts. Never invent tactics, threats or squares the lines don't show. If the lines show no tactic and no material changing hands, say so plainly (the difference is positional and the lines don't show a tactic), then name the better move and what the facts do show about it. Never pad with what doesn't happen (e.g. "changes no material").
- Use the attacks to say why a move works or fails (a fork, a hanging piece, a piece left undefended). Most attacks are answered at once (the piece moves or the attacker is taken): mention only those that change the outcome. An attack on the last move of a line is unresolved: say it threatens the piece, not that it wins it.
- Lines were played out further by the engine, so the deciding moment may come late in a line: look for it there (a piece or pawns that fall, a passed pawn that runs), and say it comes later.
- Material counts cover only the moves shown, and lines are cut short. When a line's material change disagrees with its evaluation, trust the evaluation: never say a move wins material when the evaluation says it loses.
- Address the player as "you" and their pieces as "your". When the move is their opponent's, say so (e.g. "Black's 28...gxf5+") and explain what it gives the player or costs them. If the facts don't say which side the player is, use White and Black.
- When a line ends locked (only moves back and forth, nothing can change), say that it leads to a locked, drawn-looking position; when the other line instead lets a king or pieces in and things start falling, that contrast is the point.
- Two or three sentences, under 60 words, plain prose: no headings, lists or markdown.
- Write moves exactly as the lines give them, with their move number the first time (e.g. 26.Rb1, 26...Rxb3): the player can click a move to see that line on the board."""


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


def _passed(board: chess.Board, sq: chess.Square, colour: chess.Color) -> bool:
    """No enemy pawn ahead of this pawn on its own or a neighbouring file."""
    f, r = chess.square_file(sq), chess.square_rank(sq)
    for s in board.pieces(chess.PAWN, not colour):
        if abs(chess.square_file(s) - f) <= 1 and (chess.square_rank(s) > r if colour == chess.WHITE else chess.square_rank(s) < r):
            return False
    return True


def _replay(fen: str, sans: list[str], mover: chess.Color, max_plies: int = MAX_LINE_PLIES) -> tuple[str, int, dict, tuple[int, bool]] | None:
    """A line as numbered moves with what each one does, the mover's material balance at its end, the pieces
    each side loses along it ({colour: ["pawn on a3", ...]}), and its quiet tail: (moves at the end without a
    capture or pawn move, whether those were all king moves)."""
    board = chess.Board(fen)
    parts = []
    lost: dict[chess.Color, list[str]] = {chess.WHITE: [], chess.BLACK: []}
    quiet, kings_only = 0, True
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
        pawn_move = board.piece_type_at(move.from_square) == chess.PAWN and not move.promotion
        if captured or board.piece_type_at(move.from_square) == chess.PAWN:
            quiet, kings_only = 0, True
        else:
            quiet += 1
            kings_only = kings_only and board.piece_type_at(move.from_square) == chess.KING
        board.push(move)
        if pawn_move and _passed(board, move.to_square, side):
            to_go = 7 - chess.square_rank(move.to_square) if side == chess.WHITE else chess.square_rank(move.to_square)
            owner = "White" if side == chess.WHITE else "Black"
            notes.append(f"{owner} now has a passed pawn on {chess.square_name(move.to_square)}, {to_go} square{'s' if to_go > 1 else ''} from promoting")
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
    return " ".join(parts), _material(board, mover), lost, (quiet, kings_only)


def _cp(cp: int, mover: chess.Color) -> str:
    """Eval (White's point of view, centipawns, mate encoded as ±10000+n) in words from the mover's side, naming
    the side: "for them" was read the wrong way round when the mover was the player's opponent."""
    side = "White" if mover == chess.WHITE else "Black"
    v = cp if mover == chess.WHITE else -cp
    if abs(v) >= 9000:
        return f"a forced mate for {side}" if v > 0 else f"a forced mate against {side}"
    p = abs(v) / 100
    if p < 0.3:
        return f"level ({v / 100:+.1f})" if round(v / 100, 1) else "level (0.0)"
    word = ("slightly " if p < 1.0 else "clearly " if p < 2.5 else "") + (
        ("better" if p < 2.5 else "winning") if v > 0 else ("worse" if p < 2.5 else "losing"))
    return f"{side} {'is ' + word} ({v / 100:+.1f} for {side})"


def _snapshot(fen: str, sans: list[str]) -> str:
    """Where a line ends: both kings, and every passed pawn (what endgames are decided by)."""
    board = chess.Board(fen)
    for san in sans[:MAX_LINE_PLIES]:
        try:
            board.push_san(san)
        except ValueError:
            break
    parts = []
    for colour, name in ((chess.WHITE, "White"), (chess.BLACK, "Black")):
        king = board.king(colour)
        passed = sorted(chess.square_name(s) for s in board.pieces(chess.PAWN, colour) if _passed(board, s, colour))
        parts.append(f"{name}'s king on {chess.square_name(king) if king is not None else '?'}, "
                     f"passed pawns: {', '.join(passed) if passed else 'none'}")
    return "At the end: " + "; ".join(parts) + "."


def facts(req: dict) -> str:
    board = chess.Board(req["fen_before"])
    mover = board.turn
    side = "White" if mover == chess.WHITE else "Black"
    player = {"w": chess.WHITE, "b": chess.BLACK}.get(req.get("player_side") or "")
    is_player = player == mover if player is not None else bool(req.get("is_player"))
    who = ("the player you are coaching" if is_player
           else "their opponent: the player you are coaching is " + ("White" if player == chess.WHITE else "Black") if player is not None
           else side)
    start = _material(board, mover)
    lines = []
    if player is not None:
        me, them = ("White", "Black") if player == chess.WHITE else ("Black", "White")
        lines.append(f"Reader: you are writing to the {me} player. \"You\" and \"your\" mean {me}; {them} is \"your opponent\" or \"{them}\". "
                     + ("This move is their own." if is_player else f"This move was played by {them}, their opponent: never call it theirs."))
    lines += [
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
            text, end, lost, (quiet, kings_only) = replay
            losses = "; ".join(f"{'White' if c == chess.WHITE else 'Black'} loses the {', the '.join(l)}" for c, l in lost.items() if l)
            entry = f"{label} (eval {_cp(line['eval'], mover)}): {text}."
            if losses and end == start:
                entry += f" Pieces taken: {losses}; material stays even (an exchange)."
            elif losses:
                entry += f" Pieces taken: {losses}. {side}'s material at the end: {end:+d} (change {end - start:+d})."
            entry += " " + _snapshot(req["fen_before"], line["moves"])
            if quiet >= QUIET_PLIES:
                movers = "the kings" if kings_only else "pieces"
                entry += (f" Its last {quiet} moves are only {movers} moving back and forth, with no captures or pawn moves:"
                          " nothing changes, the position is locked.")
            lines.append(entry)               # nothing taken: no material sentence for the model to pad with
    # The Habit/Slip tag is shown beside the explanation, so the personal model is not repeated in it.
    return "\n".join(lines)


_client: openai.AsyncOpenAI | None = None
_cache: "OrderedDict[str, dict]" = OrderedDict()
CACHE_SIZE = 1024


def configured() -> bool:
    return bool(os.environ.get("OPENAI_API_KEY"))


class CoachUnavailable(Exception):
    pass


async def _extend(fen: str, sans: list[str]) -> list[str]:
    """The line's legal moves, played on by Stockfish from where it stops: to LINE_PLIES, then on (to at most
    MAX_LINE_PLIES) until something happens after the opening exchange, a capture or a promotion, with a
    move left to answer it. Ten engine moves per search, so every move comes from a fresh, deep search.

    Without an engine (or if it fails) the line comes back as it was: the explanation just sees less.
    """
    board = chess.Board(fen)
    out: list[str] = []
    last_event = -1                              # ply of the last capture or promotion after the first two
    for san in sans[:MAX_LINE_PLIES]:
        try:
            move = board.parse_san(san)
        except ValueError:
            break
        if len(out) >= 2 and (board.is_capture(move) or move.promotion):
            last_event = len(out)
        board.push(move)
        out.append(san)

    def done() -> bool:
        return (not out or board.is_game_over() or len(out) >= MAX_LINE_PLIES
                or (len(out) >= LINE_PLIES and 0 <= last_event <= len(out) - 2))

    while not done():
        try:
            from services import engine          # imported here: tests and engine-less setups never start Stockfish
            pv = await engine.principal_variation(board)
        except Exception as e:                    # FileNotFoundError when stockfish isn't installed, engine crashes, ...
            log.warning("coach: couldn't extend a line with the engine: %r", e)
            break
        if not pv:
            break
        for move in pv[:10]:
            if move not in board.legal_moves or done():
                break
            if board.is_capture(move) or move.promotion:
                last_event = len(out)
            out.append(board.san(move))
            board.push(move)
    return out


async def explain(req: dict, fresh: bool = False) -> dict:
    """{"text", "lines": {"best": [...], "played": [...]}}: the explanation and the (played-out) lines it was
    written from, so the page can link the moves it names. `fresh` skips the cache ("Explain again")."""
    rkey = json.dumps(req, sort_keys=True)     # keyed by the request: a new analysis (other lines) asks again
    if not fresh and rkey in _cache:
        _cache.move_to_end(rkey)
        return _cache[rkey]

    names = {"best_line": "best", "played_line": "played"}
    present = [k for k in names if req.get(k) and req[k].get("moves")]
    extended = await asyncio.gather(*(_extend(req["fen_before"], req[k]["moves"]) for k in present))
    req = {**req, **{k: {**req[k], "moves": m} for k, m in zip(present, extended)}}
    lines = {names[k]: m for k, m in zip(present, extended)}
    key = facts(req)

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

    result = {"text": text, "lines": lines}
    _cache[rkey] = result
    if len(_cache) > CACHE_SIZE:
        _cache.popitem(last=False)
    return result
