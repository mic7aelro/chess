"""What there is to train on: games and positions per time control.  Usage: python stats.py <username>"""
import sys
from collections import Counter

from games import load, my_positions

# Rough game counts from the plan: the "you" vector works with a few hundred games;
# retraining the top layers needs a few thousand.
STEP_A_GAMES = 300
STEP_B_GAMES = 2000
LOW_CLOCK_S = 10      # moves made with less than this left are mostly panic, not style
OPENING_PLIES = 10    # Maia-2 skips these; we keep them, but it's worth knowing how many there are


def main(user: str) -> None:
    games = load(user)
    if not games:
        raise SystemExit(f"No games in data/{user.lower()}/raw/ yet. Run: python fetch_games.py {user}")

    by_class: dict[str, list] = {}
    for g in games:
        by_class.setdefault(g.time_class, []).append(g)

    print(f"{user}: {len(games)} standard games, {games[0].end:%b %Y} to {games[-1].end:%b %Y}\n")
    for tc in ("blitz", "rapid", "bullet", "daily"):
        gs = by_class.get(tc)
        if not gs:
            continue
        rated = [g for g in gs if g.rated]
        res = Counter(g.result for g in gs)
        pos = [p for g in gs for p in my_positions(g)]
        low = sum(1 for p in pos if p.clock is not None and p.clock < LOW_CLOCK_S)
        early = sum(1 for p in pos if p.ply <= OPENING_PLIES)
        controls = Counter(g.time_control for g in gs).most_common(3)
        training = tc in ("blitz", "rapid")

        print(f"{tc.upper()}{'' if training else '  (not modelled)'}")
        print(f"  games            {len(gs):>6}   ({len(rated)} rated)   W {res['win']} / D {res['draw']} / L {res['loss']}")
        print(f"  time controls    " + ", ".join(f"{fmt_tc(c)} x{n}" for c, n in controls))
        if rated:
            ratings = [g.my_rating for g in rated]
            print(f"  your rating      {rated[0].my_rating} -> {rated[-1].my_rating}   (low {min(ratings)}, high {max(ratings)})")
        print(f"  your positions   {len(pos):>6}   ({len(pos) / len(gs):.0f} per game)")
        print(f"    in the opening {early:>6}   (first {OPENING_PLIES} plies; kept)")
        print(f"    under {LOW_CLOCK_S}s left {low:>6}   (likely dropped as panic moves)")
        if training:
            usable = len(pos) - low
            print(f"  usable           {usable:>6} positions")
            print(f"  step A ('you' vector, ~{STEP_A_GAMES}+ games):  {'ready' if len(gs) >= STEP_A_GAMES else f'{STEP_A_GAMES - len(gs)} more games'}")
            print(f"  step B (top layers, ~{STEP_B_GAMES}+ games):    {'ready' if len(gs) >= STEP_B_GAMES else f'{STEP_B_GAMES - len(gs)} more games'}")
        print()


def fmt_tc(tc: str) -> str:
    """'180+2' -> '3+2', '600' -> '10+0', daily '1/86400' -> '1 day'."""
    if "/" in tc:
        return f"{int(tc.split('/')[1]) // 86400} day"
    base, _, inc = tc.partition("+")
    mins = int(base) / 60
    return f"{mins:g}+{inc or 0}"


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    main(sys.argv[1])
