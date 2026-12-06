"""/api/personal — the model of one player: would they play this move?  (services/personal.py, ml/)"""
import asyncio

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from services import personal

router = APIRouter(prefix="/api/personal", tags=["personal"])


class Position(BaseModel):
    fen: str
    move: str = Field(pattern=r"^[a-h][1-8][a-h][1-8][qrbn]?$")
    my_rating: int = Field(ge=0, le=4000)
    opp_rating: int = Field(ge=0, le=4000)
    time_class: str = "blitz"


class MovesRequest(BaseModel):
    positions: list[Position] = Field(max_length=personal.MAX_POSITIONS)


@router.get("/{user}")
async def model_info(user: str):
    """Whether this player has a model, and how it scored against plain Maia-2 on their newest games."""
    p = personal.profile(user)
    if not p:
        raise HTTPException(status_code=404, detail="No model for this player")
    ok = await asyncio.to_thread(personal.available, user)
    return {"available": ok, "base": p["base"], "classes": p["classes"], "trained": p.get("trained"), "test": p.get("test")}


@router.post("/{user}/moves")
async def moves(user: str, body: MovesRequest):
    """For each position: the probability this player plays the given move, its rank, and the expected moves."""
    if not personal.profile(user):
        raise HTTPException(status_code=404, detail="No model for this player")
    if not await asyncio.to_thread(personal.available, user):
        raise HTTPException(status_code=503, detail="Personal model not loaded on this server")
    try:
        results = await asyncio.to_thread(personal.predict, user, [p.model_dump() for p in body.positions])
    except (ValueError, KeyError) as e:
        raise HTTPException(status_code=400, detail=f"Bad position: {e}")
    return {"results": results}
