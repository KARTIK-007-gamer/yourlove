import * as THREE from "three";

/**
 * MultilingualTextManager
 * Shapes every phrase with the browser's own text engine (correct ligatures,
 * conjuncts and right-to-left ordering), packs them into one shared atlas and
 * converts the atlas into a signed distance field so text stays crisp at any zoom.
 */

export const FONT_STACK = [
  "Noto Sans",
  "Noto Sans Devanagari",
  "Noto Sans Bengali",
  "Noto Sans Tamil",
  "Noto Sans Telugu",
  "Noto Sans Kannada",
  "Noto Sans Malayalam",
  "Noto Sans Gujarati",
  "Noto Sans Gurmukhi",
  "Noto Sans Oriya",
  "Noto Sans Sinhala",
  "Noto Sans Arabic",
  "Noto Sans Hebrew",
  "Noto Sans Thai",
  "Noto Sans Lao",
  "Noto Sans Khmer",
  "Noto Sans Myanmar",
  "Noto Sans Georgian",
  "Noto Sans Armenian",
  "Noto Sans Ethiopic",
  "Noto Serif Tibetan",
  "Noto Sans SC",
  "Noto Sans JP",
  "Noto Sans KR",
]
  .map((f) => `"${f}"`)
  .concat(["system-ui", "sans-serif"])
  .join(",");

export interface AtlasEntry {
  text: string;
  rtl?: boolean;
}

export interface TextAtlas {
  texture: THREE.DataTexture;
  /** u, v, w, h per entry (v measured from the top row) */
  rects: Float32Array;
  /** quad aspect (width / height) per entry */
  aspects: Float32Array;
  count: number;
}

const ATLAS_W = 4096;
const ATLAS_MAX_H = 2048;
const INF = 1e20;

const nextFrame = () => new Promise<void>((r) => setTimeout(r, 0));

interface Layout {
  fs: number;
  spread: number;
  pad: number;
  ch: number;
  rows: number;
  cells: { x: number; y: number; w: number }[];
}

function layoutFor(ctx: CanvasRenderingContext2D, entries: AtlasEntry[], fs: number): Layout {
  const spread = Math.max(4, Math.round(fs * 0.17));
  const pad = spread + 3;
  const ch = Math.round(fs * 1.7) + pad * 2;
  ctx.font = `600 ${fs}px ${FONT_STACK}`;
  let x = 0;
  let row = 0;
  const cells = entries.map((e) => {
    ctx.direction = e.rtl ? "rtl" : "ltr";
    const w = Math.min(ATLAS_W, Math.ceil(ctx.measureText(e.text).width) + pad * 2);
    if (x + w > ATLAS_W) {
      x = 0;
      row++;
    }
    const cell = { x, y: row * ch, w };
    x += w;
    return cell;
  });
  return { fs, spread, pad, ch, rows: row + 1, cells };
}

/** 1D squared Euclidean distance transform (Felzenszwalb & Huttenlocher). */
function edt1d(
  grid: Float64Array,
  offset: number,
  stride: number,
  length: number,
  f: Float64Array,
  v: Uint16Array,
  z: Float64Array
) {
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  f[0] = grid[offset];
  for (let q = 1, k = 0, s = 0; q < length; q++) {
    f[q] = grid[offset + q * stride];
    const q2 = q * q;
    do {
      const r = v[k];
      s = (f[q] - f[r] + q2 - r * r) / (q - r) / 2;
    } while (s <= z[k] && --k > -1);
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  for (let q = 0, k = 0; q < length; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k];
    const qr = q - r;
    grid[offset + q * stride] = f[r] + qr * qr;
  }
}

function edt2d(grid: Float64Array, w: number, h: number, f: Float64Array, v: Uint16Array, z: Float64Array) {
  for (let x = 0; x < w; x++) edt1d(grid, x, w, h, f, v, z);
  for (let y = 0; y < h; y++) edt1d(grid, y * w, 1, w, f, v, z);
}

export async function buildTextAtlas(
  entries: AtlasEntry[],
  onProgress?: (p: number) => void
): Promise<TextAtlas> {
  // Ask the browser to fetch only the Noto subsets these phrases actually need.
  try {
    await Promise.race([
      Promise.all(entries.map((e) => document.fonts.load(`600 48px ${FONT_STACK}`, e.text))),
      new Promise((r) => setTimeout(r, 5000)),
    ]);
  } catch {
    /* offline: system fonts shape the text instead */
  }

  const measure = document.createElement("canvas").getContext("2d")!;
  let layout = layoutFor(measure, entries, 66);
  while (layout.rows * layout.ch > ATLAS_MAX_H && layout.fs > 28) {
    layout = layoutFor(measure, entries, Math.floor(layout.fs * 0.94));
  }
  const { fs, spread, pad, ch, rows, cells } = layout;
  const W = ATLAS_W;
  const H = rows * ch;

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";

  const rects = new Float32Array(entries.length * 4);
  const aspects = new Float32Array(entries.length);
  entries.forEach((e, i) => {
    const c = cells[i];
    ctx.direction = e.rtl ? "rtl" : "ltr";
    let size = fs;
    ctx.font = `600 ${size}px ${FONT_STACK}`;
    let m = ctx.measureText(e.text);
    const room = ch - pad * 2;
    const tall = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
    if (tall > room) {
      size = Math.floor((size * room) / tall);
      ctx.font = `600 ${size}px ${FONT_STACK}`;
      m = ctx.measureText(e.text);
    }
    const baseline = c.y + ch / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
    ctx.fillText(e.text, c.x + c.w / 2, baseline);
    rects[i * 4] = c.x / W;
    rects[i * 4 + 1] = c.y / H;
    rects[i * 4 + 2] = c.w / W;
    rects[i * 4 + 3] = ch / H;
    aspects[i] = c.w / ch;
  });

  // Signed distance field, one shelf row at a time (keeps memory small).
  const out = new Uint8Array(W * H);
  const n = W * ch;
  const outer = new Float64Array(n);
  const inner = new Float64Array(n);
  const size = Math.max(W, ch);
  const f = new Float64Array(size);
  const v = new Uint16Array(size);
  const z = new Float64Array(size + 1);
  for (let r = 0; r < rows; r++) {
    const px = ctx.getImageData(0, r * ch, W, ch).data;
    for (let i = 0; i < n; i++) {
      const a = px[i * 4 + 3] / 255;
      if (a >= 1) {
        outer[i] = 0;
        inner[i] = INF;
      } else if (a <= 0) {
        outer[i] = INF;
        inner[i] = 0;
      } else {
        const dd = 0.5 - a;
        outer[i] = dd > 0 ? dd * dd : 0;
        inner[i] = dd < 0 ? dd * dd : 0;
      }
    }
    edt2d(outer, W, ch, f, v, z);
    edt2d(inner, W, ch, f, v, z);
    const base = r * ch * W;
    for (let i = 0; i < n; i++) {
      const dist = Math.sqrt(outer[i]) - Math.sqrt(inner[i]);
      const val = 255 * (0.5 - dist / (2 * spread));
      out[base + i] = val < 0 ? 0 : val > 255 ? 255 : val;
    }
    onProgress?.((r + 1) / rows);
    await nextFrame();
  }

  const texture = new THREE.DataTexture(out, W, H, THREE.RedFormat, THREE.UnsignedByteType);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.unpackAlignment = 1;
  texture.anisotropy = 4;
  texture.needsUpdate = true;

  return { texture, rects, aspects, count: entries.length };
}
