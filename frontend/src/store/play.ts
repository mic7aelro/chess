'use client';

import { create } from 'zustand';
import { fetchBestMove } from '@/lib/api';
import { bestMove } from '@/lib/engine/live';
import { canRunLocally, engineFlavor } from '@/store/engine';
import { START_FEN, buildPgn, gameOverReason, tryMove } from '@/lib/chess';
import type { Frame } from './review';

export const LEVELS = [
  { label: 'Easy', elo: '~200', skill: 0 },
  { label: 'Medium', elo: '~1000', skill: 5 },
  { label: 'Hard', elo: '~1500', skill: 11 },
  { label: 'Expert', elo: '~2000', skill: 16 },
  { label: 'Max', elo: 'full strength', skill: 20 },
] as const;

type Phase = 'setup' | 'playing' | 'over';

interface PlayState {
  phase: Phase;
  color: 'white' | 'black';
  level: number;          // index into LEVELS
  frames: Frame[];
  idx: number;            // viewed frame, -1 = start position
  thinking: boolean;
  outcome: string | null;
  showEval: boolean;
  error: string | null;

  setColor: (c: 'white' | 'black') => void;
  setLevel: (i: number) => void;
  toggleEval: () => void;
  start: () => void;
  move: (from: string, to: string) => boolean;
  view: (idx: number) => void;
  resign: () => void;
  reset: () => void;
  pgn: () => string;
}

let engineAbort: AbortController | null = null;

function fenAt(frames: Frame[], idx: number) {
  return idx < 0 ? START_FEN : frames[idx].fen;
}

export const usePlay = create<PlayState>((set, get) => {
  async function engineReply() {
    const { frames, level } = get();
    engineAbort?.abort();
    const controller = new AbortController();
    engineAbort = controller;
    set({ thinking: true, error: null });
    try {
      const fen = fenAt(frames, frames.length - 1);
      const skill = LEVELS[level].skill;
      const data = canRunLocally()
        ? await bestMove(fen, skill, engineFlavor(), controller.signal)
          .catch((e) => { if (controller.signal.aborted) throw e; return fetchBestMove(fen, skill, controller.signal); })
        : await fetchBestMove(fen, skill, controller.signal);
      if (controller.signal.aborted || !data.from_sq || !data.to_sq) return;
      await new Promise((r) => setTimeout(r, 250)); // let the player's move land first
      if (controller.signal.aborted) return;
      const m = tryMove(fen, data.from_sq, data.to_sq);
      if (!m) return;
      const next = [...get().frames, m];
      const outcome = gameOverReason(m.fen);
      set({ frames: next, idx: next.length - 1, ...(outcome ? { phase: 'over', outcome } : {}) });
    } catch (e) {
      if (!controller.signal.aborted) set({ error: e instanceof Error ? e.message : 'Engine move failed' });
    } finally {
      if (engineAbort === controller) {
        engineAbort = null;
        set({ thinking: false });
      }
    }
  }

  return {
    phase: 'setup',
    color: 'white',
    level: 1,
    frames: [],
    idx: -1,
    thinking: false,
    outcome: null,
    showEval: false,
    error: null,

    setColor: (color) => set({ color }),
    setLevel: (level) => set({ level }),
    toggleEval: () => set((s) => ({ showEval: !s.showEval })),

    start: () => {
      engineAbort?.abort();
      set({ phase: 'playing', frames: [], idx: -1, outcome: null, thinking: false, error: null });
      if (get().color === 'black') engineReply();
    },

    move: (from, to) => {
      const { phase, thinking, frames, idx, color } = get();
      if (phase !== 'playing' || thinking || idx !== frames.length - 1) return false;
      const fen = fenAt(frames, idx);
      const whiteTurn = fen.split(' ')[1] === 'w';
      if (whiteTurn !== (color === 'white')) return false;
      const m = tryMove(fen, from, to);
      if (!m) return false;
      const next = [...frames, m];
      const outcome = gameOverReason(m.fen);
      set({ frames: next, idx: next.length - 1, ...(outcome ? { phase: 'over', outcome } : {}) });
      if (!outcome) engineReply();
      return true;
    },

    view: (idx) => set((s) => ({ idx: Math.max(-1, Math.min(s.frames.length - 1, idx)) })),

    resign: () => {
      engineAbort?.abort();
      set({ phase: 'over', outcome: 'You resigned', thinking: false });
    },

    reset: () => {
      engineAbort?.abort();
      set({ phase: 'setup', frames: [], idx: -1, outcome: null, thinking: false, error: null });
    },

    pgn: () => {
      const { frames, color, level } = get();
      const engine = `Stockfish (${LEVELS[level].label})`;
      return buildPgn(START_FEN, frames.map((f) => f.san), {
        White: color === 'white' ? 'You' : engine,
        Black: color === 'black' ? 'You' : engine,
      });
    },
  };
});

export function playFen(s: Pick<PlayState, 'frames' | 'idx'>) {
  return fenAt(s.frames, s.idx);
}
