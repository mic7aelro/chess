import { describe, expect, it } from 'vitest';
import { acceptsMove, addDrills, dueCount, drillsFromReview, emptyDeck, nextDue, record, userSide, type Drill } from './drills';
import type { AnalysisResult, MoveEval } from '../types';

const drill = (id: string, source: Drill['source'] = 'lichess'): Drill => ({ id, source, fen: '', solution: [], tags: [], title: id });

describe('spaced repetition', () => {
  it('serves new drills now, then spaces out the solved ones', () => {
    const t0 = 1_000_000;
    let deck = addDrills(emptyDeck(), [drill('a'), drill('b')], t0);
    expect(dueCount(deck, t0)).toBe(2);
    deck = record(deck, 'a', true, t0);
    expect(nextDue(deck, t0)?.id).toBe('b');
    expect(dueCount(deck, t0 + 12 * 3_600_000)).toBe(1);   // a comes back after a day
    expect(dueCount(deck, t0 + 25 * 3_600_000)).toBe(2);
  });

  it('brings a failed drill back soon, in box 0', () => {
    const deck = record(addDrills(emptyDeck(), [drill('a')], 0), 'a', false, 0);
    expect(deck.stats.a.box).toBe(0);
    expect(dueCount(deck, 11 * 60_000)).toBe(1);
  });

  it('keeps history when a drill is added again', () => {
    let deck = record(addDrills(emptyDeck(), [drill('a')], 0), 'a', true, 0);
    deck = addDrills(deck, [drill('a')], 5);
    expect(deck.stats.a.box).toBe(1);
    expect(deck.drills).toHaveLength(1);
  });

  it('puts your own games first when several are due', () => {
    const deck = addDrills(emptyDeck(), [drill('p'), drill('g', 'game')], 0);
    expect(nextDue(deck, 0)?.id).toBe('g');
  });
});

describe('drillsFromReview', () => {
  // White to move: Qxh7# (bishop on d3); White played Nf3 instead.
  const start = 'rnbq1rk1/ppp2ppp/3b4/3p3Q/3P4/3B4/PPP2PPP/RNB1K1NR w KQ - 0 1';
  const nf3: MoveEval = {
    ply: 1, san: 'Nf3', from_sq: 'g1', to_sq: 'f3', eval: 595, cp_loss: 0, classification: 'good', is_book: false,
    fen: 'rnbq1rk1/ppp2ppp/3b4/3p3Q/3P4/3B1N2/PPP2PPP/RNB1K2R b KQ - 1 1',
    top_lines: [{ san: 'Qxh7#', moves: ['Qxh7#'], eval: 10001 }], alt_lines: [],
    played_line: { san: 'Nf3', moves: ['Nf3', 'g6'], eval: 595 },
  };
  const result = { starting_fen: start, moves: [nf3], headers: { White: 'You', Black: 'Stockfish' } } as unknown as AnalysisResult;

  it('turns your missed attacks into drills from your side', () => {
    expect(userSide(result, null)).toBe('w');
    const ds = drillsFromReview(result, 'w', 'Test game');
    expect(ds).toHaveLength(1);
    expect(ds[0].solution).toEqual(['h5h7']);
    expect(ds[0].fen).toBe(start);
    expect(ds[0].tags).toEqual(['checkmate']);
  });

  it('leaves out the opponent’s missed attacks', () => {
    expect(drillsFromReview(result, 'b', 'Test game')).toHaveLength(0);
  });

  it('recognises your chess.com name', () => {
    const r = { ...result, headers: { White: 'Someone', Black: 'MyName' } } as AnalysisResult;
    expect(userSide(r, 'myname')).toBe('b');
    expect(userSide(r, null)).toBeNull();
  });
});

describe('acceptsMove', () => {
  it('accepts the solution, or any other mate when the solution mates', () => {
    // Two rooks against a king stuck behind its pawns: Ra8# and Rd8# both mate
    const fen = '6k1/5ppp/8/8/8/8/8/R2R2K1 w - - 0 1';
    expect(acceptsMove(fen, 'a1a8', 'a1a8')).toBe(true);
    expect(acceptsMove(fen, 'a1a8', 'd1d8')).toBe(true);   // also mate
    expect(acceptsMove(fen, 'a1a8', 'a1a7')).toBe(false);
  });
});
