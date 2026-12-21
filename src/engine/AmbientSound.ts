/** A quiet synthesised pad with a soft shimmer that rises inside the eye. No audio files. */
export class AmbientSound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private shimmer: GainNode | null = null;

  get on() {
    return !!this.ctx;
  }

  toggle(): boolean {
    if (this.ctx) {
      const ctx = this.ctx;
      this.master?.gain.setTargetAtTime(0, ctx.currentTime, 0.25);
      setTimeout(() => void ctx.close(), 900);
      this.ctx = this.master = this.shimmer = null;
      return false;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return false;
    const ctx = new AC();
    const master = ctx.createGain();
    master.gain.value = 0;
    master.gain.setTargetAtTime(0.11, ctx.currentTime, 1.6);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 950;
    lp.connect(master);
    master.connect(ctx.destination);

    // warm open chord (D–A–D–F#–A)
    [73.42, 110, 146.83, 185, 220].forEach((f, i) => {
      const o = ctx.createOscillator();
      o.type = i % 2 ? "sine" : "triangle";
      o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = 0.22 / (1 + i * 0.5);
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.05 + i * 0.031;
      const lg = ctx.createGain();
      lg.gain.value = g.gain.value * 0.45;
      lfo.connect(lg);
      lg.connect(g.gain);
      o.connect(g);
      g.connect(lp);
      o.start();
      lfo.start();
    });

    const shimmer = ctx.createGain();
    shimmer.gain.value = 0;
    shimmer.connect(master);
    [587.33, 880, 1174.66].forEach((f, i) => {
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.value = f;
      o.detune.value = i * 4 - 4;
      const g = ctx.createGain();
      g.gain.value = 0.1 / (i + 1);
      o.connect(g);
      g.connect(shimmer);
      o.start();
    });

    this.ctx = ctx;
    this.master = master;
    this.shimmer = shimmer;
    return true;
  }

  /** 0..1 — how deep inside the eye the camera is. */
  setInner(v: number) {
    if (this.ctx && this.shimmer) this.shimmer.gain.setTargetAtTime(v * 0.5, this.ctx.currentTime, 0.4);
  }

  dispose() {
    if (this.ctx) void this.ctx.close();
    this.ctx = this.master = this.shimmer = null;
  }
}
