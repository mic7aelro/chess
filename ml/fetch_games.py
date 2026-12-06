"""Download (or refresh) a player's chess.com archive into data/<user>/raw/.  Usage: python fetch_games.py <username>"""
import sys

from games import fetch

if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    paths = fetch(sys.argv[1])
    print(f"{len(paths)} monthly archives in data/{sys.argv[1].lower()}/raw/")
