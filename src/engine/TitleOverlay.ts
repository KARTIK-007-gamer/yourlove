import * as THREE from "three";

/**
 * TitleOverlay
 * Opening and closing titles drawn inside the WebGL canvas (attached to the
 * camera), so they appear in the exported reel exactly as on the website.
 */

interface Line {
  text: string;
  size: number;
  font: "display" | "sans";
  color: string;
  spacing: number;
  gap: number;
}

const DISPLAY = `"Cormorant Garamond","Noto Sans",Georgia,serif`;
const SANS = `"Inter","Noto Sans",system-ui,sans-serif`;

function makeTexture(lines: Line[]): { texture: THREE.CanvasTexture; aspect: number } {
  const W = 1400;
  const total = lines.reduce((a, l) => a + l.size + l.gap, 0);
  const H = Math.ceil(total + 260);
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d")!;

  // soft dark pool so the type reads without a hard panel
  const g = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, W * 0.55);
  g.addColorStop(0, "rgba(5,3,6,0.78)");
  g.addColorStop(0.55, "rgba(5,3,6,0.5)");
  g.addColorStop(1, "rgba(5,3,6,0)");
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.scale(1, H / W);
  ctx.translate(-W / 2, -H / 2);
  ctx.fillStyle = g;
  ctx.fillRect(0, -H, W, H * 3);
  ctx.restore();

  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  let y = 130;
  for (const l of lines) {
    y += l.size;
    ctx.font = `${l.font === "display" ? "500" : "300"} ${l.size}px ${l.font === "display" ? DISPLAY : SANS}`;
    try {
      (ctx as unknown as { letterSpacing: string }).letterSpacing = `${l.spacing}px`;
    } catch {
      /* older browsers: default tracking */
    }
    ctx.shadowColor = "rgba(255,170,195,0.35)";
    ctx.shadowBlur = 18;
    ctx.fillStyle = l.color;
    ctx.fillText(l.text, W / 2 + l.spacing / 2, y);
    y += l.gap;
  }
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return { texture, aspect: W / H };
}

const WHITE = "#fbf1ec";
const ROSE = "#f7b6c6";

export class TitleOverlay {
  private intro: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private finale: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private introAspect: number;
  private finaleAspect: number;

  constructor(camera: THREE.Camera) {
    const a = makeTexture([
      { text: "50,000 EXPRESSIONS OF", size: 44, font: "sans", color: WHITE, spacing: 14, gap: 26 },
      { text: "I LOVE YOU.", size: 150, font: "display", color: ROSE, spacing: 10, gap: 40 },
      { text: "117 LANGUAGES.  ONE PERSON.", size: 44, font: "sans", color: WHITE, spacing: 14, gap: 22 },
      { text: "ONE FEELING.", size: 44, font: "sans", color: WHITE, spacing: 14, gap: 0 },
    ]);
    const b = makeTexture([
      { text: "50,000 EXPRESSIONS.", size: 62, font: "sans", color: WHITE, spacing: 12, gap: 26 },
      { text: "117 LANGUAGES.", size: 62, font: "sans", color: WHITE, spacing: 12, gap: 26 },
      { text: "ONE MESSAGE.", size: 62, font: "sans", color: WHITE, spacing: 12, gap: 44 },
      { text: "I LOVE YOU.", size: 150, font: "display", color: ROSE, spacing: 10, gap: 0 },
    ]);
    this.introAspect = a.aspect;
    this.finaleAspect = b.aspect;
    const make = (t: THREE.Texture) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: 0, depthTest: false, depthWrite: false, toneMapped: false })
      );
      m.renderOrder = 10;
      m.frustumCulled = false;
      m.visible = false;
      camera.add(m);
      return m;
    };
    this.intro = make(a.texture);
    this.finale = make(b.texture);
  }

  /** Position the titles for the viewport; the closing title sits away from her face. */
  layout(aspect: number, tanH: number, faceOnRight: boolean) {
    const halfH = tanH;
    const halfW = tanH * aspect;
    const fit = (mesh: THREE.Mesh, texAspect: number, hFrac: number, maxWFrac: number, cx: number, cy: number) => {
      let h = hFrac * 2 * halfH;
      let w = h * texAspect;
      const maxW = maxWFrac * 2 * halfW;
      if (w > maxW) {
        w = maxW;
        h = w / texAspect;
      }
      mesh.scale.set(w, h, 1);
      mesh.position.set(cx * halfW, cy * halfH, -1);
    };
    fit(this.intro, this.introAspect, 0.42, 0.9, 0, 0.02);
    if (aspect < 1) fit(this.finale, this.finaleAspect, 0.24, 0.84, 0, -0.6);
    else fit(this.finale, this.finaleAspect, 0.4, 0.3, faceOnRight ? -0.56 : 0.56, -0.08);
  }

  set(intro: number, finale: number) {
    this.intro.material.opacity = intro;
    this.intro.visible = intro > 0.003;
    this.finale.material.opacity = finale;
    this.finale.visible = finale > 0.003;
  }

  dispose() {
    for (const m of [this.intro, this.finale]) {
      m.removeFromParent();
      m.geometry.dispose();
      m.material.map?.dispose();
      m.material.dispose();
    }
  }
}
