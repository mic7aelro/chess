'use client';

/**
 * Solving one puzzle on the board: your move is checked against the solution (any mate counts when
 * the solution mates), the opponent's reply follows by itself, and the puzzle ends solved or failed.
 * Shared by the attack drills (a wrong move: look again) and the puzzle ladder (a wrong move: missed).
 * While the opponent's reply is on its way you can premove: the move is queued and played the moment
 * the reply lands, judged like any other move.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { acceptsMove, type Drill } from './drills';

export interface Step { fen: string; san: string; from: string; to: string }
export type SolveStatus = 'idle' | 'solving' | 'checking' | 'solved' | 'failed';
export interface Feedback { ok: boolean; text: string }
export interface SquarePair { from: string; to: string }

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

/** How long the opponent's reply takes: long enough to premove your next move. */
export const REPLY_DELAY = 600;

export function usePuzzleSolver({ onWrong, alsoWorks, onDone, replyDelay = REPLY_DELAY }: Options) {
  const [drill, setDrill] = useState<Drill | null>(null);
  const [path, setPath] = useState<Step[]>([]);
  const [idx, setIdx] = useState(0);                 // next solution move to find
  const [status, setStatus] = useState<SolveStatus>('idle');
  const [missedOnce, setMissedOnce] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [replying, setReplying] = useState(false);   // the opponent's reply is on its way: premoves allowed
  const [premove, setPremove] = useState<SquarePair | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abort = useRef<AbortController | null>(null);
  const missed = useRef(false);                       // missedOnce, for the reply timer
  const queued = useRef<SquarePair | null>(null);     // premove, for the reply timer
  const replyPending = useRef(false);                 // replying, without waiting for a render
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; });
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); abort.current?.abort(); }, []);

  const fen = path.length ? path[path.length - 1].fen : drill?.fen ?? '';
  const last: SquarePair | null = path[path.length - 1] ?? drill?.lastMove ?? null;
  // The position as last rendered, for a premove that arrives late (see queuePremove).
  const live = useRef({ drill, fen, idx, status });
  useEffect(() => { live.current = { drill, fen, idx, status }; });

  const setQueued = useCallback((p: SquarePair | null) => { queued.current = p; setPremove(p); }, []);
  const markMissed = () => { missed.current = true; setMissedOnce(true); };

  const stop = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    abort.current?.abort();
    replyPending.current = false;
    setReplying(false);
    setQueued(null);
  }, [setQueued]);

  const begin = useCallback((d: Drill) => {
    stop();
    setDrill(d);
    setPath([]);
    setIdx(0);
    missed.current = false;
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

  /** The rest of the solution from `from`, played out. */
  function rest(d: Drill, from: string, at: number): Step[] {
    const steps: Step[] = [];
    let f = from;
    for (const u of d.solution.slice(at)) {
      const s = playUci(f, u);
      if (!s) break;
      steps.push(s);
      f = s.fen;
    }
    return steps;
  }

  function accept(d: Drill, step: Step, at: number, note?: string) {
    setPath((p) => [...p, step]);
    if (at + 1 >= d.solution.length) {
      setFeedback({ ok: true, text: note ?? (missed.current ? 'Got it, on the second try.' : 'Correct!') });
      finish(d, true, !missed.current);
      return;
    }
    // The opponent's reply from the puzzle, then your next move (or the premove you queued meanwhile).
    setFeedback({ ok: true, text: note ?? 'Good. Keep going.' });
    setStatus('checking');
    replyPending.current = true;
    setReplying(true);
    timer.current = setTimeout(() => {
      replyPending.current = false;
      setReplying(false);
      const reply = playUci(step.fen, d.solution[at + 1]);
      if (reply) setPath((p) => [...p, reply]);
      setIdx(at + 2);
      if (at + 2 >= d.solution.length) { setFeedback({ ok: true, text: 'Correct!' }); finish(d, true, !missed.current); return; }
      setStatus('solving');
      const pre = queued.current;
      setQueued(null);
      if (pre && reply) attempt(d, reply.fen, at + 2, pre.from, pre.to);
    }, replyDelay);
  }

  function wrong(d: Drill, at: string, i: number) {
    markMissed();
    if (onWrong === 'retry') {
      setFeedback({ ok: false, text: 'Not this one. Look again.' });
      setStatus('solving');
      return;
    }
    const best = playUci(at, d.solution[i]);
    if (best) setPath((p) => [...p, best]);
    setFeedback({ ok: false, text: best ? `Missed. The move was ${best.san}.` : 'Missed.' });
    finish(d, false, false);
  }

  /** Your move `from`–`to` in position `at`, where solution move `i` is due. True when it stays on the board. */
  function attempt(d: Drill, at: string, i: number, from: string, to: string): boolean {
    const step = playUci(at, `${from}${to}`);
    if (!step) return false;
    const uci = new Chess(at).move({ from, to, promotion: 'q' }).lan;
    if (acceptsMove(at, d.solution[i], uci)) { accept(d, step, i); return true; }
    const controller = new AbortController();
    const check = i === 0 ? alsoWorks?.(d, uci, controller.signal) : null;
    if (check) {
      abort.current?.abort();
      abort.current = controller;
      setStatus('checking');
      setFeedback(null);
      check
        .then((ok) => {
          if (controller.signal.aborted) return;
          if (ok) accept(d, step, 0, `That works too. The engine’s move was ${d.line?.[0] ?? playUci(at, d.solution[0])?.san}.`);
          else wrong(d, at, i);
        })
        .catch(() => { if (!controller.signal.aborted) wrong(d, at, i); });
      return false;
    }
    wrong(d, at, i);
    return false;
  }

  function onMove(from: string, to: string): boolean {
    if (!drill || status !== 'solving') return false;
    return attempt(drill, fen, idx, from, to);
  }

  /**
   * Queue a move to play as soon as the opponent's reply lands (null: cancel). A drag that began
   * before the reply and ends after it still arrives here (the board keeps the handler it started
   * with): then the reply is already on the board, so the move is played at once.
   */
  function queuePremove(p: SquarePair | null) {
    if (!p) { setQueued(null); return; }
    if (replyPending.current) { setQueued(p); return; }
    const l = live.current;
    if (l.drill && l.status === 'solving') attempt(l.drill, l.fen, l.idx, p.from, p.to);
  }

  /** Give up: play out the solution. */
  function reveal(text = 'Here’s the solution.') {
    if (!drill) return;
    stop();
    setPath((p) => [...p, ...rest(drill, fen, idx)]);
    markMissed();
    setFeedback({ ok: false, text });
    finish(drill, false, false);
  }

  /** Your colour in this puzzle. */
  const side = drill ? (drill.fen.split(' ')[1] as 'w' | 'b') : null;

  /** For the board's `premove` prop: only while the opponent's reply is on its way. */
  const boardPremove = replying && side ? { side, queued: premove, onQueue: queuePremove } : null;

  return { drill, path, fen, last, status, feedback, missedOnce, replying, premove, side, boardPremove, begin, clear, stop, onMove, queuePremove, reveal };
}
