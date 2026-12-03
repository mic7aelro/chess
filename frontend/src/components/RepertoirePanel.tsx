'use client';

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { useShallow } from 'zustand/react/shallow';
import { Check, Download, Dumbbell, Hammer, RotateCcw, Trash2, X } from 'lucide-react';
import {
  addRepertoireMove,
  deleteRepertoireMove,
  getRepertoire,
  importFromGames,
  type ImportCandidate,
} from '@/lib/library';
import { fetchOpening } from '@/lib/api';
import { START_FEN, positionKey, whiteToMove } from '@/lib/chess';
import type { RepertoireMove } from '@/types';
import { BoardArea } from './BoardArea';
import { EngineLines } from './EngineLines';
import { TablebaseCard } from './TablebaseCard';
import { Workspace } from './Workspace';
import { useToast } from './Toast';
import { useLive, useLiveEngine } from '@/store/live';
import { PanelHeader } from './PanelHeader';

// ---------------------------------------------------------------------------
// Tree
// ---------------------------------------------------------------------------
interface TreeNode {
  san: string;
  fen: string;         // after this move
  fenBefore: string;   // repertoire key
  moveUci: string;
  isPlayer: boolean;
  children: TreeNode[];
}

interface Step { fen: string; san: string; from: string; to: string }

type Mode = 'build' | 'drill';

function applyUci(fen: string, uci: string): Step | null {
  try {
    const c = new Chess(fen);
    const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), ...(uci.length > 4 ? { promotion: uci[4] } : {}) });
    return { fen: c.fen(), san: m.san, from: m.from, to: m.to };
  } catch {
    return null;
  }
}

function buildTree(fen: string, byPos: Map<string, RepertoireMove[]>, seen = new Set<string>()): TreeNode[] {
  const key = positionKey(fen);
  if (seen.has(key) || seen.size > 60) return []; // transpositions / cycles
  const next = new Set(seen).add(key);
  const out: TreeNode[] = [];
  for (const mv of byPos.get(key) ?? []) {
    const step = applyUci(fen, mv.move);
    if (!step) continue;
    out.push({ san: mv.san, fen: step.fen, fenBefore: fen, moveUci: mv.move, isPlayer: mv.isPlayerMove, children: buildTree(step.fen, byPos, next) });
  }
  return out;
}

function prefix(fenBefore: string, first: boolean): string | null {
  const n = Number(fenBefore.split(' ')[5] ?? 1);
  if (whiteToMove(fenBefore)) return `${n}.`;
  return first ? `${n}…` : null;
}

const Line = memo(function Line({ start, activeKey, names, onGo, onDelete, sub = false }: {
  start: TreeNode;
  activeKey: string;
  names: Map<string, string>;
  onGo: (fen: string) => void;
  onDelete: (n: TreeNode) => void;
  sub?: boolean;
}) {
  const chain: TreeNode[] = [];
  for (let cur: TreeNode | null = start; cur; cur = cur.children.length === 1 ? cur.children[0] : null) chain.push(cur);
  const last = chain[chain.length - 1];
  const name = names.get(positionKey(last.fen));
  return (
    <div className={sub ? 'ml-2.5 border-l border-line-strong pl-2.5' : ''}>
      <div className="flex flex-wrap items-center gap-x-0.5 gap-y-0.5 py-0.5">
        {chain.map((n, i) => {
          const p = prefix(n.fenBefore, i === 0);
          const active = positionKey(n.fen) === activeKey;
          return (
            <span key={i} className="group/m relative flex items-center">
              {p && <span className="tnum mr-0.5 font-mono text-[11px] text-fg-3">{p}</span>}
              <button
                type="button"
                onClick={() => onGo(n.fen)}
                aria-current={active}
                title={n.isPlayer ? 'Your move' : 'Expected reply'}
                className={`rounded px-1 py-0.5 font-mono text-[12.5px] transition-colors hover:bg-bg-3 aria-[current=true]:bg-bg-4 aria-[current=true]:text-fg-0 ${
                  n.isPlayer ? 'font-semibold text-fg-0' : 'text-fg-2'
                }`}
              >
                {n.san}
              </button>
              {n.isPlayer && (
                <button
                  type="button"
                  onClick={() => onDelete(n)}
                  aria-label={`Delete ${n.san} and the line after it`}
                  className="absolute -right-1 -top-1.5 hidden h-4 w-4 items-center justify-center rounded-full bg-bg-4 text-fg-2 hover:text-neg group-hover/m:flex"
                >
                  <Trash2 size={9} />
                </button>
              )}
            </span>
          );
        })}
      </div>
      {name && <p className="truncate pb-1 pl-1 text-[11px] text-fg-3" title={name}>{name}</p>}
      {last.children.map((c, i) => (
        <Line key={i} start={c} activeKey={activeKey} names={names} onGo={onGo} onDelete={onDelete} sub />
      ))}
    </div>
  );
});

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------
export function RepertoirePanel() {
  const { toast } = useToast();
  const [color, setColor] = useState<'white' | 'black'>('white');
  const [mode, setMode] = useState<Mode>('build');
  const [moves, setMoves] = useState<RepertoireMove[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [base, setBase] = useState(START_FEN);
  const [path, setPath] = useState<Step[]>([]);
  const [drill, setDrill] = useState<{ result: 'correct' | 'wrong' | null; expected: string | null; correct: number; total: number }>(
    { result: null, expected: null, correct: 0, total: 0 },
  );
  const [opening, setOpening] = useState<{ fen: string; name: string; eco: string } | null>(null);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [importing, setImporting] = useState(false);
  const [candidates, setCandidates] = useState<ImportCandidate[] | null>(null);
  const fetchedNames = useRef(new Set<string>());
  const opponentTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fen = path.length ? path[path.length - 1].fen : base;
  const last = path[path.length - 1] ?? null;

  // ── Data ────────────────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    getRepertoire(color)
      .then((m) => { if (!cancelled) { setMoves(m); setLoaded(true); } })
      .catch(() => { if (!cancelled) { setLoaded(true); toast('Couldn’t load your repertoire', 'error'); } });
    return () => { cancelled = true; };
  }, [color, toast]);

  const byPos = useMemo(() => {
    const m = new Map<string, RepertoireMove[]>();
    for (const mv of moves) {
      const k = positionKey(mv.fen);
      m.set(k, [...(m.get(k) ?? []), mv]);
    }
    return m;
  }, [moves]);

  const prep = useMemo(() => {
    const m = new Map<string, RepertoireMove>();
    for (const mv of moves) if (mv.isPlayerMove) m.set(positionKey(mv.fen), mv);
    return m;
  }, [moves]);

  const tree = useMemo(() => buildTree(START_FEN, byPos), [byPos]);
  const prepHere = prep.get(positionKey(fen)) ?? null;
  const playerTurn = whiteToMove(fen) === (color === 'white');

  // Opening names for the end of every line in the tree (cached per position).
  useEffect(() => {
    const ends: string[] = [];
    const walk = (nodes: TreeNode[]) => nodes.forEach((n) => { ends.push(n.fen); walk(n.children); });
    walk(tree);
    const todo = ends.filter((f) => !fetchedNames.current.has(positionKey(f)));
    todo.forEach((f) => fetchedNames.current.add(positionKey(f)));
    todo.forEach((f) => {
      fetchOpening(f).then((o) => {
        if (o) setNames((prev) => new Map(prev).set(positionKey(f), `${o.eco} ${o.name}`.trim()));
      }).catch(() => {});
    });
  }, [tree]);

  // Opening at the current position
  useEffect(() => {
    if (fen === START_FEN) return;
    const controller = new AbortController();
    const t = setTimeout(() => {
      fetchOpening(fen, controller.signal).then((o) => { if (o) setOpening({ fen, ...o }); }).catch(() => {});
    }, 150);
    return () => { clearTimeout(t); controller.abort(); };
  }, [fen]);

  // Live engine in build mode only (it would give drill answers away)
  useLiveEngine(fen, { enabled: mode === 'build' });
  const live = useLive(useShallow((l) => ({ lines: l.lines, depth: l.depth, fen: l.fen, searching: l.searching, error: l.error, stable: l.stableEval })));

  // ── Navigation ──────────────────────────────────────────────────────────
  const reset = useCallback(() => {
    if (opponentTimer.current) clearTimeout(opponentTimer.current);
    setBase(START_FEN);
    setPath([]);
    setDrill((d) => ({ ...d, result: null, expected: null }));
  }, []);

  const goTo = useCallback((target: string) => {
    setBase(target);
    setPath([]);
  }, []);

  const back = useCallback(() => {
    setPath((p) => p.slice(0, -1));
    setDrill((d) => ({ ...d, result: null }));
  }, []);

  const toEnd = useCallback(() => {
    // Follow the first saved move from each position until the line ends.
    setPath((p) => {
      const out = [...p];
      let at = out.length ? out[out.length - 1].fen : base;
      for (let i = 0; i < 40; i++) {
        const next = byPos.get(positionKey(at))?.[0];
        const step = next && applyUci(at, next.move);
        if (!step) break;
        out.push(step);
        at = step.fen;
      }
      return out;
    });
  }, [byPos, base]);

  const forward = useCallback(() => {
    const next = byPos.get(positionKey(fen))?.[0];
    const step = next && applyUci(fen, next.move);
    if (step) setPath((p) => [...p, step]);
  }, [byPos, fen]);

  useEffect(() => {
    if (mode !== 'build') return;
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); back(); }
      if (e.key === 'ArrowRight') { e.preventDefault(); forward(); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, back, forward]);

  useEffect(() => () => { if (opponentTimer.current) clearTimeout(opponentTimer.current); }, []);

  // ── Build ───────────────────────────────────────────────────────────────
  function upsert(saved: RepertoireMove) {
    setMoves((prev) => [...prev.filter((m) => !(positionKey(m.fen) === positionKey(saved.fen) && m.move === saved.move)), saved]);
  }

  function onBuildMove(from: string, to: string): boolean {
    const c = new Chess(fen);
    let m;
    try { m = c.move({ from, to, promotion: 'q' }); } catch { return false; }
    const uci = m.from + m.to + (m.promotion ?? '');
    const isPlayerMove = (m.color === 'w') === (color === 'white');
    setPath((p) => [...p, { fen: c.fen(), san: m.san, from: m.from, to: m.to }]);
    addRepertoireMove({ fen: positionKey(fen), move: uci, san: m.san, color, isPlayerMove, notes: '' })
      .then(upsert)
      .catch(() => toast(`Couldn’t save ${m.san}`, 'error'));
    return true;
  }

  async function remove(n: TreeNode) {
    const mv = moves.find((m) => positionKey(m.fen) === positionKey(n.fenBefore) && m.move === n.moveUci);
    if (!mv) return;
    setMoves((prev) => prev.filter((m) => m.id !== mv.id));
    try {
      await deleteRepertoireMove(mv.fen, mv.move, color);
    } catch {
      setMoves((prev) => [...prev, mv]);
      toast(`Couldn’t delete ${mv.san}`, 'error');
    }
  }

  // ── Drill ───────────────────────────────────────────────────────────────
  function opponentReply(fromFen: string) {
    const saved = (byPos.get(positionKey(fromFen)) ?? []).filter((m) => !m.isPlayerMove);
    let step: Step | null = null;
    if (saved.length) step = applyUci(fromFen, saved[Math.floor(Math.random() * saved.length)].move);
    if (!step) {
      // Prefer a legal reply that lands somewhere you have prep.
      const c = new Chess(fromFen);
      const legal = c.moves({ verbose: true });
      if (!legal.length) return;
      const prepped = legal.filter((m) => prep.has(positionKey(m.after)));
      const pick = (prepped.length ? prepped : legal)[Math.floor(Math.random() * (prepped.length || legal.length))];
      step = { fen: pick.after, san: pick.san, from: pick.from, to: pick.to };
    }
    const s = step;
    setPath((p) => [...p, s]);
  }

  function startDrill() {
    setMode('drill');
    setBase(START_FEN);
    setPath([]);
    setDrill({ result: null, expected: null, correct: 0, total: 0 });
    if (color === 'black') opponentTimer.current = setTimeout(() => opponentReply(START_FEN), 400);
  }

  function stopDrill() {
    setMode('build');
    reset();
  }

  function onDrillMove(from: string, to: string): boolean {
    if (!playerTurn) return false;
    const expected = prep.get(positionKey(fen));
    const c = new Chess(fen);
    let m;
    try { m = c.move({ from, to, promotion: 'q' }); } catch { return false; }
    const uci = m.from + m.to + (m.promotion ?? '');
    if (expected && expected.move === uci) {
      const after = c.fen();
      setPath((p) => [...p, { fen: after, san: m.san, from: m.from, to: m.to }]);
      setDrill((d) => ({ result: 'correct', expected: null, correct: d.correct + 1, total: d.total + 1 }));
      opponentTimer.current = setTimeout(() => {
        setDrill((d) => ({ ...d, result: null }));
        if (!new Chess(after).isGameOver()) opponentReply(after);
      }, 600);
      return true;
    }
    setDrill((d) => ({ result: 'wrong', expected: expected?.san ?? null, correct: d.correct, total: d.total + 1 }));
    return false; // piece snaps back
  }

  // ── Import ──────────────────────────────────────────────────────────────
  async function scanGames() {
    setImporting(true);
    try { setCandidates(await importFromGames(color)); }
    catch { toast('Couldn’t scan your saved games', 'error'); }
    finally { setImporting(false); }
  }

  async function addCandidate(c: ImportCandidate) {
    setCandidates((prev) => prev?.filter((x) => !(x.fen === c.fen && x.move === c.move)) ?? null);
    try { upsert(await addRepertoireMove({ fen: c.fen, move: c.move, san: c.san, color, isPlayerMove: true, notes: '' })); }
    catch { toast(`Couldn’t add ${c.san}`, 'error'); }
  }

  // ── Render ──────────────────────────────────────────────────────────────
  const nav = useMemo(() => ({
    first: () => setPath([]), prev: back, next: forward, last: toEnd,
    canPrev: path.length > 0, canNext: (byPos.get(positionKey(fen))?.length ?? 0) > 0,
  }), [back, forward, toEnd, path.length, byPos, fen]);

  const you = { name: 'You', active: playerTurn };
  const them = { name: 'Opponent', active: !playerTurn };
  const lines = live.fen === fen ? live.lines : [];
  const openingHere = opening && opening.fen === fen && fen !== START_FEN ? opening : null;
  const pct = drill.total ? Math.round((drill.correct / drill.total) * 100) : null;

  const board = (
    <BoardArea
      fen={fen}
      orientation={color}
      lastMove={last ? { from: last.from, to: last.to } : null}
      onMove={mode === 'drill' ? onDrillMove : onBuildMove}
      animate
      evalCp={live.stable}
      showEval={mode === 'build'}
      top={them}
      bottom={you}
      nav={mode === 'build' ? nav : undefined}
      interactive={mode === 'build' || playerTurn}
      footer={openingHere ? <span><span className="font-mono text-fg-3">{openingHere.eco}</span> {openingHere.name}</span> : null}
    />
  );

  const panel = (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader
        title="Repertoire"
        actions={
          mode === 'build' ? (
            <button type="button" className="btn btn-primary btn-sm mr-1" onClick={startDrill} disabled={!prep.size}>
              <Dumbbell size={14} /> Drill
            </button>
          ) : (
            <button type="button" className="btn btn-secondary btn-sm mr-1" onClick={stopDrill}>
              <Hammer size={14} /> Build
            </button>
          )
        }
      />
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 md:overflow-hidden">
        <div className="segmented">
          {(['white', 'black'] as const).map((c) => (
            <button key={c} type="button" aria-pressed={color === c} onClick={() => { setColor(c); setMode('build'); reset(); }}>
              {c === 'white' ? 'White repertoire' : 'Black repertoire'}
            </button>
          ))}
        </div>

        {mode === 'build' ? (
          <>
            <EngineLines lines={lines} isWhiteToMove={whiteToMove(fen)} depth={live.fen === fen ? live.depth : null}
              searching={live.searching} error={live.error} rows={2} />
            <TablebaseCard fen={fen} />
            {prepHere ? (
              <p className="card px-3 py-2 text-[12.5px] text-fg-1">
                Your move here: <span className="font-mono font-semibold text-fg-0">{prepHere.san}</span>
              </p>
            ) : playerTurn && path.length > 0 ? (
              <p className="px-1 text-[12px] text-fg-3">No prep here yet. Play your move on the board to add it.</p>
            ) : null}

            <div className="card flex min-h-[180px] flex-1 flex-col overflow-hidden md:min-h-0">
              <div className="flex h-9 shrink-0 items-center justify-between border-b border-line px-3">
                <span className="text-[12px] font-semibold text-fg-1">Prep tree</span>
                <span className="tnum text-[11px] text-fg-3">{moves.length} moves</span>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1.5">
                {!loaded ? (
                  <p className="py-8 text-center text-[13px] text-fg-3">Loading…</p>
                ) : tree.length ? (
                  tree.map((n, i) => (
                    <Line key={i} start={n} activeKey={positionKey(fen)} names={names} onGo={goTo} onDelete={remove} />
                  ))
                ) : (
                  <p className="px-6 py-8 text-center text-[13px] leading-relaxed text-fg-3">
                    Play moves on the board to build your {color} repertoire — both your moves and the replies you expect.
                  </p>
                )}
              </div>
            </div>

            <div className="card shrink-0 p-2">
              {candidates === null ? (
                <button type="button" className="btn btn-ghost btn-sm w-full" onClick={scanGames} disabled={importing}>
                  <Download size={14} /> {importing ? 'Scanning saved games…' : 'Suggest moves from saved games'}
                </button>
              ) : candidates.length === 0 ? (
                <p className="px-2 py-1.5 text-[12px] text-fg-3">Nothing new in your saved games.</p>
              ) : (
                <div className="flex max-h-40 flex-col overflow-y-auto">
                  {candidates.map((c, i) => (
                    <div key={i} className="flex items-center justify-between rounded px-2 py-1 hover:bg-bg-3">
                      <span className="font-mono text-[12.5px] text-fg-0">{c.san} <span className="text-fg-3">×{c.count}</span></span>
                      <button type="button" className="btn btn-ghost btn-sm !h-7" onClick={() => addCandidate(c)}>Add</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="card grid grid-cols-2 divide-x divide-[var(--line)]">
              <div className="px-4 py-3">
                <p className="label">Score</p>
                <p className="tnum mt-1 text-[26px] font-semibold leading-none text-fg-0">{drill.correct}<span className="text-fg-3">/{drill.total}</span></p>
              </div>
              <div className="px-4 py-3">
                <p className="label">Accuracy</p>
                <p className="tnum mt-1 text-[26px] font-semibold leading-none text-fg-0">{pct == null ? '—' : `${pct}%`}</p>
              </div>
            </div>

            {drill.result === 'correct' && (
              <p key={`c${drill.total}`} className="card card-tone fade-up flex items-center gap-2 px-3 py-2.5 text-[13px] text-fg-0" style={{ '--tone': 'var(--pos)' } as React.CSSProperties}>
                <Check size={16} className="text-pos" /> Correct
              </p>
            )}
            {drill.result === 'wrong' && (
              <p key={`w${drill.total}`} className="card card-tone fade-up flex items-center gap-2 px-3 py-2.5 text-[13px] text-fg-0" style={{ '--tone': 'var(--neg)' } as React.CSSProperties}>
                <X size={16} className="text-neg" />
                {drill.expected ? <>Not your prep. You play <span className="font-mono font-semibold">{drill.expected}</span> here.</> : 'You have no prep for this position yet.'}
              </p>
            )}
            {!drill.result && (
              <p className="px-1 text-[12.5px] text-fg-2">
                {playerTurn ? 'Your move — play your prepared reply.' : 'Opponent to move…'}
              </p>
            )}

            <button type="button" className="btn btn-secondary w-full" onClick={startDrill}>
              <RotateCcw size={14} /> Restart from move 1
            </button>
            <p className="px-1 text-[12px] leading-relaxed text-fg-3">
              The opponent plays the replies you saved, or a random move when you saved none. The engine and your tree stay hidden until you go back to Build.
            </p>
          </>
        )}
      </div>
    </div>
  );

  return <Workspace board={board} panel={panel} />;
}
