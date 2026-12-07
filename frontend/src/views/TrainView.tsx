'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { BookmarkPlus, Check, Flame, Swords } from 'lucide-react';
import { BoardArea } from '@/components/BoardArea';
import { PanelHeader } from '@/components/PanelHeader';
import { Workspace } from '@/components/Workspace';
import { useToast } from '@/components/Toast';
import { addRepertoireMove, getRepertoire } from '@/lib/library';
import { START_FEN, positionKey } from '@/lib/chess';
import { GROUPS, LINES, type LineStep, type TrainerLine } from '@/lib/trainerLines';
import { STYLE_BOTS, STYLE_STRENGTH, type StyleId } from '@/lib/styleBots';
import { LEVELS, usePlay } from '@/store/play';
import { useReview } from '@/store/review';
import type { RepertoireMove } from '@/types';
import { AttackDrills } from './AttackDrills';
import { CoachView } from './CoachView';
import { PuzzlesView } from './PuzzlesView';

const MODE_KEY = 'train-mode';
type Mode = 'lines' | 'drills' | 'puzzles' | 'coach';

function stepsOf(line: TrainerLine): LineStep[] {
  const board = new Chess();
  return line.moves.map((san) => {
    const black = board.turn() === 'b';
    const m = board.move(san);
    return { fen: board.fen(), san: m.san, from: m.from, to: m.to, uci: m.lan, black };
  });
}

/** How much of `line` is in your Black repertoire, and where it first disagrees with it. */
interface Coverage { saved: number; total: number; conflict: { ply: number; yours: string } | null }

function coverage(steps: LineStep[], mine: RepertoireMove[] | null): Coverage | null {
  if (!mine) return null;
  const byPos = new Map<string, RepertoireMove[]>();
  for (const m of mine) byPos.set(positionKey(m.fen), [...(byPos.get(positionKey(m.fen)) ?? []), m]);
  let saved = 0, total = 0, conflict: Coverage['conflict'] = null;
  steps.forEach((s, i) => {
    if (!s.black) return;
    total++;
    const here = byPos.get(positionKey(i ? steps[i - 1].fen : START_FEN)) ?? [];
    if (here.some((m) => m.move === s.uci)) saved++;
    else if (!conflict) {
      const other = here.find((m) => m.isPlayerMove);
      if (other) conflict = { ply: i, yours: other.san };
    }
  });
  return { saved, total, conflict };
}

function moveLabel(steps: LineStep[], i: number) {
  const n = Math.floor(i / 2) + 1;
  return steps[i].black ? `${n}…${steps[i].san}` : `${n}.${steps[i].san}`;
}

export function TrainView() {
  const { toast } = useToast();
  const [mode, setMode] = useState<Mode>('lines');
  useEffect(() => {
    const m = localStorage.getItem(MODE_KEY);
    if (m === 'drills' || m === 'puzzles' || m === 'coach') setMode(m);
  }, []);
  function switchMode(m: Mode) { setMode(m); localStorage.setItem(MODE_KEY, m); }
  const [lineId, setLineId] = useState(LINES[0].id);
  const line = LINES.find((l) => l.id === lineId) ?? LINES[0];
  const steps = useMemo(() => stepsOf(line), [line]);
  const [ply, setPly] = useState(steps.length);   // moves shown: 0 = start, steps.length = end of the line
  const [mine, setMine] = useState<RepertoireMove[] | null>(null);
  const [adding, setAdding] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const level = usePlay((s) => s.level);
  const setLevel = usePlay((s) => s.setLevel);

  useEffect(() => {
    let cancelled = false;
    getRepertoire('black').then((m) => { if (!cancelled) setMine(m); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const pick = useCallback((id: string) => {
    const l = LINES.find((x) => x.id === id);
    if (!l) return;
    setLineId(id);
    setPly(l.moves.length);
    scroller.current?.scrollTo({ top: 0, behavior: 'smooth' });              // desktop: the panel scrolls
    scroller.current?.closest('main')?.scrollTo({ top: 0, behavior: 'smooth' }); // phone: the page does, board first
  }, []);

  const fen = ply ? steps[ply - 1].fen : START_FEN;
  const last = ply ? steps[ply - 1] : null;
  const cov = useMemo(() => coverage(steps, mine), [steps, mine]);
  const covered = useMemo(() => new Map(LINES.map((l) => [l.id, coverage(stepsOf(l), mine)])), [mine]);

  // Arrow keys step through the line (page.tsx leaves them to this view).
  useEffect(() => {
    if (mode !== 'lines') return;
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); setPly((p) => Math.max(0, p - 1)); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); setPly((p) => Math.min(steps.length, p + 1)); }
      else if (e.key === 'ArrowUp' || e.key === 'Home') { e.preventDefault(); setPly(0); }
      else if (e.key === 'ArrowDown' || e.key === 'End') { e.preventDefault(); setPly(steps.length); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [steps.length, mode]);

  function spar(opponent: StyleId) {
    usePlay.getState().spar({
      start: { fen: steps[steps.length - 1].fen, name: `${groupName(line)}: ${line.name}` },
      color: 'black',
      opponent,
    });
    useReview.getState().setView('play');
  }

  /** Save the line into the Black repertoire, up to where it disagrees with a move you already chose. */
  async function addToRepertoire() {
    if (!cov) return;
    const upto = cov.conflict ? cov.conflict.ply : steps.length;
    setAdding(true);
    const added: RepertoireMove[] = [];
    try {
      for (let i = 0; i < upto; i++) {
        const s = steps[i];
        const before = i ? steps[i - 1].fen : START_FEN;
        if (mine?.some((m) => positionKey(m.fen) === positionKey(before) && m.move === s.uci)) continue;
        added.push(await addRepertoireMove({ fen: positionKey(before), move: s.uci, san: s.san, color: 'black', isPlayerMove: s.black, notes: '' }));
      }
      toast(cov.conflict
        ? `Added up to ${moveLabel(steps, cov.conflict.ply)}: your repertoire plays ${cov.conflict.yours} there`
        : added.length ? `${line.name} is in your Black repertoire` : 'Already in your repertoire');
    } catch {
      toast('Couldn’t save to your repertoire', 'error');
    } finally {
      if (added.length) setMine((prev) => [...(prev ?? []), ...added]);
      setAdding(false);
    }
  }

  const nav = {
    first: () => setPly(0), prev: () => setPly((p) => Math.max(0, p - 1)),
    next: () => setPly((p) => Math.min(steps.length, p + 1)), last: () => setPly(steps.length),
    canPrev: ply > 0, canNext: ply < steps.length,
  };

  const switcher = (
    <div className="segmented">
      <button type="button" aria-pressed={mode === 'lines'} onClick={() => switchMode('lines')}>Openings</button>
      <button type="button" aria-pressed={mode === 'drills'} onClick={() => switchMode('drills')}>Attack drills</button>
      <button type="button" aria-pressed={mode === 'puzzles'} onClick={() => switchMode('puzzles')}>Puzzles</button>
      <button type="button" aria-pressed={mode === 'coach'} onClick={() => switchMode('coach')}>Coach</button>
    </div>
  );
  if (mode === 'drills') return <AttackDrills switcher={switcher} />;
  if (mode === 'puzzles') return <PuzzlesView switcher={switcher} />;
  if (mode === 'coach') return <CoachView switcher={switcher} onDrills={() => switchMode('drills')} onLine={(id) => { switchMode('lines'); pick(id); }} />;

  const board = (
    <BoardArea
      fen={fen}
      orientation="black"
      lastMove={last ? { from: last.from, to: last.to } : null}
      animate
      showEval={false}
      top={{ name: 'White' }}
      bottom={{ name: 'You' }}
      nav={nav}
      interactive={false}
      footer={<span className="text-fg-1">{line.name}</span>}
    />
  );

  const panel = (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title="Attacking trainer" />
      <div ref={scroller} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        {switcher}
        <section className="card flex flex-col gap-3 p-3">
          <div>
            <p className="label">{groupName(line)}</p>
            <h2 className="mt-1 text-[15px] font-semibold text-fg-0">{line.name}</h2>
          </div>
          <div className="flex flex-wrap gap-x-0.5 gap-y-0.5">
            {steps.map((s, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setPly(i + 1)}
                aria-current={ply === i + 1}
                className={`rounded px-1 py-0.5 font-mono text-[12.5px] transition-colors hover:bg-bg-3 aria-[current=true]:bg-bg-4 aria-[current=true]:text-fg-0 ${s.black ? 'font-semibold text-fg-0' : 'text-fg-2'}`}
              >
                {s.black ? s.san : `${Math.floor(i / 2) + 1}.${s.san}`}
              </button>
            ))}
          </div>
          <p className="text-[13px] leading-relaxed text-fg-1">{line.plan}</p>
          <div className="flex flex-wrap gap-1.5">
            {line.ideas.map((idea) => (
              <span key={idea} className="flex items-center gap-1 rounded-full bg-bg-3 px-2 py-0.5 text-[11.5px] text-fg-1">
                <Flame size={11} className="text-[var(--c-mistake)]" /> {idea}
              </span>
            ))}
          </div>
        </section>

        <section className="card flex flex-col gap-2.5 p-3">
          <div className="flex items-baseline justify-between gap-2">
            <span className="label">Spar from the end of this line</span>
            <span className="text-[12px] text-fg-2">{STYLE_STRENGTH[level]}</span>
          </div>
          <div className="segmented">
            {LEVELS.map((l, i) => (
              <button key={l.label} type="button" aria-pressed={level === i} onClick={() => setLevel(i)}>{l.label}</button>
            ))}
          </div>
          <div className="flex gap-2">
            {(['tal', 'kasparov'] as StyleId[]).map((id) => (
              <button key={id} type="button" className="btn btn-secondary flex-1" onClick={() => spar(id)} title={STYLE_BOTS[id].blurb}>
                <Swords size={15} /> vs {STYLE_BOTS[id].name.replace(' style', '')}
              </button>
            ))}
          </div>
          <p className="text-[12px] leading-relaxed text-fg-3">
            You play Black. The bots play White in the style of Tal or Kasparov: Stockfish’s candidate moves, chosen for attack. Review the game afterwards to see who got there first.
          </p>
        </section>

        <section className="card flex items-center justify-between gap-3 p-3">
          <p className="min-w-0 text-[12.5px] leading-relaxed text-fg-1">
            {cov == null
              ? 'Your repertoire needs a connection to the library.'
              : cov.saved === cov.total
                ? <span className="flex items-center gap-1.5"><Check size={14} className="text-pos" /> In your Black repertoire</span>
                : cov.conflict
                  ? <>Your repertoire plays <span className="font-mono font-semibold">{cov.conflict.yours}</span> instead of <span className="font-mono font-semibold">{moveLabel(steps, cov.conflict.ply)}</span>.</>
                  : <>{cov.saved} of {cov.total} of your moves saved.</>}
          </p>
          {cov && cov.saved < cov.total && (
            <button type="button" className="btn btn-primary btn-sm shrink-0" onClick={addToRepertoire} disabled={adding || cov.conflict?.ply === 0}>
              <BookmarkPlus size={14} /> {adding ? 'Adding…' : cov.conflict ? 'Add up to there' : 'Add to repertoire'}
            </button>
          )}
        </section>

        {GROUPS.map((g) => (
          <section key={g.id} className="flex flex-col gap-1">
            <div className="px-1 pt-1">
              <h3 className="text-[12.5px] font-semibold text-fg-0">{g.name}</h3>
              <p className="text-[11.5px] leading-snug text-fg-3">{g.blurb}</p>
            </div>
            {LINES.filter((l) => l.group === g.id).map((l) => {
              const c = covered.get(l.id);
              return (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => pick(l.id)}
                  aria-current={l.id === line.id}
                  className="flex items-center justify-between gap-2 rounded-[var(--r-sm)] px-2.5 py-1.5 text-left text-[12.5px] text-fg-1 transition-colors hover:bg-bg-3 aria-[current=true]:bg-bg-3 aria-[current=true]:text-fg-0"
                >
                  <span className="truncate">{l.name}</span>
                  {c && c.saved === c.total && <Check size={13} className="shrink-0 text-pos" aria-label="In your repertoire" />}
                </button>
              );
            })}
          </section>
        ))}
      </div>
    </div>
  );

  return <Workspace board={board} panel={panel} />;
}

function groupName(line: TrainerLine) {
  return GROUPS.find((g) => g.id === line.group)?.name ?? '';
}
