import type { AnalysisResult, TopLine } from '@/types';

export const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8000';

/** Read a `data: {...}\n\n` event stream, calling onEvent for each JSON payload. */
async function readSSE(res: Response, onEvent: (event: Record<string, unknown>) => void) {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sep: number;
    while ((sep = buffer.indexOf('\n\n')) >= 0) {
      const chunk = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      for (const line of chunk.split('\n')) {
        if (line.startsWith('data:')) onEvent(JSON.parse(line.slice(5)));
      }
    }
  }
}

async function errorDetail(res: Response, fallback: string): Promise<string> {
  try {
    const data = await res.json();
    return typeof data.detail === 'string' ? data.detail : fallback;
  } catch {
    return fallback;
  }
}

export interface ReviewProgress { analyzed: number; total: number }

/** Full game review over SSE. Abort the signal to cancel (the server stops its engines). */
export async function streamReview(
  pgn: string,
  opts: { signal?: AbortSignal; onProgress?: (p: ReviewProgress) => void } = {},
): Promise<AnalysisResult> {
  const res = await fetch(`${API}/api/analysis/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pgn }),
    signal: opts.signal,
  });
  if (!res.ok) throw new Error(await errorDetail(res, 'Analysis failed'));

  let result: AnalysisResult | null = null;
  let error: string | null = null;
  await readSSE(res, (e) => {
    if (e.type === 'progress') opts.onProgress?.({ analyzed: e.analyzed as number, total: e.total as number });
    else if (e.type === 'complete') result = e.result as AnalysisResult;
    else if (e.type === 'error') error = (e.detail as string) ?? 'Analysis failed';
  });
  if (error) throw new Error(error);
  if (!result) throw new Error('Analysis ended without a result');
  return result;
}

export interface ServerJob {
  status: 'running' | 'done' | 'error' | 'cancelled';
  analyzed: number;
  total: number;
  result?: AnalysisResult | null;
  error?: string | null;
}

/**
 * Ask the server to review a game in the background (the page is about to be frozen). Sent as a
 * beacon in text/plain, which needs no CORS preflight and outlives the page. False if it couldn't be queued.
 */
export function startServerJob(id: string, pgn: string): boolean {
  const body = JSON.stringify({ id, pgn });
  const url = `${API}/api/analysis/jobs`;
  try {
    if (navigator.sendBeacon?.(url, new Blob([body], { type: 'text/plain' }))) return true;
    fetch(url, { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(() => {});
    return true;
  } catch {
    return false;
  }
}

/** The job's state, or null when the server doesn't know it (never arrived, or the server restarted). */
export async function getServerJob(id: string): Promise<ServerJob | null> {
  const res = await fetch(`${API}/api/analysis/jobs/${encodeURIComponent(id)}`, { cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`job ${res.status}`);
  return res.json();
}

export function cancelServerJob(id: string) {
  fetch(`${API}/api/analysis/jobs/${encodeURIComponent(id)}`, { method: 'DELETE', keepalive: true }).catch(() => {});
}

export interface LiveUpdate { depth: number; eval: number; lines: TopLine[]; done: boolean }

/** Live engine lines for one position; one callback per completed depth. */
export async function streamLive(
  fen: string,
  opts: { signal: AbortSignal; multipv?: number; depth?: number; onUpdate: (u: LiveUpdate) => void },
): Promise<void> {
  const params = new URLSearchParams({ fen, multipv: String(opts.multipv ?? 3), depth: String(opts.depth ?? 24) });
  const res = await fetch(`${API}/api/analysis/live?${params}`, { signal: opts.signal });
  if (!res.ok) throw new Error(await errorDetail(res, 'Engine unavailable'));
  await readSSE(res, (e) => opts.onUpdate(e as unknown as LiveUpdate));
}

export interface EngineMove { move: string | null; san: string | null; from_sq: string | null; to_sq: string | null; fen: string }

export async function fetchBestMove(fen: string, skillLevel: number, signal?: AbortSignal): Promise<EngineMove> {
  const res = await fetch(`${API}/api/analysis/best-move`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fen, skill_level: skillLevel }),
    signal,
  });
  if (!res.ok) throw new Error(await errorDetail(res, 'Engine move failed'));
  return res.json();
}

export async function fetchOpening(fen: string, signal?: AbortSignal): Promise<{ name: string; eco: string } | null> {
  const res = await fetch(`${API}/api/analysis/opening`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fen }),
    signal,
  });
  if (!res.ok) return null;
  const data = await res.json();
  return data?.name ? data : null;
}

export interface TablebaseResult { category: string; dtm: number | null; dtz: number | null }

export async function fetchTablebase(fen: string, signal?: AbortSignal): Promise<TablebaseResult | null> {
  const res = await fetch(`${API}/api/analysis/tablebase?fen=${encodeURIComponent(fen)}`, { signal });
  if (!res.ok) return null;
  return res.json();
}
