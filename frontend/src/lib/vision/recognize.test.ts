import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readPng } from './__fixtures__/png';
import { fitWithin } from './image';
import { CLASSES, loadModel, type WeightsFile } from './model';
import { decide, recognize } from './recognize';
import { boardFromImage, placement } from './position';

/**
 * Real board images with known positions (see __fixtures__/fixtures.json): Lichess's own board
 * renderer in several themes and piece sets, and screenshots of this app on desktop and phone with
 * the app around the board. The pipeline is the one the browser runs, minus decoding.
 */
const DIR = join(__dirname, '__fixtures__');
interface Fixture { file: string; fen: string; blackAtBottom: boolean; source: string; style: string }
const fixtures: Fixture[] = JSON.parse(readFileSync(join(DIR, 'fixtures.json'), 'utf8'));
const model = loadModel(JSON.parse(readFileSync(join(__dirname, 'weights.json'), 'utf8')) as WeightsFile);

const cells = (fen: string) => fen.split('/').map((row) => row.replace(/\d/g, (d) => '.'.repeat(+d))).join('');

describe('recognising real board images', () => {
  const results = fixtures.map((f) => {
    const r = recognize(fitWithin(readPng(join(DIR, f.file))), model);
    const got = r ? placement(boardFromImage(r.grid, f.blackAtBottom)) : null;
    const wrong = got ? [...cells(got)].filter((ch, i) => ch !== cells(f.fen)[i]).length : 64;
    return { f, r, got, wrong };
  });

  it.each(results)('$f.file: finds the board and its orientation', ({ r, f }) => {
    expect(r).not.toBeNull();
    expect(r!.blackAtBottom).toBe(f.blackAtBottom);
  });

  it.each(results)('$f.file: reads the position', ({ got, f, wrong }) => {
    expect(wrong, `${got} vs ${f.fen}`).toBeLessThanOrEqual(1);
  });

  it('reads at least 99.5% of all squares and nearly every board exactly', () => {
    const squares = results.length * 64;
    const wrong = results.reduce((s, x) => s + x.wrong, 0);
    const exact = results.filter((x) => x.wrong === 0).length;
    expect(1 - wrong / squares).toBeGreaterThanOrEqual(0.995);
    expect(exact).toBeGreaterThanOrEqual(results.length - 1);
  });

  it('finds no board where there is none', () => {
    for (const file of ['no-board-panel.png', 'no-board-mobile.png']) {
      expect(recognize(fitWithin(readPng(join(DIR, file))), model), file).toBeNull();
    }
  });
});

describe('deciding pieces from probabilities', () => {
  const p = (scores: Partial<Record<string, number>>) => {
    const a = new Float32Array(CLASSES.length).fill(0.001);
    for (const [k, v] of Object.entries(scores)) a[CLASSES.indexOf(k as (typeof CLASSES)[number])] = v!;
    return a;
  };
  const blank = () => Array.from({ length: 8 }, () => Array.from({ length: 8 }, () => p({ '': 0.99 })));

  it('keeps one king per colour, on the likeliest square', () => {
    const probs = blank();
    probs[7][4] = p({ K: 0.9 });
    probs[5][5] = p({ K: 0.6, B: 0.35 });   // a second "white king" becomes its next-best guess
    probs[0][4] = p({ b: 0.6, k: 0.3 });    // no square is sure of the black king: take the best one
    const { grid } = decide(probs);
    expect(grid[7][4]).toBe('K');
    expect(grid[5][5]).toBe('B');
    expect(grid[0][4]).toBe('k');
  });

  it('never puts a pawn on the top or bottom row', () => {
    const probs = blank();
    probs[0][0] = p({ p: 0.7, b: 0.25 });
    probs[7][3] = p({ P: 0.8, '': 0.15 });
    probs[3][3] = p({ P: 0.8 });
    const { grid } = decide(probs);
    expect(grid[0][0]).toBe('b');
    expect(grid[7][3]).toBe('');
    expect(grid[3][3]).toBe('P');
  });
});
