import { Chess } from 'chess.js';
import type { Classification } from '@/types';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export const MATE = 10000;

export function isMate(cp: number) {
  return Math.abs(cp) >= MATE;
}

/** "+1.24", "-0.30", "M3", "-M2" — White's perspective. */
export function formatEval(cp: number, { sign = true, digits = 2 } = {}): string {
  if (cp >= MATE) return `M${cp - MATE}`;
  if (cp <= -MATE) return `-M${-cp - MATE}`;
  const pawns = (cp / 100).toFixed(digits);
  return sign && cp > 0 ? `+${pawns}` : pawns;
}

export function whiteToMove(fen: string) {
  return fen.split(' ')[1] !== 'b';
}

/** Move number shown before a move played from `fenBefore`. */
export function moveNumber(fenBefore: string) {
  return Number(fenBefore.split(' ')[5] ?? 1) || 1;
}

/** Position key without move counters, for repertoire lookups. */
export function positionKey(fen: string) {
  return fen.split(' ').slice(0, 4).join(' ');
}

export function pieceCount(fen: string) {
  return (fen.split(' ')[0].match(/[a-zA-Z]/g) ?? []).length;
}

/** Try a move; returns the resulting FEN + SAN, or null if illegal. Auto-queens. */
export function tryMove(fen: string, from: string, to: string) {
  const chess = new Chess(fen);
  try {
    const m = chess.move({ from, to, promotion: 'q' });
    return { fen: chess.fen(), san: m.san, from: m.from, to: m.to, uci: m.lan };
  } catch {
    return null;
  }
}

export function sanToMove(fen: string, san: string) {
  const chess = new Chess(fen);
  try {
    const m = chess.move(san);
    return { fen: chess.fen(), san: m.san, from: m.from, to: m.to, uci: m.lan };
  } catch {
    return null;
  }
}

export function gameOverReason(fen: string): string | null {
  const chess = new Chess(fen);
  if (!chess.isGameOver()) return null;
  if (chess.isCheckmate()) return chess.turn() === 'w' ? 'Black wins by checkmate' : 'White wins by checkmate';
  if (chess.isStalemate()) return 'Draw by stalemate';
  if (chess.isThreefoldRepetition()) return 'Draw by repetition';
  if (chess.isInsufficientMaterial()) return 'Draw by insufficient material';
  return 'Draw by the 50-move rule';
}

/** PGN from a list of SAN moves starting at `startFen`. */
export function buildPgn(startFen: string, sans: string[], headers: Record<string, string> = {}): string {
  const chess = new Chess(startFen);
  for (const [k, v] of Object.entries(headers)) chess.setHeader(k, v);
  if (startFen !== START_FEN) {
    chess.setHeader('SetUp', '1');
    chess.setHeader('FEN', startFen);
  }
  for (const san of sans) chess.move(san);
  return chess.pgn();
}

export const CLASSIFICATION_LABEL: Record<Classification, string> = {
  book: 'Book',
  brilliant: 'Brilliant',
  great: 'Great',
  best: 'Best',
  excellent: 'Excellent',
  good: 'Good',
  inaccuracy: 'Inaccuracy',
  mistake: 'Mistake',
  miss: 'Miss',
  blunder: 'Blunder',
};

/** Classes that earn an icon in the move list and a badge on the board. */
export const NOTABLE = new Set<Classification>(['brilliant', 'great', 'inaccuracy', 'mistake', 'miss', 'blunder']);
export const BAD = new Set<Classification>(['inaccuracy', 'mistake', 'miss', 'blunder']);
