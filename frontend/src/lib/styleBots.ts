/**
 * Style bots: Stockfish finds the candidate moves (MultiPV), and a personality chooses among the
 * ones close enough to the best, preferring checks, king attacks, pawn storms and sacrifices.
 * These are playing styles inspired by Tal and Kasparov, not models of them (that needs training
 * on their games, see docs/ATTACKING_TRAINER_PLAN.md). The engine side is lib/engine/style.ts.
 */
import { MATE_BASE } from './analysis/classify';
import { attackFeatures, attackTags, type AttackFeatures } from './attack';

export type StyleId = 'tal' | 'kasparov';

export interface StyleBot {
  id: StyleId;
  name: string;
  blurb: string;
  /** Multiplies the level's margin: how far below the best move the bot will go for an attack. */
  risk: number;
  weights: { check: number; zone: number; storm: number; sacPer100: number; nearKingCapture: number; queenTrade: number };
  /** Multiplies the level's randomness. */
  noise: number;
}

export const STYLE_BOTS: Record<StyleId, StyleBot> = {
  tal: {
    id: 'tal',
    name: 'Tal style',
    blurb: 'Sacrifices for the initiative and goes for the king, even when it isn’t quite sound.',
    risk: 1.6,
    weights: { check: 45, zone: 14, storm: 25, sacPer100: 40, nearKingCapture: 15, queenTrade: -80 },
    noise: 1.3,
  },
  kasparov: {
    id: 'kasparov',
    name: 'Kasparov style',
    blurb: 'Sound but relentless: grabs the initiative, storms the king, keeps the queens on.',
    risk: 1,
    weights: { check: 25, zone: 18, storm: 35, sacPer100: 20, nearKingCapture: 10, queenTrade: -50 },
    noise: 0.8,
  },
};

/** Per strength level (same five levels as Play): search effort, how far below best it may go, randomness (cp). */
export const STYLE_LEVELS = [
  { depth: 5, margin: 250, noise: 80 },
  { depth: 8, margin: 150, noise: 50 },
  { depth: 11, margin: 90, noise: 30 },
  { depth: 14, margin: 55, noise: 15 },
  { movetime: 1500, margin: 35, noise: 6 },
];

export const CANDIDATES = 5;

/** Mate scores squashed so a mate line still outranks everything without overflowing the bonus maths. */
function asCp(score: number) {
  if (score >= MATE_BASE - 1000) return 3000 + (score - (MATE_BASE - 1000));
  if (score <= -(MATE_BASE - 1000)) return -3000 + (score + (MATE_BASE - 1000));
  return score;
}

export function styleBonus(f: AttackFeatures, bot: StyleBot) {
  const w = bot.weights;
  return (f.check ? w.check : 0)
    + Math.max(0, f.zoneGain) * w.zone
    + (f.storm ? w.storm : 0)
    + (Math.min(f.sacrifice, 500) / 100) * w.sacPer100
    + (f.nearKing && f.captured ? w.nearKingCapture : 0)
    + (f.queenTrade ? w.queenTrade : 0);
}

/** Pick among engine lines ({uci pv, score from the mover's POV}) the way `bot` would. Exported for tests. */
export function chooseStyled(
  fen: string,
  lines: { pv: string[]; score: number }[],
  bot: StyleBot,
  level: number,
  random: () => number = Math.random,
): { uci: string; tags: string[] } | null {
  if (!lines.length) return null;
  const cfg = STYLE_LEVELS[Math.max(0, Math.min(STYLE_LEVELS.length - 1, level))];
  // Lines can end at different depths, so rank them by score rather than by MultiPV number.
  lines = [...lines].sort((a, b) => b.score - a.score);
  const best = asCp(lines[0].score);
  if (best >= 3000) return { uci: lines[0].pv[0], tags: ['checkmate'] }; // a forced mate: just play it
  const floor = best - cfg.margin * bot.risk;
  let pick: { uci: string; tags: string[]; value: number } | null = null;
  for (const line of lines) {
    const uci = line.pv[0];
    const cp = asCp(line.score);
    if (!uci || cp < floor || cp <= -3000) continue;
    const f = attackFeatures(fen, uci, line.pv.slice(1));
    const value = cp + styleBonus(f, bot) + (random() * 2 - 1) * cfg.noise * bot.noise;
    if (!pick || value > pick.value) pick = { uci, tags: attackTags(f), value };
  }
  return pick ?? { uci: lines[0].pv[0], tags: [] };
}
