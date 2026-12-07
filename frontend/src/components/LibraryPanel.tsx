'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronRight, FolderPlus, Loader2, MoreHorizontal, Search } from 'lucide-react';
import {
  createFolder,
  deleteFolder,
  deleteReview,
  getFolders,
  getReview,
  getReviews,
  renameReview,
  type SavedFolder,
  type SavedReview,
} from '@/lib/library';
import { Dialog } from './Dialog';
import { LibraryActions } from './LibraryActions';
import { isDesktop } from '@/lib/desktop';
import { networkError } from '@/lib/online';

interface Props {
  onOpen: (review: SavedReview) => void;
  onRerun: (review: SavedReview) => void;
  refreshKey: number;
  activeId?: string | null;
}

type Confirm = { title: string; message: string; action: string; run: () => Promise<void> | void };

export function LibraryPanel({ onOpen, onRerun, refreshKey, activeId }: Props) {
  const [folders, setFolders] = useState<SavedFolder[]>([]);
  const [reviews, setReviews] = useState<SavedReview[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [newFolder, setNewFolder] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);
  const [menu, setMenu] = useState<{ review: SavedReview; x: number; y: number } | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [f, r] = await Promise.all([getFolders(), getReviews()]);
      setFolders(f);
      setReviews(r);
      setError(null);
    } catch (e) {
      setError(isDesktop()
        ? (e instanceof Error ? e.message : 'Could not open the library on this computer')
        : networkError(e, 'The library is stored online, so it', 'Could not load the library'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh, refreshKey]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener('pointerdown', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [menu]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const match = (r: SavedReview) =>
      !q || [r.name, r.white, r.black, r.date].some((v) => v?.toLowerCase().includes(q));
    const known = new Set(folders.map((f) => f.id));
    const list = folders.map((f) => ({ id: f.id, name: f.name, folder: f, items: reviews.filter((r) => r.folderId === f.id && match(r)) }));
    list.push({ id: '__unsorted', name: 'Unsorted', folder: undefined as unknown as SavedFolder, items: reviews.filter((r) => (!r.folderId || !known.has(r.folderId)) && match(r)) });
    return list.filter((g) => g.items.length > 0 || (!q && g.id !== '__unsorted'));
  }, [folders, reviews, query]);

  async function open(review: SavedReview) {
    setOpening(review.id);
    try {
      onOpen(await getReview(review.id));
    } catch (e) {
      setError(networkError(e, 'Opening a saved game', 'Could not open game'));
    } finally {
      setOpening(null);
    }
  }

  async function addFolder() {
    const name = newFolder?.trim();
    if (!name) { setNewFolder(null); return; }
    await createFolder(name);
    setNewFolder(null);
    refresh();
  }

  async function commitRename() {
    if (!renaming) return;
    const name = renaming.value.trim();
    setRenaming(null);
    if (name) {
      setReviews((rs) => rs.map((r) => (r.id === renaming.id ? { ...r, name } : r)));
      await renameReview(renaming.id, name);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2.5">
        <label className="relative flex-1">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-3" />
          <input className="field !h-8 !py-0 !pl-8" placeholder="Search games" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search games" />
        </label>
        <button type="button" className="icon-btn !h-8 !w-8" onClick={() => setNewFolder('')} title="New folder" aria-label="New folder">
          <FolderPlus size={16} />
        </button>
        <LibraryActions onChanged={refresh} />
      </div>

      {newFolder !== null && (
        <div className="fade-up flex shrink-0 gap-2 border-b border-line px-3 py-2">
          <input
            autoFocus
            className="field !h-8 !py-0"
            placeholder="Folder name"
            value={newFolder}
            onChange={(e) => setNewFolder(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') addFolder(); if (e.key === 'Escape') setNewFolder(null); }}
          />
          <button type="button" className="btn btn-primary btn-sm" onClick={addFolder}>Add</button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto py-1.5">
        {loading && <p className="px-4 py-8 text-center text-[13px] text-fg-3">Loading library…</p>}
        {error && <p className="mx-3 my-2 rounded-[var(--r-sm)] bg-[rgb(226_109_90/0.08)] px-3 py-2 text-[12px] text-neg">{error}</p>}
        {!loading && !error && reviews.length === 0 && (
          <p className="px-6 py-10 text-center text-[13px] leading-relaxed text-fg-3">
            Nothing saved yet. Review a game, then use Save to keep it here.
          </p>
        )}

        {groups.map((g) => {
          const isCollapsed = collapsed[g.id] ?? false;
          return (
            <section key={g.id} className="mb-1">
              <div className="group flex items-center px-2">
                <button
                  type="button"
                  className="flex h-8 flex-1 items-center gap-1.5 rounded-[var(--r-xs)] px-1.5 text-left text-[12px] font-semibold text-fg-2 hover:text-fg-0"
                  onClick={() => setCollapsed((c) => ({ ...c, [g.id]: !isCollapsed }))}
                  aria-expanded={!isCollapsed}
                >
                  <ChevronRight size={14} className={`transition-transform ${isCollapsed ? '' : 'rotate-90'}`} />
                  <span className="truncate">{g.name}</span>
                  <span className="tnum font-normal text-fg-3">{g.items.length}</span>
                </button>
                {g.folder && (
                  <button
                    type="button"
                    className="icon-btn !h-7 !w-7 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                    aria-label={`Delete folder ${g.name}`}
                    title="Delete folder"
                    onClick={() => setConfirm({
                      title: `Delete “${g.name}”?`,
                      message: 'The folder and every game in it will be removed. This can’t be undone.',
                      action: 'Delete folder',
                      run: async () => { await deleteFolder(g.id); refresh(); },
                    })}
                  >
                    <span className="text-[15px] leading-none">×</span>
                  </button>
                )}
              </div>
              {!isCollapsed && (
                <ul className="px-2">
                  {g.items.length === 0 && <li className="px-7 py-1.5 text-[12px] text-fg-3">Empty</li>}
                  {g.items.map((r) => (
                    <li key={r.id}>
                      {renaming?.id === r.id ? (
                        <input
                          autoFocus
                          className="field my-0.5 !h-9"
                          value={renaming.value}
                          onChange={(e) => setRenaming({ id: r.id, value: e.target.value })}
                          onKeyDown={(e) => { if (e.key === 'Enter') commitRename(); if (e.key === 'Escape') setRenaming(null); }}
                          onBlur={commitRename}
                          aria-label="Game name"
                        />
                      ) : (
                        <div
                          className={`group/row flex items-center rounded-[var(--r-sm)] transition-colors hover:bg-bg-3 ${activeId === r.id ? 'bg-bg-3' : ''}`}
                          onContextMenu={(e) => { e.preventDefault(); setMenu({ review: r, x: e.clientX, y: e.clientY }); }}
                        >
                          <button type="button" className="min-w-0 flex-1 px-3 py-2 text-left" onClick={() => open(r)}>
                            <p className="truncate text-[13px] font-medium text-fg-0">{r.name}</p>
                            <p className="truncate text-[12px] text-fg-3">
                              {[r.date?.replaceAll('.', '-'), r.white && r.black ? `${r.white} – ${r.black}` : null].filter(Boolean).join(' · ')}
                            </p>
                          </button>
                          {opening === r.id ? (
                            <Loader2 size={15} className="mr-3 animate-spin text-fg-2" />
                          ) : (
                            <button
                              type="button"
                              className="icon-btn mr-1 !h-8 !w-8 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 max-md:opacity-100"
                              aria-label={`Actions for ${r.name}`}
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                                setMenu({ review: r, x: rect.right, y: rect.bottom + 4 });
                              }}
                            >
                              <MoreHorizontal size={16} />
                            </button>
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>

      {menu && (
        <RowMenu
          x={menu.x}
          y={menu.y}
          items={[
            { label: 'Rename', run: () => setRenaming({ id: menu.review.id, value: menu.review.name }) },
            { label: 'Re-analyse', run: () => onRerun(menu.review) },
            {
              label: 'Delete', danger: true, run: () => setConfirm({
                title: `Delete “${menu.review.name}”?`,
                message: 'The game and its analysis will be removed. This can’t be undone.',
                action: 'Delete game',
                run: async () => {
                  setReviews((rs) => rs.filter((x) => x.id !== menu.review.id));
                  await deleteReview(menu.review.id);
                },
              }),
            },
          ]}
          onClose={() => setMenu(null)}
        />
      )}

      {confirm && (
        <Dialog title={confirm.title} onClose={() => setConfirm(null)}>
          <p className="text-[13px] leading-relaxed text-fg-1">{confirm.message}</p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className="btn btn-ghost" onClick={() => setConfirm(null)}>Cancel</button>
            <button type="button" className="btn btn-danger" onClick={async () => { const c = confirm; setConfirm(null); await c.run(); }}>
              {confirm.action}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function RowMenu({ x, y, items, onClose }: {
  x: number; y: number;
  items: { label: string; run: () => void; danger?: boolean }[];
  onClose: () => void;
}) {
  // Open towards the free side of the screen.
  const flipX = x > window.innerWidth / 2;
  const flipY = y > window.innerHeight - 160;
  const pos: React.CSSProperties = {
    left: x,
    top: y,
    transform: `translate(${flipX ? '-100%' : '0'}, ${flipY ? '-100%' : '0'})`,
  };
  return (
    <div
      role="menu"
      className="fixed z-50 min-w-[160px] rounded-[var(--r-md)] border border-line-strong bg-bg-2 p-1 shadow-[var(--shadow-pop)]"
      style={pos}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {items.map((it) => (
        <button
          key={it.label}
          type="button"
          role="menuitem"
          className={`flex h-8 w-full items-center rounded-[var(--r-xs)] px-2.5 text-left text-[13px] hover:bg-bg-3 ${it.danger ? 'text-neg' : 'text-fg-0'}`}
          onClick={() => { onClose(); it.run(); }}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}
