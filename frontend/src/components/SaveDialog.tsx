'use client';

import { useEffect, useState } from 'react';
import { Dialog } from './Dialog';
import { createFolder, getFolders, saveReview, type SavedFolder } from '@/lib/library';
import type { AnalysisResult } from '@/types';

export function SaveDialog({ result, pgn, onSaved, onClose }: {
  result: AnalysisResult;
  pgn: string;
  onSaved: (id: string) => void;
  onClose: () => void;
}) {
  const h = result.headers;
  const white = h.White && h.White !== '?' ? h.White : 'White';
  const black = h.Black && h.Black !== '?' ? h.Black : 'Black';
  const [name, setName] = useState(`${white} vs ${black}`);
  const [folders, setFolders] = useState<SavedFolder[]>([]);
  const [folderId, setFolderId] = useState<string>('');
  const [newFolder, setNewFolder] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { getFolders().then(setFolders).catch(() => {}); }, []);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      let target: string | null = folderId || null;
      if (folderId === '__new') {
        const f = await createFolder(newFolder.trim() || 'New folder');
        target = f.id;
      }
      const saved = await saveReview({
        folderId: target,
        name: name.trim() || `${white} vs ${black}`,
        pgn,
        white,
        black,
        date: h.Date && h.Date !== '????.??.??' ? h.Date : undefined,
        result,
      });
      onSaved(saved.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed');
      setSaving(false);
    }
  }

  return (
    <Dialog title="Save to library" onClose={onClose}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label className="flex flex-col gap-1.5">
          <span className="label">Name</span>
          <input className="field" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="label">Folder</span>
          <select className="field" value={folderId} onChange={(e) => setFolderId(e.target.value)}>
            <option value="">Unsorted</option>
            {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            <option value="__new">New folder…</option>
          </select>
        </label>
        {folderId === '__new' && (
          <input className="field fade-up" placeholder="Folder name" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} autoFocus />
        )}
        {error && <p className="text-[12px] text-neg">{error}</p>}
        <div className="mt-1 flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save game'}</button>
        </div>
      </form>
    </Dialog>
  );
}
