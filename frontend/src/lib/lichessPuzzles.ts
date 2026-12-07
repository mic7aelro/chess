/**
 * Lichess puzzles, straight from the browser (the puzzle API sends `Access-Control-Allow-Origin: *`
 * and needs no token):
 *  - `GET /api/puzzle/next?angle=&difficulty=&color=` — one puzzle, with its position as `puzzle.fen`;
 *  - `GET /api/puzzle/batch/{angle}?nb=&difficulty=` — up to 50 at once, without `fen`: the position
 *    is the end of `game.pgn` (initialPly + 1 moves), and `solution[0]` is the solver's move.
 * Without a Lichess login, difficulty is relative to a 1500 rating: easiest ≈ 900–1100,
 * easier ≈ 1100–1350, normal ≈ 1300–1600, harder ≈ 1650–1830, hardest ≈ 1840–2300.
 * Lichess asks for one request at a time and a full minute's pause after a 429, so every request
 * here goes through one queue.
 *
 * The puzzle ladder: one puzzle after another, each a little harder, until the third miss.
 */
import { Chess } from 'chess.js';
import type { Drill } from './drills';

export type Difficulty = 'easiest' | 'easier' | 'normal' | 'harder' | 'hardest';

export interface LichessPuzzle {
  game: { id: string; pgn?: string };
  puzzle: { id: string; rating: number; solution: string[]; themes: string[]; fen?: string; initialPly: number };
}

const API = 'https://lichess.org/api';
const BLOCK_KEY = 'lichess-blocked-until';
let queue: Promise<unknown> = Promise.resolve();
let blockedUntil = 0;

/** Lichess answered 429: it asks for no request before `until` (at least a minute). */
export class LichessBusy extends Error {
  constructor(readonly until: number) {
    super('Lichess is limiting puzzle requests');
    this.name = 'LichessBusy';
  }
}

export const BUSY_MESSAGE = 'Lichess is limiting puzzle requests from this network. Try again in a minute.';

/** When Lichess will take requests again (0 = now). Kept in localStorage so a reload doesn't ask again too soon. */
export function lichessBusyUntil(now = Date.now()): number {
  if (!blockedUntil) {
    try { blockedUntil = Number(localStorage.getItem(BLOCK_KEY)) || 0; } catch { /* no storage: memory only */ }
  }
  return blockedUntil > now ? blockedUntil : 0;
}

function block(retryAfter: string | null) {
  const secs = Math.max(60, Number(retryAfter) || 0);
  blockedUntil = Date.now() + secs * 1000;
  try { localStorage.setItem(BLOCK_KEY, String(blockedUntil)); } catch { /* private mode */ }
}

/** A GET to the Lichess API, after any request already on its way. Throws LichessBusy while Lichess asks us to wait. */
export function lichessGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  const run = async () => {
    signal?.throwIfAborted();
    const busy = lichessBusyUntil();
    if (busy) throw new LichessBusy(busy);
    const res = await fetch(`${API}${path}`, { signal, headers: { Accept: 'application/json' } });
    if (res.status === 429) {
      block(res.headers.get('Retry-After'));
      throw new LichessBusy(blockedUntil);
    }
    if (!res.ok) throw new Error(`Lichess puzzles: ${res.status}`);
    return (await res.json()) as T;
  };
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}

/** The end of the game's moves: the position to solve, and the opponent's move that led to it. */
function replay(pgn?: string): { fen: string; last?: { from: string; to: string } } | null {
  if (!pgn) return null;
  const c = new Chess();
  let last: { from: string; to: string } | undefined;
  try {
    for (const san of pgn.split(/\s+/).filter(Boolean)) { const m = c.move(san); last = { from: m.from, to: m.to }; }
  } catch {
    return null;
  }
  return { fen: c.fen(), last };
}

/** The position to solve: Lichess's `fen`, or the end of the game's moves. */
export function puzzleFen(p: LichessPuzzle): string | null {
  return p.puzzle.fen ?? replay(p.game.pgn)?.fen ?? null;
}

/** Themes that say how long or how big a puzzle is, not what it's about. */
const META = new Set(['short', 'long', 'veryLong', 'oneMove', 'master', 'masterVsMaster', 'superGM', 'crushing', 'advantage', 'equality', 'mate', 'opening', 'middlegame', 'endgame']);

/** 'kingsideAttack' → 'kingside attack', 'mateIn2' → 'mate in 2'. */
export function themeName(theme: string): string {
  return theme.replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace(/([0-9])([A-Za-z])/g, '$1 $2').toLowerCase();
}

/** The themes worth naming as a hint. */
export function themeTags(themes: string[]): string[] {
  return themes.filter((t) => !META.has(t)).map(themeName);
}

/** A Lichess puzzle as a drill, or null when its position can't be read. */
export function drillFromLichess(p: LichessPuzzle, tags: (themes: string[]) => string[] = themeTags): Drill | null {
  const game = replay(p.game.pgn);
  const fen = p.puzzle.fen ?? game?.fen;
  if (!fen || !p.puzzle.solution.length) return null;
  // Only trust the game's last move when it leads to this position.
  const same = (a: string, b: string) => a.split(' ').slice(0, 4).join(' ') === b.split(' ').slice(0, 4).join(' ');
  const lastMove = game?.last && same(game.fen, fen) ? game.last : undefined;
  const id = p.puzzle.id;
  return {
    id: `lichess:${id}`, source: 'lichess', fen, solution: p.puzzle.solution, tags: tags(p.puzzle.themes),
    title: `Lichess puzzle ${id}`, link: `https://lichess.org/training/${id}`, rating: p.puzzle.rating, lastMove,
  };
}

/** Moves the board can't enter (it always promotes to a queen). */
const unplayable = (p: LichessPuzzle) => p.puzzle.themes.includes('underPromotion');

/** Up to 50 puzzles on one theme ('mix' for any) at one difficulty. */
export async function fetchBatch(angle: string, difficulty: Difficulty, nb: number, signal?: AbortSignal): Promise<Drill[]> {
  const q = new URLSearchParams({ nb: String(Math.min(50, nb)), difficulty });
  const data = await lichessGet<{ puzzles: LichessPuzzle[] }>(`/puzzle/batch/${encodeURIComponent(angle)}?${q}`, signal);
  return (data.puzzles ?? []).filter((p) => !unplayable(p)).map((p) => drillFromLichess(p)).filter((d): d is Drill => !!d);
}

type Fetcher = (angle: string, difficulty: Difficulty, nb: number, signal?: AbortSignal) => Promise<Drill[]>;

// ---------- practice ----------

export const DIFFICULTIES: { id: Difficulty; label: string }[] = [
  { id: 'easiest', label: 'Easiest' }, { id: 'easier', label: 'Easier' }, { id: 'normal', label: 'Normal' },
  { id: 'harder', label: 'Harder' }, { id: 'hardest', label: 'Hardest' },
];

/** Lichess puzzle themes to practise, grouped for the picker. */
export const THEME_GROUPS: { name: string; themes: string[] }[] = [
  { name: 'Any', themes: ['mix'] },
  { name: 'Mates', themes: ['mateIn1', 'mateIn2', 'mateIn3', 'backRankMate', 'smotheredMate'] },
  { name: 'Tactics', themes: ['fork', 'pin', 'skewer', 'discoveredAttack', 'doubleCheck', 'hangingPiece', 'trappedPiece', 'sacrifice', 'deflection', 'attraction', 'clearance', 'interference', 'intermezzo', 'xRayAttack', 'capturingDefender', 'quietMove', 'defensiveMove', 'zugzwang'] },
  { name: 'Attack', themes: ['kingsideAttack', 'queensideAttack', 'exposedKing', 'attackingF2F7'] },
  { name: 'Phase', themes: ['opening', 'middlegame', 'endgame', 'advancedPawn', 'promotion'] },
  { name: 'Endgames', themes: ['pawnEndgame', 'rookEndgame', 'bishopEndgame', 'knightEndgame', 'queenEndgame'] },
];

export function themeLabel(theme: string): string {
  if (theme === 'mix') return 'Any theme';
  if (theme === 'attackingF2F7') return 'Attack on f2/f7';
  const n = themeName(theme);
  return n[0].toUpperCase() + n.slice(1);
}

const PRACTICE_BATCH = 12;

/** Practice puzzles for one theme and difficulty, fetched 12 at a time, never the same one twice in a visit. */
export class PuzzleQueue {
  private ready: Drill[] = [];
  private seen = new Set<string>();
  private loading: Promise<void> | null = null;

  constructor(readonly theme: string, readonly difficulty: Difficulty, private fetcher: Fetcher = fetchBatch) {}

  private async refill(signal?: AbortSignal) {
    const got = await this.fetcher(this.theme, this.difficulty, PRACTICE_BATCH, signal);
    const fresh = got.filter((d) => !this.seen.has(d.id));
    if (!fresh.length) throw new Error('Lichess sent no new puzzles');
    for (const d of fresh) this.seen.add(d.id);
    this.ready.push(...fresh);
  }

  /** Fetch more if two or fewer are left. */
  prefetch(signal?: AbortSignal): Promise<void> {
    if (this.ready.length > 2) return Promise.resolve();
    if (!this.loading) this.loading = this.refill(signal).finally(() => { this.loading = null; });
    return this.loading;
  }

  async next(signal?: AbortSignal): Promise<Drill> {
    while (!this.ready.length) await (this.loading ?? this.prefetch(signal));
    const d = this.ready.shift()!;
    this.prefetch(signal).catch(() => {});
    return d;
  }
}

// ---------- the ladder ----------

export const LADDER_BANDS: Difficulty[] = ['easiest', 'easier', 'normal', 'harder', 'hardest'];
/** Puzzles from each band below the top one: 4 × 8 = 32 rungs from ≈ 650 to ≈ 1830. */
export const PER_BAND = 8;
/** Puzzles asked for per request: enough to spread 8 over the band, without asking Lichess for many we never show. */
export const LADDER_BATCH = 20;
export const LADDER_LIVES = 3;

/** `n` puzzles spread evenly over the batch's ratings, easiest first. */
export function rampSlice(drills: Drill[], n: number): Drill[] {
  const sorted = [...drills].sort((a, b) => (a.rating ?? 0) - (b.rating ?? 0));
  if (sorted.length <= n) return sorted;
  const picked = new Set<number>();
  for (let i = 0; i < n; i++) picked.add(Math.round((i * (sorted.length - 1)) / (n - 1)));
  return [...picked].map((i) => sorted[i]);
}

/** Hands out the ladder's puzzles in order, fetching the next band before the queue runs dry. */
export class Ladder {
  private band = 0;
  private ready: Drill[] = [];
  private seen = new Set<string>();
  private top = 0;
  private loading: Promise<void> | null = null;

  constructor(private fetcher: Fetcher = fetchBatch) {}

  private async refill(signal?: AbortSignal) {
    for (let tries = 0; tries < 3; tries++) {
      const top = this.band >= LADDER_BANDS.length - 1;
      const got = await this.fetcher('mix', LADDER_BANDS[Math.min(this.band, LADDER_BANDS.length - 1)], LADDER_BATCH, signal);
      const fresh = got.filter((d) => !this.seen.has(d.id));
      let take: Drill[];
      if (!top) take = rampSlice(fresh, PER_BAND);
      else {
        // At the top band, keep climbing: nothing easier than where the ladder already is.
        const higher = fresh.filter((d) => (d.rating ?? 0) >= this.top - 50);
        take = rampSlice(higher.length >= 5 ? higher : fresh, fresh.length);
      }
      this.band++;
      for (const d of take) this.seen.add(d.id);
      this.ready.push(...take);
      if (take.length) return;
    }
    throw new Error('Lichess sent no new puzzles');
  }

  /** Start fetching the next band if the queue is getting short. */
  prefetch(signal?: AbortSignal): Promise<void> {
    if (this.ready.length > 3) return Promise.resolve();
    if (!this.loading) this.loading = this.refill(signal).finally(() => { this.loading = null; });
    return this.loading;
  }

  async next(signal?: AbortSignal): Promise<Drill> {
    while (!this.ready.length) await (this.loading ?? this.prefetch(signal));
    const d = this.ready.shift()!;
    this.top = Math.max(this.top, d.rating ?? 0);
    this.prefetch(signal).catch(() => {});
    return d;
  }
}

// ---------- leaderboard (this device) ----------

export interface LadderRun { score: number; top: number; at: number }

const RUNS_KEY = 'puzzle-ladder-runs';
const KEEP = 10;

export function loadRuns(): LadderRun[] {
  try {
    const r = JSON.parse(localStorage.getItem(RUNS_KEY) ?? '[]') as LadderRun[];
    return Array.isArray(r) ? r.filter((x) => typeof x?.score === 'number') : [];
  } catch {
    return [];
  }
}

/** The runs with `run` in its place (best score first, then hardest puzzle solved, then earliest), and its rank (1-based, 0 if off the board). */
export function addRun(runs: LadderRun[], run: LadderRun): { runs: LadderRun[]; rank: number } {
  const all = [...runs, run].sort((a, b) => b.score - a.score || b.top - a.top || a.at - b.at).slice(0, KEEP);
  return { runs: all, rank: all.indexOf(run) + 1 };
}

export function saveRuns(runs: LadderRun[]) {
  try { localStorage.setItem(RUNS_KEY, JSON.stringify(runs)); } catch { /* private mode: the board lives for this visit */ }
}
