'use client';

import { useEffect } from 'react';
import dynamic from 'next/dynamic';
import { BookOpen, Library, ScrollText, Swords } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { ToastProvider, useToast } from '@/components/Toast';
import { LibraryPanel } from '@/components/LibraryPanel';
import { ReviewBoard } from '@/views/ReviewBoard';
import { PanelHeader, ReviewPanel } from '@/views/ReviewPanel';
import { PlayBoard, PlayPanel } from '@/views/PlayView';
import { useReview, type View } from '@/store/review';
import { usePlay } from '@/store/play';
import type { SavedReview } from '@/lib/library';

const RepertoirePanel = dynamic(() => import('@/components/RepertoirePanel').then((m) => m.RepertoirePanel), {
  ssr: false,
  loading: () => <div className="p-6 text-[13px] text-fg-3">Loading repertoire…</div>,
});

const NAV: { view: View; label: string; icon: React.ComponentType<{ size?: number; strokeWidth?: number }> }[] = [
  { view: 'review', label: 'Review', icon: BookOpen },
  { view: 'play', label: 'Play', icon: Swords },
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
  useKeyboard(view);

  return (
    <div className="flex h-dvh flex-col bg-bg-0 md:flex-row">
      {/* Desktop rail */}
      <nav aria-label="Main" className="hidden w-[var(--rail-w)] shrink-0 flex-col items-center gap-1 border-r border-line bg-bg-1 py-3 md:flex">
        <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-[var(--r-sm)] bg-fg-0 text-[18px] leading-none text-bg-0" aria-hidden>♞</div>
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
      </nav>

      <main className="min-h-0 flex-1 overflow-y-auto pb-16 md:overflow-hidden md:pb-0">
        {view === 'repertoire' ? (
          <div className="h-full min-h-0"><RepertoirePanel onBack={() => setView('review')} /></div>
        ) : (
          <Workspace
            board={view === 'play' ? <PlayBoard /> : <ReviewBoard />}
            panel={view === 'play' ? <PlayPanel /> : view === 'library' ? <LibraryView /> : <ReviewPanel />}
          />
        )}
      </main>

      {/* Mobile tab bar */}
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 flex h-16 border-t border-line bg-bg-1/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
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

function Workspace({ board, panel }: { board: React.ReactNode; panel: React.ReactNode }) {
  return (
    <div className="flex min-h-0 flex-col md:h-full md:flex-row">
      <section aria-label="Board" className="flex min-w-0 shrink-0 justify-center px-3 pt-2 md:h-full md:flex-1 md:px-8 md:py-4">
        {board}
      </section>
      <aside className="min-h-[60vh] border-line bg-bg-1 md:h-full md:min-h-0 md:w-[var(--panel-w)] md:shrink-0 md:border-l max-md:border-t">
        {panel}
      </aside>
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
      if (view === 'repertoire') return;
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
