from dotenv import load_dotenv

load_dotenv()

import logging  # noqa: E402
import os  # noqa: E402
from contextlib import asynccontextmanager  # noqa: E402

from fastapi import FastAPI  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402

from routers.analysis import router as analysis_router  # noqa: E402
from routers.library import router as library_router  # noqa: E402
from routers.personal import router as personal_router  # noqa: E402
from routers.coach import router as coach_router  # noqa: E402
from routers.repertoire import router as repertoire_router  # noqa: E402
from services import engine  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(levelname)s:     [%(name)s] %(message)s")
log = logging.getLogger("startup")


async def _create_indexes() -> None:
    try:
        from db import get_db
        db = get_db()
        try:
            await db["repertoire"].drop_index("fen_1_color_1")
        except Exception:
            pass
        await db["repertoire"].create_index([("fen", 1), ("move", 1), ("color", 1)], unique=True)
        await db["games"].create_index([("savedAt", -1)])
        log.info("MongoDB indexes OK")
    except Exception as exc:
        log.error("MongoDB index creation failed (non-fatal): %s", exc)


@asynccontextmanager
async def lifespan(_: FastAPI):
    await _create_indexes()
    yield
    await engine.shutdown()
    engine.shutdown_play_engine()


app = FastAPI(title="Mercury Chess API", lifespan=lifespan)

_cors_origins = os.environ.get("CORS_ORIGINS", "http://localhost:3000").split(",")
# The desktop app (desktop/, Tauri) loads its page from these origins (macOS/Linux, Windows).
_cors_origins += ["tauri://localhost", "http://tauri.localhost"]
app.add_middleware(CORSMiddleware, allow_origins=_cors_origins, allow_methods=["*"], allow_headers=["*"])

app.include_router(analysis_router)
app.include_router(library_router)
app.include_router(personal_router)
app.include_router(coach_router)
app.include_router(repertoire_router)


@app.get("/health")
def health():
    return {"status": "ok"}
