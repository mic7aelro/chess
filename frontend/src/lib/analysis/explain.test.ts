import { describe, expect, it } from 'vitest';
import { explainMove, materialSwing, numbered } from './explain';

// White queen d1, black knight c3 (undefended).
const KNIGHT = '4k3/8/8/8/8/2n5/8/3QK3 w - - 0 1';

describe('numbered', () => {
  it('numbers from the side to move', () => {
    expect(numbered('r1bq2k1/pp2p1bp/1nn2rp1/3p4/8/2N1BNQ1/PPP2PPP/2KR1B1R b - - 1 13', ['Rxf3', 'gxf3', 'Bf5', 'Bh3'])).toBe('13...Rxf3 14.gxf3 Bf5 15.Bh3');
    expect(numbered(KNIGHT, ['Qc2', 'Kd7', 'Qxc3'])).toBe('1.Qc2 Kd7 2.Qxc3');
  });
});

describe('materialSwing', () => {
  it('counts a queen lost for a knight', () => {
    const s = materialSwing(KNIGHT, ['Qe2', 'Nxe2', 'Kxe2'], 'w');
    expect(s.net).toBe(-6);
    expect(s.lost).toEqual(['q']);
  });
});

describe('explainMove', () => {
  it('says what a blunder loses and what was better', () => {
    const text = explainMove({
      fenBefore: KNIGHT, san: 'Qe2', classification: 'blunder', evalBefore: 900, evalAfter: -550,
      topLines: [{ moves: ['Qc2', 'Kd7', 'Qxc3'], eval: 1150 }],
      playedLine: { moves: ['Qe2', 'Nxe2', 'Kxe2'], eval: -550 },
    })!;
    expect(text).toContain('loses the queen after 1...Nxe2 2.Kxe2');
    expect(text).toContain('Better was Qc2, winning a knight (1.Qc2 Kd7 2.Qxc3)');
  });

  it('says when a move allows mate', () => {
    const text = explainMove({
      fenBefore: '3r2k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', san: 'Ra2', classification: 'blunder',
      evalBefore: 0, evalAfter: -10001,
      topLines: [{ moves: ['h3', 'Rd2'], eval: 0 }],
      playedLine: { moves: ['Ra2', 'Rd1#'], eval: -10001 },
    })!;
    expect(text).toContain('allows Black to force mate: 1...Rd1#');
    expect(text).toContain('Better was h3');
  });

  it('names an exchange sacrifice (WC 2026 game 6, 13...Rxf3)', () => {
    const text = explainMove({
      fenBefore: 'r1bq2k1/pp2p1bp/1nn2rp1/3p4/8/2N1BNQ1/PPP2PPP/2KR1B1R b - - 1 13', san: 'Rxf3', classification: 'brilliant',
      evalBefore: -26, evalAfter: 0,
      topLines: [{ moves: ['Rxf3', 'gxf3', 'Bf5'], eval: -26 }],
      playedLine: { moves: ['Rxf3', 'gxf3', 'Bf5', 'Bh3'], eval: 0 },
    })!;
    expect(text).toMatch(/gives up the exchange \(14\.gxf3 Bf5/);
  });

  it('explains a piece left hanging behind a mate threat (17.Qh6)', () => {
    const text = explainMove({
      fenBefore: 'r1b2rk1/pp3p1p/3q1Pp1/3Np3/3n4/8/PP1QBPPP/R4RK1 w - - 1 17', san: 'Qh6', classification: 'brilliant',
      evalBefore: 778, evalAfter: 499,
      topLines: [{ moves: ['Ne7+', 'Qxe7', 'fxe7', 'Re8'], eval: 778 }],
      playedLine: { moves: ['Qh6', 'Nf5', 'Ne7+', 'Qxe7', 'fxe7', 'Nxh6'], eval: 499 },
    })!;
    expect(text).toContain('leaves a piece to be taken because Qg7# is threatened');
    expect(text).toContain('Ne7+ was a little more precise');
  });

  it('does not credit a recapture as winning material (WC6 14.Qxf3 vs gxf3)', () => {
    const fen = 'r1bq2k1/pp2p1bp/1nn3p1/3p4/8/2N1BrQ1/PPP2PPP/2KR1B1R w - - 0 14';
    const text = explainMove({
      fenBefore: fen, san: 'Qxf3', classification: 'inaccuracy', evalBefore: 0, evalAfter: -42,
      topLines: [{ moves: ['gxf3', 'd4', 'Qh4', 'Bf5'], eval: 0 }],
      playedLine: { moves: ['Qxf3', 'd4', 'Nb5', 'dxe3', 'Qxe3', 'Bf5'], eval: -42 },
    })!;
    // Material changes hands in the line, but the eval only drops 0.4: no material claim.
    expect(text).not.toMatch(/winning a rook|loses/);
    expect(text).toContain('The evaluation drops from 0.0 to −0.4.');
    expect(text).toContain('Better was gxf3 (0.0)');
  });

  it("does not credit the opponent's sacrifice as winning material (WC6 13.Be3)", () => {
    const fen = 'r1bq2k1/pp2p1bp/1nn2rp1/3p4/8/2N2NQ1/PPPB1PPP/2KR1B1R w - - 0 13';
    const text = explainMove({
      fenBefore: fen, san: 'Be3', classification: 'excellent', evalBefore: 10, evalAfter: 0,
      topLines: [{ moves: ['h4', 'Bf5'], eval: 10 }],
      playedLine: { moves: ['Be3', 'Rxf3', 'gxf3', 'd4', 'Qh4'], eval: 0 },
    })!;
    expect(text).not.toMatch(/Wins/);
    expect(text).toContain('Keeps the balance');
  });

  it('shows the reply when the damage is positional', () => {
    const text = explainMove({
      fenBefore: KNIGHT, san: 'Kd2', classification: 'mistake', evalBefore: 900, evalAfter: 500,
      topLines: [{ moves: ['Qc2', 'Kd7', 'Qxc3'], eval: 1150 }],
      playedLine: { moves: ['Kd2', 'Nb5', 'Qg4'], eval: 500 },
    })!;
    expect(text).toContain('The evaluation drops from +11.5 to +5.0.');
    expect(text).toContain('Black answers 1...Nb5 2.Qg4.');
  });

  it('book moves name the opening', () => {
    expect(explainMove({
      fenBefore: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', san: 'e4', classification: 'book',
      evalBefore: 20, evalAfter: 30, topLines: [], openingName: "King's Pawn Game",
    })).toBe("A known opening move: King's Pawn Game.");
  });

  it('quiet good moves describe the position', () => {
    expect(explainMove({
      fenBefore: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', san: 'Nf3', classification: 'best',
      evalBefore: 25, evalAfter: 20, topLines: [{ moves: ['Nf3', 'd5'], eval: 25 }], playedLine: { moves: ['Nf3', 'd5'], eval: 20 },
    })).toBe('Keeps the balance (+0.2).');
  });
});
