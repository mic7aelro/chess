'use client';

/**
 * The model of you (backend /api/personal, trained in ml/): for each of your moves in a reviewed game,
 * how likely you were to play it. A mistake your model expected is a habit (you'd do it again: worth
 * drilling); one it didn't expect is a slip (you usually know better).
 *
 * Only for games you played: you are the remembered chess.com username, and the game is blitz or rapid.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { Chess } from 'chess.js';
import { aiServers } from '@/lib/aiServer';
import { CHESSCOM_USER_KEY } from '@/lib/autoOpen';
import type { AnalysisResult } from '@/types';

export interface MoveHabit {
  /** Probability your model gave the move you played. */
  p: number;
  /** Where that move ranked among your model's choices (1 = its top pick). */
  rank: number;
  /** Your model's top choices, SAN. */
  top: { san: string; p: number }[];
}

/** Your model's top pick, or at least a 1-in-4 chance: you'd likely play it again. */
export const isHabit = (h: MoveHabit) => h.rank === 1 || h.p >= 0.25;

/** "180+2" → blitz, by chess.com's rule: base + 40 × increment, under 3 min bullet, under 10 min blitz. */
export function timeClassOf(timeControl: string | undefined): 'bullet' | 'blitz' | 'rapid' | null {
  if (!timeControl || timeControl.includes('/')) return null; // missing, or daily
  const [base, inc = '0'] = timeControl.split('+');
  const total = Number(base) + 40 * Number(inc);
  if (!Number.isFinite(total)) return null;
  return total < 180 ? 'bullet' : total < 600 ? 'blitz' : 'rapid';
}

interface State {
  /** The result these labels belong to (labels are per move index; null for the opponent's moves). */
  for: AnalysisResult | null;
  side: 'w' | 'b' | null;
  habits: (MoveHabit | null)[] | null;
  /** Players with no model on the server: don't ask again this session. */
  noModel: Set<string>;
}

export const usePersonal = create<State>(() => ({ for: null, side: null, habits: null, noModel: new Set() }));

function san(fen: string, uci: string) {
  try {
    return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
  } catch {
    return uci;
  }
}

async function load(result: AnalysisResult, signal: AbortSignal) {
  const user = localStorage.getItem(CHESSCOM_USER_KEY)?.trim().toLowerCase();
  const h = result.headers;
  if (!user || usePersonal.getState().noModel.has(user)) return;
  const side = h.White?.toLowerCase() === user ? 'w' : h.Black?.toLowerCase() === user ? 'b' : null;
  const tc = timeClassOf(h.TimeControl);
  if (!side || (tc !== 'blitz' && tc !== 'rapid')) return;
  const mine = Number(side === 'w' ? h.WhiteElo : h.BlackElo);
  const theirs = Number(side === 'w' ? h.BlackElo : h.WhiteElo);
  if (!mine || !theirs) return;

  const idx: number[] = [];
  const positions = result.moves.flatMap((m, i) => {
    const fen = i === 0 ? result.starting_fen : result.moves[i - 1].fen;
    if ((fen.split(' ')[1] === 'w') !== (side === 'w')) return [];
    idx.push(i);
    return [{ fen, move: m.uci, my_rating: mine, opp_rating: theirs, time_class: tc }];
  });
  if (!positions.length) return;

  // The desktop app asks the local server first (lib/aiServer.ts); a server that's down or has no model loaded is skipped.
  let res: Response | null = null;
  let noModel = true; // every server says this player has no model: don't ask again this session
  for (const base of aiServers()) {
    const r = await fetch(`${base}/api/personal/${encodeURIComponent(user)}/moves`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ positions }), signal,
    }).catch((e) => { if (signal.aborted) throw e; return null; });
    if (r?.ok) { res = r; break; }
    if (r?.status !== 404) noModel = false;
  }
  if (!res) {
    if (noModel) usePersonal.getState().noModel.add(user);
    return; // no server has a model for this player: no labels
  }
  const { results } = (await res.json()) as { results: { p_played: number; rank: number; top: { uci: string; p: number }[] }[] };
  const habits: (MoveHabit | null)[] = result.moves.map(() => null);
  results.forEach((r, k) => {
    const fen = positions[k].fen;
    habits[idx[k]] = { p: r.p_played, rank: r.rank, top: r.top.map((t) => ({ san: san(fen, t.uci), p: t.p })) };
  });
  usePersonal.setState({ for: result, side, habits });
}

/** Fetch your model's view of the game on screen once it is reviewed. */
export function useHabits(result: AnalysisResult | null, analysed: boolean) {
  useEffect(() => {
    if (!result || !analysed || usePersonal.getState().for === result) return;
    usePersonal.setState({ for: null, side: null, habits: null });
    const controller = new AbortController();
    load(result, controller.signal).catch(() => { /* offline or server down: no labels */ });
    return () => controller.abort();
  }, [result, analysed]);
}
