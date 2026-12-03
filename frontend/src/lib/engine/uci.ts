/**
 * Stockfish 19 (WebAssembly) in a Web Worker, spoken to over UCI.
 * Builds are vendored in public/stockfish (see the README there).
 */
import { Chess } from 'chess.js';
import { encodeUciScore } from '@/lib/analysis/classify';
import { fullWasmUrl } from './assets';

export type EngineFlavor = 'lite' | 'full';

export const STOCKFISH_VERSION = '19.0.1';

export const ENGINE_LABEL: Record<EngineFlavor, string> = {
  lite: 'Stockfish 19 Lite',
  full: 'Stockfish 19',
};

/** The lite build is bundled; the full build's 99 MB network is downloaded once and handed to every worker as a blob URL. */
async function workerUrl(flavor: EngineFlavor) {
  if (flavor === 'lite') return '/stockfish/stockfish-19-lite-single.js';
  return `/stockfish/stockfish-19-single.js#${encodeURIComponent(await fullWasmUrl())}`;
}

/** One principal variation as reported by the engine. `score` is from the side to move's POV (mate encoded). */
export interface UciLine { multipv: number; depth: number; score: number; pv: string[] }

export interface SearchResult { lines: UciLine[]; bestmove: string | null }

export interface SearchOptions {
  depth?: number;
  movetime?: number;
  multipv?: number;
  /** Clear the hash first so the result doesn't depend on earlier searches. */
  fresh?: boolean;
  signal?: AbortSignal;
  /** Called with the lines each time every PV has reached a new depth. */
  onDepth?: (lines: UciLine[]) => void;
}

export class EngineError extends Error {}

export function parseInfo(line: string): UciLine | null {
  if (!line.startsWith('info ') || !line.includes(' pv ') || line.includes('bound')) return null;
  const t = line.split(' ');
  let depth = 0, multipv = 1, score: number | null = null;
  for (let i = 1; i < t.length; i++) {
    if (t[i] === 'depth') depth = Number(t[++i]);
    else if (t[i] === 'multipv') multipv = Number(t[++i]);
    else if (t[i] === 'score') { score = encodeUciScore(t[i + 1] as 'cp' | 'mate', Number(t[i + 2])); i += 2; }
    else if (t[i] === 'pv') return score == null ? null : { multipv, depth, score, pv: t.slice(i + 1) };
  }
  return null;
}

export class UciEngine {
  readonly flavor: EngineFlavor;
  private worker: Worker | null = null;
  private listeners = new Set<(line: string) => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private searching = false;
  private dead: Error | null = null;
  private options = new Map<string, string>();
  readonly ready: Promise<void>;
  /** True once the engine has loaded and answered `uciok` / `readyok`. */
  loaded = false;

  constructor(flavor: EngineFlavor, { hashMb = 16 } = {}) {
    this.flavor = flavor;
    this.ready = (async () => {
      let url: string;
      try {
        url = await workerUrl(flavor);
      } catch (e) {
        throw new EngineError(e instanceof Error ? e.message : 'Couldn’t load the engine');
      }
      if (this.dead) throw this.dead;
      const worker = new Worker(url);
      this.worker = worker;
      worker.onmessage = (e) => {
        const line = typeof e.data === 'string' ? e.data : '';
        for (const l of [...this.listeners]) l(line);
      };
      worker.onerror = (e) => {
        this.dead = new EngineError(e.message || 'The engine failed to load');
        for (const l of [...this.listeners]) l('');
      };
      // Load failures inside the worker are unhandled rejections there, not error events: time out instead.
      const timeout = flavor === 'full' ? 60_000 : 20_000;
      this.send('uci');
      await this.waitFor((l) => l === 'uciok', timeout);
      this.send(`setoption name Hash value ${hashMb}`);
      this.send('setoption name Threads value 1');
      await this.isReady(timeout);
      this.loaded = true;
    })();
    this.ready.catch((e) => { this.dead ??= e instanceof Error ? e : new EngineError(String(e)); this.worker?.terminate(); });
  }

  send(cmd: string) {
    this.worker?.postMessage(cmd);
  }

  private waitFor(pred: (line: string) => boolean, timeoutMs = 0): Promise<string> {
    return new Promise((resolve, reject) => {
      const done = (fn: () => void) => { this.listeners.delete(listener); if (timer) clearTimeout(timer); fn(); };
      const listener = (line: string) => {
        if (this.dead) done(() => reject(this.dead));
        else if (pred(line)) done(() => resolve(line));
      };
      const timer = timeoutMs ? setTimeout(() => done(() => reject(new EngineError('The engine did not respond'))), timeoutMs) : null;
      if (this.dead) { reject(this.dead); return; }
      this.listeners.add(listener);
    });
  }

  private async isReady(timeoutMs = 30_000) {
    this.send('isready');
    await this.waitFor((l) => l === 'readyok', timeoutMs);
  }

  /** Set a UCI option (applied before the next search; unchanged values aren't resent). */
  setOption(name: string, value: string | number | boolean) {
    const v = String(value);
    if (this.options.get(name) === v) return;
    this.options.set(name, v);
    this.send(`setoption name ${name} value ${v}`);
  }

  /** Stop the running search, if any. Its search() call resolves with what it found so far. */
  stop() {
    if (this.searching) this.send('stop');
  }

  /**
   * Search one position. Searches run one at a time; a search started while another runs waits
   * for it, so call stop() first to cut the old one short. Aborting `signal` stops this search.
   */
  search(fen: string, opts: SearchOptions = {}): Promise<SearchResult> {
    const run = async (): Promise<SearchResult> => {
      await this.ready;
      if (opts.signal?.aborted) return { lines: [], bestmove: null };
      // The engine reports min(MultiPV, legal moves) lines; cap it so "every line reached depth d" is checkable.
      const legal = new Chess(fen).moves().length;
      const multipv = Math.max(1, Math.min(opts.multipv ?? 1, legal));
      this.setOption('MultiPV', multipv);
      if (opts.fresh) this.send('ucinewgame');
      await this.isReady();
      if (opts.signal?.aborted) return { lines: [], bestmove: null };

      const latest = new Map<number, UciLine>();
      let lastDepth = 0;
      const onInfo = (line: string) => {
        const info = parseInfo(line);
        if (!info) return;
        latest.set(info.multipv, info);
        if (!opts.onDepth || info.multipv !== multipv || info.depth <= lastDepth) return;
        const lines = [...latest.values()].sort((a, b) => a.multipv - b.multipv);
        if (lines.length < multipv || lines.some((l) => l.depth !== info.depth)) return;
        lastDepth = info.depth;
        opts.onDepth(lines);
      };
      this.listeners.add(onInfo);
      const abort = () => this.stop();
      opts.signal?.addEventListener('abort', abort);
      this.searching = true;
      try {
        this.send(`position fen ${fen}`);
        this.send(opts.movetime ? `go movetime ${opts.movetime}` : `go depth ${opts.depth ?? 18}`);
        const best = await this.waitFor((l) => l.startsWith('bestmove'));
        const move = best.split(' ')[1];
        return {
          lines: [...latest.values()].sort((a, b) => a.multipv - b.multipv),
          bestmove: move && move !== '(none)' ? move : null,
        };
      } finally {
        this.searching = false;
        this.listeners.delete(onInfo);
        opts.signal?.removeEventListener('abort', abort);
      }
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }

  terminate() {
    this.dead ??= new EngineError('Engine stopped');
    this.worker?.terminate();
    for (const l of [...this.listeners]) l('');
  }
}
