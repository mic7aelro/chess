/**
 * Full game review in the browser — a port of backend/services/engine.py `analyse_game`:
 * every position searched in parallel (MultiPV 2, fresh hash), book moves from the Lichess
 * explorer, then classification and accuracy with the shared rules in lib/analysis/classify.
 */
import { Chess } from 'chess.js';
import {
  MATE_BASE, bookLength, classify, cpLoss, eloFromAcpl, gameAccuracy, mateThreat, sacrificeValue,
} from '@/lib/analysis/classify';
import type { AnalysisResult, MoveEval, TopLine } from '@/types';
import { collectBook } from './book';
import { toTopLines } from './live';
import { searchAll } from './engines';
import { ENGINE_LABEL, type EngineFlavor, type SearchResult, type UciLine } from './uci';

export const REVIEW_DEPTH = 18;

export interface ReviewProgress { analyzed: number; total: number }

/** Score for a finished game (side-to-move POV), or null if play goes on. */
function terminalScore(board: Chess): number | null {
  if (board.isCheckmate()) return -MATE_BASE;
  if (board.isStalemate() || board.isInsufficientMaterial()) return 0;
  return null;
}

export function parseGame(pgn: string) {
  const chess = new Chess();
  // chess.js rejects back-to-back comments (Lichess annotations); they don't matter here.
  chess.loadPgn(pgn.replace(/\{[^}]*\}/g, ' ').replace(/^;.*$/gm, ''));
  const history = chess.history({ verbose: true });
  if (!history.length) throw new Error('PGN has no moves');
  return { headers: chess.getHeaders() as Record<string, string>, history };
}

const LINE_PLIES = 10;
const trimLine = (l: TopLine): TopLine => ({ ...l, moves: l.moves.slice(0, LINE_PLIES) });

/** The move played followed by the opponent's best reply line (just the move when the game ended). */
function playedLine(san: string, uci: string, fenAfter: string, reply: UciLine | undefined, evalWhite: number): TopLine {
  const cont = reply ? toTopLines(fenAfter, [reply])[0] : undefined;
  return { san, uci, moves: [san, ...(cont?.moves ?? [])].slice(0, LINE_PLIES), eval: cont?.eval ?? evalWhite };
}

export async function reviewGame(
  pgn: string,
  opts: {
    flavor: EngineFlavor;
    signal?: AbortSignal;
    onProgress?: (p: ReviewProgress) => void;
    /** Positions already searched (same flavor and depth) by an earlier, interrupted run of this review. */
    known?: ReadonlyMap<string, SearchResult>;
    /** Each position as its search finishes, so an interrupted review can pick up from here. */
    onResult?: (fen: string, result: SearchResult) => void;
  },
): Promise<AnalysisResult> {
  const t0 = performance.now();
  const { headers, history } = parseGame(pgn);
  const fens = [history[0].before, ...history.map((m) => m.after)];
  const boards = fens.map((f) => new Chess(f));
  const terminal = boards.map(terminalScore);
  const total = fens.length;

  const known = fens.map((f) => opts.known?.get(f) ?? null);
  let analyzed = known.filter(Boolean).length;
  opts.onProgress?.({ analyzed, total });
  const [searched, book] = await Promise.all([
    searchAll(fens.map((f, i) => (terminal[i] == null && !known[i] ? f : null)), {
      flavor: opts.flavor,
      depth: REVIEW_DEPTH,
      multipv: 2,
      signal: opts.signal,
      onDone: (i, result) => {
        if (known[i]) return;
        if (result) opts.onResult?.(fens[i], result);
        opts.onProgress?.({ analyzed: ++analyzed, total });
      },
    }),
    collectBook(fens, opts.signal),
  ]);
  if (opts.signal?.aborted) throw new DOMException('Review cancelled', 'AbortError');
  const infos = searched.map((r, i) => known[i] ?? r);

  const lines = (i: number) => (infos[i] as SearchResult | null)?.lines ?? [];
  const scores = fens.map((_, i) => terminal[i] ?? lines(i)[0]?.score ?? 0);
  const whiteToMove = (i: number) => boards[i].turn() === 'w';
  const evalsWhite = scores.map((s, i) => (whiteToMove(i) ? s : -s));

  // Theory ends at the first move that throws away the evaluation, even if masters have played it.
  // (The game's opening name stays: those moves were still played in that opening.)
  const keep = bookLength(book.byPly.size, scores);
  for (const ply of [...book.byPly.keys()]) if (ply > keep) book.byPly.delete(ply);

  // Opening names carry forward through the book phase.
  const openingByPly = new Map<number, { name: string; eco: string }>();
  let current: { name: string; eco: string } | null = null;
  for (const ply of [...book.byPly.keys()].sort((a, b) => a - b)) {
    const info = book.byPly.get(ply)!;
    if (info.name) current = { name: info.name, eco: info.eco ?? '' };
    if (current) openingByPly.set(ply, current);
  }

  const moves: MoveEval[] = history.map((m, i) => {
    const ply = i + 1;
    const uci = m.from + m.to + (m.promotion ?? '');
    const before = lines(i);
    const scoreBefore = scores[i];
    const scoreAfter = -scores[i + 1];
    const bestUci = before[0]?.pv[0] ?? null;
    const second = before[1]?.score ?? null;
    const isBook = book.byPly.has(ply);
    const classification = isBook ? 'book' : classify(scoreBefore, scoreAfter, {
      isTopMove: bestUci === uci,
      sacrificeCp: sacrificeValue(m.before, uci, lines(i + 1)[0]?.pv ?? null),
      secondBest: second,
      threatensMate: mateThreat(m.before, uci) != null,
    });
    let bestSan: string | null = null;
    if (bestUci) {
      try { bestSan = new Chess(m.before).move({ from: bestUci.slice(0, 2), to: bestUci.slice(2, 4), promotion: bestUci[4] }).san; } catch { /* stale PV */ }
    }
    const opening = openingByPly.get(ply);
    return {
      ply, san: m.san, uci, from_sq: m.from, to_sq: m.to,
      eval: evalsWhite[i + 1], eval_before: evalsWhite[i],
      cp_loss: cpLoss(scoreBefore, scoreAfter),
      classification, best_san: bestSan, best_uci: bestUci, is_book: isBook,
      opening_name: opening?.name ?? null, opening_eco: opening?.eco ?? null,
      fen: m.after,
      top_lines: toTopLines(m.before, before.slice(0, 2)).map(trimLine),
      alt_lines: [],
      played_line: playedLine(m.san, uci, m.after, lines(i + 1)[0], evalsWhite[i + 1]),
    };
  });

  // A game starting with Black to move begins at ply 2 so odd plies stay White's.
  const firstPly = whiteToMove(0) ? 1 : 2;
  for (const m of moves) m.ply += firstPly - 1;
  const acc = gameAccuracy(evalsWhite, moves.map((m) => [m.ply, !m.is_book]));
  const side = (white: boolean) => {
    const losses = moves.filter((m) => !m.is_book && (m.ply % 2 === 1) === white).map((m) => m.cp_loss);
    const pct = acc[white ? 'white' : 'black'] ?? 100;
    return {
      accuracy: Math.round(pct * 10) / 10,
      elo: eloFromAcpl(losses.length ? losses.reduce((a, b) => a + b, 0) / losses.length : null),
    };
  };

  return {
    headers,
    starting_fen: fens[0],
    initial_lines: [],
    moves,
    opening: book.last,
    white: side(true),
    black: side(false),
    depth: REVIEW_DEPTH,
    engine: ENGINE_LABEL[opts.flavor],
    duration_ms: Math.round(performance.now() - t0),
  };
}
