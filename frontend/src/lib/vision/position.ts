import { Chess } from 'chess.js';

/**
 * A position as 8 rows of 8 cells: '' for empty, else a FEN piece letter (PNBRQK white, pnbrqk black).
 * A Board is in FEN order (row 0 = rank 8, column 0 = the a-file). A grid read off an image is in
 * the image's own order (row 0 = top), which is the same thing only when White is at the bottom.
 */
export type Board = string[][];
export type Color = 'w' | 'b';
export interface Castling { K: boolean; Q: boolean; k: boolean; q: boolean }

const FILES = 'abcdefgh';

export function emptyBoard(): Board {
  return Array.from({ length: 8 }, () => Array<string>(8).fill(''));
}

export function rotate180(grid: Board): Board {
  return grid.map((_, r) => grid[7 - r].slice().reverse());
}

/** The board an image grid shows: rotated when Black is at the bottom of the picture. */
export function boardFromImage(grid: Board, blackAtBottom: boolean): Board {
  return blackAtBottom ? rotate180(grid) : grid.map((row) => row.slice());
}

export function squareName(row: number, col: number) {
  return `${FILES[col]}${8 - row}`;
}

/**
 * Whether the picture shows the board from Black's side, judged by where each side's pieces are:
 * pawns start next to their own king's side and advance away from it, and kings mostly stay home.
 * Every white pawn or king in the lower half (and black one in the upper half) votes for White at
 * the bottom; the rest of the pieces count a little. No evidence → White at the bottom.
 */
export function guessBlackAtBottom(grid: Board): boolean {
  let vote = 0;
  grid.forEach((row, r) => row.forEach((p) => {
    if (!p) return;
    const down = r - 3.5;                      // > 0 in the lower half of the picture
    const sign = p === p.toUpperCase() ? 1 : -1; // white pieces vote with their row, black against
    const weight = /[pP]/.test(p) ? 1 : /[kK]/.test(p) ? 2 : 0.25;
    vote += sign * weight * down;
  }));
  return vote < 0;
}

/** Castling rights the placement allows: king and rook still on their starting squares. */
export function possibleCastling(board: Board): Castling {
  return {
    K: board[7][4] === 'K' && board[7][7] === 'R',
    Q: board[7][4] === 'K' && board[7][0] === 'R',
    k: board[0][4] === 'k' && board[0][7] === 'r',
    q: board[0][4] === 'k' && board[0][0] === 'r',
  };
}

export function placement(board: Board): string {
  return board.map((row) => {
    let s = '', empty = 0;
    for (const p of row) {
      if (!p) { empty++; continue; }
      if (empty) { s += empty; empty = 0; }
      s += p;
    }
    return empty ? s + empty : s;
  }).join('/');
}

export function toFen(board: Board, turn: Color, castling: Castling): string {
  const ok = possibleCastling(board);
  const rights = (['K', 'Q', 'k', 'q'] as const).filter((c) => castling[c] && ok[c]).join('') || '-';
  return `${placement(board)} ${turn} ${rights} - 0 1`;
}

const NAME: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const side = (c: Color) => (c === 'w' ? 'White' : 'Black');

/**
 * What makes this position impossible, in plain words; empty when it's a legal position.
 * chess.js checks the FEN itself; these catch what it lets through or words badly.
 */
export function problems(board: Board, turn: Color): string[] {
  const out: string[] = [];
  const count: Record<string, number> = {};
  const backRank: string[] = [];
  board.forEach((row, r) => row.forEach((p, c) => {
    if (!p) return;
    count[p] = (count[p] ?? 0) + 1;
    if ((p === 'P' || p === 'p') && (r === 0 || r === 7)) backRank.push(squareName(r, c));
  }));
  for (const c of ['w', 'b'] as const) {
    const k = c === 'w' ? 'K' : 'k';
    const n = count[k] ?? 0;
    if (n === 0) out.push(`${side(c)} has no king.`);
    if (n > 1) out.push(`${side(c)} has ${n} kings — there can only be one.`);
    const pawns = count[c === 'w' ? 'P' : 'p'] ?? 0;
    if (pawns > 8) out.push(`${side(c)} has ${pawns} pawns (at most 8).`);
    const total = Object.entries(count).filter(([p]) => (p === p.toUpperCase()) === (c === 'w')).reduce((s, [, v]) => s + v, 0);
    if (total > 16) out.push(`${side(c)} has ${total} pieces (at most 16).`);
    else if (pawns <= 8) {
      // Every piece beyond the starting set must have been a pawn once.
      const extra = (['q', 'r', 'b', 'n'] as const).reduce((s, p) => {
        const start = p === 'q' ? 1 : 2;
        return s + Math.max(0, (count[c === 'w' ? p.toUpperCase() : p] ?? 0) - start);
      }, 0);
      if (pawns + extra > 8) out.push(`${side(c)} has more promoted pieces than missing pawns.`);
    }
  }
  if (backRank.length) out.push(`${backRank.length > 1 ? 'Pawns' : 'A pawn'} on the first or last rank (${backRank.join(', ')}).`);
  if (out.length) return out;

  // Kings are fine: the side that isn't moving mustn't be in check.
  const other: Color = turn === 'w' ? 'b' : 'w';
  try {
    const chess = new Chess(`${placement(board)} ${other} - - 0 1`, { skipValidation: true });
    if (chess.inCheck()) return [`${side(other)} is in check, so it must be ${side(other)} to move.`];
  } catch { /* reported below */ }
  try {
    new Chess(`${placement(board)} ${turn} - - 0 1`);
  } catch (e) {
    return [e instanceof Error ? e.message.replace(/^Invalid FEN: /, '') : 'Not a legal position.'];
  }
  return [];
}

export function pieceName(p: string) {
  return `${p === p.toUpperCase() ? 'White' : 'Black'} ${NAME[p.toLowerCase()]}`;
}
