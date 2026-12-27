// Mirrors backend/tests/test_classify.py one-to-one: same positions, same expectations.
import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import {
  bookLength, classify, cpLoss, eloFromAcpl, gameAccuracy, mateThreat, moveAccuracy, sacrificeValue, sacrificedMaterial, scoreRank,
} from './classify';

// World Championship 2026, game 6 (Gukesh–Sindarov, 0-1)
const WC6_NC5 = 'r5k1/pp1qp1bp/1nn3p1/3b4/3pNB2/P4Q2/1PP2PPP/2KR1B1R w - - 1 18';
const WC6_RXF3 = 'r1bq2k1/pp2p1bp/1nn2rp1/3p4/8/2N1BNQ1/PPP2PPP/2KR1B1R b - - 1 13';

function uci(fen: string, san: string) {
  const m = new Chess(fen).move(san);
  return m.from + m.to + (m.promotion ?? '');
}

const sac = (fen: string, san: string) => sacrificedMaterial(fen, uci(fen, san));

function sacLine(fen: string, san: string, reply: string[]) {
  const board = new Chess(fen);
  const move = uci(fen, san);
  board.move(san);
  const pv = reply.map((r) => { const m = board.move(r); return m.from + m.to + (m.promotion ?? ''); });
  return sacrificeValue(fen, move, pv);
}

describe('sacrifice (SEE)', () => {
  it('retreat onto a queen-defended square is not a sacrifice', () => {
    // mic7aelro–shubhenduprakash, 22.Nd2
    expect(sac('4r3/p1p3kp/2pq2pr/8/4p3/5NP1/PPP1QP1P/R3R1K1 w - - 0 22', 'Nd2')).toBe(0);
  });
  it('queen for rook is a sacrifice', () => {
    expect(sac('8/p1p3kp/2pq2pr/7r/2N1p3/6P1/PPP1QP1P/R3R1K1 w - - 4 24', 'Qxh5')).toBe(400);
  });
  it('defended trade is not a sacrifice', () => {
    expect(sac('r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4', 'Bxc6')).toBe(0);
  });
  it('greek gift is a sacrifice', () => {
    expect(sac('r1bq1rk1/pppnbppp/4p3/3pP3/3P4/3B1N2/PPP2PPP/RNBQK2R w KQ - 0 8', 'Bxh7+')).toBeGreaterThanOrEqual(200);
  });
  it('mate is never a sacrifice', () => {
    expect(sac('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', 'Rd8#')).toBe(0);
  });
});

describe('confirmed sacrifice (reply line)', () => {
  it('counter-attack that uncovers your own queen is not a sacrifice (WC6 18.Nc5)', () => {
    expect(sac(WC6_NC5, 'Nc5')).toBeGreaterThanOrEqual(200); // SEE alone is fooled
    expect(sacLine(WC6_NC5, 'Nc5', ['Qc8'])).toBe(0);
  });
  it('exchange sacrifice that stays down is a sacrifice (WC6 13...Rxf3)', () => {
    expect(sacLine(WC6_RXF3, 'Rxf3', ['gxf3', 'd4'])).toBe(200);
    expect(sacLine(WC6_RXF3, 'Rxf3', ['Qxf3', 'd4'])).toBe(200);
  });
  it('declined offer without a counter-threat is a sacrifice', () => {
    const fen = 'r1bq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB4/PPP2PPP/R1BQK1NR w KQ - 0 7';
    expect(sacLine(fen, 'Bxh7+', ['Kh8'])).toBe(sac(fen, 'Bxh7+'));
  });
  it('piece won back in the line is not a sacrifice (WC1 27.Nxf5+)', () => {
    const fen = 'r5r1/1pp1kp2/2n1b2p/2p2p2/1bP3P1/1P2B1NP/4R3/3RN1K1 w - - 0 27';
    expect(sacLine(fen, 'Nxf5+', ['Kf6', 'Rf2', 'Rgd8', 'Nd3', 'Bxf5', 'Rxf5+', 'Kg7', 'Rh5'])).toBe(0);
  });
  it('piece already hanging is not offered (WC3 48...Kxf5)', () => {
    expect(sac('8/8/2b1kP2/2p2P1p/8/P1Bp2KP/8/4r3 b - - 0 48', 'Kxf5')).toBe(0);
  });
  it('piece left hanging behind a mate threat is a sacrifice (17.Qh6)', () => {
    const fen = 'r1b2rk1/pp3p1p/3q1Pp1/3Np3/3n4/8/PP1QBPPP/R4RK1 w - - 1 17';
    expect(sacLine(fen, 'Qh6', ['Nf5', 'Ne7+', 'Qxe7', 'fxe7', 'Nxh6', 'exf8=B', 'Kxf8', 'Rfe1'])).toBe(300);
    expect(mateThreat(fen, 'd2h6')).toBe('Qg7#');
    expect(mateThreat(fen, 'd5e7')).toBeNull();
  });
  it('no reply line falls back to SEE', () => {
    expect(sacLine(WC6_RXF3, 'Rxf3', [])).toBe(sac(WC6_RXF3, 'Rxf3'));
  });
});

describe('scores', () => {
  it('shorter mate ranks higher', () => {
    expect(scoreRank(10001)).toBeGreaterThan(scoreRank(10005));
    expect(scoreRank(10005)).toBeGreaterThan(scoreRank(900));
    expect(scoreRank(-10001)).toBeLessThan(scoreRank(-10005));
  });
  it('longer mate costs something', () => {
    expect(cpLoss(10001, 10005)).toBeGreaterThan(0);
    expect(cpLoss(10005, 10001)).toBe(0);
  });
});

describe('book', () => {
  // scores[i]: eval of position i for the side to move.
  it('keeps small swings as book', () => expect(bookLength(3, [30, -25, 35, -40])).toBe(3));
  it('ends theory at the move that throws the eval (7...Qb6, -0.82 to -2.22)', () =>
    expect(bookLength(3, [82, -82, 222, -230])).toBe(1));
  it('is never longer than the theory or the game', () => {
    expect(bookLength(0, [30, -30])).toBe(0);
    expect(bookLength(5, [30, -30])).toBe(1);
  });
});

describe('classify', () => {
  const c = (b: number, a: number, isTopMove: boolean, sacrificeCp: number, secondBest: number | null) =>
    classify(b, a, { isTopMove, sacrificeCp, secondBest });
  it('Nd2-style quiet best move is best, not brilliant', () => expect(c(589, 560, true, 0, 540)).toBe('best'));
  it('sacrifice in a decided position is not brilliant', () => expect(c(1001, 697, false, 400, 900)).not.toBe('brilliant'));
  it('sound sacrifice in a balanced position is brilliant', () => expect(c(80, 75, true, 300, 20)).toBe('brilliant'));
  it('sacrifice leading to forced mate is brilliant', () => expect(c(700, 10003, true, 500, 650)).toBe('brilliant'));
  it("mating sacrifice in a won position is brilliant (Morphy's 16.Qb8+)", () => {
    const fen = '4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 0 16';
    expect(sacLine(fen, 'Qb8+', ['Nxb8', 'Rd8#'])).toBe(900);
    expect(c(10002, 10001, true, 900, 900)).toBe('brilliant');
  });
  it('non-mating sacrifice in a won position is not brilliant', () => expect(c(900, 880, true, 300, 850)).not.toBe('brilliant'));
  it('a long mate that was already there is not brilliant (43...fxg6)', () => {
    expect(c(10009, 10008, true, 300, 900)).toBe('best');
    expect(c(10007, 10006, true, 300, 900)).toBe('best');
    expect(c(10006, 10005, true, 300, 900)).toBe('brilliant');
    expect(c(700, 10008, true, 300, 900)).toBe('brilliant');
  });
  it('sacrifice that is not the engine move is not brilliant', () => expect(c(100, 40, false, 300, 60)).not.toBe('brilliant'));
  it('a mate-threat sacrifice need not be the engine move (17.Qh6)', () => {
    const o = { isTopMove: false, sacrificeCp: 300, secondBest: 499 };
    expect(classify(778, 499, { ...o, threatensMate: true })).toBe('brilliant');
    expect(classify(778, 499, o)).toBe('good');
    expect(classify(300, 100, { ...o, threatensMate: true })).not.toBe('brilliant');
    expect(classify(1200, 900, { ...o, threatensMate: true })).not.toBe('brilliant');
  });
  it('only move in a contested position is great', () => expect(c(30, 28, true, 0, -400)).toBe('great'));
  it('only move in a won position is not great', () => expect(c(900, 890, true, 0, 200)).toBe('best'));
  it('top-move sacrifice survives search noise (WC6 Rxf3)', () => expect(c(26, 0, true, 200, -40)).toBe('brilliant'));
  it('blunder', () => expect(c(50, -400, false, 0, 30)).toBe('blunder'));
  it('miss', () => expect(c(800, 150, false, 0, 700)).toBe('miss'));
});

describe('accuracy', () => {
  it('no loss is 100', () => {
    expect(moveAccuracy(50, 50)).toBe(100);
    expect(moveAccuracy(50, 120)).toBe(100);
  });
  it('big loss is low', () => expect(moveAccuracy(100, -500)).toBeLessThan(20));
  it('game accuracy skips book moves', () => {
    const acc = gameAccuracy([20, 30, 25, -300, -290], [[1, false], [2, true], [3, true], [4, true]]);
    expect(acc.white).not.toBeNull();
    expect(acc.white!).toBeLessThan(acc.black!);
  });
});

describe('played-like rating', () => {
  it('world championship level', () => expect(eloFromAcpl(15)).toBeGreaterThanOrEqual(2600));
  it('a bad game by a strong player is not beginner level', () => expect(eloFromAcpl(55)).toBeGreaterThan(1700));
  it('monotonic and bounded', () => {
    expect(eloFromAcpl(20)).toBeGreaterThan(eloFromAcpl(60));
    expect(eloFromAcpl(10_000)).toBe(100);
    expect(eloFromAcpl(0)).toBeLessThanOrEqual(3100);
  });
});
