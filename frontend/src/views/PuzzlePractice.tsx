'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, ExternalLink, Eye, Lightbulb, Loader2, SkipForward, X } from 'lucide-react';
import { BoardArea } from '@/components/BoardArea';
import { PanelHeader } from '@/components/PanelHeader';
import { Workspace } from '@/components/Workspace';
import { useToast } from '@/components/Toast';
import { DIFFICULTIES, PuzzleQueue, THEME_GROUPS, themeLabel, type Difficulty } from '@/lib/lichessPuzzles';
import { usePuzzleSolver } from '@/lib/puzzleSolver';
import { START_FEN } from '@/lib/chess';

const THEME_KEY = 'puzzle-practice-theme';
const LEVEL_KEY = 'puzzle-practice-difficulty';
const ALL_THEMES = new Set(THEME_GROUPS.flatMap((g) => g.themes));

const toMove = (fen: string) => (fen.split(' ')[1] === 'w' ? 'White' : 'Black');

export function PuzzlePractice({ switcher }: { switcher: React.ReactNode }) {
  const { toast } = useToast();
  const [theme, setTheme] = useState('mix');
  const [difficulty, setDifficulty] = useState<Difficulty>('normal');
  const [loading, setLoading] = useState(false);
  const [shown, setShown] = useState('');   // theme|difficulty of the puzzle on the board
  const [tally, setTally] = useState({ tried: 0, clean: 0, streak: 0 });
  const queue = useRef<PuzzleQueue | null>(null);
  const abort = useRef<AbortController | null>(null);

  // Settings live in localStorage: read them after mount (the page is prerendered).
  useEffect(() => {
    const t = localStorage.getItem(THEME_KEY);
    if (t && ALL_THEMES.has(t)) setTheme(t);
    const d = localStorage.getItem(LEVEL_KEY);
    if (DIFFICULTIES.some((x) => x.id === d)) setDifficulty(d as Difficulty);
  }, []);
  useEffect(() => () => abort.current?.abort(), []);

  const solver = usePuzzleSolver({
    onWrong: 'retry',
    onDone: (_d, _solved, clean) => setTally((t) => ({ tried: t.tried + 1, clean: t.clean + (clean ? 1 : 0), streak: clean ? t.streak + 1 : 0 })),
  });
  const { drill, fen, last, status, feedback, missedOnce, begin, onMove } = solver;

  async function next() {
    abort.current?.abort();
    solver.stop();
    const controller = new AbortController();
    abort.current = controller;
    if (!queue.current || queue.current.theme !== theme || queue.current.difficulty !== difficulty) {
      queue.current = new PuzzleQueue(theme, difficulty);
    }
    setLoading(true);
    try {
      const d = await queue.current.next(controller.signal);
      if (controller.signal.aborted) return;
      setShown(`${theme}|${difficulty}`);
      begin(d);
    } catch (e) {
      if (controller.signal.aborted) return;
      toast(e instanceof Error && e.message.includes('wait') ? 'Lichess asked us to slow down. Try again in a minute.' : 'Couldn’t get a puzzle from Lichess', 'error');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  function pickTheme(t: string) { setTheme(t); localStorage.setItem(THEME_KEY, t); }
  function pickDifficulty(d: Difficulty) { setDifficulty(d); localStorage.setItem(LEVEL_KEY, d); }

  const orientation = drill && toMove(drill.fen) === 'Black' ? 'black' : 'white';
  const solving = !loading && (status === 'solving' || status === 'checking');
  const done = status === 'solved' || status === 'failed';
  // A puzzle from other settings than the ones picked: the next one follows the new settings.
  const changed = !!shown && shown !== `${theme}|${difficulty}`;

  const board = (
    <BoardArea
      fen={drill ? fen : START_FEN}
      orientation={orientation}
      lastMove={last ? { from: last.from, to: last.to } : null}
      onMove={onMove}
      animate
      showEval={false}
      top={{ name: drill ? (orientation === 'black' ? 'White' : 'Black') : '' }}
      bottom={{ name: 'You', active: status === 'solving' }}
      interactive={status === 'solving'}
      footer={drill ? <span className="text-fg-1">{drill.title}{done && drill.rating ? ` · ${drill.rating}` : ''}</span> : null}
    />
  );

  const panel = (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title="Puzzles" />
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        {switcher}

        <section className="card flex flex-col gap-2.5 p-3">
          {!drill ? (
            <>
              <h2 className="text-[15px] font-semibold text-fg-0">Practise a theme</h2>
              <p className="text-[13px] leading-relaxed text-fg-1">
                Lichess puzzles on the theme and difficulty you pick. Take your time: a wrong move just means look again.
              </p>
            </>
          ) : (
            <>
              <p className="text-[13.5px] font-semibold text-fg-0">{toMove(drill.fen)} to move: find the best move.</p>
              {feedback && (
                <p key={feedback.text + fen} className="card card-tone fade-up flex items-center gap-2 px-3 py-2 text-[13px] text-fg-0"
                  style={{ '--tone': feedback.ok ? 'var(--pos)' : 'var(--neg)' } as React.CSSProperties}>
                  {feedback.ok ? <Check size={15} className="shrink-0 text-pos" /> : <X size={15} className="shrink-0 text-neg" />} {feedback.text}
                </p>
              )}
              {(missedOnce || done) && drill.tags.length > 0 && (
                <p className="flex items-center gap-1.5 text-[12.5px] text-fg-1"><Lightbulb size={13} className="shrink-0 text-fg-2" /> {drill.tags.join(', ')}</p>
              )}
              {done && drill.link && (
                <a href={drill.link} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-[12px] text-fg-2 hover:text-fg-0">
                  <ExternalLink size={12} /> Open on Lichess
                </a>
              )}
            </>
          )}
          <div className="flex gap-2">
            {solving && drill ? (
              <>
                <button type="button" className="btn btn-secondary flex-1" onClick={() => solver.reveal()} disabled={status === 'checking'}><Eye size={15} /> Show solution</button>
                <button type="button" className="btn btn-ghost" onClick={next} title="Skip this puzzle" aria-label="Skip this puzzle"><SkipForward size={15} /></button>
              </>
            ) : (
              <button type="button" className="btn btn-primary w-full" onClick={next} disabled={loading}>
                {loading ? <><Loader2 size={15} className="animate-spin" /> Getting a puzzle…</> : drill ? 'Next puzzle' : 'Start'}
              </button>
            )}
          </div>
        </section>

        <section className="card grid grid-cols-3 divide-x divide-[var(--line)]">
          {([['First try', `${tally.clean}/${tally.tried}`], ['Streak', tally.streak], ['Rating', done && drill?.rating ? drill.rating : '–']] as const).map(([label, n]) => (
            <div key={label} className="px-3 py-2.5">
              <p className="label">{label}</p>
              <p className="tnum mt-1 text-[20px] font-semibold leading-none text-fg-0">{n}</p>
            </div>
          ))}
        </section>

        <section className="card flex flex-col gap-2.5 p-3">
          <label className="flex flex-col gap-1.5">
            <span className="label">Theme</span>
            <select className="field" value={theme} onChange={(e) => pickTheme(e.target.value)}>
              {THEME_GROUPS.map((g) => g.themes.length === 1 ? (
                <option key={g.name} value={g.themes[0]}>{themeLabel(g.themes[0])}</option>
              ) : (
                <optgroup key={g.name} label={g.name}>
                  {g.themes.map((t) => <option key={t} value={t}>{themeLabel(t)}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
          <div className="flex flex-col gap-1.5">
            <span className="label">Difficulty</span>
            <div className="segmented">
              {DIFFICULTIES.map((d) => (
                <button key={d.id} type="button" aria-pressed={difficulty === d.id} onClick={() => pickDifficulty(d.id)}>{d.label}</button>
              ))}
            </div>
          </div>
          <p className="text-[12px] leading-relaxed text-fg-3">
            {changed && drill ? 'The next puzzle uses these settings. ' : ''}Difficulty is from Lichess: Easiest is about 650–1100, Normal about 1300–1600, Hardest about 1850 and up.
          </p>
        </section>
      </div>
    </div>
  );

  return <Workspace board={board} panel={panel} />;
}
