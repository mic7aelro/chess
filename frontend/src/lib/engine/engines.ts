/**
 * The app's Stockfish workers: a pool for game reviews, one engine for live analysis and one for
 * play. Each is a single-threaded WASM engine; the pool gets its speed from running several.
 */
import { UciEngine, type EngineFlavor, type SearchResult } from './uci';

function cores() {
  return typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
}

/** Leave a core for the live engine and one for the page. The full net is ~100 MB per worker, so cap it lower. */
export function poolSize(flavor: EngineFlavor) {
  return Math.max(1, Math.min(cores() - 2, flavor === 'full' ? 3 : 8));
}

// ---------- singletons (live, play) ----------

const singles = new Map<string, UciEngine>();

function single(role: 'live' | 'play', flavor: EngineFlavor, hashMb: number) {
  const current = singles.get(role);
  if (current && current.flavor === flavor) return current;
  current?.terminate();
  const engine = new UciEngine(flavor, { hashMb });
  singles.set(role, engine);
  engine.ready.catch(() => { if (singles.get(role) === engine) singles.delete(role); });
  return engine;
}

export const liveEngine = (flavor: EngineFlavor) => single('live', flavor, 64);
export const playEngine = (flavor: EngineFlavor) => single('play', flavor, 32);

// ---------- review pool ----------

const IDLE_MS = 60_000;
let pool: { flavor: EngineFlavor; engines: UciEngine[] } | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
/** Reviews using the pool right now; it only idles out once none are left. */
let active = 0;

function closePool() {
  pool?.engines.forEach((e) => e.terminate());
  pool = null;
}

/**
 * Throw the review workers away. Used when the page comes back from the background and they have
 * stopped answering (iOS can freeze or kill workers of a hidden tab): searches still running on them
 * reject, and the next review starts fresh workers.
 */
export function resetPool() {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  closePool();
}

/**
 * Search every position (in parallel across the pool), fresh hash per position so results are
 * deterministic. Resolves with one result per FEN, in order; `null` for positions not searched.
 */
export async function searchAll(
  fens: (string | null)[],
  opts: { flavor: EngineFlavor; depth: number; multipv: number; signal?: AbortSignal; onDone?: (i: number, result: SearchResult | null) => void },
): Promise<(SearchResult | null)[]> {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  active++;
  try {
    return await runOnPool(fens, opts);
  } finally {
    if (--active === 0) idleTimer = setTimeout(closePool, IDLE_MS);
  }
}

async function runOnPool(
  fens: (string | null)[],
  opts: { flavor: EngineFlavor; depth: number; multipv: number; signal?: AbortSignal; onDone?: (i: number, result: SearchResult | null) => void },
): Promise<(SearchResult | null)[]> {
  if (!pool || pool.flavor !== opts.flavor) {
    closePool();
    pool = { flavor: opts.flavor, engines: Array.from({ length: poolSize(opts.flavor) }, () => new UciEngine(opts.flavor, { hashMb: 16 })) };
  }
  const { engines } = pool;
  try {
    await Promise.all(engines.map((e) => e.ready));
  } catch (e) {
    closePool();
    throw e;
  }

  const results: (SearchResult | null)[] = fens.map(() => null);
  let next = 0;
  const worker = async (engine: UciEngine) => {
    while (next < fens.length) {
      const i = next++;
      const fen = fens[i];
      if (fen) {
        if (opts.signal?.aborted) return;
        results[i] = await engine.search(fen, { depth: opts.depth, multipv: opts.multipv, fresh: true, signal: opts.signal });
        // An aborted search returns whatever depth it reached: never report that as a finished position.
        if (opts.signal?.aborted) return;
      }
      opts.onDone?.(i, results[i]);
    }
  };
  await Promise.all(engines.map(worker));
  return results;
}
