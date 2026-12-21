import { boxBlur, faceDistance, type PhotoAnalysis } from "./PhotoAnalyzer";
import { clamp, mulberry32, smoothstep } from "./random";

/**
 * PhotoPointSampler
 * Turns the importance map into exactly N particle targets.
 * Error diffusion gives an even (blue-noise-like) spread, so density follows
 * the face / eyes / hairline / embroidery without clumps or holes, and each
 * phrase is sized inversely to local density so coverage stays uniform.
 */

/** Total quad area relative to the portrait area (how much phrases overlap). */
const OVERLAP = 2.5;
const PORTRAIT_AREA = 150;
const BIN = 0.5;

export interface ParticleData {
  count: number;
  pw: number;
  ph: number;
  target: Float32Array; // xyz
  start: Float32Array; // xyz
  shape: Float32Array; // w, h, scatter rotation, delay
  seed: Float32Array; // 3 randoms
  lang: Uint16Array;
  color: Uint8Array; // rgb sampled at the particle centre
  sortedDelays: Float32Array;
  eye: { x: number; y: number; z: number };
  faceX: number;
  /** Nearest phrase to a point on the portrait plane, or -1. */
  pick(x: number, y: number, activeCount: number): number;
}

export function samplePoints(
  an: PhotoAnalysis,
  aspects: Float32Array,
  languageCount: number,
  N: number,
  seedValue = 20240214
): ParticleData {
  const rnd = mulberry32(seedValue);
  const { gw, gh, importance, aspect, focus } = an;
  const pw = Math.sqrt(PORTRAIT_AREA * aspect);
  const ph = PORTRAIT_AREA / pw;
  const cells = gw * gh;
  const cellArea = (pw / gw) * (ph / gh);

  let sum = 0;
  for (let i = 0; i < cells; i++) sum += importance[i];
  const dens = new Float32Array(cells);
  for (let i = 0; i < cells; i++) dens[i] = (importance[i] * N) / sum;
  const densSmooth = boxBlur(dens, gw, gh, 2);
  const lumSmooth = boxBlur(an.lum, gw, gh, Math.max(2, Math.round(gw / 40)));

  // --- serpentine Floyd–Steinberg error diffusion → particles per cell
  const work = Float32Array.from(dens);
  const counts = new Uint8Array(cells);
  let total = 0;
  for (let y = 0; y < gh; y++) {
    const ltr = (y & 1) === 0;
    const dir = ltr ? 1 : -1;
    for (let xi = 0; xi < gw; xi++) {
      const x = ltr ? xi : gw - 1 - xi;
      const i = y * gw + x;
      const v = work[i];
      const c = Math.min(255, Math.max(0, Math.round(v)));
      counts[i] = c;
      total += c;
      const e = v - c;
      const fwd = x + dir >= 0 && x + dir < gw;
      const back = x - dir >= 0 && x - dir < gw;
      if (fwd) work[i + dir] += (e * 7) / 16;
      if (y + 1 < gh) {
        if (back) work[i + gw - dir] += (e * 3) / 16;
        work[i + gw] += (e * 5) / 16;
        if (fwd) work[i + gw + dir] += e / 16;
      }
    }
  }

  // --- candidate points (u, v in 0..1)
  const cap = Math.max(total, N);
  const pu = new Float32Array(cap);
  const pv = new Float32Array(cap);
  let n = 0;
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const c = counts[y * gw + x];
      for (let j = 0; j < c; j++) {
        pu[n] = (x + (j + rnd()) / c) / gw;
        pv[n] = (y + rnd()) / gh;
        n++;
      }
    }
  }
  if (n < N) {
    // top up by importance-weighted sampling
    const cdf = new Float64Array(cells);
    let acc = 0;
    for (let i = 0; i < cells; i++) {
      acc += importance[i];
      cdf[i] = acc;
    }
    while (n < N) {
      const r = rnd() * acc;
      let lo = 0;
      let hi = cells - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cdf[mid] < r) lo = mid + 1;
        else hi = mid;
      }
      pu[n] = ((lo % gw) + rnd()) / gw;
      pv[n] = (Math.floor(lo / gw) + rnd()) / gh;
      n++;
    }
  }
  // shuffle so that (a) trimming to N and (b) the density slider thin evenly
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = order[i];
    order[i] = order[j];
    order[j] = t;
  }

  const depthAt = (u: number, v: number) => {
    const gx = Math.min(gw - 1, Math.max(0, Math.floor(u * gw)));
    const gy = Math.min(gh - 1, Math.max(0, Math.floor(v * gh)));
    const fd = faceDistance(u, v, focus, aspect);
    return 0.36 * (1 - smoothstep(0, 1.7, fd)) + 0.14 * (lumSmooth[gy * gw + gx] - 0.5);
  };

  const target = new Float32Array(N * 3);
  const start = new Float32Array(N * 3);
  const shape = new Float32Array(N * 4);
  const seed = new Float32Array(N * 3);
  const lang = new Uint16Array(N);
  const color = new Uint8Array(N * 3);
  const delays = new Float32Array(N);

  for (let i = 0; i < N; i++) {
    const k = order[i];
    const u = pu[k];
    const v = pv[k];
    const gx = Math.min(gw - 1, Math.floor(u * gw));
    const gy = Math.min(gh - 1, Math.floor(v * gh));
    const gi = gy * gw + gx;

    target[i * 3] = (u - 0.5) * pw;
    target[i * 3 + 1] = (0.5 - v) * ph;
    target[i * 3 + 2] = depthAt(u, v) + (rnd() - 0.5) * 0.03;

    const l = i % languageCount; // even split: every language gets its share
    lang[i] = l;
    const asp = aspects[l];
    const perUnit = Math.max(1e-3, densSmooth[gi]) / cellArea;
    const h = clamp(Math.sqrt(OVERLAP / (perUnit * asp)), 0.009, 0.09);
    shape[i * 4] = h * asp;
    shape[i * 4 + 1] = h;
    shape[i * 4 + 2] = (rnd() - 0.5) * 1.5;

    // background settles first, the face last
    const fd = Math.min(1, faceDistance(u, v, focus, aspect) / 6);
    const delay = clamp(0.72 * (1 - fd) + 0.28 * rnd());
    shape[i * 4 + 3] = delay;
    delays[i] = delay;

    color[i * 3] = an.rgb[gi * 4];
    color[i * 3 + 1] = an.rgb[gi * 4 + 1];
    color[i * 3 + 2] = an.rgb[gi * 4 + 2];

    seed[i * 3] = rnd();
    seed[i * 3 + 1] = rnd();
    seed[i * 3 + 2] = rnd();

    // start anywhere on a shell: front, back, left, right, above, below
    const th = rnd() * Math.PI * 2;
    const cz = rnd() * 2 - 1;
    const sr = Math.sqrt(1 - cz * cz);
    const rad = 16 + rnd() * 30;
    start[i * 3] = Math.cos(th) * sr * rad * 1.25;
    start[i * 3 + 1] = Math.sin(th) * sr * rad * 0.8;
    start[i * 3 + 2] = cz * rad;
  }

  // --- spatial bins for click picking
  const cols = Math.ceil(pw / BIN);
  const rowsN = Math.ceil(ph / BIN);
  const binOf = (i: number) => {
    const bx = clamp(Math.floor((target[i * 3] + pw / 2) / BIN), 0, cols - 1);
    const by = clamp(Math.floor((target[i * 3 + 1] + ph / 2) / BIN), 0, rowsN - 1);
    return by * cols + bx;
  };
  const binStart = new Int32Array(cols * rowsN + 1);
  for (let i = 0; i < N; i++) binStart[binOf(i) + 1]++;
  for (let b = 0; b < cols * rowsN; b++) binStart[b + 1] += binStart[b];
  const fill = binStart.slice(0, cols * rowsN);
  const binItems = new Int32Array(N);
  for (let i = 0; i < N; i++) binItems[fill[binOf(i)]++] = i;

  const pick = (x: number, y: number, activeCount: number) => {
    const bx = Math.floor((x + pw / 2) / BIN);
    const by = Math.floor((y + ph / 2) / BIN);
    let best = -1;
    let bestScore = 1.15;
    for (let yy = by - 1; yy <= by + 1; yy++) {
      if (yy < 0 || yy >= rowsN) continue;
      for (let xx = bx - 1; xx <= bx + 1; xx++) {
        if (xx < 0 || xx >= cols) continue;
        const b = yy * cols + xx;
        for (let q = binStart[b]; q < binStart[b + 1]; q++) {
          const i = binItems[q];
          if (i >= activeCount) continue;
          const dx = Math.abs(x - target[i * 3]) / (shape[i * 4] * 0.5);
          const dy = Math.abs(y - target[i * 3 + 1]) / (shape[i * 4 + 1] * 0.5);
          const score = Math.max(dx, dy);
          if (score < bestScore) {
            bestScore = score;
            best = i;
          }
        }
      }
    }
    return best;
  };

  const eyeU = clamp(focus.eyeX);
  const eyeV = clamp(focus.eyeY);
  return {
    count: N,
    pw,
    ph,
    target,
    start,
    shape,
    seed,
    lang,
    color,
    sortedDelays: Float32Array.from(delays).sort(),
    eye: { x: (eyeU - 0.5) * pw, y: (0.5 - eyeV) * ph, z: depthAt(eyeU, eyeV) },
    faceX: (clamp(focus.faceX) - 0.5) * pw,
    pick,
  };
}
