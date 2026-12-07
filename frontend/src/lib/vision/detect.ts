import { luminance, shrink, type BoardRect, type RGBAImage } from './image';

/**
 * Finding the board: a chessboard is the one place in a screenshot where 7 evenly spaced vertical
 * and 7 horizontal lines each flip between light→dark and dark→light from one square to the next.
 * The score of a candidate grid is the brightness step across its 14 inner lines, signed by the
 * colour each square should have (the top-left square is light from either side), averaged per
 * pixel of line. Frames, coordinates outside the board and the app chrome around it don't add up,
 * because a plain edge has the same sign all along and the alternating signs cancel it out.
 *
 * A coarse search over a ≤ 300 px copy tries every square size and position; the best grid is then
 * refined at full resolution to a quarter of a pixel.
 */

const COARSE_MAX = 300;
/** Smallest square in the coarse copy: the board must be at least ~16% of the image's long side. */
const MIN_SQUARE = 6;
/** Below this average step (0–255 luminance) there's no board. A real one scores 20–100. */
export const MIN_SCORE = 6;

export interface Detection {
  rect: BoardRect;
  /** Average signed light/dark step along the grid lines, in luminance units. */
  score: number;
}

/** Column- and row-wise prefix sums of a luminance image, for O(1) sums along a line. */
class Lines {
  readonly col: Float32Array;  // col[x * (h + 1) + y] = Σ L(x, 0..y-1)
  readonly row: Float32Array;  // row[y * (w + 1) + x] = Σ L(0..x-1, y)
  constructor(readonly lum: Float32Array, readonly w: number, readonly h: number) {
    this.col = new Float32Array(w * (h + 1));
    this.row = new Float32Array(h * (w + 1));
    for (let x = 0; x < w; x++) {
      let s = 0;
      const base = x * (h + 1);
      for (let y = 0; y < h; y++) { s += lum[y * w + x]; this.col[base + y + 1] = s; }
    }
    for (let y = 0; y < h; y++) {
      let s = 0;
      const base = y * (w + 1);
      for (let x = 0; x < w; x++) { s += lum[y * w + x]; this.row[base + x + 1] = s; }
    }
  }

  /** Σ L(x, ya..yb-1), clamped to the image. */
  colSum(x: number, ya: number, yb: number) {
    x = x < 0 ? 0 : x >= this.w ? this.w - 1 : x;
    ya = ya < 0 ? 0 : ya > this.h ? this.h : ya;
    yb = yb < 0 ? 0 : yb > this.h ? this.h : yb;
    const base = x * (this.h + 1);
    return this.col[base + yb] - this.col[base + ya];
  }

  rowSum(y: number, xa: number, xb: number) {
    y = y < 0 ? 0 : y >= this.h ? this.h - 1 : y;
    xa = xa < 0 ? 0 : xa > this.w ? this.w : xa;
    xb = xb < 0 ? 0 : xb > this.w ? this.w : xb;
    const base = y * (this.w + 1);
    return this.row[base + xb] - this.row[base + xa];
  }

  /** Brightness step across the vertical boundary just left of column b, over rows ya..yb, `reach` px each side. */
  stepV(b: number, ya: number, yb: number, reach: number) {
    return this.colSum(b + reach - 1, ya, yb) - this.colSum(b - reach, ya, yb);
  }

  stepH(b: number, xa: number, xb: number, reach: number) {
    return this.rowSum(b + reach - 1, xa, xb) - this.rowSum(b - reach, xa, xb);
  }

  /** Signed score of the 7 inner vertical lines of a grid. */
  vertical(x0: number, sx: number, y0: number, sy: number, reach: number) {
    let total = 0;
    for (let k = 1; k < 8; k++) {
      const b = Math.round(x0 + k * sx);
      for (let r = 0; r < 8; r++) {
        const e = this.stepV(b, Math.round(y0 + r * sy), Math.round(y0 + (r + 1) * sy), reach);
        total += (k + r) % 2 === 0 ? e : -e;
      }
    }
    return total;
  }

  horizontal(x0: number, sx: number, y0: number, sy: number, reach: number) {
    let total = 0;
    for (let k = 1; k < 8; k++) {
      const b = Math.round(y0 + k * sy);
      for (let c = 0; c < 8; c++) {
        const e = this.stepH(b, Math.round(x0 + c * sx), Math.round(x0 + (c + 1) * sx), reach);
        total += (k + c) % 2 === 0 ? e : -e;
      }
    }
    return total;
  }
}

/** Find the chessboard in an image, or null when nothing in it looks like one. */
export function findBoard(img: RGBAImage): Detection | null {
  const lum = luminance(img);
  const factor = Math.max(1, Math.ceil(Math.max(img.width, img.height) / COARSE_MAX));
  const small = shrink(lum, img.width, img.height, factor);
  const coarse = coarseSearch(small.data, small.width, small.height);
  if (!coarse) return null;

  const fine = new Lines(lum, img.width, img.height);
  let { x, y } = coarse;
  let sx = coarse.s * factor, sy = coarse.s * factor;
  x *= factor; y *= factor;
  // Alternate between the vertical lines (x, sx) and the horizontal ones (y, sy), narrowing each time.
  for (let pass = 0; pass < 3; pass++) {
    const R = pass === 0 ? 1.5 * factor + 2 : 1.5, D = pass === 0 ? 0.25 * factor + 0.25 : 0.15;
    const v = refine((a, s) => fine.vertical(a, s, y, sy, 1), x, sx, R, D);
    x = v.a; sx = v.s;
    const h = refine((a, s) => fine.horizontal(x, sx, a, s, 1), y, sy, R, D);
    y = h.a; sy = h.s;
  }
  // Report the score with the same 2-px reach as the coarse search, so it means the same at any size.
  const score = (fine.vertical(x, sx, y, sy, 2) + fine.horizontal(x, sx, y, sy, 2)) / (112 * (sx + sy) / 2) / 2;
  if (score < MIN_SCORE) return null;
  return { rect: { x, y, sx, sy }, score };
}

function refine(f: (a: number, s: number) => number, a0: number, s0: number, R: number, D: number) {
  let best = { a: a0, s: s0, v: -Infinity };
  for (let s = s0 - D; s <= s0 + D + 1e-9; s += Math.max(0.05, D / 20)) {
    for (let a = a0 - R; a <= a0 + R + 1e-9; a += 0.5) {
      const v = f(a, s);
      if (v > best.v) best = { a, s, v };
    }
  }
  return best;
}

/**
 * Best grid in the small image: every square size in quarter pixels, every position.
 * For a fixed square size s and top edge y0, the vertical lines' score is separable: per column x,
 * G(x) = Σ_r ±(column sum over row r of squares), and a line at boundary b scores G(b+1) − G(b−2).
 * The horizontal lines are the same with the image transposed.
 */
function coarseSearch(lum: Float32Array, w: number, h: number): { x: number; y: number; s: number; score: number } | null {
  // P[y·w + x] = Σ L(x, 0..y−1): column prefix sums laid out by row, so a row of P is contiguous.
  const P = new Float32Array((h + 1) * w);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) P[(y + 1) * w + x] = P[y * w + x] + lum[y * w + x];
  // Q[x·h + y] = Σ L(0..x−1, y), the same for rows.
  const Q = new Float32Array((w + 1) * h);
  for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) Q[(x + 1) * h + y] = Q[x * h + y] + lum[y * w + x];

  let best: { x: number; y: number; s: number; score: number } | null = null;
  const maxS = Math.min(w, h) / 8 + 0.5;
  for (let s = MIN_SQUARE; s <= maxS; s += 0.25) {
    const nx = Math.floor(w - 8 * s) + 3, ny = Math.floor(h - 8 * s) + 3;  // origins −1 … size−8s+1
    if (nx <= 0 || ny <= 0) continue;
    const offs = Array.from({ length: 8 }, (_, k) => Math.round(k * s));
    const V = alternating(P, w, h, s, ny, nx, offs);   // V[iy·nx + ix], vertical lines
    const H = alternating(Q, h, w, s, nx, ny, offs);   // H[ix·ny + iy], horizontal lines
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        const score = (V[iy * nx + ix] + H[ix * ny + iy]) / (112 * s) / 2;
        if (!best || score > best.score) best = { x: ix - 1, y: iy - 1, s, score };
      }
    }
  }
  return best && best.score >= MIN_SCORE / 2 ? best : null;
}

/**
 * Score of the 7 inner lines running along dimension "rows" of a prefix image P (n columns, m rows
 * of prefix), for every pair of origins: out[i·na + a], i = origin along the rows (−1 …), a = origin
 * across them. Signs follow the chessboard with a light top-left square.
 */
function alternating(P: Float32Array, n: number, m: number, s: number, ni: number, na: number, offs: number[]) {
  const out = new Float32Array(ni * na);
  const G = new Float32Array(n + 4);   // G[x + 2] for x = −2 … n+1, edges clamped
  for (let i = 0; i < ni; i++) {
    const o = i - 1;
    const ys: number[] = [];
    for (let r = 0; r <= 8; r++) ys.push(Math.min(m, Math.max(0, Math.round(o + r * s))) * n);
    for (let x = 0; x < n; x++) {
      // Σ_r (−1)^r (P[y_{r+1}] − P[y_r]) = −P[y0] + 2P[y1] − 2P[y2] … ± P[y8]
      let g = -P[ys[0] + x];
      for (let r = 1; r < 8; r++) g += (r % 2 ? 2 : -2) * P[ys[r] + x];
      g -= P[ys[8] + x];
      G[x + 2] = g;
    }
    G[0] = G[1] = G[2]; G[n + 2] = G[n + 3] = G[n + 1];
    const row = i * na;
    for (let a = 0; a < na; a++) {
      const a0 = a - 1;
      let v = 0;
      for (let k = 1; k < 8; k++) {
        const b = a0 + offs[k];  // = round(a0 + k·s), a0 being whole
        const lo = b - 2, hi = b + 1;
        const e = G[(hi < -2 ? -2 : hi > n + 1 ? n + 1 : hi) + 2] - G[(lo < -2 ? -2 : lo > n + 1 ? n + 1 : lo) + 2];
        v += k % 2 === 0 ? e : -e;
      }
      out[row + a] = v;
    }
  }
  return out;
}
