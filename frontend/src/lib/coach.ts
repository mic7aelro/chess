'use client';

/** Plain-language move explanations from the backend coach (GPT-6 Luna, grounded in the engine's lines). */
import { useEffect, useState } from 'react';
import { aiServers } from './aiServer';
import type { MoveHabit } from '@/lib/personal';
import type { Classification, TopLine } from '@/types';

export interface ExplainInput {
  fenBefore: string;
  san: string;
  classification: Classification;
  evalBefore: number;
  evalAfter: number;
  best?: TopLine;
  played?: TopLine;
  openingName?: string | null;
  isPlayer: boolean;
  /** Which side the player is in this game, when known: the explanation calls that side "you". */
  playerSide?: 'w' | 'b' | null;
  habit?: MoveHabit | null;
}

/** The explanation and the lines it was written from: the review's lines, played further by the server's engine. */
export interface Explanation {
  text: string;
  lines: { best?: string[]; played?: string[] };
}

const answers = new Map<string, Explanation>();

/** How soon to ask again after no server had a coach (e.g. you start scripts/local.sh with the app open). */
const RETRY_MS = 20_000;

async function hasCoach(base: string): Promise<boolean> {
  try {
    const r = await fetch(`${base}/api/coach/status`, { cache: 'no-store', signal: AbortSignal.timeout(4000) });
    return r.ok && !!((await r.json()) as { available?: boolean }).available;
  } catch {
    return false; // not running, or unreachable
  }
}

/** The first of `servers` with a coach configured, or null. */
export async function findCoachServer(servers: string[]): Promise<string | null> {
  for (const base of servers) if (await hasCoach(base)) return base;
  return null;
}

let server: Promise<string | null> | null = null;
let missedAt = 0;

/** The server to ask for explanations (lib/aiServer.ts): asked once, again after a while if none had one. */
function coachServer(): Promise<string | null> {
  if (server && !(missedAt && Date.now() - missedAt > RETRY_MS)) return server;
  missedAt = 0;
  server = findCoachServer(aiServers()).then((base) => {
    if (!base) missedAt = Date.now();
    return base;
  });
  return server;
}

/**
 * Whether a server has a coach configured: null until known. When none has, it asks again whenever
 * the window comes back into focus (at most every 20 s).
 */
export function useCoachAvailable() {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    const check = () => coachServer().then((base) => { if (live) setOk(!!base); });
    check();
    const again = () => { if (document.visibilityState === 'visible') check(); };
    window.addEventListener('focus', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      live = false;
      window.removeEventListener('focus', again);
      document.removeEventListener('visibilitychange', again);
    };
  }, []);
  return ok;
}

const line = (l?: TopLine) => (l && l.moves.length ? { moves: l.moves.slice(0, 12), eval: l.eval } : null);

/** Everything the answer depends on: a new analysis of the same move (other lines or evals) gets a new explanation. */
export const explainKey = (i: ExplainInput) => JSON.stringify([
  i.fenBefore, i.san, i.classification, i.evalBefore, i.evalAfter, line(i.best), line(i.played), i.isPlayer, i.playerSide ?? null,
]);

export const cachedExplanation = (i: ExplainInput) => answers.get(explainKey(i)) ?? null;

/** `fresh`: "Explain again", skipping this page's cache and the server's. */
export async function explainMove(i: ExplainInput, { fresh = false, signal }: { fresh?: boolean; signal?: AbortSignal } = {}): Promise<Explanation> {
  const key = explainKey(i);
  const hit = answers.get(key);
  if (hit && !fresh) return hit;
  const base = await coachServer();
  if (!base) throw new Error('Explanations aren’t set up: start the local server (scripts/local.sh)');
  let res: Response;
  try {
    res = await fetch(`${base}/api/coach/explain`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        fen_before: i.fenBefore, played_san: i.san, classification: i.classification,
        eval_before: i.evalBefore, eval_after: i.evalAfter,
        best_line: line(i.best), played_line: line(i.played),
        opening_name: i.openingName ?? null, is_player: i.isPlayer, player_side: i.playerSide ?? null,
        habit: i.habit ? { p: i.habit.p, rank: i.habit.rank, top: i.habit.top.slice(0, 3) } : null,
        fresh,
      }),
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    server = null; // the server went away (e.g. local.sh stopped): find one again next time
    throw new Error('Couldn’t reach the explanation server');
  }
  if (!res.ok) {
    const detail = await res.json().then((d) => d.detail).catch(() => null);
    throw new Error(typeof detail === 'string' ? detail : 'Couldn’t get an explanation');
  }
  const { text, lines } = (await res.json()) as Partial<Explanation> & { text: string };
  const answer: Explanation = { text, lines: lines ?? { best: i.best?.moves, played: i.played?.moves } };
  answers.set(key, answer);
  return answer;
}
