import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import type { Drill } from './drills';
import { Ladder, LADDER_BANDS, PER_BAND, PuzzleQueue, addRun, themeLabel, drillFromLichess, puzzleFen, rampSlice, themeName, themeTags, type Difficulty, type LichessPuzzle } from './lichessPuzzles';

// A real item from GET /api/puzzle/batch/mix (batch items carry no fen).
const BATCH_ITEM: LichessPuzzle = {
  game: { id: 'ZLVI60Qx', pgn: 'd4 Nf6 c4 c5 d5 e6 Nc3 exd5 Nxd5 d6 Bg5 Nbd7 Nf3 Qa5+ Bd2 Qd8 Bg5 Be7 Nxf6+ Nxf6 e3 Qa5+ Qd2 Qxd2+ Nxd2 Be6 Rd1 O-O-O Be2 d5 O-O dxc4 Bxc4 Bxc4 Nxc4 Rxd1 Rxd1 Rd8 Rxd8+ Kxd8 Na5 Kc7 Bf4+ Kc8 Be5 Ne8 f3 f6 Bg3 Bd8 Nc4 Bc7 Kf2 b5 Nd2 Kd7 b3 Ba5 Ne4 Kc6 Ke2 h6 Kd3 Kd5 Nc3+ Bxc3 Kxc3 a6 e4+ Kc6 Bf2 Nd6 a3 a5 a4 c4 axb5+ Kxb5 bxc4+ Nxc4 Kb3 a4+ Ka2 Kb4 Bd4 Ne5 Bf2 Nd3 Bg3 Nc1+ Kb2 Nd3+ Ka2 Ne5 f4 Nc4 e5 fxe5 fxe5 Kc5 e6 Nd6 e7 Ne8 Ka3 Kd5 Kxa4 Ke6 Kb5 Kxe7 Kc5 Ke6 Bf2 Ke5 Bd4+ Ke4 Bb2 Nf6 Bxf6 gxf6 Kd6 f5 Ke6 f4 h4 Ke3' },
  puzzle: { id: 'Ksy6Q', rating: 1329, solution: ['e6f5', 'h6h5', 'f5g5'], themes: ['endgame', 'master', 'short', 'crushing', 'pawnEndgame'], initialPly: 125 },
};

describe('Lichess puzzles', () => {
  it('reads the position of a batch puzzle from the end of its game', () => {
    const fen = puzzleFen(BATCH_ITEM)!;
    const c = new Chess(fen);
    expect(c.history()).toEqual([]);
    expect(fen.split(' ')[1]).toBe('w');                       // White (the solver) to move
    expect(c.move({ from: 'e6', to: 'f5' }).san).toBe('Kf5');   // solution[0] is legal
  });

  it('prefers the fen Lichess sends', () => {
    expect(puzzleFen({ ...BATCH_ITEM, puzzle: { ...BATCH_ITEM.puzzle, fen: '8/8/8/8/8/8/8/K6k w - - 0 1' } })).toBe('8/8/8/8/8/8/8/K6k w - - 0 1');
  });

  it('makes a drill with readable themes', () => {
    const d = drillFromLichess(BATCH_ITEM)!;
    expect(d).toMatchObject({ id: 'lichess:Ksy6Q', source: 'lichess', rating: 1329, solution: ['e6f5', 'h6h5', 'f5g5'], link: 'https://lichess.org/training/Ksy6Q' });
    expect(d.tags).toEqual(['pawn endgame']);
    expect(d.lastMove).toEqual({ from: 'e4', to: 'e3' });   // …Ke3, the move before the puzzle
  });

  it('names themes', () => {
    expect(themeName('kingsideAttack')).toBe('kingside attack');
    expect(themeName('mateIn2')).toBe('mate in 2');
    expect(themeName('attackingF2F7')).toBe('attacking f2 f7');
    expect(themeTags(['fork', 'short', 'middlegame'])).toEqual(['fork']);
  });
});

const drill = (id: string, rating: number): Drill => ({ id, rating, source: 'lichess', fen: '', solution: ['e2e4'], tags: [], title: id });

describe('rampSlice', () => {
  it('spreads picks over the ratings, easiest first', () => {
    const ds = [1300, 1000, 1200, 1100, 1500, 1400].map((r) => drill(String(r), r));
    expect(rampSlice(ds, 3).map((d) => d.rating)).toEqual([1000, 1300, 1500]);
    expect(rampSlice(ds, 10).map((d) => d.rating)).toEqual([1000, 1100, 1200, 1300, 1400, 1500]);
  });
});

describe('Ladder', () => {
  const BASE: Record<Difficulty, number> = { easiest: 900, easier: 1100, normal: 1300, harder: 1650, hardest: 1850 };
  function fakeLichess() {
    const calls: Difficulty[] = [];
    let n = 0;
    const fetcher = async (_angle: string, difficulty: Difficulty) => {
      calls.push(difficulty);
      return Array.from({ length: 50 }, (_, i) => drill(`p${n++}`, BASE[difficulty] + ((i * 37) % 200)));
    };
    return { calls, fetcher };
  }

  it('climbs: each band in order, ratings never drop within the lower bands', async () => {
    const { calls, fetcher } = fakeLichess();
    const ladder = new Ladder(fetcher);
    const ratings: number[] = [];
    for (let i = 0; i < PER_BAND * 4 + 5; i++) ratings.push((await ladder.next()).rating!);
    expect(calls.slice(0, 5)).toEqual(LADDER_BANDS);
    const lower = ratings.slice(0, PER_BAND * 4);
    expect(lower).toEqual([...lower].sort((a, b) => a - b));
    expect(ratings[PER_BAND * 4]).toBeGreaterThanOrEqual(BASE.hardest);
  });

  it('never repeats a puzzle', async () => {
    let calls = 0;
    // Lichess may send the same puzzles again: the ladder skips them.
    const ladder = new Ladder(async () => { calls++; return [drill('a', 900), drill('b', 1000), drill(`c${calls}`, 1100)]; });
    const ids = [];
    for (let i = 0; i < 5; i++) ids.push((await ladder.next()).id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('leaderboard', () => {
  it('ranks by score, then the hardest puzzle solved', () => {
    const runs = [{ score: 20, top: 1700, at: 1 }, { score: 12, top: 1500, at: 2 }];
    const { runs: after, rank } = addRun(runs, { score: 12, top: 1600, at: 3 });
    expect(rank).toBe(2);
    expect(after.map((r) => r.at)).toEqual([1, 3, 2]);
  });

  it('keeps the best ten', () => {
    const runs = Array.from({ length: 10 }, (_, i) => ({ score: 10 + i, top: 0, at: i }));
    expect(addRun(runs, { score: 1, top: 0, at: 99 }).rank).toBe(0);
    expect(addRun(runs, { score: 50, top: 0, at: 99 }).runs).toHaveLength(10);
  });
});

describe('PuzzleQueue', () => {
  it('asks for the theme and difficulty picked, and skips puzzles already shown', async () => {
    const asked: string[] = [];
    let n = 0;
    const queue = new PuzzleQueue('fork', 'harder', async (angle, difficulty) => {
      asked.push(`${angle}/${difficulty}`);
      n++;
      return [drill('same', 1700), drill(`x${n}`, 1710)];
    });
    const ids = [];
    for (let i = 0; i < 4; i++) ids.push((await queue.next()).id);
    expect(new Set(ids).size).toBe(4);
    expect(ids.filter((id) => id === 'same')).toHaveLength(1);
    expect(new Set(asked)).toEqual(new Set(['fork/harder']));
  });

  it('labels themes for the picker', () => {
    expect(themeLabel('mix')).toBe('Any theme');
    expect(themeLabel('backRankMate')).toBe('Back rank mate');
  });
});
