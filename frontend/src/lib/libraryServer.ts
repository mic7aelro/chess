/** The library kept on the server (MongoDB through backend/routers/library.py and repertoire.py): the website's store. */
import { API } from './api';
import { invoke, isDesktop } from './desktop';
import type { LibraryStore } from './library';
import type { RepertoireMove } from '@/types';

async function call<T>(base: string, label: string, path: string, init?: RequestInit): Promise<T> {
  // The desktop app reads the website's library through its Rust side ("Copy games from the
  // website"): the page's own fetch would be blocked by CORS there.
  if (isDesktop() && (!init?.method || init.method === 'GET')) {
    return JSON.parse(await invoke<string>('server_get', { url: `${base}${path}` })) as T;
  }
  const res = await fetch(`${base}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    throw new Error(`${label} API error ${res.status}: ${text}`);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

const lib = <T>(path: string, init?: RequestInit) => call<T>(`${API}/library`, 'Library', path, init);
const rep = <T>(path: string, init?: RequestInit) => call<T>(`${API}/repertoire`, 'Repertoire', path, init);
const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export const serverStore: LibraryStore = {
  kind: 'server',

  getFolders: () => lib('/folders'),
  createFolder: (name) => lib('/folders', json('POST', { name })),
  renameFolder: async (id, name) => { await lib(`/folders/${id}`, json('PATCH', { name })); },
  deleteFolder: async (id) => { await lib(`/folders/${id}`, { method: 'DELETE' }); },

  getReviews: () => lib('/games?lite=1'),
  getAllReviews: () => lib('/games'),
  getReview: (id) => lib(`/games/${id}`),
  saveReview: (data) => lib('/games', json('POST', data)),
  renameReview: async (id, name) => { await lib(`/games/${id}`, json('PATCH', { name })); },
  deleteReview: async (id) => { await lib(`/games/${id}`, { method: 'DELETE' }); },
  updateReviewAnalysis: async (id, result) => { await lib(`/games/${id}/analysis`, json('PUT', { result })); },

  getRepertoire: (color) => rep<RepertoireMove[]>(`?color=${color}`),
  // The server reads the snake_case name; without it every move was stored as the player's own.
  addRepertoireMove: (m) => rep('', json('POST', { ...m, is_player_move: m.isPlayerMove })),
  deleteRepertoireMove: async (fen, move, color) => { await rep('', json('DELETE', { fen, move, color })); },
};
