'use client';

import { memo, useMemo, useRef, useState } from 'react';
import type { MoveEval } from '@/types';
import { CLASSIFICATION_COLOR } from './ClassificationIcon';
import { BAD, MATE, formatEval } from '@/lib/chess';

interface Props {
  moves: MoveEval[];
  cursor: number;
  onSelect: (cursor: number) => void;
  height?: number;
}

const W = 1000; // viewBox width; the SVG stretches to its container

/** Map an eval to y in [0, 1] (0 = top, White winning). Soft-clipped so ±5 pawns fills the chart. */
function yOf(cp: number) {
  const c = cp >= MATE ? 1200 : cp <= -MATE ? -1200 : cp;
  const t = 2 / (1 + Math.exp(-c / 260)) - 1; // −1…1
  return 0.5 - t * 0.46;
}

function EvalGraphImpl({ moves, cursor, onSelect, height = 96 }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const n = moves.length;

  const { area, line, dots } = useMemo(() => {
    const pts = [0, ...moves.map((m) => m.eval)].map((cp, i) => [n ? (i / n) * W : 0, yOf(cp) * height] as const);
    const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
    const area = `${line}L${W},${height}L0,${height}Z`;
    const dots = moves
      .map((m, i) => ({ m, i: i + 1 }))
      .filter(({ m }) => m.classification && (BAD.has(m.classification) || m.classification === 'brilliant' || m.classification === 'great'))
      .map(({ m, i }) => ({ x: pts[i][0], y: pts[i][1], color: CLASSIFICATION_COLOR[m.classification!], i }));
    return { area, line, dots };
  }, [moves, n, height]);

  function idxAt(clientX: number) {
    const r = ref.current!.getBoundingClientRect();
    return Math.round(Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * n);
  }

  const shown = hover ?? cursor;
  const hoverMove = hover != null && hover > 0 ? moves[hover - 1] : null;
  const pct = (i: number) => (n ? (i / n) * 100 : 0);

  return (
    <div
      ref={ref}
      className="relative cursor-pointer touch-none select-none overflow-hidden rounded-[var(--r-sm)] bg-[#2b2b30]"
      style={{ height }}
      onPointerMove={(e) => setHover(idxAt(e.clientX))}
      onPointerLeave={() => setHover(null)}
      onPointerDown={(e) => onSelect(idxAt(e.clientX))}
      role="slider"
      aria-label="Evaluation graph"
      aria-valuemin={0}
      aria-valuemax={n}
      aria-valuenow={cursor}
      tabIndex={-1}
    >
      <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full">
        <path d={area} fill="#ececec" />
        <path d={line} fill="none" stroke="#bdbdbd" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <line x1={0} x2={W} y1={height / 2} y2={height / 2} stroke="rgb(128 128 128 / 0.45)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      </svg>
      {/* Overlays in CSS pixels so dots stay round */}
      <div className="pointer-events-none absolute inset-y-0 w-px bg-[var(--fg-2)]" style={{ left: `${pct(shown)}%` }} />
      {dots.map((d) => (
        <span
          key={d.i}
          className="pointer-events-none absolute h-[7px] w-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-[#1a1a1d]"
          style={{ left: `${pct(d.i)}%`, top: d.y, backgroundColor: d.color }}
        />
      ))}
      {hoverMove && (
        <div
          className="tnum pointer-events-none absolute top-1.5 z-10 rounded-[var(--r-xs)] bg-bg-0/90 px-1.5 py-0.5 font-mono text-[11px] text-fg-0 shadow"
          style={{ left: `clamp(4px, calc(${pct(hover!)}% - 34px), calc(100% - 72px))` }}
        >
          {hoverMove.san} {formatEval(hoverMove.eval)}
        </div>
      )}
    </div>
  );
}

export const EvalGraph = memo(EvalGraphImpl);
