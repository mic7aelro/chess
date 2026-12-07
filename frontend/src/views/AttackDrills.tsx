'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { Check, ExternalLink, Eye, Flame, Lightbulb, Loader2, ScanSearch, SkipForward, X } from 'lucide-react';
import { BoardArea } from '@/components/BoardArea';
import { PanelHeader } from '@/components/PanelHeader';
import { Workspace } from '@/components/Workspace';
import { useToast } from '@/components/Toast';
import { CHESSCOM_USER_KEY } from '@/lib/autoOpen';
import { getReview, getReviews } from '@/lib/library';
import {
  acceptsMove, addDrills, dueCount, drillsFromReview, fetchPuzzle, loadDeck, nextDue, record, saveDeck, userSide,
  emptyDeck, type Deck, type Drill, type PuzzleLevel,
} from '@/lib/drills';
import { alsoWorks } from '@/lib/engine/drillCheck';
import { engineFlavor } from '@/store/engine';
import { START_FEN } from '@/lib/chess';
import { useReview } from '@/store/review';

interface Step { fen: string; san: string; from: string; to: string }
type Status = 'idle' | 'loading' | 'solving' | 'checking' | 'solved' | 'failed';

const COLOR_KEY = 'attack-drills-color';
const LEVEL_KEY = 'attack-drills-level';
const SCAN_LIMIT = 40;   // most recent saved games to look through

function play(fen: string, uci: string): Step | null {
  try {
    const c = new Chess(fen);
    const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] ?? 'q' });
    return { fen: c.fen(), san: m.san, from: m.from, to: m.to };
  } catch {
    return null;
  }
}

function sideName(fen: string) {
  return fen.split(' ')[1] === 'w' ? 'White' : 'Black';
}

export function AttackDrills({ switcher }: { switcher: React.ReactNode }) {
  const { toast } = useToast();
  const [deck, setDeck] = useState<Deck>(emptyDeck);
  const [drill, setDrill] = useState<Drill | null>(null);
  const [path, setPath] = useState<Step[]>([]);
  const [idx, setIdx] = useState(0);                 // next solution move to find
  const [status, setStatus] = useState<Status>('idle');
  const [missedOnce, setMissedOnce] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [color, setColor] = useState<'black' | 'both'>('black');
  const [level, setLevel] = useState<PuzzleLevel>('normal');
  const [scanning, setScanning] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abort = useRef<AbortController | null>(null);

  // The deck and settings live in localStorage: read them after mount (the page is prerendered).
  useEffect(() => {
    setDeck(loadDeck());
    if (localStorage.getItem(COLOR_KEY) === 'both') setColor('both');
    const l = localStorage.getItem(LEVEL_KEY);
    if (l === 'easier' || l === 'harder') setLevel(l);
  }, []);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); abort.current?.abort(); }, []);

  const update = useCallback((f: (d: Deck) => Deck) => {
    setDeck((d) => { const n = f(d); saveDeck(n); return n; });
  }, []);

  const fen = path.length ? path[path.length - 1].fen : drill?.fen ?? '';
  const last = path[path.length - 1] ?? null;

  function begin(d: Drill) {
    if (timer.current) clearTimeout(timer.current);
    setDrill(d);
    setPath([]);
    setIdx(0);
    setMissedOnce(false);
    setFeedback(null);
    setStatus('solving');
  }

  async function next() {
    abort.current?.abort();
    const due = nextDue(deck, Date.now(), drill?.id);
    if (due) { begin(due); return; }
    const controller = new AbortController();
    abort.current = controller;
    setStatus('loading');
    try {
      const p = await fetchPuzzle({ color: color === 'black' ? 'black' : undefined, level, signal: controller.signal });
      update((d) => addDrills(d, [p]));
      begin(p);
    } catch (e) {
      if (controller.signal.aborted) return;
      setStatus(drill ? 'solved' : 'idle');
      toast(e instanceof Error && e.message.includes('Lichess') ? 'Couldn’t get a puzzle from Lichess' : 'Couldn’t load the next drill', 'error');
    }
  }

  function finish(solved: boolean) {
    if (!drill) return;
    update((d) => record(d, drill.id, solved && !missedOnce));
    setStatus(solved ? 'solved' : 'failed');
  }

  function accept(step: Step, at: number, note?: string) {
    if (!drill) return;
    const after = [...path, step];
    setPath(after);
    if (at + 1 >= drill.solution.length) {
      setFeedback({ ok: true, text: note ?? (missedOnce ? 'Got it, on the second try.' : 'Correct!') });
      finish(true);
      return;
    }
    // The opponent's reply from the puzzle, then your next move.
    setFeedback({ ok: true, text: 'Good. Keep going.' });
    setStatus('checking');
    timer.current = setTimeout(() => {
      const reply = play(step.fen, drill.solution[at + 1]);
      if (reply) setPath((p) => [...p, reply]);
      setIdx(at + 2);
      if (at + 2 >= drill.solution.length) { setFeedback({ ok: true, text: 'Correct!' }); finish(true); }
      else setStatus('solving');
    }, 450);
  }

  function wrong() {
    setMissedOnce(true);
    setFeedback({ ok: false, text: 'Not this one. Look again.' });
    setStatus('solving');
  }

  function onMove(from: string, to: string): boolean {
    if (!drill || status !== 'solving') return false;
    const step = play(fen, `${from}${to}`);
    if (!step) return false;
    const c = new Chess(fen);
    const uci = c.move({ from, to, promotion: 'q' }).lan;
    if (acceptsMove(fen, drill.solution[idx], uci)) { accept(step, idx); return true; }
    if (drill.source === 'game' && idx === 0) {
      // Another attacking move may be just as good: ask the engine before saying no.
      setStatus('checking');
      setFeedback(null);
      const controller = new AbortController();
      abort.current = controller;
      alsoWorks(drill, uci, engineFlavor(), controller.signal)
        .then((ok) => {
          if (controller.signal.aborted) return;
          const bestSan = drill.line?.[0];
          if (ok) accept(step, 0, `That works too. The engine’s move was ${bestSan}.`);
          else wrong();
        })
        .catch(() => { if (!controller.signal.aborted) wrong(); });
      return false;
    }
    wrong();
    return false;
  }

  function reveal() {
    if (!drill) return;
    abort.current?.abort();
    if (timer.current) clearTimeout(timer.current);
    let at = fen;
    const steps: Step[] = [];
    for (const u of drill.solution.slice(idx)) {
      const s = play(at, u);
      if (!s) break;
      steps.push(s);
      at = s.fen;
    }
    setPath((p) => [...p, ...steps]);
    setMissedOnce(true);
    setFeedback({ ok: false, text: 'Here’s the solution. It comes back soon.' });
    update((d) => record(d, drill.id, false));
    setStatus('failed');
  }

  async function scanGames() {
    setScanning(true);
    const username = localStorage.getItem(CHESSCOM_USER_KEY)?.trim() || null;
    let found: Drill[] = [];
    let games = 0;
    try {
      const current = useReview.getState().result;
      if (current && current.moves.some((m) => m.classification)) {
        const side = userSide(current, username);
        if (side) { found = found.concat(drillsFromReview(current, side, 'This review')); games++; }
      }
      const saved = (await getReviews()).sort((a, b) => b.savedAt - a.savedAt).slice(0, SCAN_LIMIT);
      for (const g of saved) {
        const full = await getReview(g.id).catch(() => null);
        if (!full?.result) continue;
        const side = userSide(full.result, username);
        if (!side) continue;
        games++;
        found = found.concat(drillsFromReview(full.result, side, g.name));
      }
      const before = deck.drills.length;
      const after = addDrills(deck, found);
      update(() => after);
      const added = after.drills.length - before;
      toast(games
        ? `${added} new ${added === 1 ? 'drill' : 'drills'} from ${games} ${games === 1 ? 'game' : 'games'} of yours`
        : username ? `No reviewed games of ${username}’s found` : 'No games of yours found: set your chess.com name in Games');
    } catch {
      toast(found.length ? 'Some games couldn’t be read' : 'Couldn’t read your saved games', 'error');
      if (found.length) update((d) => addDrills(d, found));
    } finally {
      setScanning(false);
    }
  }

  const due = dueCount(deck);
  const mine = deck.drills.filter((d) => d.source === 'game').length;
  const orientation = drill && sideName(drill.fen) === 'Black' ? 'black' : 'white';
  const solving = status === 'solving' || status === 'checking';
  const done = status === 'solved' || status === 'failed';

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
      footer={drill ? <span className="text-fg-1">{drill.title}{drill.rating ? ` · ${drill.rating}` : ''}</span> : null}
    />
  );

  const panel = (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title="Attacking trainer" />
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        {switcher}

        <section className="card flex flex-col gap-2.5 p-3">
          {!drill ? (
            <>
              <h2 className="text-[15px] font-semibold text-fg-0">Find the attacking move</h2>
              <p className="text-[13px] leading-relaxed text-fg-1">
                Positions where a sacrifice, a check or a king hunt wins. First the attacks you missed in your own games, then Lichess puzzles with attacking themes. Solve one first try and it comes back later; miss it and it comes back soon.
              </p>
            </>
          ) : (
            <>
              <p className="flex items-center gap-2 text-[13.5px] font-semibold text-fg-0">
                <Flame size={15} className="text-[var(--c-mistake)]" />
                {drill.source === 'game' ? `You missed an attack here. ${sideName(drill.fen)} to move.` : `${sideName(drill.fen)} to move: find the attack.`}
              </p>
              {status === 'checking' && !feedback && (
                <p className="flex items-center gap-2 text-[12.5px] text-fg-2"><Loader2 size={13} className="animate-spin" /> Checking your move with Stockfish…</p>
              )}
              {feedback && (
                <p key={feedback.text + path.length} className="card card-tone fade-up flex items-center gap-2 px-3 py-2 text-[13px] text-fg-0"
                  style={{ '--tone': feedback.ok ? 'var(--pos)' : 'var(--neg)' } as React.CSSProperties}>
                  {feedback.ok ? <Check size={15} className="shrink-0 text-pos" /> : <X size={15} className="shrink-0 text-neg" />} {feedback.text}
                </p>
              )}
              {(missedOnce || done) && drill.tags.length > 0 && (
                <p className="flex items-center gap-1.5 text-[12.5px] text-fg-1">
                  <Lightbulb size={13} className="shrink-0 text-fg-2" /> Theme: {drill.tags.join(', ')}
                </p>
              )}
              {done && drill.line && drill.line.length > 1 && (
                <p className="text-[12.5px] text-fg-2">Engine line: <span className="font-mono text-fg-1">{drill.line.slice(0, 8).join(' ')}</span></p>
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
                <button type="button" className="btn btn-secondary flex-1" onClick={reveal} disabled={status === 'checking'}><Eye size={15} /> Show solution</button>
                <button type="button" className="btn btn-ghost" onClick={next} title="Skip this one for now"><SkipForward size={15} /></button>
              </>
            ) : (
              <button type="button" className="btn btn-primary w-full" onClick={next} disabled={status === 'loading'}>
                {status === 'loading' ? <><Loader2 size={15} className="animate-spin" /> Getting a puzzle…</> : drill ? 'Next drill' : 'Start'}
              </button>
            )}
          </div>
        </section>

        <section className="card grid grid-cols-3 divide-x divide-[var(--line)]">
          {[['Due now', due], ['In deck', deck.drills.length], ['From your games', mine]].map(([label, n]) => (
            <div key={label} className="px-3 py-2.5">
              <p className="label">{label}</p>
              <p className="tnum mt-1 text-[20px] font-semibold leading-none text-fg-0">{n}</p>
            </div>
          ))}
        </section>

        <section className="card flex flex-col gap-2.5 p-3">
          <button type="button" className="btn btn-secondary w-full" onClick={scanGames} disabled={scanning}>
            {scanning ? <Loader2 size={15} className="animate-spin" /> : <ScanSearch size={15} />}
            {scanning ? 'Looking through your games…' : 'Find drills in my reviewed games'}
          </button>
          <p className="text-[12px] leading-relaxed text-fg-3">
            Looks through your last {SCAN_LIMIT} saved games (and the review on screen) for attacks you missed. Your games are the ones with your chess.com name, or You from Play.
          </p>
          <div className="flex flex-col gap-1.5">
            <span className="label">Lichess puzzles</span>
            <div className="segmented">
              {(['black', 'both'] as const).map((c) => (
                <button key={c} type="button" aria-pressed={color === c} onClick={() => { setColor(c); localStorage.setItem(COLOR_KEY, c); }}>
                  {c === 'black' ? 'As Black' : 'Both colours'}
                </button>
              ))}
            </div>
            <div className="segmented">
              {(['easier', 'normal', 'harder'] as const).map((l) => (
                <button key={l} type="button" aria-pressed={level === l} onClick={() => { setLevel(l); localStorage.setItem(LEVEL_KEY, l); }}>
                  {l === 'easier' ? 'Easier' : l === 'normal' ? 'Normal' : 'Harder'}
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>
    </div>
  );

  return <Workspace board={board} panel={panel} />;
}
