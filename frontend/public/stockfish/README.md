# Stockfish 19 (WebAssembly)

Vendored from [stockfish.js](https://github.com/nmrugg/stockfish.js) **v19.0.1** (npm `stockfish@19.0.1`, `bin/`),
a WebAssembly build of [Stockfish](https://github.com/official-stockfish/Stockfish). GPL-3.0 — see `COPYING.txt`.

| File | Use |
|------|-----|
| `stockfish-19-lite-single.js` + `.wasm` (1.8 MB) | Default engine: small NNUE, single-threaded, runs on any static host |
| `stockfish-19-single.js` | Loader for the full-strength engine. Its 99 MB `.wasm` is too big for the repo, so it is fetched from `https://unpkg.com/stockfish@19.0.1/bin/stockfish-19-single.wasm` (passed after `#` in the worker URL) and kept by the browser cache |

Single-threaded builds need no cross-origin isolation (COOP/COEP); the app runs several in parallel instead.
To upgrade, copy the same files from a newer npm release and bump the version in `src/lib/engine/uci.ts`.
