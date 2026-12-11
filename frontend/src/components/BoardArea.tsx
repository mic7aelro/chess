'use client';

import { memo, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDownUp, ChevronFirst, ChevronLast, ChevronLeft, ChevronRight } from 'lucide-react';
import type { Arrow } from 'react-chessboard';
import { Board, type Premove } from './Board';
import { EvalBar } from './EvalBar';
import type { Classification } from '@/types';

export interface PlayerInfo { name: string; elo?: string; active?: boolean; note?: React.ReactNode }

interface Props {
  fen: string;
  orientation: 'white' | 'black';
  lastMove?: { from: string; to: string } | null;
  onMove?: (from: string, to: string) => boolean;
  animate?: boolean;
  arrows?: Arrow[];
  badge?: Classification | null;
  evalCp?: number | null;
  showEval?: boolean;
  top?: PlayerInfo | null;
  bottom?: PlayerInfo | null;
  nav?: { first: () => void; prev: () => void; next: () => void; last: () => void; canPrev: boolean; canNext: boolean };
  onFlip?: () => void;
  interactive?: boolean;
  premove?: Premove | null;
  footer?: React.ReactNode;
}

const STRIP = 34;   // player strip height
const CONTROLS = 44;
const GAP = 8;
const BAR = 20;

/** Board column: player strips, eval bar + board, navigation. Sizes the board to fit. */
function BoardAreaImpl(p: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(0);
  /** Player strips and controls grow with the board on big screens, so they stay in proportion (CSS zoom: their own heights scale too). */
  const [k, setK] = useState(1);
  const showEval = p.showEval ?? true;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Phones: the page scrolls, so the board takes the width, but no more than the screen shows above the tab bar
    // (landscape phones and the iPhone Duo's screens are short: strips and controls must stay in view).
    const main = el.closest('main');
    const measure = () => {
      const { width, height } = el.getBoundingClientRect();
      const mobile = window.innerWidth < 768;
      const w = width - (showEval ? BAR + GAP : 0);
      const scale = mobile ? 1 : Math.min(1.4, Math.max(1, height / 1000));
      const reserved = (STRIP * 2 + CONTROLS) * scale + GAP * 3;
      let h = height - reserved;
      if (mobile) {
        h = w;
        if (main) {
          const cs = getComputedStyle(main);
          const visible = main.clientHeight - parseFloat(cs.paddingBottom) - (el.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop);
          h = Math.min(w, visible - reserved);
        }
      }
      setK(scale);
      setSize(Math.max(200, Math.floor(Math.min(w, h))));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (main) ro.observe(main);
    return () => ro.disconnect();
  }, [showEval]);

  return (
    <div ref={ref} className="flex h-full w-full items-center justify-center">
      {size > 0 && (
        <div className="flex flex-col" style={{ gap: GAP, width: size + (showEval ? BAR + GAP : 0) }}>
          <Strip player={p.top} offset={showEval} k={k} />
          <div className="flex" style={{ gap: GAP }}>
            {showEval && <EvalBar cp={p.evalCp ?? null} height={size} orientation={p.orientation} />}
            <Board
              fen={p.fen}
              orientation={p.orientation}
              size={size}
              lastMove={p.lastMove}
              onMove={p.onMove}
              animate={p.animate}
              arrows={p.arrows}
              badge={p.badge}
              interactive={p.interactive}
              premove={p.premove}
            />
          </div>
          <Strip player={p.bottom} offset={showEval} k={k} />
          <div className="flex items-center justify-between" style={{ height: CONTROLS, paddingLeft: showEval ? (BAR + GAP) / k : 0, zoom: k }}>
            <div className="min-w-0 flex-1 truncate text-[12px] text-fg-2">{p.footer}</div>
            <div className="flex items-center gap-0.5">
              {p.nav && (
                <>
                  <button type="button" className="icon-btn" onClick={p.nav.first} disabled={!p.nav.canPrev} aria-label="First move" title="First move (↑)"><ChevronFirst size={18} /></button>
                  <button type="button" className="icon-btn" onClick={p.nav.prev} disabled={!p.nav.canPrev} aria-label="Previous move" title="Previous move (←)"><ChevronLeft size={20} /></button>
                  <button type="button" className="icon-btn" onClick={p.nav.next} disabled={!p.nav.canNext} aria-label="Next move" title="Next move (→)"><ChevronRight size={20} /></button>
                  <button type="button" className="icon-btn" onClick={p.nav.last} disabled={!p.nav.canNext} aria-label="Last move" title="Last move (↓)"><ChevronLast size={18} /></button>
                </>
              )}
              {p.onFlip && (
                <button type="button" className="icon-btn ml-1" onClick={p.onFlip} aria-label="Flip board" title="Flip board (F)"><ArrowDownUp size={16} /></button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Strip({ player, offset, k }: { player?: PlayerInfo | null; offset: boolean; k: number }) {
  return (
    <div className="flex items-center gap-2" style={{ height: STRIP, paddingLeft: offset ? (BAR + GAP) / k : 0, zoom: k }}>
      {player && (
        <>
          <span className={`h-2 w-2 shrink-0 rounded-full transition-colors ${player.active ? 'bg-pos' : 'bg-transparent'}`} />
          <span className="truncate text-[14px] font-semibold text-fg-0">{player.name}</span>
          {player.elo && <span className="tnum shrink-0 text-[13px] text-fg-2">{player.elo}</span>}
          {player.note && <span className="ml-auto shrink-0 text-[12px] text-fg-2">{player.note}</span>}
        </>
      )}
    </div>
  );
}

export const BoardArea = memo(BoardAreaImpl);
