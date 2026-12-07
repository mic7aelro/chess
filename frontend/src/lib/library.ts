/**
 * Saved games, folders and the opening repertoire.
 *
 * Two stores sit behind one interface: the website keeps them on the server (libraryServer.ts),
 * the desktop app keeps them on this computer (libraryLocal.ts → SQLite on the Rust side). The
 * functions below pick the right one, so callers don't care which.
 */
import { Chess } from 'chess.js';
import type { AnalysisResult, RepertoireMove } from '@/types';
import { isDesktop } from './desktop';
import { serverStore } from './libraryServer';
import { localStore } from './libraryLocal';

export interface SavedFolder {
  id: string;
  name: string;
  createdAt: number;
}

export interface SavedReview {
  id: string;
  folderId: string | null;
  name: string;
  pgn: string;
  white?: string;
  black?: string;
  date?: string;
  /** Where the game was played (a chess.com game URL); one library entry per URL. */
  sourceUrl?: string | null;
  savedAt: number;
  /** Present on full fetches; omitted by the lite listing. */
  result?: AnalysisResult;
}

export type NewReview = Omit<SavedReview, 'id' | 'savedAt' | 'folderId' | 'result'> & {
  folderId?: string | null;
  result: AnalysisResult | null;
};

export type NewRepertoireMove = Omit<RepertoireMove, 'id' | 'addedAt'>;

export interface LibraryStore {
  /** server: the website's online library. local: the desktop app's library on this computer. */
  kind: 'server' | 'local';
  getFolders(): Promise<SavedFolder[]>;
  createFolder(name: string): Promise<SavedFolder>;
  renameFolder(id: string, name: string): Promise<void>;
  /** Deletes the folder and the games in it. */
  deleteFolder(id: string): Promise<void>;
  /** Saved games without their analyses (fast), newest first. */
  getReviews(): Promise<SavedReview[]>;
  /** Saved games with their analyses (export). */
  getAllReviews(): Promise<SavedReview[]>;
  getReview(id: string): Promise<SavedReview>;
  /** Saves a game. One with a `sourceUrl` already in the library updates that entry and returns it. */
  saveReview(data: NewReview): Promise<SavedReview>;
  renameReview(id: string, name: string): Promise<void>;
  deleteReview(id: string): Promise<void>;
  updateReviewAnalysis(id: string, result: AnalysisResult): Promise<void>;
  getRepertoire(color: 'white' | 'black'): Promise<RepertoireMove[]>;
  /** Adds a move, or replaces the one with the same position, move and colour. */
  addRepertoireMove(move: NewRepertoireMove): Promise<RepertoireMove>;
  deleteRepertoireMove(fen: string, move: string, color: 'white' | 'black'): Promise<void>;
}

/** The store this app uses: on this computer in the desktop app, else the server. */
export function libraryStore(): LibraryStore {
  return isDesktop() ? localStore : serverStore;
}

// Call sites import these; each goes to the current store.
export const getFolders = () => libraryStore().getFolders();
export const createFolder = (name: string) => libraryStore().createFolder(name);
export const renameFolder = (id: string, name: string) => libraryStore().renameFolder(id, name);
export const deleteFolder = (id: string) => libraryStore().deleteFolder(id);
export const getReviews = () => libraryStore().getReviews();
export const getReview = (id: string) => libraryStore().getReview(id);
export const saveReview = (data: NewReview) => libraryStore().saveReview(data);
export const renameReview = (id: string, name: string) => libraryStore().renameReview(id, name);
export const deleteReview = (id: string) => libraryStore().deleteReview(id);
export const updateReviewAnalysis = (id: string, result: AnalysisResult) => libraryStore().updateReviewAnalysis(id, result);
export const getRepertoire = (color: 'white' | 'black') => libraryStore().getRepertoire(color);
export const addRepertoireMove = (move: NewRepertoireMove) => libraryStore().addRepertoireMove(move);
export const deleteRepertoireMove = (fen: string, move: string, color: 'white' | 'black') =>
  libraryStore().deleteRepertoireMove(fen, move, color);

// ---------------------------------------------------------------------------
// Repertoire suggestions from saved games
// ---------------------------------------------------------------------------

export interface ImportCandidate {
  fen: string;
  move: string;
  san: string;
  color: 'white' | 'black';
  count: number;
}

const SCAN_PLIES = 30;
const fenKey = (fen: string) => fen.split(' ').slice(0, 4).join(' ');

/**
 * The moves played for `color` in the first 15 moves of every saved game, most frequent position
 * first (one suggestion per position: the first move seen there). Runs here, so it works the same
 * for both stores.
 */
export async function importFromGames(color: 'white' | 'black'): Promise<ImportCandidate[]> {
  return suggestFromGames((await getReviews()).map((g) => g.pgn), color);
}

export function suggestFromGames(pgns: string[], color: 'white' | 'black'): ImportCandidate[] {
  const side = color === 'white' ? 'w' : 'b';
  const found = new Map<string, ImportCandidate>();
  for (const pgn of pgns) {
    const chess = new Chess();
    try {
      chess.loadPgn(pgn.replace(/\{[^}]*\}/g, ' ').replace(/^;.*$/gm, ''));
    } catch { continue; }
    for (const m of chess.history({ verbose: true }).slice(0, SCAN_PLIES)) {
      if (m.color !== side) continue;
      const fen = fenKey(m.before);
      const c = found.get(fen) ?? { fen, move: m.lan, san: m.san, color, count: 0 };
      c.count++;
      found.set(fen, c);
    }
  }
  return [...found.values()].sort((a, b) => b.count - a.count);
}
