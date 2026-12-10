'use client';

import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Eraser, Loader2, RotateCcw } from 'lucide-react';
import { Dialog } from './Dialog';
import { customPieces } from '@/lib/pieces';
import { useReview } from '@/store/review';
import { decodeImage } from '@/lib/vision/browser';
import type { BoardRect } from '@/lib/vision/image';
import {
  boardFromImage, emptyBoard, pieceName, possibleCastling, problems, squareName, toFen,
  type Board, type Castling, type Color,
} from '@/lib/vision/position';

const LIGHT = '#eeeed2';
const DARK = '#769656';
/** Squares the classifier was less sure of than this get an outline, so they're checked first. */
const UNSURE = 0.75;
const PALETTE = ['K', 'Q', 'R', 'B', 'N', 'P', 'k', 'q', 'r', 'b', 'n', 'p'];

interface Picture { url: string; width: number; height: number }
type Phase =
  | { kind: 'reading' }
  | { kind: 'edit'; rect: BoardRect | null; confidence: number[][] | null }
  | { kind: 'failed'; message: string };

/**
 * A picture of a chessboard → a position on the analysis board. The board is found and read in the
 * browser (lib/vision); this dialog shows the result next to the picture so a wrong square can be
 * fixed before Analyse. The editable grid is kept the way the picture shows it, so flipping "who's at
 * the bottom" only changes which squares the pieces stand on, not what you see.
 */
export function PositionFromImage({ file, onClose }: { file: Blob; onClose: () => void }) {
  const [picture, setPicture] = useState<Picture | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'reading' });
  const [grid, setGrid] = useState<Board>(emptyBoard);
  const [blackAtBottom, setBlackAtBottom] = useState(false);
  const [turn, setTurn] = useState<Color | null>(null);   // null: the side at the bottom
  const [castling, setCastling] = useState<Castling>({ K: true, Q: true, k: true, q: true });
  const [edited, setEdited] = useState<Set<number>>(() => new Set());
  const [tool, setTool] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const url = URL.createObjectURL(file);
    (async () => {
      try {
        const [img, vision] = await Promise.all([decodeImage(file), import('@/lib/vision/recognize')]);
        if (cancelled) return;
        setPicture({ url, width: img.width, height: img.height });
        const model = await vision.defaultModel();
        await new Promise((r) => setTimeout(r, 30));   // let "Reading the board…" paint first
        if (cancelled) return;
        const r = vision.recognize(img, model);
        if (cancelled) return;
        if (!r) {
          setPhase({ kind: 'failed', message: 'No chessboard found in that picture.' });
          return;
        }
        setGrid(r.grid);
        setBlackAtBottom(r.blackAtBottom);
        setPhase({ kind: 'edit', rect: r.rect, confidence: r.confidence });
      } catch {
        if (!cancelled) setPhase({ kind: 'failed', message: 'Couldn’t open that image.' });
      }
    })();
    return () => { cancelled = true; URL.revokeObjectURL(url); };
  }, [file]);

  const board = useMemo(() => boardFromImage(grid, blackAtBottom), [grid, blackAtBottom]);
  const side: Color = turn ?? (blackAtBottom ? 'b' : 'w');
  const allowed = useMemo(() => possibleCastling(board), [board]);
  const issues = useMemo(() => problems(board, side), [board, side]);
  const fen = toFen(board, side, castling);

  function place(r: number, c: number) {
    if (tool == null) return;
    setGrid((g) => {
      const next = g.map((row) => row.slice());
      next[r][c] = next[r][c] === tool ? '' : tool;
      return next;
    });
    setEdited((s) => new Set(s).add(r * 8 + c));
    setOpenError(null);
  }

  function analyse() {
    const err = useReview.getState().openPgn(fen, { flipped: blackAtBottom });
    if (err) { setOpenError(err); return; }
    onClose();
  }

  const rect = phase.kind === 'edit' ? phase.rect : null;
  const confidence = phase.kind === 'edit' ? phase.confidence : null;

  return (
    <Dialog title="Position from a picture" onClose={onClose} width={820}>
      <div className="-mx-1 max-h-[calc(100dvh-7.5rem)] overflow-y-auto px-1">
      {phase.kind === 'reading' && (
        <div className="flex items-center gap-2 py-10 text-[13px] text-fg-2" role="status">
          <Loader2 size={16} className="animate-spin" /> Reading the board…
        </div>
      )}

      {phase.kind === 'failed' && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[var(--r-sm)] border border-line bg-bg-1 p-3 text-[13px]">
          <span className="text-neg">{phase.message}</span>
          {picture && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPhase({ kind: 'edit', rect: null, confidence: null })}>
              Set it up by hand
            </button>
          )}
        </div>
      )}

      {phase.kind === 'edit' && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-1.5 max-md:mx-auto max-md:w-3/5">
            <span className="text-[12px] text-fg-3">{rect ? 'Found in your picture' : 'Your picture'}</span>
            {picture && <Crop picture={picture} rect={rect} />}
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] text-fg-3">
              {tool == null ? 'Pick a piece below, then click squares to fix them' : tool === '' ? 'Click squares to empty them' : `Click squares to place a ${pieceName(tool).toLowerCase()} — click again to clear`}
            </span>
            <EditBoard grid={grid} blackAtBottom={blackAtBottom} confidence={confidence} edited={edited} onSquare={place} placing={tool != null} />
          </div>

          <div className="flex flex-col gap-3 md:col-span-2">
            <div className="flex flex-wrap items-center gap-1" role="toolbar" aria-label="Pieces">
              {PALETTE.map((p) => (
                <button
                  key={p} type="button" aria-pressed={tool === p} aria-label={pieceName(p)} title={pieceName(p)}
                  onClick={() => setTool(tool === p ? null : p)}
                  className={`h-9 w-9 rounded-[var(--r-sm)] p-0.5 transition-[box-shadow,opacity] ${tool === p ? 'ring-2 ring-fg-0 ring-offset-2 ring-offset-bg-2' : 'opacity-80 hover:opacity-100'}`}
                  style={{ background: LIGHT }}
                >
                  {customPieces[(p === p.toUpperCase() ? 'w' : 'b') + p.toUpperCase()]()}
                </button>
              ))}
              <button
                type="button" aria-pressed={tool === ''} aria-label="Empty square" title="Empty square"
                onClick={() => setTool(tool === '' ? null : '')}
                className={`flex h-9 w-9 items-center justify-center rounded-[var(--r-sm)] bg-bg-3 text-fg-1 transition-[box-shadow,background-color] ${tool === '' ? 'ring-2 ring-fg-0 ring-offset-2 ring-offset-bg-2' : 'hover:bg-bg-4'}`}
              >
                <Eraser size={17} />
              </button>
              <button type="button" className="btn btn-ghost btn-sm ml-auto" onClick={() => { setGrid(emptyBoard()); setEdited(new Set()); }}>
                Clear board
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
              <button
                type="button" className="btn btn-secondary btn-sm"
                onClick={() => setBlackAtBottom((b) => !b)}
                title="If the picture shows the board from Black's side, or the other way round"
              >
                <RotateCcw size={14} /> {blackAtBottom ? 'Black' : 'White'} at the bottom
              </button>
              <div className="segmented w-[220px]" role="group" aria-label="Side to move">
                <button type="button" aria-pressed={side === 'w'} onClick={() => setTurn('w')}>White to move</button>
                <button type="button" aria-pressed={side === 'b'} onClick={() => setTurn('b')}>Black to move</button>
              </div>
              <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-fg-1">
                <legend className="sr-only">Castling rights</legend>
                {([['K', 'White O-O'], ['Q', 'White O-O-O'], ['k', 'Black O-O'], ['q', 'Black O-O-O']] as const).map(([k, label]) => (
                  <label key={k} className={`flex items-center gap-1.5 ${allowed[k] ? '' : 'opacity-40'}`} title={allowed[k] ? undefined : 'King or rook has left its starting square'}>
                    <input type="checkbox" checked={castling[k] && allowed[k]} disabled={!allowed[k]} onChange={(e) => setCastling((c) => ({ ...c, [k]: e.target.checked }))} />
                    {label}
                  </label>
                ))}
              </fieldset>
            </div>

            {(issues.length > 0 || openError) && (
              <ul className="flex flex-col gap-1 text-[12.5px] text-neg" aria-live="polite">
                {issues.map((m) => <li key={m}>{m}</li>)}
                {openError && <li>{openError}</li>}
              </ul>
            )}

            <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
              <code className="min-w-0 truncate text-[11.5px] text-fg-3" title={fen}>{fen}</code>
              <div className="flex shrink-0 gap-2">
                <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
                <button type="button" className="btn btn-primary" onClick={analyse} disabled={issues.length > 0}>
                  Analyse <ArrowRight size={15} />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      </div>
    </Dialog>
  );
}

/** The part of the picture the board was found in (or the whole picture), square. */
function Crop({ picture, rect }: { picture: Picture; rect: BoardRect | null }) {
  if (!rect) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={picture.url} alt="Your picture" className="max-h-[360px] w-full rounded-[var(--r-sm)] object-contain" />;
  }
  const w = rect.sx * 8, h = rect.sy * 8;
  return (
    <div className="relative aspect-square w-full overflow-hidden rounded-[var(--r-sm)] bg-bg-1">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={picture.url} alt="The board in your picture" draggable={false}
        className="absolute max-w-none select-none"
        style={{
          width: `${(picture.width / w) * 100}%`, height: `${(picture.height / h) * 100}%`,
          left: `${(-rect.x / w) * 100}%`, top: `${(-rect.y / h) * 100}%`,
        }}
      />
    </div>
  );
}

function EditBoard({ grid, blackAtBottom, confidence, edited, onSquare, placing }: {
  grid: Board; blackAtBottom: boolean; confidence: number[][] | null; edited: Set<number>;
  onSquare: (r: number, c: number) => void; placing: boolean;
}) {
  return (
    <div className="grid aspect-square w-full grid-cols-8 grid-rows-8 overflow-hidden rounded-[var(--r-sm)]" role="grid" aria-label="Recognised position">
      {grid.map((row, r) => row.map((p, c) => {
        // The square this cell is, given who's at the bottom (the grid is in picture order).
        const name = blackAtBottom ? squareName(7 - r, 7 - c) : squareName(r, c);
        const light = (r + c) % 2 === 0;
        const unsure = confidence && !edited.has(r * 8 + c) && confidence[r][c] < UNSURE;
        return (
          <button
            key={`${r}${c}`} type="button" role="gridcell"
            aria-label={`${name}: ${p ? pieceName(p) : 'empty'}${unsure ? ' (unsure)' : ''}`}
            onClick={() => onSquare(r, c)}
            className={`relative ${placing ? 'cursor-pointer' : 'cursor-default'}`}
            style={{ background: light ? LIGHT : DARK }}
          >
            {p && customPieces[(p === p.toUpperCase() ? 'w' : 'b') + p.toUpperCase()]()}
            {unsure && <span className="pointer-events-none absolute inset-[2px] rounded-[3px] border-2 border-[#e2a23b]" aria-hidden />}
            {c === 0 && <span className="pointer-events-none absolute left-[3px] top-[1px] text-[10px] font-semibold" style={{ color: light ? DARK : LIGHT }}>{name[1]}</span>}
            {r === 7 && <span className="pointer-events-none absolute bottom-[1px] right-[3px] text-[10px] font-semibold" style={{ color: light ? DARK : LIGHT }}>{name[0]}</span>}
          </button>
        );
      }))}
    </div>
  );
}
