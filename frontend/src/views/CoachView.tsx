'use client';

/**
 * Train → Coach: what your reviewed games say, what to work on next, and your costliest moves to
 * study with Explain. The record comes from reviews of your games on this device (lib/coachLog.ts)
 * plus a read-only scan of your saved library games; the logic is in lib/coachReport.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { ArrowRight, ExternalLink, Flame, Loader2, ScanSearch, X } from 'lucide-react';
import type { Arrow } from 'react-chessboard';
import { BoardArea } from '@/components/BoardArea';
import { PanelHeader } from '@/components/PanelHeader';
import { Workspace } from '@/components/Workspace';
import { LineRow } from '@/components/EngineLines';
import { CLASSIFICATION_COLOR, ClassificationIcon } from '@/components/ClassificationIcon';
import { useToast } from '@/components/Toast';
import { explainMove } from '@/lib/analysis/explain';
import { CLASSIFICATION_LABEL, START_FEN, formatEval } from '@/lib/chess';
import { getReview, getReviews } from '@/lib/library';
import { dueCount, loadDeck, userSide } from '@/lib/drills';
import { myUsername } from '@/lib/coachLog';
import {
  PHASES, buildReport, gameId, loadCoachGames, matches, mergeGames, saveCoachGames, suggest, summarize,
  type CoachAction, type CoachGame, type MistakeFilter, type MistakeRow, type Phase,
} from '@/lib/coachReport';
import { LINES } from '@/lib/trainerLines';
import { useReview } from '@/store/review';
import { CoachNote, HabitNote, MissedAttackNote } from './ReviewPanel';

const SCAN_LIMIT = 40;   // most recent saved games to read
const PAGE = 10;
const BEST_ARROW = 'rgba(129, 182, 76, 0.85)';
const PLAYED_ARROW = 'rgba(224, 82, 82, 0.75)';

interface Frame { fen: string; from: string; to: string }

function replay(fen: string, sans: string[]): Frame[] {
  const board = new Chess(fen);
  const out: Frame[] = [];
  for (const san of sans) {
    try { const m = board.move(san); out.push({ fen: board.fen(), from: m.from, to: m.to }); } catch { break; }
  }
  return out;
}

function arrowFor(fen: string, san: string | undefined, color: string): Arrow | null {
  if (!san) return null;
  try {
    const m = new Chess(fen).move(san);
    return { startSquare: m.from, endSquare: m.to, color };
  } catch {
    return null;
  }
}

const moveLabel = (m: { i: number; san: string }) => `${Math.floor(m.i / 2) + 1}${m.i % 2 ? '…' : '.'}${m.san}`;
const pct = (x: number | null) => (x == null ? '–' : `${Math.round(x)}%`);

const FILTERS: { label: string; filter: MistakeFilter }[] = [
  { label: 'All', filter: {} },
  { label: 'Blunders', filter: { cls: 'blunder' } },
  { label: 'Missed attacks', filter: { attack: true } },
  { label: 'Missed wins', filter: { cls: 'miss' } },
  { label: 'Habits', filter: { habit: true } },
  { label: 'Opening', filter: { phase: 'opening' } },
  { label: 'Middlegame', filter: { phase: 'middlegame' } },
  { label: 'Endgame', filter: { phase: 'endgame' } },
];
const lineName = (id: string) => LINES.find((l) => l.id === id)?.name ?? '';
const sameFilter = (a: MistakeFilter, b: MistakeFilter) => JSON.stringify(a) === JSON.stringify(b);

export function CoachView({ switcher, onDrills, onLine }: {
  switcher: React.ReactNode;
  onDrills: () => void;
  onLine: (id: string) => void;
}) {
  const { toast } = useToast();
  const [games, setGames] = useState<CoachGame[]>([]);
  const [due, setDue] = useState(0);
  const [username, setUsername] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [filter, setFilter] = useState<MistakeFilter>({});
  const [shown, setShown] = useState(PAGE);
  const [sel, setSel] = useState<MistakeRow | null>(null);
  const [line, setLine] = useState<{ frames: Frame[]; idx: number } | null>(null);
  const mistakesRef = useRef<HTMLElement>(null);
  const boardTop = useRef<HTMLDivElement>(null);

  // localStorage after mount (the page is prerendered).
  useEffect(() => {
    setGames(loadCoachGames());
    setDue(dueCount(loadDeck()));
    setUsername(myUsername());
  }, []);

  const report = useMemo(() => buildReport(games), [games]);
  const suggestions = useMemo(() => suggest(report, { due }), [report, due]);
  const rows = useMemo(() => report.mistakes.filter((m) => matches(m, filter)), [report, filter]);
  const fromLibrary = games.filter((g) => g.reviewId).length;

  const select = useCallback((m: MistakeRow | null) => { setSel(m); setLine(null); }, []);
  // The worst move on the list is on the board until you pick another.
  const current = sel && rows.includes(sel) ? sel : null;
  const shownMove = current ?? rows[0] ?? null;

  async function scan() {
    setScanning(true);
    const user = myUsername();
    const found: CoachGame[] = [];
    let read = 0;
    try {
      const saved = (await getReviews()).sort((a, b) => b.savedAt - a.savedAt).slice(0, SCAN_LIMIT);
      for (const g of saved) {
        const full = await getReview(g.id).catch(() => null);
        if (!full?.result || full.result.moves.some((m) => !m.classification)) continue;
        read++;
        const side = userSide(full.result, user);
        if (!side) continue;
        try { found.push(summarize(full.result, side, { reviewId: g.id })); } catch { /* doesn't replay */ }
      }
      toast(found.length
        ? `${found.length} ${found.length === 1 ? 'game' : 'games'} of yours from ${read} saved`
        : user ? `None of your ${read} saved games are ${user}’s` : 'Set your chess.com name in Games so the coach knows which games are yours');
    } catch {
      toast('Couldn’t read your saved games', 'error');
    } finally {
      if (found.length) {
        const next = mergeGames(loadCoachGames(), found);
        saveCoachGames(next);
        setGames(next);
      }
      setScanning(false);
    }
  }

  function act(a: CoachAction) {
    if (a.kind === 'drills') onDrills();
    else if (a.kind === 'line') onLine(a.id);
    else if (a.kind === 'scan') scan();
    else {
      setFilter(a.filter);
      setShown(PAGE);
      select(null);
      mistakesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  /** Open the game in Review at this move: from the library when saved there, else review it again. */
  async function openInReview(m: MistakeRow) {
    const st = useReview.getState();
    const flipped = m.game.side === 'b';
    if (st.result && !st.quickLoaded && !st.running && gameId(st.result) === m.game.id) {
      useReview.setState({ flipped });
      st.setView('review');
      st.goTo(m.i + 1);
      return;
    }
    if (m.game.reviewId) {
      const saved = await getReview(m.game.reviewId).catch(() => null);
      if (saved?.result) {
        st.load(saved.result, { pgn: saved.pgn, reviewId: saved.id });
        useReview.setState({ flipped });
        useReview.getState().goTo(m.i + 1);
        return;
      }
    }
    const err = st.openPgn(m.game.pgn, { review: true, flipped });
    if (err) toast(err, 'error');
    else toast(`Reviewing the game again: look at move ${moveLabel(m)}`);
  }

  // The board: the position before the selected move, or a line played from it.
  const base = shownMove?.fenBefore ?? START_FEN;
  const frame = line && line.idx >= 0 ? line.frames[line.idx] : null;
  const arrows = useMemo<Arrow[]>(() => {
    if (!shownMove || frame) return [];
    const best = shownMove.best?.moves[0];
    return [arrowFor(base, best, BEST_ARROW), best === shownMove.san ? null : arrowFor(base, shownMove.san, PLAYED_ARROW)]
      .filter((a): a is Arrow => !!a);
  }, [shownMove, frame, base]);

  const showLine = useCallback((moves: string[], idx = 0) => {
    if (!shownMove) return;
    const frames = replay(shownMove.fenBefore, moves);
    if (frames.length) setLine({ frames, idx: Math.min(idx, frames.length - 1) });
  }, [shownMove]);

  const stepLine = useCallback((to: number) => setLine((l) => (l ? { ...l, idx: Math.max(-1, Math.min(l.frames.length - 1, to)) } : l)), []);

  // ← → step through the line on the board (page.tsx leaves keys to the Train views).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return;
      if (e.metaKey || e.ctrlKey || e.altKey || !line) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); stepLine(line.idx - 1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); stepLine(line.idx + 1); }
      else if (e.key === 'Escape') setLine(null);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [line, stepLine]);

  const orientation = shownMove?.game.side === 'b' ? 'black' : 'white';
  const board = (
    <div ref={boardTop} className="contents">
      <BoardArea
        fen={frame?.fen ?? base}
        orientation={orientation}
        lastMove={frame ? { from: frame.from, to: frame.to } : null}
        arrows={arrows}
        animate
        showEval={false}
        interactive={false}
        top={{ name: shownMove ? (orientation === 'black' ? 'White' : 'Black') : '' }}
        bottom={{ name: 'You' }}
        nav={line ? {
          first: () => stepLine(-1), prev: () => stepLine(line.idx - 1), next: () => stepLine(line.idx + 1),
          last: () => stepLine(line.frames.length - 1), canPrev: line.idx >= 0, canNext: line.idx < line.frames.length - 1,
        } : undefined}
        footer={shownMove
          ? <span className="truncate text-fg-1">{moveLabel(shownMove)} in {shownMove.game.title}{line ? ' · line on the board' : ''}</span>
          : <span className="text-fg-3">Your costliest moves show here</span>}
      />
    </div>
  );

  const empty = report.games.length === 0;

  const panel = (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title="Coach" />
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        {switcher}

        <section className="card flex flex-col gap-2 p-3" aria-labelledby="coach-next">
          <h2 id="coach-next" className="text-[13px] font-semibold text-fg-0">Work on next</h2>
          {suggestions.length === 0 && (
            <p className="text-[12.5px] leading-relaxed text-fg-2">
              Nothing stands out in your last {report.games.length} games: no phase, opening or kind of mistake is clearly worse than the rest. Keep reviewing your games.
            </p>
          )}
          <ul className="flex flex-col divide-y divide-[var(--line)]">
            {suggestions.map((s) => (
              <li key={s.id} className="flex flex-col gap-1.5 py-2.5 first:pt-0 last:pb-0">
                <p className="text-[13px] font-medium text-fg-0">{s.title}</p>
                <p className="text-[12px] leading-relaxed text-fg-2">{s.detail}</p>
                <button type="button" className="btn btn-secondary btn-sm self-start" onClick={() => act(s.action)} disabled={s.action.kind === 'scan' && scanning}>
                  {s.action.kind === 'scan' && scanning ? <Loader2 size={13} className="animate-spin" /> : s.action.kind === 'drills' || s.action.kind === 'line' ? <Flame size={13} /> : <ArrowRight size={13} />}
                  {s.action.kind === 'line' ? `${s.label}: ${lineName(s.action.id)}` : s.label}
                </button>
              </li>
            ))}
          </ul>
        </section>

        {!empty && <ReportCard report={report} onLine={onLine} onOpening={(name) => act({ kind: 'mistakes', filter: { opening: name } })} />}

        {!empty && (
          <section ref={mistakesRef} className="card flex scroll-mt-3 flex-col gap-2 p-3" aria-labelledby="coach-mistakes">
            <h2 id="coach-mistakes" className="text-[13px] font-semibold text-fg-0">Your costliest moves</h2>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">
              {FILTERS.map((f) => (
                <button key={f.label} type="button" aria-pressed={sameFilter(filter, f.filter)}
                  onClick={() => { setFilter(f.filter); setShown(PAGE); select(null); }}
                  className="rounded-full border border-line px-2.5 py-1 text-[12px] text-fg-2 transition-colors hover:text-fg-0 aria-[pressed=true]:border-fg-2 aria-[pressed=true]:bg-bg-3 aria-[pressed=true]:text-fg-0">
                  {f.label}
                </button>
              ))}
              {filter.opening && (
                <button type="button" onClick={() => setFilter({})} aria-pressed
                  className="flex items-center gap-1 rounded-full border border-fg-2 bg-bg-3 px-2.5 py-1 text-[12px] text-fg-0">
                  {filter.opening} <X size={12} />
                </button>
              )}
            </div>
            {rows.length === 0 && <p className="py-2 text-[12.5px] text-fg-3">No moves of that kind in your last {report.games.length} games.</p>}
            <ul className="flex flex-col">
              {rows.slice(0, shown).map((m) => {
                const open = shownMove === m;
                return (
                  <li key={`${m.game.id}:${m.i}`} className={`rounded-[var(--r-sm)] ${open ? 'bg-bg-2' : ''}`}>
                    <button type="button" onClick={() => select(open && current ? null : m)} aria-expanded={open}
                      className="flex w-full items-center gap-2.5 rounded-[var(--r-sm)] px-2 py-2 text-left hover:bg-bg-3">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: CLASSIFICATION_COLOR[m.cls] }}>
                        <ClassificationIcon classification={m.cls} size={12} color="#fff" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] text-fg-0">
                          <span className="font-mono font-semibold">{moveLabel(m)}</span>
                          <span className="text-fg-2"> · {m.attack ? 'missed attack' : CLASSIFICATION_LABEL[m.cls].toLowerCase()}{m.habit ? ' · habit' : ''}</span>
                        </span>
                        <span className="block truncate text-[11.5px] text-fg-3">{m.game.title}{m.game.opening ? ` · ${m.game.opening}` : ''}</span>
                      </span>
                      <span className="tnum shrink-0 text-right font-mono text-[12px] text-fg-1" title="Win chance given away">−{Math.round(m.wpLoss)}%</span>
                    </button>
                    {open && <MistakeDetail m={m} onLine={showLine} onOpen={() => openInReview(m)} onBoard={() => boardTop.current?.closest('main')?.scrollTo({ top: 0, behavior: 'smooth' })} />}
                  </li>
                );
              })}
            </ul>
            {rows.length > shown && (
              <button type="button" className="btn btn-ghost btn-sm self-center" onClick={() => setShown((n) => n + PAGE)}>
                Show more ({rows.length - shown})
              </button>
            )}
          </section>
        )}

        <section className="card flex flex-col gap-2 p-3">
          <p className="text-[12px] leading-relaxed text-fg-2">
            {empty ? 'The coach learns from reviews of your games: review one in Review, or add the ones saved in your library.' : (
              <>From your last {report.games.length} of {games.length} reviewed {games.length === 1 ? 'game' : 'games'}
                {fromLibrary ? ` (${fromLibrary} from your library)` : ''}.
                {report.habits.games ? ` Habit and slip tags from ${report.habits.games} of them (your model runs locally).` : ''}</>
            )}{' '}
            Your games are the ones with {username ? <span className="font-medium text-fg-1">{username}</span> : 'your chess.com name (set it in Games)'}, or You from Play.
          </p>
          <button type="button" className="btn btn-secondary w-full" onClick={scan} disabled={scanning}>
            {scanning ? <Loader2 size={15} className="animate-spin" /> : <ScanSearch size={15} />}
            {scanning ? 'Reading your saved games…' : `Add my saved games (last ${SCAN_LIMIT})`}
          </button>
        </section>
      </div>
    </div>
  );

  return <Workspace board={board} panel={panel} />;
}

function ReportCard({ report: r, onLine, onOpening }: { report: ReturnType<typeof buildReport>; onLine: (id: string) => void; onOpening: (name: string) => void }) {
  const n = r.games.length;
  const per = (x: number) => (Math.round(x * 10) / 10).toString();
  return (
    <section className="card flex flex-col gap-3 p-3" aria-labelledby="coach-report">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="coach-report" className="text-[13px] font-semibold text-fg-0">Your last {n} {n === 1 ? 'game' : 'games'}</h2>
        <span className="tnum text-[12px] text-fg-2">+{r.score.win} ={r.score.draw} −{r.score.loss}</span>
      </div>

      <div className="flex items-center gap-3">
        <div className="shrink-0">
          <p className="tnum font-mono text-[22px] font-semibold leading-none text-fg-0">{pct(r.accuracy)}</p>
          <p className="mt-1 text-[11px] text-fg-3">accuracy</p>
        </div>
        <Trend points={r.trend.map((t) => t.accuracy)} />
      </div>

      <div className="flex flex-col gap-1.5">
        {PHASES.map((p: Phase) => {
          const s = r.phases[p];
          return (
            <div key={p} className="grid grid-cols-[84px_1fr_40px] items-center gap-2 text-[12px]" title={s.moves ? `${s.moves} of your moves, ${s.badPer10} inaccuracies or worse per 10` : 'No moves yet'}>
              <span className="capitalize text-fg-2">{p}</span>
              <span className="h-1.5 overflow-hidden rounded-full bg-bg-4">
                <span className="block h-full rounded-full bg-fg-1" style={{ width: `${s.accuracy ?? 0}%` }} />
              </span>
              <span className="tnum text-right font-mono text-fg-1">{pct(s.accuracy)}</span>
            </div>
          );
        })}
      </div>

      <dl className="grid grid-cols-4 gap-2 text-center">
        {([
          ['Blunders', r.perGame.blunder], ['Mistakes', r.perGame.mistake], ['Missed wins', r.perGame.miss], ['Missed attacks', r.perGame.missedAttacks],
        ] as const).map(([label, v]) => (
          <div key={label} className="rounded-[var(--r-sm)] bg-bg-2 px-1 py-1.5">
            <dd className="tnum font-mono text-[15px] font-semibold text-fg-0">{per(v)}</dd>
            <dt className="text-[10.5px] leading-tight text-fg-3">{label}<br />a game</dt>
          </div>
        ))}
      </dl>

      {r.habits.games > 0 && r.habits.habit + r.habits.slip > 0 && (
        <p className="text-[12px] text-fg-1">
          Your mistakes: <span className="font-semibold text-[#ff8a3d]">{r.habits.habit} {r.habits.habit === 1 ? 'habit' : 'habits'}</span>
          {' · '}<span className="font-semibold">{r.habits.slip} {r.habits.slip === 1 ? 'slip' : 'slips'}</span>
          <span className="text-fg-3"> (from {r.habits.games} {r.habits.games === 1 ? 'game' : 'games'})</span>
        </p>
      )}

      {r.openings.length > 0 && (
        <div className="flex flex-col">
          <p className="mb-1 text-[11.5px] font-medium text-fg-3">Openings</p>
          {r.openings.slice(0, 5).map((o) => (
            <div key={o.name} className="flex items-center gap-2 border-t border-line py-1.5 text-[12px]">
              <button type="button" onClick={() => onOpening(o.name)} className="min-w-0 flex-1 truncate text-left text-fg-1 hover:text-fg-0" title={`${o.name}: your costliest moves in it`}>
                {o.name}
              </button>
              <span className="tnum shrink-0 font-mono text-fg-2" title="Games · score · accuracy">
                {o.games} · {o.score == null ? '–' : `${Math.round(o.score * 100)}%`} · {pct(o.accuracy)}
              </span>
              {o.line && (
                <button type="button" className="icon-btn !h-6 !w-6 shrink-0" onClick={() => onLine(o.line!)} aria-label={`Study the ${o.name} line in Train`} title="Study the line in Train">
                  <Flame size={13} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** Accuracy per game, oldest to newest. */
function Trend({ points }: { points: number[] }) {
  if (points.length < 2) return <p className="text-[11.5px] text-fg-3">The trend shows from two games on.</p>;
  const W = 200, H = 40;
  const lo = Math.max(0, Math.min(...points) - 5), hi = Math.min(100, Math.max(...points) + 5);
  const xy = points.map((p, i) => [(i / (points.length - 1)) * W, H - ((p - lo) / Math.max(1, hi - lo)) * H] as const);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-10 min-w-0 flex-1 overflow-visible" role="img"
      aria-label={`Accuracy over your last ${points.length} games, from ${Math.round(points[0])}% to ${Math.round(points[points.length - 1])}%`}>
      <polyline points={xy.map(([x, y]) => `${x},${y}`).join(' ')} fill="none" stroke="var(--fg-2)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      <circle cx={xy[xy.length - 1][0]} cy={xy[xy.length - 1][1]} r={2.5} fill="var(--fg-0)" />
    </svg>
  );
}

function MistakeDetail({ m, onLine, onOpen, onBoard }: { m: MistakeRow; onLine: (moves: string[], idx?: number) => void; onOpen: () => void; onBoard: () => void }) {
  const text = useMemo(() => explainMove({
    fenBefore: m.fenBefore, san: m.san, classification: m.cls, evalBefore: m.evalBefore, evalAfter: m.evalAfter,
    topLines: m.best ? [m.best] : [], playedLine: m.played ?? null, openingName: m.opening,
  }), [m]);
  const white = m.fenBefore.split(' ')[1] === 'w';
  const bestIsPlayed = m.best?.moves[0] === m.san;
  return (
    <div className="flex flex-col gap-1 px-2 pb-2.5">
      <p className="text-[12px] text-fg-2">
        {m.phase[0].toUpperCase() + m.phase.slice(1)} · eval {formatEval(m.evalBefore)} → {formatEval(m.evalAfter)}
      </p>
      {text && <p className="text-[12.5px] leading-relaxed text-fg-1">{text}</p>}
      {m.attack && m.best && <MissedAttackNote missed={{ best: m.best, tags: m.attack }} onPlay={() => onLine(m.best!.moves)} />}
      {m.habitInfo && <HabitNote habit={m.habitInfo} />}
      <CoachNote
        input={{
          fenBefore: m.fenBefore, san: m.san, classification: m.cls, evalBefore: m.evalBefore, evalAfter: m.evalAfter,
          best: m.best, played: m.played, openingName: m.opening, isPlayer: true, playerSide: m.game.side, habit: m.habitInfo ?? null,
        }}
        onMove={(moves, ply) => onLine(moves, ply)}
      />
      {(m.best || m.played) && (
        <div className="-mx-3 mt-1 divide-y divide-[var(--line)] border-y border-line">
          {m.best && !bestIsPlayed && <LineRow label="Best" line={m.best} isWhiteToMove={white} onPlay={(mv) => onLine(mv)} />}
          {m.played && m.played.moves.length > 1 && <LineRow label="Played" line={m.played} isWhiteToMove={white} onPlay={(mv) => onLine(mv)} />}
        </div>
      )}
      <div className="mt-1.5 flex flex-wrap gap-2">
        <button type="button" className="btn btn-secondary btn-sm" onClick={onOpen}>
          <ExternalLink size={13} /> Open in Review
        </button>
        {/* .btn sets display, so the phone-only rule goes on a wrapper */}
        <span className="md:hidden"><button type="button" className="btn btn-ghost btn-sm" onClick={onBoard}>See the board</button></span>
      </div>
    </div>
  );
}
