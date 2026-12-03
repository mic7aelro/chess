/**
 * Opening book for in-browser reviews: is a position still theory, and what is it called?
 * The backend knows (it has a Lichess token for the large rated-games database); without it the
 * Lichess masters explorer is asked directly; offline there is no book.
 */
import { API } from '@/lib/api';

export interface BookInfo { inTheory: boolean; name?: string; eco?: string }

const MAX_PLY = 20;
const TIMEOUT_MS = 4000;

const within = (signal?: AbortSignal) =>
  signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS);
const cache = new Map<string, BookInfo>();
const key = (fen: string) => fen.split(' ').slice(0, 4).join(' ');

async function fromBackend(fen: string, signal?: AbortSignal): Promise<BookInfo | null> {
  try {
    const res = await fetch(`${API}/api/analysis/book?fen=${encodeURIComponent(fen)}`, { signal: within(signal) });
    if (!res.ok) return null;
    const d = await res.json();
    return { inTheory: !!d.in_theory, name: d.name || undefined, eco: d.eco || undefined };
  } catch {
    return null;
  }
}

async function fromMasters(fen: string, signal?: AbortSignal): Promise<BookInfo | null> {
  try {
    const res = await fetch(
      `https://explorer.lichess.ovh/masters?fen=${encodeURIComponent(fen)}&moves=1&topGames=0&recentGames=0`,
      { signal: within(signal) },
    );
    if (!res.ok) return null;
    const d = await res.json();
    return { inTheory: (d.moves?.length ?? 0) > 0, name: d.opening?.name, eco: d.opening?.eco };
  } catch {
    return null;
  }
}

/** null when no source answered (not cached, so it is retried next time). */
async function lookup(fen: string, ctx: { backendDown: boolean; signal?: AbortSignal }): Promise<BookInfo | null> {
  const k = key(fen);
  const hit = cache.get(k);
  if (hit) return hit;
  let info: BookInfo | null = null;
  if (!ctx.backendDown) {
    info = await fromBackend(fen, ctx.signal);
    if (!info) ctx.backendDown = true;
  }
  info ??= await fromMasters(fen, ctx.signal);
  if (info) cache.set(k, info);
  return info;
}

/**
 * Walk the game until it leaves theory (max 20 plies). `fens[i]` is the position before move i.
 * Returns the opening per book ply (1-based, after the move) and the last named opening.
 */
export async function collectBook(fens: string[], signal?: AbortSignal) {
  const byPly = new Map<number, { name?: string; eco?: string }>();
  let last: { name: string; eco: string } | null = null;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { byPly, last };
  const ctx = { backendDown: false, signal };
  for (let i = 0; i < Math.min(MAX_PLY, fens.length - 1); i++) {
    if (signal?.aborted) break;
    const info = await lookup(fens[i], ctx);
    if (!info?.inTheory) break;
    // Name the position after the move (it is the next lookup anyway, so it comes from the cache).
    const after = await lookup(fens[i + 1], ctx);
    const named = after?.name ? { name: after.name, eco: after.eco ?? '' } : null;
    byPly.set(i + 1, named ?? {});
    if (named) last = named;
  }
  return { byPly, last };
}
