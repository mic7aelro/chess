'use client';

import { memo, useEffect, useMemo, useRef } from 'react';
import { X } from 'lucide-react';
import type { MoveEval } from '@/types';
import type { Frame } from '@/store/review';
import { CLASSIFICATION_COLOR, ClassificationIcon } from './ClassificationIcon';
import { BAD, CLASSIFICATION_LABEL, NOTABLE, moveNumber, positionKey, whiteToMove } from '@/lib/chess';

interface Props {
  moves: MoveEval[];
  startFen: string;
  cursor: number;
  exploring: boolean;
  onSelect: (cursor: number) => void;
  branch?: { at: number; frames: Frame[] } | null;
  branchIdx?: number;
  onSelectBranch?: (idx: number) => void;
  onCloseBranch?: () => void;
  /** normalised FEN → SAN from the user's repertoire */
  prep?: Map<string, string>;
}

interface Row {
  num: number;
  white?: { move: MoveEval; cursor: number };
  black?: { move: MoveEval; cursor: number };
}

function MoveListImpl({ moves, startFen, cursor, exploring, onSelect, branch, branchIdx = -1, onSelectBranch, onCloseBranch, prep }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  const { rows, fenBefore } = useMemo(() => {
    const rows: Row[] = [];
    const fenBefore: string[] = [];
    moves.forEach((move, i) => {
      const before = i === 0 ? startFen : moves[i - 1].fen;
      fenBefore.push(before);
      const num = moveNumber(before);
      const entry = { move, cursor: i + 1 };
      if (whiteToMove(before)) rows.push({ num, white: entry });
      else if (rows.length && rows[rows.length - 1].num === num && !rows[rows.length - 1].black) rows[rows.length - 1].black = entry;
      else rows.push({ num, black: entry });
    });
    return { rows, fenBefore };
  }, [moves, startFen]);

  useEffect(() => {
    // Scroll only the list's own box. scrollIntoView would also scroll the page, which on a phone
    // (board above, panel below) drags the board and its arrows off screen on every move.
    const el = ref.current?.querySelector<HTMLElement>('[aria-current="true"]');
    const box = ref.current?.parentElement;
    if (!el || !box || box.scrollHeight <= box.clientHeight) return;
    const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top;
    const bottom = top + el.offsetHeight;
    if (top < 0) box.scrollTop += top;
    else if (bottom > box.clientHeight) box.scrollTop += bottom - box.clientHeight;
  }, [cursor, branchIdx, exploring]);

  const active = exploring ? -1 : cursor;
  const branchAfterRow = branch ? rows.findIndex((r) => r.black?.cursor === branch.at || (!r.black && r.white?.cursor === branch.at)) : -1;
  const branchMidRow = branch ? rows.findIndex((r) => r.black && r.white?.cursor === branch.at) : -1;

  const sideLine = branch && branch.frames.length > 0 && (
    <SideLine
      frames={branch.frames}
      startFen={branch.at === 0 ? startFen : moves[branch.at - 1].fen}
      activeIdx={exploring ? branchIdx : -1}
      onSelect={onSelectBranch}
      onClose={onCloseBranch}
    />
  );

  if (!moves.length && !branch) {
    return <p className="px-4 py-10 text-center text-[13px] text-fg-3">No moves yet. Drag a piece to start a line.</p>;
  }

  return (
    <div ref={ref} className="flex flex-col py-1">
      {branch && branch.at === 0 && sideLine}
      {rows.map((row, r) => (
        <div key={r}>
          <div className="grid grid-cols-[2.5rem_1fr_1fr] items-center px-2">
            <span className="tnum pl-2 font-mono text-[12px] text-fg-3">{row.num}.</span>
            {row.white ? (
              <Cell entry={row.white} active={active === row.white.cursor} onSelect={onSelect}
                prepSan={prep?.get(positionKey(fenBefore[row.white.cursor - 1]))} />
            ) : <span className="move-cell text-fg-3">…</span>}
            {row.black ? (
              <Cell entry={row.black} active={active === row.black.cursor} onSelect={onSelect}
                prepSan={prep?.get(positionKey(fenBefore[row.black.cursor - 1]))} />
            ) : <span />}
          </div>
          {r === branchMidRow && sideLine}
          {r === branchAfterRow && branch && branch.at !== 0 && sideLine}
        </div>
      ))}
    </div>
  );
}

const Cell = memo(function Cell({ entry, active, onSelect, prepSan }: {
  entry: { move: MoveEval; cursor: number };
  active: boolean;
  onSelect: (cursor: number) => void;
  prepSan?: string;
}) {
  const { move } = entry;
  const cls = move.classification;
  const notable = cls && NOTABLE.has(cls);
  const outOfPrep = prepSan != null && !move.is_book && move.san !== prepSan;
  return (
    <button
      type="button"
      className="move-cell"
      aria-current={active}
      onClick={() => onSelect(entry.cursor)}
      title={cls ? CLASSIFICATION_LABEL[cls] + (move.best_san && BAD.has(cls) ? ` · best was ${move.best_san}` : '') : undefined}
    >
      {notable && (
        <span className="flex shrink-0 items-center justify-center rounded-full" style={{ width: 15, height: 15, backgroundColor: CLASSIFICATION_COLOR[cls] }}>
          <ClassificationIcon classification={cls} size={10} color="#fff" />
        </span>
      )}
      <span className="truncate" style={notable ? { color: CLASSIFICATION_COLOR[cls] } : undefined}>{move.san}</span>
      {outOfPrep && (
        <span className="ml-auto shrink-0 font-sans text-[10px] font-semibold text-[var(--c-inaccuracy)]" title={`Your prep: ${prepSan}`}>
          prep {prepSan}
        </span>
      )}
    </button>
  );
});

function SideLine({ frames, startFen, activeIdx, onSelect, onClose }: {
  frames: Frame[];
  startFen: string;
  activeIdx: number;
  onSelect?: (idx: number) => void;
  onClose?: () => void;
}) {
  const items = frames.map((f, i) => {
    const before = i === 0 ? startFen : frames[i - 1].fen;
    const white = whiteToMove(before);
    const showNum = i === 0 || white;
    return { f, i, label: showNum ? `${moveNumber(before)}${white ? '.' : '…'}` : null };
  });
  return (
    <div className="fade-up mx-3 my-1 flex items-start gap-2 rounded-[var(--r-sm)] border border-line bg-bg-1 py-1.5 pl-3 pr-1">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-0.5 gap-y-0.5">
        {items.map(({ f, i, label }) => (
          <span key={i} className="flex items-center">
            {label && <span className="tnum mr-0.5 font-mono text-[11px] text-fg-3">{label}</span>}
            <button
              type="button"
              onClick={() => onSelect?.(i)}
              aria-current={activeIdx === i}
              className="rounded px-1 py-0.5 font-mono text-[12px] text-fg-1 transition-colors hover:bg-bg-3 hover:text-fg-0 aria-[current=true]:bg-bg-4 aria-[current=true]:text-fg-0"
            >
              {f.san}
            </button>
          </span>
        ))}
      </div>
      {onClose && (
        <button type="button" onClick={onClose} className="icon-btn !h-6 !w-6 shrink-0" title="Discard side line (Esc)" aria-label="Discard side line">
          <X size={13} />
        </button>
      )}
    </div>
  );
}

export const MoveList = memo(MoveListImpl);
