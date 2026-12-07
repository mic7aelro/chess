/**
 * The Coach: what your reviewed games say about your play. Each review of one of your games becomes a
 * small record (kept on this device, or read back from the library); the report adds them up and
 * the suggestions turn the clearest patterns into something to do next. Only the review's own data
 * is used: classifications, evals, engine lines, missed attacks (lib/missedAttacks.ts) and, when the
 * local model of you ran, habit / slip tags (lib/personal.ts). No claim is made from too few games.
 */
import { buildPgn } from './chess';
import { moveAccuracy, winProb } from './analysis/classify';
import { missedAttacks } from './missedAttacks';
import type { MoveHabit } from './personal';
import { LINES } from './trainerLines';
import type { AnalysisResult, Classification, MoveEval, TopLine } from '../types';

export type Phase = 'opening' | 'middlegame' | 'endgame';
export const PHASES: Phase[] = ['opening', 'middlegame', 'endgame'];
type Bad = 'inaccuracy' | 'mistake' | 'miss' | 'blunder';
const BAD: ReadonlySet<Classification> = new Set<Classification>(['inaccuracy', 'mistake', 'miss', 'blunder']);

export interface CoachMistake {
  /** Index of the move in the game: the Review cursor i + 1 shows it. */
  i: number;
  fenBefore: string;
  san: string;
  cls: Classification;
  /** White-POV evals before (engine best) and after the move. */
  evalBefore: number;
  evalAfter: number;
  /** Win chance you gave away, percentage points (the classification scale). */
  wpLoss: number;
  best?: TopLine;
  played?: TopLine;
  phase: Phase;
  opening?: string | null;
  /** What the missed attacking move did ("check", "sacrifice"…), when the best move was an attack. */
  attack?: string[];
  /** Your model's verdict: true = habit, false = slip; absent when the model didn't run. */
  habit?: boolean;
  /** The model's numbers, passed to Explain. */
  habitInfo?: MoveHabit;
}

export interface PhaseStat { moves: number; accSum: number; bad: number }

export interface CoachGame {
  id: string;
  title: string;
  /** PGN date ("2026.12.05"), when known. */
  date: string | null;
  /** When the game was played (from the PGN date) or, without one, first recorded. */
  at: number;
  side: 'w' | 'b';
  result: 'win' | 'draw' | 'loss' | null;
  timeControl: string | null;
  opening: string | null;
  accuracy: number | null;
  phases: Record<Phase, PhaseStat>;
  counts: Record<Bad, number>;
  missedAttacks: number;
  /** Your mistakes split by your model; null when it didn't run for this game. */
  habits: { habit: number; slip: number } | null;
  /** Your costliest moves, worst first. */
  mistakes: CoachMistake[];
  pgn: string;
  /** The library game this came from. */
  reviewId?: string | null;
  link?: string;
}

const MAX_MISTAKES = 8;
const LINE_MOVES = 12;
/** Opening phase: book moves and the first 12 moves. */
const OPENING_PLIES = 24;
/** Endgame: queens, rooks and minor pieces left on the board worth at most this much (both sides; 62 at the start). */
const ENDGAME_MATERIAL = 26;
const PIECE: Record<string, number> = { q: 9, r: 5, b: 3, n: 3 };

export function phaseOf(fenBefore: string, i: number, isBook: boolean): Phase {
  let material = 0;
  for (const c of fenBefore.split(' ')[0].toLowerCase()) material += PIECE[c] ?? 0;
  if (material <= ENDGAME_MATERIAL) return 'endgame';
  return isBook || i < OPENING_PLIES ? 'opening' : 'middlegame';
}

/** FNV-1a, for an id when the PGN has no link. */
function hash(s: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

export function gameId(result: AnalysisResult) {
  const h = result.headers;
  if (h.Link) return h.Link;
  return `g:${hash([result.starting_fen, h.White, h.Black, h.Date, ...result.moves.map((m) => m.san)].join(' '))}`;
}

function parseDate(d: string | undefined): number | null {
  const m = d?.match(/^(\d{4})\.(\d{2})\.(\d{2})$/);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
}

const trim = (l: TopLine | null | undefined) => (l && l.moves.length ? { ...l, moves: l.moves.slice(0, LINE_MOVES) } : undefined);

function evalBefore(result: AnalysisResult, i: number, m: MoveEval) {
  return m.eval_before ?? (i ? result.moves[i - 1].eval : result.initial_lines[0]?.eval ?? 0);
}

/** Your model's verdict on one move (lib/personal.ts: `isHabit`), with its numbers for Explain. */
export interface HabitTag { habit: boolean; info: MoveHabit }

/** A review of one of your games as a Coach record. `habits`: your model's tags, per move, when it ran. */
export function summarize(
  result: AnalysisResult,
  side: 'w' | 'b',
  opts: { habits?: (HabitTag | null)[] | null; reviewId?: string | null; now?: number } = {},
): CoachGame {
  const h = result.headers;
  const white = side === 'w';
  const pov = (cp: number) => (white ? cp : -cp);
  const missed = missedAttacks(result);
  const phases: Record<Phase, PhaseStat> = {
    opening: { moves: 0, accSum: 0, bad: 0 }, middlegame: { moves: 0, accSum: 0, bad: 0 }, endgame: { moves: 0, accSum: 0, bad: 0 },
  };
  const counts: Record<Bad, number> = { inaccuracy: 0, mistake: 0, miss: 0, blunder: 0 };
  const mistakes: CoachMistake[] = [];
  let missedCount = 0;
  let habit = 0, slip = 0, tagged = false;

  result.moves.forEach((m, i) => {
    const fenBefore = i ? result.moves[i - 1].fen : result.starting_fen;
    if ((fenBefore.split(' ')[1] === 'w') !== white || !m.classification) return;
    const phase = phaseOf(fenBefore, i, m.is_book);
    const before = evalBefore(result, i, m);
    const bad = BAD.has(m.classification);
    if (!m.is_book && m.classification !== 'book') {
      phases[phase].moves++;
      phases[phase].accSum += moveAccuracy(pov(before), pov(m.eval));
      if (bad) phases[phase].bad++;
    }
    if (bad) counts[m.classification as Bad]++;
    const attack = missed[i];
    if (attack) missedCount++;
    if (!bad && !attack) return;
    const hb = opts.habits?.[i] ?? null;
    if (hb && bad) { tagged = true; if (hb.habit) habit++; else slip++; }
    mistakes.push({
      i, fenBefore, san: m.san, cls: m.classification, evalBefore: before, evalAfter: m.eval,
      wpLoss: Math.max(0, Math.round((winProb(pov(before)) - winProb(pov(m.eval))) * 1000) / 10),
      best: trim(m.top_lines?.[0]) ?? (m.best_san ? { san: m.best_san, moves: [m.best_san], eval: before } : undefined),
      played: trim(m.played_line),
      phase, opening: m.opening_name ?? null,
      ...(attack ? { attack: attack.tags } : {}),
      ...(hb ? { habit: hb.habit, habitInfo: { p: hb.info.p, rank: hb.info.rank, top: hb.info.top.slice(0, 3) } } : {}),
    });
  });
  mistakes.sort((a, b) => b.wpLoss - a.wpLoss || a.i - b.i);

  const res = h.Result;
  const result_: CoachGame['result'] = res === '1/2-1/2' ? 'draw'
    : res === '1-0' ? (white ? 'win' : 'loss') : res === '0-1' ? (white ? 'loss' : 'win') : null;
  const date = (h.UTCDate || h.Date) && !(h.UTCDate || h.Date).includes('?') ? (h.UTCDate || h.Date) : null;
  const opening = result.opening?.name ?? [...result.moves].reverse().find((m) => m.opening_name)?.opening_name ?? null;
  const acc = (white ? result.white : result.black).accuracy;

  return {
    id: gameId(result),
    title: `${h.White || 'White'} – ${h.Black || 'Black'}`,
    date,
    at: parseDate(date ?? undefined) ?? opts.now ?? Date.now(),
    side,
    result: result_,
    timeControl: h.TimeControl || null,
    opening,
    accuracy: acc > 0 ? Math.round(acc * 10) / 10 : null,
    phases,
    counts,
    missedAttacks: missedCount,
    habits: tagged ? { habit, slip } : null,
    mistakes: mistakes.slice(0, MAX_MISTAKES),
    pgn: buildPgn(result.starting_fen, result.moves.map((m) => m.san), h),
    reviewId: opts.reviewId ?? null,
    ...(h.Link ? { link: h.Link } : {}),
  };
}

// ---------- the record on this device ----------

const KEY = 'coach-games';
const MAX_GAMES = 200;

export function loadCoachGames(): CoachGame[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const g = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(g) ? g : [];
  } catch {
    return [];
  }
}

/** New games join, known ones are replaced (keeping a library id or habit tags the new copy lacks). Newest first, capped. */
export function mergeGames(games: CoachGame[], incoming: CoachGame[]): CoachGame[] {
  const byId = new Map(games.map((g) => [g.id, g]));
  for (const g of incoming) {
    const old = byId.get(g.id);
    byId.set(g.id, old ? {
      ...g,
      reviewId: g.reviewId ?? old.reviewId ?? null,
      habits: g.habits ?? old.habits,
      mistakes: g.habits || !old.habits ? g.mistakes : old.mistakes,
      at: Math.min(g.at, old.at),
    } : g);
  }
  return [...byId.values()].sort((a, b) => b.at - a.at).slice(0, MAX_GAMES);
}

export function saveCoachGames(games: CoachGame[]) {
  try { localStorage.setItem(KEY, JSON.stringify(games)); } catch { /* full or private mode: kept for this visit */ }
}

export function recordGames(incoming: CoachGame[]): CoachGame[] {
  const next = mergeGames(loadCoachGames(), incoming);
  saveCoachGames(next);
  return next;
}

// ---------- report ----------

/** Games the report looks at: the most recent ones, so it follows how you play now. */
export const REPORT_GAMES = 30;
/** Fewer games than this and the patterns are noise: the coach asks for more first. */
export const MIN_GAMES = 5;
const MIN_PHASE_MOVES = 30;

export interface OpeningStat {
  name: string;
  games: number;
  /** Points per game, 0–1. */
  score: number | null;
  accuracy: number | null;
  /** Average move number of your first mistake or blunder (games without one don't count; needs two that have one). */
  firstBad: number | null;
  /** A Train line for this opening (your Black repertoire), when there is one. */
  line: string | null;
}

export type MistakeRow = CoachMistake & { game: CoachGame };

export interface CoachReport {
  games: CoachGame[];
  accuracy: number | null;
  /** Your accuracy per game, oldest first. */
  trend: { id: string; accuracy: number }[];
  score: { win: number; draw: number; loss: number };
  phases: Record<Phase, { moves: number; accuracy: number | null; badPer10: number | null }>;
  /** Per game. */
  perGame: Record<Bad | 'missedAttacks', number>;
  habits: { games: number; habit: number; slip: number };
  openings: OpeningStat[];
  mistakes: MistakeRow[];
}

/** "Sicilian Defense: Dragon Variation, Yugoslav Attack" → "Sicilian Defense: Dragon Variation". */
export function openingFamily(name: string) {
  const [head, rest] = name.split(':');
  return rest ? `${head}: ${rest.split(',')[0].trim()}` : head.trim();
}

const LINE_KEYS: [RegExp, string][] = [
  [/dragon/, 'dragon-yugoslav-bc4'],
  [/moscow/, 'anti-moscow'],
  [/alapin/, 'anti-alapin'],
  [/grand prix/, 'anti-grand-prix'],
  [/smith-morra|morra gambit/, 'anti-smith-morra'],
  [/sicilian.*closed|closed sicilian/, 'anti-closed'],
  [/king's indian defense.*(bayonet)/, 'kid-bayonet'],
  [/king's indian defense.*(s[aä]misch)/, 'kid-samisch'],
  [/king's indian defense.*four pawns/, 'kid-four-pawns'],
  [/king's indian defense.*averbakh/, 'kid-averbakh'],
  [/king's indian defense.*fianchetto/, 'kid-fianchetto'],
  [/king's indian defen[cs]e/, 'kid-mar-del-plata'],
  [/london/, 'd4-london'],
  [/trompowsky/, 'd4-trompowsky'],
];

/** The Train line for an opening you reached as Black (Train holds a Black repertoire only). */
export function trainerLineFor(opening: string | null, side: 'w' | 'b'): string | null {
  if (!opening || side !== 'b') return null;
  const n = opening.toLowerCase().replace(/[’‘]/g, "'");
  const id = LINE_KEYS.find(([re]) => re.test(n))?.[1] ?? null;
  return id && LINES.some((l) => l.id === id) ? id : null;
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const round1 = (x: number | null) => (x == null ? null : Math.round(x * 10) / 10);

export function buildReport(all: CoachGame[], limit = REPORT_GAMES): CoachReport {
  const games = [...all].sort((a, b) => b.at - a.at).slice(0, limit);
  const n = games.length || 1;
  const accs = games.filter((g) => g.accuracy != null);

  const phases = Object.fromEntries(PHASES.map((p) => {
    const moves = games.reduce((s, g) => s + g.phases[p].moves, 0);
    const acc = games.reduce((s, g) => s + g.phases[p].accSum, 0);
    const bad = games.reduce((s, g) => s + g.phases[p].bad, 0);
    return [p, { moves, accuracy: moves ? round1(acc / moves) : null, badPer10: moves ? round1((bad / moves) * 10) : null }];
  })) as CoachReport['phases'];

  const byOpening = new Map<string, CoachGame[]>();
  for (const g of games) {
    if (!g.opening) continue;
    const k = openingFamily(g.opening);
    byOpening.set(k, [...(byOpening.get(k) ?? []), g]);
  }
  const openings: OpeningStat[] = [...byOpening].map(([name, gs]) => {
    const scored = gs.filter((g) => g.result);
    const firstBad = gs.map((g) => g.mistakes.filter((m) => m.cls === 'mistake' || m.cls === 'blunder' || m.cls === 'miss')
      .reduce((lo, m) => Math.min(lo, m.i), Infinity)).filter(Number.isFinite).map((i) => Math.floor(i / 2) + 1);
    const lineGame = gs.find((g) => trainerLineFor(g.opening, g.side));
    return {
      name, games: gs.length,
      score: scored.length ? scored.reduce((s, g) => s + (g.result === 'win' ? 1 : g.result === 'draw' ? 0.5 : 0), 0) / scored.length : null,
      accuracy: round1(avg(gs.filter((g) => g.accuracy != null).map((g) => g.accuracy!))),
      firstBad: firstBad.length >= 2 ? round1(avg(firstBad)) : null,
      line: lineGame ? trainerLineFor(lineGame.opening, lineGame.side) : null,
    };
  }).sort((a, b) => b.games - a.games || a.name.localeCompare(b.name));

  const tagged = games.filter((g) => g.habits);
  return {
    games,
    accuracy: round1(avg(accs.map((g) => g.accuracy!))),
    trend: [...accs].reverse().map((g) => ({ id: g.id, accuracy: g.accuracy! })),
    score: {
      win: games.filter((g) => g.result === 'win').length,
      draw: games.filter((g) => g.result === 'draw').length,
      loss: games.filter((g) => g.result === 'loss').length,
    },
    phases,
    perGame: {
      inaccuracy: games.reduce((s, g) => s + g.counts.inaccuracy, 0) / n,
      mistake: games.reduce((s, g) => s + g.counts.mistake, 0) / n,
      miss: games.reduce((s, g) => s + g.counts.miss, 0) / n,
      blunder: games.reduce((s, g) => s + g.counts.blunder, 0) / n,
      missedAttacks: games.reduce((s, g) => s + g.missedAttacks, 0) / n,
    },
    habits: {
      games: tagged.length,
      habit: tagged.reduce((s, g) => s + g.habits!.habit, 0),
      slip: tagged.reduce((s, g) => s + g.habits!.slip, 0),
    },
    openings,
    mistakes: games.flatMap((g) => g.mistakes.map((m) => ({ ...m, game: g }))).sort((a, b) => b.wpLoss - a.wpLoss),
  };
}

// ---------- what to work on next ----------

export interface MistakeFilter { phase?: Phase; cls?: Classification; habit?: boolean; attack?: boolean; opening?: string }

export type CoachAction =
  | { kind: 'drills' }
  | { kind: 'scan' }
  | { kind: 'line'; id: string }
  | { kind: 'mistakes'; filter: MistakeFilter };

export interface Suggestion { id: string; title: string; detail: string; label: string; action: CoachAction; weight: number }

export function matches(m: MistakeRow, f: MistakeFilter) {
  return (!f.phase || m.phase === f.phase)
    && (!f.cls || m.cls === f.cls)
    && (f.habit == null || m.habit === f.habit)
    && (!f.attack || !!m.attack)
    && (!f.opening || (!!m.game.opening && openingFamily(m.game.opening) === f.opening));
}

const PHASE_NAME: Record<Phase, string> = { opening: 'openings', middlegame: 'middlegames', endgame: 'endgames' };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const fmt = (x: number) => (Math.round(x * 10) / 10).toString();
/** "About 1.4 blunders", "about 1 blunder". */
const about = (x: number, one: string, many = `${one}s`) => `${fmt(x)} ${fmt(x) === '1' ? one : many}`;

/** The clearest patterns first, at most `max`. `due`: attack drills due now. */
export function suggest(r: CoachReport, { due = 0, max = 4 }: { due?: number; max?: number } = {}): Suggestion[] {
  const out: Suggestion[] = [];
  const n = r.games.length;

  if (due > 0) out.push({
    id: 'drills', weight: 90, label: 'Drill now', action: { kind: 'drills' },
    title: `${plural(due, 'attack drill')} due`,
    detail: 'Spaced repetition only works if you show up: a few minutes now keeps them in memory.',
  });

  if (n < MIN_GAMES) {
    out.push({
      id: 'more-games', weight: 100, label: 'Add saved games', action: { kind: 'scan' },
      title: n ? `Only ${plural(n, 'reviewed game')} so far` : 'No reviewed games of yours yet',
      detail: `Review a few more of your games, or add the ones saved in your library. From ${MIN_GAMES} games on, the coach looks for patterns.`,
    });
    return out.sort((a, b) => b.weight - a.weight).slice(0, max);
  }

  // The weakest phase, if clearly weaker than your best one.
  const ph = PHASES.filter((p) => r.phases[p].moves >= MIN_PHASE_MOVES && r.phases[p].accuracy != null);
  if (ph.length >= 2) {
    const sorted = [...ph].sort((a, b) => r.phases[a].accuracy! - r.phases[b].accuracy!);
    const worst = sorted[0], best = sorted[sorted.length - 1];
    const gap = r.phases[best].accuracy! - r.phases[worst].accuracy!;
    if (gap >= 6) out.push({
      id: `phase-${worst}`, weight: 55 + gap, label: 'See those moves', action: { kind: 'mistakes', filter: { phase: worst } },
      title: `Your ${PHASE_NAME[worst]} cost you most`,
      detail: `${Math.round(r.phases[worst].accuracy!)}% accuracy in the ${worst} against ${Math.round(r.phases[best].accuracy!)}% in the ${best}, over your last ${plural(n, 'game')}.`,
    });
  }

  if (r.perGame.blunder >= 0.75) out.push({
    id: 'blunders', weight: 50 + r.perGame.blunder * 10, label: 'See the blunders', action: { kind: 'mistakes', filter: { cls: 'blunder' } },
    title: `About ${about(r.perGame.blunder, 'blunder')} a game`,
    detail: 'Before each move, check what your opponent’s checks, captures and threats would do. One saved blunder a game is worth more than any opening.',
  });

  if (r.perGame.missedAttacks >= 0.5) out.push({
    id: 'attacks', weight: 45 + r.perGame.missedAttacks * 15, label: 'See them', action: { kind: 'mistakes', filter: { attack: true } },
    title: `You miss about ${about(r.perGame.missedAttacks, 'attack')} a game`,
    detail: 'Checks, sacrifices and king attacks the engine wanted and you passed on. Turn them into drills in Attack drills.',
  });

  if (r.perGame.miss * n >= 2 && r.perGame.miss >= 0.3) out.push({
    id: 'misses', weight: 45 + r.perGame.miss * 20, label: 'See them', action: { kind: 'mistakes', filter: { cls: 'miss' } },
    title: `${plural(Math.round(r.perGame.miss * n), 'winning chance')} let go`,
    detail: 'When you are winning, look for the forcing move first: checks, captures, threats. Then play it safe only if none works.',
  });

  const h = r.habits;
  if (h.habit >= 3 && h.habit >= h.slip) out.push({
    id: 'habits', weight: 50 + h.habit, label: 'See your habits', action: { kind: 'mistakes', filter: { habit: true } },
    title: `${h.habit} of your ${h.habit + h.slip} mistakes are habits`,
    detail: `Your model would play them again (from ${plural(h.games, 'game')} it tagged). Habits don’t fix themselves: study these until the right move feels natural.`,
  });

  // An opening where you go wrong early or score badly.
  const trouble = r.openings
    .filter((o) => o.games >= 2 && ((o.firstBad != null && o.firstBad <= 12) || (o.score != null && o.score < 0.4)))
    .sort((a, b) => (a.firstBad ?? 99) - (b.firstBad ?? 99))[0];
  if (trouble) {
    const early = trouble.firstBad != null && trouble.firstBad <= 12;
    out.push({
      id: `opening-${trouble.name}`, weight: 48 + trouble.games * 2,
      label: trouble.line ? 'Study the line' : 'See the moves',
      action: trouble.line ? { kind: 'line', id: trouble.line } : { kind: 'mistakes', filter: { opening: trouble.name } },
      title: early ? `${trouble.name}: you go wrong around move ${Math.round(trouble.firstBad!)}` : `${trouble.name}: ${Math.round((trouble.score ?? 0) * 100)}% score`,
      detail: `${plural(trouble.games, 'game')}${trouble.accuracy != null ? `, ${trouble.accuracy}% accuracy` : ''}. ${trouble.line ? 'Go through the Train line and its plan, then spar from the end of it.' : 'Look at where it goes wrong and fix that move in your repertoire.'}`,
    });
  }

  // A phase can be weak through many small losses that never make the list (only inaccuracies and worse,
  // each game's costliest few): don't send you to an empty list.
  return out
    .filter((x) => x.action.kind !== 'mistakes' || r.mistakes.some((m) => matches(m, (x.action as { filter: MistakeFilter }).filter)))
    .sort((a, b) => b.weight - a.weight).slice(0, max);
}
