"""A player's chess.com games: download the archive, then read it back as parsed games.

    python fetch_games.py mic7aelro      # download / refresh  -> data/mic7aelro/raw/YYYY-MM.json
    python stats.py mic7aelro            # what is there to train on

chess.com's public API needs no key. It asks clients to say who they are: set CHESSCOM_CONTACT
(an email or URL) and it is added to the User-Agent.
"""
from __future__ import annotations

import io
import json
import os
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

import chess
import chess.pgn
import requests

API = "https://api.chess.com/pub/player"
DATA = Path(__file__).parent / "data"


def raw_dir(user: str) -> Path:
    return DATA / user.lower() / "raw"


def _session() -> requests.Session:
    s = requests.Session()
    contact = os.environ.get("CHESSCOM_CONTACT", "").strip()
    s.headers["User-Agent"] = "chess-ml/0.1" + (f" (contact: {contact})" if contact else "")
    return s


def _get(s: requests.Session, url: str) -> dict:
    for attempt in range(5):
        r = s.get(url, timeout=30)
        if r.status_code == 429:          # rate limited: back off and retry
            time.sleep(2 ** attempt)
            continue
        if r.status_code == 404:
            raise SystemExit(f"chess.com has no player or archive at {url}")
        r.raise_for_status()
        return r.json()
    raise SystemExit(f"chess.com kept rate-limiting {url}")


def fetch(user: str) -> list[Path]:
    """Download every monthly archive. Past months are fetched once; the current month is always refreshed."""
    user = user.lower()
    out = raw_dir(user)
    out.mkdir(parents=True, exist_ok=True)
    s = _session()
    archives = _get(s, f"{API}/{user}/games/archives")["archives"]
    now = datetime.now(timezone.utc)
    current = f"{now.year:04d}-{now.month:02d}"
    paths = []
    for url in archives:                 # serial requests: chess.com allows these without limits
        year, month = url.rstrip("/").split("/")[-2:]
        path = out / f"{year}-{month}.json"
        if not path.exists() or path.stem == current:
            path.write_text(json.dumps(_get(s, url)))
            print(f"  fetched {path.stem}")
        paths.append(path)
    return paths


@dataclass
class Game:
    url: str
    end: datetime
    time_class: str           # bullet / blitz / rapid / daily
    time_control: str
    rated: bool
    colour: chess.Color       # the player's colour
    my_rating: int
    opp_rating: int
    result: str               # win / draw / loss, for the player
    pgn: chess.pgn.Game


DRAWS = {"agreed", "repetition", "stalemate", "insufficient", "50move", "timevsinsufficient"}


def load(user: str) -> list[Game]:
    """Standard-chess games from the downloaded archive, oldest first."""
    user = user.lower()
    games: list[Game] = []
    for path in sorted(raw_dir(user).glob("*.json")):
        for g in json.loads(path.read_text()).get("games", []):
            if g.get("rules") != "chess" or not g.get("pgn"):
                continue
            white = g["white"]["username"].lower() == user
            me, opp = (g["white"], g["black"]) if white else (g["black"], g["white"])
            pgn = chess.pgn.read_game(io.StringIO(g["pgn"]))
            if pgn is None or pgn.errors:
                continue
            games.append(Game(
                url=g["url"],
                end=datetime.fromtimestamp(g["end_time"], timezone.utc),
                time_class=g["time_class"],
                time_control=g["time_control"],
                rated=g.get("rated", False),
                colour=chess.WHITE if white else chess.BLACK,
                my_rating=me["rating"],
                opp_rating=opp["rating"],
                result="win" if me["result"] == "win" else "draw" if me["result"] in DRAWS else "loss",
                pgn=pgn,
            ))
    games.sort(key=lambda g: g.end)
    return games


@dataclass
class Position:
    """One training example: a position where it was the player's move, and what they played."""
    fen: str
    move: str                 # UCI
    ply: int                  # 1-based ply of this move
    clock: float | None       # seconds left after the move ([%clk]), if recorded


def my_positions(game: Game) -> list[Position]:
    out = []
    board = game.pgn.board()
    for node in game.pgn.mainline():
        if board.turn == game.colour:
            out.append(Position(board.fen(), node.move.uci(), board.ply() + 1, node.clock()))
        board.push(node.move)
    return out
