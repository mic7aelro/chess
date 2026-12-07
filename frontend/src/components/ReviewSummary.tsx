'use client';

import { memo, useMemo } from 'react';
import { Flame } from 'lucide-react';
import type { AnalysisResult, Classification } from '@/types';
import { CLASSIFICATION_COLOR, ClassificationIcon } from './ClassificationIcon';
import { CLASSIFICATION_LABEL, whiteToMove } from '@/lib/chess';

const ORDER: Classification[] = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];

function name(v: string | undefined, fallback: string) {
  return v && v !== '?' ? v : fallback;
}

function ReviewSummaryImpl({ result, onJump, habits, missedAttacks, onJumpMissed }: {
  result: AnalysisResult;
  onJump?: (cls: Classification, side: 'w' | 'b') => void;
  /** Your mistakes split by your own model (lib/personal.ts): habits you'd repeat vs. one-off slips. */
  habits?: { side: 'w' | 'b'; habit: number; slip: number } | null;
  /** Mistakes where the best move was an attack and the move played wasn't (lib/missedAttacks.ts), per side. */
  missedAttacks?: { w: number; b: number } | null;
  onJumpMissed?: (side: 'w' | 'b') => void;
}) {
  const counts = useMemo(() => {
    const c = { w: {} as Partial<Record<Classification, number>>, b: {} as Partial<Record<Classification, number>> };
    result.moves.forEach((m, i) => {
      if (!m.classification) return;
      const before = i === 0 ? result.starting_fen : result.moves[i - 1].fen;
      const side = whiteToMove(before) ? c.w : c.b;
      side[m.classification] = (side[m.classification] ?? 0) + 1;
    });
    return c;
  }, [result]);

  const rows = ORDER.filter((k) => (counts.w[k] ?? 0) + (counts.b[k] ?? 0) > 0);
  const h = result.headers;

  return (
    <div className="card overflow-hidden">
      <div className="grid grid-cols-2 divide-x divide-[var(--line)]">
        {([
          ['w', name(h.White, 'White'), h.WhiteElo, result.white],
          ['b', name(h.Black, 'Black'), h.BlackElo, result.black],
        ] as const).map(([side, player, elo, stats]) => (
          <div key={side} className={`px-4 py-3.5 ${side === 'b' ? 'text-right' : ''}`}>
            <div className={`flex items-center gap-2 ${side === 'b' ? 'flex-row-reverse' : ''}`}>
              <span className={`h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-line-strong ${side === 'w' ? 'bg-[#ececec]' : 'bg-[#2b2b30]'}`} />
              <span className="truncate text-[13px] font-semibold text-fg-0">{player}</span>
              {elo && elo !== '?' && <span className="tnum shrink-0 text-[12px] text-fg-2">{elo}</span>}
            </div>
            <p className="tnum mt-2 text-[30px] font-semibold leading-none tracking-tight text-fg-0">{stats.accuracy.toFixed(1)}</p>
            <p className="mt-1.5 text-[12px] text-fg-2">
              accuracy · played like <span className="tnum text-fg-1">{stats.elo}</span>
            </p>
          </div>
        ))}
      </div>
      <div className="border-t border-line px-2 py-1.5">
        {rows.map((k) => {
          const w = counts.w[k] ?? 0;
          const b = counts.b[k] ?? 0;
          return (
            <div key={k} className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-2 py-[3px]">
              <button type="button" disabled={!w || !onJump} onClick={() => onJump?.(k, 'w')}
                className="tnum justify-self-start rounded px-1.5 font-mono text-[13px] font-semibold enabled:hover:bg-bg-3"
                style={{ color: w ? CLASSIFICATION_COLOR[k] : 'var(--fg-3)' }}>
                {w}
              </button>
              <span className="flex items-center gap-2 text-[12px] text-fg-1">
                <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full" style={{ backgroundColor: CLASSIFICATION_COLOR[k] }}>
                  <ClassificationIcon classification={k} size={11} color="#fff" />
                </span>
                <span className="w-[68px]">{CLASSIFICATION_LABEL[k]}</span>
              </span>
              <button type="button" disabled={!b || !onJump} onClick={() => onJump?.(k, 'b')}
                className="tnum justify-self-end rounded px-1.5 font-mono text-[13px] font-semibold enabled:hover:bg-bg-3"
                style={{ color: b ? CLASSIFICATION_COLOR[k] : 'var(--fg-3)' }}>
                {b}
              </button>
            </div>
          );
        })}
      </div>
      {missedAttacks && missedAttacks.w + missedAttacks.b > 0 && (
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 border-t border-line px-4 py-2">
          {(['w', 'b'] as const).map((side) => (
            <button key={side} type="button" disabled={!missedAttacks[side] || !onJumpMissed} onClick={() => onJumpMissed?.(side)}
              className={`tnum rounded px-1.5 font-mono text-[13px] font-semibold enabled:hover:bg-bg-3 ${side === 'w' ? 'order-1 justify-self-start' : 'order-3 justify-self-end'}`}
              style={{ color: missedAttacks[side] ? 'var(--c-mistake)' : 'var(--fg-3)' }}>
              {missedAttacks[side]}
            </button>
          ))}
          <span className="order-2 flex items-center gap-2 text-[12px] text-fg-1" title="Mistakes where the best move was a check, sacrifice, pawn storm or king attack, and the move played wasn’t">
            <Flame size={14} className="text-[var(--c-mistake)]" /> Missed attacks
          </span>
        </div>
      )}
      {habits && habits.habit + habits.slip > 0 && (
        <p className="border-t border-line px-4 py-2.5 text-[12.5px] text-fg-1">
          Your mistakes: <span className="font-semibold text-[#ff8a3d]">{habits.habit} {habits.habit === 1 ? 'habit' : 'habits'}</span>
          <span className="text-fg-3"> · </span>
          <span className="font-semibold">{habits.slip} {habits.slip === 1 ? 'slip' : 'slips'}</span>
          <span className="block text-[11.5px] text-fg-3">Habits are mistakes your model expected you to make: the ones worth drilling.</span>
        </p>
      )}
      {(result.engine || result.depth) && (
        <p className="tnum border-t border-line px-4 py-2 text-[11.5px] text-fg-3">
          {[result.engine ?? 'Stockfish (server)', result.depth ? `depth ${result.depth}` : null,
            result.duration_ms ? `${(result.duration_ms / 1000).toFixed(1)} s` : null].filter(Boolean).join(' · ')}
        </p>
      )}
    </div>
  );
}

export const ReviewSummary = memo(ReviewSummaryImpl);
