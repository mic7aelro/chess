'use client';

/** Plain-language move explanations from the backend coach (GPT-6 Luna, grounded in the engine's lines). */
import { useEffect, useState } from 'react';
import { API } from '@/lib/api';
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

let available: Promise<boolean> | null = null;
const answers = new Map<string, Explanation>();

/** Whether the server has a coach configured (asked once per page load). */
export function useCoachAvailable() {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    available ??= fetch(`${API}/api/coach/status`).then((r) => (r.ok ? r.json() : { available: false }))
      .then((d) => !!d.available).catch(() => false);
    let live = true;
    available.then((v) => { if (live) setOk(v); });
    return () => { live = false; };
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
  const res = await fetch(`${API}/api/coach/explain`, {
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
  if (!res.ok) {
    const detail = await res.json().then((d) => d.detail).catch(() => null);
    throw new Error(typeof detail === 'string' ? detail : 'Couldn’t get an explanation');
  }
  const { text, lines } = (await res.json()) as Partial<Explanation> & { text: string };
  const answer: Explanation = { text, lines: lines ?? { best: i.best?.moves, played: i.played?.moves } };
  answers.set(key, answer);
  return answer;
}
