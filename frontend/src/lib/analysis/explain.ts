/**
 * Plain-language explanations of a reviewed move, built only from the engine's own lines
 * (the best lines before the move and the opponent's best reply after it). Nothing is guessed:
 * every claim — material won or lost, a mate, what the better move achieves — comes from playing
 * those lines out on a board. Only imports chess.js (tested with vitest, no aliases).
 */
import { Chess, type Color, type PieceSymbol } from 'chess.js';
import { MATE_BASE, isMate, mateThreat, see } from './classify';

export interface LineInput { moves: string[]; eval: number } // SAN moves, White-POV eval

export interface ExplainInput {
  fenBefore: string;
  san: string;
  classification: string | null;
  /** White-POV evals before (engine best) and after the move. */
  evalBefore: number;
  evalAfter: number;
  /** Engine's best lines before the move, best first. */
  topLines: LineInput[];
  /** The move played followed by the opponent's best reply. */
  playedLine?: LineInput | null;
  openingName?: string | null;
}

const NAME: Record<PieceSymbol, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const SIDE: Record<Color, string> = { w: 'White', b: 'Black' };

/** "+1.2", "−0.4", "mate in 3" from the mover's point of view. */
function evalText(cpMover: number) {
  if (isMate(cpMover)) {
    const n = Math.abs(cpMover) - MATE_BASE;
    return cpMover > 0 ? `mate in ${n}` : `getting mated in ${n}`;
  }
  const v = cpMover / 100;
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}`;
}

function standing(cpMover: number) {
  if (isMate(cpMover)) return cpMover > 0 ? 'a forced mate' : 'a lost position';
  const a = Math.abs(cpMover);
  const who = cpMover > 0 ? 'an advantage' : 'a worse position';
  if (a < 50) return 'a balanced position';
  if (a < 150) return cpMover > 0 ? 'a small edge' : 'a slightly worse position';
  if (a < 400) return who;
  return cpMover > 0 ? 'a winning position' : 'a losing position';
}

/** Moves in SAN with move numbers, starting from `fen`: "23...Na4 24.Re2 Naxb2". */
export function numbered(fen: string, moves: string[], max = 5) {
  const parts = fen.split(' ');
  let n = Number(parts[5] ?? 1);
  let white = parts[1] === 'w';
  return moves.slice(0, max).map((m, i) => {
    const s = white ? `${n}.${m}` : i === 0 ? `${n}...${m}` : m;
    if (!white) n++;
    white = !white;
    return s;
  }).join(' ');
}

interface Swing { net: number; lost: PieceSymbol[]; won: PieceSymbol[]; plies: number; mate: boolean }

/**
 * Play `moves` from `fen` and tally material for `side` until the position is quiet
 * (after at least two plies, no capture and no check), within `maxPlies`.
 */
export function materialSwing(fen: string, moves: string[], side: Color, maxPlies = 8): Swing {
  const board = new Chess(fen);
  const lost: PieceSymbol[] = [];
  const won: PieceSymbol[] = [];
  let net = 0, plies = 0, quietNet: number | null = null, quietLost: PieceSymbol[] = [], quietWon: PieceSymbol[] = [], quietPlies = 0;
  for (const san of moves.slice(0, maxPlies)) {
    let m;
    try { m = board.move(san); } catch { break; }
    plies++;
    if (m.captured) {
      if (m.color === side) { won.push(m.captured); net += VALUE[m.captured]; } else { lost.push(m.captured); net -= VALUE[m.captured]; }
    }
    if (m.promotion) net += (m.color === side ? 1 : -1) * (VALUE[m.promotion] - 1);
    if (plies >= 2 && !m.captured && !board.inCheck()) {
      quietNet = net; quietLost = [...lost]; quietWon = [...won]; quietPlies = plies;
    }
    if (board.isCheckmate()) return { net, lost, won, plies, mate: true };
  }
  // A line that ends on a capture the opponent can't win back counts as it stands.
  const last = board.history({ verbose: true }).at(-1);
  if (last?.captured && see(board, last.to) === 0) return { net, lost, won, plies, mate: false };
  return quietNet == null
    ? { net, lost, won, plies, mate: false }
    : { net: quietNet, lost: quietLost, won: quietWon, plies: quietPlies, mate: false };
}

/** The biggest piece on one side of a swing that isn't simply traded back, with its count. */
function topPiece(sw: Swing, gained: boolean): [PieceSymbol, number] | null {
  const counts = new Map<PieceSymbol, number>();
  for (const p of gained ? sw.won : sw.lost) counts.set(p, (counts.get(p) ?? 0) + 1);
  for (const p of gained ? sw.lost : sw.won) counts.set(p, (counts.get(p) ?? 0) - 1);
  return [...counts.entries()].filter(([, c]) => c > 0).sort((a, b) => VALUE[b[0]] - VALUE[a[0]])[0] ?? null;
}

/** What changed hands, in words: "a knight", "the exchange", "two pawns". */
function materialWords(sw: Swing, gained: boolean): string | null {
  const net = gained ? sw.net : -sw.net;
  if (net < 1) return null;
  const mine = gained ? sw.won : sw.lost;
  const theirs = gained ? sw.lost : sw.won;
  if (mine.includes('r') && theirs.some((p) => p === 'n' || p === 'b') && net === 2) return 'the exchange';
  const big = topPiece(sw, gained);
  if (!big) return net === 1 ? 'a pawn' : `${net} pawns' worth of material`;
  const [piece, count] = big;
  if (piece === 'p') return count === 1 ? 'a pawn' : `${count === 2 ? 'two' : count} pawns`;
  return `${piece === 'q' ? 'the' : 'a'} ${NAME[piece]}`;
}

/** The played line measured against the best line: what the move costs compared with the engine's choice. */
function relative(played: Swing, best: Swing): Swing {
  return { net: played.net - best.net, won: [...played.won, ...best.lost], lost: [...played.lost, ...best.won], plies: played.plies, mate: false };
}

/** Explain the move in one to three sentences, or null when there's nothing useful to say. */
export function explainMove(input: ExplainInput): string | null {
  const { fenBefore, san, classification: cls } = input;
  if (!cls) return null;
  if (cls === 'book') return input.openingName ? `A known opening move: ${input.openingName}.` : 'A known opening move.';

  const mover = new Chess(fenBefore).turn();
  const opp: Color = mover === 'w' ? 'b' : 'w';
  const sign = mover === 'w' ? 1 : -1;
  const before = sign * (input.topLines[0]?.eval ?? input.evalBefore);
  const after = sign * input.evalAfter;
  const best = input.topLines[0];
  const second = input.topLines[1];
  const bestSan = best?.moves[0];
  const playedIsBest = bestSan === san;

  // The played move and what follows.
  const afterBoard = new Chess(fenBefore);
  try { afterBoard.move(san); } catch { return null; }
  const fenAfter = afterBoard.fen();
  const reply = input.playedLine?.moves[0] === san ? input.playedLine.moves.slice(1) : (input.playedLine?.moves ?? []);
  const playedSwing = materialSwing(fenBefore, [san, ...reply], mover);
  const replyText = reply.length ? numbered(fenAfter, reply, 4) : '';

  // What the best move would have done.
  const bestSwing = best ? materialSwing(fenBefore, best.moves, mover) : null;
  const bestLineText = best ? numbered(fenBefore, best.moves, 4) : '';
  const bestCp = best ? sign * best.eval : before;

  const out: string[] = [];

  if (afterBoard.isCheckmate()) return 'Checkmate.';

  if (cls === 'brilliant') {
    const played = new Chess(fenBefore).move(san);
    const mate = mateThreat(fenBefore, played.from + played.to + (played.promotion ?? ''));
    if (mate) {
      out.push(`A sacrifice: it leaves a piece to be taken because ${mate} is threatened, and the engine still rates the position ${evalText(after)}.`);
      if (!playedIsBest && bestSan && bestCp - after >= 30) out.push(`${bestSan} was a little more precise (${evalText(bestCp)}).`);
      return out.join(' ');
    }
    const given = materialWords(playedSwing, false);
    out.push(given ? `A sacrifice: it gives up ${given}${replyText ? ` (${replyText})` : ''}, and the engine still rates the position ${evalText(after)}.` : `A sacrifice the engine rates as its top move (${evalText(after)}).`);
    if (isMate(after) && after > 0) out.push(`It leads to ${evalText(after)}.`);
    return out.join(' ');
  }

  if (cls === 'great') {
    out.push(`The only move that keeps ${standing(after)}.`);
    if (second) out.push(`The next best, ${second.moves[0]}, gives ${evalText(sign * second.eval)}.`);
    return out.join(' ');
  }

  const good = cls === 'best' || cls === 'excellent' || cls === 'good';
  if (good) {
    const won = materialWords(playedSwing, true);
    if (isMate(after) && after > 0) out.push(`Forces ${evalText(after)}${replyText ? `: ${replyText}` : ''}.`);
    // Only claim material the evaluation agrees with (not a recapture, not the opponent's sacrifice).
    else if (won && playedSwing.net >= 2 && after - before > -30 && after >= 150) out.push(`Wins ${won}${replyText ? ` after ${replyText}` : ''}.`);
    else if (Math.abs(after) < 50) out.push(`Keeps the balance (${evalText(after)}).`);
    else if (after > 0) out.push(`Keeps ${standing(after)} (${evalText(after)}).`);
    else out.push(`${cls === 'best' ? 'The best try' : 'A reasonable try'} in ${standing(after)} (${evalText(after)}).`);
    if (!playedIsBest && bestSan && cls !== 'best') out.push(`${bestSan} was a little more precise (${evalText(bestCp)}).`);
    return out.join(' ');
  }

  // Inaccuracy, mistake, miss, blunder: what goes wrong, then what was better. Material is measured
  // against the best line, so a recapture both moves make doesn't count, and a missed win is a miss.
  const rel = bestSwing ? relative(playedSwing, bestSwing) : playedSwing;
  const relWords = -rel.net >= (cls === 'inaccuracy' ? 1 : 2) ? materialWords(rel, false) : null;
  const relPiece = relWords ? topPiece(rel, false)?.[0] : undefined;
  // The evaluation has to agree (about half a pawn per pawn lost), or the line was cut mid-exchange.
  const clamp = (v: number) => Math.max(-1000, Math.min(1000, v));
  const evalAgrees = clamp(before) - clamp(after) >= 50 * -rel.net;
  const loses = !!relWords && evalAgrees && (relPiece ? playedSwing.lost.includes(relPiece) : playedSwing.net < 0);
  // Show the reply up to where the material changes hands.
  const replyUpTo = reply.length ? numbered(fenAfter, reply, Math.max(2, Math.min(6, playedSwing.plies - 1))) : '';

  if (isMate(after) && after < 0) {
    out.push(`This allows ${SIDE[opp]} to force mate${replyText ? `: ${replyText}` : ''}.`);
  } else if (loses) {
    out.push(`This loses ${relWords}${replyUpTo ? ` after ${replyUpTo}` : ''}.`);
  } else {
    if (cls === 'miss') out.push(`This lets a winning position slip: ${evalText(before)} becomes ${evalText(after)}.`);
    else if (standing(before) === standing(after)) out.push(`The evaluation drops from ${evalText(before)} to ${evalText(after)}.`);
    else out.push(`This turns ${standing(before)} (${evalText(before)}) into ${standing(after)} (${evalText(after)}).`);
    if (replyText) out.push(`${SIDE[opp]} answers ${replyText}.`);
  }

  if (bestSan && !playedIsBest) {
    let why = ` (${evalText(bestCp)})`;
    if (isMate(bestCp) && bestCp > 0) why = `, which forces ${evalText(bestCp)}`;
    else if (relWords && !loses && evalAgrees) why = `, winning ${relWords} (${bestLineText})`;
    else if (bestSwing && bestSwing.net >= 2 && bestCp >= 150) {
      const gain = materialWords(bestSwing, true);
      if (gain) why = `, winning ${gain} (${bestLineText})`;
    }
    out.push(`Better was ${bestSan}${why}.`);
  }
  return out.join(' ');
}
