import type { AnalysisResult, RepertoireMove } from '@/types';
import { API } from './api';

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

const BASE = `${API}/library`;

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    throw new Error(`Library API error ${res.status}: ${text}`);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

// ---------------------------------------------------------------------------
// Folders
// ---------------------------------------------------------------------------

export async function getFolders(): Promise<SavedFolder[]> {
  return req<SavedFolder[]>('/folders');
}

export async function createFolder(name: string): Promise<SavedFolder> {
  return req<SavedFolder>('/folders', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
}

export async function renameFolder(id: string, name: string): Promise<void> {
  await req(`/folders/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ name }),
  });
}

export async function deleteFolder(id: string): Promise<void> {
  await req(`/folders/${id}`, { method: 'DELETE' });
}

// ---------------------------------------------------------------------------
// Games / Reviews
// ---------------------------------------------------------------------------

/** Saved games without their analyses (fast). */
export async function getReviews(): Promise<SavedReview[]> {
  return req<SavedReview[]>('/games?lite=1');
}

/** One saved game including its analysis. */
export async function getReview(id: string): Promise<SavedReview> {
  return req<SavedReview>(`/games/${id}`);
}

/** Saves a game. One with a `sourceUrl` already in the library updates that entry and returns it. */
export async function saveReview(
  data: Omit<SavedReview, 'id' | 'savedAt' | 'folderId'> & { folderId?: string | null; result: AnalysisResult },
): Promise<SavedReview> {
  return req<SavedReview>('/games', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function renameReview(id: string, name: string): Promise<void> {
  await req(`/games/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ name }),
  });
}

export async function deleteReview(id: string): Promise<void> {
  await req(`/games/${id}`, { method: 'DELETE' });
}

export async function updateReviewAnalysis(
  id: string,
  result: AnalysisResult,
): Promise<void> {
  await req(`/games/${id}/analysis`, {
    method: 'PUT',
    body: JSON.stringify({ result }),
  });
}

// ---------------------------------------------------------------------------
// Repertoire
// ---------------------------------------------------------------------------

const REP_BASE = `${API}/repertoire`;

async function repReq<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${REP_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    throw new Error(`Repertoire API error ${res.status}: ${text}`);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export async function getRepertoire(color: 'white' | 'black'): Promise<RepertoireMove[]> {
  return repReq<RepertoireMove[]>(`?color=${color}`);
}

export async function getRepertoirePosition(
  fen: string,
  color: 'white' | 'black',
): Promise<RepertoireMove | null> {
  return repReq<RepertoireMove | null>(
    `/position?fen=${encodeURIComponent(fen)}&color=${color}`,
  );
}

export async function addRepertoireMove(
  move: Omit<RepertoireMove, 'id' | 'addedAt'>,
): Promise<RepertoireMove> {
  return repReq<RepertoireMove>('', {
    method: 'POST',
    body: JSON.stringify(move),
  });
}

export async function deleteRepertoireMove(
  fen: string,
  move: string,
  color: 'white' | 'black',
): Promise<void> {
  await repReq('', {
    method: 'DELETE',
    body: JSON.stringify({ fen, move, color }),
  });
}

export interface ImportCandidate {
  fen: string;
  move: string;
  san: string;
  color: 'white' | 'black';
  count: number;
}

export async function importFromGames(color: 'white' | 'black'): Promise<ImportCandidate[]> {
  return repReq<ImportCandidate[]>(`/import?color=${color}`);
}
