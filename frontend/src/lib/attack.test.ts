import { describe, expect, it } from 'vitest';
import { attackFeatures, isAttackingMove, kingZone } from './attack';
import { STYLE_BOTS, chooseStyled } from './styleBots';

describe('kingZone', () => {
  it('covers the ring and two squares ahead of a castled white king', () => {
    const z = kingZone('g1', 'w');
    expect(z).toEqual(expect.arrayContaining(['f1', 'h1', 'f2', 'g2', 'h2', 'f3', 'g3', 'h3']));
    expect(z).not.toContain('g1');
    expect(z).toHaveLength(8);
  });
  it('looks down the board for a black king', () => {
    expect(kingZone('g8', 'b')).toEqual(expect.arrayContaining(['f7', 'g7', 'h7', 'f6', 'g6', 'h6']));
  });
});

describe('attackFeatures', () => {
  it('sees a check', () => {
    // 1.e4 e5 2.Qh5 Nc6 3.Bc4 Nf6?? 4.Qxf7#
    const fen = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
    const f = attackFeatures(fen, 'h5f7');
    expect(f.mate).toBe(true);
    expect(f.check).toBe(true);
    expect(isAttackingMove(f)).toBe(true);
  });

  it('marks a King’s Indian ...f5 as a pawn storm', () => {
    // Mar del Plata after 10.Nd3: Black's f-pawn goes at White's king on g1
    const fen = 'r1bq1rk1/pppnnpbp/3p2p1/3Pp3/2P1P3/2NN4/PP2BPPP/R1BQ1RK1 b - - 2 10';
    const f = attackFeatures(fen, 'f7f5');
    expect(f.storm).toBe(true);
    expect(isAttackingMove(f)).toBe(true);
  });

  it('does not call a queenside pawn move a storm when the king is on the kingside', () => {
    const fen = 'r1bq1rk1/pppnnpbp/3p2p1/3Pp3/2P1P3/2NN4/PP2BPPP/R1BQ1RK1 b - - 2 10';
    expect(attackFeatures(fen, 'a7a5').storm).toBe(false);
  });

  it('finds the Dragon exchange sacrifice ...Rxc3', () => {
    // Yugoslav: black rook on c4 takes the knight on c3; bxc3 wins the exchange
    const fen = '3q1rk1/pp1bppbp/3p1np1/8/2rNP3/2N1BP2/PPPQ2PP/1K1R3R b - - 0 14';
    const f = attackFeatures(fen, 'c4c3', ['b2c3']);
    expect(f.captured).toBe('n');
    expect(f.sacrifice).toBeGreaterThanOrEqual(200);
  });

  it('does not call a plain trade next to the king an attack', () => {
    // Black's bishop on g4 takes the knight on f3 in front of White's castled king: just a trade
    const fen = 'r2q1rk1/ppp2ppp/2np1n2/2b1p3/2B1P1b1/2NP1N2/PPP2PPP/R1BQ1RK1 b - - 0 7';
    const f = attackFeatures(fen, 'g4f3', ['d1f3']);
    expect(f.nearKing).toBe(true);
    expect(isAttackingMove(f)).toBe(false);
  });

  it('flags a queen trade offer', () => {
    // queens facing each other on an open d-file; Qd5 offers the trade
    const fen = '3qk3/8/8/8/8/8/8/3QK3 w - - 0 1';
    expect(attackFeatures(fen, 'd1d5').queenTrade).toBe(true);
    expect(attackFeatures(fen, 'd1a4').queenTrade).toBe(false); // out of the black queen's reach
  });
});

describe('chooseStyled', () => {
  const fen = 'r1bq1rk1/pppnnpbp/3p2p1/3Pp3/2P1P3/2NN4/PP2BPPP/R1BQ1RK1 b - - 2 10';
  const lines = [
    { pv: ['a7a5'], score: 40 },  // engine's choice by a hair
    { pv: ['f7f5'], score: 30 },  // the attacking plan
    { pv: ['h7h6'], score: -200 }, // too bad for any style
  ];
  const noNoise = () => 0.5;

  it('prefers the attacking move within the margin', () => {
    expect(chooseStyled(fen, lines, STYLE_BOTS.kasparov, 4, noNoise)?.uci).toBe('f7f5');
    expect(chooseStyled(fen, lines, STYLE_BOTS.tal, 4, noNoise)?.tags).toContain('pawn storm');
  });

  it('never plays a move outside the margin', () => {
    const bad = [{ pv: ['a7a5'], score: 300 }, { pv: ['f7f5'], score: 0 }];
    expect(chooseStyled(fen, bad, STYLE_BOTS.tal, 4, noNoise)?.uci).toBe('a7a5');
  });

  it('plays a forced mate', () => {
    const mate = [{ pv: ['a7a5'], score: 9995 }, { pv: ['f7f5'], score: 40 }];
    expect(chooseStyled(fen, mate, STYLE_BOTS.tal, 0, noNoise)?.uci).toBe('a7a5');
  });
});
