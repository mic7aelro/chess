/** The library kept on this computer by the desktop app (SQLite, desktop/src/library.rs): one command per call. */
import { invoke } from './desktop';
import type { LibraryStore } from './library';

export const localStore: LibraryStore = {
  kind: 'local',

  getFolders: () => invoke('list_folders'),
  createFolder: (name) => invoke('create_folder', { name }),
  renameFolder: (id, name) => invoke('rename_folder', { id, name }),
  deleteFolder: (id) => invoke('delete_folder', { id }),

  getReviews: () => invoke('list_games', { lite: true }),
  getAllReviews: () => invoke('list_games', { lite: false }),
  getReview: (id) => invoke('get_game', { id }),
  saveReview: (game) => invoke('save_game', { game }),
  renameReview: (id, name) => invoke('rename_game', { id, name }),
  deleteReview: (id) => invoke('delete_game', { id }),
  updateReviewAnalysis: (id, result) => invoke('update_analysis', { id, result }),

  getRepertoire: (color) => invoke('repertoire_list', { color }),
  addRepertoireMove: (m) => invoke('repertoire_add', { m }),
  deleteRepertoireMove: (fen, move, color) => invoke('repertoire_delete', { fen, mv: move, color }),
};

/** Where the desktop app keeps the library file. */
export const libraryPath = () => invoke<string>('library_path');
