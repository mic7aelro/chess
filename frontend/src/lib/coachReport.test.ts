import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import {
  MIN_GAMES, buildReport, matches, mergeGames, phaseOf, suggest, summarize, trainerLineFor,
  type CoachGame, type Phase,
} from './coachReport';
import type { AnalysisResult, Classification, MoveEval } from '../types';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** A reviewed game: each move with its classification and the White-POV eval after it. */
function game(moves: [string, Classification, number][], headers: Record<string, string> = {}): AnalysisResult {
  const board = new Chess();
  let prev = 20;
  const out: MoveEval[] = moves.map(([san, cls, ev], i) => {
    const m = board.move(san);
    const e: MoveEval = {
      ply: i + 1, san: m.san, uci: m.lan, from_sq: m.from, to_sq: m.to, eval: ev, eval_before: prev, cp_loss: 0,
      classification: cls, is_book: cls === 'book', fen: board.fen(), top_lines: [], alt_lines: [], played_line: null,
    };
    prev = ev;
    return e;
  });
  return {
    headers: { White: 'You', Black: 'Bot', Result: '0-1', Date: '2026.12.01', ...headers },
    starting_fen: START, initial_lines: [], moves: out,
    white: { accuracy: 71.4, elo: 0 }, black: { accuracy: 90, elo: 0 },
  };
}

const SCHOLAR = game([
  ['e4', 'book', 30], ['e5', 'book', 30], ['Bc4', 'good', 20], ['Nc6', 'best', 20],
  ['Nf3', 'inaccuracy', -60], ['Nf6', 'best', -60], ['Ng5', 'blunder', -700], ['d5', 'best', -700],
]);

describe('summarize', () => {
  it('counts only your moves, worst first, with the game’s facts', () => {
    const g = summarize(SCHOLAR, 'w', { now: 0 });
    expect(g.counts).toEqual({ inaccuracy: 1, mistake: 0, miss: 0, blunder: 1 });
    expect(g.mistakes.map((m) => m.san)).toEqual(['Ng5', 'Nf3']);
    expect(g.mistakes[0].i).toBe(6);
    expect(g.mistakes[0].wpLoss).toBeGreaterThan(g.mistakes[1].wpLoss);
    expect(g.result).toBe('loss');
    expect(g.accuracy).toBe(71.4);
    expect(g.at).toBe(Date.UTC(2026, 11, 1));
    expect(g.phases.opening.moves).toBe(3);   // book move left out
    expect(g.phases.opening.bad).toBe(2);
    expect(g.pgn).toContain('4. Ng5');
    expect(g.habits).toBeNull();
  });

  it('takes Black’s side and its result', () => {
    const g = summarize(SCHOLAR, 'b', { now: 0 });
    expect(g.result).toBe('win');
    expect(g.mistakes).toEqual([]);
    expect(g.accuracy).toBe(90);
  });

  it('keeps your model’s tags on the mistakes', () => {
    const info = { p: 0.4, rank: 1, top: [{ san: 'Ng5', p: 0.4 }] };
    const habits = SCHOLAR.moves.map((_, i) => (i === 6 ? { habit: true, info } : i === 4 ? { habit: false, info } : null));
    const g = summarize(SCHOLAR, 'w', { habits });
    expect(g.habits).toEqual({ habit: 1, slip: 1 });
    expect(g.mistakes[0].habit).toBe(true);
    expect(g.mistakes[0].habitInfo?.rank).toBe(1);
  });

  it('uses the chess.com link as the id, else a stable hash', () => {
    expect(summarize(game([['e4', 'best', 20]], { Link: 'https://www.chess.com/game/live/1' }), 'w').id).toBe('https://www.chess.com/game/live/1');
    expect(summarize(SCHOLAR, 'w').id).toBe(summarize(SCHOLAR, 'w').id);
    expect(summarize(SCHOLAR, 'w').id).not.toBe(summarize(game([['d4', 'best', 20]]), 'w').id);
  });
});

describe('phaseOf', () => {
  it('splits opening, middlegame and endgame', () => {
    expect(phaseOf(START, 4, false)).toBe('opening');
    expect(phaseOf(START, 30, false)).toBe('middlegame');
    expect(phaseOf(START, 30, true)).toBe('opening');
    expect(phaseOf('4k3/8/8/3r4/8/8/3R4/4K3 w - - 0 40', 10, false)).toBe('endgame');
  });
});

describe('mergeGames', () => {
  it('keeps the library id and habit tags a newer copy lacks, newest first', () => {
    const base = summarize(SCHOLAR, 'w', { now: 0 });
    const tagged = { ...base, reviewId: 'lib1', habits: { habit: 1, slip: 0 } };
    const merged = mergeGames([tagged], [{ ...base }]);
    expect(merged).toHaveLength(1);
    expect(merged[0].reviewId).toBe('lib1');
    expect(merged[0].habits).toEqual({ habit: 1, slip: 0 });
    const newer = { ...base, id: 'other', at: base.at + 1 };
    expect(mergeGames(merged, [newer]).map((g) => g.id)).toEqual(['other', base.id]);
  });
});

describe('trainerLineFor', () => {
  it('maps your Black openings to Train lines', () => {
    expect(trainerLineFor('Sicilian Defense: Dragon Variation, Yugoslav Attack', 'b')).toBe('dragon-yugoslav-bc4');
    expect(trainerLineFor('Sicilian Defense: Alapin Variation', 'b')).toBe('anti-alapin');
    expect(trainerLineFor('King’s Indian Defense: Sämisch Variation', 'b')).toBe('kid-samisch');
    expect(trainerLineFor("King's Indian Defense: Orthodox Variation", 'b')).toBe('kid-mar-del-plata');
    expect(trainerLineFor('Queen’s Pawn Game: London System', 'b')).toBe('d4-london');
  });

  it('has nothing for White or for openings Train doesn’t cover', () => {
    expect(trainerLineFor('Sicilian Defense: Dragon Variation', 'w')).toBeNull();
    expect(trainerLineFor("King's Indian Attack", 'b')).toBeNull();
    expect(trainerLineFor('French Defense', 'b')).toBeNull();
  });
});

// ---------- report and suggestions ----------

function record(id: string, o: Partial<CoachGame> & { phaseAcc?: Partial<Record<Phase, number>> } = {}): CoachGame {
  const ph = (p: Phase) => ({ moves: 15, accSum: 15 * (o.phaseAcc?.[p] ?? 85), bad: 0 });
  return {
    id, title: id, date: null, at: Number(id.replace(/\D/g, '')) || 0, side: 'b', result: 'draw', timeControl: '600',
    opening: null, accuracy: 80, phases: { opening: ph('opening'), middlegame: ph('middlegame'), endgame: ph('endgame') },
    counts: { inaccuracy: 0, mistake: 0, miss: 0, blunder: 0 }, missedAttacks: 0, habits: null, mistakes: [], pgn: '',
    ...o,
  };
}
const many = (n: number, o: Parameters<typeof record>[1] = {}) => Array.from({ length: n }, (_, i) => record(`g${i + 1}`, o));

describe('suggest', () => {
  it('asks for more games before claiming patterns', () => {
    const s = suggest(buildReport(many(MIN_GAMES - 1, { counts: { inaccuracy: 0, mistake: 0, miss: 0, blunder: 3 } })), { due: 2 });
    expect(s.map((x) => x.id)).toEqual(['more-games', 'drills']);
  });

  it('does not point at an empty list', () => {
    expect(suggest(buildReport(many(6, { phaseAcc: { endgame: 62 } })))).toEqual([]);
  });

  it('finds a clearly weaker phase', () => {
    const slip = { i: 70, cls: 'mistake' as const, phase: 'endgame' as const } as CoachGame['mistakes'][number];
    const s = suggest(buildReport(many(6, { phaseAcc: { endgame: 62 }, mistakes: [slip] })));
    expect(s[0].id).toBe('phase-endgame');
    expect(s[0].action).toEqual({ kind: 'mistakes', filter: { phase: 'endgame' } });
    expect(s[0].detail).toContain('62%');
  });

  it('says nothing when your play is even', () => {
    expect(suggest(buildReport(many(6)))).toEqual([]);
  });

  it('sends an opening you go wrong in to its Train line', () => {
    const early = { i: 15, cls: 'mistake' as const } as CoachGame['mistakes'][number];
    const s = suggest(buildReport(many(6, { opening: 'Sicilian Defense: Dragon Variation, Yugoslav Attack', mistakes: [early] })));
    const o = s.find((x) => x.id.startsWith('opening-'));
    expect(o?.title).toBe('Sicilian Defense: Dragon Variation: you go wrong around move 8');
    expect(o?.action).toEqual({ kind: 'line', id: 'dragon-yugoslav-bc4' });
  });

  it('flags blunders, missed attacks and habits', () => {
    const games = many(6, {
      counts: { inaccuracy: 0, mistake: 0, miss: 0, blunder: 1 }, missedAttacks: 1, habits: { habit: 2, slip: 1 },
      mistakes: [{ i: 30, cls: 'blunder', phase: 'middlegame', attack: ['check'], habit: true } as CoachGame['mistakes'][number]],
    });
    const ids = suggest(buildReport(games), { max: 10 }).map((x) => x.id);
    expect(ids).toEqual(expect.arrayContaining(['blunders', 'attacks', 'habits']));
  });
});

describe('matches', () => {
  it('filters the mistakes list', () => {
    const g = record('g1', { opening: 'Sicilian Defense: Dragon Variation, Yugoslav Attack' });
    const row = { i: 30, fenBefore: START, san: 'Kh1', cls: 'blunder' as const, evalBefore: 0, evalAfter: -500, wpLoss: 40, phase: 'middlegame' as const, attack: ['check'], game: g };
    expect(matches(row, { cls: 'blunder', attack: true })).toBe(true);
    expect(matches(row, { phase: 'endgame' })).toBe(false);
    expect(matches(row, { habit: true })).toBe(false);
    expect(matches(row, { opening: 'Sicilian Defense: Dragon Variation' })).toBe(true);
  });
});
