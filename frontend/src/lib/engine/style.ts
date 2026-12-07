/** Runs a style bot (lib/styleBots.ts) on the in-browser play engine. */
import { Chess } from 'chess.js';
import { parseUci } from '@/lib/analysis/classify';
import { CANDIDATES, STYLE_LEVELS, chooseStyled, type StyleBot } from '@/lib/styleBots';
import { playEngine } from './engines';
import type { EngineFlavor } from './uci';
import type { EngineMove } from './live';

export interface StyleMove extends EngineMove { tags: string[] }

export async function styleMove(fen: string, bot: StyleBot, level: number, flavor: EngineFlavor, signal?: AbortSignal): Promise<StyleMove> {
  const board = new Chess(fen);
  if (board.isGameOver()) return { move: null, san: null, from_sq: null, to_sq: null, fen, tags: [] };
  const cfg = STYLE_LEVELS[Math.max(0, Math.min(STYLE_LEVELS.length - 1, level))];
  const engine = playEngine(flavor);
  // Full strength: the style comes from choosing among the candidates, not from a weakened search.
  engine.setOption('UCI_LimitStrength', false);
  engine.setOption('Skill Level', 20);
  const { lines, bestmove } = await engine.search(fen, {
    ...('movetime' in cfg ? { movetime: cfg.movetime } : { depth: cfg.depth }),
    multipv: CANDIDATES,
    signal,
  });
  const choice = chooseStyled(fen, lines, bot, level)
    ?? (bestmove ? { uci: bestmove, tags: [] } : null);
  if (!choice) throw new Error('The engine found no move');
  const m = board.move(parseUci(choice.uci));
  return { move: choice.uci, san: m.san, from_sq: m.from, to_sq: m.to, fen: board.fen(), tags: choice.tags };
}
