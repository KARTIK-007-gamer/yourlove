import { useEffect, useRef, useState } from "react";
import {
  Cloud,
  Download,
  Eye,
  EyeOff,
  Film,
  ImagePlus,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
} from "lucide-react";
import { LANGUAGES } from "../data/LanguageDatabase";
import { PHASES } from "../engine/AnimationTimeline";
import { MAX_ZOOM, type PickInfo, type SceneManager, type SceneStats } from "../engine/SceneManager";
import { exportCapability, exportReel, type ExportResult } from "../engine/VideoExporter";

interface Props {
  stats: SceneStats;
  scene: SceneManager;
  picked: PickInfo | null;
  soundOn: boolean;
  onToggleSound: () => void;
  onChangePhoto: () => void;
}

const glass = "rounded-2xl border border-white/10 bg-black/40 backdrop-blur-xl";
const label = "text-[9px] tracking-[0.32em] text-white/40";
const iconBtn =
  "flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/12 bg-black/30 text-white/80 backdrop-blur transition hover:border-rose-200/50 hover:text-white";

export default function CinematicUI({ stats, scene, picked, soundOn, onToggleSound, onChangePhoto }: Props) {
  const [hidden, setHidden] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [density, setDensity] = useState(1);
  const [showExport, setShowExport] = useState(false);

  useEffect(() => {
    const onFs = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (showExport || (e.target as HTMLElement)?.tagName === "INPUT") return;
      if (e.code === "Space") {
        e.preventDefault();
        scene.toggle();
      } else if (e.key === "h" || e.key === "H") setHidden((h) => !h);
      else if (e.key === "f" || e.key === "F") toggleFullscreen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [scene, showExport]);

  const phase = PHASES[stats.phase];
  const pct = Math.round((stats.formed / Math.max(1, stats.total)) * 100);
  const reading =
    stats.reading < 0
      ? { name: "English", native: "I LOVE YOU", rtl: false }
      : { ...LANGUAGES[stats.reading], rtl: !!LANGUAGES[stats.reading].rtl };
  const pickedLang = picked ? LANGUAGES[picked.lang] : null;
  // side panels step aside for the dive and the closing title
  const sideFade = 1 - Math.min(1, Math.max(stats.inner, stats.finale) * 1.4);
  const zoomV = Math.log(Math.max(1, stats.zoom)) / Math.log(MAX_ZOOM);

  if (hidden) {
    return (
      <button
        onClick={() => setHidden(false)}
        aria-label="Show interface"
        className={`${iconBtn} absolute right-4 top-4 z-20 opacity-40 hover:opacity-100`}
      >
        <Eye className="h-4 w-4" />
      </button>
    );
  }

  return (
    <>
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-28 bg-gradient-to-b from-black/75 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-44 bg-gradient-to-t from-black/85 to-transparent" />

      {/* HEADER */}
      <header className="absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-3 px-4 pt-4 sm:px-7 sm:pt-5">
        <div className="min-w-0">
          <h1 className="truncate font-display text-lg tracking-[0.22em] text-[#fbf1ec] sm:text-2xl">LOVE IN EVERY LANGUAGE</h1>
          <p className="mt-1 text-[9px] tracking-[0.3em] text-white/50 sm:text-[10px]">
            117 LANGUAGES <span className="text-rose-300">·</span> 50,000 EXPRESSIONS
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={onToggleSound} className={iconBtn} aria-label={soundOn ? "Mute sound" : "Play sound"} title="Sound">
            {soundOn ? <Volume2 className="h-4 w-4 text-rose-200" /> : <VolumeX className="h-4 w-4" />}
          </button>
          <button onClick={onChangePhoto} className={iconBtn} aria-label="Change photograph or markers" title="Photograph & eye marker">
            <ImagePlus className="h-4 w-4" />
          </button>
          <button onClick={() => setHidden(true)} className={iconBtn} aria-label="Hide interface" title="Hide interface (H)">
            <EyeOff className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* LEFT PANEL */}
      <aside
        className="absolute left-7 top-1/2 z-20 hidden w-48 -translate-y-1/2 transition-opacity duration-500 lg:block"
        style={{ opacity: sideFade, pointerEvents: sideFade < 0.3 ? "none" : "auto" }}
      >
        <div className={`${glass} space-y-4 p-4`}>
          <div>
            <p className={label}>TOTAL PARTICLES</p>
            <p className="mt-1 text-xl font-light tabular-nums text-[#fbf1ec]">{stats.total.toLocaleString()}</p>
          </div>
          <div>
            <p className={label}>FORMED</p>
            <p className="mt-1 text-xl font-light tabular-nums text-rose-200">{stats.formed.toLocaleString()}</p>
          </div>
          <div>
            <div className="flex items-baseline justify-between">
              <p className={label}>FORMATION</p>
              <p className="text-xs tabular-nums text-white/70">{pct}%</p>
            </div>
            <div className="mt-2 h-px w-full bg-white/15">
              <div className="h-px bg-rose-200 transition-[width] duration-200" style={{ width: `${pct}%` }} />
            </div>
          </div>
          <div className="border-t border-white/10 pt-3">
            <p className="text-[9px] tracking-[0.32em] text-rose-200">
              PHASE {phase.n} — {phase.title}
            </p>
            <p className="mt-1.5 text-[11px] leading-relaxed text-white/55">{phase.note}</p>
          </div>
          <label className="block border-t border-white/10 pt-3">
            <span className={label}>DENSITY</span>
            <input
              type="range"
              className="cine-range mt-2 w-full"
              min={0.2}
              max={1}
              step={0.05}
              value={density}
              onChange={(e) => {
                const d = parseFloat(e.target.value);
                setDensity(d);
                scene.setDensity(d);
              }}
            />
          </label>
        </div>
      </aside>

      {/* RIGHT PANEL */}
      <aside
        className="absolute right-7 top-1/2 z-20 hidden w-56 -translate-y-1/2 transition-opacity duration-500 lg:block"
        style={{ opacity: stats.inner > 0.6 ? 1 : sideFade, pointerEvents: "auto" }}
      >
        <div className={`${glass} p-4`}>
          <p className="text-[9px] tracking-[0.32em] text-rose-200">NOW READING</p>
          <p className="mt-3 text-[10px] uppercase tracking-[0.25em] text-white/50">{reading.name}</p>
          <p className="phrase mt-1.5 break-words text-xl leading-snug text-[#fbf1ec]" dir={reading.rtl ? "rtl" : "ltr"}>
            {reading.native}
          </p>
          <p className="mt-2 text-[11px] text-white/50">English: “I love you”</p>
        </div>
        {pickedLang && picked && (
          <div className={`${glass} relative mt-3 border-rose-200/25 p-4`}>
            <button onClick={() => scene.clearPick()} aria-label="Close" className="absolute right-2.5 top-2.5 text-white/40 hover:text-white">
              <X className="h-3.5 w-3.5" />
            </button>
            <p className="text-[9px] tracking-[0.32em] text-white/45">SELECTED PHRASE</p>
            <p className="mt-2 text-[10px] uppercase tracking-[0.25em] text-white/50">{pickedLang.name}</p>
            <p className="phrase mt-1 break-words text-lg leading-snug" dir={pickedLang.rtl ? "rtl" : "ltr"}>
              {pickedLang.native}
            </p>
            <p className="mt-2 flex items-center gap-2 text-[11px] text-white/50">
              <span
                className="inline-block h-3 w-3 rounded-full border border-white/20"
                style={{ background: `rgb(${picked.color[0]},${picked.color[1]},${picked.color[2]})` }}
              />
              “I love you” · colour from the photo
            </p>
          </div>
        )}
      </aside>

      {/* MOBILE / TABLET STRIP */}
      <div className="absolute inset-x-4 top-[4.6rem] z-20 flex items-center justify-between gap-3 text-[9px] tracking-[0.2em] text-white/55 lg:hidden">
        <span className="tabular-nums">
          FORMED {stats.formed.toLocaleString()} / {stats.total.toLocaleString()} · {pct}%
        </span>
        <span className="phrase max-w-[50%] truncate text-right text-[11px] tracking-normal text-rose-100" dir={reading.rtl ? "rtl" : "ltr"}>
          {reading.native}
        </span>
      </div>

      {/* BOTTOM CONTROLS */}
      <div className="absolute inset-x-0 bottom-0 z-20 px-4 pb-4 sm:px-7 sm:pb-5">
        <div className="mb-2 flex items-end justify-between gap-4">
          <p className="text-[9px] tracking-[0.34em] text-rose-200 sm:text-[10px]">
            PHASE {phase.n} <span className="text-white/30">—</span> <span className="text-white/80">{phase.title}</span>
          </p>
          <p className="text-[10px] tabular-nums text-white/40">
            {stats.time.toFixed(1)}s / {stats.duration}s
          </p>
        </div>

        <div className="relative">
          <input
            type="range"
            aria-label="Timeline"
            className="cine-range w-full"
            min={0}
            max={stats.duration}
            step={0.02}
            value={stats.time}
            onChange={(e) => scene.seek(parseFloat(e.target.value))}
          />
          <div className="pointer-events-none absolute inset-x-0 top-full mt-0.5 hidden h-3 sm:block">
            {PHASES.map((p, i) => (
              <span
                key={p.n}
                className={`absolute text-[8px] tracking-[0.2em] ${i === stats.phase ? "text-rose-200" : "text-white/25"}`}
                style={{ left: `${(p.start / stats.duration) * 100}%` }}
              >
                {p.n}
              </span>
            ))}
          </div>
        </div>

        <div className="mt-4 flex items-center gap-2 sm:mt-5 sm:gap-3">
          <button
            onClick={() => scene.toggle()}
            aria-label={stats.playing ? "Pause" : "Play"}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-rose-200 text-[#1a0d12] transition hover:bg-white"
          >
            {stats.playing ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
          </button>
          <button onClick={() => scene.restart()} className={iconBtn} aria-label="Restart" title="Restart">
            <RotateCcw className="h-4 w-4" />
          </button>
          <button
            onClick={() => scene.setCloud(!stats.cloud)}
            className={`${iconBtn} ${stats.cloud ? "border-rose-200/60 text-rose-200" : ""}`}
            aria-label="Toggle particle cloud"
            title={stats.cloud ? "Back to the portrait" : "Scatter into a cloud"}
          >
            <Cloud className="h-4 w-4" />
          </button>

          <label className="ml-1 flex min-w-0 flex-1 items-center gap-2 sm:max-w-56" title="Camera zoom (scroll or pinch, drag to pan)">
            <ZoomIn className="h-4 w-4 shrink-0 text-white/50" />
            <input
              type="range"
              aria-label="Camera zoom"
              className="cine-range w-full"
              min={0}
              max={1}
              step={0.005}
              value={zoomV}
              onChange={(e) => scene.setZoom(Math.pow(MAX_ZOOM, parseFloat(e.target.value)))}
            />
          </label>

          <p className="ml-2 hidden flex-1 text-[10px] text-white/30 xl:block">
            Scroll to zoom · drag to pan · click any phrase · Space plays · H hides the interface
          </p>
          <div className="flex-1 xl:hidden" />

          <button
            onClick={() => setShowExport(true)}
            className="flex h-10 shrink-0 items-center gap-2 rounded-full border border-white/15 bg-black/30 px-4 text-[10px] tracking-[0.22em] text-white/85 backdrop-blur transition hover:border-rose-200/50"
          >
            <Film className="h-4 w-4" /> <span className="hidden sm:inline">EXPORT</span> 9:16
          </button>
          <button onClick={toggleFullscreen} className={iconBtn} aria-label="Fullscreen" title="Fullscreen (F)">
            {fullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {showExport && <ExportDialog scene={scene} onClose={() => setShowExport(false)} />}
    </>
  );
}

function ExportDialog({ scene, onClose }: { scene: SceneManager; onClose: () => void }) {
  const [fps, setFps] = useState<30 | 60>(30);
  const [cap, setCap] = useState<"webcodecs" | "realtime" | "none" | null>(null);
  const [status, setStatus] = useState<"idle" | "running" | "done" | "error">("idle");
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<(ExportResult & { url: string }) | null>(null);
  const [error, setError] = useState("");
  const signal = useRef({ cancelled: false });

  useEffect(() => {
    let live = true;
    setCap(null);
    void exportCapability(1080, 1920, fps).then((c) => live && setCap(c));
    return () => {
      live = false;
    };
  }, [fps]);

  useEffect(
    () => () => {
      signal.current.cancelled = true;
    },
    []
  );

  const start = async () => {
    signal.current = { cancelled: false };
    if (result) URL.revokeObjectURL(result.url);
    setResult(null);
    setProgress(0);
    setStatus("running");
    try {
      const res = await exportReel(scene, { width: 1080, height: 1920, fps, onProgress: setProgress, signal: signal.current });
      setResult({ ...res, url: URL.createObjectURL(res.blob) });
      setStatus("done");
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") setStatus("idle");
      else {
        setError(e instanceof Error ? e.message : "The export failed.");
        setStatus("error");
      }
    }
  };

  const running = status === "running";
  const opt = (on: boolean) =>
    `flex-1 rounded-xl border px-3 py-2.5 text-xs tracking-[0.15em] transition ${
      on ? "border-rose-200/60 bg-rose-200/10 text-rose-100" : "border-white/12 text-white/55 hover:text-white"
    }`;

  return (
    <div className={`absolute inset-0 z-50 flex items-center justify-center p-4 ${running ? "bg-[#040305]" : "bg-black/80 backdrop-blur-sm"}`}>
      <div className="w-full max-w-md rounded-3xl border border-white/12 bg-[#0b080b] p-6 sm:p-7">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[9px] tracking-[0.34em] text-rose-200">CINEMATIC REEL</p>
            <h2 className="mt-2 font-display text-3xl text-[#fbf1ec]">Export 9:16</h2>
          </div>
          {!running && (
            <button onClick={onClose} aria-label="Close" className="text-white/50 hover:text-white">
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        <dl className="mt-5 grid grid-cols-3 gap-2 text-center">
          {[
            ["1080 × 1920", "Resolution"],
            [`${fps} fps`, "Frame rate"],
            ["50 s", "Length"],
          ].map(([v, l]) => (
            <div key={l} className="rounded-xl border border-white/10 bg-white/[0.03] px-2 py-3">
              <dd className="text-sm text-[#fbf1ec]">{v}</dd>
              <dt className="mt-1 text-[9px] tracking-[0.2em] text-white/40">{l.toUpperCase()}</dt>
            </div>
          ))}
        </dl>

        {!running && (
          <div className="mt-4 flex gap-2">
            <button className={opt(fps === 30)} onClick={() => setFps(30)}>
              30 FPS
            </button>
            <button className={opt(fps === 60)} onClick={() => setFps(60)}>
              60 FPS
            </button>
          </div>
        )}

        <p className="mt-4 text-xs leading-relaxed text-white/50">
          {cap === null && "Checking what this browser can encode…"}
          {cap === "webcodecs" &&
            "H.264 MP4 via WebCodecs. Every frame is rendered and encoded one by one, so the reel is identical to the film regardless of how fast this device is. Video only — add music in your editor."}
          {cap === "realtime" &&
            "This browser has no WebCodecs H.264 encoder, so the film will be recorded in real time instead (50 seconds; MP4 where the browser supports it, otherwise WebM). Keep this tab in front while it records."}
          {cap === "none" && "This browser cannot encode video. Try a current version of Chrome, Edge or Safari."}
        </p>

        {running && (
          <div className="mt-5">
            <div className="h-1 w-full overflow-hidden rounded bg-white/10">
              <div className="h-full bg-rose-200" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
            <p className="mt-2 text-[11px] tabular-nums text-white/55">Rendering… {Math.round(progress * 100)}%</p>
          </div>
        )}
        {status === "error" && <p className="mt-4 text-xs text-rose-300">{error}</p>}

        <div className="mt-6 flex gap-2">
          {running ? (
            <button
              onClick={() => {
                signal.current.cancelled = true;
              }}
              className="w-full rounded-full border border-white/15 py-3 text-xs tracking-[0.25em] text-white/75 hover:text-white"
            >
              CANCEL
            </button>
          ) : (
            <button
              onClick={start}
              disabled={!cap || cap === "none"}
              className="w-full rounded-full bg-rose-200 py-3 text-xs font-semibold tracking-[0.25em] text-[#1a0d12] transition hover:bg-white disabled:opacity-40"
            >
              {status === "done" ? "RENDER AGAIN" : "RENDER THE REEL"}
            </button>
          )}
        </div>

        {status === "done" && result && (
          <a
            href={result.url}
            download={`love-in-every-language-1080x1920.${result.ext}`}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-full border border-rose-200/40 py-3 text-xs tracking-[0.22em] text-rose-100 hover:bg-rose-200/10"
          >
            <Download className="h-4 w-4" /> DOWNLOAD .{result.ext.toUpperCase()} ({(result.blob.size / 1048576).toFixed(1)} MB)
          </a>
        )}
      </div>
    </div>
  );
}
