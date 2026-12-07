/**
 * Missed attacks: a mistake where the engine's move was an attacking one (a check, a sacrifice, a
 * pawn storm, more force at the king) and the move played wasn't, or a fine move that let a forced
 * mate go (winning anyway is why those aren't graded as mistakes). Built only from the review's own
 * engine lines (`top_lines`), judged with the same detector the style bots use (lib/attack.ts).
 */
import { Chess } from 'chess.js';
import { attackFeatures, attackTags, isAttackingMove } from './attack';
import { isMate } from './analysis/classify';
import type { AnalysisResult, Classification, MoveEval, TopLine } from '../types';

const BAD: ReadonlySet<Classification> = new Set(['inaccuracy', 'mistake', 'miss', 'blunder']);
/** Fine moves that can still miss a forced mate (a winning side's "good" move often does). */
const QUIET_OK: ReadonlySet<Classification> = new Set(['good', 'excellent']);

/** The best line mates for the mover and the move played doesn't keep a mate. Evals are White's POV. */
function missedMate(fenBefore: string, move: MoveEval, bestEval: number) {
  const white = fenBefore.split(' ')[1] === 'w';
  const forMover = (e: number) => isMate(e) && (white ? e > 0 : e < 0);
  return forMover(bestEval) && !forMover(move.eval);
}

export interface MissedAttack {
  /** The engine's line, starting with the attacking move you missed. */
  best: TopLine;
  /** What that move does: "sacrifice", "check", "pawn storm", "king attack", "checkmate". */
  tags: string[];
}

/** SAN line from `fen` → UCI moves (stops at the first move that doesn't parse). */
function toUci(fen: string, sans: string[]): string[] {
  const board = new Chess(fen);
  const out: string[] = [];
  for (const san of sans) {
    try { out.push(board.move(san).lan); } catch { break; }
  }
  return out;
}

/** The engine's best line; older analyses only kept the best move and the position's eval. */
function bestLine(move: MoveEval): TopLine | null {
  if (move.top_lines?.[0]) return move.top_lines[0];
  if (move.best_san && move.eval_before != null) return { san: move.best_san, moves: [move.best_san], eval: move.eval_before };
  return null;
}

export function missedAttack(fenBefore: string, move: MoveEval): MissedAttack | null {
  const best = bestLine(move);
  if (!move.classification || !best?.moves.length || best.moves[0] === move.san) return null;
  if (!BAD.has(move.classification) && !(QUIET_OK.has(move.classification) && missedMate(fenBefore, move, best.eval))) return null;
  try {
    const bestUci = toUci(fenBefore, best.moves);
    const playedUci = move.uci ?? toUci(fenBefore, [move.san])[0];
    if (!bestUci.length || !playedUci) return null;
    const bestF = attackFeatures(fenBefore, bestUci[0], bestUci.slice(1));
    if (!isAttackingMove(bestF)) return null;
    const playedF = attackFeatures(fenBefore, playedUci, move.played_line ? toUci(fenBefore, move.played_line.moves).slice(1) : null);
    if (isAttackingMove(playedF)) return null; // you attacked too, just not the best way
    return { best, tags: attackTags(bestF) };
  } catch {
    return null; // a line that doesn't replay (old analyses): no claim
  }
}

/** One entry per move of the game (null where nothing was missed). */
export function missedAttacks(result: AnalysisResult): (MissedAttack | null)[] {
  return result.moves.map((m, i) => missedAttack(i === 0 ? result.starting_fen : result.moves[i - 1].fen, m));
}
