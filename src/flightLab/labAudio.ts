/**
 * Flight Lab cue synthesizer: the lab's own sound effects, on the same
 * AudioContext as the engine SFX (shared after the first gesture, never
 * before). No files, no network. Flight Lab 04 plays Orion's original score
 * instead of a synthesized one (labMusic.ts), so this file holds cues only.
 *
 * Cues: rising near-miss ticks, FOCUS on/off, charger warn/windup/lock/dash,
 * escalating combo chimes, and the Ram (Starshell) hit, warning ticks and
 * end. Every cue is rate-limited, the voice count is capped, and `hush`
 * stops anything still ringing when a flight ends or restarts, so nothing
 * accumulates or hangs over the next screen.
 */
const MAX_VOICES = 18;

const midi = (n: number): number => 440 * Math.pow(2, (n - 69) / 12);

export class LabSynth {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private voices = 0;
  private live = new Set<AudioScheduledSourceNode>();
  private lastCue = new Map<string, number>();
  private muted = false;

  get ready(): boolean {
    return this.ctx !== null;
  }

  /** Voices still sounding (tests). */
  get sounding(): number {
    return this.live.size;
  }

  /**
   * Build the graph on a context created inside a user gesture. `dest` is
   * where the cues go (the real game passes its SFX bus); the lab plays
   * straight to the speakers.
   */
  attach(ctx: AudioContext, dest: AudioNode = ctx.destination): void {
    if (this.ctx) return;
    this.ctx = ctx;
    const out = ctx.createGain();
    out.gain.value = this.muted ? 0 : 0.9;
    out.connect(dest);
    const sfxBus = ctx.createGain();
    sfxBus.gain.value = 0.55;
    sfxBus.connect(out);
    this.out = out;
    this.sfxBus = sfxBus;
    const len = Math.floor(ctx.sampleRate * 1);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noise = buf;
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.ctx && this.out) this.out.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.03);
  }

  /** Stop every cue still ringing (a flight ends, restarts or goes home). */
  hush(): void {
    for (const n of this.live) {
      try {
        n.stop();
      } catch {
        // already stopped
      }
    }
    this.live.clear();
    this.voices = 0;
  }

  // --- voices ------------------------------------------------------------

  private claim(): boolean {
    if (this.voices >= MAX_VOICES) return false;
    this.voices++;
    return true;
  }

  private track(n: AudioScheduledSourceNode): void {
    this.live.add(n);
    n.onended = () => {
      if (this.live.delete(n)) this.voices = Math.max(0, this.voices - 1);
    };
  }

  private osc(type: OscillatorType, f: number, t: number, dur: number, peak: number, dest: AudioNode, attack = 0.005, slideTo?: number): void {
    const ctx = this.ctx!;
    if (!this.claim()) return;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    if (slideTo !== undefined) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest);
    this.track(o);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private noiseHit(t: number, dur: number, peak: number, dest: AudioNode, type: BiquadFilterType, freq: number): void {
    const ctx = this.ctx!;
    if (!this.noise || !this.claim()) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(dest);
    this.track(src);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  /**
   * One swept voice: `type` from f0 to f1 through a low-pass that closes from
   * c0 to c1 (the filter is what lets a phone speaker hear a bass gesture).
   */
  private sweep(type: OscillatorType, f0: number, f1: number, c0: number, c1: number, t: number, dur: number, peak: number): void {
    const ctx = this.ctx!;
    if (!this.claim()) return;
    const o = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    lp.type = "lowpass";
    lp.Q.value = 4;
    lp.frequency.setValueAtTime(c0, t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(40, c1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.012);
    g.gain.setTargetAtTime(0.0001, t + dur * 0.55, dur * 0.18);
    o.connect(lp).connect(g).connect(this.sfxBus!);
    this.track(o);
    o.start(t);
    o.stop(t + dur + 0.25);
  }

  // --- cues --------------------------------------------------------------

  private cue(name: string, minGap: number): number | null {
    const ctx = this.ctx;
    if (!ctx || this.muted || ctx.state !== "running" || !this.sfxBus) return null;
    const now = ctx.currentTime;
    const last = this.lastCue.get(name) ?? -1;
    if (now - last < minGap) return null;
    this.lastCue.set(name, now);
    return now;
  }

  /** Near miss: a sharp tick that climbs with the streak (n = 1..2: the second one sings). */
  graze(n: number): void {
    const t = this.cue("graze", 0.05);
    if (t === null) return;
    const base = n >= 2 ? 1568 : 1047;
    this.osc("triangle", base, t, 0.12, 0.35, this.sfxBus!, 0.002, base * 1.5);
    this.osc("sine", base * 2, t + 0.03, 0.1, 0.12, this.sfxBus!, 0.002);
  }

  /**
   * FOCUS onset: a deep bass drop (sub sine 120 to 30 Hz), a filtered saw an
   * octave up whose harmonics carry the same fall on phone speakers, a low
   * thud and a glassy chord on top. All on the SFX bus, so mute silences it.
   */
  focusOn(): void {
    const t = this.cue("focusOn", 0.3);
    if (t === null) return;
    this.osc("sine", 120, t, 1.3, 0.85, this.sfxBus!, 0.008, 30);
    this.sweep("sawtooth", 240, 62, 2400, 260, t, 1.1, 0.26);
    this.sweep("square", 480, 120, 1600, 420, t + 0.02, 0.7, 0.08);
    this.noiseHit(t, 0.35, 0.4, this.sfxBus!, "lowpass", 420);
    for (const [i, n] of [74, 79, 86].entries()) this.osc("triangle", midi(n), t + 0.08 + i * 0.06, 0.9, 0.1, this.sfxBus!, 0.01);
  }

  /** FOCUS release: the fall reversed, short and lighter, so the end is heard too. */
  focusOff(): void {
    const t = this.cue("focusOff", 0.3);
    if (t === null) return;
    this.osc("sine", 45, t, 0.45, 0.4, this.sfxBus!, 0.02, 140);
    this.sweep("sawtooth", 90, 360, 300, 2600, t, 0.42, 0.14);
    this.osc("triangle", 660, t + 0.12, 0.3, 0.12, this.sfxBus!, 0.005, 990);
  }

  focusReady(): void {
    const t = this.cue("focusReady", 0.3);
    if (t === null) return;
    this.osc("sine", 1320, t, 0.08, 0.08, this.sfxBus!, 0.002);
  }

  chargerWarn(): void {
    const t = this.cue("chargerWarn", 0.25);
    if (t === null) return;
    this.osc("sawtooth", 70, t, 0.5, 0.3, this.sfxBus!, 0.02, 55);
  }

  /** Rising buzz across the windup (duration in seconds). */
  chargerWindup(dur: number): void {
    const t = this.cue("chargerWindup", 0.2);
    if (t === null) return;
    this.osc("sawtooth", 110, t, dur, 0.16, this.sfxBus!, 0.08, 330);
    this.osc("square", 55, t, dur, 0.08, this.sfxBus!, 0.08, 165);
  }

  chargerLock(): void {
    const t = this.cue("chargerLock", 0.15);
    if (t === null) return;
    this.osc("square", 1760, t, 0.06, 0.2, this.sfxBus!, 0.001);
    this.osc("square", 1760, t + 0.09, 0.06, 0.2, this.sfxBus!, 0.001);
  }

  chargerDash(): void {
    const t = this.cue("chargerDash", 0.15);
    if (t === null) return;
    this.noiseHit(t, 0.35, 0.45, this.sfxBus!, "bandpass", 900);
    this.osc("sawtooth", 300, t, 0.3, 0.2, this.sfxBus!, 0.003, 60);
  }

  chargerImpact(): void {
    const t = this.cue("chargerImpact", 0.12);
    if (t === null) return;
    this.osc("sine", 90, t, 0.3, 0.5, this.sfxBus!, 0.002, 35);
    this.noiseHit(t, 0.2, 0.3, this.sfxBus!, "lowpass", 600);
  }

  /** Bait combo: stacked chimes, one more step per kill (capped). */
  combo(kills: number): void {
    const t = this.cue("combo", 0.2);
    if (t === null) return;
    const steps = Math.min(6, Math.max(2, Math.ceil(kills / 2)));
    const scale = [62, 65, 69, 72, 74, 77, 81];
    for (let i = 0; i < steps; i++) this.osc("triangle", midi(scale[i]), t + i * 0.045, 0.32, 0.16, this.sfxBus!, 0.003);
  }

  /** Escalating kill tick: pitch climbs with the live chain. */
  chainTick(chain: number): void {
    if (chain < 3) return;
    const t = this.cue("chainTick", 0.045);
    if (t === null) return;
    const n = Math.min(24, chain - 3);
    this.osc("sine", midi(72 + n), t, 0.07, 0.09, this.sfxBus!, 0.002);
  }

  /** A large burst: a low thump under the hit stop. */
  burst(): void {
    const t = this.cue("burst", 0.25);
    if (t === null) return;
    this.osc("sine", 70, t, 0.4, 0.6, this.sfxBus!, 0.002, 30);
    this.noiseHit(t, 0.25, 0.25, this.sfxBus!, "lowpass", 1200);
  }

  /**
   * Ram hit: a bright metal clang that climbs a step with every hit in the
   * same shell (capped), over a short thump. A rammed charger rings lower and
   * heavier. Rate-limited, so a crowd ploughed in one frame stays one note.
   */
  ramHit(n: number, charger: boolean): void {
    const t = this.cue(charger ? "ramCharger" : "ramHit", charger ? 0.1 : 0.04);
    if (t === null) return;
    const step = Math.min(12, Math.max(0, n - 1));
    const root = charger ? 64 : 76 + step;
    this.osc("triangle", midi(root), t, charger ? 0.34 : 0.16, charger ? 0.34 : 0.24, this.sfxBus!, 0.002, midi(root) * 1.5);
    this.osc("square", midi(root + 7), t, 0.07, 0.07, this.sfxBus!, 0.001);
    this.osc("sine", charger ? 110 : 160, t, charger ? 0.3 : 0.12, charger ? 0.6 : 0.3, this.sfxBus!, 0.002, 45);
    this.noiseHit(t, 0.05, 0.22, this.sfxBus!, "highpass", 5200);
  }

  /** Ram about to end: a short high tick, rising as the last second comes. */
  ramTick(left: number): void {
    const t = this.cue("ramTick", 0.2);
    if (t === null) return;
    const f = left <= 0.55 ? 1760 : left <= 1.05 ? 1480 : 1245;
    this.osc("square", f, t, 0.05, 0.12, this.sfxBus!, 0.001);
  }

  /** Ram gone: the gold tone drops away, so the end is heard as well as seen. */
  ramOff(): void {
    const t = this.cue("ramOff", 0.3);
    if (t === null) return;
    this.osc("triangle", midi(81), t, 0.42, 0.2, this.sfxBus!, 0.004, midi(69));
    this.sweep("sawtooth", 520, 130, 2600, 300, t, 0.4, 0.1);
  }

  splitCue(ahead: boolean): void {
    const t = this.cue("split", 0.5);
    if (t === null) return;
    const [a, b] = ahead ? [76, 81] : [76, 72];
    this.osc("triangle", midi(a), t, 0.18, 0.16, this.sfxBus!, 0.004);
    this.osc("triangle", midi(b), t + 0.11, 0.24, 0.16, this.sfxBus!, 0.004);
  }

  rivalCue(): void {
    const t = this.cue("rivalCue", 0.5);
    if (t === null) return;
    this.osc("sine", midi(84), t, 0.16, 0.08, this.sfxBus!, 0.004);
  }

  newBest(): void {
    const t = this.cue("newBest", 1);
    if (t === null) return;
    for (const [i, n] of [74, 78, 81, 86].entries()) this.osc("triangle", midi(n), t + i * 0.09, 0.5, 0.2, this.sfxBus!, 0.004);
  }

  uiTap(): void {
    const t = this.cue("ui", 0.06);
    if (t === null) return;
    this.osc("sine", 990, t, 0.05, 0.07, this.sfxBus!, 0.002);
  }
}
