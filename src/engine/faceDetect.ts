import { FilesetResolver, FaceDetector, type FaceDetectorResult } from "@mediapipe/tasks-vision";
import { DEFAULT_FOCUS, type FocusSettings } from "./PhotoAnalyzer";

/**
 * Automatic face + eye detection.
 *  1. MediaPipe BlazeFace (real eye keypoints, runs locally in WASM/WebGL)
 *  2. The browser's native Shape Detection FaceDetector where available
 *  3. A dependency-free skin-mask + projection heuristic as an offline fallback
 * The photograph never leaves the device.
 */

export type DetectSource = "mediapipe" | "native" | "heuristic" | "estimate";
export interface DetectResult {
  focus: FocusSettings;
  source: DetectSource;
}

export const SOURCE_LABEL: Record<DetectSource, string> = {
  mediapipe: "Face and both eyes detected automatically",
  native: "Face detected by this browser",
  heuristic: "Face estimated locally — fine-tune the markers",
  estimate: "Could not find the face automatically — tap her eye",
};

const WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/wasm";
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite";

const clamp01 = (v: number) => Math.min(0.98, Math.max(0.02, v));

let detectorPromise: Promise<FaceDetector | null> | null = null;

function mediapipeDetector(): Promise<FaceDetector | null> {
  if (!detectorPromise) {
    detectorPromise = (async () => {
      try {
        const vision = await FilesetResolver.forVisionTasks(WASM_URL);
        const options = (delegate: "GPU" | "CPU") => ({
          baseOptions: { modelAssetPath: MODEL_URL, delegate },
          runningMode: "IMAGE" as const,
          minDetectionConfidence: 0.3,
        });
        try {
          return await FaceDetector.createFromOptions(vision, options("GPU"));
        } catch {
          return await FaceDetector.createFromOptions(vision, options("CPU"));
        }
      } catch {
        return null;
      }
    })();
  }
  return detectorPromise;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);
}

function fromMediaPipeNormalised(res: FaceDetectorResult, iw: number, ih: number): FocusSettings | null {
  const detections = res.detections;
  if (!detections || detections.length === 0) return null;
  const d = [...detections].sort((a, b) => {
    const ba = a.boundingBox;
    const bb = b.boundingBox;
    return (bb ? bb.width * bb.height : 0) - (ba ? ba.width * ba.height : 0);
  })[0];
  const bx = d.boundingBox;
  if (!bx) return null;
  const eyes = (d.keypoints ?? []).slice(0, 2).filter(Boolean);
  let eyeX: number;
  let eyeY: number;
  if (eyes.length === 2) {
    const e = [...eyes].sort((a, b) => Math.abs(a.x - 0.5) - Math.abs(b.x - 0.5))[0];
    eyeX = e.x;
    eyeY = e.y;
  } else {
    eyeX = (bx.originX + bx.width / 2) / iw;
    eyeY = (bx.originY + bx.height * 0.3) / ih;
  }
  const faceX = (bx.originX + bx.width / 2) / iw;
  const faceY = (bx.originY + bx.height / 2) / ih;
  const faceR = Math.min(0.42, Math.max(0.09, (bx.height / ih) * 0.55));
  return { eyeX: clamp01(eyeX), eyeY: clamp01(eyeY), faceX: clamp01(faceX), faceY: clamp01(faceY), faceR };
}

interface NativeFace {
  boundingBox: { x: number; y: number; width: number; height: number };
}

async function nativeDetect(img: HTMLImageElement): Promise<FocusSettings | null> {
  const FD = (window as unknown as { FaceDetector?: new (o: unknown) => { detect: (i: HTMLImageElement) => Promise<NativeFace[]> } })
    .FaceDetector;
  if (!FD) return null;
  try {
    const fd = new FD({ fastMode: true, maxDetectedFaces: 5 });
    const faces = await fd.detect(img);
    if (!faces || faces.length === 0) return null;
    const f = [...faces].sort((a, b) => b.boundingBox.width * b.boundingBox.height - a.boundingBox.width * a.boundingBox.height)[0];
    const b = f.boundingBox;
    const iw = img.naturalWidth || 1;
    const ih = img.naturalHeight || 1;
    return {
      eyeX: clamp01((b.x + b.width / 2) / iw),
      eyeY: clamp01((b.y + b.height * 0.3) / ih),
      faceX: clamp01((b.x + b.width / 2) / iw),
      faceY: clamp01((b.y + b.height / 2) / ih),
      faceR: Math.min(0.42, Math.max(0.09, (b.height / ih) * 0.55)),
    };
  } catch {
    return null;
  }
}

interface Comp {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  a: number;
}

/** Classic skin-mask connected components + dark-eye projection. Fully offline. */
function heuristicDetect(img: HTMLImageElement): FocusSettings | null {
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  if (!iw || !ih) return null;
  const W = 360;
  const H = Math.max(2, Math.round((ih / iw) * W));
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, W, H);
  const data = ctx.getImageData(0, 0, W, H).data;
  const n = W * H;
  const lum = new Float32Array(n);
  const skin = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const r = data[i * 4] / 255;
    const g = data[i * 4 + 1] / 255;
    const b = data[i * 4 + 2] / 255;
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    lum[i] = y;
    const cb = 0.564 * (b - y);
    const cr = 0.713 * (r - y);
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    const sat = mx <= 0 ? 0 : (mx - mn) / mx;
    if (cb >= -0.13 && cb <= 0.17 && cr >= 0.06 && cr <= 0.215 && y > 0.15 && sat > 0.08) skin[i] = 1;
  }

  const seen = new Uint8Array(n);
  const stack = new Int32Array(n);
  const comps: Comp[] = [];
  for (let s = 0; s < n; s++) {
    if (!skin[s] || seen[s]) continue;
    let sp = 0;
    stack[sp++] = s;
    seen[s] = 1;
    let x0 = W;
    let y0 = H;
    let x1 = 0;
    let y1 = 0;
    let a = 0;
    while (sp > 0) {
      const i = stack[--sp];
      const x = i % W;
      const y = (i / W) | 0;
      a++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (x > 0) {
        const j = i - 1;
        if (skin[j] && !seen[j]) {
          seen[j] = 1;
          stack[sp++] = j;
        }
      }
      if (x < W - 1) {
        const j = i + 1;
        if (skin[j] && !seen[j]) {
          seen[j] = 1;
          stack[sp++] = j;
        }
      }
      if (y > 0) {
        const j = i - W;
        if (skin[j] && !seen[j]) {
          seen[j] = 1;
          stack[sp++] = j;
        }
      }
      if (y < H - 1) {
        const j = i + W;
        if (skin[j] && !seen[j]) {
          seen[j] = 1;
          stack[sp++] = j;
        }
      }
    }
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    if (a > n * 0.012 && bw / bh > 0.45 && bw / bh < 1.9) comps.push({ x0, y0, x1, y1, a });
  }
  if (comps.length === 0) return null;

  let best: Comp | null = null;
  let bestScore = -1e9;
  for (const c of comps) {
    const cx = (c.x0 + c.x1) / 2 / W;
    const cy = (c.y0 + c.y1) / 2 / H;
    const fill = c.a / ((c.x1 - c.x0 + 1) * (c.y1 - c.y0 + 1));
    const central = 1 - Math.min(1, Math.abs(cx - 0.55) * 1.5);
    const score = c.a * (0.4 + fill) * central * (cy < 0.72 ? 1.25 : 0.5);
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  if (!best) return null;

  const bx0 = best.x0;
  const bx1 = best.x1;
  const by0 = best.y0 + Math.round((best.y1 - best.y0) * 0.12);
  const by1 = best.y0 + Math.round((best.y1 - best.y0) * 0.6);
  const faceW = bx1 - bx0;
  const midX = (bx0 + bx1) / 2;

  // Darkness column profile inside the eye band.
  const col = new Float32Array(W);
  for (let y = by0; y < by1; y++) {
    for (let x = bx0; x <= bx1; x++) {
      const dark = Math.max(0, 0.42 - lum[y * W + x]);
      col[x] += dark;
    }
  }
  // smooth columns
  const sm = new Float32Array(W);
  for (let x = bx0; x <= bx1; x++) {
    sm[x] = (col[x - 1] ?? col[x]) * 0.25 + col[x] * 0.5 + (col[x + 1] ?? col[x]) * 0.25;
  }
  const peak = (lo: number, hi: number) => {
    let px = (lo + hi) / 2;
    let pv = -1;
    for (let x = Math.max(1, lo | 0); x <= Math.min(W - 2, hi | 0); x++) {
      if (sm[x] > pv) {
        pv = sm[x];
        px = x;
      }
    }
    return { x: px, v: pv };
  };
  const left = peak(bx0 + faceW * 0.08, midX - faceW * 0.06);
  const right = peak(midX + faceW * 0.06, bx1 - faceW * 0.08);
  let eyeX: number;
  let eyeY: number;
  const sep = Math.abs(right.x - left.x) / faceW;
  if (left.v > 0 && right.v > 0 && sep > 0.22 && sep < 0.95) {
    const chosen = Math.abs(left.x / W - 0.5) < Math.abs(right.x / W - 0.5) ? left : right;
    eyeX = chosen.x / W;
    let ys = 0;
    let ws = 0;
    for (let y = by0; y < by1; y++) {
      const wgt = Math.max(0, 0.42 - lum[y * W + Math.round(chosen.x)]);
      ys += y * wgt;
      ws += wgt;
    }
    eyeY = (ws > 0 ? ys / ws : (by0 + by1) / 2) / H;
  } else {
    eyeX = (best.x0 + best.x1) / 2 / W;
    eyeY = (best.y0 + (best.y1 - best.y0) * 0.3) / H;
  }

  return {
    eyeX: clamp01(eyeX),
    eyeY: clamp01(eyeY),
    faceX: clamp01((best.x0 + best.x1) / 2 / W),
    faceY: clamp01((best.y0 + best.y1) / 2 / H),
    faceR: Math.min(0.42, Math.max(0.09, ((best.y1 - best.y0 + 1) / H) * 0.55)),
  };
}

export async function detectFocus(img: HTMLImageElement): Promise<DetectResult> {
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  const mp = await withTimeout(mediapipeDetector(), 20000);
  if (mp) {
    try {
      const res = mp.detect(img);
      const f = fromMediaPipeNormalised(res, iw, ih);
      if (f) return { focus: f, source: "mediapipe" };
    } catch {
      /* fall through to the next detector */
    }
  }
  const nat = await withTimeout(nativeDetect(img), 4000);
  if (nat) return { focus: nat, source: "native" };
  const h = heuristicDetect(img);
  if (h) return { focus: h, source: "heuristic" };
  return { focus: { ...DEFAULT_FOCUS }, source: "estimate" };
}
