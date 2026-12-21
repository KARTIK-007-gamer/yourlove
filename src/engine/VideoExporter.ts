import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import type { SceneManager } from "./SceneManager";
import { DURATION } from "./AnimationTimeline";

/**
 * VideoExporter
 * Primary path: WebCodecs H.264 → MP4, rendered frame by frame (not real time),
 * so the reel is identical on every machine regardless of GPU speed.
 * Fallback: real-time MediaRecorder capture when WebCodecs H.264 is unavailable.
 */

export interface ExportOptions {
  width: number;
  height: number;
  fps: 30 | 60;
  onProgress: (p: number) => void;
  signal: { cancelled: boolean };
  /** Length to render in seconds. Defaults to the whole film. */
  seconds?: number;
}

export interface ExportResult {
  blob: Blob;
  ext: "mp4" | "webm";
  mode: "webcodecs" | "realtime";
}

const H264 = ["avc1.64002A", "avc1.640028", "avc1.4D402A", "avc1.4D4028", "avc1.42E02A", "avc1.42E028"];

async function pickCodec(width: number, height: number, fps: number): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") return null;
  for (const codec of H264) {
    const cfg: VideoEncoderConfig = { codec, width, height, bitrate: fps === 60 ? 18_000_000 : 12_000_000, framerate: fps };
    try {
      const res = await VideoEncoder.isConfigSupported(cfg);
      if (res.supported) return cfg;
    } catch {
      /* try the next profile */
    }
  }
  return null;
}

/** Which path this browser will take — shown in the export dialog before starting. */
export async function exportCapability(width: number, height: number, fps: number): Promise<"webcodecs" | "realtime" | "none"> {
  if (await pickCodec(width, height, fps)) return "webcodecs";
  if (typeof MediaRecorder !== "undefined" && "captureStream" in HTMLCanvasElement.prototype) return "realtime";
  return "none";
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

export async function exportReel(scene: SceneManager, opts: ExportOptions): Promise<ExportResult> {
  const { width, height, fps, onProgress, signal } = opts;
  const cfg = await pickCodec(width, height, fps);
  scene.beginExport(width, height);
  try {
    if (cfg) return await viaWebCodecs(scene, cfg, opts);
    return await viaMediaRecorder(scene, fps, onProgress, signal);
  } finally {
    scene.endExport();
  }
}

async function viaWebCodecs(scene: SceneManager, cfg: VideoEncoderConfig, opts: ExportOptions): Promise<ExportResult> {
  const { width, height, fps, onProgress, signal } = opts;
  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: "avc", width, height, frameRate: fps },
    fastStart: "in-memory",
  });
  let failure: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => {
      failure = e;
    },
  });
  encoder.configure(cfg);

  const total = Math.round(Math.min(DURATION, opts.seconds ?? DURATION) * fps);
  const frameDur = 1e6 / fps;
  for (let i = 0; i < total; i++) {
    if (signal.cancelled) break;
    if (failure) throw failure;
    scene.renderExportFrame(i / fps);
    // read the canvas in the same task as the render, before the buffer is cleared
    const frame = new VideoFrame(scene.canvas, { timestamp: Math.round(i * frameDur), duration: Math.round(frameDur) });
    encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
    frame.close();
    while (encoder.encodeQueueSize > 8) await tick();
    if (i % 2 === 0) {
      onProgress(i / total);
      await tick();
    }
  }
  if (signal.cancelled) {
    try {
      encoder.close();
    } catch {
      /* already closed */
    }
    throw new DOMException("Export cancelled", "AbortError");
  }
  await encoder.flush();
  if (failure) throw failure;
  encoder.close();
  muxer.finalize();
  onProgress(1);
  return { blob: new Blob([muxer.target.buffer], { type: "video/mp4" }), ext: "mp4", mode: "webcodecs" };
}

function viaMediaRecorder(
  scene: SceneManager,
  fps: number,
  onProgress: (p: number) => void,
  signal: { cancelled: boolean }
): Promise<ExportResult> {
  return new Promise((resolve, reject) => {
    if (typeof MediaRecorder === "undefined") {
      reject(new Error("This browser cannot record video."));
      return;
    }
    const types = ["video/mp4;codecs=avc1.640028", "video/mp4", "video/webm;codecs=vp9", "video/webm"];
    const mime = types.find((t) => MediaRecorder.isTypeSupported(t));
    if (!mime) {
      reject(new Error("This browser cannot record video."));
      return;
    }
    const stream = scene.canvas.captureStream(fps);
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 12_000_000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onerror = () => reject(new Error("Recording failed."));
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      if (signal.cancelled) reject(new DOMException("Export cancelled", "AbortError"));
      else {
        const ext = mime.startsWith("video/mp4") ? "mp4" : "webm";
        resolve({ blob: new Blob(chunks, { type: mime.split(";")[0] }), ext, mode: "realtime" });
      }
    };
    scene.renderExportFrame(0);
    rec.start();
    const t0 = performance.now();
    const step = () => {
      const t = (performance.now() - t0) / 1000;
      if (signal.cancelled || t >= DURATION) {
        scene.renderExportFrame(Math.min(t, DURATION));
        onProgress(1);
        setTimeout(() => rec.stop(), 150);
        return;
      }
      scene.renderExportFrame(t);
      onProgress(t / DURATION);
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}
