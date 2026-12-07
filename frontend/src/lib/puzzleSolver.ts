'use client';

/**
 * Solving one puzzle on the board: your move is checked against the solution (any mate counts when
 * the solution mates), the opponent's reply follows by itself, and the puzzle ends solved or failed.
 * Shared by the attack drills (a wrong move: look again) and the puzzle ladder (a wrong move: missed).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { acceptsMove, type Drill } from './drills';

export interface Step { fen: string; san: string; from: string; to: string }
export type SolveStatus = 'idle' | 'solving' | 'checking' | 'solved' | 'failed';
export interface Feedback { ok: boolean; text: string }

/** Play a UCI move; null when it isn't legal. */
export function playUci(fen: string, uci: string): Step | null {
  try {
    const c = new Chess(fen);
    const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] ?? 'q' });
    return { fen: c.fen(), san: m.san, from: m.from, to: m.to };
  } catch {
    return null;
  }
}

interface Options {
  /** 'retry': a wrong move is taken back and you look again. 'fail': it ends the puzzle. */
  onWrong: 'retry' | 'fail';
  /** Asked before a wrong first move is turned down (game drills: is it just as good?). */
  alsoWorks?: (drill: Drill, uci: string, signal: AbortSignal) => Promise<boolean> | null;
  /** Called once per puzzle: solved, and whether it was solved without a miss. */
  onDone?: (drill: Drill, solved: boolean, clean: boolean) => void;
  replyDelay?: number;
}

export function usePuzzleSolver({ onWrong, alsoWorks, onDone, replyDelay = 450 }: Options) {
  const [drill, setDrill] = useState<Drill | null>(null);
  const [path, setPath] = useState<Step[]>([]);
  const [idx, setIdx] = useState(0);                 // next solution move to find
  const [status, setStatus] = useState<SolveStatus>('idle');
  const [missedOnce, setMissedOnce] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abort = useRef<AbortController | null>(null);
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; });
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); abort.current?.abort(); }, []);

  const fen = path.length ? path[path.length - 1].fen : drill?.fen ?? '';
  const last: { from: string; to: string } | null = path[path.length - 1] ?? drill?.lastMove ?? null;

  const stop = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    abort.current?.abort();
  }, []);

  const begin = useCallback((d: Drill) => {
    stop();
    setDrill(d);
    setPath([]);
    setIdx(0);
    setMissedOnce(false);
    setFeedback(null);
    setStatus('solving');
  }, [stop]);

  const clear = useCallback(() => {
    stop();
    setDrill(null);
    setPath([]);
    setIdx(0);
    setFeedback(null);
    setStatus('idle');
  }, [stop]);

  function finish(d: Drill, solved: boolean, clean: boolean) {
    setStatus(solved ? 'solved' : 'failed');
    done.current?.(d, solved, clean);
  }

  /** The rest of the solution from where the board is, played out. */
  function rest(from: string, at: number): Step[] {
    if (!drill) return [];
    const steps: Step[] = [];
    let f = from;
    for (const u of drill.solution.slice(at)) {
      const s = playUci(f, u);
      if (!s) break;
      steps.push(s);
      f = s.fen;
    }
    return steps;
  }

  function accept(step: Step, at: number, note?: string) {
    if (!drill) return;
    const d = drill;
    setPath((p) => [...p, step]);
    if (at + 1 >= d.solution.length) {
      setFeedback({ ok: true, text: note ?? (missedOnce ? 'Got it, on the second try.' : 'Correct!') });
      finish(d, true, !missedOnce);
      return;
    }
    // The opponent's reply from the puzzle, then your next move.
    setFeedback({ ok: true, text: note ?? 'Good. Keep going.' });
    setStatus('checking');
    timer.current = setTimeout(() => {
      const reply = playUci(step.fen, d.solution[at + 1]);
      if (reply) setPath((p) => [...p, reply]);
      setIdx(at + 2);
      if (at + 2 >= d.solution.length) { setFeedback({ ok: true, text: 'Correct!' }); finish(d, true, !missedOnce); }
      else setStatus('solving');
    }, replyDelay);
  }

  function wrong() {
    if (!drill) return;
    if (onWrong === 'retry') {
      setMissedOnce(true);
      setFeedback({ ok: false, text: 'Not this one. Look again.' });
      setStatus('solving');
      return;
    }
    const best = playUci(fen, drill.solution[idx]);
    if (best) setPath((p) => [...p, best]);
    setMissedOnce(true);
    setFeedback({ ok: false, text: best ? `Missed. The move was ${best.san}.` : 'Missed.' });
    finish(drill, false, false);
  }

  function onMove(from: string, to: string): boolean {
    if (!drill || status !== 'solving') return false;
    const step = playUci(fen, `${from}${to}`);
    if (!step) return false;
    const uci = new Chess(fen).move({ from, to, promotion: 'q' }).lan;
    if (acceptsMove(fen, drill.solution[idx], uci)) { accept(step, idx); return true; }
    const controller = new AbortController();
    const check = idx === 0 ? alsoWorks?.(drill, uci, controller.signal) : null;
    if (check) {
      abort.current?.abort();
      abort.current = controller;
      setStatus('checking');
      setFeedback(null);
      check
        .then((ok) => {
          if (controller.signal.aborted) return;
          if (ok) accept(step, 0, `That works too. The engine’s move was ${drill.line?.[0] ?? playUci(fen, drill.solution[0])?.san}.`);
          else wrong();
        })
        .catch(() => { if (!controller.signal.aborted) wrong(); });
      return false;
    }
    wrong();
    return false;
  }

  /** Give up: play out the solution. */
  function reveal(text = 'Here’s the solution.') {
    if (!drill) return;
    stop();
    setPath((p) => [...p, ...rest(fen, idx)]);
    setMissedOnce(true);
    setFeedback({ ok: false, text });
    finish(drill, false, false);
  }

  return { drill, path, fen, last, status, feedback, missedOnce, begin, clear, stop, onMove, reveal };
}
