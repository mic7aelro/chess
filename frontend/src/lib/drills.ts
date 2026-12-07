/**
 * "Find the attacking move" drills, with spaced repetition. Two sources:
 *  - your own games: every missed attack in a reviewed game (lib/missedAttacks.ts) becomes a drill
 *    from your side of the board;
 *  - Lichess puzzles with attacking themes (sacrifice, kingside attack, mating nets), fetched one at
 *    a time when nothing in the deck is due.
 * The deck lives in localStorage; a Leitner box per drill decides when it comes back.
 */
import { Chess } from 'chess.js';
import { missedAttacks } from './missedAttacks';
import type { AnalysisResult } from '../types';

export interface Drill {
  id: string;
  source: 'game' | 'lichess';
  /** Position to solve; the side to move is you. */
  fen: string;
  /** UCI moves, yours first, then alternating. Game drills hold just the engine's move. */
  solution: string[];
  /** For game drills: the engine's whole line (SAN) after the solution move, shown when solved. */
  line?: string[];
  /** Eval of the best move, White's POV (game drills: to accept equally good attacking moves). */
  bestEval?: number;
  tags: string[];
  title: string;
  link?: string;
  rating?: number;
}

export interface DrillStat { box: number; due: number; seen: number; solved: number }

export interface Deck { drills: Drill[]; stats: Record<string, DrillStat> }

/** Days until a drill comes back, by box (0 = just failed: again in this session). */
const INTERVAL_DAYS = [0, 1, 3, 7, 16, 35];
const DAY = 86_400_000;
const KEY = 'attack-drills';

export const emptyDeck = (): Deck => ({ drills: [], stats: {} });

export function loadDeck(): Deck {
  if (typeof localStorage === 'undefined') return emptyDeck();
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? '') as Deck;
    return d && Array.isArray(d.drills) && d.stats ? d : emptyDeck();
  } catch {
    return emptyDeck();
  }
}

export function saveDeck(deck: Deck) {
  try { localStorage.setItem(KEY, JSON.stringify(deck)); } catch { /* full or private mode: the deck lives for this visit */ }
}

/** New drills join the deck due now; ones already there keep their history. */
export function addDrills(deck: Deck, drills: Drill[], now = Date.now()): Deck {
  const have = new Set(deck.drills.map((d) => d.id));
  const fresh = drills.filter((d) => !have.has(d.id));
  if (!fresh.length) return deck;
  const stats = { ...deck.stats };
  for (const d of fresh) stats[d.id] = { box: 0, due: now, seen: 0, solved: 0 };
  return { drills: [...deck.drills, ...fresh], stats };
}

/** Solved first try → next box; otherwise back to box 0. */
export function record(deck: Deck, id: string, solved: boolean, now = Date.now()): Deck {
  const s = deck.stats[id] ?? { box: 0, due: now, seen: 0, solved: 0 };
  const box = solved ? Math.min(s.box + 1, INTERVAL_DAYS.length - 1) : 0;
  const due = now + (box === 0 ? 10 * 60_000 : INTERVAL_DAYS[box] * DAY);
  return { ...deck, stats: { ...deck.stats, [id]: { box, due, seen: s.seen + 1, solved: s.solved + (solved ? 1 : 0) } } };
}

/** The most overdue drill (your own games first when tied), or null when nothing is due. */
export function nextDue(deck: Deck, now = Date.now(), skip?: string): Drill | null {
  const due = deck.drills.filter((d) => d.id !== skip && (deck.stats[d.id]?.due ?? 0) <= now);
  due.sort((a, b) => (deck.stats[a.id]?.due ?? 0) - (deck.stats[b.id]?.due ?? 0) || (a.source === 'game' ? -1 : 1));
  return due[0] ?? null;
}

export function dueCount(deck: Deck, now = Date.now()) {
  return deck.drills.filter((d) => (deck.stats[d.id]?.due ?? 0) <= now).length;
}

// ---------- sources ----------

/** Which side the user played, from the PGN names: their chess.com name, or "You" (games from Play). */
export function userSide(result: AnalysisResult, username: string | null): 'w' | 'b' | null {
  const me = (n?: string) => !!n && (n === 'You' || (!!username && n.toLowerCase() === username.toLowerCase()));
  const h = result.headers;
  return me(h.White) ? 'w' : me(h.Black) ? 'b' : null;
}

/** A drill for every attack `side` missed in a reviewed game. */
export function drillsFromReview(result: AnalysisResult, side: 'w' | 'b', title: string, link?: string): Drill[] {
  const out: Drill[] = [];
  missedAttacks(result).forEach((m, i) => {
    if (!m) return;
    const fen = i === 0 ? result.starting_fen : result.moves[i - 1].fen;
    if ((fen.split(' ')[1] === 'w') !== (side === 'w')) return;
    let uci: string;
    try { uci = new Chess(fen).move(m.best.moves[0]).lan; } catch { return; }
    out.push({
      id: `game:${fen.split(' ').slice(0, 4).join(' ')}:${uci}`,
      source: 'game', fen, solution: [uci], line: m.best.moves, bestEval: m.best.eval,
      tags: m.tags, title: `${title}, move ${Math.floor(i / 2) + 1}`, link,
    });
  });
  return out;
}

/** Lichess themes that are about attacking the king, with what to call them. */
export const ATTACK_THEMES: Record<string, string> = {
  kingsideAttack: 'kingside attack',
  sacrifice: 'sacrifice',
  attackingF2F7: 'attack on f2/f7',
  exposedKing: 'exposed king',
  attraction: 'attraction',
  clearance: 'clearance',
  deflection: 'deflection',
  mateIn2: 'mate in 2',
  mateIn3: 'mate in 3',
  queensideAttack: 'queenside attack',
};

const FETCH_THEMES = ['kingsideAttack', 'sacrifice', 'attackingF2F7', 'exposedKing', 'mateIn2', 'mateIn3'];

export type PuzzleLevel = 'easier' | 'normal' | 'harder';

interface LichessPuzzle {
  game: { id: string };
  puzzle: { id: string; rating: number; solution: string[]; themes: string[]; fen?: string; initialPly: number };
}

/** One attacking puzzle from Lichess, from Black's side when `color` says so. */
export async function fetchPuzzle(opts: { color?: 'white' | 'black'; level?: PuzzleLevel; signal?: AbortSignal } = {}): Promise<Drill> {
  const angle = FETCH_THEMES[Math.floor(Math.random() * FETCH_THEMES.length)];
  const q = new URLSearchParams({ angle, difficulty: opts.level ?? 'normal' });
  if (opts.color) q.set('color', opts.color);
  const res = await fetch(`https://lichess.org/api/puzzle/next?${q}`, { signal: opts.signal, headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Lichess puzzles: ${res.status}`);
  const data = (await res.json()) as LichessPuzzle;
  const p = data.puzzle;
  if (!p.fen) throw new Error('Lichess sent a puzzle without a position');
  const tags = p.themes.filter((t) => t in ATTACK_THEMES).map((t) => ATTACK_THEMES[t]);
  return {
    id: `lichess:${p.id}`, source: 'lichess', fen: p.fen, solution: p.solution, tags,
    title: `Lichess puzzle ${p.id}`, link: `https://lichess.org/training/${p.id}`, rating: p.rating,
  };
}

/** Lichess's rule: any mate is right when the solution move mates. */
export function acceptsMove(fen: string, expected: string, played: string): boolean {
  if (expected === played) return true;
  const a = new Chess(fen), b = new Chess(fen);
  try {
    a.move({ from: expected.slice(0, 2), to: expected.slice(2, 4), promotion: expected[4] });
    b.move({ from: played.slice(0, 2), to: played.slice(2, 4), promotion: played[4] });
  } catch {
    return false;
  }
  return a.isCheckmate() && b.isCheckmate();
}
