import asyncio
import json
import re
import time
from functools import lru_cache

import chess
import requests
from fastapi import APIRouter, HTTPException, Query, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from services.engine import (
    analyse_game,
    best_move,
    book_lookup,
    eval_position,
    get_opening,
    live_analysis,
    parse_pgn,
)

_tb_session = requests.Session()
_tb_session.headers["User-Agent"] = "mercury-chess/2.0"

router = APIRouter(prefix="/api/analysis", tags=["analysis"])

_SSE_HEADERS = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}


class PgnRequest(BaseModel):
    pgn: str


class FenRequest(BaseModel):
    fen: str
    depth: int = 18
    skill_level: int = 20  # Stockfish Skill Level 0–20 (best-move endpoint)


def _sse(payload: dict) -> str:
    return f"data: {json.dumps(payload, separators=(',', ':'))}\n\n"


def _validate_fen(fen: str) -> str:
    try:
        return chess.Board(fen).fen()
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid FEN: {exc}")


@router.post("/")
async def analyse(body: PgnRequest):
    try:
        return await analyse_game(body.pgn)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/stream")
async def stream_analyse(body: PgnRequest):
    """SSE: progress events, then the full result. Disconnecting cancels the analysis."""
    try:
        parse_pgn(body.pgn)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    queue: asyncio.Queue[dict] = asyncio.Queue()

    def on_progress(analysed: int, total: int) -> None:
        queue.put_nowait({"type": "progress", "analyzed": analysed, "total": total})

    async def run() -> None:
        started = time.perf_counter()
        try:
            result = await analyse_game(body.pgn, on_progress)
            result["duration_ms"] = round((time.perf_counter() - started) * 1000)
            queue.put_nowait({"type": "complete", "result": result})
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            queue.put_nowait({"type": "error", "detail": str(exc)})

    task = asyncio.create_task(run())

    async def generate():
        try:
            while True:
                try:
                    item = await asyncio.wait_for(queue.get(), timeout=10.0)
                except asyncio.TimeoutError:
                    yield _sse({"type": "keepalive"})
                    continue
                yield _sse(item)
                if item["type"] in ("complete", "error"):
                    break
        finally:
            # Client went away (or we finished): never leave engines searching for nobody.
            task.cancel()

    return StreamingResponse(generate(), media_type="text/event-stream", headers=_SSE_HEADERS)


# ---------------------------------------------------------------------------
# Background jobs: a review that keeps going while the phone is away.
# A phone freezes the page (and its in-browser engine) when it goes out of sight; just before that,
# the page hands the game over here and picks up the result when it comes back.
# Kept in memory: a restart loses them, and the page then carries on with its own engine.
# ---------------------------------------------------------------------------

_JOB_ID = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
_JOB_TTL_S = 3600          # finished jobs are kept this long for the page to collect
_MAX_RUNNING_JOBS = 2
_MAX_JOBS = 100
_jobs: dict[str, dict] = {}


def _prune_jobs() -> None:
    now = time.time()
    for job_id, job in list(_jobs.items()):
        if job["status"] != "running" and now - job["updated"] > _JOB_TTL_S:
            _jobs.pop(job_id, None)


def _job_view(job: dict) -> dict:
    return {
        "status": job["status"],
        "analyzed": job["analyzed"],
        "total": job["total"],
        "result": job["result"] if job["status"] == "done" else None,
        "error": job["error"],
    }


@router.post("/jobs", status_code=202)
async def start_job(request: Request):
    """Start a detached review, or return the one already started under this id.

    Body: JSON {"id": client-chosen id, "pgn": ...}, sent as text/plain: it comes from
    navigator.sendBeacon while the page is being hidden, which can't make a CORS preflight.
    """
    try:
        body = json.loads(await request.body())
        job_id, pgn = str(body["id"]), str(body["pgn"])
    except (ValueError, KeyError, TypeError):
        raise HTTPException(status_code=400, detail="Expected JSON {id, pgn}")
    if not _JOB_ID.match(job_id):
        raise HTTPException(status_code=400, detail="Invalid job id")

    _prune_jobs()
    if job_id in _jobs:
        return _job_view(_jobs[job_id])
    try:
        parse_pgn(pgn)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    running = sum(1 for j in _jobs.values() if j["status"] == "running")
    if running >= _MAX_RUNNING_JOBS or len(_jobs) >= _MAX_JOBS:
        raise HTTPException(status_code=429, detail="Too many reviews running")

    job: dict = {"status": "running", "analyzed": 0, "total": 0, "result": None, "error": None, "updated": time.time()}
    _jobs[job_id] = job

    def on_progress(analysed: int, total: int) -> None:
        job.update(analyzed=analysed, total=total, updated=time.time())

    async def run() -> None:
        started = time.perf_counter()
        try:
            result = await analyse_game(pgn, on_progress)
            result["duration_ms"] = round((time.perf_counter() - started) * 1000)
            job.update(status="done", result=result)
        except asyncio.CancelledError:
            job["status"] = "cancelled"
            raise
        except Exception as exc:
            job.update(status="error", error=str(exc))
        finally:
            job["updated"] = time.time()

    job["task"] = asyncio.create_task(run())   # the dict holds the only reference
    return _job_view(job)


@router.get("/jobs/{job_id}")
async def get_job(job_id: str):
    job = _jobs.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="No such job")
    return _job_view(job)


@router.delete("/jobs/{job_id}", status_code=204)
async def cancel_job(job_id: str):
    """The page finished first (or the review was cancelled): stop the engines."""
    job = _jobs.pop(job_id, None)
    if job and job["status"] == "running":
        job["task"].cancel()
    return Response(status_code=204)


@router.get("/live")
async def live(
    fen: str,
    multipv: int = Query(3, ge=1, le=5),
    depth: int = Query(24, ge=1, le=40),
):
    """SSE: engine lines for one position, one event per completed depth.

    A newer /live request replaces this search; closing the connection stops it.
    """
    fen = _validate_fen(fen)

    async def generate():
        agen = live_analysis(fen, multipv=multipv, max_depth=depth)
        try:
            async for update in agen:
                yield _sse(update)
        finally:
            await agen.aclose()

    return StreamingResponse(generate(), media_type="text/event-stream", headers=_SSE_HEADERS)


@router.post("/eval")
async def eval_fen(body: FenRequest):
    return await eval_position(_validate_fen(body.fen), body.depth)


@router.post("/opening")
def opening(body: FenRequest):
    return get_opening(_validate_fen(body.fen))


@router.get("/book")
def book(fen: str = Query(...)):
    """Whether a position is still opening theory (Lichess masters, then the rated DB)."""
    return book_lookup(_validate_fen(fen))


@router.post("/best-move")
def get_best_move(body: FenRequest):
    try:
        return best_move(_validate_fen(body.fen), body.skill_level)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@lru_cache(maxsize=2048)
def _probe_tablebase(fen: str) -> dict | None:
    resp = _tb_session.get("https://tablebase.lichess.ovh/standard", params={"fen": fen}, timeout=5)
    if not resp.ok:
        raise RuntimeError(f"tablebase {resp.status_code}")   # not cached
    return resp.json()


@router.get("/tablebase")
def tablebase(fen: str):
    """Proxy Lichess Syzygy tablebase (≤7 pieces). Results are cached per FEN."""
    fen = _validate_fen(fen)
    if chess.popcount(chess.Board(fen).occupied) > 7:
        return None
    try:
        return _probe_tablebase(fen)
    except Exception:
        return None
