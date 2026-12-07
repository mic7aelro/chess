'use client';

import { useEffect, useRef, useState } from 'react';
import { CloudDownload, Download, FileJson, Loader2, MoreHorizontal, Upload } from 'lucide-react';
import { useToast } from './Toast';
import { isDesktop } from '@/lib/desktop';
import { libraryPath } from '@/lib/libraryLocal';
import { copyFromServer, exportJson, exportPgn, parseBackup, restoreLibrary, type RestoreCount } from '@/lib/libraryTransfer';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function summary(c: RestoreCount) {
  const parts = [plural(c.games, 'game')];
  if (c.skipped) parts.push(`${c.skipped} already here`);
  if (c.repertoire) parts.push(plural(c.repertoire, 'repertoire move'));
  return parts.join(', ');
}

/** The library's "…" menu: export as PGN or a JSON backup, restore a backup, and (desktop app) copy the website's library. */
export function LibraryActions({ onChanged }: { onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [desktop, setDesktop] = useState(false);
  const [where, setWhere] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const { toast } = useToast();

  useEffect(() => {
    if (!isDesktop()) return;
    setDesktop(true);
    libraryPath().then(setWhere).catch(() => {});
  }, []);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);

  async function run(label: string, task: () => Promise<string | null>) {
    setOpen(false);
    setBusy(label);
    try {
      const done = await task();
      if (done) toast(done, 'success');
    } catch (e) {
      toast(e instanceof Error ? e.message : `${label} failed`, 'error');
    } finally {
      setBusy(null);
    }
  }

  const items = [
    { label: 'Export games as PGN', icon: Download, act: () => run('Export', async () => ((await exportPgn()) ? 'Exported your games as PGN' : null)) },
    { label: 'Back up library (JSON)', icon: FileJson, act: () => run('Backup', async () => ((await exportJson()) ? 'Library backed up' : null)) },
    { label: 'Restore from a backup…', icon: Upload, act: () => { setOpen(false); file.current?.click(); } },
    ...(desktop ? [{
      label: 'Copy games from the website', icon: CloudDownload,
      act: () => run('Copy', async () => {
        const c = await copyFromServer((done, total) => setBusy(`Copying ${done}/${total}`));
        onChanged();
        return `Copied from the website: ${summary(c)}`;
      }),
    }] : []),
  ];

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        className="icon-btn !h-8 !w-8"
        onClick={() => setOpen((o) => !o)}
        disabled={!!busy}
        title={busy ?? 'Export, back up, restore'}
        aria-label="Library actions"
        aria-expanded={open}
      >
        {busy ? <Loader2 size={15} className="animate-spin text-fg-2" /> : <MoreHorizontal size={16} />}
      </button>
      {open && (
        <div role="menu" className="fade-up absolute right-0 top-9 z-50 w-60 rounded-[var(--r-md)] border border-line-strong bg-bg-2 p-1 shadow-[var(--shadow-pop)]">
          {items.map(({ label, icon: Icon, act }) => (
            <button key={label} type="button" role="menuitem" className="flex h-8 w-full items-center gap-2.5 rounded-[var(--r-xs)] px-2.5 text-left text-[13px] text-fg-0 hover:bg-bg-3" onClick={act}>
              <Icon size={15} className="shrink-0 text-fg-3" /> {label}
            </button>
          ))}
          {where && (
            <p className="mt-1 border-t border-line px-2.5 pb-1 pt-2 text-[11.5px] leading-snug text-fg-3" title={where}>
              Saved on this computer, in <span className="break-all font-mono text-[10.5px]">{where.replace(/^\/Users\/[^/]+/, '~')}</span>
            </p>
          )}
        </div>
      )}
      <input
        ref={file}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          run('Restore', async () => {
            const c = await restoreLibrary(parseBackup(await f.text()), undefined, (done, total) => setBusy(`Restoring ${done}/${total}`));
            onChanged();
            return `Restored ${summary(c)}`;
          });
        }}
      />
    </div>
  );
}
