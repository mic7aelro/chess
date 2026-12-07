import { describe, expect, it } from 'vitest';
import { missedAttack } from './missedAttacks';
import type { Classification, MoveEval } from '../types';

// King's Indian, Mar del Plata after 10.Nd3: Black to move, White castled on g1.
const KID = 'r1bq1rk1/pppnnpbp/3p2p1/3Pp3/2P1P3/2NN4/PP2BPPP/R1BQ1RK1 b - - 2 10';

function move(san: string, classification: Classification, best: string[], played?: string[], evals = { best: 0, played: 0 }): MoveEval {
  return {
    ply: 20, san, from_sq: '', to_sq: '', eval: evals.played, cp_loss: 0, classification, is_book: false, fen: '',
    top_lines: [{ san: best[0], moves: best, eval: evals.best }], alt_lines: [],
    played_line: played ? { san: played[0], moves: played, eval: 0 } : null,
  };
}

describe('missedAttack', () => {
  it('flags a quiet mistake when the best move was a pawn storm', () => {
    const m = missedAttack(KID, move('a5', 'mistake', ['f5', 'Bd2', 'Nf6'], ['a5', 'c5']));
    expect(m?.tags).toContain('pawn storm');
    expect(m?.best.moves[0]).toBe('f5');
  });

  it('ignores moves that were not mistakes', () => {
    expect(missedAttack(KID, move('a5', 'good', ['f5']))).toBeNull();
    expect(missedAttack(KID, move('a5', 'book', ['f5']))).toBeNull();
  });

  it('ignores mistakes where the best move was quiet too', () => {
    expect(missedAttack(KID, move('h6', 'mistake', ['a5', 'Bd2']))).toBeNull();
  });

  it('does not call it missed when you attacked another way', () => {
    // g5 is also a pawn storm at the king on g1
    expect(missedAttack(KID, move('g5', 'inaccuracy', ['f5', 'Bd2']))).toBeNull();
  });

  it('flags a missed forced mate even when the move played was still good', () => {
    // White to move: Qxh7# with the bishop on d3; 1.Nf3 keeps a big advantage but no mate
    const fen = 'rnbq1rk1/ppp2ppp/3b4/3p3Q/3P4/3B4/PPP2PPP/RNB1K1NR w KQ - 0 1';
    const m = missedAttack(fen, move('Nf3', 'good', ['Qxh7#'], ['Nf3', 'g6'], { best: 10001, played: 595 }));
    expect(m?.tags).toEqual(['checkmate']);
    expect(missedAttack(fen, move('Nf3', 'good', ['Qxh7#'], ['Nf3'], { best: 300, played: 250 }))).toBeNull();
  });

  it('works on older analyses that kept only the best move', () => {
    const old = { ...move('a5', 'mistake', ['f5']), top_lines: [], best_san: 'f5', eval_before: -20 };
    expect(missedAttack(KID, old)?.tags).toContain('pawn storm');
  });

  it('makes no claim when the line does not replay', () => {
    expect(missedAttack(KID, move('a5', 'mistake', ['Qh4']))).toBeNull();
  });
});
