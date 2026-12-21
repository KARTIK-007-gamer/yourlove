/**
 * PhotoAnalyzer
 * Reads the real pixels of the reference photograph and produces:
 *  - a detail-enhanced colour source (used only to tint text ink, never drawn as an image)
 *  - a luminance grid
 *  - an importance map (edge-aware, contrast-aware, weighted towards the face and eye)
 */

export interface FocusSettings {
  /** Normalised 0..1 photo coordinates */
  eyeX: number;
  eyeY: number;
  faceX: number;
  faceY: number;
  /** Face half-height as a fraction of the photo height */
  faceR: number;
}

/** Starting guess only (estimated by eye for the shared selfie). Always confirmed by the user. */
export const DEFAULT_FOCUS: FocusSettings = {
  eyeX: 0.585,
  eyeY: 0.232,
  faceX: 0.615,
  faceY: 0.285,
  faceR: 0.19,
};

export interface PhotoAnalysis {
  canvas: HTMLCanvasElement;
  aspect: number;
  gw: number;
  gh: number;
  lum: Float32Array;
  importance: Float32Array;
  rgb: Uint8ClampedArray;
  focus: FocusSettings;
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("The photograph could not be decoded."));
    img.src = src;
  });
}

export function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const win = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc / win;
      acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / win;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

/** Distance from the face centre in "face radius" units (1 = edge of the face ellipse). */
export function faceDistance(u: number, v: number, f: FocusSettings, aspect: number): number {
  const dx = ((u - f.faceX) * aspect) / (f.faceR * 0.8);
  const dy = (v - f.faceY) / f.faceR;
  return Math.hypot(dx, dy);
}

/**
 * Luminance-only unsharp mask + gentle local contrast. Hue is untouched, so
 * skin, hair and dress colours stay those of the photograph — only edges firm up.
 */
function enhance(ctx: CanvasRenderingContext2D, W: number, H: number) {
  const id = ctx.getImageData(0, 0, W, H);
  const d = id.data;
  const n = W * H;
  const L = new Float32Array(n);
  let mean = 0;
  for (let i = 0; i < n; i++) {
    const v = (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255;
    L[i] = v;
    mean += v;
  }
  mean /= n;
  const r1 = Math.max(1, Math.round(Math.max(W, H) / 700));
  const r2 = Math.max(4, Math.round(Math.max(W, H) / 55));
  const fine = boxBlur(boxBlur(L, W, H, r1), W, H, r1);
  const broad = boxBlur(boxBlur(L, W, H, r2), W, H, r2);
  for (let i = 0; i < n; i++) {
    const detail = (L[i] - fine[i]) * 0.75 + (L[i] - broad[i]) * 0.2;
    for (let c = 0; c < 3; c++) {
      let v = d[i * 4 + c] / 255 + detail;
      v = (v - mean) * 1.06 + mean;
      d[i * 4 + c] = Math.max(0, Math.min(255, Math.round(v * 255)));
    }
  }
  ctx.putImageData(id, 0, 0);
}

export function analyzePhoto(img: HTMLImageElement, focus: FocusSettings): PhotoAnalysis {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!iw || !ih) throw new Error("The photograph has no pixels.");
  const sc = Math.min(1, 1600 / Math.max(iw, ih));
  const W = Math.max(2, Math.round(iw * sc));
  const H = Math.max(2, Math.round(ih * sc));
  const aspect = W / H;

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, W, H);
  enhance(ctx, W, H);

  // analysis grid (~150k cells)
  const gw = Math.max(8, Math.round(Math.sqrt(150000 * aspect)));
  const gh = Math.max(8, Math.round(gw / aspect));
  const g = document.createElement("canvas");
  g.width = gw;
  g.height = gh;
  const gctx = g.getContext("2d", { willReadFrequently: true })!;
  gctx.imageSmoothingQuality = "high";
  gctx.drawImage(canvas, 0, 0, gw, gh);
  const rgb = gctx.getImageData(0, 0, gw, gh).data;

  const cells = gw * gh;
  const lum = new Float32Array(cells);
  for (let i = 0; i < cells; i++) {
    lum[i] = (0.2126 * rgb[i * 4] + 0.7152 * rgb[i * 4 + 1] + 0.0722 * rgb[i * 4 + 2]) / 255;
  }

  // Sobel edges
  const edge = new Float32Array(cells);
  let edgeMean = 0;
  for (let y = 1; y < gh - 1; y++) {
    for (let x = 1; x < gw - 1; x++) {
      const i = y * gw + x;
      const gx =
        -lum[i - gw - 1] - 2 * lum[i - 1] - lum[i + gw - 1] + lum[i - gw + 1] + 2 * lum[i + 1] + lum[i + gw + 1];
      const gy =
        -lum[i - gw - 1] - 2 * lum[i - gw] - lum[i - gw + 1] + lum[i + gw - 1] + 2 * lum[i + gw] + lum[i + gw + 1];
      const m = Math.hypot(gx, gy);
      edge[i] = m;
      edgeMean += m;
    }
  }
  edgeMean = edgeMean / cells || 1e-4;
  for (let i = 0; i < cells; i++) edge[i] = Math.min(1, edge[i] / (edgeMean * 3.2));
  const edgeSoft = boxBlur(edge, gw, gh, 1);

  // importance: edges everywhere, strongly boosted on the face, most of all near the eye
  const importance = new Float32Array(cells);
  for (let y = 0; y < gh; y++) {
    const v = (y + 0.5) / gh;
    for (let x = 0; x < gw; x++) {
      const u = (x + 0.5) / gw;
      const i = y * gw + x;
      const fd = faceDistance(u, v, focus, aspect);
      const t = Math.min(1, Math.max(0, (fd - 0.85) / 0.85));
      const fw = 1 - t * t * (3 - 2 * t);
      const ex = ((u - focus.eyeX) * aspect) / (focus.faceR * 0.95);
      const ey = (v - focus.eyeY) / (focus.faceR * 0.95);
      const ew = Math.exp(-(ex * ex + ey * ey));
      const e = Math.max(edge[i], edgeSoft[i]);
      importance[i] = (0.3 + 1.1 * e) * (1 + 2.6 * fw + 1.2 * ew * fw) + 1.2 * fw * e;
    }
  }

  return { canvas, aspect, gw, gh, lum, importance, rgb, focus };
}
