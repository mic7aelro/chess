/**
 * Getting games out of and into a library: Export as PGN (every game, for any chess program) or
 * as a JSON backup (folders, games with their analyses, repertoire), Import of that backup, and the
 * desktop app's "Copy from the website" (the server's library into the local one).
 */
import { isDesktop, invoke } from './desktop';
import { libraryStore, type LibraryStore, type SavedFolder, type SavedReview } from './library';
import { serverStore } from './libraryServer';
import type { RepertoireMove } from '@/types';

export const BACKUP_FORMAT = 'mic7aelr-chess-library';

export interface LibraryBackup {
  format: typeof BACKUP_FORMAT;
  version: 1;
  exportedAt: string;
  folders: SavedFolder[];
  games: SavedReview[];
  repertoire: RepertoireMove[];
}

/** Everything in a store, analyses included. */
export async function dumpLibrary(store: LibraryStore = libraryStore()): Promise<LibraryBackup> {
  const [folders, games, white, black] = await Promise.all([
    store.getFolders(), store.getAllReviews(), store.getRepertoire('white'), store.getRepertoire('black'),
  ]);
  return { format: BACKUP_FORMAT, version: 1, exportedAt: new Date().toISOString(), folders, games, repertoire: [...white, ...black] };
}

const pgnValue = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

/** One game's PGN for a collection: headers added when the stored PGN has none. */
function gamePgn(g: SavedReview): string {
  const pgn = g.pgn.trim();
  if (pgn.startsWith('[')) return pgn;
  const headers = [
    ['Event', g.name], ['Date', g.date ?? '????.??.??'], ['White', g.white ?? '?'], ['Black', g.black ?? '?'], ['Result', '*'],
  ].map(([k, v]) => `[${k} "${pgnValue(v)}"]`);
  return `${headers.join('\n')}\n\n${pgn}`;
}

/** All games as one PGN file, oldest first. */
export function backupToPgn(backup: LibraryBackup): string {
  return [...backup.games].sort((a, b) => a.savedAt - b.savedAt).map(gamePgn).join('\n\n') + '\n';
}

export function parseBackup(text: string): LibraryBackup {
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new Error('That file isn’t a library backup (not JSON).'); }
  const b = data as Partial<LibraryBackup>;
  if (b?.format !== BACKUP_FORMAT || !Array.isArray(b.games) || !Array.isArray(b.folders)) {
    throw new Error('That file isn’t a library backup from this app.');
  }
  return { ...b, repertoire: Array.isArray(b.repertoire) ? b.repertoire : [] } as LibraryBackup;
}

export interface RestoreCount { games: number; skipped: number; folders: number; repertoire: number }

/**
 * Adds a backup to a store without duplicating: folders match by name, chess.com games by their
 * URL (their entry is updated), other games are skipped when the same PGN is already there, and
 * repertoire moves replace the same move.
 */
export async function restoreLibrary(backup: LibraryBackup, store: LibraryStore = libraryStore(),
  onProgress?: (done: number, total: number) => void): Promise<RestoreCount> {
  const count: RestoreCount = { games: 0, skipped: 0, folders: 0, repertoire: 0 };
  const existingFolders = await store.getFolders();
  const byName = new Map(existingFolders.map((f) => [f.name.trim().toLowerCase(), f.id]));
  const folderFor = new Map<string, string>();
  for (const f of backup.folders) {
    const key = f.name.trim().toLowerCase();
    let id = byName.get(key);
    if (!id) {
      id = (await store.createFolder(f.name)).id;
      byName.set(key, id);
      count.folders++;
    }
    folderFor.set(f.id, id);
  }

  const havePgn = new Set((await store.getReviews()).map((g) => g.pgn.trim()));
  const games = backup.games;
  for (let i = 0; i < games.length; i++) {
    const g = games[i];
    onProgress?.(i, games.length);
    if (!g.sourceUrl && havePgn.has(g.pgn.trim())) { count.skipped++; continue; }
    await store.saveReview({
      folderId: g.folderId ? folderFor.get(g.folderId) ?? null : null,
      name: g.name, pgn: g.pgn, white: g.white, black: g.black, date: g.date,
      sourceUrl: g.sourceUrl ?? null, result: g.result ?? null,
    });
    havePgn.add(g.pgn.trim());
    count.games++;
  }
  onProgress?.(games.length, games.length);

  for (const m of backup.repertoire) {
    await store.addRepertoireMove({ fen: m.fen, move: m.move, san: m.san, color: m.color, isPlayerMove: m.isPlayerMove, notes: m.notes ?? '' });
    count.repertoire++;
  }
  return count;
}

/** Desktop app: copies the website's (server) library into this computer's. */
export async function copyFromServer(onProgress?: (done: number, total: number) => void) {
  let online: LibraryBackup;
  try {
    online = await dumpLibrary(serverStore);
  } catch (e) {
    if (e instanceof TypeError) throw new Error('Couldn’t reach the website’s library. Check your connection and try again.');
    throw e;
  }
  return restoreLibrary(online, libraryStore(), onProgress);
}

/** Saves text as a file: a Save dialog in the desktop app, a download on the website. False if cancelled. */
export async function saveTextFile(name: string, text: string, type: string): Promise<boolean> {
  if (isDesktop()) return (await invoke<string | null>('save_text_file', { suggestedName: name, contents: text })) != null;
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}

/** Today as YYYY-MM-DD in local time. */
const stamp = () => new Date().toLocaleDateString('sv-SE');

export async function exportPgn() {
  const backup = await dumpLibrary();
  return saveTextFile(`chess-library-${stamp()}.pgn`, backupToPgn(backup), 'application/x-chess-pgn');
}

export async function exportJson() {
  const backup = await dumpLibrary();
  return saveTextFile(`chess-library-${stamp()}.json`, JSON.stringify(backup, null, 1), 'application/json');
}
