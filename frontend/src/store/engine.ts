'use client';

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { EngineFlavor } from '@/lib/engine/uci';

interface EngineSettings {
  /** Lite: 2 MB, bundled. Full: the 99 MB network, downloaded once and kept by the browser cache. */
  flavor: EngineFlavor;
  setFlavor: (flavor: EngineFlavor) => void;
}

export const useEngineSettings = create<EngineSettings>()(
  persist((set) => ({ flavor: 'lite', setFlavor: (flavor) => set({ flavor }) }), {
    name: 'engine-settings',
    // Rehydrated after mount (see page.tsx) so the server render and the first client render agree.
    skipHydration: true,
  }),
);

/** The engine to use right now (read outside React). */
export const engineFlavor = () => useEngineSettings.getState().flavor;

/** Workers and WebAssembly are needed for the in-browser engine; without them the server analyses. */
export const canRunLocally = () => typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined';
