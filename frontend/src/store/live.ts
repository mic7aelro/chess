'use client';

import { useEffect } from 'react';
import { create } from 'zustand';
import { streamLive } from '@/lib/api';
import type { TopLine } from '@/types';

interface LiveState {
  fen: string | null;
  depth: number | null;
  eval: number | null;
  lines: TopLine[];
  searching: boolean;
  error: string | null;
  /** Last eval from a search of depth ≥ 8 — survives position changes so the eval bar doesn't jump to 0. */
  stableEval: number | null;
}

/** Engine output for the one position currently on screen (the server runs one search at a time). */
export const useLive = create<LiveState>(() => ({
  fen: null, depth: null, eval: null, lines: [], searching: false, error: null, stableEval: null,
}));

const DEBOUNCE_MS = 90;

/**
 * Drive live analysis for `fen`. Holding an arrow key scrolls through many positions; the
 * debounce means only the one you stop on starts a search, and aborting the fetch makes the
 * server stop the previous search immediately.
 */
export function useLiveEngine(fen: string | null, { enabled = true, multipv = 3 } = {}) {
  useEffect(() => {
    if (!fen || !enabled) {
      useLive.setState({ fen: null, depth: null, eval: null, lines: [], searching: false, error: null });
      return;
    }
    useLive.setState({ fen, depth: null, eval: null, lines: [], searching: true, error: null });
    const controller = new AbortController();
    const timer = setTimeout(() => {
      streamLive(fen, {
        signal: controller.signal,
        multipv,
        onUpdate: (u) => {
          if (controller.signal.aborted) return;
          useLive.setState({
            depth: u.depth, eval: u.eval, lines: u.lines, searching: !u.done,
            ...(u.depth >= 8 || u.done ? { stableEval: u.eval } : {}),
          });
        },
      })
        .then(() => { if (!controller.signal.aborted) useLive.setState({ searching: false }); })
        .catch((e) => {
          if (controller.signal.aborted) return;
          useLive.setState({ searching: false, error: e instanceof Error ? e.message : 'Engine unavailable' });
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [fen, enabled, multipv]);
}
