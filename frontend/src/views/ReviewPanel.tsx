'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { ArrowRight, BookmarkCheck, BookmarkPlus, Download, FilePlus2, Flame, ImagePlus, Loader2, RefreshCw, Save, Sparkles } from 'lucide-react';
import { selectDisplay, useReview } from '@/store/review';
import { useLive } from '@/store/live';
import { EngineLines, LineRow } from '@/components/EngineLines';
import { explainMove } from '@/lib/analysis/explain';
import { linkMoves } from '@/lib/analysis/moveLinks';
import { PanelHeader } from '@/components/PanelHeader';
import { EvalGraph } from '@/components/EvalGraph';
import { MoveList } from '@/components/MoveList';
import { ReviewSummary } from '@/components/ReviewSummary';
import { SaveDialog } from '@/components/SaveDialog';
import { CLASSIFICATION_COLOR, ClassificationIcon } from '@/components/ClassificationIcon';
import { useToast } from '@/components/Toast';
import { getRepertoire } from '@/lib/library';
import { addCurrentToLibrary } from '@/lib/saveGames';
import { TablebaseCard } from '@/components/TablebaseCard';
import { PositionFromImage } from '@/components/PositionFromImage';
import { firstImage } from '@/lib/vision/browser';
import { BAD, CLASSIFICATION_LABEL, START_FEN, buildPgn, formatEval, positionKey, whiteToMove } from '@/lib/chess';
import type { AnalysisResult, Classification, MoveEval, TopLine } from '@/types';
import { isHabit, useHabits, usePersonal, type MoveHabit } from '@/lib/personal';
import { missedAttacks, type MissedAttack } from '@/lib/missedAttacks';
import { useCoachLog } from '@/lib/coachLog';
import { cachedExplanation, explainKey, explainMove as askCoach, useCoachAvailable, type ExplainInput, type Explanation } from '@/lib/coach';
import { isDesktop } from '@/lib/desktop';

export function ReviewPanel() {
  const s = useReview(useShallow((s) => ({
    result: s.result, cursor: s.cursor, branch: s.branch, branchIdx: s.branchIdx,
    quickLoaded: s.quickLoaded, running: s.running, pgn: s.pgn, reviewId: s.reviewId, source: s.source,
  })));
  const display = useMemo(() => selectDisplay(s), [s]);
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();

  const analysed = !!s.result && !s.quickLoaded && s.result.moves.length > 0;
  const hasGame = !!s.result && s.result.moves.length > 0;
  useHabits(s.result, analysed);
  const personal = usePersonal(useShallow((p) => ({ for: p.for, side: p.side, habits: p.habits })));
  const habits = personal.for === s.result ? personal.habits : null;
  useCoachLog(s.result, analysed && !s.running, s.reviewId, habits);   // your games feed Train → Coach
  const habitCounts = useMemo(() => {
    if (!habits || !s.result || !personal.side) return null;
    let habit = 0, slip = 0;
    s.result.moves.forEach((m, i) => {
      const h = habits[i];
      if (!h || !m.classification || !BAD.has(m.classification)) return;
      if (isHabit(h)) habit++; else slip++;
    });
    return { side: personal.side, habit, slip };
  }, [habits, s.result, personal.side]);
  const missed = useMemo(() => (analysed ? missedAttacks(s.result!) : null), [analysed, s.result]);
  const missedCounts = useMemo(() => {
    if (!missed || !s.result) return null;
    const c = { w: 0, b: 0 };
    missed.forEach((m, i) => { if (m) c[whiteToMove(i ? s.result!.moves[i - 1].fen : s.result!.starting_fen) ? 'w' : 'b']++; });
    return c;
  }, [missed, s.result]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader
        title={hasGame ? gameTitle(s.result!) : 'Analysis board'}
        actions={
          <>
            {analysed && (
              <>
                {s.source && !s.running && <AddToLibrary saved={!!s.reviewId} />}
                {!(s.source && s.reviewId) && (
                  <button type="button" className="icon-btn" onClick={() => setSaving(true)} aria-label="Save to library…" title="Save to library…"><Save size={17} /></button>
                )}
                <button type="button" className="icon-btn" onClick={() => exportJson(s.result!, s.pgn)} aria-label="Export analysis as JSON" title="Export JSON"><Download size={17} /></button>
              </>
            )}
            {(s.result || s.branch) && (
              <button type="button" className="icon-btn" onClick={() => useReview.getState().clear()} aria-label="New analysis" title="New analysis"><FilePlus2 size={17} /></button>
            )}
          </>
        }
      />

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 md:overflow-hidden">
        <LiveLines fen={display.fen} />

        {/* On phones the panel sits below the board: progress and the verdict come before the engine lines. */}
        {s.running && <div className="max-md:-order-1"><ProgressCard /></div>}

        {!s.running && !hasGame && <ImportCard />}

        {analysed && !display.exploring && (
          <div className="max-md:-order-1">
            {s.cursor === 0
              ? <ReviewSummary result={s.result!} onJump={jumpTo} habits={habitCounts} missedAttacks={missedCounts} onJumpMissed={(side) => jumpToMissed(missed, side)} />
              : display.move && <Verdict move={display.move} cursor={s.cursor} fenBefore={s.cursor > 1 ? s.result!.moves[s.cursor - 2].fen : s.result!.starting_fen}
                  habit={habits?.[s.cursor - 1] ?? null} isPlayer={!!personal.side && personal.for === s.result && whiteToMove(s.cursor > 1 ? s.result!.moves[s.cursor - 2].fen : s.result!.starting_fen) === (personal.side === 'w')}
                  playerSide={personal.for === s.result ? personal.side : null} missed={missed?.[s.cursor - 1] ?? null} />}
          </div>
        )}

        {analysed && (
          <EvalGraph moves={s.result!.moves} cursor={display.exploring ? s.branch!.at : s.cursor} onSelect={useReview.getState().goTo} />
        )}

        {s.quickLoaded && hasGame && !s.running && (
          <button type="button" className="btn btn-primary btn-lg w-full" onClick={() => useReview.getState().review()}>
            <Sparkles size={16} /> Review with Stockfish
          </button>
        )}

        <TablebaseCard fen={display.fen} />

        <div className="card flex min-h-[160px] flex-1 flex-col overflow-hidden md:min-h-0">
          <div className="min-h-0 flex-1 overflow-y-auto">
            <MovesFor />
          </div>
          {!s.result && s.branch && s.branch.frames.length > 0 && !s.running && (
            <div className="border-t border-line p-2">
              <button
                type="button"
                className="btn btn-primary w-full"
                onClick={() => useReview.getState().review(buildPgn(START_FEN, s.branch!.frames.map((f) => f.san)))}
              >
                Review these moves <ArrowRight size={15} />
              </button>
            </div>
          )}
        </div>
      </div>

      {saving && s.result && (
        <SaveDialog
          result={s.result}
          pgn={s.pgn}
          onClose={() => setSaving(false)}
          onSaved={(id) => { useReview.getState().setReviewId(id); setSaving(false); toast('Saved to your library', 'success'); }}
        />
      )}
    </div>
  );
}

/** One click puts a chess.com game in the library; once it is there, this says so. */
function AddToLibrary({ saved }: { saved: boolean }) {
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  if (saved) {
    return (
      <span className="flex items-center gap-1.5 px-2 text-[12.5px] text-fg-2" title="In your library — re-reviews update it">
        <BookmarkCheck size={16} className="text-pos" aria-hidden /> In library
      </span>
    );
  }
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm mr-1"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        addCurrentToLibrary()
          .then(() => toast('Added to your library', 'success'))
          .catch((e) => toast(e instanceof Error && /Failed to fetch|Library API/.test(e.message) ? 'Couldn’t reach the library — try again when online' : 'Couldn’t add this game', 'error'))
          .finally(() => setBusy(false));
      }}
    >
      <BookmarkPlus size={15} /> {busy ? 'Adding…' : 'Add to library'}
    </button>
  );
}

function gameTitle(r: AnalysisResult) {
  const h = r.headers;
  const w = h.White && h.White !== '?' ? h.White : null;
  const b = h.Black && h.Black !== '?' ? h.Black : null;
  return w && b ? <>{w} <span className="font-normal text-fg-3">vs</span> {b}</> : 'Game review';
}

function jumpTo(cls: Classification, side: 'w' | 'b') {
  const { result, cursor, goTo } = useReview.getState();
  if (!result) return;
  const idx = result.moves.map((m, i) => ({ m, i })).filter(({ m, i }) => {
    const before = i === 0 ? result.starting_fen : result.moves[i - 1].fen;
    return m.classification === cls && whiteToMove(before) === (side === 'w');
  }).map(({ i }) => i + 1);
  if (!idx.length) return;
  goTo(idx.find((c) => c > cursor) ?? idx[0]);
}

/** Next move (after the cursor, wrapping) where `side` missed an attack. */
function jumpToMissed(missed: (MissedAttack | null)[] | null, side: 'w' | 'b') {
  const { result, cursor, goTo } = useReview.getState();
  if (!result || !missed) return;
  const idx = missed.map((m, i) => ({ m, i })).filter(({ m, i }) => {
    const before = i === 0 ? result.starting_fen : result.moves[i - 1].fen;
    return m && whiteToMove(before) === (side === 'w');
  }).map(({ i }) => i + 1);
  if (!idx.length) return;
  goTo(idx.find((c) => c > cursor) ?? idx[0]);
}

function LiveLines({ fen }: { fen: string }) {
  const live = useLive(useShallow((l) => ({ lines: l.lines, depth: l.depth, searching: l.searching, error: l.error, fen: l.fen })));
  const playSan = useReview((s) => s.playSan);
  const lines = live.fen === fen ? live.lines : [];
  return (
    <EngineLines
      lines={lines}
      isWhiteToMove={whiteToMove(fen)}
      depth={live.fen === fen ? live.depth : null}
      searching={live.searching}
      error={live.error}
      onPlayLine={playSan}
    />
  );
}

const PHRASE: Record<Classification, string> = {
  brilliant: 'is brilliant', great: 'is a great move', best: 'is the best move', excellent: 'is excellent',
  good: 'is good', book: 'is a book move', inaccuracy: 'is an inaccuracy', mistake: 'is a mistake',
  miss: 'is a missed win', blunder: 'is a blunder',
};

/** The selected move: verdict, a plain-language explanation and the engine's lines around it. */
function Verdict({ move, cursor, fenBefore, habit, isPlayer, playerSide, missed }: { move: MoveEval; cursor: number; fenBefore: string; habit: MoveHabit | null; isPlayer: boolean; playerSide: 'w' | 'b' | null; missed: MissedAttack | null }) {
  const cls = move.classification;
  const explanation = useMemo(() => explainMove({
    fenBefore, san: move.san, classification: cls,
    evalBefore: move.eval_before ?? 0, evalAfter: move.eval,
    topLines: move.top_lines ?? [], playedLine: move.played_line, openingName: move.opening_name,
  }), [fenBefore, move, cls]);
  if (!cls) return null;
  const color = CLASSIFICATION_COLOR[cls];
  const white = whiteToMove(fenBefore);
  const best = move.top_lines?.[0];
  const second = move.top_lines?.[1];
  const played = move.played_line;
  const playedIsBest = best ? best.moves[0] === move.san : move.best_san === move.san;

  // Lines worth showing: the better move and what the played move runs into, or (for the best move) the follow-up and the alternative.
  const rows: { label: string; line: TopLine }[] = [];
  if (cls !== 'book') {
    if (!playedIsBest && best) rows.push({ label: 'Best', line: best });
    if (played && played.moves.length > 1) rows.push({ label: playedIsBest ? 'Line' : 'Played', line: played });
    if (playedIsBest && second) rows.push({ label: 'Also', line: second });
  }
  const legacyBest = !rows.length && BAD.has(cls) && move.best_san && move.best_san !== move.san;

  function playLine(moves: string[]) {
    const st = useReview.getState();
    st.goTo(cursor - 1);
    st.playSan(moves);
  }

  /** A move named in the explanation: its engine line on the board, at that move (← → step through it). */
  function showMove(moves: string[], ply: number) {
    playLine(moves);
    useReview.getState().goToBranch(ply);
  }

  return (
    <div key={cursor} className="card card-tone fade-up overflow-hidden" style={{ '--tone': color } as React.CSSProperties}>
      <div className="flex items-start gap-3 px-3 py-2.5">
        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: color }}>
          <ClassificationIcon classification={cls} size={16} color="#fff" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-baseline justify-between gap-2 text-[13.5px] text-fg-0">
            <span className="truncate"><span className="font-mono font-semibold">{move.san}</span> {PHRASE[cls]}</span>
            <span className="tnum shrink-0 font-mono text-[12px] text-fg-2">{formatEval(move.eval)}</span>
          </p>
          {explanation && <p className="mt-1 text-[12.5px] leading-relaxed text-fg-1">{explanation}</p>}
          {missed && <MissedAttackNote missed={missed} onPlay={() => playLine(missed.best.moves)} />}
          {habit && BAD.has(cls) && <HabitNote habit={habit} />}
          {cls !== 'book' && (() => {
            const input: ExplainInput = {
              fenBefore, san: move.san, classification: cls, evalBefore: move.eval_before ?? 0, evalAfter: move.eval,
              best: move.top_lines?.[0], played: move.played_line ?? undefined, openingName: move.opening_name, isPlayer, playerSide, habit,
            };
            return <CoachNote key={explainKey(input)} input={input} onMove={showMove} />;   // new move or new analysis: start over
          })()}
        </div>
        {legacyBest && (
          <button type="button" className="btn btn-secondary btn-sm shrink-0" onClick={() => playLine([move.best_san!])} title="Play the engine's move as a side line">
            Best: <span className="font-mono">{move.best_san}</span>
          </button>
        )}
      </div>
      {rows.length > 0 && (
        <div className="divide-y divide-[var(--line)] border-t border-line">
          {rows.map((r) => <LineRow key={r.label} label={r.label} line={r.line} isWhiteToMove={white} onPlay={playLine} />)}
        </div>
      )}
    </div>
  );
}

/** The engine's move was an attack and this one wasn't (lib/missedAttacks.ts). */
export function MissedAttackNote({ missed, onPlay }: { missed: MissedAttack; onPlay: () => void }) {
  return (
    <p className="mt-2 flex items-start gap-2 text-[12.5px] leading-snug text-fg-1">
      <span className="mt-px flex shrink-0 items-center gap-1 rounded-full bg-[var(--c-mistake)] px-2 py-0.5 text-[11px] font-bold text-[#1a0c03]">
        <Flame size={11} /> Missed attack
      </span>
      <span>
        <button type="button" onClick={onPlay} className="rounded font-mono font-semibold text-fg-0 underline decoration-dotted underline-offset-2 hover:bg-bg-3" title="Play the attacking line on the board">
          {missed.best.moves[0]}
        </button>{' '}
        was the attacking move ({missed.tags.join(', ')}).
      </span>
    </p>
  );
}

/** Your own model's verdict on a mistake: would you play it again? (lib/personal.ts) */
export function HabitNote({ habit }: { habit: MoveHabit }) {
  const habitual = isHabit(habit);
  const pct = `${Math.round(habit.p * 100)}%`;
  const usual = habit.top[0]?.san;
  return (
    <p className="mt-2 flex items-start gap-2 text-[12.5px] leading-snug text-fg-1">
      <span className={`mt-px shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${habitual ? 'bg-[#ff8a3d] text-[#1a0c03]' : 'bg-bg-4 text-fg-1'}`}>
        {habitual ? 'Habit' : 'Slip'}
      </span>
      <span>
        {habitual
          ? <>Your model expected this ({pct}{habit.rank === 1 ? ', its top pick' : ''}): you&rsquo;d likely play it again. Worth drilling.</>
          : <>Not your usual move ({pct}). You&rsquo;d more often play <span className="font-mono">{usual}</span> here.</>}
      </span>
    </p>
  );
}

/** "Explain": a plain-language explanation from the backend coach, grounded in the engine's lines (lib/coach.ts). */
export function CoachNote({ input, onMove }: { input: ExplainInput; onMove: (moves: string[], ply: number) => void }) {
  const available = useCoachAvailable();
  const [answer, setAnswer] = useState<Explanation | null>(() => cachedExplanation(input));
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  if (!available) {
    // The desktop app reaches the coach only through the local server; say so rather than hide it silently.
    return available === false && isDesktop() ? (
      <p className="mt-2 text-[11.5px] leading-snug text-fg-3">
        Explain needs the local server: run <span className="font-mono">scripts/local.sh</span> from the repo, then come back.
      </p>
    ) : null;
  }
  async function run(fresh = false) {
    setState('loading');
    try {
      setAnswer(await askCoach(input, { fresh }));
      setState('idle');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t get an explanation');
      setState('error');
    }
  }
  if (answer) {
    const { text, lines } = answer;
    return (
      <div className="mt-2 rounded-[var(--r-sm)] bg-bg-3 px-2.5 py-2 text-[12.5px] leading-relaxed text-fg-0">
        <span className={state === 'loading' ? 'opacity-50' : undefined}>
          {linkMoves(text, input.fenBefore, lines).map((seg, i) => (typeof seg === 'string' ? seg : (
            <button key={i} type="button" onClick={() => onMove(lines[seg.line] ?? [], seg.ply)}
              className="font-mono font-semibold text-fg-0 underline decoration-fg-3 decoration-dotted underline-offset-2 hover:decoration-fg-0"
              title={`Show the ${seg.line === 'best' ? 'better' : 'played'} line on the board from here`}>
              {seg.text}
            </button>
          )))}
        </span>
        <span className="mt-1 flex items-center justify-between gap-2 text-[11px] text-fg-3">
          <span>GPT-6 Luna, from Stockfish&rsquo;s lines</span>
          <button type="button" className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap hover:text-fg-1 disabled:opacity-60"
            onClick={() => run(true)} disabled={state === 'loading'} title="Ask for a new explanation">
            {state === 'loading' ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
            {state === 'loading' ? 'Explaining…' : 'Explain again'}
          </button>
        </span>
        {state === 'error' && <span className="mt-1 block text-[11px] text-neg">{error}</span>}
      </div>
    );
  }
  return (
    <div className="mt-2 flex items-center gap-2">
      <button type="button" className="btn btn-ghost btn-sm -ml-2" onClick={() => run()} disabled={state === 'loading'}>
        {state === 'loading' ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
        {state === 'loading' ? 'Explaining…' : 'Explain'}
      </button>
      {state === 'error' && <span className="text-[12px] text-neg">{error}</span>}
    </div>
  );
}

function ProgressCard() {
  const { progress, cancel } = useReview(useShallow((s) => ({ progress: s.progress, cancel: s.cancelReview })));
  const pct = progress && progress.total ? Math.round((progress.analyzed / progress.total) * 100) : 0;
  return (
    <div className="card fade-up flex flex-col gap-2.5 p-3.5">
      <div className="flex items-center justify-between text-[13px]">
        <span className="font-medium text-fg-0">Reviewing game…</span>
        <span className="tnum font-mono text-[12px] text-fg-2">
          {progress?.total ? `${progress.analyzed}/${progress.total} positions` : 'starting'}
        </span>
      </div>
      <div className="relative h-1 overflow-hidden rounded-full bg-bg-4">
        {pct > 0
          ? <div className="h-full rounded-full bg-fg-0 transition-[width] duration-200" style={{ width: `${pct}%` }} />
          : <div className="sheen absolute inset-y-0 w-1/3 rounded-full bg-fg-2" />}
      </div>
      <div className="flex items-center justify-between gap-3">
        <p className="text-[11.5px] leading-snug text-fg-3 md:hidden">
          Fine to switch apps: the server carries on, or the review picks up here when you’re back.
        </p>
        <button type="button" className="btn btn-ghost btn-sm ml-auto shrink-0" onClick={cancel}>Cancel</button>
      </div>
    </div>
  );
}

function ImportCard() {
  const { pgn, error, setPgn, review, openPgn } = useReview(useShallow((s) => ({
    pgn: s.pgn, error: s.error, setPgn: s.setPgn, review: s.review, openPgn: s.openPgn,
  })));
  const [localError, setLocalError] = useState<string | null>(null);
  const [picture, setPicture] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  // ⌘V of a screenshot anywhere on the page (text still pastes into the box as before).
  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      const img = firstImage(e.clipboardData?.files);
      if (!img) return;
      e.preventDefault();
      setPicture(img);
    }
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  // With the app installed (service worker running), fetch the board reader ahead so it works offline too.
  useEffect(() => {
    if (!navigator.serviceWorker?.controller) return;
    const t = setTimeout(() => { import('@/lib/vision/recognize').then((m) => m.defaultModel()).catch(() => {}); }, 4000);
    return () => clearTimeout(t);
  }, []);

  function quickLoad() {
    if (!pgn.trim()) return;
    setLocalError(openPgn(pgn));
  }

  const err = localError ?? error;
  return (
    <div
      className={`card relative flex flex-col gap-3 p-3 ${dragging ? 'ring-2 ring-fg-2' : ''}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
      onDrop={(e) => {
        const img = firstImage(e.dataTransfer.files);
        setDragging(false);
        if (!img) return;
        e.preventDefault();
        setPicture(img);
      }}
    >
      <textarea
        className="field h-36 resize-none font-mono text-[12px] leading-relaxed"
        placeholder={'Paste a PGN, a FEN or a screenshot of a board\n\n1. e4 e5 2. Nf3 Nc6 …'}
        value={pgn}
        onChange={(e) => { setPgn(e.target.value); setLocalError(null); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) review(); }}
        aria-label="PGN or FEN"
        spellCheck={false}
      />
      {err && <p className="text-[12px] text-neg">{err}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn btn-primary flex-1" onClick={() => review()} disabled={!pgn.trim()}>
          <Sparkles size={15} /> Review game
        </button>
        <button type="button" className="btn btn-secondary" onClick={quickLoad} disabled={!pgn.trim()} title="Step through the moves without a full review">
          Open
        </button>
        <button type="button" className="btn btn-secondary px-2.5" onClick={() => fileInput.current?.click()} title="Position from a picture of a board" aria-label="Position from a picture of a board">
          <ImagePlus size={16} />
        </button>
        <input
          ref={fileInput} type="file" accept="image/*" className="hidden"
          onChange={(e) => { const img = firstImage(e.target.files); e.target.value = ''; if (img) setPicture(img); }}
        />
      </div>
      <p className="text-[12px] text-fg-3">
        Or move pieces on the board to explore with the engine. <span className="kbd">⌘</span> <span className="kbd">↵</span> reviews. Paste, drop or pick a screenshot of a board to set up its position.
      </p>
      {dragging && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-[inherit] bg-bg-1/90 text-[13px] font-medium text-fg-0">
          Drop the picture to read its position
        </div>
      )}
      {picture && <PositionFromImage file={picture} onClose={() => setPicture(null)} />}
    </div>
  );
}

function MovesFor() {
  const s = useReview(useShallow((s) => ({
    result: s.result, cursor: s.cursor, branch: s.branch, branchIdx: s.branchIdx,
  })));
  const actions = useReview(useShallow((s) => ({ goTo: s.goTo, goToBranch: s.goToBranch, exitBranch: s.exitBranch })));
  const prep = useRepertoirePrep(!!s.result && s.result.moves.length > 0);
  const exploring = !!s.branch && s.branchIdx >= 0;
  const onSelect = useCallback((c: number) => actions.goTo(c), [actions]);
  return (
    <MoveList
      moves={s.result?.moves ?? []}
      startFen={s.result?.starting_fen ?? START_FEN}
      cursor={s.cursor}
      exploring={exploring}
      onSelect={onSelect}
      branch={s.branch}
      branchIdx={s.branchIdx}
      onSelectBranch={actions.goToBranch}
      onCloseBranch={actions.exitBranch}
      prep={prep}
    />
  );
}

function useRepertoirePrep(enabled: boolean) {
  const [prep, setPrep] = useState<Map<string, string> | undefined>();
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    Promise.all([getRepertoire('white'), getRepertoire('black')])
      .then(([w, b]) => {
        if (cancelled) return;
        const map = new Map<string, string>();
        [...w, ...b].forEach((m) => map.set(positionKey(m.fen), m.san));
        setPrep(map.size ? map : undefined);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [enabled]);
  return prep;
}

function exportJson(result: AnalysisResult, pgn: string) {
  const moves = result.moves.map((m, i) => {
    const before = i === 0 ? result.starting_fen : result.moves[i - 1].fen;
    return {
      move_number: Number(before.split(' ')[5] ?? 1),
      color: whiteToMove(before) ? 'white' : 'black',
      san: m.san,
      classification: m.classification,
      label: m.classification ? CLASSIFICATION_LABEL[m.classification] : null,
      eval_before: m.eval_before ?? (i ? result.moves[i - 1].eval : 0),
      eval_after: m.eval,
      cp_loss: m.cp_loss,
      best: m.best_san ?? null,
    };
  });
  const data = {
    metadata: { ...result.headers, opening: result.opening ?? null, exported_at: new Date().toISOString() },
    pgn,
    accuracy: { white: result.white.accuracy, black: result.black.accuracy },
    played_like: { white: result.white.elo, black: result.black.elo },
    moves,
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${result.headers.White ?? 'White'}_vs_${result.headers.Black ?? 'Black'}.json`.replace(/\s+/g, '_');
  a.click();
  URL.revokeObjectURL(url);
}
