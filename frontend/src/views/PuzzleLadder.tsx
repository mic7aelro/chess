'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, ExternalLink, Eye, Flag, Heart, Lightbulb, Loader2, Play, RotateCcw, Trophy, X } from 'lucide-react';
import { BoardArea } from '@/components/BoardArea';
import { PanelHeader } from '@/components/PanelHeader';
import { Workspace } from '@/components/Workspace';
import { useToast } from '@/components/Toast';
import { addDrills, loadDeck, saveDeck, type Drill } from '@/lib/drills';
import { BUSY_MESSAGE, LADDER_LIVES, Ladder, LichessBusy, addRun, lichessBusyUntil, loadRuns, saveRuns, type LadderRun } from '@/lib/lichessPuzzles';
import { usePuzzleSolver } from '@/lib/puzzleSolver';
import { START_FEN } from '@/lib/chess';

export const LADDER_NAME = 'Puzzle Ladder';

type Phase = 'ready' | 'running' | 'over' | 'replay';

interface Over { run: LadderRun; rank: number; best: boolean; misses: Drill[]; solved: number }

const toMove = (fen: string) => (fen.split(' ')[1] === 'w' ? 'White' : 'Black');

function dateLabel(at: number) {
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export function PuzzleLadder({ switcher }: { switcher: React.ReactNode }) {
  const { toast } = useToast();
  const [phase, setPhase] = useState<Phase>('ready');
  const [loading, setLoading] = useState(false);
  const [score, setScore] = useState(0);
  const [top, setTop] = useState(0);              // hardest puzzle solved this run
  const [misses, setMisses] = useState<Drill[]>([]);
  const [rung, setRung] = useState(0);            // puzzles started this run
  const [runs, setRuns] = useState<LadderRun[]>([]);
  const [over, setOver] = useState<Over | null>(null);
  const [waitUntil, setWaitUntil] = useState(0);  // Lichess asked us to wait (429) until then
  const [now, setNow] = useState(0);
  const ladder = useRef<Ladder | null>(null);
  const abort = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tally = useRef({ score, top, misses });   // for callbacks that fire after a timeout
  useEffect(() => { tally.current = { score, top, misses }; }, [score, top, misses]);

  // localStorage: after mount (the page is prerendered).
  useEffect(() => {
    setRuns(loadRuns());
    setWaitUntil(lichessBusyUntil());
  }, []);
  useEffect(() => () => { abort.current?.abort(); if (timer.current) clearTimeout(timer.current); }, []);
  // Count down while Lichess asks us to wait.
  useEffect(() => {
    if (!waitUntil) return;
    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= waitUntil) setWaitUntil(0);
    }, 1000);
    return () => clearInterval(id);
  }, [waitUntil]);
  const waitSecs = waitUntil ? Math.max(1, Math.ceil((waitUntil - (now || Date.now())) / 1000)) : 0;

  const solver = usePuzzleSolver({
    onWrong: phase === 'replay' ? 'retry' : 'fail',
    replyDelay: phase === 'replay' ? 450 : 300,
    onDone: (d, solved) => {
      if (phase !== 'running') return;
      if (solved) {
        setScore((s) => s + 1);
        setTop((t) => Math.max(t, d.rating ?? 0));
        timer.current = setTimeout(advance, 450);
        return;
      }
      const missed = [...misses, d];
      setMisses(missed);
      timer.current = setTimeout(() => (missed.length >= LADDER_LIVES ? finish(score, top, missed) : advance()), 1400);
    },
  });
  const { drill, fen, last, status, feedback, begin, onMove } = solver;

  async function advance() {
    const l = ladder.current, signal = abort.current?.signal;
    if (!l || signal?.aborted) return;
    setLoading(true);
    try {
      const d = await l.next(signal);
      if (signal?.aborted) return;
      setWaitUntil(0);
      setRung((r) => r + 1);
      begin(d);
    } catch (e) {
      if (signal?.aborted) return;
      const t = tally.current;
      const started = t.score > 0 || t.misses.length > 0;
      if (e instanceof LichessBusy) {
        setWaitUntil(e.until);
        setNow(Date.now());
        if (!started) { setPhase('ready'); toast(BUSY_MESSAGE, 'error'); return; }
        // Mid-run: wait as Lichess asks, then carry on. The run isn't lost.
        timer.current = setTimeout(advance, Math.max(1000, e.until - Date.now() + 500));
        return;
      }
      if (!started) {
        // Nothing played yet: back to the start, nothing to save.
        setPhase('ready');
        toast('Couldn’t get puzzles from Lichess', 'error');
        return;
      }
      toast(t.score ? 'Lichess stopped sending puzzles. Your run is saved.' : 'Lichess stopped sending puzzles', 'error');
      finishNow();
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }

  function start() {
    abort.current?.abort();
    if (timer.current) clearTimeout(timer.current);
    abort.current = new AbortController();
    ladder.current = new Ladder();
    setScore(0);
    setTop(0);
    setMisses([]);
    setRung(0);
    setOver(null);
    solver.clear();
    setPhase('running');
    void advance();
  }

  function finish(finalScore: number, finalTop: number, missed: Drill[]) {
    abort.current?.abort();
    if (timer.current) clearTimeout(timer.current);
    setLoading(false);
    const run = { score: finalScore, top: finalTop, at: Date.now() };
    const prevBest = runs[0]?.score ?? 0;
    const placed = addRun(runs, run);
    if (finalScore > 0) { saveRuns(placed.runs); setRuns(placed.runs); }
    // Missed puzzles come back in the attack drills, on its spaced-repetition schedule.
    if (missed.length) saveDeck(addDrills(loadDeck(), missed));
    setOver({ run, rank: finalScore > 0 ? placed.rank : 0, best: finalScore > 0 && finalScore > prevBest, misses: missed, solved: finalScore });
    solver.clear();
    setPhase('over');
  }

  /** End the run where it stands (the puzzle on the board doesn't count). */
  function finishNow() {
    const t = tally.current;
    finish(t.score, t.top, t.misses);
  }

  function replay(d: Drill) {
    setPhase('replay');
    begin(d);
  }

  function backToSummary() {
    solver.clear();
    setPhase('over');
  }

  const running = phase === 'running';
  const orientation = drill && toMove(drill.fen) === 'Black' ? 'black' : 'white';
  const done = status === 'solved' || status === 'failed';
  const lives = LADDER_LIVES - misses.length;

  const board = (
    <BoardArea
      fen={drill ? fen : START_FEN}
      orientation={orientation}
      lastMove={last ? { from: last.from, to: last.to } : null}
      onMove={onMove}
      premove={solver.boardPremove}
      animate
      showEval={false}
      top={{ name: drill ? (orientation === 'black' ? 'White' : 'Black') : '' }}
      bottom={{ name: 'You', active: status === 'solving' }}
      interactive={status === 'solving'}
      footer={drill ? (
        <span className="text-fg-1">
          {phase === 'replay' ? drill.title : `Puzzle ${rung}`}
          {(done || phase === 'replay') && drill.rating ? ` · ${drill.rating}` : ''}
        </span>
      ) : null}
    />
  );

  const feedbackLine = feedback && (
    <p key={feedback.text + fen} className="card card-tone fade-up flex items-center gap-2 px-3 py-2 text-[13px] text-fg-0"
      style={{ '--tone': feedback.ok ? 'var(--pos)' : 'var(--neg)' } as React.CSSProperties}>
      {feedback.ok ? <Check size={15} className="shrink-0 text-pos" /> : <X size={15} className="shrink-0 text-neg" />} {feedback.text}
    </p>
  );

  const leaderboard = (
    <section className="card flex flex-col gap-1.5 p-3">
      <span className="label flex items-center gap-1.5"><Trophy size={12} /> Best runs on this device</span>
      {runs.length ? (
        <ol className="flex flex-col">
          {runs.map((r, i) => (
            <li key={r.at} aria-current={over?.run.at === r.at}
              className="flex items-baseline gap-3 rounded-[var(--r-sm)] px-1.5 py-1 text-[12.5px] text-fg-1 aria-[current=true]:bg-bg-3 aria-[current=true]:text-fg-0">
              <span className="tnum w-4 text-right text-fg-3">{i + 1}</span>
              <span className="tnum w-8 font-semibold text-fg-0">{r.score}</span>
              <span className="flex-1 text-fg-2">{r.top ? `up to ${r.top}` : ''}</span>
              <span className="text-fg-3">{dateLabel(r.at)}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-[12.5px] text-fg-3">No runs yet.</p>
      )}
    </section>
  );

  const panel = (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title={LADDER_NAME} />
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        {switcher}

        {phase === 'ready' && (
          <>
            <section className="card flex flex-col gap-2.5 p-3">
              <h2 className="text-[15px] font-semibold text-fg-0">Climb as far as you can</h2>
              <p className="text-[13px] leading-relaxed text-fg-1">
                Lichess puzzles, one after another, each a little harder: from about 700 up past 2000. One wrong move and the puzzle is missed. Three misses end the run. Puzzles you miss come back later in Attack drills.
              </p>
              <button type="button" className="btn btn-primary btn-lg w-full" onClick={start} disabled={waitUntil > 0}><Play size={15} /> Start a run</button>
              {waitUntil > 0 && (
                <p className="text-[12.5px] leading-relaxed text-fg-2">Lichess is limiting puzzle requests from this network. You can start in {waitSecs} s.</p>
              )}
            </section>
            {leaderboard}
          </>
        )}

        {running && (
          <>
            <section className="card grid grid-cols-2 divide-x divide-[var(--line)]">
              <div className="px-3 py-2.5">
                <p className="label">Solved</p>
                <p className="tnum mt-1 text-[28px] font-semibold leading-none text-fg-0">{score}</p>
              </div>
              <div className="px-3 py-2.5">
                <p className="label">Lives</p>
                <p className="mt-2 flex gap-1.5" aria-label={`${lives} of ${LADDER_LIVES} lives left`}>
                  {Array.from({ length: LADDER_LIVES }, (_, i) => (
                    <Heart key={i} size={20} className={i < lives ? 'fill-[var(--neg)] text-neg' : 'text-fg-3'} />
                  ))}
                </p>
              </div>
            </section>
            <section className="card flex flex-col gap-2.5 p-3">
              {loading && !drill ? (
                <p className="flex items-center gap-2 text-[13px] text-fg-2"><Loader2 size={14} className="animate-spin" /> Getting puzzles from Lichess…</p>
              ) : drill && (
                <p className="text-[13.5px] font-semibold text-fg-0">{toMove(drill.fen)} to move: find the best move.</p>
              )}
              {feedbackLine}
              {done && drill && drill.tags.length > 0 && (
                <p className="flex items-center gap-1.5 text-[12.5px] text-fg-1"><Lightbulb size={13} className="shrink-0 text-fg-2" /> {drill.tags.join(', ')}</p>
              )}
              {waitUntil > 0 && (
                <p className="flex items-center gap-2 text-[12.5px] text-fg-2"><Loader2 size={12} className="animate-spin" /> Lichess asked us to wait. Next puzzle in {waitSecs} s; your run carries on.</p>
              )}
              {loading && drill && done && <p className="flex items-center gap-2 text-[12px] text-fg-3"><Loader2 size={12} className="animate-spin" /> Next puzzle…</p>}
              <button type="button" className="btn btn-ghost btn-sm self-start" onClick={finishNow}><Flag size={13} /> End run</button>
            </section>
          </>
        )}

        {phase === 'over' && over && (
          <>
            <section className="card flex flex-col gap-3 p-3">
              <div>
                <p className="label">Run over</p>
                <p className="mt-1 flex items-baseline gap-2">
                  <span className="tnum text-[32px] font-semibold leading-none text-fg-0">{over.run.score}</span>
                  <span className="text-[13px] text-fg-1">{over.run.score === 1 ? 'puzzle' : 'puzzles'} solved{over.run.top ? `, up to ${over.run.top}` : ''}</span>
                </p>
                {over.best ? (
                  <p className="mt-1.5 flex items-center gap-1.5 text-[13px] font-semibold text-pos"><Trophy size={14} /> New best!</p>
                ) : over.rank > 0 ? (
                  <p className="mt-1.5 text-[12.5px] text-fg-2">Number {over.rank} on your board.</p>
                ) : null}
              </div>
              <button type="button" className="btn btn-primary w-full" onClick={start}><RotateCcw size={15} /> Play again</button>
            </section>

            {over.misses.length > 0 && (
              <section className="card flex flex-col gap-1.5 p-3">
                <span className="label">Missed: tap one to try it again</span>
                {over.misses.map((d) => (
                  <button key={d.id} type="button" onClick={() => replay(d)}
                    className="flex items-center justify-between gap-2 rounded-[var(--r-sm)] px-2 py-1.5 text-left text-[12.5px] text-fg-1 transition-colors hover:bg-bg-3 hover:text-fg-0">
                    <span className="min-w-0 truncate">{d.tags.length ? d.tags.slice(0, 3).join(', ') : d.title}</span>
                    <span className="tnum shrink-0 text-fg-2">{d.rating}</span>
                  </button>
                ))}
              </section>
            )}
            {leaderboard}
          </>
        )}

        {phase === 'replay' && drill && (
          <section className="card flex flex-col gap-2.5 p-3">
            <p className="text-[13.5px] font-semibold text-fg-0">{toMove(drill.fen)} to move: try it again.</p>
            {feedbackLine}
            {done && drill.tags.length > 0 && (
              <p className="flex items-center gap-1.5 text-[12.5px] text-fg-1"><Lightbulb size={13} className="shrink-0 text-fg-2" /> {drill.tags.join(', ')}</p>
            )}
            {done && drill.link && (
              <a href={drill.link} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-[12px] text-fg-2 hover:text-fg-0">
                <ExternalLink size={12} /> Open on Lichess
              </a>
            )}
            <div className="flex gap-2">
              {!done && <button type="button" className="btn btn-secondary flex-1" onClick={() => solver.reveal()} disabled={status === 'checking'}><Eye size={15} /> Show solution</button>}
              <button type="button" className={`btn ${done ? 'btn-primary w-full' : 'btn-ghost'}`} onClick={backToSummary} aria-label="Back to your run" title="Back to your run"><ArrowLeft size={15} /> {done ? 'Back to your run' : ''}</button>
            </div>
          </section>
        )}
      </div>
    </div>
  );

  return <Workspace board={board} panel={panel} />;
}
