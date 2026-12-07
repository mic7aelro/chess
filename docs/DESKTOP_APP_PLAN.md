# Desktop app (Tauri) with a local library — design

Status: **agreed 2026-12-06 and built**: SQLite on disk, the website keeps the server library, one-way "Copy games from the website", Mac first. Steps 1–4 below are done. The Cache Storage check for the full engine is still open; see "After the first build" at the end. CLAUDE.md describes how it works now.

## What you get

- A Mac app (Apple Silicon first; Windows and Linux come almost free with Tauri) that opens instantly and works with no connection: reviews, play, live lines, side lines.
- Your library lives **on your machine** in the app's data folder, owned by the Rust side. There's no MongoDB and no Railway in the loop.
- Your chess.com games save themselves after review, the same way they do on the web today (`lib/saveGames.ts`), but locally.
- **Export** in the Library header gives you two files:
  - `library.pgn`: every game, one after another. Any chess program (ChessBase, Lichess study import, SCID) opens it.
  - `library.json`: everything (folders, games, analyses, repertoire). The app can import it back, so it also serves as a backup.
- **Import from online library**, one click: copies everything you saved on the website into the desktop library.

## Shape

```
chess/
├── frontend/            # unchanged Next.js app; one extra build mode
├── desktop/             # new: Tauri 2 project
│   ├── src/main.rs      # window, commands
│   ├── src/library.rs   # local store (below)
│   ├── tauri.conf.json  # frontendDist = ../frontend/out, devUrl = http://localhost:3000
│   └── icons/           # from frontend/public/icons
└── backend/             # unchanged; the website keeps using it
```

### 1. Frontend as a static bundle

Tauri loads files, not a Next server. The app is a single client page, so a static export works. I checked `node_modules/next/dist/docs/01-app/02-guides/static-exports.md`: there are no route handlers, no dynamic routes, and `manifest.ts` is a static metadata file.
- `next.config.ts`: when `DESKTOP=1`, set `output: 'export'` and leave out `headers()`. Static export doesn't support `headers()`; it only exists for `sw.js` on Vercel.
- No service worker in the desktop app, because the files are already local. `ServiceWorker.tsx` skips registration when it's running inside Tauri.
- Engine: the Lite WASM (2 MB) ships inside the app. Today's workers are single-threaded with no SharedArrayBuffer, so they need no COOP/COEP headers, which suits WKWebView. The full 99 MB engine downloads on first use as it does now. **To check in the spike:** does Cache Storage persist on Tauri's `tauri://` origin? If it doesn't, Rust downloads the file into the app data folder and serves it through Tauri's asset protocol.

### 2. The local store (Rust)

You described it as "a Rust dict I can export". In memory it is exactly that: games keyed by id, plus an index from chess.com URL to id. The question is what sits on disk. Two options:

| | **SQLite** (`rusqlite`, bundled) — recommended | **JSON files** (one per game + `index.json`) |
|---|---|---|
| Saving a game | One row write. Atomic, so a crash can't corrupt anything | Write one file and rewrite the index (atomic via temp file + rename) |
| Size | An analysis is ~35 KB per 50 plies (measured: engine lines per move), so ~60 KB a typical game and ~60 MB per 1,000 games. Fine | Same data spread over files. Fine too |
| Duplicates | `UNIQUE(source_url)` | Checked in Rust against the index |
| Read it by hand | `sqlite3` or any DB viewer | Open the folder and read the files |
| Export | Generated on demand | Generated on demand (or copy the folder) |

A **single** JSON dict file is the one shape I'd rule out. Every save would rewrite the whole file (tens of MB once you have a few hundred reviewed games), the whole library would have to be in memory, and a crash mid-write loses everything.

SQLite tables mirror today's Mongo documents, so the frontend types don't change:
- `folders(id, name, created_at)`
- `games(id, folder_id, name, pgn, white, black, date, source_url UNIQUE, saved_at, analysis JSON, analyzed_at)`
- `repertoire(fen, move, color, …, UNIQUE(fen, move, color))`

Tauri commands, one per function in `lib/library.ts`:

```
list_folders · create_folder · rename_folder · delete_folder
list_games(lite) · get_game · save_game (upsert on source_url) · rename_game · delete_game · update_analysis
repertoire_get · repertoire_position · repertoire_add · repertoire_delete · repertoire_import_candidates
export_library(format: "pgn" | "json") → native save dialog (tauri-plugin-dialog)
import_library(path) · import_from_server(api_url)
```

`repertoire_import_candidates` replaces the server's `/repertoire/import`, which scans saved games. Its logic moves to TypeScript (chess.js), so the website and the desktop app share it. (That button is broken today anyway: the frontend sends GET and the route only accepts POST, so it gets a 405.)

### 3. One storage interface in `lib/library.ts`

```ts
interface LibraryStore {
  getFolders(); createFolder(name); renameFolder(id, name); deleteFolder(id);
  getReviews(); getReview(id); saveReview(data); renameReview(id, name); deleteReview(id); updateReviewAnalysis(id, result);
  getRepertoire(color); getRepertoirePosition(fen, color); addRepertoireMove(m); deleteRepertoireMove(fen, move, color);
}
const store: LibraryStore = isTauri() ? tauriStore : serverStore;   // chosen once at startup
export const { getFolders, … } = store;                            // call sites don't change
```

- `serverStore` is today's `fetch` code, moved and otherwise unchanged.
- `tauriStore` is a thin set of `invoke('save_game', …)` calls. It loads `@tauri-apps/api` with a dynamic `import()`, so the web bundle doesn't grow.
- The Export button works on both. The web build generates PGN/JSON in the browser from the server's data and downloads it; the desktop build calls `export_library` for a native save dialog.
- **Optional:** an IndexedDB store for the website, to make the library work offline in the browser too. I'd leave it out at first. It would split your games between the server and each browser, and the desktop app already covers offline use.

### 4. What still needs a connection (in the app too)

Chess.com import and auto-open, the opening book (Lichess explorer, which marks book moves), tablebase lookups, and the World Championship feed. Without a connection, reviews still run but no move is marked as book. This is the same as the PWA today.

## Build order

1. **Storage interface + Export on the web.** Refactor `lib/library.ts` behind `LibraryStore` and add Export (PGN + JSON) to the Library header. Useful on its own and low-risk. *~half a day*
2. **Tauri shell spike.** Static export build, `desktop/` scaffold, the app opens and a review runs offline. Check Cache Storage for the full engine. *~half a day*
3. **Rust store.** SQLite, commands, `tauriStore`, save dialog export, JSON import, "Import from online library". Rust unit tests for upsert/dedupe and export. *~1 day*
4. **Packaging.** `tauri build` produces a `.dmg`. Unsigned it opens via right-click → Open; signed and notarized needs an Apple Developer account ($99/yr). Auto-update (tauri-plugin-updater) later, if wanted.

Rust 1.98 and cargo are already installed on this Mac (arm64).

## Decisions for you

1. **On disk:** SQLite (recommended) or a folder of JSON files?
2. **Website library:** keep it on the server (recommended), add IndexedDB offline, or both?
3. **Desktop ↔ website:** one-way "Import from online library" (recommended to start) or a real two-way sync (a much bigger job)?
4. **Platforms:** Mac only for now, or Windows/Linux builds too?

## After the first build (2026-12-06)

- `npm run build` in `desktop/` makes `Chess Review.app` (14 MB) and `Chess Review_0.1.0_aarch64.dmg` (5.6 MB) in `desktop/src-tauri/target/release/bundle/`. The first build takes a few minutes; later builds take about a minute.
- **Verified:**
  - The app opens and Stockfish Lite runs inside it (live lines to depth 24).
  - `library.db` is created in `~/Library/Application Support/com.mic7aelr.chess/`.
  - 7 store tests plus 2 IPC tests (`cargo test` in `desktop/src-tauri`) call every command with the frontend's argument names and JSON shapes.
  - On the website, the library loads through the new store layer, and both exports produce the right files.
- **Not yet verified by hand:**
  - Clicking through the app itself (Save dialog, restoring a backup from the file picker), because the test session couldn't send clicks to it.
  - "Copy games from the website" in the app itself. Its server reads now go through Rust (`server_get`), so they don't depend on CORS. The ignored test `reads_the_live_websites_library` reads the live listings. The first build used the page's fetch, which Railway's CORS blocked ("Load failed").
  - Whether the full 99 MB engine stays cached between launches (Cache Storage on the `tauri://` origin).
- **Later:** signing and notarisation (Apple Developer account), auto-update (`tauri-plugin-updater`), Windows/Linux builds.
