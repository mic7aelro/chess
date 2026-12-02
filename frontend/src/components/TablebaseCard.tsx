'use client';

import { useEffect, useState } from 'react';
import { fetchTablebase, type TablebaseResult } from '@/lib/api';
import { pieceCount } from '@/lib/chess';

const LABEL: Record<string, string> = {
  win: 'Win', loss: 'Loss', draw: 'Draw', 'cursed-win': 'Cursed win', 'blessed-loss': 'Blessed loss',
};

/** Syzygy result for the side to move; renders nothing above 7 pieces. */
export function TablebaseCard({ fen }: { fen: string }) {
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
  const n = dtm != null ? Math.ceil(Math.abs(dtm) / 2) : null;
  const suffix = n != null ? ` in ${n} move${n === 1 ? '' : 's'}` : dtz != null ? ` · DTZ ${Math.abs(dtz)}` : '';
  const tone = category === 'win' ? 'text-pos' : category === 'loss' ? 'text-neg' : 'text-fg-1';
  return (
    <div className="card flex items-center gap-2 px-3 py-2 text-[12.5px]">
      <span className="label">Tablebase</span>
      <span className={`font-semibold ${tone}`}>{LABEL[category] ?? category}{suffix}</span>
      <span className="text-fg-3">for the side to move</span>
    </div>
  );
}
