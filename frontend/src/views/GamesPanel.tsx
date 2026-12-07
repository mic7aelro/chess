'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Loader2, RefreshCw, Sparkles } from 'lucide-react';
import { PanelHeader } from '@/components/PanelHeader';
import { CHESSCOM_USER_KEY, chessComSource, setAutoOpen, useAutoOpenEnabled } from '@/lib/autoOpen';
import { setAutoSave, useAutoSaveEnabled } from '@/lib/saveGames';
import type { GameSource } from '@/types';
import { useToast } from '@/components/Toast';
import { useReview } from '@/store/review';
import {
  WORLD_CHAMPIONSHIP,
  fetchArchives,
  fetchBroadcast,
  fetchMonth,
  matchScore,
  outcomeFor,
  shortName,
  validUsername,
  type ArchiveMonth,
  type Broadcast,
  type BroadcastGame,
  type ChessComGame,
} from '@/lib/sources';
import { networkError, useOnline } from '@/lib/online';

type Tab = 'wc' | 'chesscom';
const TAB_KEY = 'games-tab';
const USER_KEY = CHESSCOM_USER_KEY;

export function GamesPanel() {
  const [tab, setTab] = useState<Tab>(() =>
    typeof window !== 'undefined' && localStorage.getItem(TAB_KEY) === 'chesscom' ? 'chesscom' : 'wc');

  function choose(t: Tab) {
    setTab(t);
    localStorage.setItem(TAB_KEY, t);
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title="Games" />
      <div className="shrink-0 border-b border-line px-3 py-2.5">
        <div className="segmented" role="group" aria-label="Game source">
          <button type="button" aria-pressed={tab === 'wc'} onClick={() => choose('wc')}>World Championship</button>
          <button type="button" aria-pressed={tab === 'chesscom'} onClick={() => choose('chesscom')}>Chess.com</button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === 'wc' ? <WorldChampionship /> : <ChessCom />}
      </div>
    </div>
  );
}

/** Review with Stockfish, or open for stepping through. Reports PGN problems as a toast. */
function useOpenGame() {
  const { toast } = useToast();
  return useCallback((pgn: string, opts: { review: boolean; flipped?: boolean; source?: GameSource }) => {
    const err = useReview.getState().openPgn(pgn, opts);
    if (err) toast(err, 'error');
  }, [toast]);
}

// ---------- World Championship ----------

const POLL_MS = 60_000;

function WorldChampionship() {
  const [data, setData] = useState<Broadcast | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const openGame = useOpenGame();

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const b = await fetchBroadcast(WORLD_CHAMPIONSHIP.tourId, signal);
      setData(b);
      setError(null);
    } catch (e) {
      if (signal?.aborted) return;
      setError(networkError(e, 'The World Championship games come from Lichess, so this', 'Could not reach Lichess'));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  // Load on open, and again when the connection comes back.
  const online = useOnline();
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load, online]);

  // Keep a live game's moves fresh while it is being played.
  const live = data?.games.some((g) => g.ongoing) ?? false;
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => load(), POLL_MS);
    return () => clearInterval(id);
  }, [live, load]);

  // Refetch when the next game is due to start, so an open tab picks it up and starts polling.
  const nextStart = data?.games.find((g) => !g.finished && !g.ongoing && g.startsAt)?.startsAt ?? null;
  useEffect(() => {
    if (live || nextStart == null) return;
    const wait = nextStart - Date.now() + 60_000;
    if (wait > 2 ** 31 - 1) return; // setTimeout overflows beyond ~24.8 days
    const id = setTimeout(() => load(), Math.max(wait, POLL_MS));
    return () => clearTimeout(id);
  }, [live, nextStart, data, load]); // data: re-arm after each fetch while the game is overdue

  // Most recent (or live) game first; games not yet started follow in schedule order.
  const started = (g: BroadcastGame) => g.ongoing || (g.plies > 0 && !!g.pgn);
  const played = data ? data.games.filter(started).reverse() : [];
  const upcoming = data ? data.games.filter((g) => !started(g)) : [];

  if (!data) {
    return (
      <div className="p-3">
        {!online
          ? <ErrorNote message="You’re offline. The World Championship games come from Lichess, so this needs a connection." />
          : error
          ? <ErrorNote message={error} onRetry={() => load()} />
          : <p className="px-3 py-8 text-center text-[13px] text-fg-3">Loading the match from Lichess…</p>}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 p-3">
      <MatchCard data={data} loading={loading} onRefresh={() => load()} />
      {error && <ErrorNote message={error} onRetry={() => load()} />}
      {played.length > 0 && (
        <section>
          <h3 className="label px-2 pb-1">Played</h3>
          <ul className="flex flex-col">
            {played.map((g) => <BroadcastRow key={g.roundId} game={g} onOpen={openGame} />)}
          </ul>
        </section>
      )}
      {upcoming.length > 0 && (
        <section>
          <h3 className="label px-2 pb-1">Upcoming</h3>
          <ul className="flex flex-col">
            {upcoming.map((g) => <BroadcastRow key={g.roundId} game={g} onOpen={openGame} />)}
          </ul>
        </section>
      )}
      <a href={data.url} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-1.5 py-1 text-[12px] text-fg-3 hover:text-fg-1">
        Games via the Lichess broadcast <ExternalLink size={12} />
      </a>
    </div>
  );
}

function MatchCard({ data, loading, onRefresh }: { data: Broadcast; loading: boolean; onRefresh: () => void }) {
  const score = matchScore(data.games);
  const players = [...score.entries()].sort((a, b) => b[1] - a[1]);
  const played = data.games.filter((g) => g.finished || ['1-0', '0-1', '1/2-1/2'].includes(g.result)).length;
  const toWin = data.games.length / 2 + 0.5;
  const leader = players[0] && players[1] && players[0][1] > players[1][1] ? players[0][0] : null;
  const clinched = leader && score.get(leader)! >= toWin;

  return (
    <div className="card flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="label">{data.location ?? 'World Championship'}{data.dates.length ? ` · ${dateRange(data.dates)}` : ''}</p>
          <h2 className="mt-1 truncate text-[15px] font-semibold text-fg-0">{WORLD_CHAMPIONSHIP.title}</h2>
        </div>
        <button type="button" className="icon-btn !h-8 !w-8 shrink-0" onClick={onRefresh} disabled={loading} aria-label="Refresh" title="Refresh">
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>
      {players.length === 2 && (
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
          <PlayerScore name={players[0][0]} points={players[0][1]} leading={leader === players[0][0]} />
          <span className="text-fg-3">–</span>
          <PlayerScore name={players[1][0]} points={players[1][1]} leading={leader === players[1][0]} align="right" />
        </div>
      )}
      <p className="text-[12px] text-fg-2">
        {clinched
          ? <>{shortName(leader!)} wins the match.</>
          : <>{played} of {data.games.length} games played · {fmtPoints(toWin)} points wins the match</>}
      </p>
    </div>
  );
}

function PlayerScore({ name, points, leading, align }: { name: string; points: number; leading: boolean; align?: 'right' }) {
  return (
    <div className={`min-w-0 ${align === 'right' ? 'text-right' : ''}`}>
      <p className={`truncate text-[13px] ${leading ? 'font-semibold text-fg-0' : 'text-fg-1'}`}>{shortName(name)}</p>
      <p className={`tnum font-mono text-[28px] font-semibold leading-tight ${leading ? 'text-fg-0' : 'text-fg-2'}`}>{fmtPoints(points)}</p>
    </div>
  );
}

function BroadcastRow({ game: g, onOpen }: { game: BroadcastGame; onOpen: (pgn: string, o: { review: boolean }) => void }) {
  const hasMoves = g.plies > 0 && !!g.pgn;
  const upcoming = !hasMoves && !g.ongoing;
  return (
    <li className={`group/row flex items-center gap-2 rounded-[var(--r-sm)] px-2 py-2 transition-colors ${hasMoves ? 'hover:bg-bg-3' : ''}`}>
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:cursor-default"
        disabled={!hasMoves}
        onClick={() => onOpen(g.pgn, { review: true })}
        title={hasMoves ? 'Review with Stockfish' : undefined}
      >
        <span className="w-14 shrink-0 text-[12px] font-medium text-fg-2">{g.name}</span>
        <span className="min-w-0 flex-1">
          <span className={`flex items-center gap-1.5 truncate text-[13px] ${upcoming ? 'text-fg-2' : 'text-fg-0'}`}>
            <span className="h-2 w-2 shrink-0 rounded-full border border-line-strong bg-[#f2f2f2]" aria-label="White" />
            {shortName(g.white)}
            <span className="text-fg-3">–</span>
            <span className="h-2 w-2 shrink-0 rounded-full border border-line-strong bg-[#1b1b1b]" aria-label="Black" />
            {shortName(g.black)}
          </span>
          <span className="block truncate text-[12px] text-fg-3">
            {upcoming
              ? g.startsAt ? fmtDate(g.startsAt, true) : 'Not started'
              : [`${Math.ceil(g.plies / 2)} moves`, g.opening].filter(Boolean).join(' · ')}
          </span>
        </span>
        <ResultBadge result={g.result} live={g.ongoing} />
      </button>
      {hasMoves && (
        <button
          type="button"
          className="btn btn-ghost btn-sm shrink-0 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 max-md:opacity-100"
          onClick={() => onOpen(g.pgn, { review: false })}
          title="Step through the moves without a review"
        >
          Open
        </button>
      )}
    </li>
  );
}

function ResultBadge({ result, live }: { result: string; live: boolean }) {
  if (live) {
    return (
      <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-[rgb(226_109_90/0.12)] px-2 py-0.5 text-[11px] font-semibold text-neg">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-neg" /> Live
      </span>
    );
  }
  if (result === '*') return null;
  const text = result === '1/2-1/2' ? '½–½' : result.replace('-', '–');
  return <span className="tnum shrink-0 font-mono text-[12.5px] font-semibold text-fg-1">{text}</span>;
}

// ---------- chess.com ----------

const TIME_CLASSES = ['bullet', 'blitz', 'rapid', 'daily'] as const;

function ChessCom() {
  const [username, setUsername] = useState(() => (typeof window !== 'undefined' ? localStorage.getItem(USER_KEY) ?? '' : ''));
  const [player, setPlayer] = useState<string | null>(null);
  const [months, setMonths] = useState<ArchiveMonth[]>([]);
  const [month, setMonth] = useState<ArchiveMonth | null>(null);
  const [games, setGames] = useState<ChessComGame[] | null>(null);
  const [filter, setFilter] = useState<string>('all');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const openGame = useOpenGame();

  const loadMonth = useCallback(async (m: ArchiveMonth, fresh = false) => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setMonth(m);
    setLoading(true);
    setError(null);
    try {
      setGames(await fetchMonth(m, controller.signal, { fresh }));
    } catch (e) {
      if (!controller.signal.aborted) setError(networkError(e, 'Loading chess.com games', 'Could not reach chess.com'));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  const loadPlayer = useCallback(async (name: string) => {
    const trimmed = name.trim();
    if (!validUsername(trimmed)) { setError('Enter a chess.com username.'); return; }
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setLoading(true);
    setError(null);
    try {
      const list = await fetchArchives(trimmed, controller.signal);
      localStorage.setItem(USER_KEY, trimmed);
      setPlayer(trimmed.toLowerCase());
      setMonths(list);
      setGames(null);
      setFilter('all');
      if (list.length) await loadMonth(list[0]);
      else setLoading(false);
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(networkError(e, 'Loading chess.com games', 'Could not reach chess.com'));
      setLoading(false);
    }
  }, [loadMonth]);

  // Remembered username: load it straight away.
  useEffect(() => {
    const saved = localStorage.getItem(USER_KEY);
    if (saved) loadPlayer(saved);
    return () => abort.current?.abort();
  }, [loadPlayer]);

  const classes = useMemo(() => TIME_CLASSES.filter((c) => games?.some((g) => g.timeClass === c)), [games]);
  const shown = useMemo(() => (games ?? []).filter((g) => filter === 'all' || g.timeClass === filter), [games, filter]);

  return (
    <div className="flex flex-col gap-3 p-3">
      <form
        className="flex gap-2"
        onSubmit={(e) => { e.preventDefault(); loadPlayer(username); }}
      >
        <input
          className="field flex-1"
          placeholder="chess.com username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          aria-label="chess.com username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
        />
        <button type="submit" className="btn btn-primary" disabled={loading || !username.trim()}>
          {loading && !games ? <Loader2 size={15} className="animate-spin" /> : 'Load'}
        </button>
      </form>

      {error && <ErrorNote message={error} />}

      {player && <AutoOpenSwitch />}
      {player && <AutoSaveSwitch />}

      {player && months.length === 0 && !loading && (
        <p className="px-3 py-6 text-center text-[13px] text-fg-3">No games on chess.com yet.</p>
      )}

      {months.length > 0 && (
        <div className="flex gap-2">
          <select
            className="field flex-1"
            value={month?.url ?? ''}
            onChange={(e) => { const m = months.find((x) => x.url === e.target.value); if (m) loadMonth(m); }}
            aria-label="Month"
          >
            {months.map((m) => <option key={m.url} value={m.url}>{monthLabel(m)}</option>)}
          </select>
          {month && (
            <button type="button" className="icon-btn !h-9 !w-9 shrink-0" onClick={() => loadMonth(month, true)} disabled={loading} aria-label="Refresh month" title="Refresh">
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            </button>
          )}
        </div>
      )}

      {classes.length > 1 && (
        <div className="segmented" role="group" aria-label="Time control">
          <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All</button>
          {classes.map((c) => (
            <button key={c} type="button" aria-pressed={filter === c} onClick={() => setFilter(c)} className="capitalize">{c}</button>
          ))}
        </div>
      )}

      {games && player && (
        shown.length === 0
          ? <p className="px-3 py-6 text-center text-[13px] text-fg-3">No standard chess games this month.</p>
          : (
            <ul className={`flex flex-col transition-opacity ${loading ? 'opacity-50' : ''}`}>
              {shown.map((g) => <ChessComRow key={g.id} game={g} player={player} onOpen={openGame} />)}
            </ul>
          )
      )}

      {!player && !error && (
        <p className="px-3 py-6 text-center text-[13px] leading-relaxed text-fg-3">
          Load your games straight from chess.com, then review any of them with Stockfish.
        </p>
      )}
    </div>
  );
}

/** On by default: a game you finish on chess.com opens here and starts its review (see lib/autoOpen). */
function AutoOpenSwitch() {
  const on = useAutoOpenEnabled();
  return (
    <label className="flex cursor-pointer items-start gap-2.5 rounded-[var(--r-sm)] px-1 py-0.5 text-[12.5px] text-fg-1">
      <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--fg-0)]" checked={on} onChange={(e) => setAutoOpen(e.target.checked)} />
      <span>
        Open my new games automatically
        <span className="block text-[11.5px] text-fg-3">When you finish a game on chess.com, it opens here and the review starts — just switch back to this tab or app.</span>
      </span>
    </label>
  );
}

/** On by default: your games go to the library (Chess.com folder) once reviewed (see lib/saveGames). */
function AutoSaveSwitch() {
  const on = useAutoSaveEnabled();
  return (
    <label className="flex cursor-pointer items-start gap-2.5 rounded-[var(--r-sm)] px-1 py-0.5 text-[12.5px] text-fg-1">
      <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--fg-0)]" checked={on} onChange={(e) => setAutoSave(e.target.checked)} />
      <span>
        Save my reviewed games to the library
        <span className="block text-[11.5px] text-fg-3">Each of your games is kept once, in the Chess.com folder. Other players’ games have an Add to library button.</span>
      </span>
    </label>
  );
}

const OUTCOME_STYLE = {
  win: { text: 'W', cls: 'bg-[rgb(127_194_94/0.16)] text-pos' },
  draw: { text: 'D', cls: 'bg-bg-4 text-fg-1' },
  loss: { text: 'L', cls: 'bg-[rgb(226_109_90/0.14)] text-neg' },
} as const;

function ChessComRow({ game: g, player, onOpen }: {
  game: ChessComGame; player: string; onOpen: (pgn: string, o: { review: boolean; flipped?: boolean; source?: GameSource }) => void;
}) {
  const asWhite = g.white.username.toLowerCase() === player;
  const me = asWhite ? g.white : g.black;
  const opp = asWhite ? g.black : g.white;
  const outcome = OUTCOME_STYLE[outcomeFor(me)];
  const flipped = !asWhite;
  return (
    <li className="group/row flex items-center gap-2 rounded-[var(--r-sm)] px-2 py-2 transition-colors hover:bg-bg-3">
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-3 text-left"
        onClick={() => onOpen(g.pgn, { review: true, flipped, source: chessComSource(g) })}
        title="Review with Stockfish"
      >
        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--r-xs)] text-[12px] font-bold ${outcome.cls}`}>
          {outcome.text}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 truncate text-[13px] text-fg-0">
            <span
              className={`h-2 w-2 shrink-0 rounded-full border border-line-strong ${asWhite ? 'bg-[#1b1b1b]' : 'bg-[#f2f2f2]'}`}
              aria-label={asWhite ? 'Opponent had black' : 'Opponent had white'}
            />
            <span className="truncate">{opp.username}</span>
            <span className="tnum shrink-0 text-fg-3">{opp.rating}</span>
          </span>
          <span className="block truncate text-[12px] text-fg-3">
            {[fmtDate(g.endTime * 1000), fmtTimeControl(g), g.opening].filter(Boolean).join(' · ')}
          </span>
        </span>
        <Sparkles size={14} className="shrink-0 text-fg-3 opacity-0 group-hover/row:opacity-100" aria-hidden />
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm shrink-0 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 max-md:opacity-100"
        onClick={() => onOpen(g.pgn, { review: false, flipped, source: chessComSource(g) })}
        title="Step through the moves without a review"
      >
        Open
      </button>
    </li>
  );
}

// ---------- shared ----------

function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-[var(--r-sm)] bg-[rgb(226_109_90/0.08)] px-3 py-2 text-[12px] text-neg">
      <span>{message}</span>
      {onRetry && <button type="button" className="btn btn-ghost btn-sm shrink-0" onClick={onRetry}>Retry</button>}
    </div>
  );
}

function fmtPoints(n: number) {
  const whole = Math.floor(n);
  return n - whole === 0.5 ? `${whole || ''}½` : String(whole);
}

function fmtDate(ms: number, withTime = false) {
  const d = new Date(ms);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleString(undefined, {
    day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }),
    ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {}),
  });
}

function dateRange(dates: number[]) {
  const fmt = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  return dates.length > 1 ? `${fmt(dates[0])} – ${fmt(dates[dates.length - 1])}` : fmt(dates[0]);
}

function monthLabel(m: ArchiveMonth) {
  return new Date(Date.UTC(m.year, m.month - 1, 15)).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function fmtTimeControl(g: ChessComGame) {
  if (g.timeClass === 'daily') return 'Daily';
  const [base, inc] = g.timeControl.split('+').map(Number);
  if (!Number.isFinite(base)) return g.timeClass;
  const mins = base >= 60 ? `${base / 60}` : `${base}s`;
  return inc ? `${mins}+${inc}` : `${mins} min`;
}
