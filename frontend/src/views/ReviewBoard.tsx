'use client';

import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { Arrow } from 'react-chessboard';
import { BoardArea, type PlayerInfo } from '@/components/BoardArea';
import { selectDisplay, useReview } from '@/store/review';
import { useLive, useLiveEngine } from '@/store/live';
import { BAD, whiteToMove } from '@/lib/chess';

const BEST_ARROW = 'rgb(110 190 90 / 0.9)';
const ENGINE_ARROW = 'rgb(90 150 255 / 0.75)';

export function ReviewBoard() {
  const s = useReview(useShallow((s) => ({
    result: s.result, cursor: s.cursor, branch: s.branch, branchIdx: s.branchIdx,
    animate: s.animate, flipped: s.flipped, quickLoaded: s.quickLoaded,
  })));
  const actions = useReview(useShallow((s) => ({
    playMove: s.playMove, flip: s.flip, first: s.first, last: s.last, step: s.step,
  })));
  const display = useMemo(() => selectDisplay(s), [s]);
  useLiveEngine(display.fen);
  const live = useLive(useShallow((l) => ({ eval: l.eval, stable: l.stableEval, depth: l.depth, best: l.lines[0]?.uci, fen: l.fen })));

  const moves = useMemo(() => s.result?.moves ?? [], [s.result]);
  const analysed = !!s.result && !s.quickLoaded && moves.length > 0;

  // Eval bar: the review's own (deterministic) eval on the main line; live engine elsewhere.
  // stableEval holds the last settled value while a new search warms up, so the bar doesn't flicker.
  let evalCp: number | null;
  if (analysed && !display.exploring) {
    evalCp = display.move ? display.move.eval : (moves[0].eval_before ?? live.stable ?? 0);
  } else {
    evalCp = live.stable;
  }

  const arrows = useMemo<Arrow[]>(() => {
    const m = display.move;
    if (!display.exploring && m?.classification && BAD.has(m.classification) && m.best_uci) {
      return [{ startSquare: m.best_uci.slice(0, 2), endSquare: m.best_uci.slice(2, 4), color: BEST_ARROW }];
    }
    if ((display.exploring || !analysed) && live.best && live.fen === display.fen && (live.depth ?? 0) >= 12) {
      return [{ startSquare: live.best.slice(0, 2), endSquare: live.best.slice(2, 4), color: ENGINE_ARROW }];
    }
    return [];
  }, [display, analysed, live.best, live.fen, live.depth]);

  const { top, bottom } = useMemo(() => {
    const h = s.result?.headers ?? {};
    const wtm = whiteToMove(display.fen);
    const white: PlayerInfo = { name: h.White && h.White !== '?' ? h.White : 'White', elo: h.WhiteElo !== '?' ? h.WhiteElo : undefined, active: wtm };
    const black: PlayerInfo = { name: h.Black && h.Black !== '?' ? h.Black : 'Black', elo: h.BlackElo !== '?' ? h.BlackElo : undefined, active: !wtm };
    return s.flipped ? { top: white, bottom: black } : { top: black, bottom: white };
  }, [s.result, s.flipped, display.fen]);

  const maxCursor = moves.length;
  const exploring = display.exploring;
  const nav = useMemo(() => ({
    first: actions.first,
    last: actions.last,
    prev: () => actions.step(-1),
    next: () => actions.step(1),
    canPrev: exploring || s.cursor > 0,
    canNext: exploring
      ? s.branchIdx < (s.branch?.frames.length ?? 0) - 1
      : s.cursor < maxCursor || (!!s.branch && s.cursor === s.branch.at && maxCursor === s.cursor),
  }), [actions, exploring, s.cursor, s.branchIdx, s.branch, maxCursor]);

  const footer = useMemo(() => {
    if (exploring) return <span>Side line · <span className="kbd">Esc</span> back to the game</span>;
    const named = [...moves.slice(0, s.cursor)].reverse().find((m) => m.opening_name);
    const op = named ?? (s.cursor > 0 && s.result?.opening ? { opening_name: s.result.opening.name, opening_eco: s.result.opening.eco } : null);
    return op?.opening_name ? <span><span className="font-mono text-fg-3">{op.opening_eco}</span> {op.opening_name}</span> : null;
  }, [exploring, moves, s.cursor, s.result]);

  return (
    <BoardArea
      fen={display.fen}
      orientation={s.flipped ? 'black' : 'white'}
      lastMove={display.lastMove}
      onMove={actions.playMove}
      animate={s.animate}
      arrows={arrows}
      badge={!display.exploring ? display.move?.classification ?? null : null}
      evalCp={evalCp}
      top={top}
      bottom={bottom}
      nav={nav}
      onFlip={actions.flip}
      footer={footer}
    />
  );
}
