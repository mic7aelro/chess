/** External game sources fetched straight from the browser: Lichess broadcasts and the chess.com public API. */

export const WORLD_CHAMPIONSHIP = {
  tourId: 'qfkdt8mn',
  title: 'World Championship 2026',
} as const;

const RESULTS = new Set(['*', '1-0', '0-1', '1/2-1/2']);

export interface PgnGame {
  headers: Record<string, string>;
  pgn: string;
  plies: number;
}

/** Split a multi-game PGN into games with their headers and a rough ply count. */
export function splitPgn(text: string): PgnGame[] {
  return text
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n(?=\[Event )/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((pgn) => {
      const headers: Record<string, string> = {};
      for (const m of pgn.matchAll(/^\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]\s*$/gm)) headers[m[1]] = m[2];
      const movetext = pgn.replace(/^\[.*\]\s*$/gm, '').replace(/\{[^}]*\}/g, ' ').replace(/\([^)]*\)/g, ' ');
      const plies = movetext
        .split(/\s+/)
        .map((t) => t.replace(/^\d+\.+/, ''))
        .filter((t) => t && !RESULTS.has(t) && !t.startsWith('$')).length;
      return { headers, pgn, plies };
    });
}

/** "Sindarov, Javokhir" → "Sindarov", "Gukesh D" → "Gukesh". */
export function shortName(name: string | undefined) {
  if (!name) return '?';
  if (name.includes(',')) return name.split(',')[0].trim();
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 && parts[parts.length - 1].length <= 2 ? parts.slice(0, -1).join(' ') : name;
}

// ---------- Lichess broadcast ----------

export interface BroadcastGame {
  roundId: string;
  name: string;
  startsAt: number | null;
  finished: boolean;
  ongoing: boolean;
  white: string;
  black: string;
  whiteElo?: string;
  blackElo?: string;
  result: string;
  opening?: string;
  plies: number;
  pgn: string;
  url: string;
}

export interface Broadcast {
  name: string;
  location?: string;
  dates: number[];
  url: string;
  games: BroadcastGame[];
}

interface LichessRound {
  id: string; name: string; startsAt?: number; finished?: boolean; ongoing?: boolean; url: string;
}

export async function fetchBroadcast(tourId: string, signal?: AbortSignal): Promise<Broadcast> {
  const [meta, pgnText] = await Promise.all([
    fetch(`https://lichess.org/api/broadcast/${tourId}`, { signal }).then((r) => {
      if (!r.ok) throw new Error(`Lichess returned ${r.status}`);
      return r.json() as Promise<{ tour: { name: string; url: string; dates?: number[]; info?: { location?: string } }; rounds: LichessRound[] }>;
    }),
    fetch(`https://lichess.org/api/broadcast/${tourId}.pgn`, { signal }).then((r) => {
      if (!r.ok) throw new Error(`Lichess returned ${r.status}`);
      return r.text();
    }),
  ]);

  // Broadcast PGN dates are unreliable; the round metadata has the real schedule.
  const byRound = new Map<string, PgnGame>();
  for (const g of splitPgn(pgnText)) {
    const round = meta.rounds.find((r) => (g.headers.BroadcastURL ?? g.headers.GameURL ?? '').includes(`/${r.id}`));
    if (round && !byRound.has(round.id)) byRound.set(round.id, g);
  }

  const games = meta.rounds.map((r): BroadcastGame => {
    const g = byRound.get(r.id);
    const h = g?.headers ?? {};
    return {
      roundId: r.id,
      name: r.name,
      startsAt: r.startsAt ?? null,
      finished: !!r.finished,
      ongoing: !!r.ongoing,
      white: h.White ?? '?',
      black: h.Black ?? '?',
      whiteElo: h.WhiteElo,
      blackElo: h.BlackElo,
      result: h.Result ?? '*',
      opening: h.Opening && h.Opening !== '?' ? h.Opening : undefined,
      plies: g?.plies ?? 0,
      pgn: g?.pgn ?? '',
      url: h.GameURL ?? r.url,
    };
  });

  return { name: meta.tour.name, location: meta.tour.info?.location, dates: meta.tour.dates ?? [], url: meta.tour.url, games };
}

/** Points per player across decided games, keyed by full name. */
export function matchScore(games: BroadcastGame[]) {
  const score = new Map<string, number>();
  for (const g of games) {
    for (const p of [g.white, g.black]) if (p !== '?' && !score.has(p)) score.set(p, 0);
    const w = g.result === '1-0' ? 1 : g.result === '0-1' ? 0 : g.result === '1/2-1/2' ? 0.5 : null;
    if (w == null) continue;
    score.set(g.white, (score.get(g.white) ?? 0) + w);
    score.set(g.black, (score.get(g.black) ?? 0) + (1 - w));
  }
  return score;
}

// ---------- chess.com ----------

export interface ChessComPlayer { username: string; rating: number; result: string }

export interface ChessComGame {
  id: string;
  url: string;
  pgn: string;
  endTime: number;
  timeClass: string;
  timeControl: string;
  rated: boolean;
  white: ChessComPlayer;
  black: ChessComPlayer;
  opening?: string;
}

export interface ArchiveMonth { url: string; year: number; month: number }

const CHESSCOM = 'https://api.chess.com/pub/player';
const DRAWS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);
const monthCache = new Map<string, ChessComGame[]>();

export function validUsername(name: string) {
  return /^[A-Za-z0-9_-]{3,25}$/.test(name.trim());
}

/** Monthly archives for a player, newest first. */
export async function fetchArchives(username: string, signal?: AbortSignal): Promise<ArchiveMonth[]> {
  const res = await fetch(`${CHESSCOM}/${encodeURIComponent(username.trim().toLowerCase())}/games/archives`, { signal });
  if (res.status === 404) throw new Error(`No chess.com player called “${username.trim()}”.`);
  if (!res.ok) throw new Error(`chess.com returned ${res.status}`);
  const { archives } = (await res.json()) as { archives: string[] };
  return archives
    .map((url) => {
      const m = url.match(/\/(\d{4})\/(\d{2})$/);
      return m ? { url, year: Number(m[1]), month: Number(m[2]) } : null;
    })
    .filter((a): a is ArchiveMonth => !!a)
    .reverse();
}

/**
 * The archive's address, made unique every 15 s for a month that can still change.
 *
 * chess.com sends `max-age=5`, but its CDN (Cloudflare) keeps serving a copy for minutes (seen: 170–270 s
 * old), and a revalidating request (`cache: 'no-cache'`) gets a 304 against that stale copy. So a game
 * you just finished isn't there yet. The CDN keys its copies on the query string, so a new `t` reaches
 * chess.com itself; one per 15 s keeps polling (15 s / 60 s, lib/autoOpen.ts) from asking any more often.
 */
export function monthFetchUrl(month: ArchiveMonth, live: boolean, now = Date.now()) {
  return live ? `${month.url}?t=${Math.floor(now / 15_000)}` : month.url;
}

const isCurrentMonth = (month: ArchiveMonth, now = new Date()) =>
  month.year === now.getUTCFullYear() && month.month === now.getUTCMonth() + 1;

/**
 * Standard-chess games in one monthly archive, newest first. Past months are cached.
 * The current month, and any month when `fresh` (Refresh; the first of a month's last-month check),
 * is fetched past chess.com's CDN copy so the newest game is in it.
 */
export async function fetchMonth(month: ArchiveMonth, signal?: AbortSignal, { fresh = false } = {}): Promise<ChessComGame[]> {
  const cached = fresh ? undefined : monthCache.get(month.url);
  if (cached) return cached;
  const current = isCurrentMonth(month);
  const live = fresh || current;
  const res = await fetch(monthFetchUrl(month, live), { signal, cache: live ? 'no-cache' : 'default' });
  if (res.status === 404) return []; // no games that month
  if (!res.ok) throw new Error(`chess.com returned ${res.status}`);
  const { games } = (await res.json()) as {
    games: {
      uuid?: string; url: string; pgn?: string; end_time: number; time_class: string; time_control: string;
      rated: boolean; rules: string; eco?: string; white: ChessComPlayer; black: ChessComPlayer;
    }[];
  };
  const list = games
    .filter((g) => g.rules === 'chess' && g.pgn)
    .map((g): ChessComGame => ({
      id: g.uuid ?? g.url,
      url: g.url,
      pgn: g.pgn!,
      endTime: g.end_time,
      timeClass: g.time_class,
      timeControl: g.time_control,
      rated: g.rated,
      white: g.white,
      black: g.black,
      opening: g.eco ? openingFromUrl(g.eco) : undefined,
    }))
    .reverse();
  if (!current && !fresh) monthCache.set(month.url, list);
  return list;
}

/**
 * A player's most recent games, newest first: this month's archive, plus last month's on the first
 * day of a month (a game finished just before midnight UTC lands there).
 */
export async function fetchRecentGames(username: string, signal?: AbortSignal): Promise<ChessComGame[]> {
  const now = new Date();
  const month = (d: Date): ArchiveMonth => {
    const year = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
    return { url: `${CHESSCOM}/${encodeURIComponent(username.trim().toLowerCase())}/games/${year}/${String(m).padStart(2, '0')}`, year, month: m };
  };
  const months = [month(now)];
  if (now.getUTCDate() === 1) months.push(month(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))));
  const lists = await Promise.all(months.map((m) => fetchMonth(m, signal, { fresh: true })));
  return lists.flat().sort((a, b) => b.endTime - a.endTime);
}

/** "…/openings/Modern-Defense-3.Nc3-Bg7-4.Nf3-Nc6" → "Modern Defense". */
function openingFromUrl(url: string) {
  // Slugs append the moves after the name: "English-Opening-Agincourt-Defense...6.cxd5-exd5".
  const slug = decodeURIComponent(url.split('/openings/')[1] ?? '').split('...')[0];
  if (!slug) return undefined;
  const words: string[] = [];
  for (const w of slug.split('-')) {
    if (/^\d/.test(w)) break;
    words.push(w);
  }
  while (words.length && /^(with|and|of)$/i.test(words[words.length - 1])) words.pop();
  return words.join(' ') || undefined;
}

export function outcomeFor(player: ChessComPlayer): 'win' | 'draw' | 'loss' {
  if (player.result === 'win') return 'win';
  return DRAWS.has(player.result) ? 'draw' : 'loss';
}
