/**
 * Keeping a review going on a phone.
 *
 * iOS freezes a page as soon as it is out of sight (switching apps, swiping home, locking the
 * screen): its engine workers stop, its timers stop, and when you come back the tab may even be
 * reloaded from scratch. No web page can compute in the background there, so a review here:
 *
 *  - keeps the screen awake while it runs (Wake Lock), so auto-lock doesn't freeze it;
 *  - saves every position as it is searched, so it resumes where it stopped (also after a reload);
 *  - when the page is hidden on a phone, hands the game to the server, which keeps analysing while
 *    the phone is away; on return, whichever of the two finishes first wins;
 *  - restarts the engine workers if they don't answer after coming back.
 */
import type { AnalysisResult, GameSource } from '@/types';
import { cancelServerJob, getServerJob, startServerJob } from '@/lib/api';
import type { EngineFlavor, SearchResult } from './uci';

const KEY = 'pending-review';
const MAX_AGE_MS = 12 * 60 * 60 * 1000;
/** After coming back, workers that haven't finished a position within this long are presumed dead. */
const STALL_MS = 8000;
const POLL_MS = 2500;
const SAVE_MS = 1000;

export interface PendingReview {
  v: 1;
  pgn: string;
  flavor: EngineFlavor;
  depth: number;
  reviewId: string | null;
  flipped: boolean;
  /** Where the game came from, so a resumed review still saves it (absent on older records). */
  source?: GameSource | null;
  /** Id of the server job this review hands off to (chosen here, so a beacon needs no reply). */
  jobId: string;
  /** The server was asked to analyse this game (the page went out of sight). */
  handedOff: boolean;
  startedAt: number;
  /** FEN → engine result, for every position searched so far. */
  results: Record<string, SearchResult>;
}

let current: PendingReview | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function save() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  try {
    if (current) localStorage.setItem(KEY, JSON.stringify(current));
  } catch { /* storage full or unavailable: resuming just starts over */ }
}

function saveSoon() {
  saveTimer ??= setTimeout(save, SAVE_MS);
}

/** The review that was interrupted (tab closed or reloaded mid-review), if it is recent enough to resume. */
export function readPending(): PendingReview | null {
  if (current) return current;
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as PendingReview;
    if (p.v !== 1 || typeof p.pgn !== 'string' || Date.now() - p.startedAt > MAX_AGE_MS) {
      localStorage.removeItem(KEY);
      return null;
    }
    current = p;
    return p;
  } catch {
    return null;
  }
}

/** The saved state for reviewing `pgn`: the interrupted one when it is this game, else a fresh one. */
export function openPending(pgn: string, opts: { flavor: EngineFlavor; depth: number; reviewId: string | null; flipped: boolean; source: GameSource | null }): PendingReview {
  const prev = readPending();
  if (prev && prev.pgn === pgn && prev.flavor === opts.flavor && prev.depth === opts.depth) {
    prev.reviewId = opts.reviewId ?? prev.reviewId;
    prev.flipped = opts.flipped;
    prev.source = opts.source ?? prev.source;
    save();
    return prev;
  }
  current = {
    v: 1, pgn, ...opts, jobId: crypto.randomUUID(), handedOff: false, startedAt: Date.now(), results: {},
  };
  save();
  return current;
}

function clearPending(jobId: string) {
  if (current && current.jobId !== jobId) return; // a newer review has taken over
  current = null;
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}

const isPhone = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

export interface ReviewSession {
  known: Map<string, SearchResult>;
  onResult: (fen: string, result: SearchResult) => void;
  /** Resolves if the server finishes the game first; otherwise never. */
  serverResult: Promise<AnalysisResult>;
  /** `keep`: the review will be restarted, so leave the saved progress and the server job alone. */
  end: (keep: boolean) => void;
}

export function startSession(
  pending: PendingReview,
  hooks: { onStall: () => void; onServerProgress: (analyzed: number, total: number) => void },
): ReviewSession {
  let ended = false;
  let lastResultAt = Date.now();
  let stallTimer: ReturnType<typeof setTimeout> | null = null;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let lock: WakeLockSentinel | null = null;
  let failures = 0;
  let resolveServer: (r: AnalysisResult) => void = () => {};
  const serverResult = new Promise<AnalysisResult>((resolve) => { resolveServer = resolve; });

  async function keepAwake() {
    if (ended || lock || document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
    try {
      const l = await navigator.wakeLock.request('screen');
      if (ended) { l.release().catch(() => {}); return; }
      lock = l;
      l.addEventListener('release', () => { if (lock === l) lock = null; });
    } catch { /* not allowed (low battery, no user gesture yet): the screen may lock */ }
  }

  async function poll() {
    pollTimer = null;
    if (ended || !pending.handedOff || document.visibilityState !== 'visible') return;
    let job;
    try {
      job = await getServerJob(pending.jobId);
      failures = 0;
    } catch {
      if (++failures >= 5) return; // server unreachable: the device carries on alone
      job = undefined; // network hiccup: try again
    }
    if (ended) return;
    if (job === null || job?.status === 'error' || job?.status === 'cancelled') return; // the server lost or failed it: the device carries on
    if (job?.status === 'done' && job.result) { resolveServer(job.result); return; }
    if (job) hooks.onServerProgress(job.analyzed, job.total);
    pollTimer = setTimeout(poll, POLL_MS);
  }

  function handOff() {
    if (pending.handedOff || !isPhone() || !navigator.onLine) return;
    if (startServerJob(pending.jobId, pending.pgn)) pending.handedOff = true;
  }

  function onVisibility() {
    if (document.visibilityState === 'hidden') {
      handOff();
      save();
      if (stallTimer) { clearTimeout(stallTimer); stallTimer = null; }
      return;
    }
    keepAwake();
    failures = 0;
    if (!pollTimer) poll();
    // Workers frozen in the background usually pick up again; if they don't, start them over.
    const since = lastResultAt;
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      stallTimer = null;
      if (!ended && lastResultAt === since && document.visibilityState === 'visible') hooks.onStall();
    }, STALL_MS);
  }

  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', save);
  keepAwake();
  poll();

  return {
    known: new Map(Object.entries(pending.results)),
    onResult(fen, result) {
      lastResultAt = Date.now();
      pending.results[fen] = result;
      saveSoon();
    },
    serverResult,
    end(keep) {
      if (ended) return;
      ended = true;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', save);
      if (stallTimer) clearTimeout(stallTimer);
      if (pollTimer) clearTimeout(pollTimer);
      lock?.release().catch(() => {});
      lock = null;
      if (keep) { save(); return; }
      if (pending.handedOff) cancelServerJob(pending.jobId);
      clearPending(pending.jobId);
    },
  };
}
