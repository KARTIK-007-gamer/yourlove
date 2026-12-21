import { useCallback, useEffect, useRef, useState } from "react";
import { ImagePlus, Loader2, Lock, ScanEye, ScanFace, Sparkles, X } from "lucide-react";
import { DEFAULT_FOCUS, type FocusSettings } from "../engine/PhotoAnalyzer";
import { detectFocus, SOURCE_LABEL, type DetectSource } from "../engine/faceDetect";

interface Props {
  initial: { src: string; focus: FocusSettings } | null;
  onBegin: (src: string, focus: FocusSettings) => void;
  onCancel?: () => void;
}

/** Decode any browser-readable image and normalise it to a ≤1600px JPEG data URL. */
function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const sc = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * sc);
      c.height = Math.round(img.naturalHeight * sc);
      const ctx = c.getContext("2d")!;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.93));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That file could not be read as an image. Please use a JPG or PNG."));
    };
    img.src = url;
  });
}

export default function PhotoGate({ initial, onBegin, onCancel }: Props) {
  const [src, setSrc] = useState<string | null>(initial?.src ?? null);
  const [focus, setFocus] = useState<FocusSettings>(initial?.focus ?? DEFAULT_FOCUS);
  const [aspect, setAspect] = useState(1.78);
  const [active, setActive] = useState<"eye" | "face">("eye");
  const [eyeSet, setEyeSet] = useState(!!initial);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [detectSource, setDetectSource] = useState<DetectSource | null>(initial ? null : null);
  const input = useRef<HTMLInputElement>(null);
  const detectToken = useRef(0);

  useEffect(() => {
    if (!src) return;
    const img = new Image();
    img.onload = () => setAspect(img.naturalWidth / img.naturalHeight);
    img.src = src;
  }, [src]);

  const runDetection = useCallback(async (dataUrl: string) => {
    const token = ++detectToken.current;
    setDetecting(true);
    setDetectSource(null);
    try {
      const img = new Image();
      img.src = dataUrl;
      await img.decode();
      const result = await detectFocus(img);
      if (token !== detectToken.current) return;
      setFocus(result.focus);
      setEyeSet(true);
      setDetectSource(result.source);
    } catch {
      if (token === detectToken.current) setDetectSource("estimate");
    } finally {
      if (token === detectToken.current) setDetecting(false);
    }
  }, []);

  const take = useCallback(
    async (file: File | undefined | null) => {
      if (!file) return;
      setError(null);
      try {
        const dataUrl = await fileToDataUrl(file);
        setSrc(dataUrl);
        setFocus(DEFAULT_FOCUS);
        setEyeSet(false);
        setActive("eye");
        await runDetection(dataUrl);
      } catch (e) {
        setError(e instanceof Error ? e.message : "That file could not be read.");
      }
    },
    [runDetection]
  );

  const place = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    if (active === "eye") {
      setFocus((f) => ({ ...f, eyeX: x, eyeY: y }));
      setEyeSet(true);
      setDetectSource(null);
    } else {
      setFocus((f) => ({ ...f, faceX: x, faceY: y }));
    }
  };

  const chip = (on: boolean) =>
    `flex items-center gap-2 rounded-full border px-3.5 py-2 text-[11px] tracking-[0.14em] transition ${
      on ? "border-rose-300/60 bg-rose-300/15 text-rose-100" : "border-white/12 bg-white/[0.03] text-white/60 hover:text-white"
    }`;

  return (
    <div className="absolute inset-0 z-40 overflow-y-auto bg-[#040305]">
      <div
        className="pointer-events-none absolute inset-0"
        style={{ background: "radial-gradient(60% 50% at 50% 35%, rgba(244,150,175,0.10), transparent 70%)" }}
      />
      <div className="relative mx-auto flex min-h-full w-full max-w-3xl flex-col items-center justify-center px-5 py-10">
        {onCancel && (
          <button
            onClick={onCancel}
            aria-label="Back to the film"
            className="absolute right-5 top-5 rounded-full border border-white/12 p-2 text-white/60 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        )}

        <p className="text-[10px] tracking-[0.5em] text-rose-200/80">LOVE IN EVERY LANGUAGE</p>
        <h1 className="mt-4 text-center font-display text-4xl leading-[1.05] text-[#fbf1ec] sm:text-6xl">
          One photograph.
          <br />
          <span className="text-rose-200">50,000 ways to say it.</span>
        </h1>

        {!src ? (
          <>
            <p className="mt-5 max-w-md text-center text-sm leading-relaxed text-white/55">
              Add her photograph. Her face and eyes are found automatically, then rebuilt from the photo’s own pixels as
              50,000 phrases in 117 languages — the same person, never a generated likeness.
            </p>
            <button
              onClick={() => input.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                void take(e.dataTransfer.files[0]);
              }}
              className={`mt-8 flex w-full max-w-md flex-col items-center gap-3 rounded-3xl border border-dashed px-6 py-12 transition ${
                dragging ? "border-rose-300 bg-rose-300/10" : "border-white/20 bg-white/[0.03] hover:border-rose-300/60"
              }`}
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-rose-300/15 text-rose-200">
                <ImagePlus className="h-5 w-5" />
              </span>
              <span className="text-sm tracking-[0.2em] text-white">ADD THE PHOTOGRAPH</span>
              <span className="text-xs text-white/45">Tap to choose, or drop a JPG / PNG here</span>
            </button>
          </>
        ) : (
          <>
            <p className="mt-5 max-w-lg text-center text-sm leading-relaxed text-white/55">
              {detecting
                ? "Looking for her face and both eyes in the photograph…"
                : "Face and eyes are detected automatically. Tap the image to fine-tune — the camera dives into the marked eye."}
            </p>

            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <button className={chip(active === "eye")} onClick={() => setActive("eye")}>
                <ScanEye className="h-4 w-4" /> 1 · HER EYE
              </button>
              <button className={chip(active === "face")} onClick={() => setActive("face")}>
                <ScanFace className="h-4 w-4" /> 2 · HER FACE
              </button>
              <button
                className={chip(false)}
                onClick={() => void runDetection(src)}
                disabled={detecting}
                title="Run automatic face and eye detection again"
              >
                {detecting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                AUTO-DETECT
              </button>
            </div>

            <div
              onClick={place}
              className="relative mt-4 w-full cursor-crosshair overflow-hidden rounded-2xl border border-white/12"
              style={{ aspectRatio: String(aspect), maxWidth: `min(100%, ${Math.round(aspect * 46)}vh)` }}
            >
              <img
                src={src}
                alt="Reference photograph"
                className="absolute inset-0 h-full w-full select-none"
                draggable={false}
              />
              <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
                <ellipse
                  cx={focus.faceX * 100}
                  cy={focus.faceY * 100}
                  rx={(focus.faceR * 0.8 * 100) / aspect}
                  ry={focus.faceR * 100}
                  fill="none"
                  stroke={active === "face" ? "#fbd5df" : "rgba(255,255,255,0.55)"}
                  strokeWidth={1.4}
                  strokeDasharray="5 4"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
              <span
                className="pointer-events-none absolute h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-rose-400/70 shadow-[0_0_0_4px_rgba(244,114,150,0.25)]"
                style={{ left: `${focus.eyeX * 100}%`, top: `${focus.eyeY * 100}%` }}
              />
              {detecting && (
                <span className="absolute right-3 top-3 flex items-center gap-2 rounded-full bg-black/65 px-3 py-1.5 text-[10px] tracking-[0.2em] text-rose-100 backdrop-blur">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> DETECTING
                </span>
              )}
            </div>

            <label className="mt-4 flex w-full max-w-sm items-center gap-3 text-[10px] tracking-[0.25em] text-white/50">
              FACE SIZE
              <input
                type="range"
                className="cine-range flex-1"
                min={0.06}
                max={0.48}
                step={0.005}
                value={focus.faceR}
                onChange={(e) => {
                  setActive("face");
                  setFocus((f) => ({ ...f, faceR: parseFloat(e.target.value) }));
                }}
              />
            </label>

            <div className="mt-3 min-h-4 text-center text-[11px] tracking-[0.14em] text-rose-200/70">
              {!detecting && detectSource && SOURCE_LABEL[detectSource]}
              {!detecting && !detectSource && eyeSet && "Markers placed manually"}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
              <button
                onClick={() => onBegin(src, focus)}
                disabled={detecting}
                className="rounded-full bg-rose-200 px-7 py-3 text-xs font-semibold tracking-[0.25em] text-[#1a0d12] transition hover:bg-white disabled:opacity-50"
              >
                {eyeSet ? "BEGIN THE FILM" : "BEGIN WITH ESTIMATED EYE"}
              </button>
              <button
                onClick={() => input.current?.click()}
                className="rounded-full border border-white/15 px-5 py-3 text-xs tracking-[0.2em] text-white/70 hover:text-white"
              >
                CHOOSE ANOTHER
              </button>
            </div>
            <p className="mt-4 font-mono text-[10px] text-white/30">
              eye {focus.eyeX.toFixed(3)}, {focus.eyeY.toFixed(3)} · face {focus.faceX.toFixed(3)},{" "}
              {focus.faceY.toFixed(3)} · r {focus.faceR.toFixed(3)}
            </p>
          </>
        )}

        {error && <p className="mt-4 text-center text-sm text-rose-300">{error}</p>}
        <p className="mt-8 flex items-center gap-2 text-center text-[11px] text-white/35">
          <Lock className="h-3.5 w-3.5 shrink-0" /> Face detection and reconstruction happen inside this browser. The
          photograph is never uploaded.
        </p>
        <input
          ref={input}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            void take(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
    </div>
  );
}
