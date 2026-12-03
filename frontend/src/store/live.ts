'use client';

import { useEffect } from 'react';
import { create } from 'zustand';
import { streamLive } from '@/lib/api';
import { runLive } from '@/lib/engine/live';
import { liveEngine } from '@/lib/engine/engines';
import { canRunLocally, useEngineSettings } from '@/store/engine';
import type { TopLine } from '@/types';

interface LiveState {
  fen: string | null;
  depth: number | null;
  eval: number | null;
  lines: TopLine[];
  searching: boolean;
  /** The engine itself is still loading (the full build downloads ~99 MB the first time). */
  loadingEngine: boolean;
  error: string | null;
  /** Last eval from a search of depth ≥ 8 — survives position changes so the eval bar doesn't jump to 0. */
  stableEval: number | null;
}

/** Engine output for the one position currently on screen (one search at a time). */
export const useLive = create<LiveState>(() => ({
  fen: null, depth: null, eval: null, lines: [], searching: false, loadingEngine: false, error: null, stableEval: null,
}));

const DEBOUNCE_MS = 90;

/**
 * Drive live analysis for `fen`. Holding an arrow key scrolls through many positions; the
 * debounce means only the one you stop on starts a search, and aborting stops the previous
 * search immediately. Runs on this device's Stockfish; the server is the fallback.
 */
export function useLiveEngine(fen: string | null, { enabled = true, multipv = 3 } = {}) {
  const flavor = useEngineSettings((s) => s.flavor);
  useEffect(() => {
    if (!fen || !enabled) {
      useLive.setState({ fen: null, depth: null, eval: null, lines: [], searching: false, error: null });
      return;
    }
    useLive.setState({ fen, depth: null, eval: null, lines: [], searching: true, error: null });
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const onUpdate = (u: { depth: number; eval: number; lines: TopLine[]; done: boolean }) => {
        if (controller.signal.aborted) return;
        useLive.setState({
          depth: u.depth, eval: u.eval, lines: u.lines, searching: !u.done, loadingEngine: false,
          ...(u.depth >= 8 || u.done ? { stableEval: u.eval } : {}),
        });
      };
      const run = canRunLocally()
        ? (() => {
          const engine = liveEngine(flavor);
          if (!engine.loaded) useLive.setState({ loadingEngine: true });
          return runLive(fen, { flavor, signal: controller.signal, multipv, onUpdate })
            .catch(() => streamLive(fen, { signal: controller.signal, multipv, onUpdate }));
        })()
        : streamLive(fen, { signal: controller.signal, multipv, onUpdate });
      run
        .then(() => { if (!controller.signal.aborted) useLive.setState({ searching: false, loadingEngine: false }); })
        .catch((e) => {
          if (controller.signal.aborted) return;
          useLive.setState({ searching: false, loadingEngine: false, error: e instanceof Error ? e.message : 'Engine unavailable' });
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [fen, enabled, multipv, flavor]);
}
