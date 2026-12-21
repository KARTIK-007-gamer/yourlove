import * as THREE from "three";
import type { TimelineState } from "./AnimationTimeline";
import { clamp, lerp, smoothstep } from "./random";

/**
 * CameraController
 * The camera only ever translates: dolly, push-in, pan. Its rotation is locked
 * to identity and the portrait is never transformed, so the reconstructed
 * person always stays upright and front-facing.
 */

const FOV = 35;
const Z_NEAR = 0.4; // how close the approach gets before passing through
const INNER_DEPTH = 9; // how far the camera travels behind the eye
export const MAX_ZOOM = 40;

export class CameraController {
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 400);
  readonly tanH = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
  zoom = 1;
  panX = 0;
  panY = 0;
  /** Signed distance in front of (+) or behind (−) the eye's surface. */
  relZ = 20;

  constructor(
    private pw: number,
    private ph: number,
    private eye: { x: number; y: number; z: number },
    private faceX: number
  ) {}

  get aspect() {
    return this.camera.aspect;
  }

  setAspect(a: number) {
    this.camera.aspect = a;
    this.camera.updateProjectionMatrix();
  }

  /** Full-portrait framing for the current viewport shape. */
  frame() {
    const va = this.camera.aspect;
    let visH = Math.max(this.ph / 0.76, this.pw / (0.97 * va));
    let y = -0.02 * visH;
    if (va < 1) {
      // tall screens / 9:16 reel: let the person fill the frame, titles go below
      visH = Math.min(visH, this.ph / 0.62);
      y = -0.085 * visH;
    }
    const visW = visH * va;
    let x = 0;
    if (visW < this.pw) {
      const lim = (this.pw - visW) / 2;
      x = clamp(this.faceX, -lim, lim);
    }
    return { x, y, z: visH / (2 * this.tanH) };
  }

  apply(s: TimelineState, t: number) {
    const f = this.frame();
    let x = f.x + s.drift * Math.sin(t * 0.21) * 1.8;
    let y = f.y + s.drift * Math.sin(t * 0.17 + 1.3) * 1.0;

    // constant-rate visual zoom towards the eye (log-space dolly)
    const z0 = f.z * s.dolly;
    const zA = Math.exp(lerp(Math.log(z0), Math.log(Z_NEAR), s.dive));
    const k = smoothstep(0, 0.62, s.dive);
    x = lerp(x, this.eye.x, k);
    y = lerp(y, this.eye.y, k);
    let z = zA - s.through * (Z_NEAR + INNER_DEPTH);

    // viewer zoom / pan, released as the film takes over for the dive
    const u = 1 - clamp(s.dive * 2.5);
    const zm = 1 + (this.zoom - 1) * u;
    if (z > 0) z /= zm;
    x += this.panX * u;
    y += this.panY * u;
    if (zm > 1.001) {
      x = clamp(x, -this.pw / 2, this.pw / 2);
      y = clamp(y, -this.ph / 2, this.ph / 2);
    }

    this.relZ = z;
    this.camera.position.set(x, y, this.eye.z + z);
    this.camera.rotation.set(0, 0, 0);
    this.camera.updateMatrixWorld();
  }

  /** Zoom keeping the point under the cursor fixed. ndc in −1..1. */
  zoomAt(ndcX: number, ndcY: number, factor: number) {
    const next = clamp(this.zoom * factor, 1, MAX_ZOOM);
    if (next === this.zoom || this.relZ <= 0) return;
    const before = this.relZ * this.tanH;
    const after = before * (this.zoom / next);
    this.panX += ndcX * (before - after) * this.camera.aspect;
    this.panY += ndcY * (before - after);
    this.zoom = next;
    if (next <= 1.0001) this.resetView();
  }

  setZoom(z: number) {
    this.zoomAt(0, 0, clamp(z, 1, MAX_ZOOM) / this.zoom);
  }

  /** Drag-to-pan in normalised viewport-height units. */
  panBy(dxFrac: number, dyFrac: number) {
    if (this.zoom <= 1.0001 || this.relZ <= 0) return;
    const span = 2 * this.relZ * this.tanH;
    this.panX = clamp(this.panX - dxFrac * span, -this.pw, this.pw);
    this.panY = clamp(this.panY + dyFrac * span, -this.ph, this.ph);
  }

  resetView() {
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
  }
}
