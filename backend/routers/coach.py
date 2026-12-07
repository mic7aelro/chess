"""/api/coach — a plain-language explanation of one move (services/coach.py, GPT-6 Luna)."""
from typing import Literal

import chess
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from services import coach

router = APIRouter(prefix="/api/coach", tags=["coach"])


class Line(BaseModel):
    moves: list[str] = Field(max_length=20)
    eval: int


class Habit(BaseModel):
    p: float = Field(ge=0, le=1)
    rank: int = Field(ge=1)
    top: list[dict] = Field(default_factory=list, max_length=5)


class ExplainRequest(BaseModel):
    fen_before: str
    played_san: str = Field(max_length=10)
    classification: str = Field(pattern=r"^(brilliant|great|best|excellent|good|book|inaccuracy|mistake|miss|blunder)$")
    eval_before: int
    eval_after: int
    best_line: Line | None = None
    played_line: Line | None = None
    opening_name: str | None = Field(default=None, max_length=120)
    is_player: bool = False
    player_side: Literal["w", "b"] | None = None   # which side the player is, when the app knows
    habit: Habit | None = None
    fresh: bool = False          # "Explain again": skip the cache


@router.get("/status")
def status():
    return {"available": coach.configured(), "model": coach.MODEL}


@router.post("/explain")
async def explain(body: ExplainRequest):
    try:
        board = chess.Board(body.fen_before)
        board.parse_san(body.played_san)
    except ValueError:
        raise HTTPException(status_code=400, detail="That move isn't legal in that position")
    if not coach.configured():
        raise HTTPException(status_code=503, detail="Explanations aren't set up on this server")
    try:
        result = await coach.explain(body.model_dump(exclude={"fresh"}), fresh=body.fresh)
    except coach.CoachUnavailable as e:
        raise HTTPException(status_code=502, detail=str(e))
    return {**result, "model": coach.MODEL}
