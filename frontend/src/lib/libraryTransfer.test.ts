import { describe, expect, it } from 'vitest';
import type { LibraryStore, NewReview, SavedFolder, SavedReview } from './library';
import { BACKUP_FORMAT, backupToPgn, dumpLibrary, parseBackup, restoreLibrary, type LibraryBackup } from './libraryTransfer';
import type { AnalysisResult, RepertoireMove } from '@/types';

/** A store in memory that behaves like the server and the desktop app (dedupe on sourceUrl). */
function memoryStore(): LibraryStore & { folders: SavedFolder[]; games: SavedReview[]; rep: RepertoireMove[] } {
  let n = 0;
  const id = () => `id${++n}`;
  const s = {
    kind: 'local' as const,
    folders: [] as SavedFolder[],
    games: [] as SavedReview[],
    rep: [] as RepertoireMove[],
    getFolders: async () => [...s.folders],
    createFolder: async (name: string) => { const f = { id: id(), name, createdAt: n }; s.folders.push(f); return f; },
    renameFolder: async () => {},
    deleteFolder: async () => {},
    getReviews: async () => s.games.map((g) => ({ ...g, result: undefined })),
    getAllReviews: async () => [...s.games],
    getReview: async (gid: string) => s.games.find((g) => g.id === gid)!,
    saveReview: async (d: NewReview) => {
      const same = d.sourceUrl ? s.games.find((g) => g.sourceUrl === d.sourceUrl) : undefined;
      if (same) { if (d.result) same.result = d.result; return same; }
      const g: SavedReview = { ...d, id: id(), savedAt: n, folderId: d.folderId ?? null, result: d.result ?? undefined };
      s.games.push(g);
      return g;
    },
    renameReview: async () => {},
    deleteReview: async () => {},
    updateReviewAnalysis: async () => {},
    getRepertoire: async (color: 'white' | 'black') => s.rep.filter((m) => m.color === color),
    addRepertoireMove: async (m: Omit<RepertoireMove, 'id' | 'addedAt'>) => {
      s.rep = s.rep.filter((x) => !(x.fen === m.fen && x.move === m.move && x.color === m.color));
      const saved = { ...m, id: id(), addedAt: n };
      s.rep.push(saved);
      return saved;
    },
    deleteRepertoireMove: async () => {},
  };
  return s;
}

const RESULT = { headers: {}, moves: [] } as unknown as AnalysisResult;

function backup(): LibraryBackup {
  return {
    format: BACKUP_FORMAT, version: 1, exportedAt: '2026-12-06T00:00:00Z',
    folders: [{ id: 'f1', name: 'Chess.com', createdAt: 1 }],
    games: [
      { id: 'g1', folderId: 'f1', name: 'me vs you', pgn: '[White "me"]\n\n1. e4 e5 *', sourceUrl: 'https://www.chess.com/game/live/1', savedAt: 2, result: RESULT },
      { id: 'g2', folderId: null, name: 'Played here', pgn: '1. d4 d5', white: 'You', black: 'Stockfish', savedAt: 1 },
    ],
    repertoire: [{ id: 'r1', fen: 'x', move: 'e2e4', san: 'e4', color: 'white', isPlayerMove: false, notes: '', addedAt: 1 }],
  };
}

describe('backupToPgn', () => {
  it('writes every game oldest first and adds headers to bare move lists', () => {
    const pgn = backupToPgn(backup());
    expect(pgn.indexOf('[Event "Played here"]')).toBeLessThan(pgn.indexOf('[White "me"]'));
    expect(pgn).toContain('[White "You"]\n[Black "Stockfish"]\n[Result "*"]\n\n1. d4 d5');
    expect(pgn).toContain('[White "me"]\n\n1. e4 e5 *');
  });
});

describe('parseBackup', () => {
  it('reads its own format and refuses anything else', () => {
    expect(parseBackup(JSON.stringify(backup())).games).toHaveLength(2);
    expect(() => parseBackup('not json')).toThrow(/not JSON/);
    expect(() => parseBackup('{"games": []}')).toThrow(/isn’t a library backup/);
  });
});

describe('restoreLibrary', () => {
  it('adds folders, games and repertoire once, however often it runs', async () => {
    const store = memoryStore();
    await store.createFolder('chess.com'); // matches by name, any case
    const first = await restoreLibrary(backup(), store);
    expect(first).toEqual({ games: 2, skipped: 0, folders: 0, repertoire: 1 });
    expect(store.folders).toHaveLength(1);
    expect(store.games.find((g) => g.name === 'me vs you')?.folderId).toBe(store.folders[0].id);

    const second = await restoreLibrary(backup(), store);
    expect(second.skipped).toBe(1); // the game without a URL; the chess.com one is updated in place
    expect(store.games).toHaveLength(2);
    expect(store.rep).toHaveLength(1);
    expect(store.rep[0].isPlayerMove).toBe(false);
  });

  it('round-trips through a dump', async () => {
    const a = memoryStore();
    await restoreLibrary(backup(), a);
    const b = memoryStore();
    await restoreLibrary(parseBackup(JSON.stringify(await dumpLibrary(a))), b);
    expect(b.games.map((g) => g.name).sort()).toEqual(['Played here', 'me vs you']);
    expect(b.games.find((g) => g.sourceUrl)?.result).toEqual(RESULT);
  });
});

describe('suggestFromGames', () => {
  it('counts the moves played for one side, most common position first', async () => {
    const { suggestFromGames } = await import('./library');
    const s = suggestFromGames(['1. e4 c5 2. Nf3 d6', '1. e4 c5 2. Nc3 Nc6', '1. d4 Nf6', 'garbage {'], 'black');
    expect(s[0]).toMatchObject({ san: 'c5', move: 'c7c5', count: 2, color: 'black' });
    expect(s.map((c) => c.san)).toEqual(['c5', 'd6', 'Nc6', 'Nf6']);
    expect(s[0].fen.split(' ')).toHaveLength(4);
  });
});
