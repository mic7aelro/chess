'use client';

/**
 * Keeps the Coach's record (lib/coachReport.ts) on this device: every finished review of one of your
 * games is summarized into localStorage, and summarized again when your model's habit tags arrive.
 */
import { useEffect } from 'react';
import { CHESSCOM_USER_KEY } from '@/lib/autoOpen';
import { userSide } from '@/lib/drills';
import { isHabit, type MoveHabit } from '@/lib/personal';
import { recordGames, summarize, type HabitTag } from '@/lib/coachReport';
import type { AnalysisResult } from '@/types';

export function habitTags(habits: (MoveHabit | null)[] | null): (HabitTag | null)[] | null {
  return habits ? habits.map((h) => (h ? { habit: isHabit(h), info: h } : null)) : null;
}

export const myUsername = () => (typeof localStorage === 'undefined' ? null : localStorage.getItem(CHESSCOM_USER_KEY)?.trim() || null);

/** Record the reviewed game on screen when it is yours. `done`: the review has finished. */
export function useCoachLog(result: AnalysisResult | null, done: boolean, reviewId: string | null, habits: (MoveHabit | null)[] | null) {
  useEffect(() => {
    if (!result || !done || !result.moves.length || result.moves.some((m) => !m.classification)) return;
    const side = userSide(result, myUsername());
    if (!side) return;
    try {
      recordGames([summarize(result, side, { habits: habitTags(habits), reviewId })]);
    } catch { /* a game that doesn't replay: nothing to learn from it */ }
  }, [result, done, reviewId, habits]);
}
