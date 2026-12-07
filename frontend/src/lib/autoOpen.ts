'use client';

/**
 * Open your chess.com games as soon as they finish.
 *
 * chess.com has no webhooks, so while the site is on screen it checks the remembered player's
 * current monthly archive: right away whenever the page comes back into view (you finished a game in
 * the chess.com app and switched over), every 15 s for the next few minutes (the archive lags a
 * game's end by a little), then every minute. A game newer than the last one seen opens and starts
 * its review. Each check gets past chess.com's CDN copy, which can be minutes old (see monthFetchUrl).
 */
import { useEffect, useSyncExternalStore } from 'react';
import { useReview } from '@/store/review';
import { fetchRecentGames, validUsername, type ChessComGame } from '@/lib/sources';
import type { ToastAction, ToastType } from '@/components/Toast';
import type { GameSource } from '@/types';

export const CHESSCOM_USER_KEY = 'chesscom-username';
const ENABLED_KEY = 'chesscom-auto-open';
const seenKey = (user: string) => `chesscom-last-seen:${user.toLowerCase()}`;

const FAST_MS = 15_000;
const SLOW_MS = 60_000;
/** How long after coming into view to check at the fast rate. */
const FAST_WINDOW_MS = 3 * 60_000;
/** Older games are only marked as seen, never opened (e.g. the first visit in days). */
const MAX_AGE_MS = 2 * 60 * 60_000;

// ---------- the on/off setting (on by default) ----------

const listeners = new Set<() => void>();

export function autoOpenEnabled() {
  return typeof localStorage === 'undefined' || localStorage.getItem(ENABLED_KEY) !== '0';
}

export function setAutoOpen(on: boolean) {
  localStorage.setItem(ENABLED_KEY, on ? '1' : '0');
  listeners.forEach((l) => l());
}

export function useAutoOpenEnabled() {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    autoOpenEnabled,
    () => true,
  );
}

/** Where a chess.com game came from; `own` when the remembered player played it. */
export function chessComSource(game: ChessComGame): GameSource {
  const me = (typeof localStorage === 'undefined' ? '' : localStorage.getItem(CHESSCOM_USER_KEY) ?? '').trim().toLowerCase();
  const own = !!me && [game.white.username, game.black.username].some((u) => u.toLowerCase() === me);
  return { kind: 'chesscom', url: game.url, own };
}

// ---------- the watcher ----------

type Toast = (message: string, type?: ToastType, action?: ToastAction) => void;

function open(game: ChessComGame, user: string) {
  const asWhite = game.white.username.toLowerCase() === user.toLowerCase();
  return useReview.getState().openPgn(game.pgn, { review: true, flipped: !asWhite, source: chessComSource(game) });
}

/** The newest game not seen before, if it is recent; marks it seen. On the very first check, just remembers where we are. */
function takeNew(games: ChessComGame[], user: string): ChessComGame | null {
  const newest = games[0];
  if (!newest) return null;
  const key = seenKey(user);
  const seen = localStorage.getItem(key);
  if (seen != null && newest.endTime <= Number(seen)) return null;
  localStorage.setItem(key, String(newest.endTime));
  if (seen == null) return null;
  return Date.now() - newest.endTime * 1000 <= MAX_AGE_MS ? newest : null;
}

export function useChessComAutoOpen(toast: Toast) {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let fastUntil = Date.now() + FAST_WINDOW_MS;
    let checking = false;
    let stopped = false;
    const controller = new AbortController();

    function schedule() {
      if (timer) clearTimeout(timer);
      timer = stopped || document.visibilityState !== 'visible'
        ? null
        : setTimeout(check, Date.now() < fastUntil ? FAST_MS : SLOW_MS);
    }

    async function check() {
      timer = null;
      const user = localStorage.getItem(CHESSCOM_USER_KEY)?.trim();
      if (checking || stopped || document.visibilityState !== 'visible') return;
      if (!user || !validUsername(user) || !autoOpenEnabled() || !navigator.onLine) { schedule(); return; }
      checking = true;
      try {
        const game = takeNew(await fetchRecentGames(user, controller.signal), user);
        if (game && !stopped) arrived(game, user);
      } catch { /* chess.com unreachable: try again next time */ }
      checking = false;
      schedule();
    }

    function arrived(game: ChessComGame, user: string) {
      const asWhite = game.white.username.toLowerCase() === user.toLowerCase();
      const opponent = asWhite ? game.black.username : game.white.username;
      const st = useReview.getState();
      // Already on screen (you pasted its PGN, whose [Link] names the game): leave it be.
      if (st.pgn.includes(`"${game.url}"`)) return;
      // Don't take over a game being played here, a repertoire drill, or another review in progress.
      if (st.running || st.view === 'play' || st.view === 'repertoire') {
        toast(`New game vs ${opponent}`, 'info', { label: 'Review', onClick: () => open(game, user) });
        return;
      }
      const err = open(game, user);
      if (err) toast(err, 'error');
      else toast(`Your game vs ${opponent} — reviewing`, 'success');
    }

    function onVisible() {
      if (document.visibilityState !== 'visible') { if (timer) clearTimeout(timer); timer = null; return; }
      fastUntil = Date.now() + FAST_WINDOW_MS;
      check();
    }

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    window.addEventListener('online', onVisible);
    const off = (() => { const l = () => onVisible(); listeners.add(l); return () => listeners.delete(l); })();
    check();
    return () => {
      stopped = true;
      controller.abort();
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('online', onVisible);
      off();
    };
  }, [toast]);
}
