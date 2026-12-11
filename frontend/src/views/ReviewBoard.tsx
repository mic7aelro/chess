'use client';

import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { Arrow } from 'react-chessboard';
import { BoardArea, type PlayerInfo } from '@/components/BoardArea';
import { selectDisplay, useReview } from '@/store/review';
import { useLive, useLiveEngine } from '@/store/live';
import { BAD, CLASSIFICATION_LABEL, whiteToMove } from '@/lib/chess';
import { CLASSIFICATION_COLOR, ClassificationIcon } from '@/components/ClassificationIcon';
import type { AnalysisResult } from '@/types';

const BEST_ARROW = 'rgb(110 190 90 / 0.9)';
const ENGINE_ARROW = 'rgb(90 150 255 / 0.75)';

export function ReviewBoard() {
  const s = useReview(useShallow((s) => ({
    result: s.result, cursor: s.cursor, branch: s.branch, branchIdx: s.branchIdx,
    animate: s.animate, flipped: s.flipped, quickLoaded: s.quickLoaded,
  })));
  const actions = useReview(useShallow((s) => ({
    playMove: s.playMove, flip: s.flip, first: s.first, last: s.last, step: s.step, exitBranch: s.exitBranch,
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
    const stats = analysed ? s.result! : null;
    const white: PlayerInfo = { name: h.White && h.White !== '?' ? h.White : 'White', elo: h.WhiteElo !== '?' ? h.WhiteElo : undefined, active: wtm, note: stats && <GameStats side={stats.white} /> };
    const black: PlayerInfo = { name: h.Black && h.Black !== '?' ? h.Black : 'Black', elo: h.BlackElo !== '?' ? h.BlackElo : undefined, active: !wtm, note: stats && <GameStats side={stats.black} /> };
    return s.flipped ? { top: white, bottom: black } : { top: black, bottom: white };
  }, [s.result, s.flipped, display.fen, analysed]);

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
    // A button, not only the Esc hint: phones have no Esc key, and on narrow screens the hint was cut to "back to …".
    if (exploring) return (
      <span className="inline-flex max-w-full items-center gap-1.5">
        <span className="max-lg:hidden">Side line ·</span>
        <button type="button" onClick={actions.exitBranch} className="shrink-0 font-medium text-fg-1 underline decoration-line-strong underline-offset-2 hover:text-fg-0">Back to game</button>
        <span className="max-md:hidden"><span className="kbd">Esc</span></span>
      </span>
    );
    const named = [...moves.slice(0, s.cursor)].reverse().find((m) => m.opening_name);
    const op = named ?? (s.cursor > 0 && s.result?.opening ? { opening_name: s.result.opening.name, opening_eco: s.result.opening.eco } : null);
    const opening = op?.opening_name ? <span><span className="font-mono text-fg-3">{op.opening_eco}</span> {op.opening_name}</span> : null;
    // Phones: the verdict card is below the board, out of sight, so name the move's class right here.
    const m = analysed ? display.move : null;
    const cls = m?.classification;
    if (!m || !cls || cls === 'book') return opening;
    return (
      <>
        <span className="inline-flex max-w-full items-center gap-1.5 align-middle md:hidden">
          <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: CLASSIFICATION_COLOR[cls] }}>
            <ClassificationIcon classification={cls} size={11} color="#fff" />
          </span>
          <span className="truncate text-[13px]">
            <span className="font-mono font-semibold text-fg-0">{m.san}</span>{' '}
            <span className="font-semibold" style={{ color: CLASSIFICATION_COLOR[cls] }}>{CLASSIFICATION_LABEL[cls]}</span>
          </span>
        </span>
        {opening && <span className="max-md:hidden">{opening}</span>}
      </>
    );
  }, [exploring, actions.exitBranch, moves, s.cursor, s.result, analysed, display.move]);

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

/** Accuracy and the rating the side played like, beside each player's name once the game is reviewed. */
function GameStats({ side }: { side: AnalysisResult['white'] }) {
  return (
    <span className="tnum" title={`Accuracy ${side.accuracy.toFixed(1)}% · played like ${side.elo}`}>
      <span className="font-semibold text-fg-0">{side.accuracy.toFixed(1)}%</span>
      <span className="text-fg-3"> · </span>
      <span className="text-fg-1">{side.elo}</span>
      <span className="text-fg-3"> elo</span>
    </span>
  );
}
