import gsap from "gsap";

/**
 * AnimationTimeline
 * A paused GSAP timeline that is only ever *seeked*. It owns no clock, so the
 * live site and the frame-by-frame exporter get exactly the same film.
 */

export const DURATION = 50;

export interface TimelineState {
  intro: number; // opening title
  appear: number; // words fading in out of the dark
  drift: number; // camera wander amount (translation only)
  dolly: number; // camera distance multiplier
  formation: number; // 0 scattered → 1 portrait
  sweep: number; // soft light pass during the hold
  dive: number; // approach to the eye
  through: number; // passage through the eye into the English space
  finale: number; // closing title
}

export interface Phase {
  n: string;
  title: string;
  note: string;
  start: number;
}

export const PHASES: Phase[] = [
  { n: "01", title: "DARKNESS", note: "Words arrive from every direction", start: 0 },
  { n: "02", title: "TEXT FORMATION", note: "50,000 phrases fly to their place", start: 7 },
  { n: "03", title: "EXACT PHOTO REVEAL", note: "Every visible detail is a phrase", start: 20 },
  { n: "04", title: "PORTRAIT HOLD", note: "Still, upright, front-facing", start: 25 },
  { n: "05", title: "DIVE INTO HER EYE", note: "Through the eye, into I LOVE YOU", start: 30 },
  { n: "06", title: "FINAL PULL-BACK", note: "One message in 117 languages", start: 41.5 },
];

export function phaseAt(t: number): number {
  let p = 0;
  for (let i = 0; i < PHASES.length; i++) if (t >= PHASES[i].start) p = i;
  return p;
}

export class AnimationTimeline {
  readonly state: TimelineState = {
    intro: 0,
    appear: 0,
    drift: 1,
    dolly: 1.7,
    formation: 0,
    sweep: 0,
    dive: 0,
    through: 0,
    finale: 0,
  };
  private tl: gsap.core.Timeline;

  constructor() {
    const s = this.state;
    const tl = (this.tl = gsap.timeline({ paused: true, defaults: { overwrite: false } }));

    // 01 — darkness
    tl.to(s, { intro: 1, duration: 1.6, ease: "sine.out" }, 0.5);
    tl.to(s, { appear: 1, duration: 5.5, ease: "sine.out" }, 0);
    tl.to(s, { intro: 0, duration: 1.8, ease: "sine.in" }, 6.4);
    // 02 — formation (camera only dollies; it never turns)
    tl.to(s, { drift: 0, duration: 10, ease: "sine.inOut" }, 4);
    tl.to(s, { dolly: 1, duration: 20, ease: "power2.inOut" }, 0);
    tl.to(s, { formation: 1, duration: 13, ease: "sine.inOut" }, 7);
    // 03 / 04 — reveal and hold, slow push-in, one soft light pass
    tl.to(s, { dolly: 0.93, duration: 10, ease: "sine.inOut" }, 20);
    tl.to(s, { sweep: 1, duration: 5, ease: "sine.inOut" }, 25);
    // 05 — dive into the eye, then through it
    tl.to(s, { dive: 1, duration: 7, ease: "power1.inOut" }, 30);
    tl.to(s, { through: 1, duration: 4.8, ease: "sine.inOut" }, 36.2);
    // 06 — back out of the eye to the full portrait
    tl.to(s, { through: 0, duration: 3, ease: "sine.inOut" }, 41.5);
    tl.to(s, { dive: 0, duration: 4.6, ease: "power2.inOut" }, 43.6);
    tl.to(s, { dolly: 1, duration: 4.6, ease: "power2.inOut" }, 43.6);
    tl.to(s, { finale: 1, duration: 1.8, ease: "sine.out" }, 47);
    tl.to({}, { duration: 0.01 }, DURATION - 0.01);
  }

  seek(t: number) {
    this.tl.time(Math.min(DURATION, Math.max(0, t)), true);
  }
}
