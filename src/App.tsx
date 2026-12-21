/// <reference types="vite/client" />
import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_FOCUS, loadImage, type FocusSettings } from "./engine/PhotoAnalyzer";
import { SceneManager, type PickInfo, type SceneStats } from "./engine/SceneManager";
import { AmbientSound } from "./engine/AmbientSound";
import { detectFocus } from "./engine/faceDetect";
import { exportCapability, exportReel } from "./engine/VideoExporter";
import CinematicUI from "./ui/CinematicUI";
import PhotoGate from "./ui/PhotoGate";

interface Photo {
  src: string;
  focus: FocusSettings;
  /** A bundled photo with no saved markers: detect face/eyes automatically before loading. */
  auto?: boolean;
}

/**
 * To make the photograph permanent for every visitor, save it as
 * src/assets/reference.jpg (or .png / .webp) and rebuild — it is inlined here.
 */
const bundled = Object.values(
  import.meta.glob("./assets/reference.{jpg,jpeg,png,webp}", { eager: true, query: "?url", import: "default" }) as Record<
    string,
    string
  >
)[0] as string | undefined;

const PHOTO_KEY = "liel:photo:v2";
const FOCUS_KEY = "liel:focus:v2";

function storedFocus(): FocusSettings | null {
  try {
    const raw = localStorage.getItem(FOCUS_KEY);
    return raw ? { ...DEFAULT_FOCUS, ...(JSON.parse(raw) as Partial<FocusSettings>) } : null;
  } catch {
    return null;
  }
}

function initialPhoto(): Photo | null {
  let src: string | null = null;
  try {
    src = localStorage.getItem(PHOTO_KEY);
  } catch {
    /* storage blocked */
  }
  const focus = storedFocus();
  src = src ?? bundled ?? null;
  return src ? { src, focus: focus ?? DEFAULT_FOCUS, auto: !focus && !!bundled } : null;
}

function remember(p: Photo) {
  try {
    localStorage.setItem(FOCUS_KEY, JSON.stringify(p.focus));
    if (p.src !== bundled) localStorage.setItem(PHOTO_KEY, p.src);
  } catch {
    /* too large or blocked: the film still plays, it just won't be remembered */
  }
}

export default function App() {
  const mount = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<SceneManager | null>(null);
  const sound = useRef(new AmbientSound());
  const [scene, setScene] = useState<SceneManager | null>(null);
  const [photo, setPhoto] = useState<Photo | null>(initialPhoto);
  const [gate, setGate] = useState(() => !initialPhoto());
  const [loading, setLoading] = useState<{ label: string; p: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<SceneStats | null>(null);
  const [picked, setPicked] = useState<PickInfo | null>(null);
  const [soundOn, setSoundOn] = useState(false);

  useEffect(() => {
    if (!mount.current) return;
    let sm: SceneManager;
    try {
      sm = new SceneManager(mount.current, setStats);
    } catch {
      setError("This device could not start WebGL, which the 3D film needs. Try a current browser with hardware acceleration on.");
      return;
    }
    sm.onPick = setPicked;
    if (location.search.includes("debug"))
      Object.assign(window, {
        __scene: sm,
        __exportReel: exportReel,
        __exportCapability: exportCapability,
        __detectUrl: async (url: string) => {
          const img = new Image();
          img.crossOrigin = "anonymous";
          img.src = url;
          await img.decode();
          return detectFocus(img);
        },
      });
    sceneRef.current = sm;
    setScene(sm);
    return () => {
      sm.dispose();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!scene || !photo) return;
    let cancelled = false;
    setError(null);
    setStats(null);
    setLoading({ label: "Opening the photograph", p: 0.02 });
    (async () => {
      try {
        const img = await loadImage(photo.src);
        let focus = photo.focus;
        if (photo.auto) {
          setLoading({ label: "Locating her face and eyes", p: 0.08 });
          try {
            focus = (await detectFocus(img)).focus;
            try {
              localStorage.setItem(FOCUS_KEY, JSON.stringify(focus));
            } catch {
              /* storage unavailable */
            }
          } catch {
            /* keep the estimated markers */
          }
        }
        await scene.load(img, focus, (label, p) => !cancelled && setLoading({ label, p }));
        if (cancelled || !scene.ready) return;
        setLoading(null);
        scene.restart();
      } catch (e) {
        if (cancelled) return;
        setLoading(null);
        setError(e instanceof Error ? e.message : "The photograph could not be reconstructed.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [scene, photo]);

  useEffect(() => {
    if (stats) sound.current.setInner(stats.inner);
  }, [stats]);
  useEffect(() => () => sound.current.dispose(), []);

  const begin = useCallback((src: string, focus: FocusSettings) => {
    const p = { src, focus };
    remember(p);
    setPhoto(p);
    setGate(false);
  }, []);

  const openGate = useCallback(() => {
    sceneRef.current?.pause();
    setGate(true);
  }, []);

  return (
    <div className="fixed inset-0 overflow-hidden bg-[#040305] font-sans text-white select-none">
      <div ref={mount} className="absolute inset-0" />
      <div
        className="pointer-events-none absolute inset-0"
        style={{ background: "radial-gradient(ellipse at center, transparent 55%, rgba(0,0,0,0.55) 100%)" }}
      />

      {scene && stats && !gate && !loading && !error && (
        <CinematicUI
          stats={stats}
          scene={scene}
          picked={picked}
          soundOn={soundOn}
          onToggleSound={() => setSoundOn(sound.current.toggle())}
          onChangePhoto={openGate}
        />
      )}

      {loading && !gate && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#040305] px-6 text-center">
          <p className="font-display text-3xl tracking-[0.2em] text-[#fbf1ec]">LOVE IN EVERY LANGUAGE</p>
          <p className="mt-6 text-[11px] tracking-[0.3em] text-white/55">{loading.label.toUpperCase()}</p>
          <div className="mt-4 h-px w-56 bg-white/15">
            <div className="h-px bg-rose-200 transition-[width] duration-300" style={{ width: `${Math.round(loading.p * 100)}%` }} />
          </div>
        </div>
      )}

      {error && !gate && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#040305] px-6 text-center">
          <p className="max-w-md text-sm leading-relaxed text-white/75">{error}</p>
          <button
            onClick={() => setGate(true)}
            className="mt-6 rounded-full border border-white/20 px-6 py-3 text-xs tracking-[0.25em] text-white/80 hover:text-white"
          >
            CHOOSE A PHOTOGRAPH
          </button>
        </div>
      )}

      {gate && (
        <PhotoGate
          initial={photo}
          onBegin={begin}
          onCancel={
            photo
              ? () => {
                  setGate(false);
                }
              : undefined
          }
        />
      )}
    </div>
  );
}
