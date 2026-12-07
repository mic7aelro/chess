'use client';

import { useSyncExternalStore } from 'react';
import { LADDER_NAME, PuzzleLadder } from './PuzzleLadder';
import { PuzzlePractice } from './PuzzlePractice';

const KEY = 'puzzles-mode';
type Mode = 'ladder' | 'practice';

const listeners = new Set<() => void>();
const readMode = (): Mode => (localStorage.getItem(KEY) === 'practice' ? 'practice' : 'ladder');
function setMode(m: Mode) {
  localStorage.setItem(KEY, m);
  listeners.forEach((l) => l());
}

/** Train → Puzzles: the ladder (a survival run) or practice on one theme. */
export function PuzzlesView({ switcher }: { switcher: React.ReactNode }) {
  const mode = useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    readMode,
    (): Mode => 'ladder',
  );

  const both = (
    <div className="flex flex-col gap-2">
      {switcher}
      <div className="segmented">
        <button type="button" aria-pressed={mode === 'ladder'} onClick={() => setMode('ladder')}>{LADDER_NAME}</button>
        <button type="button" aria-pressed={mode === 'practice'} onClick={() => setMode('practice')}>Practice</button>
      </div>
    </div>
  );
  return mode === 'ladder' ? <PuzzleLadder switcher={both} /> : <PuzzlePractice switcher={both} />;
}
