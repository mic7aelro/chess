'use client';

import { useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Eye, EyeOff, Flag, Flame, Loader2, RotateCcw, Sparkles, X } from 'lucide-react';
import { BoardArea } from '@/components/BoardArea';
import { EngineLines } from '@/components/EngineLines';
import { LEVELS, opponentName, playFen, usePlay, type Opponent } from '@/store/play';
import { STYLE_BOTS, STYLE_STRENGTH } from '@/lib/styleBots';
import { useLive, useLiveEngine } from '@/store/live';
import { useReview } from '@/store/review';
import { fetchOpening } from '@/lib/api';
import { moveNumber, whiteToMove, START_FEN } from '@/lib/chess';
import { PanelHeader } from '@/components/PanelHeader';

export function PlayBoard() {
  const p = usePlay(useShallow((s) => ({
    frames: s.frames, idx: s.idx, color: s.color, phase: s.phase, thinking: s.thinking, showEval: s.showEval, level: s.level,
    start: s.start, opponent: s.opponent,
  })));
  const move = usePlay((s) => s.move);
  const view = usePlay((s) => s.view);
  const fen = playFen(p);
  const watching = p.showEval || p.phase === 'over';
  useLiveEngine(fen, { enabled: watching });
  const evalCp = useLive((l) => l.stableEval);

  const frame = p.idx >= 0 ? p.frames[p.idx] : null;
  const engineName = opponentName(p.opponent, p.level);
  const wtm = whiteToMove(fen);
  const you = { name: 'You', active: p.phase === 'playing' && wtm === (p.color === 'white') };
  const engine = {
    name: engineName,
    active: p.phase === 'playing' && wtm !== (p.color === 'white'),
    note: p.thinking ? <span className="flex items-center gap-1.5"><Loader2 size={13} className="animate-spin" /> thinking</span> : null,
  };

  const nav = useMemo(() => ({
    first: () => view(-1),
    prev: () => view(p.idx - 1),
    next: () => view(p.idx + 1),
    last: () => view(p.frames.length - 1),
    canPrev: p.idx >= 0,
    canNext: p.idx < p.frames.length - 1,
  }), [view, p.idx, p.frames.length]);

  return (
    <BoardArea
      fen={fen}
      orientation={p.color}
      lastMove={frame ? { from: frame.from, to: frame.to } : null}
      onMove={move}
      animate
      evalCp={evalCp}
      showEval={watching}
      top={engine}
      bottom={you}
      nav={p.frames.length ? nav : undefined}
      interactive={p.phase === 'playing'}
    />
  );
}

export function PlayPanel() {
  const p = usePlay(useShallow((s) => ({
    phase: s.phase, color: s.color, level: s.level, frames: s.frames, idx: s.idx, outcome: s.outcome,
    showEval: s.showEval, error: s.error, opponent: s.opponent, start: s.start, botTags: s.botTags,
  })));
  const a = usePlay(useShallow((s) => ({
    setColor: s.setColor, setLevel: s.setLevel, begin: s.begin, resign: s.resign, reset: s.reset,
    toggleEval: s.toggleEval, view: s.view, pgn: s.pgn, setOpponent: s.setOpponent, setStart: s.setStart,
  })));
  const opening = useOpening(p.phase !== 'setup' ? playFen(p) : null);

  function review() {
    const pgn = a.pgn();
    a.reset();
    const r = useReview.getState();
    r.setReviewId(null);
    if (r.flipped !== (p.color === 'black')) r.flip(); // review from your side of the board
    r.review(pgn);
  }

  if (p.phase === 'setup') {
    return (
      <div className="flex h-full flex-col">
        <PanelHeader title="Play" />
        <div className="flex flex-col gap-5 p-4">
          <div className="flex flex-col gap-2">
            <span className="label">Opponent</span>
            <div className="segmented">
              {(['stockfish', 'tal', 'kasparov'] as Opponent[]).map((o) => (
                <button key={o} type="button" aria-pressed={p.opponent === o} onClick={() => a.setOpponent(o)}>
                  {o === 'stockfish' ? 'Stockfish' : STYLE_BOTS[o].name.replace(' style', '')}
                </button>
              ))}
            </div>
            <p className="text-[12px] leading-relaxed text-fg-3">
              {p.opponent === 'stockfish'
                ? 'Plain Stockfish, weakened to the strength you pick.'
                : `${STYLE_BOTS[p.opponent].blurb} A style inspired by ${p.opponent === 'tal' ? 'Mikhail Tal' : 'Garry Kasparov'}: Stockfish’s candidate moves, chosen for attack.`}
            </p>
          </div>
          {p.start && (
            <div className="flex flex-col gap-2">
              <span className="label">Start from</span>
              <div className="card flex items-center justify-between gap-2 px-3 py-2">
                <span className="truncate text-[12.5px] text-fg-1">{p.start.name}</span>
                <button type="button" className="icon-btn" onClick={() => a.setStart(null)} aria-label="Start from the initial position instead"><X size={15} /></button>
              </div>
            </div>
          )}
          <div className="flex flex-col gap-2">
            <span className="label">Play as</span>
            <div className="segmented">
              {(['white', 'black'] as const).map((c) => (
                <button key={c} type="button" aria-pressed={p.color === c} onClick={() => a.setColor(c)}>
                  {c === 'white' ? 'White' : 'Black'}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between">
              <span className="label">Strength</span>
              <span className="text-[12px] text-fg-2">{p.opponent === 'stockfish' ? LEVELS[p.level].elo : STYLE_STRENGTH[p.level]}</span>
            </div>
            <div className="segmented">
              {LEVELS.map((l, i) => (
                <button key={l.label} type="button" aria-pressed={p.level === i} onClick={() => a.setLevel(i)}>{l.label}</button>
              ))}
            </div>
          </div>
          <button type="button" className="btn btn-primary btn-lg mt-1 w-full" onClick={a.begin}>Start game</button>
          <p className="text-[12px] leading-relaxed text-fg-3">
            When the game ends, send it straight to a full review.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader
        title={p.phase === 'over' ? p.outcome : `Playing ${opponentName(p.opponent, p.level)}`}
        actions={
          <button type="button" className="icon-btn" onClick={a.toggleEval} title={p.showEval ? 'Hide engine' : 'Show engine'} aria-label={p.showEval ? 'Hide engine' : 'Show engine'}>
            {p.showEval ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
        {p.start && !opening && (
          <p className="truncate px-1 text-[12.5px] text-fg-1">{p.start.name}</p>
        )}
        {p.botTags && p.botTags.ply === p.idx && p.opponent !== 'stockfish' && (
          <p key={p.botTags.ply} className="card card-tone fade-up flex items-center gap-2 px-3 py-2 text-[12.5px] text-fg-0" style={{ '--tone': 'var(--c-mistake)' } as React.CSSProperties}>
            <Flame size={15} className="shrink-0" /> {STYLE_BOTS[p.opponent].name.replace(' style', '')} goes for it: {p.botTags.tags.join(', ')}
          </p>
        )}
        {opening && (
          <p className="truncate px-1 text-[12.5px] text-fg-1"><span className="font-mono text-fg-3">{opening.eco}</span> {opening.name}</p>
        )}
        {(p.showEval || p.phase === 'over') && <PlayLines fen={playFen(p)} />}
        {p.error && <p className="text-[12px] text-neg">{p.error}</p>}
        <div className="card min-h-[140px] flex-1 overflow-y-auto py-1">
          <PlayMoves />
        </div>
        {p.phase === 'playing' ? (
          <button type="button" className="btn btn-danger w-full" onClick={a.resign}><Flag size={15} /> Resign</button>
        ) : (
          <div className="flex gap-2">
            <button type="button" className="btn btn-secondary flex-1" onClick={a.reset}><RotateCcw size={15} /> New game</button>
            <button type="button" className="btn btn-primary flex-1" onClick={review} disabled={!p.frames.length}><Sparkles size={15} /> Review</button>
          </div>
        )}
      </div>
    </div>
  );
}

function PlayLines({ fen }: { fen: string }) {
  const live = useLive(useShallow((l) => ({ lines: l.lines, depth: l.depth, searching: l.searching, error: l.error, fen: l.fen })));
  return (
    <EngineLines lines={live.fen === fen ? live.lines : []} isWhiteToMove={whiteToMove(fen)}
      depth={live.fen === fen ? live.depth : null} searching={live.searching} error={live.error} rows={2} />
  );
}

function PlayMoves() {
  const { frames, idx, view, start } = usePlay(useShallow((s) => ({ frames: s.frames, idx: s.idx, view: s.view, start: s.start })));
  if (!frames.length) return <p className="px-4 py-8 text-center text-[13px] text-fg-3">Your move.</p>;
  const rows: { num: number; w?: number; b?: number }[] = [];
  let fen = start?.fen ?? START_FEN;
  frames.forEach((f, i) => {
    const num = moveNumber(fen);
    if (whiteToMove(fen)) rows.push({ num, w: i });
    else if (rows.length && rows[rows.length - 1].num === num) rows[rows.length - 1].b = i;
    else rows.push({ num, b: i });
    fen = f.fen;
  });
  return (
    <div>
      {rows.map((r) => (
        <div key={r.num} className="grid grid-cols-[2.5rem_1fr_1fr] items-center px-2">
          <span className="tnum pl-2 font-mono text-[12px] text-fg-3">{r.num}.</span>
          {r.w != null ? <button type="button" className="move-cell" aria-current={idx === r.w} onClick={() => view(r.w!)}>{frames[r.w].san}</button> : <span />}
          {r.b != null ? <button type="button" className="move-cell" aria-current={idx === r.b} onClick={() => view(r.b!)}>{frames[r.b].san}</button> : <span />}
        </div>
      ))}
    </div>
  );
}

function useOpening(fen: string | null) {
  const [state, setState] = useState<{ name: string; eco: string } | null>(null);
  useEffect(() => {
    if (!fen || fen === START_FEN) return;
    const controller = new AbortController();
    const t = setTimeout(() => {
      fetchOpening(fen, controller.signal).then((o) => { if (o) setState(o); }).catch(() => {});
    }, 200);
    return () => { clearTimeout(t); controller.abort(); };
  }, [fen]);
  return fen ? state : null;
}
