import { describe, expect, it } from 'vitest';
import {
  boardFromImage, emptyBoard, guessBlackAtBottom, placement, possibleCastling, problems, rotate180, toFen, type Board,
} from './position';

/** A Board from a FEN placement field. */
function parse(fen: string): Board {
  return fen.split(' ')[0].split('/').map((row) => row.replace(/\d/g, (d) => '.'.repeat(+d)).split('').map((c) => (c === '.' ? '' : c)));
}

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
const ALL = { K: true, Q: true, k: true, q: true };

describe('FEN assembly', () => {
  it('round-trips placements, compressing empty squares', () => {
    for (const fen of [START, '8/8/4k3/8/2K5/8/3R4/7r', 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R', '8/8/8/8/8/8/8/8']) {
      expect(placement(parse(fen))).toBe(fen);
    }
  });

  it('writes side to move, castling and plain counters', () => {
    expect(toFen(parse(START), 'w', ALL)).toBe(`${START} w KQkq - 0 1`);
    expect(toFen(parse(START), 'b', { K: true, Q: false, k: false, q: true })).toBe(`${START} b Kq - 0 1`);
    expect(toFen(parse(START), 'w', { K: false, Q: false, k: false, q: false })).toBe(`${START} w - - 0 1`);
  });

  it('drops castling rights the placement rules out', () => {
    // White king has left e1; Black's h-rook is gone.
    const board = parse('rnbqkbn1/pppppppp/8/8/8/8/PPPPPPPP/RNBQ1KNR');
    expect(possibleCastling(board)).toEqual({ K: false, Q: false, k: false, q: true });
    expect(toFen(board, 'w', ALL)).toBe('rnbqkbn1/pppppppp/8/8/8/8/PPPPPPPP/RNBQ1KNR w q - 0 1');
  });
});

describe('orientation', () => {
  it('reads a picture taken from Black\'s side the other way round', () => {
    const fromBlack = rotate180(parse(START));   // what a flipped screenshot's grid looks like
    expect(placement(fromBlack)).toBe('RNBKQBNR/PPPPPPPP/8/8/8/8/pppppppp/rnbkqbnr');
    expect(placement(boardFromImage(fromBlack, true))).toBe(START);
    expect(placement(boardFromImage(parse(START), false))).toBe(START);
  });

  it('flipping twice gives back the same board', () => {
    const b = parse('r1bq1rk1/pp1nbppp/2p1pn2/3p4/2PP4/2NBPN2/PP3PPP/R1BQ1RK1');
    expect(rotate180(rotate180(b))).toEqual(b);
  });

  it('guesses who is at the bottom from the pawns and kings', () => {
    const cases = [START, 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R', '8/5pk1/6p1/3R4/1r5P/6P1/5PK1/8', '6k1/5ppp/8/8/8/8/q4PPP/3Q2K1'];
    for (const fen of cases) {
      expect(guessBlackAtBottom(parse(fen))).toBe(false);
      expect(guessBlackAtBottom(rotate180(parse(fen)))).toBe(true);
    }
  });

  it('kings outweigh a few advanced pawns', () => {
    // White pawns far up the board, but both kings at home.
    const b = parse('4k3/1P1P1P2/8/8/8/8/8/4K3');
    expect(guessBlackAtBottom(b)).toBe(false);
  });

  it('defaults to White at the bottom with no evidence', () => {
    expect(guessBlackAtBottom(emptyBoard())).toBe(false);
  });
});

describe('validation', () => {
  it('accepts legal positions', () => {
    expect(problems(parse(START), 'w')).toEqual([]);
    expect(problems(parse('8/8/4k3/8/2K5/8/3R4/7r'), 'b')).toEqual([]);
  });

  it('needs exactly one king each', () => {
    expect(problems(parse('8/8/8/8/8/8/8/4K3'), 'w')).toEqual(['Black has no king.']);
    expect(problems(parse('4k3/8/8/8/8/8/8/K3K3'), 'w')).toEqual(['White has 2 kings — there can only be one.']);
  });

  it('rejects pawns on the first and last rank', () => {
    expect(problems(parse('P3k3/8/8/8/8/8/8/4K2p'), 'w')).toEqual(['Pawns on the first or last rank (a8, h1).']);
  });

  it('counts pawns and promoted pieces', () => {
    expect(problems(parse('4k3/8/8/8/8/PPPPPPPP/P7/4K3'), 'w')).toContain('White has 9 pawns (at most 8).');
    // 8 pawns and a third knight: the knight needed a pawn that is still on the board.
    expect(problems(parse('4k3/8/8/8/8/PPPPPPPP/8/NNN1K3'), 'w')).toEqual(['White has more promoted pieces than missing pawns.']);
    expect(problems(parse('4k3/8/8/8/8/PPPPPPP1/8/NNN1K3'), 'w')).toEqual([]);
  });

  it('the side that just moved cannot be in check', () => {
    // Black king attacked by the rook on e1 with White to move.
    expect(problems(parse('4k3/8/8/8/8/8/8/K3R3'), 'w')).toEqual(['Black is in check, so it must be Black to move.']);
    expect(problems(parse('4k3/8/8/8/8/8/8/K3R3'), 'b')).toEqual([]);
    // Kings next to each other: whoever isn't moving is in check.
    expect(problems(parse('8/8/8/3kK3/8/8/8/8'), 'w')).toEqual(['Black is in check, so it must be Black to move.']);
  });
});
