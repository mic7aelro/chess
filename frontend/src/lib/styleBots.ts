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

export interface StyleLevel {
  /** Search: a fixed depth, or a time per move (ms). */
  depth?: number;
  movetime?: number;
  /** Candidate moves the engine reports. */
  multipv: number;
  /** How far below the best move (cp, times the bot's risk) a candidate may be. */
  margin: number;
  /** Random cp added to each candidate's value (times the bot's noise). */
  noise: number;
  /** Chance of a loose move: any candidate that doesn't walk into mate, ignoring the margin. */
  loose: number;
}

/**
 * Per strength level (same five levels as Play). Calibrated against Play's Stockfish levels by
 * scripts/calibrateBots.calib.ts (native Stockfish on node budgets matching the browser engine):
 * Easy and Medium measured within ~70 Elo of Stockfish Easy / Medium, Expert within ~60 of Stockfish
 * Expert (34 games per bot and level, so each figure is ±~120 Elo). Hard sits between Stockfish Hard and Expert on purpose: Stockfish Hard (UCI_Elo 1500)
 * measures no stronger than Medium, so matching it would flatten the ladder.
 */
export const STYLE_LEVELS: StyleLevel[] = [
  { depth: 2, multipv: 6, margin: 300, noise: 150, loose: 0.15 },
  { depth: 4, multipv: 5, margin: 180, noise: 80, loose: 0.06 },
  { depth: 5, multipv: 5, margin: 140, noise: 60, loose: 0.05 },
  { depth: 6, multipv: 5, margin: 120, noise: 45, loose: 0.05 },
  { movetime: 1500, multipv: 5, margin: 35, noise: 6, loose: 0 },
];

/** What each level plays like, measured (see STYLE_LEVELS); shown next to the strength picker. */
export const STYLE_STRENGTH = [
  'about Stockfish Easy',
  'about Stockfish Medium',
  'between Stockfish Hard and Expert',
  'about Stockfish Expert',
  'full strength, with a style',
] as const;

export const styleLevel = (level: number) => STYLE_LEVELS[Math.max(0, Math.min(STYLE_LEVELS.length - 1, level))];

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
  level: number | StyleLevel,
  random: () => number = Math.random,
): { uci: string; tags: string[] } | null {
  if (!lines.length) return null;
  const cfg = typeof level === 'number' ? styleLevel(level) : level;
  // Lines can end at different depths, so rank them by score rather than by MultiPV number.
  lines = [...lines].sort((a, b) => b.score - a.score);
  const best = asCp(lines[0].score);
  if (cfg.loose && random() < cfg.loose) {
    // A weaker player's move: any candidate that doesn't walk into a mate.
    const ok = lines.filter((l) => l.pv[0] && asCp(l.score) > -3000);
    const l = ok[Math.floor(random() * ok.length)] ?? lines[0];
    return { uci: l.pv[0], tags: attackTags(attackFeatures(fen, l.pv[0], l.pv.slice(1))) };
  }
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
