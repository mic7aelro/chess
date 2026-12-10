/**
 * The square classifier: a small CNN (3 × [conv 3×3 → ReLU → max-pool 2], then one dense layer)
 * over a 32×32 RGB crop, 13 classes. Trained in Python on synthetic boards (scripts/vision/), its
 * batch-norm folded into the convolutions and stored as int8 with one scale per output channel.
 * The forward pass is plain TypeScript, so it runs the same in the browser, the desktop app and node.
 */

export const CLASSES = ['', 'P', 'N', 'B', 'R', 'Q', 'K', 'p', 'n', 'b', 'r', 'q', 'k'] as const;
export type SquareClass = (typeof CLASSES)[number];

export interface WeightsFile {
  classes: string[];
  input: number;
  layers: { type: 'conv' | 'dense'; shape: number[]; scale: number[]; bias: number[]; q: string }[];
}

interface Layer { type: 'conv' | 'dense'; out: number; inp: number; w: Float32Array; b: Float32Array }

export interface Model { input: number; layers: Layer[] }

export function loadModel(file: WeightsFile): Model {
  const layers = file.layers.map((l): Layer => {
    const q = decodeInt8(l.q);
    const out = l.shape[0];
    const per = q.length / out;
    const w = new Float32Array(q.length);
    for (let o = 0; o < out; o++) for (let k = 0; k < per; k++) w[o * per + k] = q[o * per + k] * l.scale[o];
    return { type: l.type, out, inp: l.shape[1], w, b: Float32Array.from(l.bias) };
  });
  return { input: file.input, layers };
}

function decodeInt8(b64: string): Int8Array {
  const bin = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
  const out = new Int8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = (bin.charCodeAt(i) << 24) >> 24;
  return out;
}

/** Class probabilities for one crop (planar RGB floats, 3 × n × n). */
export function predict(model: Model, x: Float32Array): Float32Array {
  let act = x, size = model.input;
  for (const l of model.layers) {
    if (l.type === 'conv') {
      act = maxPool(convRelu(act, size, l), l.out, size);
      size /= 2;
    } else {
      const logits = new Float32Array(l.out);
      for (let o = 0; o < l.out; o++) {
        let s = l.b[o];
        const row = o * l.inp;
        for (let i = 0; i < l.inp; i++) s += l.w[row + i] * act[i];
        logits[o] = s;
      }
      return softmax(logits);
    }
  }
  throw new Error('model has no output layer');
}

/** 3×3 convolution, padding 1, then ReLU. Input planar (c, y, x). */
function convRelu(x: Float32Array, n: number, l: Layer): Float32Array {
  const out = new Float32Array(l.out * n * n);
  for (let o = 0; o < l.out; o++) {
    const plane = out.subarray(o * n * n, (o + 1) * n * n);
    plane.fill(l.b[o]);
    for (let i = 0; i < l.inp; i++) {
      const src = x.subarray(i * n * n, (i + 1) * n * n);
      const k = (o * l.inp + i) * 9;
      for (let ky = -1; ky <= 1; ky++) {
        for (let kx = -1; kx <= 1; kx++) {
          const wv = l.w[k + (ky + 1) * 3 + (kx + 1)];
          if (wv === 0) continue;
          const y0 = ky < 0 ? 1 : 0, y1 = ky > 0 ? n - 1 : n;
          const x0 = kx < 0 ? 1 : 0, x1 = kx > 0 ? n - 1 : n;
          for (let y = y0; y < y1; y++) {
            const di = y * n, si = (y + ky) * n + kx;
            for (let xx = x0; xx < x1; xx++) plane[di + xx] += wv * src[si + xx];
          }
        }
      }
    }
    for (let j = 0; j < plane.length; j++) if (plane[j] < 0) plane[j] = 0;
  }
  return out;
}

function maxPool(x: Float32Array, c: number, n: number): Float32Array {
  const m = n / 2;
  const out = new Float32Array(c * m * m);
  for (let ch = 0; ch < c; ch++) {
    for (let y = 0; y < m; y++) {
      for (let xx = 0; xx < m; xx++) {
        const i = ch * n * n + 2 * y * n + 2 * xx;
        out[ch * m * m + y * m + xx] = Math.max(x[i], x[i + 1], x[i + n], x[i + n + 1]);
      }
    }
  }
  return out;
}

function softmax(z: Float32Array): Float32Array {
  let max = -Infinity;
  for (const v of z) if (v > max) max = v;
  let sum = 0;
  const out = new Float32Array(z.length);
  for (let i = 0; i < z.length; i++) { out[i] = Math.exp(z[i] - max); sum += out[i]; }
  for (let i = 0; i < z.length; i++) out[i] /= sum;
  return out;
}
