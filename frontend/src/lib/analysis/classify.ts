/**
 * Move classification, sacrifice detection and accuracy — pure functions, no engine.
 * One-to-one port of backend/services/classify.py; keep the two (and their tests) in step.
 *
 * Score convention: centipawns from the side-to-move's POV; a mate is 10000 + n (mate in n)
 * or -10000 - n (mated in n). Use scoreRank() before comparing two scores, because in that
 * encoding a longer mate looks numerically larger than a shorter one.
 *
 * Only imports chess.js (no path aliases) so the tests run without any bundler config.
 */
import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';

export const MATE_BASE = 10000;

export const PIECE_VALUES: Record<PieceSymbol, number> = { p: 100, n: 300, b: 300, r: 500, q: 900, k: 0 };

// Brilliant / great need the played move to be (practically) the engine's choice.
export const BRILLIANT_MAX_CP_LOSS = 30;
export const GREAT_MAX_CP_LOSS = 15;
// Net material the mover must give up (after any exchange on the square) for a sacrifice.
export const SACRIFICE_MIN_CP = 200;
// A sacrifice in a position that is already decided is not brilliant (≈ +5 pawns),
// unless it forces mate.
export const DECIDED_CP = 500;
// With a forced mate already on the board, only a sacrifice that mates this soon is brilliant.
export const MATE_SAC_MAX_MOVES = 5;
// A sacrifice that threatens mate in one gets more room, as on chess.com: it needn't be the engine's
// move and the mover may already be winning, as long as it keeps a clear win.
export const MATE_THREAT_MAX_LOSS = 0.1;
export const MATE_THREAT_MIN_WP = 0.85;
export const MATE_THREAT_DECIDED_CP = 1000;
// A move in the opening database still ends the book phase if it loses this much win probability
// (as much as an inaccuracy): being played by masters doesn't make 7...Qb6 at +3 a book move.
export const BOOK_MAX_LOSS = 0.06;
// Plies of the opponent's best line to follow before judging how much material was given up.
export const SACRIFICE_PV_PLIES = 8;

export type Classification =
  | 'brilliant' | 'great' | 'best' | 'excellent' | 'good' | 'book'
  | 'inaccuracy' | 'mistake' | 'miss' | 'blunder';

// ---------- scores and win probability ----------

export const isMate = (score: number) => Math.abs(score) >= MATE_BASE;

/** Bigger is always better: mate in 1 > mate in 5 > any cp > mated in 5 > mated in 1. */
export function scoreRank(score: number) {
  if (score >= MATE_BASE) return 2 * MATE_BASE - (score - MATE_BASE);
  if (score <= -MATE_BASE) return -2 * MATE_BASE + (-score - MATE_BASE);
  return score;
}

/** Centipawns lost by the played move, capped so mate swings don't dwarf everything. */
export function cpLoss(best: number, played: number) {
  return Math.min(1000, Math.max(0, scoreRank(best) - scoreRank(played)));
}

/** Win probability [0, 1] used for classification thresholds (400 cp ≈ 91%). */
export function winProb(cp: number) {
  if (cp >= MATE_BASE) return 1;
  if (cp <= -MATE_BASE) return 0;
  return 1 / (1 + 10 ** (-cp / 400));
}

/** Lichess WinPercent.fromCentiPawns: [0, 100], cp clamped to ±1000, mate = ±1000. */
export function lichessWinPercent(cp: number) {
  const c = cp >= MATE_BASE ? 1000 : cp <= -MATE_BASE ? -1000 : Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
}

/** UCI "score cp x" / "score mate n" (side-to-move POV) → encoded score. */
export function encodeUciScore(kind: 'cp' | 'mate', value: number) {
  if (kind === 'cp') return value;
  return value > 0 ? MATE_BASE + value : -MATE_BASE + value;
}

// ---------- static exchange evaluation / sacrifice detection ----------

const other = (c: Color): Color => (c === 'w' ? 'b' : 'w');

function leastValuableCapture(board: Chess, square: Square) {
  let best: { from: Square; to: Square } | null = null;
  let bestValue = Infinity;
  for (const m of board.moves({ verbose: true })) {
    if (m.to !== square || m.promotion) continue;
    const value = m.piece === 'k' ? 1e5 : PIECE_VALUES[m.piece];
    if (value < bestValue) { best = { from: m.from, to: m.to }; bestValue = value; }
  }
  return best;
}

/** Material the side to move can win by a capture sequence on `square` (legal moves, either side may stop). Never < 0. */
export function see(board: Chess, square: Square): number {
  const target = board.get(square);
  if (!target || target.color === board.turn()) return 0;
  const move = leastValuableCapture(board, square);
  if (!move) return 0;
  const gained = PIECE_VALUES[target.type];
  board.move(move);
  try {
    return Math.max(0, gained - see(board, square));
  } finally {
    board.undo();
  }
}

function squaresOf(board: Chess, color: Color) {
  const out: { square: Square; type: PieceSymbol }[] = [];
  for (const row of board.board()) for (const p of row) if (p && p.color === color) out.push({ square: p.square, type: p.type });
  return out;
}

export interface UciMove { from: string; to: string; promotion?: string }

export function parseUci(uci: string): UciMove {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined };
}

/** A copy of `board` with `color` to move and no en-passant square (a probe for SEE, not a real position). */
function withTurn(board: Chess, color: Color) {
  const parts = board.fen().split(' ');
  parts[1] = color;
  parts[3] = '-';
  return new Chess(parts.join(' '), { skipValidation: true });
}

/**
 * What the mover offers with `move`: `value` is the net material (0 if nothing is really given up):
 * after the move, the most the opponent can win from one of the mover's pieces by SEE, minus whatever
 * the move captured. `squares` are the pieces on offer. Pawns and kings don't count as sacrificed pieces. A piece that was already hanging
 * just as badly before the move isn't offered by it (ignoring a threat, not a sacrifice).
 */
function offer(fen: string, uci: string): { value: number; squares: Set<string> } {
  const before = new Chess(fen);
  const mover = before.turn();
  const beforeProbe = withTurn(before, other(mover));
  const board = new Chess(fen);
  const m = board.move(parseUci(uci));
  const capturedValue = m.captured ? PIECE_VALUES[m.captured] : 0;
  const squares = new Set<string>();
  if (board.isCheckmate()) return { value: 0, squares };
  let worst = 0;
  for (const { square, type } of squaresOf(board, mover)) {
    if (type === 'p' || type === 'k') continue;
    const hanging = see(board, square);
    if (hanging && square !== m.to && see(beforeProbe, square) >= hanging) continue;
    if (hanging - capturedValue >= SACRIFICE_MIN_CP) squares.add(square);
    worst = Math.max(worst, hanging);
  }
  return { value: Math.max(0, worst - capturedValue), squares };
}

/** Net material the mover offers with `move`, by SEE alone (see `offer`). */
export function sacrificedMaterial(fen: string, uci: string): number {
  return offer(fen, uci).value;
}

/** The mate in one (SAN) that a quiet, non-checking `move` threatens, or null. */
export function mateThreat(fen: string, uci: string): string | null {
  const board = new Chess(fen);
  const mover = board.turn();
  board.move(parseUci(uci));
  if (board.inCheck() || board.isGameOver()) return null;
  return withTurn(board, mover).moves().find((san) => san.endsWith('#')) ?? null;
}

/** `color`'s material minus the opponent's, in centipawns (kings excluded). */
export function materialBalance(board: Chess, color: Color) {
  let total = 0;
  for (const row of board.board()) for (const p of row) if (p) total += (p.color === color ? 1 : -1) * PIECE_VALUES[p.type];
  return total;
}

/** Most material `color` could win by SEE if it were its turn (only call when the side to move is not in check). */
function threat(board: Chess, color: Color) {
  const probe = withTurn(board, color);
  let best = 0;
  for (const { square, type } of squaresOf(probe, other(color))) {
    if (type !== 'k') best = Math.max(best, see(probe, square));
  }
  return best;
}

/**
 * Material genuinely sacrificed by `move`, confirmed against the engine's best reply line.
 * SEE alone mistakes tactics for sacrifices: a knight move that uncovers an attack on your own
 * queen while hitting theirs "hangs" the queen, and a capture-with-check that wins the piece
 * back a few moves later "hangs" the knight. Follow `replyPv` (up to 8 plies) and judge at its
 * last quiet position:
 *  - still down ≥ SACRIFICE_MIN_CP → that's the sacrifice;
 *  - the opponent took material but the mover is (nearly) level again → a tactic, not a sac;
 *  - the offer was declined → still a sacrifice when the move doesn't simply threaten equal
 *    material back (a check forces the reply, so a checking offer stands);
 *  - the move threatens mate in one and the opponent never gets to take the offered piece → a
 *    sacrifice, even if other pieces are traded on the way (17.Qh6 with Be2 hanging to a check).
 */
export function sacrificeValue(fen: string, uci: string, replyPv: string[] | null | undefined): number {
  const { value: offered, squares: offeredSquares } = offer(fen, uci);
  if (offered < SACRIFICE_MIN_CP) return 0;
  if (!replyPv?.length) return offered;

  const board = new Chess(fen);
  const mover = board.turn();
  const start = materialBalance(board, mover);
  board.move(parseUci(uci));
  const afterFen = board.fen();
  const afterInCheck = board.inCheck();

  let accepted = false;
  let offeredTaken = false;
  let quietDeficit: number | null = null;
  for (let k = 0; k < Math.min(replyPv.length, SACRIFICE_PV_PLIES); k++) {
    const opponentMoving = board.turn() !== mover;
    let played;
    try { played = board.move(parseUci(replyPv[k])); } catch { break; }
    if (opponentMoving && played.captured && played.captured !== 'p' && played.captured !== 'k') accepted = true;
    if (opponentMoving && offeredSquares.has(played.to)) offeredTaken = true;
    if (!opponentMoving) offeredSquares.delete(played.from);
    if (k >= 1 && !played.captured && !board.inCheck()) quietDeficit = start - materialBalance(board, mover);
  }
  const deficit = quietDeficit ?? start - materialBalance(board, mover);

  if (deficit >= SACRIFICE_MIN_CP) return deficit;
  if (accepted && !offeredTaken && mateThreat(fen, uci)) return offered;
  // Taken, and the mover is no more than a pawn down by the end of the line.
  if (accepted) return deficit >= PIECE_VALUES.p ? offered : 0;
  if (!afterInCheck && threat(new Chess(afterFen), mover) >= offered) return 0;
  return offered;
}

// ---------- classification ----------

/**
 * How many of the first `theoryPlies` moves count as book: theory stops at the first move that loses
 * BOOK_MAX_LOSS or more. scores[i] is the eval of position i for the side to move, so move i (0-based)
 * goes from scores[i] to -scores[i + 1] for its mover.
 */
export function bookLength(theoryPlies: number, scores: number[]): number {
  const n = Math.min(theoryPlies, scores.length - 1);
  for (let i = 0; i < n; i++) {
    if (winProb(scores[i]) - winProb(-scores[i + 1]) >= BOOK_MAX_LOSS) return i;
  }
  return n;
}

export function classify(
  scoreBefore: number, // engine's best eval for the mover, before the move
  scoreAfter: number, // eval for the mover after the played move
  opts: { isTopMove: boolean; sacrificeCp: number; secondBest: number | null; threatensMate?: boolean },
): Classification {
  const { isTopMove, sacrificeCp, secondBest, threatensMate = false } = opts;
  const wpBest = winProb(scoreBefore);
  const wpPlayed = winProb(scoreAfter);
  const expectedLoss = Math.max(0, wpBest - wpPlayed);
  const lossCp = cpLoss(scoreBefore, scoreAfter);

  // Miss: had a winning advantage and let most of it go
  if (expectedLoss >= 0.2 && wpBest >= 0.85 && wpPlayed < 0.75) return 'miss';

  const nearTop = isTopMove || lossCp <= BRILLIANT_MAX_CP_LOSS;
  // Separate before/after searches can make the engine's own move look slightly worse than
  // itself; that noise must not cost a top move its brilliancy.
  const sacLoss = isTopMove ? 0 : expectedLoss;

  // Brilliant: a real piece sacrifice that is (practically) the engine's move, in a position
  // that was not already decided, and that doesn't leave the mover worse off.
  if (sacrificeCp >= SACRIFICE_MIN_CP && nearTop && sacLoss < 0.02 && wpPlayed >= 0.45) {
    // A sacrifice that forces mate is brilliant even when the game was already won
    // (Morphy's 16.Qb8+!! in the Opera Game); other sacs in won positions are not, nor is
    // letting a piece go on the way to a long mate that was there anyway.
    const forcedMate = isMate(scoreAfter) && scoreAfter > 0
      && (!isMate(scoreBefore) || scoreAfter - MATE_BASE <= MATE_SAC_MAX_MOVES);
    if (scoreBefore < DECIDED_CP || forcedMate) return 'brilliant';
  }

  // Also brilliant: leaving a piece to be taken because of a mate threat, when that keeps a clear win.
  if (threatensMate && sacrificeCp >= SACRIFICE_MIN_CP && expectedLoss < MATE_THREAT_MAX_LOSS
      && wpPlayed >= MATE_THREAT_MIN_WP && scoreBefore < MATE_THREAT_DECIDED_CP) return 'brilliant';

  // Great: the only move that holds, in a position that is genuinely contested
  if (secondBest != null && (isTopMove || lossCp <= GREAT_MAX_CP_LOSS)
      && wpBest - winProb(secondBest) > 0.25 && wpBest > 0.12 && wpBest < 0.88) return 'great';

  // Best threshold is slightly relaxed to absorb depth-18 noise between two engine calls
  if (isTopMove || expectedLoss < 0.008) return 'best';
  if (expectedLoss < 0.025) return 'excellent';
  if (expectedLoss < 0.06) return 'good';
  if (expectedLoss < 0.12) return 'inaccuracy';
  if (expectedLoss < 0.22) return 'mistake';
  return 'blunder';
}

// ---------- accuracy (lichess AccuracyPercent) ----------

/** Per-move accuracy from the mover's evals (mover POV), lichess constants. */
export function moveAccuracy(beforeCp: number, afterCp: number) {
  const before = lichessWinPercent(beforeCp);
  const after = lichessWinPercent(afterCp);
  if (after >= before) return 100;
  const raw = 103.1668100711649 * Math.exp(-0.04354415386753951 * (before - after)) - 3.166924740191411;
  return Math.max(0, Math.min(100, raw + 1));
}

function stdev(xs: number[]) {
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / xs.length);
}

/**
 * Lichess-style game accuracy per colour.
 * evalsWhite: White-POV eval of every position, start first (length = moves + 1).
 * plies: [ply, counted] per move; counted=false skips the move (book) without breaking the windows.
 */
export function gameAccuracy(evalsWhite: number[], plies: [number, boolean][]): { white: number | null; black: number | null } {
  const wps = evalsWhite.map(lichessWinPercent);
  const n = wps.length;
  if (n < 2) return { white: null, black: null };

  const window = Math.max(2, Math.min(8, Math.floor((n - 1) / 10)));
  const windows: number[][] = [];
  for (let i = 0; i < Math.max(0, Math.min(window, n) - 2); i++) windows.push(wps.slice(0, window));
  for (let i = 0; i + window <= n; i++) windows.push(wps.slice(i, i + window));
  const weights = windows.map((w) => Math.max(0.5, Math.min(12, stdev(w))));

  const out = { white: null as number | null, black: null as number | null };
  for (const [colour, parity] of [['white', 1], ['black', 0]] as const) {
    let wSum = 0, wTotal = 0, invSum = 0, count = 0;
    plies.forEach(([ply, counted], i) => {
      if (ply % 2 !== parity || !counted) return;
      let before = evalsWhite[i], after = evalsWhite[i + 1];
      if (parity === 0) { before = -before; after = -after; }
      const acc = moveAccuracy(before, after);
      const weight = i < weights.length ? weights[i] : weights[weights.length - 1];
      wSum += acc * weight; wTotal += weight;
      invSum += 1 / Math.max(acc, 0.01);
      count++;
    });
    if (count) out[colour] = (wSum / wTotal + count / invSum) / 2;
  }
  return out;
}

/**
 * Rough "played like" rating from average centipawn loss: ≈ 3100·e^(−ACPL/100), so ACPL 15 ≈ 2650,
 * 45 ≈ 2000, 75 ≈ 1450, 120 ≈ 950. One game is a noisy sample — a vibe, not a rating.
 */
export function eloFromAcpl(acpl: number | null) {
  if (acpl == null) return 3000;
  const elo = 3100 * Math.exp(-Math.max(0, acpl) / 100);
  return Math.max(100, Math.min(3100, Math.round(elo / 50) * 50));
}
