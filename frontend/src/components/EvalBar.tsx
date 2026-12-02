'use client';

import { memo } from 'react';
import { MATE } from '@/lib/chess';

interface Props {
  /** Centipawns from White's perspective; null while unknown. */
  cp: number | null;
  height: number;
  orientation: 'white' | 'black';
}

/** Share of the bar that is White's, 0–100 (sigmoid so small edges still show). */
function whiteShare(cp: number) {
  if (cp >= MATE) return 100;
  if (cp <= -MATE) return 0;
  return 100 / (1 + Math.exp(-0.0045 * cp));
}

function label(cp: number) {
  if (Math.abs(cp) >= MATE) return `M${Math.abs(cp) - MATE}`;
  const p = Math.abs(cp) / 100;
  return p >= 10 ? p.toFixed(0) : p.toFixed(1);
}

function EvalBarImpl({ cp, height, orientation }: Props) {
  const share = cp == null ? 50 : Math.min(97, Math.max(3, whiteShare(cp)));
  const whiteAhead = (cp ?? 0) >= 0;
  const whiteAtBottom = orientation === 'white';
  // Label sits at the end of the bar belonging to whoever is ahead.
  const labelAtBottom = whiteAhead === whiteAtBottom;

  return (
    <div
      className="relative w-5 shrink-0 overflow-hidden rounded-[var(--r-sm)] bg-[#2b2b30]"
      style={{ height }}
      role="meter"
      aria-label="Evaluation"
      aria-valuenow={cp ?? 0}
    >
      <div
        className="absolute inset-x-0 bg-[#ececec] transition-[height] duration-300 ease-[var(--ease-out)]"
        style={{ height: `${share}%`, [whiteAtBottom ? 'bottom' : 'top']: 0 }}
      />
      <div className="absolute inset-x-0 top-1/2 h-px bg-[rgb(128_128_128/0.5)]" />
      {cp != null && (
        <span
          className="tnum absolute inset-x-0 text-center font-mono text-[9.5px] font-bold leading-none"
          style={{
            [labelAtBottom ? 'bottom' : 'top']: 5,
            color: whiteAhead ? '#2b2b30' : '#ececec',
          }}
        >
          {label(cp)}
        </span>
      )}
    </div>
  );
}

export const EvalBar = memo(EvalBarImpl);
