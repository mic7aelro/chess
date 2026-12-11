'use client';

import { useEffect } from 'react';
import dynamic from 'next/dynamic';
import { BookOpen, ChessKnight, Flame, Globe, Library, ScrollText, Swords } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { ToastProvider, useToast } from '@/components/Toast';
import { LibraryPanel } from '@/components/LibraryPanel';
import { Workspace } from '@/components/Workspace';
import { ReviewBoard } from '@/views/ReviewBoard';
import { ReviewPanel } from '@/views/ReviewPanel';
import { PanelHeader } from '@/components/PanelHeader';
import { PlayBoard, PlayPanel } from '@/views/PlayView';
import { GamesPanel } from '@/views/GamesPanel';
import { TrainView } from '@/views/TrainView';
import { useReview, type View } from '@/store/review';
import { usePlay } from '@/store/play';
import { useEngineSettings } from '@/store/engine';
import { useOnline } from '@/lib/online';
import { useChessComAutoOpen } from '@/lib/autoOpen';
import { useAutoSaveOwnGames } from '@/lib/saveGames';
import { WifiOff } from 'lucide-react';
import type { SavedReview } from '@/lib/library';

const RepertoirePanel = dynamic(() => import('@/components/RepertoirePanel').then((m) => m.RepertoirePanel), {
  ssr: false,
  loading: () => <div className="p-6 text-[13px] text-fg-3">Loading repertoire…</div>,
});

const NAV: { view: View; label: string; icon: React.ComponentType<{ size?: number; strokeWidth?: number }> }[] = [
  { view: 'review', label: 'Review', icon: BookOpen },
  { view: 'play', label: 'Play', icon: Swords },
  { view: 'train', label: 'Train', icon: Flame },
  { view: 'games', label: 'Games', icon: Globe },
  { view: 'library', label: 'Library', icon: Library },
  { view: 'repertoire', label: 'Repertoire', icon: ScrollText },
];

export default function Page() {
  return (
    <ToastProvider>
      <App />
    </ToastProvider>
  );
}

function App() {
  const view = useReview((s) => s.view);
  const setView = useReview((s) => s.setView);
  const { toast } = useToast();
  useKeyboard(view);
  useChessComAutoOpen(toast);
  useAutoSaveOwnGames(toast);
  useEffect(() => {
    // Engine choice first, then any review the phone interrupted (iOS reloads tabs it froze in the background).
    Promise.resolve(useEngineSettings.persist.rehydrate()).finally(() => useReview.getState().resumeReview());
  }, []);

  return (
    <div className="flex h-dvh flex-col bg-bg-0 pt-[var(--safe-top)] pr-[var(--safe-right)] pl-[var(--safe-left)] md:flex-row md:pb-[var(--safe-bottom)]">
      {/* Desktop rail */}
      <nav aria-label="Main" className="hidden w-[var(--rail-w)] shrink-0 flex-col items-center gap-1 border-r border-line bg-bg-1 py-3 md:flex">
        <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-[var(--r-sm)] bg-fg-0 text-bg-0" aria-hidden>
          <ChessKnight size={20} strokeWidth={1.75} />
        </div>
        {NAV.map(({ view: v, label, icon: Icon }) => (
          <button
            key={v}
            type="button"
            onClick={() => setView(v)}
            aria-current={view === v ? 'page' : undefined}
            className="group flex w-12 flex-col items-center gap-1 rounded-[var(--r-sm)] py-2 text-fg-2 transition-colors hover:bg-bg-3 hover:text-fg-0 aria-[current=page]:bg-bg-3 aria-[current=page]:text-fg-0"
          >
            <Icon size={20} strokeWidth={1.75} />
            <span className="text-[10px] font-medium">{label}</span>
          </button>
        ))}
        <OfflineMark />
      </nav>

      <main className="min-h-0 flex-1 overflow-y-auto pb-[var(--tabbar-h)] md:overflow-hidden md:pb-0">
        {view === 'repertoire' ? (
          <RepertoirePanel />
        ) : view === 'train' ? (
          <TrainView />
        ) : (
          <Workspace
            board={view === 'play' ? <PlayBoard /> : <ReviewBoard />}
            panel={view === 'play' ? <PlayPanel /> : view === 'library' ? <LibraryView /> : view === 'games' ? <GamesPanel /> : <ReviewPanel />}
          />
        )}
      </main>

      {/* Mobile tab bar */}
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 flex h-[var(--tabbar-h)] border-t border-line bg-bg-1/95 pr-[var(--safe-right)] pb-[var(--safe-bottom)] pl-[var(--safe-left)] backdrop-blur md:hidden">
        {NAV.map(({ view: v, label, icon: Icon }) => (
          <button
            key={v}
            type="button"
            onClick={() => setView(v)}
            aria-current={view === v ? 'page' : undefined}
            className="flex flex-1 flex-col items-center justify-center gap-1 text-fg-3 aria-[current=page]:text-fg-0"
          >
            <Icon size={20} strokeWidth={1.75} />
            <span className="text-[10px] font-medium">{label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

/** Bottom of the rail: shown only without a connection. Reviews keep working (the engine is local). */
function OfflineMark() {
  const online = useOnline();
  if (online) return null;
  return (
    <div className="mt-auto flex w-12 flex-col items-center gap-1 py-2 text-fg-3" title="Offline: reviews and the engine still work; the library and Games need a connection.">
      <WifiOff size={18} strokeWidth={1.75} />
      <span className="text-[10px] font-medium">Offline</span>
    </div>
  );
}

function LibraryView() {
  const { reviewId, load, review, setReviewId } = useReview(useShallow((s) => ({
    reviewId: s.reviewId, load: s.load, review: s.review, setReviewId: s.setReviewId,
  })));
  const { toast } = useToast();

  function open(r: SavedReview) {
    if (!r.result) { toast('That game has no stored analysis — re-analysing', 'info'); rerun(r); return; }
    load(r.result, { pgn: r.pgn, reviewId: r.id });
  }
  function rerun(r: SavedReview) {
    setReviewId(r.id);
    review(r.pgn);
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title="Library" />
      <div className="min-h-0 flex-1">
        <LibraryPanel onOpen={open} onRerun={rerun} refreshKey={0} activeId={reviewId} />
      </div>
    </div>
  );
}

function useKeyboard(view: View) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (view === 'play') {
        const p = usePlay.getState();
        if (e.key === 'ArrowLeft') { e.preventDefault(); p.view(p.idx - 1); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); p.view(p.idx + 1); }
        return;
      }
      if (view === 'repertoire' || view === 'train') return; // they handle their own keys
      const r = useReview.getState();
      switch (e.key) {
        case 'ArrowLeft': e.preventDefault(); r.step(-1); break;
        case 'ArrowRight': e.preventDefault(); r.step(1); break;
        case 'ArrowUp': case 'Home': e.preventDefault(); r.first(); break;
        case 'ArrowDown': case 'End': e.preventDefault(); r.last(); break;
        case 'Escape': if (r.branch) r.exitBranch(); break;
        case 'f': case 'F': r.flip(); break;
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view]);
}
