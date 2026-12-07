'use client';

import { create } from 'zustand';
import { fetchBestMove } from '@/lib/api';
import { bestMove } from '@/lib/engine/live';
import { styleMove } from '@/lib/engine/style';
import { STYLE_BOTS, type StyleId } from '@/lib/styleBots';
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

/** Who you play: plain Stockfish at a strength level, or a style bot (lib/styleBots.ts). */
export type Opponent = 'stockfish' | StyleId;

export function opponentName(opponent: Opponent, level: number) {
  return opponent === 'stockfish' ? `Stockfish · ${LEVELS[level].label}` : `${STYLE_BOTS[opponent].name} · ${LEVELS[level].label}`;
}

/** A position to start from instead of the initial one (the trainer's opening lines). */
export interface StartPosition { fen: string; name: string }

interface PlayState {
  phase: Phase;
  color: 'white' | 'black';
  level: number;          // index into LEVELS
  opponent: Opponent;
  start: StartPosition | null;
  /** What the style bot's last move was about ("sacrifice", "pawn storm"…), shown under the board. */
  botTags: { ply: number; tags: string[] } | null;
  frames: Frame[];
  idx: number;            // viewed frame, -1 = start position
  thinking: boolean;
  outcome: string | null;
  showEval: boolean;
  error: string | null;

  setColor: (c: 'white' | 'black') => void;
  setLevel: (i: number) => void;
  setOpponent: (o: Opponent) => void;
  setStart: (p: StartPosition | null) => void;
  /** Set up a game from `start` against `opponent` and begin it at once. */
  spar: (o: { start: StartPosition | null; color: 'white' | 'black'; opponent: Opponent; level?: number }) => void;
  toggleEval: () => void;
  begin: () => void;
  move: (from: string, to: string) => boolean;
  view: (idx: number) => void;
  resign: () => void;
  reset: () => void;
  pgn: () => string;
}

let engineAbort: AbortController | null = null;

function fenAt(frames: Frame[], idx: number, start: StartPosition | null) {
  return idx < 0 ? (start?.fen ?? START_FEN) : frames[idx].fen;
}

export const usePlay = create<PlayState>((set, get) => {
  async function engineReply() {
    const { frames, level, opponent, start } = get();
    engineAbort?.abort();
    const controller = new AbortController();
    engineAbort = controller;
    set({ thinking: true, error: null });
    try {
      const fen = fenAt(frames, frames.length - 1, start);
      const skill = LEVELS[level].skill;
      const fallback = () => fetchBestMove(fen, skill, controller.signal); // server Stockfish: no styles there
      let tags: string[] = [];
      const data = !canRunLocally()
        ? await fallback()
        : opponent === 'stockfish'
          ? await bestMove(fen, skill, engineFlavor(), controller.signal)
            .catch((e) => { if (controller.signal.aborted) throw e; return fallback(); })
          : await styleMove(fen, STYLE_BOTS[opponent], level, engineFlavor(), controller.signal)
            .then((r) => { tags = r.tags; return r; })
            .catch((e) => {
              if (controller.signal.aborted) throw e;
              console.warn('Style bot failed, falling back to server Stockfish', e);
              return fallback();
            });
      if (controller.signal.aborted || !data.from_sq || !data.to_sq) return;
      await new Promise((r) => setTimeout(r, 250)); // let the player's move land first
      if (controller.signal.aborted) return;
      const m = tryMove(fen, data.from_sq, data.to_sq);
      if (!m) return;
      const next = [...get().frames, m];
      const outcome = gameOverReason(m.fen);
      set({
        frames: next, idx: next.length - 1, botTags: tags.length ? { ply: next.length - 1, tags } : null,
        ...(outcome ? { phase: 'over', outcome } : {}),
      });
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
    opponent: 'stockfish',
    start: null,
    botTags: null,
    frames: [],
    idx: -1,
    thinking: false,
    outcome: null,
    showEval: false,
    error: null,

    setColor: (color) => set({ color }),
    setLevel: (level) => set({ level }),
    setOpponent: (opponent) => set({ opponent }),
    setStart: (start) => set({ start }),
    spar: ({ start, color, opponent, level }) => {
      set({ start, color, opponent, ...(level != null ? { level } : {}) });
      get().begin();
    },
    toggleEval: () => set((s) => ({ showEval: !s.showEval })),

    begin: () => {
      engineAbort?.abort();
      set({ phase: 'playing', frames: [], idx: -1, outcome: null, thinking: false, error: null, botTags: null });
      const { color, start } = get();
      const whiteTurn = (start?.fen ?? START_FEN).split(' ')[1] === 'w';
      if (whiteTurn !== (color === 'white')) engineReply();
    },

    move: (from, to) => {
      const { phase, thinking, frames, idx, color, start } = get();
      if (phase !== 'playing' || thinking || idx !== frames.length - 1) return false;
      const fen = fenAt(frames, idx, start);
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
      set({ phase: 'setup', frames: [], idx: -1, outcome: null, thinking: false, error: null, botTags: null });
    },

    pgn: () => {
      const { frames, color, level, opponent, start } = get();
      const engine = opponentName(opponent, level);
      return buildPgn(start?.fen ?? START_FEN, frames.map((f) => f.san), {
        White: color === 'white' ? 'You' : engine,
        Black: color === 'black' ? 'You' : engine,
        ...(start ? { Opening: start.name } : {}),
      });
    },
  };
});

export function playFen(s: Pick<PlayState, 'frames' | 'idx' | 'start'>) {
  return fenAt(s.frames, s.idx, s.start);
}
