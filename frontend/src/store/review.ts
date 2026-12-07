'use client';

import { create } from 'zustand';
import { Chess } from 'chess.js';
import type { AnalysisResult, GameSource, MoveEval } from '@/types';
import { streamReview } from '@/lib/api';
import { REVIEW_DEPTH, reviewGame, type ReviewProgress } from '@/lib/engine/review';
import { EngineError } from '@/lib/engine/uci';
import { resetPool } from '@/lib/engine/engines';
import { openPending, readPending, startSession, type ReviewSession } from '@/lib/engine/background';
import { canRunLocally, engineFlavor } from '@/store/engine';
import { updateReviewAnalysis } from '@/lib/library';
import { START_FEN, sanToMove, tryMove } from '@/lib/chess';

export interface Frame { fen: string; san: string; from: string; to: string; uci: string }

export type View = 'review' | 'play' | 'train' | 'games' | 'library' | 'repertoire';

interface ReviewState {
  view: View;

  /** Loaded game (analysed or quick-loaded). null = empty analysis board. */
  result: AnalysisResult | null;
  pgn: string;
  reviewId: string | null;
  /** Where the loaded game came from when it was opened from outside the library (chess.com). */
  source: GameSource | null;
  quickLoaded: boolean;

  /** Main-line position: 0 = start, i = after move i. */
  cursor: number;
  /** A side line the user played on the board, branching from main-line position `at`. */
  branch: { at: number; frames: Frame[] } | null;
  /** Index into branch.frames, or -1 when viewing the main line. */
  branchIdx: number;
  /** Animate pieces for the last navigation (single steps only). */
  animate: boolean;
  flipped: boolean;

  running: boolean;
  progress: ReviewProgress | null;
  error: string | null;

  setView: (v: View) => void;
  setPgn: (pgn: string) => void;
  load: (result: AnalysisResult, opts: { pgn: string; reviewId?: string | null; quick?: boolean; source?: GameSource | null }) => void;
  clear: () => void;
  goTo: (cursor: number) => void;
  goToBranch: (idx: number) => void;
  step: (delta: 1 | -1) => void;
  first: () => void;
  last: () => void;
  playMove: (from: string, to: string) => boolean;
  playSan: (sans: string[]) => void;
  exitBranch: () => void;
  flip: () => void;
  setReviewId: (id: string | null) => void;
  review: (pgn?: string) => Promise<void>;
  cancelReview: () => void;
  /** Pick up a review that was interrupted (iOS reloaded the tab while it was in the background). */
  resumeReview: () => void;
  /**
   * Open a game from outside the library (PGN or FEN). `review` runs Stockfish on it, otherwise it is
   * loaded for stepping through. Returns an error message when the text can't be read.
   */
  openPgn: (text: string, opts?: { review?: boolean; flipped?: boolean; source?: GameSource | null }) => string | null;
}

let reviewAbort: AbortController | null = null;
/** The PGN `source` belongs to: reviewing any other game (Play, a library re-run) drops it. */
let sourcePgn = '';

const NO_STATS = { white: { accuracy: 0, elo: 0 }, black: { accuracy: 0, elo: 0 }, initial_lines: [] };

/** A game's moves with no analysis yet (for stepping through, or to show while a review runs). Error text if unreadable. */
function unanalysed(text: string): AnalysisResult | string {
  const chess = new Chess();
  try {
    // chess.js rejects back-to-back comments (Lichess annotations); they don't matter for the moves.
    chess.loadPgn(text.replace(/\{[^}]*\}/g, ' ').replace(/^;.*$/gm, ''));
  } catch {
    return 'Couldn’t read that PGN.';
  }
  const history = chess.history({ verbose: true });
  if (!history.length) return 'No moves found in that PGN.';
  const moves: MoveEval[] = history.map((m, i) => ({
    ply: i + 1, san: m.san, uci: m.lan, from_sq: m.from, to_sq: m.to, eval: 0, cp_loss: 0,
    classification: null, is_book: false, fen: m.after, top_lines: [], alt_lines: [],
  }));
  return { headers: chess.getHeaders() as Record<string, string>, starting_fen: history[0].before, moves, ...NO_STATS };
}

export const useReview = create<ReviewState>((set, get) => ({
  view: 'review',
  result: null,
  pgn: '',
  reviewId: null,
  source: null,
  quickLoaded: false,
  cursor: 0,
  branch: null,
  branchIdx: -1,
  animate: false,
  flipped: false,
  running: false,
  progress: null,
  error: null,

  setView: (view) => set({ view }),
  setPgn: (pgn) => set({ pgn, error: null }),

  load: (result, { pgn, reviewId = null, quick = false, source = null }) => {
    sourcePgn = source ? pgn.trim() : '';
    set({
      result, pgn, reviewId, source, quickLoaded: quick,
      cursor: 0, branch: null, branchIdx: -1, animate: false, error: null, view: 'review',
      flipped: get().flipped,
    });
  },

  clear: () => {
    get().cancelReview();
    set({ result: null, pgn: '', reviewId: null, source: null, quickLoaded: false, cursor: 0, branch: null, branchIdx: -1, error: null });
  },

  goTo: (cursor) => {
    const max = get().result?.moves.length ?? 0;
    const next = Math.max(0, Math.min(max, cursor));
    set((s) => ({ cursor: next, branchIdx: -1, animate: Math.abs(next - s.cursor) === 1 && s.branchIdx < 0 }));
  },

  goToBranch: (idx) => {
    const { branch, branchIdx } = get();
    if (!branch) return;
    const next = Math.max(-1, Math.min(branch.frames.length - 1, idx));
    set({ branchIdx: next, cursor: branch.at, animate: Math.abs(next - branchIdx) === 1 });
  },

  step: (delta) => {
    const { branch, branchIdx, cursor } = get();
    if (branch && branchIdx >= 0) return get().goToBranch(branchIdx + delta);
    // On the main line at the branch point, stepping forward re-enters the side line
    // only if there is no main line to follow (analysis board).
    const max = get().result?.moves.length ?? 0;
    if (delta > 0 && branch && cursor === branch.at && cursor >= max) return get().goToBranch(0);
    get().goTo(cursor + delta);
  },

  first: () => {
    const { branch, branchIdx } = get();
    if (branch && branchIdx >= 0) set({ branchIdx: -1, cursor: branch.at, animate: false });
    else set({ cursor: 0, branchIdx: -1, animate: false });
  },

  last: () => {
    const { branch, branchIdx, result } = get();
    if (branch && (branchIdx >= 0 || !result?.moves.length)) {
      set({ branchIdx: branch.frames.length - 1, cursor: branch.at, animate: false });
    } else {
      set({ cursor: result?.moves.length ?? 0, branchIdx: -1, animate: false });
    }
  },

  playMove: (from, to) => {
    const s = get();
    const exploring = !!s.branch && s.branchIdx >= 0;
    const moves = s.result?.moves ?? [];
    const baseFen = exploring
      ? s.branch!.frames[s.branchIdx].fen
      : s.cursor === 0 ? (s.result?.starting_fen ?? START_FEN) : moves[s.cursor - 1].fen;
    const m = tryMove(baseFen, from, to);
    if (!m) return false;

    // Playing the game's own next move just walks forward on the main line.
    if (!exploring && s.cursor < moves.length && moves[s.cursor].from_sq === m.from && moves[s.cursor].to_sq === m.to) {
      set({ cursor: s.cursor + 1, branchIdx: -1, animate: true });
      return true;
    }
    if (exploring) {
      const frames = [...s.branch!.frames.slice(0, s.branchIdx + 1), m];
      set({ branch: { at: s.branch!.at, frames }, branchIdx: frames.length - 1, animate: true });
    } else {
      set({ branch: { at: s.cursor, frames: [m] }, branchIdx: 0, animate: true });
    }
    return true;
  },

  playSan: (sans) => {
    // Used by "click an engine line": append its moves as a side line from the current view.
    const s = get();
    const exploring = !!s.branch && s.branchIdx >= 0;
    const moves = s.result?.moves ?? [];
    let fen = exploring
      ? s.branch!.frames[s.branchIdx].fen
      : s.cursor === 0 ? (s.result?.starting_fen ?? START_FEN) : moves[s.cursor - 1].fen;
    const added: Frame[] = [];
    for (const san of sans) {
      const m = sanToMove(fen, san);
      if (!m) break;
      added.push(m);
      fen = m.fen;
    }
    if (!added.length) return;
    const base = exploring ? s.branch!.frames.slice(0, s.branchIdx + 1) : [];
    const at = exploring ? s.branch!.at : s.cursor;
    set({ branch: { at, frames: [...base, ...added] }, branchIdx: base.length, cursor: at, animate: true });
  },

  exitBranch: () => set((s) => ({ branch: null, branchIdx: -1, cursor: s.branch ? s.branch.at : s.cursor, animate: false })),
  flip: () => set((s) => ({ flipped: !s.flipped })),
  setReviewId: (reviewId) => set({ reviewId }),

  review: async (pgnArg) => {
    const pgn = (pgnArg ?? get().pgn).trim();
    if (!pgn) return;
    reviewAbort?.abort();
    const controller = new AbortController();
    reviewAbort = controller;
    // Show the game being reviewed right away (unless it is already on the board); the analysis replaces it when done.
    if (get().source && sourcePgn !== pgn) set({ source: null });
    const showing = get().result && get().pgn.trim() === pgn;
    const preview = showing ? null : unanalysed(pgn);
    set({
      running: true, progress: null, error: null, pgn, view: 'review',
      ...(preview && typeof preview !== 'string'
        ? { result: preview, quickLoaded: true, cursor: 0, branch: null, branchIdx: -1, animate: false }
        : {}),
    });
    let session: ReviewSession | null = null;
    try {
      // Progress can come from the device and from the server (after a hand-off): show whichever is further.
      const onProgress = (p: ReviewProgress) => set((s) => (
        s.progress && s.progress.total === p.total && s.progress.analyzed > p.analyzed ? {} : { progress: p }
      ));
      const opts = { signal: controller.signal, onProgress };
      let result: AnalysisResult;
      if (canRunLocally()) {
        // Stockfish on this device; the server only if the engine can't load here.
        const saved = readPending();
        const pending = openPending(pgn, {
          flavor: saved?.pgn === pgn ? saved.flavor : engineFlavor(),
          depth: REVIEW_DEPTH,
          reviewId: get().reviewId,
          flipped: get().flipped,
          source: get().source,
        });
        session = startSession(pending, {
          onServerProgress: (analyzed, total) => onProgress({ analyzed, total }),
          onStall: () => {
            if (reviewAbort !== controller) return;
            controller.abort('restart');
            resetPool();
            get().review(pgn);
          },
        });
        const engineAbort = new AbortController();
        const stopEngine = () => engineAbort.abort();
        controller.signal.addEventListener('abort', stopEngine);
        const local = reviewGame(pgn, {
          signal: engineAbort.signal, onProgress, flavor: pending.flavor,
          known: session.known, onResult: session.onResult,
        });
        local.catch(() => {});
        try {
          result = await Promise.race([local, session.serverResult]);
        } catch (e) {
          if (!(e instanceof EngineError) || controller.signal.aborted) throw e;
          result = await streamReview(pgn, opts);
        } finally {
          engineAbort.abort(); // the server finished first: stop the device's engines
          controller.signal.removeEventListener('abort', stopEngine);
        }
      } else {
        result = await streamReview(pgn, opts);
      }
      if (controller.signal.aborted) return;
      const { reviewId, source } = get();
      // Keep the user's place if they were stepping through this game while it was reviewed.
      const keep = get().pgn === pgn && !get().branch ? get().cursor : 0;
      get().load(result, { pgn, reviewId, source });
      if (keep) set({ cursor: Math.min(keep, result.moves.length) });
      if (reviewId) updateReviewAnalysis(reviewId, result).catch(() => {});
    } catch (e) {
      if (controller.signal.aborted) return;
      set({ error: e instanceof Error ? e.message : 'Analysis failed' });
    } finally {
      session?.end(controller.signal.reason === 'restart');
      if (reviewAbort === controller) {
        reviewAbort = null;
        set({ running: false, progress: null });
      }
    }
  },

  cancelReview: () => {
    reviewAbort?.abort();
    reviewAbort = null;
    set({ running: false, progress: null });
  },

  resumeReview: () => {
    const p = readPending();
    if (!p || get().running || !canRunLocally()) return;
    sourcePgn = p.pgn.trim();
    set({ reviewId: p.reviewId, flipped: p.flipped, source: p.source ?? null });
    get().review(p.pgn);
  },

  openPgn: (raw, { review = false, flipped, source = null } = {}) => {
    const text = raw.trim();
    if (!text) return 'Nothing to open.';
    const parts = text.split(/\s+/);
    if (parts.length >= 4 && parts[0].split('/').length === 8) {
      try {
        const fen = new Chess(text).fen();
        get().cancelReview();
        get().load({ headers: {}, starting_fen: fen, moves: [], ...NO_STATS }, { pgn: '', quick: true });
        if (flipped != null) set({ flipped });
        return null;
      } catch { return 'That FEN isn’t a legal position.'; }
    }
    const game = unanalysed(text);
    if (typeof game === 'string') return game;
    // A game from outside must never overwrite the analysis of a library game that was open before.
    sourcePgn = source ? text : '';
    set({ reviewId: null, source, ...(flipped != null ? { flipped } : {}) });
    if (review) {
      get().review(text);
      return null;
    }
    get().cancelReview();
    get().load(game, { pgn: text, quick: true, source });
    return null;
  },
}));

/** What the board shows right now, derived from the review state. */
export function selectDisplay(s: Pick<ReviewState, 'result' | 'cursor' | 'branch' | 'branchIdx'>) {
  const moves = s.result?.moves ?? [];
  const startFen = s.result?.starting_fen ?? START_FEN;
  const exploring = !!s.branch && s.branchIdx >= 0;
  if (exploring) {
    const f = s.branch!.frames[s.branchIdx];
    return { fen: f.fen, lastMove: { from: f.from, to: f.to }, move: null as MoveEval | null, exploring };
  }
  const move = s.cursor > 0 ? moves[s.cursor - 1] : null;
  return {
    fen: move ? move.fen : startFen,
    lastMove: move ? { from: move.from_sq, to: move.to_sq } : null,
    move,
    exploring,
  };
}
