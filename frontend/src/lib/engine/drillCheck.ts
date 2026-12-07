/** Engine check for "find the attacking move" drills from your games: other moves can be just as good. */
import { Chess } from 'chess.js';
import { isMate, parseUci } from '@/lib/analysis/classify';
import { attackFeatures, isAttackingMove } from '@/lib/attack';
import type { Drill } from '@/lib/drills';
import { playEngine } from './engines';
import type { EngineFlavor } from './uci';

/** Within this much of the engine's move (centipawns, the mover's view), an attacking move also counts. */
const MARGIN = 50;

/**
 * Is `uci` as good an attacking move as the drill's answer? It must be an attacking move by
 * lib/attack.ts and, searched by Stockfish, keep the mate or stay within MARGIN of the best eval.
 */
export async function alsoWorks(drill: Drill, uci: string, flavor: EngineFlavor, signal?: AbortSignal): Promise<boolean> {
  if (drill.bestEval == null) return false;
  const board = new Chess(drill.fen);
  const white = board.turn() === 'w';
  try { board.move(parseUci(uci)); } catch { return false; }
  if (board.isCheckmate()) return true;
  const engine = playEngine(flavor);
  engine.setOption('UCI_LimitStrength', false);
  engine.setOption('Skill Level', 20);
  const { lines } = await engine.search(board.fen(), { depth: 14, multipv: 1, fresh: true, signal });
  if (!lines.length || signal?.aborted) return false;
  const mine = -lines[0].score;                      // the engine scores from the opponent's side
  const best = white ? drill.bestEval : -drill.bestEval;
  if (!isAttackingMove(attackFeatures(drill.fen, uci, lines[0].pv))) return false;
  if (isMate(best) && best > 0) return isMate(mine) && mine > 0;
  return mine >= best - MARGIN;
}
