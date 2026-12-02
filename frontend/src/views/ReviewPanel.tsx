'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Chess } from 'chess.js';
import { ArrowRight, Download, FilePlus2, Save, Sparkles } from 'lucide-react';
import { selectDisplay, useReview } from '@/store/review';
import { useLive } from '@/store/live';
import { EngineLines } from '@/components/EngineLines';
import { EvalGraph } from '@/components/EvalGraph';
import { MoveList } from '@/components/MoveList';
import { ReviewSummary } from '@/components/ReviewSummary';
import { SaveDialog } from '@/components/SaveDialog';
import { CLASSIFICATION_COLOR, ClassificationIcon } from '@/components/ClassificationIcon';
import { useToast } from '@/components/Toast';
import { getRepertoire } from '@/lib/library';
import { fetchTablebase, type TablebaseResult } from '@/lib/api';
import { BAD, CLASSIFICATION_LABEL, START_FEN, buildPgn, formatEval, pieceCount, positionKey, whiteToMove } from '@/lib/chess';
import type { AnalysisResult, Classification, MoveEval } from '@/types';

export function ReviewPanel() {
  const s = useReview(useShallow((s) => ({
    result: s.result, cursor: s.cursor, branch: s.branch, branchIdx: s.branchIdx,
    quickLoaded: s.quickLoaded, running: s.running, pgn: s.pgn, reviewId: s.reviewId,
  })));
  const display = useMemo(() => selectDisplay(s), [s]);
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();

  const analysed = !!s.result && !s.quickLoaded && s.result.moves.length > 0;
  const hasGame = !!s.result && s.result.moves.length > 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader
        title={hasGame ? gameTitle(s.result!) : 'Analysis board'}
        actions={
          <>
            {analysed && (
              <>
                <button type="button" className="icon-btn" onClick={() => setSaving(true)} aria-label="Save to library" title="Save to library"><Save size={17} /></button>
                <button type="button" className="icon-btn" onClick={() => exportJson(s.result!, s.pgn)} aria-label="Export analysis as JSON" title="Export JSON"><Download size={17} /></button>
              </>
            )}
            {(s.result || s.branch) && (
              <button type="button" className="icon-btn" onClick={() => useReview.getState().clear()} aria-label="New analysis" title="New analysis"><FilePlus2 size={17} /></button>
            )}
          </>
        }
      />

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 md:overflow-hidden">
        <LiveLines fen={display.fen} />

        {s.running && <ProgressCard />}

        {!s.running && !hasGame && <ImportCard />}

        {analysed && !display.exploring && (
          s.cursor === 0
            ? <ReviewSummary result={s.result!} onJump={jumpTo} />
            : display.move && <Verdict move={display.move} cursor={s.cursor} />
        )}

        {analysed && (
          <EvalGraph moves={s.result!.moves} cursor={display.exploring ? s.branch!.at : s.cursor} onSelect={useReview.getState().goTo} />
        )}

        {s.quickLoaded && hasGame && !s.running && (
          <button type="button" className="btn btn-primary btn-lg w-full" onClick={() => useReview.getState().review()}>
            <Sparkles size={16} /> Review with Stockfish
          </button>
        )}

        <Tablebase fen={display.fen} />

        <div className="card flex min-h-[160px] flex-1 flex-col overflow-hidden md:min-h-0">
          <div className="min-h-0 flex-1 overflow-y-auto">
            <MovesFor />
          </div>
          {!s.result && s.branch && s.branch.frames.length > 0 && !s.running && (
            <div className="border-t border-line p-2">
              <button
                type="button"
                className="btn btn-primary w-full"
                onClick={() => useReview.getState().review(buildPgn(START_FEN, s.branch!.frames.map((f) => f.san)))}
              >
                Review these moves <ArrowRight size={15} />
              </button>
            </div>
          )}
        </div>
      </div>

      {saving && s.result && (
        <SaveDialog
          result={s.result}
          pgn={s.pgn}
          onClose={() => setSaving(false)}
          onSaved={(id) => { useReview.getState().setReviewId(id); setSaving(false); toast('Saved to your library', 'success'); }}
        />
      )}
    </div>
  );
}

export function PanelHeader({ title, actions }: { title: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-line pl-4 pr-2">
      <h1 className="min-w-0 truncate text-[14px] font-semibold text-fg-0">{title}</h1>
      <div className="flex shrink-0 items-center">{actions}</div>
    </div>
  );
}

function gameTitle(r: AnalysisResult) {
  const h = r.headers;
  const w = h.White && h.White !== '?' ? h.White : null;
  const b = h.Black && h.Black !== '?' ? h.Black : null;
  return w && b ? <>{w} <span className="font-normal text-fg-3">vs</span> {b}</> : 'Game review';
}

function jumpTo(cls: Classification, side: 'w' | 'b') {
  const { result, cursor, goTo } = useReview.getState();
  if (!result) return;
  const idx = result.moves.map((m, i) => ({ m, i })).filter(({ m, i }) => {
    const before = i === 0 ? result.starting_fen : result.moves[i - 1].fen;
    return m.classification === cls && whiteToMove(before) === (side === 'w');
  }).map(({ i }) => i + 1);
  if (!idx.length) return;
  goTo(idx.find((c) => c > cursor) ?? idx[0]);
}

function LiveLines({ fen }: { fen: string }) {
  const live = useLive(useShallow((l) => ({ lines: l.lines, depth: l.depth, searching: l.searching, error: l.error, fen: l.fen })));
  const playSan = useReview((s) => s.playSan);
  const lines = live.fen === fen ? live.lines : [];
  return (
    <EngineLines
      lines={lines}
      isWhiteToMove={whiteToMove(fen)}
      depth={live.fen === fen ? live.depth : null}
      searching={live.searching}
      error={live.error}
      onPlayLine={playSan}
    />
  );
}

function Verdict({ move, cursor }: { move: MoveEval; cursor: number }) {
  const cls = move.classification;
  if (!cls) return null;
  const color = CLASSIFICATION_COLOR[cls];
  const phrase: Record<Classification, string> = {
    brilliant: 'is brilliant', great: 'is a great move', best: 'is the best move', excellent: 'is excellent',
    good: 'is good', book: 'is a book move', inaccuracy: 'is an inaccuracy', mistake: 'is a mistake',
    miss: 'is a missed win', blunder: 'is a blunder',
  };
  const showBest = BAD.has(cls) && move.best_san && move.best_san !== move.san;
  function tryBest() {
    const st = useReview.getState();
    st.goTo(cursor - 1);
    st.playSan([move.best_san!]);
  }
  return (
    <div key={cursor} className="card fade-up flex items-center gap-3 px-3 py-2.5" style={{ boxShadow: `inset 3px 0 0 ${color}` }}>
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: color }}>
        <ClassificationIcon classification={cls} size={16} color="#fff" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13.5px] text-fg-0">
          <span className="font-mono font-semibold">{move.san}</span> {phrase[cls]}
        </p>
        <p className="tnum text-[12px] text-fg-2">
          {move.opening_name && cls === 'book' ? move.opening_name : (
            <>Eval {formatEval(move.eval)}{move.cp_loss > 0 && !['book', 'best', 'brilliant', 'great'].includes(cls) ? ` · −${(move.cp_loss / 100).toFixed(2)} vs best` : ''}</>
          )}
        </p>
      </div>
      {showBest && (
        <button type="button" className="btn btn-secondary btn-sm shrink-0" onClick={tryBest} title="Play the engine's move as a side line">
          Best: <span className="font-mono">{move.best_san}</span>
        </button>
      )}
    </div>
  );
}

function ProgressCard() {
  const { progress, cancel } = useReview(useShallow((s) => ({ progress: s.progress, cancel: s.cancelReview })));
  const pct = progress && progress.total ? Math.round((progress.analyzed / progress.total) * 100) : 0;
  return (
    <div className="card fade-up flex flex-col gap-2.5 p-3.5">
      <div className="flex items-center justify-between text-[13px]">
        <span className="font-medium text-fg-0">Reviewing game…</span>
        <span className="tnum font-mono text-[12px] text-fg-2">
          {progress?.total ? `${progress.analyzed}/${progress.total} positions` : 'starting'}
        </span>
      </div>
      <div className="relative h-1 overflow-hidden rounded-full bg-bg-4">
        {pct > 0
          ? <div className="h-full rounded-full bg-fg-0 transition-[width] duration-200" style={{ width: `${pct}%` }} />
          : <div className="sheen absolute inset-y-0 w-1/3 rounded-full bg-fg-2" />}
      </div>
      <button type="button" className="btn btn-ghost btn-sm self-end" onClick={cancel}>Cancel</button>
    </div>
  );
}

function ImportCard() {
  const { pgn, error, setPgn, review, load } = useReview(useShallow((s) => ({
    pgn: s.pgn, error: s.error, setPgn: s.setPgn, review: s.review, load: s.load,
  })));
  const [localError, setLocalError] = useState<string | null>(null);

  function quickLoad() {
    const text = pgn.trim();
    if (!text) return;
    setLocalError(null);
    const parts = text.split(/\s+/);
    if (parts.length >= 4 && parts[0].split('/').length === 8) {
      try {
        const fen = new Chess(text).fen();
        load({ headers: {}, starting_fen: fen, initial_lines: [], moves: [], white: { accuracy: 0, elo: 0 }, black: { accuracy: 0, elo: 0 } },
          { pgn: '', quick: true });
      } catch { setLocalError('That FEN isn’t a legal position.'); }
      return;
    }
    try {
      const chess = new Chess();
      chess.loadPgn(text);
      const history = chess.history({ verbose: true });
      if (!history.length) { setLocalError('No moves found in that PGN.'); return; }
      const headers = chess.getHeaders() as Record<string, string>;
      const start = history[0].before;
      const moves: MoveEval[] = history.map((m, i) => ({
        ply: i + 1, san: m.san, uci: m.lan, from_sq: m.from, to_sq: m.to, eval: 0, cp_loss: 0,
        classification: null, is_book: false, fen: m.after, top_lines: [], alt_lines: [],
      }));
      load({ headers, starting_fen: start, initial_lines: [], moves, white: { accuracy: 0, elo: 0 }, black: { accuracy: 0, elo: 0 } },
        { pgn: text, quick: true });
    } catch {
      setLocalError('Couldn’t read that PGN.');
    }
  }

  const err = localError ?? error;
  return (
    <div className="card flex flex-col gap-3 p-3">
      <textarea
        className="field h-36 resize-none font-mono text-[12px] leading-relaxed"
        placeholder={'Paste a PGN or FEN\n\n1. e4 e5 2. Nf3 Nc6 …'}
        value={pgn}
        onChange={(e) => { setPgn(e.target.value); setLocalError(null); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) review(); }}
        aria-label="PGN or FEN"
        spellCheck={false}
      />
      {err && <p className="text-[12px] text-neg">{err}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn btn-primary flex-1" onClick={() => review()} disabled={!pgn.trim()}>
          <Sparkles size={15} /> Review game
        </button>
        <button type="button" className="btn btn-secondary" onClick={quickLoad} disabled={!pgn.trim()} title="Step through the moves without a full review">
          Open
        </button>
      </div>
      <p className="text-[12px] text-fg-3">
        Or move pieces on the board to explore with the engine. <span className="kbd">⌘</span> <span className="kbd">↵</span> reviews.
      </p>
    </div>
  );
}

function MovesFor() {
  const s = useReview(useShallow((s) => ({
    result: s.result, cursor: s.cursor, branch: s.branch, branchIdx: s.branchIdx,
  })));
  const actions = useReview(useShallow((s) => ({ goTo: s.goTo, goToBranch: s.goToBranch, exitBranch: s.exitBranch })));
  const prep = useRepertoirePrep(!!s.result && s.result.moves.length > 0);
  const exploring = !!s.branch && s.branchIdx >= 0;
  const onSelect = useCallback((c: number) => actions.goTo(c), [actions]);
  return (
    <MoveList
      moves={s.result?.moves ?? []}
      startFen={s.result?.starting_fen ?? START_FEN}
      cursor={s.cursor}
      exploring={exploring}
      onSelect={onSelect}
      branch={s.branch}
      branchIdx={s.branchIdx}
      onSelectBranch={actions.goToBranch}
      onCloseBranch={actions.exitBranch}
      prep={prep}
    />
  );
}

function useRepertoirePrep(enabled: boolean) {
  const [prep, setPrep] = useState<Map<string, string> | undefined>();
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    Promise.all([getRepertoire('white'), getRepertoire('black')])
      .then(([w, b]) => {
        if (cancelled) return;
        const map = new Map<string, string>();
        [...w, ...b].forEach((m) => map.set(positionKey(m.fen), m.san));
        setPrep(map.size ? map : undefined);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [enabled]);
  return prep;
}

function Tablebase({ fen }: { fen: string }) {
  const [tb, setTb] = useState<{ fen: string; data: TablebaseResult } | null>(null);
  const few = pieceCount(fen) <= 7;
  useEffect(() => {
    if (!few) return;
    const controller = new AbortController();
    const t = setTimeout(() => {
      fetchTablebase(fen, controller.signal).then((data) => { if (data) setTb({ fen, data }); }).catch(() => {});
    }, 150);
    return () => { clearTimeout(t); controller.abort(); };
  }, [fen, few]);
  if (!few || !tb || tb.fen !== fen) return null;
  const { category, dtm, dtz } = tb.data;
  const label: Record<string, string> = { win: 'Win', loss: 'Loss', draw: 'Draw', 'cursed-win': 'Cursed win', 'blessed-loss': 'Blessed loss' };
  const n = dtm != null ? Math.ceil(Math.abs(dtm) / 2) : null;
  const suffix = n != null ? ` in ${n} move${n === 1 ? '' : 's'}` : dtz != null ? ` · DTZ ${Math.abs(dtz)}` : '';
  const tone = category === 'win' ? 'text-pos' : category === 'loss' ? 'text-neg' : 'text-fg-1';
  return (
    <div className="card flex items-center gap-2 px-3 py-2 text-[12.5px]">
      <span className="label">Tablebase</span>
      <span className={`font-semibold ${tone}`}>{label[category] ?? category}{suffix}</span>
      <span className="text-fg-3">for the side to move</span>
    </div>
  );
}

function exportJson(result: AnalysisResult, pgn: string) {
  const moves = result.moves.map((m, i) => {
    const before = i === 0 ? result.starting_fen : result.moves[i - 1].fen;
    return {
      move_number: Number(before.split(' ')[5] ?? 1),
      color: whiteToMove(before) ? 'white' : 'black',
      san: m.san,
      classification: m.classification,
      label: m.classification ? CLASSIFICATION_LABEL[m.classification] : null,
      eval_before: m.eval_before ?? (i ? result.moves[i - 1].eval : 0),
      eval_after: m.eval,
      cp_loss: m.cp_loss,
      best: m.best_san ?? null,
    };
  });
  const data = {
    metadata: { ...result.headers, opening: result.opening ?? null, exported_at: new Date().toISOString() },
    pgn,
    accuracy: { white: result.white.accuracy, black: result.black.accuracy },
    played_like: { white: result.white.elo, black: result.black.elo },
    moves,
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${result.headers.White ?? 'White'}_vs_${result.headers.Black ?? 'Black'}.json`.replace(/\s+/g, '_');
  a.click();
  URL.revokeObjectURL(url);
}
