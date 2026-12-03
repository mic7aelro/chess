/** Live analysis and play-vs-engine on the in-browser engine (same shapes as the old server calls). */
import { Chess } from 'chess.js';
import { MATE_BASE } from '@/lib/analysis/classify';
import type { TopLine } from '@/types';
import { liveEngine, playEngine } from './engines';
import { parseUci } from '@/lib/analysis/classify';
import type { EngineFlavor, UciLine } from './uci';

export interface LiveUpdate { depth: number; eval: number; lines: TopLine[]; done: boolean }

export const LIVE_MAX_DEPTH = 24;

/** Engine lines → SAN lines with White-POV evals (first 16 moves). */
export function toTopLines(fen: string, lines: UciLine[]): TopLine[] {
  const white = fen.split(' ')[1] === 'w';
  return lines.map((l) => {
    const board = new Chess(fen);
    const sans: string[] = [];
    for (const u of l.pv.slice(0, 16)) {
      try { sans.push(board.move(parseUci(u)).san); } catch { break; }
    }
    return { san: sans[0] ?? '', uci: l.pv[0], moves: sans, eval: white ? l.score : -l.score };
  }).filter((l) => l.san);
}

/** Stream engine lines for one position, one update per completed depth. Abort the signal to stop. */
export async function runLive(
  fen: string,
  opts: { flavor: EngineFlavor; signal: AbortSignal; multipv?: number; depth?: number; onUpdate: (u: LiveUpdate) => void },
): Promise<void> {
  const board = new Chess(fen);
  if (board.isGameOver()) {
    const score = board.isCheckmate() ? -MATE_BASE : 0;
    opts.onUpdate({ depth: 0, eval: board.turn() === 'w' ? score : -score, lines: [], done: true });
    return;
  }
  const engine = liveEngine(opts.flavor);
  engine.stop(); // a newer position wins: cut the previous search short
  const result = await engine.search(fen, {
    depth: opts.depth ?? LIVE_MAX_DEPTH,
    multipv: opts.multipv ?? 3,
    signal: opts.signal,
    onDepth: (lines) => {
      if (opts.signal.aborted) return;
      const top = toTopLines(fen, lines);
      if (top.length) opts.onUpdate({ depth: lines[0].depth, eval: top[0].eval, lines: top, done: false });
    },
  });
  if (opts.signal.aborted || !result.lines.length) return;
  const top = toTopLines(fen, result.lines);
  if (top.length) opts.onUpdate({ depth: result.lines[0].depth, eval: top[0].eval, lines: top, done: true });
}

// UCI_Elo bottoms out at 1320; weaker levels use Skill Level and a short think (mirrors the backend).
const SKILL: Record<number, { elo?: number; skill: number; ms: number }> = {
  0: { skill: 0, ms: 50 },
  5: { skill: 3, ms: 150 },
  11: { elo: 1500, skill: 11, ms: 1000 },
  16: { elo: 2000, skill: 16, ms: 1000 },
  20: { skill: 20, ms: 1000 },
};

export interface EngineMove { move: string | null; san: string | null; from_sq: string | null; to_sq: string | null; fen: string }

export async function bestMove(fen: string, skillLevel: number, flavor: EngineFlavor, signal?: AbortSignal): Promise<EngineMove> {
  const board = new Chess(fen);
  if (board.isGameOver()) return { move: null, san: null, from_sq: null, to_sq: null, fen };
  const cfg = SKILL[skillLevel] ?? SKILL[20];
  const engine = playEngine(flavor);
  engine.setOption('UCI_LimitStrength', cfg.elo != null);
  if (cfg.elo != null) engine.setOption('UCI_Elo', cfg.elo);
  engine.setOption('Skill Level', cfg.skill);
  const { bestmove } = await engine.search(fen, { movetime: cfg.ms, multipv: 1, signal });
  if (!bestmove) throw new Error('The engine found no move');
  const m = board.move(parseUci(bestmove));
  return { move: bestmove, san: m.san, from_sq: m.from, to_sq: m.to, fen: board.fen() };
}
