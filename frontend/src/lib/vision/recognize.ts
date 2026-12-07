import { findBoard } from './detect';
import { sampleBox, type BoardRect, type RGBAImage } from './image';
import { CLASSES, loadModel, predict, type Model, type WeightsFile } from './model';
import { guessBlackAtBottom, type Board } from './position';

export interface Recognition {
  rect: BoardRect;
  /** How board-like the grid is (average light/dark step along its lines). */
  score: number;
  /** Pieces as the picture shows them: row 0 is the top of the image. */
  grid: Board;
  /** Probability of the chosen piece on each square, same order as grid. */
  confidence: number[][];
  blackAtBottom: boolean;
}

/** Read the position off a picture of a chessboard, or null when there's no board in it. */
export function recognize(img: RGBAImage, model: Model): Recognition | null {
  const found = findBoard(img);
  if (!found) return null;
  const { rect } = found;
  const n = model.input;
  const buf = new Float32Array(3 * n * n);
  const probs: Float32Array[][] = [];
  for (let r = 0; r < 8; r++) {
    const row: Float32Array[] = [];
    for (let c = 0; c < 8; c++) {
      const x0 = rect.x + c * rect.sx, y0 = rect.y + r * rect.sy;
      row.push(predict(model, sampleBox(img, x0, y0, x0 + rect.sx, y0 + rect.sy, n, buf)));
    }
    probs.push(row);
  }
  const { grid, confidence } = decide(probs);
  return { rect, score: found.score, grid, confidence, blackAtBottom: guessBlackAtBottom(grid) };
}

/**
 * Most likely piece per square, with two rules every position follows whichever way up the picture is:
 * no pawn on the top or bottom row, and one king of each colour, on the square likeliest to hold it
 * (unless no square gives it even a 5% chance).
 */
export function decide(probs: Float32Array[][]): { grid: Board; confidence: number[][] } {
  const kingAt: Record<'K' | 'k', [number, number] | null> = { K: null, k: null };
  for (const k of ['K', 'k'] as const) {
    const ki = CLASSES.indexOf(k);
    let best = 0.05;
    probs.forEach((row, r) => row.forEach((p, c) => { if (p[ki] > best) { best = p[ki]; kingAt[k] = [r, c]; } }));
  }
  // A square can't hold both kings: the likelier one keeps it.
  if (kingAt.K && kingAt.k && kingAt.K[0] === kingAt.k[0] && kingAt.K[1] === kingAt.k[1]) {
    const p = probs[kingAt.K[0]][kingAt.K[1]];
    if (p[CLASSES.indexOf('K')] >= p[CLASSES.indexOf('k')]) kingAt.k = null; else kingAt.K = null;
  }
  const banned = (r: number, c: number) => {
    const out = new Set<number>();
    if (r === 0 || r === 7) { out.add(CLASSES.indexOf('P')); out.add(CLASSES.indexOf('p')); }
    for (const k of ['K', 'k'] as const) {
      const at = kingAt[k];
      if (at && (at[0] !== r || at[1] !== c)) out.add(CLASSES.indexOf(k));
    }
    return out;
  };
  const grid: Board = [], confidence: number[][] = [];
  probs.forEach((row, r) => {
    grid.push([]); confidence.push([]);
    row.forEach((p, c) => {
      const king = (['K', 'k'] as const).find((k) => kingAt[k]?.[0] === r && kingAt[k]?.[1] === c);
      const skip = banned(r, c);
      let bi = 0, bp = -1;
      if (king) { bi = CLASSES.indexOf(king); bp = p[bi]; }
      else for (let i = 0; i < p.length; i++) if (!skip.has(i) && p[i] > bp) { bp = p[i]; bi = i; }
      grid[r].push(CLASSES[bi]);
      confidence[r].push(bp);
    });
  });
  return { grid, confidence };
}

let cached: Promise<Model> | null = null;

/** The bundled classifier, loaded once (a separate chunk, so it costs nothing until it's used). */
export function defaultModel(): Promise<Model> {
  cached ??= import('./weights.json').then((m) => loadModel((m.default ?? m) as unknown as WeightsFile));
  return cached;
}
