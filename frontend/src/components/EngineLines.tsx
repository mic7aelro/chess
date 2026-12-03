'use client';

import { memo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { defaultPieces } from 'react-chessboard';
import type { TopLine } from '@/types';
import { formatEval } from '@/lib/chess';
import { useLive } from '@/store/live';
import { useEngineSettings } from '@/store/engine';
import { EngineSwitch } from './EngineSwitch';
import { useEngineDownload } from '@/lib/engine/assets';

interface Props {
  lines: TopLine[];
  isWhiteToMove: boolean;
  depth?: number | null;
  searching?: boolean;
  error?: string | null;
  /** Number of placeholder rows while the first depth arrives. */
  rows?: number;
  onPlayLine?: (moves: string[]) => void;
}

function PieceGlyph({ san, white }: { san: string; white: boolean }) {
  const letter = san.match(/^[NBRQK]/)?.[0];
  if (!letter) return null;
  const Svg = defaultPieces[(white ? 'w' : 'b') + letter];
  return Svg ? (
    <span className="inline-flex h-[14px] w-[14px] shrink-0 items-center justify-center align-middle">
      <Svg svgStyle={{ width: 14, height: 14, display: 'block' }} />
    </span>
  ) : null;
}

function SanToken({ san, white, num }: { san: string; white: boolean; num?: string }) {
  const hasPiece = /^[NBRQK]/.test(san);
  return (
    <span className="inline-flex shrink-0 items-center">
      {num && <span className="tnum mr-1 text-fg-3">{num}</span>}
      {hasPiece && <PieceGlyph san={san} white={white} />}
      <span>{hasPiece ? san.slice(1) : san}</span>
    </span>
  );
}

/** Shared by real rows and placeholders so the box keeps its height while a new position starts searching. */
const CHIP = 'mt-px h-6 w-[52px] shrink-0 rounded-[var(--r-xs)]';

function evalChip(cp: number) {
  // White's perspective: light chip when White is better, dark when Black is.
  if (cp > 0) return 'bg-[#ececec] text-[#1a1a1d]';
  if (cp < 0) return 'bg-[#2b2b30] text-[#ececec] ring-1 ring-inset ring-line-strong';
  return 'bg-bg-4 text-fg-0';
}

/** One engine line: eval chip + moves (click to play them on the board). Also used by the move verdict. */
export const LineRow = memo(function LineRow({ line, isWhiteToMove, onPlay, label }: {
  line: TopLine; isWhiteToMove: boolean; onPlay?: (m: string[]) => void; label?: string;
}) {
  const [open, setOpen] = useState(false);
  const moves = line.moves?.length ? line.moves : [line.san];
  return (
    <div className="group flex items-start gap-2 px-3 py-[7px]">
      {label && <span className="mt-[4px] w-[46px] shrink-0 text-[11px] font-medium text-fg-3">{label}</span>}
      <span className={`${CHIP} tnum text-center font-mono text-[11.5px] font-bold leading-6 ${evalChip(line.eval)}`}>
        {formatEval(line.eval)}
      </span>
      <button
        type="button"
        onClick={() => onPlay?.(moves)}
        disabled={!onPlay}
        title={onPlay ? 'Play this line on the board' : undefined}
        className={`min-w-0 flex-1 text-left font-mono text-[12.5px] leading-[20px] text-fg-1 ${onPlay ? 'cursor-pointer hover:text-fg-0' : ''} ${open ? 'flex flex-wrap gap-x-1.5' : 'flex gap-x-1.5 overflow-hidden [mask-image:linear-gradient(to_right,black_85%,transparent)]'}`}
      >
        {moves.map((san, j) => {
          const white = isWhiteToMove ? j % 2 === 0 : j % 2 === 1;
          return <SanToken key={j} san={san} white={white} />;
        })}
      </button>
      {moves.length > 4 && (
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="icon-btn !h-5 !w-5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
          aria-label={open ? 'Collapse line' : 'Expand line'}
        >
          <ChevronDown size={13} className={open ? 'rotate-180' : ''} />
        </button>
      )}
    </div>
  );
});

function EngineStatus({ error, depth, searching }: Pick<Props, 'error' | 'depth' | 'searching'>) {
  const loading = useLive((l) => l.loadingEngine);
  const full = useEngineSettings((s) => s.flavor === 'full');
  const download = useEngineDownload((d) => d.progress);
  const text = error ? 'offline'
    : download != null ? `downloading ${Math.round(download * 100)}%`
      : loading ? (full ? 'starting engine…' : 'loading engine…')
      : depth != null ? `depth ${depth}` : searching ? 'starting…' : '';
  return <span className="tnum font-mono text-[11px] text-fg-2">{text}</span>;
}

function EngineLinesImpl({ lines, isWhiteToMove, depth, searching, error, rows = 3, onPlayLine }: Props) {
  return (
    <div className="card">
      <div className="flex h-9 items-center justify-between border-b border-line px-3">
        <span className="flex items-center gap-1.5">
          <span className={`h-1.5 w-1.5 rounded-full ${error ? 'bg-neg' : searching ? 'pulse-dot bg-pos' : 'bg-fg-3'}`} />
          <EngineSwitch />
        </span>
        <EngineStatus error={error} depth={depth} searching={searching} />
      </div>
      <div className="divide-y divide-[var(--line)]">
        {lines.length > 0
          ? lines.map((line, i) => <LineRow key={i} line={line} isWhiteToMove={isWhiteToMove} onPlay={onPlayLine} />)
          : Array.from({ length: rows }, (_, i) => (
            <div key={i} className="flex items-center gap-2 px-3 py-[7px]">
              <span className={`${CHIP} bg-bg-3`} />
              <span className="h-3 flex-1 rounded bg-bg-3" style={{ maxWidth: `${80 - i * 15}%` }} />
            </div>
          ))}
      </div>
      {error && <p className="border-t border-line px-3 py-2 text-[12px] text-fg-2">{error}</p>}
    </div>
  );
}

export const EngineLines = memo(EngineLinesImpl);
