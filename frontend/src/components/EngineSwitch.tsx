'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { useEngineSettings } from '@/store/engine';
import { ENGINE_LABEL, type EngineFlavor } from '@/lib/engine/uci';

const OPTIONS: { flavor: EngineFlavor; note: string }[] = [
  { flavor: 'lite', note: 'Small network, loads instantly' },
  { flavor: 'full', note: 'Full network · 99 MB download, once' },
];

/** Engine picker in the engine-lines header. Both run on this device. */
export function EngineSwitch() {
  const { flavor, setFlavor } = useEngineSettings();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !root.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', close);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', close); };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex items-center gap-1 rounded-[var(--r-xs)] px-1 py-0.5 text-[12px] font-semibold text-fg-1 hover:bg-bg-3 hover:text-fg-0"
        title="Choose the engine (runs on this device)"
      >
        {ENGINE_LABEL[flavor]}
        <ChevronDown size={12} className={`text-fg-3 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div role="menu" className="fade-up absolute left-0 top-full z-30 mt-1 w-64 rounded-[var(--r-md)] border border-line-strong bg-bg-2 p-1 shadow-[var(--shadow-pop)]">
          {OPTIONS.map((o) => (
            <button
              key={o.flavor}
              type="button"
              role="menuitemradio"
              aria-checked={flavor === o.flavor}
              onClick={() => { setFlavor(o.flavor); setOpen(false); }}
              className="flex w-full items-start gap-2 rounded-[var(--r-xs)] px-2.5 py-2 text-left hover:bg-bg-3"
            >
              <Check size={14} className={`mt-0.5 shrink-0 ${flavor === o.flavor ? 'text-fg-0' : 'invisible'}`} />
              <span>
                <span className="block text-[13px] font-medium text-fg-0">{ENGINE_LABEL[o.flavor]}</span>
                <span className="block text-[12px] text-fg-3">{o.note}</span>
              </span>
            </button>
          ))}
          <p className="border-t border-line px-2.5 pb-1 pt-2 text-[11.5px] leading-snug text-fg-3">
            Runs on this device. Reviews use every spare CPU core.
          </p>
        </div>
      )}
    </div>
  );
}
