'use client';

/**
 * Keeping chess.com games in the library.
 *
 * A reviewed chess.com game can be added in one click ("Add to library" in the review header), and
 * your own games (the remembered chess.com player's) are added by themselves once their review
 * finishes. They go in a "Chess.com" folder. The library keeps one entry per chess.com game URL, so
 * reviewing a game again updates its entry rather than adding a second.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { useReview } from '@/store/review';
import { createFolder, getFolders, saveReview } from '@/lib/library';
import type { ToastType } from '@/components/Toast';
import type { AnalysisResult, GameSource } from '@/types';

const AUTO_SAVE_KEY = 'chesscom-auto-save';
export const CHESSCOM_FOLDER = 'Chess.com';

// ---------- the on/off setting (on by default) ----------

const listeners = new Set<() => void>();

export function autoSaveEnabled() {
  return typeof localStorage === 'undefined' || localStorage.getItem(AUTO_SAVE_KEY) !== '0';
}

export function setAutoSave(on: boolean) {
  localStorage.setItem(AUTO_SAVE_KEY, on ? '1' : '0');
  listeners.forEach((l) => l());
}

export function useAutoSaveEnabled() {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    autoSaveEnabled,
    () => true,
  );
}

// ---------- saving ----------

let folderPromise: Promise<string> | null = null;

/** The "Chess.com" folder's id, made if missing. Looked up per save (it may have been deleted); concurrent saves share one lookup. */
function chessComFolder(): Promise<string> {
  folderPromise ??= (async () => {
    const folders = await getFolders();
    const found = folders.find((f) => f.name.trim().toLowerCase() === CHESSCOM_FOLDER.toLowerCase());
    return found ? found.id : (await createFolder(CHESSCOM_FOLDER)).id;
  })().finally(() => { folderPromise = null; });
  return folderPromise;
}

const header = (h: Record<string, string>, k: string, unknown: string) => (h[k] && h[k] !== unknown ? h[k] : undefined);

/** Saves in flight, by game URL: a click during an automatic save joins it instead of saving twice. */
const inFlight = new Map<string, Promise<string>>();

/** Adds an analysed chess.com game to the library (or updates its entry). Resolves to the library id. */
export function saveChessComGame(result: AnalysisResult, pgn: string, source: GameSource): Promise<string> {
  const running = inFlight.get(source.url);
  if (running) return running;
  const h = result.headers;
  const white = header(h, 'White', '?') ?? 'White';
  const black = header(h, 'Black', '?') ?? 'Black';
  const p = chessComFolder()
    .then((folderId) => saveReview({
      folderId, name: `${white} vs ${black}`, pgn, white, black,
      date: header(h, 'Date', '????.??.??'), sourceUrl: source.url, result,
    }))
    .then((saved) => {
      // Later re-reviews of this game update its entry (store.review → updateReviewAnalysis).
      const st = useReview.getState();
      if (st.source?.url === source.url && !st.reviewId) st.setReviewId(saved.id);
      return saved.id;
    })
    .finally(() => inFlight.delete(source.url));
  inFlight.set(source.url, p);
  return p;
}

/** Adds the game on screen, if it is an analysed chess.com game not yet in the library. */
export function addCurrentToLibrary(): Promise<string> {
  const { result, pgn, source, quickLoaded } = useReview.getState();
  if (!result || !source || quickLoaded) return Promise.reject(new Error('Review the game first'));
  return saveChessComGame(result, pgn, source);
}

/** Your own chess.com games go to the library as soon as their review finishes. */
export function useAutoSaveOwnGames(toast: (message: string, type?: ToastType) => void) {
  useEffect(() => useReview.subscribe((s, prev) => {
    // A review just finished with a result for a game of yours that isn't saved yet.
    if (!prev.running || s.running || s.error || s.quickLoaded || !s.result?.moves.length) return;
    if (!s.source?.own || s.reviewId || !autoSaveEnabled()) return;
    saveChessComGame(s.result, s.pgn, s.source)
      .then(() => toast('Saved to your library', 'success'))
      .catch(() => toast('Couldn’t save this game to your library — use Add to library to try again', 'error'));
  }), [toast]);
}
