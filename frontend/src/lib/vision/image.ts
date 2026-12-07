/** A decoded image: RGBA bytes, row-major, like canvas ImageData (no DOM needed, so tests run in node). */
export interface RGBAImage {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

/** Where the board's 8×8 grid sits in the image, in image pixels. */
export interface BoardRect {
  x: number;
  y: number;
  /** Square width and height (they differ slightly when the screenshot was scaled unevenly). */
  sx: number;
  sy: number;
}

/** Luminance (0–255) of every pixel. */
export function luminance(img: RGBAImage): Float32Array {
  const { width, height, data } = img;
  const out = new Float32Array(width * height);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    out[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }
  return out;
}

/** Shrink a single-channel image by an integer factor, averaging each block. */
export function shrink(src: Float32Array, width: number, height: number, factor: number) {
  if (factor <= 1) return { data: src, width, height };
  const w = Math.floor(width / factor), h = Math.floor(height / factor);
  const out = new Float32Array(w * h);
  const n = factor * factor;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let dy = 0; dy < factor; dy++) {
        const row = (y * factor + dy) * width + x * factor;
        for (let dx = 0; dx < factor; dx++) s += src[row + dx];
      }
      out[y * w + x] = s / n;
    }
  }
  return { data: out, width: w, height: h };
}

/**
 * The area average of the box [x0, x1) × [y0, y1) resampled to n×n RGB, as planar floats in 0–1
 * (channel, row, column). Pixels outside the image repeat the edge. Same as PIL's BOX resize with a
 * float box, which the classifier was trained on.
 */
export function sampleBox(img: RGBAImage, x0: number, y0: number, x1: number, y1: number, n: number, out?: Float32Array): Float32Array {
  const res = out ?? new Float32Array(3 * n * n);
  const { width, height, data } = img;
  const bw = (x1 - x0) / n, bh = (y1 - y0) / n;
  // Per output column: the source columns it covers and how much of each.
  const cols: { from: number; weights: number[] }[] = [];
  for (let i = 0; i < n; i++) cols.push(spans(x0 + i * bw, x0 + (i + 1) * bw));
  for (let j = 0; j < n; j++) {
    const rows = spans(y0 + j * bh, y0 + (j + 1) * bh);
    for (let i = 0; i < n; i++) {
      const c = cols[i];
      let r = 0, g = 0, b = 0, wsum = 0;
      for (let a = 0; a < rows.weights.length; a++) {
        const yy = clamp(rows.from + a, 0, height - 1) * width;
        const wy = rows.weights[a];
        for (let k = 0; k < c.weights.length; k++) {
          const w = wy * c.weights[k];
          const p = (yy + clamp(c.from + k, 0, width - 1)) * 4;
          r += data[p] * w; g += data[p + 1] * w; b += data[p + 2] * w; wsum += w;
        }
      }
      const o = j * n + i;
      res[o] = r / wsum / 255;
      res[n * n + o] = g / wsum / 255;
      res[2 * n * n + o] = b / wsum / 255;
    }
  }
  return res;
}

/** The pixels a span [a, b) touches and the fraction of each it covers. */
function spans(a: number, b: number) {
  const from = Math.floor(a);
  const to = Math.max(from + 1, Math.ceil(b));
  const weights: number[] = [];
  for (let p = from; p < to; p++) weights.push(Math.max(0, Math.min(b, p + 1) - Math.max(a, p)));
  if (!weights.some((w) => w > 0)) weights[0] = 1;
  return { from, weights };
}

function clamp(v: number, lo: number, hi: number) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Largest side recognition works on: bigger screenshots are shrunk first (area average). */
export const MAX_SIDE = 1600;

/** The image shrunk so neither side exceeds `max` (unchanged when it already fits). */
export function fitWithin(img: RGBAImage, max = MAX_SIDE): RGBAImage {
  const scale = max / Math.max(img.width, img.height);
  if (scale >= 1) return img;
  const width = Math.max(1, Math.round(img.width * scale)), height = Math.max(1, Math.round(img.height * scale));
  const out = new Uint8ClampedArray(width * height * 4);
  const fx = img.width / width, fy = img.height / height;
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * fy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * fy));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * fx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * fx));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const p = (yy * img.width + xx) * 4;
          r += img.data[p]; g += img.data[p + 1]; b += img.data[p + 2]; n++;
        }
      }
      const o = (y * width + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
    }
  }
  return { width, height, data: out };
}
