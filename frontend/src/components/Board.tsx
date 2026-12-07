'use client';

import dynamic from 'next/dynamic';
import { memo, useMemo, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import type { Arrow } from 'react-chessboard';
import { customPieces } from '@/lib/pieces';
import { CLASSIFICATION_COLOR, ClassificationIcon } from './ClassificationIcon';
import type { Classification } from '@/types';

const Chessboard = dynamic(() => import('react-chessboard').then((m) => m.Chessboard), {
  ssr: false,
  loading: () => <div className="h-full w-full rounded-[var(--r-sm)] bg-bg-2" />,
});

export interface BoardProps {
  fen: string;
  orientation: 'white' | 'black';
  size: number;
  lastMove?: { from: string; to: string } | null;
  onMove?: (from: string, to: string) => boolean;
  animate?: boolean;
  arrows?: Arrow[];
  badge?: Classification | null;
  interactive?: boolean;
  /** Premoves: while it's the other side's turn, your move is queued instead of played. */
  premove?: Premove | null;
}

export interface Premove {
  side: 'w' | 'b';
  queued: { from: string; to: string } | null;
  onQueue: (move: { from: string; to: string } | null) => void;
}

const NO_MARKS: Record<string, true> = {};
const LIGHT = '#eeeed2';
const DARK = '#769656';
const LAST_FROM = 'rgb(255 221 87 / 0.38)';
const LAST_TO = 'rgb(255 221 87 / 0.52)';
const PREMOVE = 'rgb(70 130 220 / 0.6)';

function squareCenter(square: string, orientation: 'white' | 'black') {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  const col = orientation === 'white' ? file : 7 - file;
  const row = orientation === 'white' ? 7 - rank : rank;
  return { col, row };
}

function BoardImpl({
  fen, orientation, size, lastMove, onMove, animate = false, arrows = [], badge, interactive = true, premove,
}: BoardProps) {
  // Selection and right-click marks belong to the position they were made in.
  const [sel, setSel] = useState<{ fen: string; sq: string | null }>({ fen, sq: null });
  const [marks, setMarks] = useState<{ fen: string; squares: Record<string, true> }>({ fen, squares: {} });
  const selected = sel.fen === fen ? sel.sq : null;
  const marked = marks.fen === fen ? marks.squares : NO_MARKS;
  const setSelected = (sq: string | null) => setSel({ fen, sq });
  const setMarked = (squares: Record<string, true>) => setMarks({ fen, squares });

  const chess = useMemo(() => {
    try { return new Chess(fen); } catch { return null; }
  }, [fen]);

  // Premove mode: the other side is to move and you may queue yours.
  const premoving = !!premove && !!chess && chess.turn() !== premove.side;

  // A queued premove is shown played: the piece already stands on its target square.
  const queued = premoving ? premove!.queued : null;
  const shown = useMemo(() => {
    if (!queued || !chess) return fen;
    const piece = chess.get(queued.from as Square);
    if (!piece) return fen;
    const c = new Chess(fen);
    c.remove(queued.from as Square);
    return c.put(piece, queued.to as Square) ? c.fen() : fen;
  }, [fen, chess, queued]);

  const targets = useMemo(() => {
    if (!selected || !chess || premoving) return [];
    return chess.moves({ square: selected as Square, verbose: true }).map((m) => ({ sq: m.to, capture: !!m.captured }));
  }, [selected, chess, premoving]);

  const checkSquare = useMemo(() => {
    if (!chess || !chess.inCheck()) return null;
    const turn = chess.turn();
    for (const row of chess.board()) for (const p of row) if (p && p.type === 'k' && p.color === turn) return p.square;
    return null;
  }, [chess]);

  const squareStyles = useMemo(() => {
    const s: Record<string, React.CSSProperties> = {};
    if (lastMove) {
      s[lastMove.from] = { backgroundColor: LAST_FROM };
      s[lastMove.to] = { backgroundColor: LAST_TO };
    }
    if (checkSquare) s[checkSquare] = { background: 'radial-gradient(circle, rgb(230 50 40 / 0.85) 0%, rgb(230 50 40 / 0.4) 45%, transparent 72%)' };
    if (selected) s[selected] = { ...s[selected], boxShadow: 'inset 0 0 0 100vmax rgb(255 221 87 / 0.45)' };
    for (const { sq, capture } of targets) {
      s[sq] = {
        ...s[sq],
        backgroundImage: capture
          ? 'radial-gradient(circle, transparent 62%, rgb(0 0 0 / 0.22) 62%)'
          : 'radial-gradient(circle, rgb(0 0 0 / 0.2) 24%, transparent 25%)',
        cursor: 'pointer',
      };
    }
    if (queued) for (const sq of [queued.from, queued.to]) s[sq] = { ...s[sq], backgroundColor: PREMOVE };
    for (const sq of Object.keys(marked)) s[sq] = { ...s[sq], boxShadow: 'inset 0 0 0 100vmax rgb(226 70 60 / 0.55)' };
    return s;
  }, [lastMove, checkSquare, selected, targets, marked, queued]);

  function tryMove(from: string, to: string) {
    setSelected(null);
    if (premoving) {
      // Dragging the queued piece on again moves it from where it really stands.
      const start = queued && from === queued.to ? queued.from : from;
      if (start !== to) premove!.onQueue({ from: start, to });
      else premove!.onQueue(null);
      return false;
    }
    return onMove ? onMove(from, to) : false;
  }

  const own = (square: string) => chess?.get(square as Square)?.color === premove?.side;

  function onSquareClick({ square }: { square: string }) {
    if (premoving) {
      // Pick one of your pieces, then any other square; anything else cancels the premove.
      if (selected && square !== selected && !own(square)) { tryMove(selected, square); return; }
      if (own(square) && square !== selected) { premove!.onQueue(null); setSelected(square); return; }
      setSelected(null);
      premove!.onQueue(null);
      return;
    }
    if (!interactive) return;
    setMarked({});
    if (selected && targets.some((t) => t.sq === square)) {
      tryMove(selected, square);
      return;
    }
    if (square === selected) { setSelected(null); return; }
    const piece = chess?.get(square as Square);
    setSelected(piece && piece.color === chess?.turn() ? square : null);
  }

  const notation = Math.max(9, Math.round(size / 8 * 0.19));
  const badgeSize = Math.max(16, Math.round(size / 8 * 0.42));
  const badgePos = badge && lastMove ? squareCenter(lastMove.to, orientation) : null;

  return (
    <div className="relative select-none" style={{ width: size, height: size }}>
      <Chessboard
        options={{
          position: shown,
          boardOrientation: orientation,
          squareStyles,
          arrows,
          darkSquareStyle: { backgroundColor: DARK },
          lightSquareStyle: { backgroundColor: LIGHT },
          boardStyle: { borderRadius: 'var(--r-sm)', overflow: 'hidden' },
          alphaNotationStyle: { fontSize: notation, fontWeight: 600 },
          numericNotationStyle: { fontSize: notation, fontWeight: 600 },
          darkSquareNotationStyle: { color: LIGHT },
          lightSquareNotationStyle: { color: DARK },
          pieces: customPieces,
          allowDragging: interactive || premoving,
          canDragPiece: premoving ? ({ piece }) => piece.pieceType[0] === premove!.side : undefined,
          animationDurationInMs: animate ? 140 : 0,
          showAnimations: animate,
          clearArrowsOnPositionChange: true,
          onSquareClick,
          onSquareRightClick: ({ square }) => {
            if (premove?.queued) { premove.onQueue(null); return; }
            const next = { ...marked };
            if (next[square]) delete next[square]; else next[square] = true;
            setMarked(next);
          },
          onPieceDrag: () => setSelected(null),
          onPieceDrop: ({ sourceSquare, targetSquare }) => (targetSquare ? tryMove(sourceSquare, targetSquare) : false),
        }}
      />
      {badge && badgePos && (
        <span
          key={`${fen}-${badge}`}
          className="pop-in pointer-events-none absolute z-10 flex items-center justify-center rounded-full shadow-[0_2px_6px_rgb(0_0_0/0.45)]"
          style={{
            width: badgeSize,
            height: badgeSize,
            left: ((badgePos.col + 1) * size) / 8 - badgeSize * 0.62,
            top: (badgePos.row * size) / 8 - badgeSize * 0.38,
            backgroundColor: CLASSIFICATION_COLOR[badge],
          }}
          aria-label={badge}
        >
          <ClassificationIcon classification={badge} size={Math.round(badgeSize * 0.62)} color="#fff" />
        </span>
      )}
    </div>
  );
}

export const Board = memo(BoardImpl);
