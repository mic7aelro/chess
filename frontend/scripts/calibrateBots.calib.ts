/**
 * Calibrate the style bots (src/lib/styleBots.ts) against Play's Stockfish levels.
 *
 *   npx vitest run --config scripts/vitest.calib.config.ts
 *   BOTS=tal LEVELS=0,1 GAMES=4 CONCURRENCY=6 npx vitest run --config scripts/vitest.calib.config.ts
 *
 * Needs a native `stockfish` on PATH. Both sides use it, single-threaded. Play's Stockfish levels think
 * for a time in the browser; here they get the same number of nodes the in-browser engine searches in
 * that time (NPS below, measured for the lite WASM build), so results don't depend on this machine.
 * Each level plays every opening (the start and the trainer's line ends) with both colours.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { it } from 'vitest';
import { Chess } from 'chess.js';
import { encodeUciScore } from '@/lib/analysis/classify';
import { STYLE_BOTS, chooseStyled, styleLevel, type StyleId } from '@/lib/styleBots';
import { LINES } from '@/lib/trainerLines';
import { START_FEN } from '@/lib/chess';

const NPS = 67_000;
/** Play's Stockfish levels (src/lib/engine/live.ts SKILL), by level index. */
const STOCKFISH = [
  { skill: 0, ms: 50 },
  { skill: 3, ms: 150 },
  { elo: 1500, skill: 11, ms: 1000 },
  { elo: 2000, skill: 16, ms: 1000 },
];
const MAX_PLIES = 240;

interface Line { multipv: number; score: number; pv: string[] }

class Engine {
  private proc: ChildProcessWithoutNullStreams;
  private buf = '';
  private onLine: ((l: string) => void) | null = null;
  constructor() {
    this.proc = spawn('stockfish');
    this.proc.stdout.on('data', (d) => {
      this.buf += d.toString();
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const l = this.buf.slice(0, i).trim();
        this.buf = this.buf.slice(i + 1);
        this.onLine?.(l);
      }
    });
    this.send('uci');
    this.send('setoption name Threads value 1');
    this.send('setoption name Hash value 16');
  }
  send(c: string) { this.proc.stdin.write(c + '\n'); }
  ready() { return this.until((l) => l === 'readyok', () => this.send('isready')); }
  private until(done: (l: string) => boolean, start: () => void, each?: (l: string) => void) {
    return new Promise<void>((resolve) => {
      this.onLine = (l) => { each?.(l); if (done(l)) { this.onLine = null; resolve(); } };
      start();
    });
  }
  async go(fen: string, go: string, multipv = 1): Promise<{ lines: Line[]; best: string }> {
    this.send(`setoption name MultiPV value ${multipv}`);
    await this.ready();
    const latest = new Map<number, Line>();
    let best = '';
    await this.until((l) => l.startsWith('bestmove'), () => { this.send(`position fen ${fen}`); this.send(`go ${go}`); }, (l) => {
      if (l.startsWith('bestmove')) { best = l.split(' ')[1]; return; }
      if (!l.startsWith('info ') || !l.includes(' pv ') || l.includes('bound')) return;
      const t = l.split(' ');
      let mpv = 1, score: number | null = null;
      for (let i = 1; i < t.length; i++) {
        if (t[i] === 'multipv') mpv = Number(t[++i]);
        else if (t[i] === 'score') { score = encodeUciScore(t[i + 1] as 'cp' | 'mate', Number(t[i + 2])); i += 2; }
        else if (t[i] === 'pv') { if (score != null) latest.set(mpv, { multipv: mpv, score, pv: t.slice(i + 1) }); break; }
      }
    });
    return { lines: [...latest.values()], best };
  }
  quit() { this.send('quit'); }
}

function openings(): string[] {
  const out = [START_FEN];
  for (const l of LINES) {     // every trainer line: Sicilian and King's Indian middlegames
    const c = new Chess();
    for (const m of l.moves) c.move(m);
    out.push(c.fen());
  }
  return out;
}

/** One game; returns the style bot's score (1, 0.5, 0). */
async function game(bot: StyleId, level: number, fen: string, botWhite: boolean): Promise<number> {
  const a = new Engine(), b = new Engine();
  const sf = STOCKFISH[level];
  b.send(`setoption name UCI_LimitStrength value ${sf.elo != null}`);
  if (sf.elo != null) b.send(`setoption name UCI_Elo value ${sf.elo}`);
  b.send(`setoption name Skill Level value ${sf.skill}`);
  const cfg = styleLevel(level);
  const board = new Chess(fen);
  try {
    for (let ply = 0; ply < MAX_PLIES && !board.isGameOver(); ply++) {
      const botTurn = (board.turn() === 'w') === botWhite;
      let uci: string;
      if (botTurn) {
        const { lines, best } = await a.go(board.fen(), cfg.movetime ? `nodes ${Math.round(cfg.movetime * NPS / 1000)}` : `depth ${cfg.depth}`, cfg.multipv);
        uci = chooseStyled(board.fen(), lines, STYLE_BOTS[bot], cfg)?.uci ?? best;
      } else {
        uci = (await b.go(board.fen(), `nodes ${Math.round(sf.ms * NPS / 1000)}`)).best;
      }
      board.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    }
  } finally {
    a.quit(); b.quit();
  }
  if (!board.isCheckmate()) return 0.5;
  const loserWhite = board.turn() === 'w';
  return loserWhite === botWhite ? 0 : 1;
}

/** Elo difference from a score fraction (clamped so 0% / 100% stay finite). */
function elo(p: number) {
  const q = Math.min(0.97, Math.max(0.03, p));
  return Math.round(-400 * Math.log10(1 / q - 1));
}

it('calibrates style bots against Stockfish levels', async () => {
  const bots = (process.env.BOTS ?? 'tal,kasparov').split(',') as StyleId[];
  const levels = (process.env.LEVELS ?? '0,1,2,3').split(',').map(Number);
  const games = Number(process.env.GAMES ?? 0) || Infinity;
  const pool = Number(process.env.CONCURRENCY ?? 6);
  const ops = openings();
  const jobs: { bot: StyleId; level: number; fen: string; white: boolean }[] = [];
  for (const bot of bots) for (const level of levels) {
    let n = 0;
    for (const fen of ops) for (const white of [true, false]) if (n++ < games) jobs.push({ bot, level, fen, white });
  }
  const results = new Map<string, number[]>();
  let next = 0;
  await Promise.all(Array.from({ length: pool }, async () => {
    while (next < jobs.length) {
      const j = jobs[next++];
      const s = await game(j.bot, j.level, j.fen, j.white);
      const k = `${j.bot} L${j.level}`;
      results.set(k, [...(results.get(k) ?? []), s]);
      process.stdout.write(`${k}: ${s}\n`);
    }
  }));
  const table = [...results].map(([k, s]) => {
    const p = s.reduce((x, y) => x + y, 0) / s.length;
    return `${k.padEnd(14)} ${String(s.length).padStart(3)} games  ${(p * 100).toFixed(0).padStart(3)}%  ≈ ${elo(p) >= 0 ? '+' : ''}${elo(p)} Elo vs Stockfish`;
  }).sort();
  process.stdout.write('\n' + table.join('\n') + '\n');
});
