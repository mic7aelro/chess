"""Stockfish integration: batch game review, live position analysis, play-vs-engine.

Batch review runs every position of the game in parallel across a persistent pool of
single-threaded engines (hash cleared per position, so results are deterministic), then
classifies the moves in order. Live analysis uses one multi-threaded engine whose search
is replaced whenever a new position is requested, so scrolling through a game never
queues stale work behind a lock.
"""
from __future__ import annotations

import asyncio
import io
import logging
import os
import threading
import urllib.parse
from typing import Any, AsyncIterator, Awaitable, Callable

import chess
import chess.engine
import chess.pgn
import requests as _requests

from services import classify as cls

log = logging.getLogger("engine")

STOCKFISH_PATH = os.environ.get("STOCKFISH_PATH", "stockfish")
ANALYSIS_DEPTH = int(os.environ.get("ANALYSIS_DEPTH", "18"))


def _cpu_budget() -> int:
    try:
        return len(os.sched_getaffinity(0))  # type: ignore[attr-defined]  # Linux: respects cpusets
    except AttributeError:
        return os.cpu_count() or 2


# Safe defaults: a container may report the host's CPU count, so ENGINE_THREADS (set in
# production) caps everything when present. Override per machine in backend/.env.
ENGINE_THREADS = int(os.environ.get("ENGINE_THREADS", str(max(1, min(_cpu_budget() - 1, 12)))))
ENGINE_WORKERS = int(os.environ.get("ENGINE_WORKERS", str(ENGINE_THREADS)))   # batch review: parallel positions
WORKER_HASH_MB = int(os.environ.get("WORKER_HASH_MB", "64"))                   # per batch worker
ENGINE_HASH_MB = int(os.environ.get("ENGINE_HASH_MB", "256"))                  # live analysis engine
LIVE_MAX_DEPTH = int(os.environ.get("LIVE_MAX_DEPTH", "24"))


# ---------------------------------------------------------------------------
# Scores
# ---------------------------------------------------------------------------

def _normalise_score(score: chess.engine.PovScore, turn: chess.Color) -> int:
    """Centipawns from `turn`'s POV; mate in n → 10000 + n, mated in n → -10000 - n."""
    pov = score.pov(turn)
    if pov.is_mate():
        mate_in = pov.mate() or 0
        return (cls.MATE_BASE + mate_in) if mate_in > 0 else (-cls.MATE_BASE + mate_in)
    return pov.score() or 0


def _terminal_score(board: chess.Board) -> int | None:
    """Score for a finished game (side-to-move POV), or None if the game goes on."""
    if board.is_checkmate():
        return -cls.MATE_BASE
    if board.is_stalemate() or board.is_insufficient_material():
        return 0
    return None


# ---------------------------------------------------------------------------
# Batch worker pool (async, persistent)
# ---------------------------------------------------------------------------

class _EnginePool:
    def __init__(self, size: int) -> None:
        self.size = size
        self._idle: asyncio.Queue[chess.engine.UciProtocol] | None = None
        self._init_lock = asyncio.Lock()

    async def _spawn(self) -> chess.engine.UciProtocol:
        _, engine = await chess.engine.popen_uci(STOCKFISH_PATH)
        await engine.configure({"Threads": 1, "Hash": WORKER_HASH_MB})
        return engine

    async def _ensure(self) -> asyncio.Queue:
        async with self._init_lock:
            if self._idle is None:
                engines = await asyncio.gather(*(self._spawn() for _ in range(self.size)))
                self._idle = asyncio.Queue()
                for e in engines:
                    self._idle.put_nowait(e)
                log.info("engine pool: %d workers × 1 thread, %d MB hash each", self.size, WORKER_HASH_MB)
        return self._idle

    async def analyse(self, board: chess.Board, multipv: int) -> list[dict]:
        idle = await self._ensure()
        engine = await idle.get()
        try:
            # A fresh `game` object sends ucinewgame → hash cleared → same input, same output.
            return await engine.analyse(
                board, chess.engine.Limit(depth=ANALYSIS_DEPTH), multipv=multipv, game=object())
        except chess.engine.EngineTerminatedError:
            engine = await self._spawn()
            return await engine.analyse(
                board, chess.engine.Limit(depth=ANALYSIS_DEPTH), multipv=multipv, game=object())
        finally:
            # On cancellation python-chess sends `stop`; the next command waits for the
            # engine to settle, so the worker can go straight back to the pool.
            idle.put_nowait(engine)

    async def close(self) -> None:
        if self._idle is None:
            return
        while not self._idle.empty():
            try:
                await self._idle.get_nowait().quit()
            except Exception:
                pass
        self._idle = None


_pool = _EnginePool(ENGINE_WORKERS)
# Playing explanation lines further: two at a time at most (best + played), so two small workers, not the review pool.
_line_pool = _EnginePool(2)


# ---------------------------------------------------------------------------
# Live analysis engine (async, one search at a time, latest request wins)
# ---------------------------------------------------------------------------

_live_engine: chess.engine.UciProtocol | None = None
_live_lock = asyncio.Lock()


async def _get_live_engine() -> chess.engine.UciProtocol:
    global _live_engine
    if _live_engine is None or _live_engine.returncode.done():
        _, _live_engine = await chess.engine.popen_uci(STOCKFISH_PATH)
        await _live_engine.configure({"Threads": ENGINE_THREADS, "Hash": ENGINE_HASH_MB})
        log.info("live engine: %d threads, %d MB hash", ENGINE_THREADS, ENGINE_HASH_MB)
    return _live_engine


def _extract_lines(board: chess.Board, infos: list[dict]) -> list[dict]:
    lines = []
    for info in infos:
        pv = info.get("pv") or []
        if not pv or "score" not in info:
            continue
        tmp = board.copy(stack=False)
        san_moves: list[str] = []
        for move in pv[:16]:
            try:
                san_moves.append(tmp.san(move))
                tmp.push(move)
            except Exception:
                break
        score = _normalise_score(info["score"], board.turn)
        lines.append({
            "san": san_moves[0] if san_moves else "",
            "uci": pv[0].uci(),
            "moves": san_moves,
            "eval": score if board.turn == chess.WHITE else -score,
        })
    return lines


async def live_analysis(fen: str, multipv: int = 3, max_depth: int = LIVE_MAX_DEPTH) -> AsyncIterator[dict]:
    """Yield {depth, eval, lines} each time the search completes a new depth.

    Starting another live analysis cancels this one (python-chess replaces the running
    command), and so does closing the generator (client disconnect).
    """
    board = chess.Board(fen)
    terminal = _terminal_score(board)
    if terminal is not None or board.is_game_over():
        score = terminal or 0
        yield {"depth": 0, "eval": score if board.turn == chess.WHITE else -score, "lines": [], "done": True}
        return

    multipv = max(1, min(multipv, board.legal_moves.count()))
    async with _live_lock:
        engine = await _get_live_engine()
        analysis = await engine.analysis(board, chess.engine.Limit(depth=max_depth), multipv=multipv)

    last_depth = 0
    try:
        async for info in analysis:
            depth = info.get("depth") or 0
            # Emit once per completed depth, when every PV line has reached it.
            if "score" not in info or not info.get("pv"):
                continue
            if depth <= last_depth or info.get("multipv", 1) != multipv:
                continue
            infos = [i for i in analysis.multipv if i.get("depth") == depth]
            if len(infos) < multipv:
                continue
            last_depth = depth
            lines = _extract_lines(board, infos)
            if lines:
                yield {"depth": depth, "eval": lines[0]["eval"], "lines": lines, "done": False}
        if analysis.multipv:
            lines = _extract_lines(board, analysis.multipv)
            if lines:
                yield {"depth": analysis.multipv[0].get("depth", last_depth), "eval": lines[0]["eval"],
                       "lines": lines, "done": True}
    finally:
        analysis.stop()


async def principal_variation(board: chess.Board) -> list[chess.Move]:
    """The engine's main line from `board` at review depth (deterministic: hash cleared per search)."""
    infos = await _line_pool.analyse(board, multipv=1)
    return list(infos[0].get("pv", [])) if infos else []


async def eval_position(fen: str, depth: int = 18) -> dict[str, Any]:
    """One-shot evaluation (kept for API compatibility)."""
    result: dict[str, Any] = {"eval": 0, "top_lines": [], "depth": 0}
    board = chess.Board(fen)
    async for update in live_analysis(fen, multipv=3, max_depth=depth):
        result = {"eval": update["eval"], "top_lines": update["lines"], "depth": update["depth"]}
    result["is_white_to_move"] = board.turn == chess.WHITE
    return result


async def shutdown() -> None:
    global _live_engine
    await _pool.close()
    await _line_pool.close()
    if _live_engine is not None:
        try:
            await _live_engine.quit()
        except Exception:
            pass
        _live_engine = None


# ---------------------------------------------------------------------------
# Opening book (Lichess explorer) — sequential with early exit, cached per FEN
# ---------------------------------------------------------------------------

_OPENING_URLS = [
    "https://explorer.lichess.ovh/masters?fen={fen}&moves=1&topGames=0&recentGames=0",
    "https://explorer.lichess.ovh/lichess?variant=standard&speeds=blitz,rapid,classical"
    "&ratings=2000,2200,2500&fen={fen}&moves=1&topGames=0&recentGames=0",
]
_LICHESS_TOKEN: str | None = os.environ.get("LICHESS_TOKEN")
_BOOK_MAX_PLY = 20

_book_cache: dict[str, tuple[bool, dict | None]] = {}
_book_cache_lock = threading.Lock()
_thread_local = threading.local()


def _get_session() -> _requests.Session:
    if not hasattr(_thread_local, "session"):
        sess = _requests.Session()
        sess.headers.update({"User-Agent": "mercury-chess/2.0", "Accept": "application/json"})
        if _LICHESS_TOKEN:
            sess.headers["Authorization"] = f"Bearer {_LICHESS_TOKEN}"
        _thread_local.session = sess
    return _thread_local.session


def _book_key(fen: str) -> str:
    return " ".join(fen.split(" ")[:4])  # ignore move counters


def _fetch_opening(fen: str) -> tuple[bool, dict | None]:
    """(in_theory, {'name', 'eco'} | None). Successful lookups are cached; failures are not."""
    key = _book_key(fen)
    with _book_cache_lock:
        if key in _book_cache:
            return _book_cache[key]
    encoded = urllib.parse.quote(fen, safe="")
    failed = False
    for url_tpl in _OPENING_URLS:
        try:
            resp = _get_session().get(url_tpl.format(fen=encoded), timeout=4)
            if resp.status_code == 401:
                log.warning("book: 401 from Lichess — set LICHESS_TOKEN")
                return False, None
            resp.raise_for_status()
            data = resp.json()
        except Exception as exc:
            log.warning("book: lookup failed: %s", exc)
            failed = True
            continue
        if not data.get("moves"):
            continue
        opening = data.get("opening") or {}
        result = (True, {"name": opening["name"], "eco": opening.get("eco", "")} if opening.get("name") else None)
        with _book_cache_lock:
            _book_cache[key] = result
        return result
    result = (False, None)
    if not failed:
        with _book_cache_lock:
            _book_cache[key] = result
    return result


def _collect_book_moves(moves: list[chess.Move], start: chess.Board) -> tuple[dict[int, dict], dict | None]:
    """Walk the game until it leaves theory. Returns ({ply after move: opening}, last opening)."""
    board = start.copy(stack=False)
    book_by_ply: dict[int, dict] = {}
    last_opening: dict | None = None
    for move in moves[:_BOOK_MAX_PLY]:
        in_theory, info = _fetch_opening(board.fen())
        if not in_theory:
            break
        board.push(move)
        book_by_ply[board.ply()] = info or {}
        if info:
            last_opening = info
    return book_by_ply, last_opening


def get_opening(fen: str) -> dict:
    _, info = _fetch_opening(fen)
    return info or {}


def book_lookup(fen: str) -> dict:
    """{'in_theory': bool, 'name'?, 'eco'?} — used by the in-browser review for book moves."""
    in_theory, info = _fetch_opening(fen)
    return {"in_theory": in_theory, **(info or {})}


# ---------------------------------------------------------------------------
# Game review
# ---------------------------------------------------------------------------

def parse_pgn(pgn_text: str) -> chess.pgn.Game:
    game = chess.pgn.read_game(io.StringIO(pgn_text))
    if game is None or game.errors:
        raise ValueError("Invalid PGN" + (f": {game.errors[0]}" if game and game.errors else ""))
    return game


ProgressFn = Callable[[int, int], Awaitable[None] | None]


async def analyse_game(pgn_text: str, on_progress: ProgressFn | None = None) -> dict[str, Any]:
    """Analyse a full game. on_progress(analysed_positions, total_positions) as work completes.

    Cancelling the calling task cancels every outstanding engine search.
    """
    game = parse_pgn(pgn_text)
    start = game.board()
    moves = [node.move for node in game.mainline()]
    if not moves:
        raise ValueError("PGN has no moves")

    # Every position: the start plus one after each move.
    boards: list[chess.Board] = [start.copy(stack=False)]
    for move in moves:
        nxt = boards[-1].copy(stack=False)
        nxt.push(move)
        boards.append(nxt)
    total = len(boards)

    async def report(done: int) -> None:
        if on_progress:
            r = on_progress(done, total)
            if asyncio.iscoroutine(r):
                await r

    await report(0)

    infos: list[list[dict] | None] = [None] * total
    done = 0

    async def run(i: int) -> None:
        nonlocal done
        b = boards[i]
        if _terminal_score(b) is None and not b.is_game_over():
            infos[i] = await _pool.analyse(b, multipv=2)
        else:
            infos[i] = []
        done += 1
        await report(done)

    book_task = asyncio.create_task(asyncio.to_thread(_collect_book_moves, moves, start))
    tasks = [asyncio.create_task(run(i)) for i in range(total)]
    try:
        await asyncio.gather(*tasks)
        book_by_ply, last_opening = await book_task
    except BaseException:
        for t in tasks:
            t.cancel()
        book_task.cancel()
        raise

    # Scores from the side to move's POV, per position.
    def best_score(i: int) -> int:
        terminal = _terminal_score(boards[i])
        if terminal is not None:
            return terminal
        lines = infos[i] or []
        return _normalise_score(lines[0]["score"], boards[i].turn) if lines else 0

    scores = [best_score(i) for i in range(total)]
    evals_white = [s if boards[i].turn == chess.WHITE else -s for i, s in enumerate(scores)]

    # Theory ends at the first move that throws away the evaluation, even if masters have played it.
    # (The game's opening name stays: those moves were still played in that opening.)
    keep = cls.book_length(len(book_by_ply), scores)
    book_by_ply = {p: book_by_ply[p] for p in sorted(book_by_ply)[:keep]}

    # Opening names propagate forward through the book phase.
    opening_by_ply: dict[int, dict] = {}
    current: dict | None = None
    for ply in sorted(book_by_ply):
        if book_by_ply[ply].get("name"):
            current = book_by_ply[ply]
        if current:
            opening_by_ply[ply] = current

    out_moves: list[dict] = []
    for i, move in enumerate(moves):
        before = boards[i]
        after = boards[i + 1]
        ply = i + 1
        lines = infos[i] or []
        reply = (infos[i + 1] or [{}])[0].get("pv") if i + 1 < len(infos) else None

        score_before = scores[i]
        score_after = -scores[i + 1]             # mover's POV
        best_move = lines[0]["pv"][0] if lines and lines[0].get("pv") else None
        second = _normalise_score(lines[1]["score"], before.turn) if len(lines) > 1 else None
        is_book = after.ply() in book_by_ply
        if is_book:
            classification = "book"
        else:
            classification = cls.classify(
                score_before,
                score_after,
                is_top_move=best_move == move,
                sacrifice_cp=cls.sacrifice_value(before, move, reply),
                second_best=second,
                threatens_mate=cls.mate_threat(before, move) is not None,
            )
        book_info = opening_by_ply.get(after.ply(), {})
        out_moves.append({
            "ply": ply,
            "san": before.san(move),
            "uci": move.uci(),
            "from_sq": chess.square_name(move.from_square),
            "to_sq": chess.square_name(move.to_square),
            "eval": evals_white[i + 1],
            "eval_before": evals_white[i],
            "cp_loss": cls.cp_loss(score_before, score_after),
            "classification": classification,
            "best_san": before.san(best_move) if best_move else None,
            "best_uci": best_move.uci() if best_move else None,
            "is_book": is_book,
            "opening_name": book_info.get("name"),
            "opening_eco": book_info.get("eco"),
            "fen": after.fen(),
            "top_lines": [],     # fetched live by the frontend
            "alt_lines": [],
        })

    # Plies are numbered from the start position's side; a game from a FEN with Black to
    # move starts at ply 2 so that odd plies stay White's.
    first_ply = 1 if start.turn == chess.WHITE else 2
    for m in out_moves:
        m["ply"] += first_ply - 1
    acc = cls.game_accuracy(evals_white, [(m["ply"], not m["is_book"]) for m in out_moves])

    def acpl(white: bool) -> float | None:
        losses = [m["cp_loss"] for m in out_moves if not m["is_book"] and (m["ply"] % 2 == 1) == white]
        return sum(losses) / len(losses) if losses else None

    def side(pct: float | None, white: bool) -> dict:
        pct = 100.0 if pct is None else pct
        return {"accuracy": round(pct, 1), "elo": cls.elo_from_acpl(acpl(white))}

    return {
        "headers": dict(game.headers),
        "starting_fen": start.fen(),
        "initial_lines": [],
        "moves": out_moves,
        "opening": last_opening,
        "white": side(acc["white"], True),
        "black": side(acc["black"], False),
        "depth": ANALYSIS_DEPTH,
    }


# ---------------------------------------------------------------------------
# Play vs engine (sync engine in the threadpool; separate from analysis engines)
# ---------------------------------------------------------------------------

_play_engine: chess.engine.SimpleEngine | None = None
_play_engine_skill: int = -1
_play_lock = threading.Lock()

# Play levels: Skill Level + a think time, no UCI_Elo (it played far below its label). Mirrors
# frontend/src/lib/engine/strength.ts, where the measurements are.
_SKILL_CONFIG: dict[int, dict] = {
    0:  {"skill": 0,  "time": 0.05},   # Easy
    5:  {"skill": 3,  "time": 0.15},   # Medium
    11: {"skill": 5,  "time": 0.5},    # Hard
    16: {"skill": 8,  "time": 1.0},    # Expert
    20: {"skill": 20, "time": 1.0},    # full strength
}


def _get_play_engine(skill_level: int) -> tuple[chess.engine.SimpleEngine, float]:
    global _play_engine, _play_engine_skill
    if _play_engine is None:
        _play_engine = chess.engine.SimpleEngine.popen_uci(STOCKFISH_PATH)
        _play_engine.configure({"Threads": max(1, ENGINE_THREADS // 2), "Hash": 64})
        _play_engine_skill = -1
    cfg = _SKILL_CONFIG.get(skill_level, _SKILL_CONFIG[20])
    if skill_level != _play_engine_skill:
        _play_engine.configure({"UCI_LimitStrength": False, "Skill Level": cfg["skill"]})
        _play_engine_skill = skill_level
    return _play_engine, cfg["time"]


def best_move(fen: str, skill_level: int = 20) -> dict[str, Any]:
    board = chess.Board(fen)
    if board.is_game_over():
        return {"move": None, "san": None, "from_sq": None, "to_sq": None, "fen": fen}
    with _play_lock:
        engine, think_time = _get_play_engine(skill_level)
        result = engine.play(board, chess.engine.Limit(time=think_time))
    move = result.move
    san = board.san(move)
    board.push(move)
    return {
        "move": move.uci(),
        "san": san,
        "from_sq": chess.square_name(move.from_square),
        "to_sq": chess.square_name(move.to_square),
        "fen": board.fen(),
    }


def shutdown_play_engine() -> None:
    global _play_engine
    if _play_engine is not None:
        try:
            _play_engine.quit()
        except Exception:
            pass
        _play_engine = None
