import * as THREE from "three";
import { ENGLISH_PHRASE, LANGUAGES } from "../data/LanguageDatabase";
import { analyzePhoto, type FocusSettings } from "./PhotoAnalyzer";
import { samplePoints, type ParticleData } from "./PhotoPointSampler";
import { buildTextAtlas, type TextAtlas } from "./MultilingualTextManager";
import { TextParticleSystem } from "./TextParticleSystem";
import { CameraController, MAX_ZOOM } from "./CameraController";
import { AnimationTimeline, DURATION, phaseAt } from "./AnimationTimeline";
import { TitleOverlay } from "./TitleOverlay";
import { clamp, smoothstep } from "./random";

export const PARTICLE_COUNT = 50000;

export interface SceneStats {
  time: number;
  duration: number;
  playing: boolean;
  phase: number;
  formation: number; // 0..1
  formed: number;
  total: number;
  /** language index, or -1 for the English space inside the eye */
  reading: number;
  inner: number; // 0..1 how far inside the eye we are
  finale: number;
  zoom: number;
  cloud: boolean;
}

export interface PickInfo {
  lang: number;
  color: [number, number, number];
}

const nextFrame = () => new Promise<void>((r) => setTimeout(r, 0));

export class SceneManager {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private timeline = new AnimationTimeline();
  private cam: CameraController | null = null;
  private system: TextParticleSystem | null = null;
  private titles: TitleOverlay | null = null;
  private data: ParticleData | null = null;
  private atlas: TextAtlas | null = null;
  private photoTex: THREE.Texture | null = null;

  private time = 0;
  private idle = 0;
  private playing = false;
  private last = 0;
  private raf = 0;
  private disposed = false;
  private exporting = false;
  private cloud = false;
  private cloudMix = 0;
  private density = 1;
  private active = PARTICLE_COUNT;
  private reading = 0;
  private lastStats = 0;
  private lastRead = -1;
  private loadToken = 0;

  onPick: ((p: PickInfo | null) => void) | null = null;

  constructor(
    private container: HTMLElement,
    private onStats: (s: SceneStats) => void
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, powerPreference: "high-performance" });
    this.renderer.setClearColor(0x040305, 1);
    const el = this.renderer.domElement;
    el.style.width = "100%";
    el.style.height = "100%";
    el.style.display = "block";
    el.style.touchAction = "none";
    container.appendChild(el);
    this.bindPointer(el);
    window.addEventListener("resize", this.resize);
    this.resize();
    this.raf = requestAnimationFrame(this.loop);
  }

  // ------------------------------------------------------------------ loading

  async load(img: HTMLImageElement, focus: FocusSettings, onProgress: (label: string, p: number) => void) {
    const token = ++this.loadToken;
    const stale = () => this.disposed || token !== this.loadToken;
    this.playing = false;

    if (!this.atlas) {
      onProgress("Shaping 117 languages into a glyph atlas", 0.05);
      await nextFrame();
      const entries = [...LANGUAGES.map((l) => ({ text: l.native, rtl: l.rtl })), { text: ENGLISH_PHRASE }];
      const atlas = await buildTextAtlas(entries, (p) => onProgress("Building the signed-distance text field", 0.1 + p * 0.5));
      if (stale()) return;
      this.atlas = atlas;
    }

    onProgress("Reading the photograph, pixel by pixel", 0.65);
    await nextFrame();
    const analysis = analyzePhoto(img, focus);
    if (stale()) return;

    onProgress("Placing 50,000 phrases on her features", 0.8);
    await nextFrame();
    const data = samplePoints(analysis, this.atlas.aspects, LANGUAGES.length, PARTICLE_COUNT);
    if (stale()) return;

    onProgress("Lighting the scene", 0.95);
    await nextFrame();
    try {
      await Promise.race([
        Promise.all([document.fonts.load(`500 80px "Cormorant Garamond"`), document.fonts.load(`300 40px "Inter"`)]),
        new Promise((r) => setTimeout(r, 2500)),
      ]);
    } catch {
      /* fall back to system type */
    }
    if (stale()) return;

    this.teardown();
    const tex = new THREE.CanvasTexture(analysis.canvas);
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.photoTex = tex;

    this.data = data;
    this.system = new TextParticleSystem(data, this.atlas, tex, LANGUAGES.length);
    this.scene.add(this.system.group);
    this.cam = new CameraController(data.pw, data.ph, data.eye, data.faceX);
    this.scene.add(this.cam.camera);
    this.titles = new TitleOverlay(this.cam.camera);
    this.active = this.system.setDensity(this.density);
    this.resize();
    this.time = 0;
    this.idle = 0;
    onProgress("Ready", 1);
  }

  private teardown() {
    this.system?.dispose();
    this.titles?.dispose();
    this.cam?.camera.removeFromParent();
    this.photoTex?.dispose();
    this.system = null;
    this.titles = null;
    this.cam = null;
    this.photoTex = null;
    this.data = null;
  }

  // ------------------------------------------------------------------ controls

  play() {
    if (this.time >= DURATION - 0.01) this.time = 0;
    this.playing = true;
  }
  pause() {
    this.playing = false;
  }
  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }
  restart() {
    this.time = 0;
    this.idle = 0;
    this.cam?.resetView();
    this.setPick(-1);
    this.playing = true;
  }
  seek(t: number) {
    this.time = clamp(t, 0, DURATION);
  }
  setZoom(z: number) {
    this.cam?.setZoom(z);
  }
  setDensity(d: number) {
    this.density = d;
    if (this.system) this.active = this.system.setDensity(d);
  }
  setCloud(c: boolean) {
    this.cloud = c;
  }
  clearPick() {
    this.setPick(-1);
  }

  private setPick(i: number) {
    if (this.system) this.system.uniforms.uPick.value = i;
    if (i < 0 || !this.data) {
      this.onPick?.(null);
      return;
    }
    const c = this.data.color;
    this.onPick?.({ lang: this.data.lang[i], color: [c[i * 3], c[i * 3 + 1], c[i * 3 + 2]] });
  }

  // ------------------------------------------------------------------ frame

  private loop = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.1, (now - this.last) / 1000 || 0);
    this.last = now;
    if (this.exporting || !this.system) return;
    if (this.playing) {
      this.time += dt;
      if (this.time >= DURATION) {
        this.time = DURATION;
        this.playing = false;
      }
    } else {
      this.idle += dt; // keeps the settled words softly alive while paused
    }
    const target = this.cloud ? 1 : 0;
    this.cloudMix += (target - this.cloudMix) * Math.min(1, dt * 2.2);
    this.renderAt(this.time, this.time + this.idle);
    if (now - this.lastStats > 110) {
      this.lastStats = now;
      this.emitStats(now);
    }
  };

  /** Render the film at time t. Pure function of (t, shaderTime, viewer zoom). */
  private renderAt(t: number, shaderTime: number) {
    const { system, cam, titles } = this;
    if (!system || !cam || !titles || !this.data) return;
    this.timeline.seek(t);
    const s = this.timeline.state;
    cam.apply(s, t);

    const formation = s.formation * (1 - this.cloudMix);
    const inner = 1 - smoothstep(0.15, 2.4, cam.relZ);
    const u = system.uniforms;
    system.setTime(shaderTime);
    u.uFormation.value = formation;
    u.uAppear.value = s.appear;
    u.uSweep.value = (s.sweep - 0.5) * this.data.pw * 1.5;
    u.uSweepAmt.value = Math.sin(Math.PI * s.sweep);
    system.innerUniforms.uAlpha.value = inner;
    system.ambientUniforms.uAlpha.value = (0.5 - 0.15 * formation) * s.appear * (1 - inner);
    system.ambientUniforms.uHoleAmt.value = formation;
    system.dustUniforms.uAlpha.value = 0.55 * s.appear * (1 - 0.75 * formation);
    titles.set(s.intro, s.finale * (1 - this.cloudMix));
    this.renderer.render(this.scene, cam.camera);
  }

  private emitStats(now: number) {
    if (!this.data || !this.cam) return;
    const s = this.timeline.state;
    const formation = s.formation * (1 - this.cloudMix);
    // a phrase is "formed" once its own flight has finished (delay ≤ threshold)
    const spread = 0.6;
    const thr = (formation * (1 + spread) - 1) / spread;
    const d = this.data.sortedDelays;
    let lo = 0;
    let hi = d.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (d[mid] <= thr) lo = mid + 1;
      else hi = mid;
    }
    const formed = Math.round((lo / d.length) * this.active);
    const inner = 1 - smoothstep(0.15, 2.4, this.cam.relZ);

    if (inner > 0.55) {
      // Inside the eye the floating phrases are multilingual — the card follows them.
      this.reading = Math.floor(this.time * 1.15) % LANGUAGES.length;
    } else if (now - this.lastRead > 900) {
      this.lastRead = now;
      let idx = -1;
      if (formation > 0.97) {
        const p = this.cam.camera.position;
        idx = this.data.pick(p.x, p.y, this.active);
      }
      this.reading = idx >= 0 ? this.data.lang[idx] : Math.floor(this.time * 0.9 + this.idle * 0.9) % LANGUAGES.length;
    }

    this.onStats({
      time: this.time,
      duration: DURATION,
      playing: this.playing,
      phase: phaseAt(this.time),
      formation,
      formed,
      total: this.active,
      reading: this.reading,
      inner,
      finale: s.finale,
      zoom: this.cam.zoom,
      cloud: this.cloud,
    });
  }

  // ------------------------------------------------------------------ sizing

  private resize = () => {
    if (this.exporting) return;
    const w = Math.max(2, this.container.clientWidth);
    const h = Math.max(2, this.container.clientHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.applyViewport(w / h);
  };

  private applyViewport(aspect: number) {
    if (!this.cam || !this.system || !this.titles || !this.data) return;
    this.cam.setAspect(aspect);
    const bufferH = this.renderer.domElement.height;
    this.system.setPxScale(bufferH / (2 * this.cam.tanH));
    this.titles.layout(aspect, this.cam.tanH, this.data.faceX > 0);
  }

  // ------------------------------------------------------------------ export

  get canvas() {
    return this.renderer.domElement;
  }
  get ready() {
    return !!this.system;
  }

  private saved: { zoom: number; panX: number; panY: number; playing: boolean; cloudMix: number; time: number } | null = null;

  beginExport(width: number, height: number) {
    if (!this.cam) throw new Error("Scene is not ready.");
    this.saved = {
      zoom: this.cam.zoom,
      panX: this.cam.panX,
      panY: this.cam.panY,
      playing: this.playing,
      cloudMix: this.cloudMix,
      time: this.time,
    };
    this.exporting = true;
    this.playing = false;
    this.cam.resetView();
    this.cloudMix = 0;
    this.setPick(-1);
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    this.applyViewport(width / height);
  }

  /** Deterministic: the same t always produces the same pixels. */
  renderExportFrame(t: number) {
    this.renderAt(t, t);
  }

  endExport() {
    this.exporting = false;
    if (this.saved && this.cam) {
      this.cam.zoom = this.saved.zoom;
      this.cam.panX = this.saved.panX;
      this.cam.panY = this.saved.panY;
      this.cloudMix = this.saved.cloudMix;
      this.time = this.saved.time;
    }
    this.saved = null;
    this.resize();
  }

  // ------------------------------------------------------------------ pointer

  private bindPointer(el: HTMLCanvasElement) {
    const pts = new Map<number, { x: number; y: number }>();
    let moved = 0;
    let pinch = 0;
    const ndc = (x: number, y: number) => {
      const r = el.getBoundingClientRect();
      return { x: ((x - r.left) / r.width) * 2 - 1, y: -(((y - r.top) / r.height) * 2 - 1), h: r.height };
    };

    el.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        if (!this.cam || this.exporting) return;
        const n = ndc(e.clientX, e.clientY);
        this.cam.zoomAt(n.x, n.y, Math.exp(-e.deltaY * 0.0016));
      },
      { passive: false }
    );

    el.addEventListener("pointerdown", (e) => {
      el.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1) moved = 0;
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch = Math.hypot(a.x - b.x, a.y - b.y);
      }
    });

    el.addEventListener("pointermove", (e) => {
      const p = pts.get(e.pointerId);
      if (!p || !this.cam) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      moved += Math.abs(dx) + Math.abs(dy);
      const r = el.getBoundingClientRect();
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch > 0 && dist > 0) {
          const n = ndc((a.x + b.x) / 2, (a.y + b.y) / 2);
          this.cam.zoomAt(n.x, n.y, dist / pinch);
        }
        pinch = dist;
      } else {
        this.cam.panBy(dx / r.height, dy / r.height); // pan only — never rotate
      }
    });

    const up = (e: PointerEvent) => {
      const had = pts.delete(e.pointerId);
      if (!had || pts.size > 0 || moved > 6) return;
      this.pickAt(ndc(e.clientX, e.clientY));
    };
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", (e) => pts.delete(e.pointerId));
    el.addEventListener("dblclick", () => this.cam?.resetView());
  }

  private pickAt(n: { x: number; y: number }) {
    if (!this.cam || !this.data || this.exporting) return;
    const s = this.timeline.state;
    if (s.formation * (1 - this.cloudMix) < 0.9 || this.cam.relZ <= 0.05) return;
    const p = this.cam.camera.position;
    const half = (p.z - 0.15) * this.cam.tanH;
    const idx = this.data.pick(p.x + n.x * half * this.cam.aspect, p.y + n.y * half, this.active);
    this.setPick(idx);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener("resize", this.resize);
    this.teardown();
    this.atlas?.texture.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

export { MAX_ZOOM, DURATION };
