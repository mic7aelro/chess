/**
 * What makes a move an attacking move: it checks, it brings more force against the enemy king's
 * zone, it storms pawns at the king, it sacrifices material, or it captures near the king.
 * The trainer's style bots reward these, and the same features can flag missed attacks in reviews.
 */
import { Chess, type Color, type Square } from 'chess.js';
import { parseUci, sacrificeValue } from './analysis/classify';

const FILES = 'abcdefgh';

export interface AttackFeatures {
  check: boolean;
  mate: boolean;
  /** Piece captured, if any. */
  captured: string | null;
  /** The move lands next to (or in front of) the enemy king. */
  nearKing: boolean;
  /** King-zone squares the mover attacks after the move, minus before. */
  zoneGain: number;
  /** A pawn advancing at the enemy king (same or next file, past the mover's third rank). */
  storm: boolean;
  /** Material given up and not won back in the reply line, in centipawns (0 if none). */
  sacrifice: number;
  /** Queen takes queen, or the queen steps where the enemy queen can take it: simplifying, not attacking. */
  queenTrade: boolean;
}

const file = (sq: Square) => FILES.indexOf(sq[0]);
const rank = (sq: Square) => Number(sq[1]) - 1;

function kingSquare(board: Chess, color: Color): Square | null {
  for (const row of board.board()) for (const p of row) if (p && p.type === 'k' && p.color === color) return p.square;
  return null;
}

/** The king's ring plus the three squares two ranks in front of it (towards the attacker). */
export function kingZone(king: Square, owner: Color): Square[] {
  const kf = file(king), kr = rank(king);
  const ahead = owner === 'w' ? 1 : -1;
  const out: Square[] = [];
  for (let df = -1; df <= 1; df++) {
    for (let dr = -1; dr <= 2; dr++) {
      const f = kf + df, r = kr + dr * ahead;
      if (f < 0 || f > 7 || r < 0 || r > 7 || (df === 0 && dr === 0)) continue;
      out.push(`${FILES[f]}${r + 1}` as Square);
    }
  }
  return out;
}

function zoneAttacked(board: Chess, zone: Square[], by: Color) {
  return zone.reduce((n, sq) => n + (board.isAttacked(sq, by) ? 1 : 0), 0);
}

/**
 * Attacking features of `uci` in `fen`. `replyPv` is the engine's line after the move (for telling
 * a real sacrifice from a tactic that wins the material back); without it any offer counts.
 */
export function attackFeatures(fen: string, uci: string, replyPv?: string[] | null): AttackFeatures {
  const before = new Chess(fen);
  const mover = before.turn();
  const enemy: Color = mover === 'w' ? 'b' : 'w';
  const king = kingSquare(before, enemy);
  const zone = king ? kingZone(king, enemy) : [];
  const zoneBefore = zoneAttacked(before, zone, mover);

  const board = new Chess(fen);
  const m = board.move(parseUci(uci));
  const zoneAfter = zoneAttacked(board, zone, mover);

  let storm = false;
  if (m.piece === 'p' && king && !m.captured) {
    const relRank = mover === 'w' ? rank(m.to) : 7 - rank(m.to);
    const kingOnWing = file(king) <= 2 || file(king) >= 5;
    storm = kingOnWing && Math.abs(file(m.to) - file(king)) <= 1 && relRank >= 3;
  }

  let queenTrade = false;
  if (m.piece === 'q') {
    if (m.captured === 'q') queenTrade = true;
    else queenTrade = board.attackers(m.to, enemy).some((sq) => board.get(sq)?.type === 'q');
  }

  return {
    check: board.inCheck(),
    mate: board.isCheckmate(),
    captured: m.captured ?? null,
    nearKing: zone.includes(m.to),
    zoneGain: zoneAfter - zoneBefore,
    storm,
    sacrifice: sacrificeValue(fen, uci, replyPv ?? null),
    queenTrade,
  };
}

/** A capture next to the king that also adds pressure there (not just a trade of a defender for an attacker). */
const kingCapture = (f: AttackFeatures) => f.nearKing && !!f.captured && f.zoneGain >= 1;

/** A move a Tal would call an attacking move: forcing, aimed at the king, or a sacrifice. */
export function isAttackingMove(f: AttackFeatures) {
  return f.mate || f.check || f.sacrifice > 0 || f.storm || f.zoneGain >= 2 || kingCapture(f);
}

/** Short words for what an attacking move does, for the bot's commentary. */
export function attackTags(f: AttackFeatures): string[] {
  const tags: string[] = [];
  if (f.mate) return ['checkmate'];
  if (f.sacrifice > 0) tags.push('sacrifice');
  if (f.check) tags.push('check');
  if (f.storm) tags.push('pawn storm');
  if (f.zoneGain >= 2 || kingCapture(f)) tags.push('king attack');
  return tags;
}
