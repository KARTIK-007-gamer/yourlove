import * as THREE from "three";
import type { ParticleData } from "./PhotoPointSampler";
import type { TextAtlas } from "./MultilingualTextManager";
import { mulberry32 } from "./random";

/**
 * TextParticleSystem
 * One InstancedBufferGeometry + one draw call for all 50,000 phrases.
 * All motion (flight, easing, settle) runs in the vertex shader from uniforms,
 * so any frame is a pure function of time — required for deterministic export.
 *
 * Colour: every glyph fragment is tinted from the photograph at the exact spot
 * that fragment occupies in the finished portrait. Nothing but text ink is ever
 * drawn, yet eyes, lips and embroidery keep their real edges.
 */

const SDF_COMMON = /* glsl */ `
  float sdfAlpha(float sd, float px) {
    // level of detail: when a phrase is only a few pixels tall, thicken its strokes
    float lod = 1.0 - smoothstep(5.0, 28.0, px);
    float th = mix(0.5, 0.31, lod);
    float aa = clamp(fwidth(sd) * 0.75, 0.004, 0.25);
    return smoothstep(th - aa, th + aa, sd);
  }
`;

const MAIN_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uFormation;
  uniform float uAppear;
  uniform float uSizeBoost;
  uniform float uPxScale;
  uniform float uPick;
  uniform vec2 uPortrait;

  attribute vec3 aTarget;
  attribute vec3 aStart;
  attribute vec4 aRect;
  attribute vec4 aShape;
  attribute vec3 aSeed;

  varying vec2 vUv;
  varying vec2 vPhotoUv;
  varying float vE;
  varying float vAlpha;
  varying float vPx;
  varying vec3 vTint;
  varying float vPick;
  varying float vX;
  varying float vTw;
  varying vec2 vQ;

  float ease(float t) { return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }

  void main() {
    const float spread = 0.6;
    float p = clamp(uFormation * (1.0 + spread) - aShape.w * spread, 0.0, 1.0);
    float e = ease(p);

    float tt = uTime * 0.11;
    vec3 s = aStart + vec3(
      sin(tt + aSeed.x * 6.2832) * 1.5,
      cos(tt * 0.83 + aSeed.y * 6.2832) * 1.2,
      sin(tt * 0.61 + aSeed.z * 6.2832) * 1.8);
    vec3 pos = mix(s, aTarget, e);

    // curved flight path that collapses to nothing on arrival
    float arc = sin(p * 3.14159265) * (1.0 - e);
    vec2 dlt = aStart.xy - aTarget.xy;
    vec2 side = normalize(vec2(-dlt.y, dlt.x) + 1e-4);
    pos.xy += side * arc * (aSeed.x - 0.5) * 7.0;
    pos.z += arc * (aSeed.y - 0.5) * 4.0;

    // Distance-aware size. Far away a phrase is a few pixels tall, so it grows a
    // little and neighbours overlap into a solid, hole-free portrait. Up close it
    // shrinks so that phrases separate and every one can be read on its own.
    float depth0 = max(-(modelViewMatrix * vec4(pos, 1.0)).z, 1e-3);
    float px0 = aShape.y * uSizeBoost * uPxScale / depth0;
    float settled = uSizeBoost * mix(1.5, 0.62, smoothstep(9.0, 32.0, px0));

    float hero = step(0.92, aSeed.z);
    float sc = mix(mix(2.4, 6.5, hero), settled, e);
    float rot = aShape.z * (1.0 - e); // upright once settled
    vec2 q = position.xy * aShape.xy * sc;
    float c = cos(rot), sn = sin(rot);
    pos.xy += vec2(q.x * c - q.y * sn, q.x * sn + q.y * c);

    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;
    float depth = -mv.z;
    float hh = aShape.y * sc;

    float nearFade = smoothstep(hh * 2.0, hh * 9.0, depth);
    float haze = mix(1.0 - 0.8 * smoothstep(18.0, 62.0, depth), 1.0, e);
    float ap = smoothstep(aSeed.x * 0.8, aSeed.x * 0.8 + 0.2, uAppear);
    vAlpha = nearFade * haze * ap * mix(0.5, 1.0, e);
    vPx = hh * uPxScale / max(depth, 1e-3);

    vUv = aRect.xy + vec2(uv.x, 1.0 - uv.y) * aRect.zw;
    vPhotoUv = (aTarget.xy + position.xy * aShape.xy * settled) / uPortrait + 0.5;
    vE = e;
    vTint = aSeed.y < 0.4 ? vec3(1.0, 0.62, 0.74) : (aSeed.y < 0.7 ? vec3(0.93, 0.72, 0.60) : vec3(1.0, 0.95, 0.91));
    vPick = abs(float(gl_InstanceID) - uPick) < 0.5 ? 1.0 : 0.0;
    vX = aTarget.x;
    vTw = sin(uTime * 1.3 + aSeed.x * 50.0);
    vQ = uv;
  }
`;

const MAIN_FRAG = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform sampler2D uPhoto;
  uniform float uGain;
  uniform float uSweep;
  uniform float uSweepAmt;
  uniform vec2 uPortrait;

  varying vec2 vUv;
  varying vec2 vPhotoUv;
  varying float vE;
  varying float vAlpha;
  varying float vPx;
  varying vec3 vTint;
  varying float vPick;
  varying float vX;
  varying float vTw;
  varying vec2 vQ;

  ${SDF_COMMON}

  void main() {
    float sd = texture2D(uAtlas, vUv).r;
    float a = sdfAlpha(sd, vPx);
    // Far level of detail: a settled phrase only a few pixels tall cannot show
    // strokes, so it fills its own quad instead of vanishing. Zoom in and the
    // same quad resolves into its letters.
    float far = (1.0 - smoothstep(3.5, 13.0, vPx)) * vE;
    vec2 qd = abs(vQ * 2.0 - 1.0);
    float chip = smoothstep(1.0, 0.8, qd.y) * smoothstep(1.0, 0.94, qd.x);
    a = mix(a, max(a, chip), far);
    float halo = smoothstep(0.15, 0.5, sd) * (1.0 - vE) * 0.3; // glow only while flying

    vec3 photo = texture2D(uPhoto, vPhotoUv).rgb * uGain;
    // when a phrase fills the screen, lift very dark ink just enough to read it
    float close = smoothstep(60.0, 420.0, vPx);
    photo += vec3(0.20, 0.15, 0.17) * close * (1.0 - dot(photo, vec3(0.3333)));

    vec3 col = mix(vTint, photo, smoothstep(0.15, 0.9, vE));
    float sw = exp(-pow((vX - uSweep) / (uPortrait.x * 0.16), 2.0)) * uSweepAmt;
    col *= 1.0 + sw * 0.2 + vTw * 0.03 * vE;
    col += vec3(1.0, 0.78, 0.72) * sw * 0.025;
    col = mix(col, vec3(1.0, 0.97, 0.94), vPick);

    float alpha = max(a, halo) * vAlpha;
    alpha = mix(alpha, a, vPick);
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

const FLOAT_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uAlpha;
  uniform float uFarA;
  uniform float uFarB;
  uniform float uPxScale;
  uniform vec3 uOrigin;
  uniform vec2 uHole;
  uniform float uHoleAmt;

  attribute vec3 aPos;
  attribute vec2 aSize;
  attribute vec3 aSeed;
  attribute vec4 aRect;

  varying vec2 vUv;
  varying float vAlpha;
  varying float vPx;
  varying vec3 vTint;

  void main() {
    vec3 pos = uOrigin + aPos;
    pos += vec3(
      sin(uTime * 0.23 + aSeed.x * 6.2832),
      cos(uTime * 0.19 + aSeed.y * 6.2832),
      sin(uTime * 0.15 + aSeed.z * 6.2832)) * aSize.y * 2.5;
    // where does the line of sight to this phrase cross the portrait plane?
    float tpl = cameraPosition.z / max(cameraPosition.z - pos.z, 1e-3);
    vec2 hit = cameraPosition.xy + (pos.xy - cameraPosition.xy) * tpl;
    vec2 dd = abs(hit) - uHole;
    float outside = smoothstep(-0.2, 0.9, max(dd.x, dd.y));
    pos.xy += position.xy * aSize;
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;
    float depth = -mv.z;
    float nearFade = smoothstep(aSize.y * 2.0, aSize.y * 8.0, depth);
    float farFade = 1.0 - smoothstep(uFarA, uFarB, depth);
    float tw = 0.78 + 0.22 * sin(uTime * 0.9 + aSeed.x * 40.0);
    vAlpha = uAlpha * nearFade * farFade * tw * (0.45 + 0.55 * aSeed.z) * mix(1.0, outside, uHoleAmt);
    vPx = aSize.y * uPxScale / max(depth, 1e-3);
    vUv = aRect.xy + vec2(uv.x, 1.0 - uv.y) * aRect.zw;
    vec3 warm = aSeed.y < 0.5 ? vec3(1.0, 0.76, 0.83) : vec3(0.96, 0.80, 0.70);
    vTint = mix(vec3(1.0, 0.965, 0.935), warm, step(0.45, aSeed.x));
  }
`;

const FLOAT_FRAG = /* glsl */ `
  uniform sampler2D uAtlas;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vPx;
  varying vec3 vTint;

  ${SDF_COMMON}

  void main() {
    float sd = texture2D(uAtlas, vUv).r;
    float a = sdfAlpha(sd, vPx);
    float halo = smoothstep(0.1, 0.5, sd) * 0.2; // soft, never neon
    float alpha = max(a, halo) * vAlpha;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(vTint, alpha);
  }
`;

const DUST_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uPxScale;
  attribute float aSeed;
  varying float vA;
  varying float vSeed;
  void main() {
    vec3 pos = position + vec3(sin(uTime * 0.13 + aSeed * 40.0), cos(uTime * 0.11 + aSeed * 23.0), sin(uTime * 0.09 + aSeed * 61.0)) * 1.2;
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;
    float depth = max(-mv.z, 0.05);
    gl_PointSize = clamp(uPxScale * (0.03 + 0.05 * aSeed) / depth, 1.0, 14.0);
    vA = smoothstep(0.6, 3.0, depth) * (0.4 + 0.6 * abs(sin(uTime * 0.7 + aSeed * 90.0)));
    vSeed = aSeed;
  }
`;

const DUST_FRAG = /* glsl */ `
  uniform float uAlpha;
  varying float vA;
  varying float vSeed;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.0, d);
    vec3 col = mix(vec3(1.0, 0.70, 0.80), vec3(1.0, 0.90, 0.80), vSeed);
    gl_FragColor = vec4(col, a * a * vA * uAlpha);
  }
`;

function quadGeometry(): THREE.InstancedBufferGeometry {
  const base = new THREE.PlaneGeometry(1, 1);
  const g = new THREE.InstancedBufferGeometry();
  g.index = base.index;
  g.setAttribute("position", base.getAttribute("position"));
  g.setAttribute("uv", base.getAttribute("uv"));
  return g;
}

const inst = (arr: Float32Array, size: number) => new THREE.InstancedBufferAttribute(arr, size);

export class TextParticleSystem {
  readonly group = new THREE.Group();
  readonly uniforms: Record<string, THREE.IUniform>;
  readonly innerUniforms: Record<string, THREE.IUniform>;
  readonly ambientUniforms: Record<string, THREE.IUniform>;
  readonly dustUniforms: Record<string, THREE.IUniform>;
  private geometry: THREE.InstancedBufferGeometry;
  private disposables: { dispose(): void }[] = [];

  constructor(
    private data: ParticleData,
    atlas: TextAtlas,
    photo: THREE.Texture,
    englishIndex: number
  ) {
    const N = data.count;

    // ---------- the portrait: 50,000 multilingual phrases, one draw call
    const g = (this.geometry = quadGeometry());
    const rects = new Float32Array(N * 4);
    for (let i = 0; i < N; i++) rects.set(atlas.rects.subarray(data.lang[i] * 4, data.lang[i] * 4 + 4), i * 4);
    g.setAttribute("aTarget", inst(data.target, 3));
    g.setAttribute("aStart", inst(data.start, 3));
    g.setAttribute("aRect", inst(rects, 4));
    g.setAttribute("aShape", inst(data.shape, 4));
    g.setAttribute("aSeed", inst(data.seed, 3));
    g.instanceCount = N;

    this.uniforms = {
      uTime: { value: 0 },
      uFormation: { value: 0 },
      uAppear: { value: 0 },
      uSizeBoost: { value: 1 },
      uPxScale: { value: 1000 },
      uPick: { value: -1 },
      uPortrait: { value: new THREE.Vector2(data.pw, data.ph) },
      uAtlas: { value: atlas.texture },
      uPhoto: { value: photo },
      uGain: { value: 1.1 },
      uSweep: { value: 0 },
      uSweepAmt: { value: 0 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: MAIN_VERT,
      fragmentShader: MAIN_FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false; // positions are computed on the GPU
    mesh.renderOrder = 2;
    this.group.add(mesh);
    this.disposables.push(g, mat);

    // ---------- behind her eye: thousands of "I LOVE YOU" in every language.
    // English recurs most often, while all 117 scripts drift through the dive.
    const rnd = mulberry32(77);
    const inner = this.makeFloat(5200, atlas, (i, pos, size, rect) => {
      const z = -(0.9 + Math.pow(rnd(), 1.15) * 42);
      const rad = (0.4 + Math.abs(z) * 0.5) * Math.sqrt(rnd());
      const ang = rnd() * Math.PI * 2;
      pos[i * 3] = Math.cos(ang) * rad;
      pos[i * 3 + 1] = Math.sin(ang) * rad;
      pos[i * 3 + 2] = z;
      const lang = rnd() < 0.42 ? englishIndex : Math.floor(rnd() * englishIndex);
      const h = (0.022 + 0.04 * rnd()) * (1 + Math.abs(z) * 0.1) * (lang === englishIndex ? 1.2 : 1);
      size[i * 2] = h * atlas.aspects[lang];
      size[i * 2 + 1] = h;
      rect.set(atlas.rects.subarray(lang * 4, lang * 4 + 4), i * 4);
    });
    this.innerUniforms = inner.uniforms;
    this.innerUniforms.uOrigin.value.set(data.eye.x, data.eye.y, data.eye.z);
    this.innerUniforms.uFarA.value = 15;
    this.innerUniforms.uFarB.value = 34;
    inner.mesh.renderOrder = 0;

    // ---------- ambient multilingual phrases drifting behind the portrait plane
    const langCount = englishIndex;
    const ambient = this.makeFloat(700, atlas, (i, pos, size, rect) => {
      pos[i * 3] = (rnd() - 0.5) * data.pw * 1.9;
      pos[i * 3 + 1] = (rnd() - 0.5) * data.ph * 1.9;
      pos[i * 3 + 2] = -1.2 - rnd() * 8;
      const l = Math.floor(rnd() * langCount);
      const h = 0.1 + rnd() * 0.24;
      size[i * 2] = h * atlas.aspects[l];
      size[i * 2 + 1] = h;
      rect.set(atlas.rects.subarray(l * 4, l * 4 + 4), i * 4);
    });
    this.ambientUniforms = ambient.uniforms;
    this.ambientUniforms.uFarA.value = 70;
    this.ambientUniforms.uFarB.value = 110;
    this.ambientUniforms.uHole.value.set(data.pw / 2, data.ph / 2);
    ambient.mesh.renderOrder = 1;

    // ---------- fine glowing dust
    const D = 900;
    const dp = new Float32Array(D * 3);
    const ds = new Float32Array(D);
    for (let i = 0; i < D; i++) {
      dp[i * 3] = (rnd() - 0.5) * 60;
      dp[i * 3 + 1] = (rnd() - 0.5) * 36;
      dp[i * 3 + 2] = -25 + rnd() * 45;
      ds[i] = rnd();
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute("position", new THREE.BufferAttribute(dp, 3));
    dg.setAttribute("aSeed", new THREE.BufferAttribute(ds, 1));
    this.dustUniforms = { uTime: { value: 0 }, uPxScale: { value: 1000 }, uAlpha: { value: 0 } };
    const dm = new THREE.ShaderMaterial({
      uniforms: this.dustUniforms,
      vertexShader: DUST_VERT,
      fragmentShader: DUST_FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const dust = new THREE.Points(dg, dm);
    dust.frustumCulled = false;
    dust.renderOrder = 3;
    this.group.add(dust);
    this.disposables.push(dg, dm);
  }

  private makeFloat(
    count: number,
    atlas: TextAtlas,
    fill: (i: number, pos: Float32Array, size: Float32Array, rect: Float32Array) => void
  ) {
    const rnd = mulberry32(count * 13 + 5);
    const pos = new Float32Array(count * 3);
    const size = new Float32Array(count * 2);
    const rect = new Float32Array(count * 4);
    const seed = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      fill(i, pos, size, rect);
      seed[i * 3] = rnd();
      seed[i * 3 + 1] = rnd();
      seed[i * 3 + 2] = rnd();
    }
    const g = quadGeometry();
    g.setAttribute("aPos", inst(pos, 3));
    g.setAttribute("aSize", inst(size, 2));
    g.setAttribute("aRect", inst(rect, 4));
    g.setAttribute("aSeed", inst(seed, 3));
    g.instanceCount = count;
    const uniforms: Record<string, THREE.IUniform> = {
      uTime: { value: 0 },
      uAlpha: { value: 0 },
      uFarA: { value: 20 },
      uFarB: { value: 40 },
      uPxScale: { value: 1000 },
      uOrigin: { value: new THREE.Vector3() },
      uHole: { value: new THREE.Vector2(1, 1) },
      uHoleAmt: { value: 0 },
      uAtlas: { value: atlas.texture },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: FLOAT_VERT,
      fragmentShader: FLOAT_FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false;
    this.group.add(mesh);
    this.disposables.push(g, mat);
    return { mesh, uniforms };
  }

  /** Thin or restore the portrait; sizes grow to keep coverage constant. */
  setDensity(d: number): number {
    const n = Math.max(1000, Math.min(this.data.count, Math.round(this.data.count * d)));
    this.geometry.instanceCount = n;
    this.uniforms.uSizeBoost.value = Math.sqrt(this.data.count / n);
    return n;
  }

  setPxScale(v: number) {
    this.uniforms.uPxScale.value = v;
    this.innerUniforms.uPxScale.value = v;
    this.ambientUniforms.uPxScale.value = v;
    this.dustUniforms.uPxScale.value = v;
  }

  setTime(t: number) {
    this.uniforms.uTime.value = t;
    this.innerUniforms.uTime.value = t;
    this.ambientUniforms.uTime.value = t;
    this.dustUniforms.uTime.value = t;
  }

  dispose() {
    this.disposables.forEach((d) => d.dispose());
    this.group.removeFromParent();
  }
}
