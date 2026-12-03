/**
 * The full-strength Stockfish 19 network (99 MB) is too big to bundle. It is downloaded once from
 * unpkg, kept in Cache Storage (so it survives reloads and works offline), and handed to every
 * worker as a blob URL — one download, however many workers the review pool starts.
 */
import { create } from 'zustand';

const FULL_WASM_URL = 'https://unpkg.com/stockfish@19.0.1/bin/stockfish-19-single.wasm';
const FULL_WASM_BYTES = 99_169_054;
const CACHE_NAME = 'stockfish-19.0.1';

/** Download progress of the full engine, 0–1, or null when nothing is downloading. */
export const useEngineDownload = create<{ progress: number | null }>(() => ({ progress: null }));

let pending: Promise<string> | null = null;

async function download(): Promise<Blob> {
  const res = await fetch(FULL_WASM_URL);
  if (!res.ok || !res.body) throw new Error(`Couldn't download the engine (${res.status})`);
  const total = Number(res.headers.get('content-length')) || FULL_WASM_BYTES;
  const reader = res.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    useEngineDownload.setState({ progress: Math.min(1, received / total) });
  }
  return new Blob(chunks, { type: 'application/wasm' });
}

export function fullWasmUrl(): Promise<string> {
  pending ??= (async () => {
    const cache = typeof caches !== 'undefined' ? await caches.open(CACHE_NAME).catch(() => null) : null;
    const hit = await cache?.match(FULL_WASM_URL);
    let blob: Blob;
    if (hit) {
      blob = new Blob([await hit.arrayBuffer()], { type: 'application/wasm' });
    } else {
      useEngineDownload.setState({ progress: 0 });
      try {
        blob = await download();
      } finally {
        useEngineDownload.setState({ progress: null });
      }
      await cache?.put(FULL_WASM_URL, new Response(blob, { headers: { 'Content-Type': 'application/wasm' } })).catch(() => {});
    }
    return URL.createObjectURL(blob);
  })();
  pending.catch(() => { pending = null; });
  return pending;
}
