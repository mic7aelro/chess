import { describe, expect, it } from 'vitest';
import { linkMoves, type Segment } from './moveLinks';

// White to move at move 12 (the 12.b3 review): played line and the engine's best line.
const FEN = 'r1b2rk1/2ppnpp1/2nb1q1p/1p2p3/p3P3/P1PPBN2/BP1N1PPP/R2Q1RK1 w - - 0 12';
const LINES = {
  played: ['b3', 'axb3', 'Qxb3', 'Rxa3', 'Qb2', 'Kh8'],
  best: ['d4', 'Bb7', 'g3', 'Nc8', 'Re1', 'Nb6', 'dxe5'],
};
const links = (segs: Segment[]) => segs.filter((s) => typeof s !== 'string');

describe('linkMoves', () => {
  it('ties numbered moves to the line and ply they come from', () => {
    const segs = linkMoves('12.b3 lets 12...axb3 and 13...Rxa3 win a pawn; 12.d4 keeps the edge.', FEN, LINES);
    expect(links(segs)).toEqual([
      { text: '12.b3', line: 'played', ply: 0 },
      { text: '12...axb3', line: 'played', ply: 1 },
      { text: '13...Rxa3', line: 'played', ply: 3 },
      { text: '12.d4', line: 'best', ply: 0 },
    ]);
    expect(segs.map((s) => (typeof s === 'string' ? s : s.text)).join('')).toBe(
      '12.b3 lets 12...axb3 and 13...Rxa3 win a pawn; 12.d4 keeps the edge.');
  });

  it('follows the line being discussed for moves without a number', () => {
    const segs = linkMoves('12.d4 is better: after Bb7 and Re1, dxe5 hits the queen.', FEN, LINES);
    expect(links(segs)).toEqual([
      { text: '12.d4', line: 'best', ply: 0 },
      { text: 'Bb7', line: 'best', ply: 1 },
      { text: 'Re1', line: 'best', ply: 4 },
      { text: 'dxe5', line: 'best', ply: 6 },
    ]);
  });

  it('leaves squares, pawn names and moves outside the lines as text', () => {
    const segs = linkMoves('Black takes your a3-pawn on a3, and Rxb3 never happens; ...Rxa3 does.', FEN, LINES);
    expect(links(segs)).toEqual([{ text: '...Rxa3', line: 'played', ply: 3 }]);
  });

  it('ignores a check sign either side', () => {
    const segs = linkMoves('13.Qxb3+ then Rxa3+', FEN, { played: ['b3', 'axb3', 'Qxb3', 'Rxa3+'] });
    expect(links(segs).map((s) => typeof s !== 'string' && s.ply)).toEqual([2, 3]);
  });
});
