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
  habit?: MoveHabit | null;
}

let available: Promise<boolean> | null = null;
const answers = new Map<string, string>();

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

const keyOf = (i: ExplainInput) => `${i.fenBefore}|${i.san}|${i.isPlayer}|${!!i.habit}`;

export const cachedExplanation = (i: ExplainInput) => answers.get(keyOf(i)) ?? null;

export async function explainMove(i: ExplainInput, signal?: AbortSignal): Promise<string> {
  const key = keyOf(i);
  const hit = answers.get(key);
  if (hit) return hit;
  const line = (l?: TopLine) => (l && l.moves.length ? { moves: l.moves.slice(0, 12), eval: l.eval } : null);
  const res = await fetch(`${API}/api/coach/explain`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      fen_before: i.fenBefore, played_san: i.san, classification: i.classification,
      eval_before: i.evalBefore, eval_after: i.evalAfter,
      best_line: line(i.best), played_line: line(i.played),
      opening_name: i.openingName ?? null, is_player: i.isPlayer,
      habit: i.habit ? { p: i.habit.p, rank: i.habit.rank, top: i.habit.top.slice(0, 3) } : null,
    }),
  });
  if (!res.ok) {
    const detail = await res.json().then((d) => d.detail).catch(() => null);
    throw new Error(typeof detail === 'string' ? detail : 'Couldn’t get an explanation');
  }
  const { text } = (await res.json()) as { text: string };
  answers.set(key, text);
  return text;
}
