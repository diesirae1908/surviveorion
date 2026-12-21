/**
 * Flight Lab synthesizer: an original, fully procedural score and the lab's
 * own cues, on the same AudioContext as the engine SFX (shared after the
 * first gesture, never before). No files, no network.
 *
 * Music: D minor, 100 BPM, five layers whose gains follow the rhythm phase
 * (pad, bass, arpeggio, drums) plus an Overdrive shimmer. FOCUS pulls the
 * whole score through a closing low-pass and a slow heartbeat.
 * Cues: rising near-miss ticks, FOCUS on/off, charger warn/windup/lock/dash,
 * escalating combo chimes. Every cue is rate-limited and the voice count is
 * capped, so nothing accumulates.
 */
export type MusicIntensity = 0 | 1 | 2 | 3;

const BPM = 100;
const SIXTEENTH = 60 / BPM / 4;
const MAX_VOICES = 18;

/** D minor progression, one chord per bar: Dm, Bb, F, C (MIDI roots). */
const PROGRESSION: number[][] = [
  [50, 53, 57],
  [46, 50, 53],
  [53, 57, 60],
  [48, 52, 55],
];

const midi = (n: number): number => 440 * Math.pow(2, (n - 69) / 12);

export class LabSynth {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private musicFilter: BiquadFilterNode | null = null;
  private sfxBus: GainNode | null = null;
  private layer: Record<"pad" | "bass" | "arp" | "drums" | "shimmer", GainNode> | null = null;
  private noise: AudioBuffer | null = null;
  private shimmerNodes: AudioScheduledSourceNode[] = [];
  private step = 0;
  private nextAt = 0;
  private voices = 0;
  private lastCue = new Map<string, number>();
  private muted = false;
  private paused = false;
  private playing = false;
  private intensity: MusicIntensity | -1 = -1;
  private focus = false;
  private overdrive = false;

  get ready(): boolean {
    return this.ctx !== null;
  }

  /** Build the graph on a context created inside a user gesture. */
  attach(ctx: AudioContext): void {
    if (this.ctx) return;
    this.ctx = ctx;
    const out = ctx.createGain();
    out.gain.value = this.muted ? 0 : 0.9;
    out.connect(ctx.destination);
    const musicFilter = ctx.createBiquadFilter();
    musicFilter.type = "lowpass";
    musicFilter.frequency.value = 14000;
    musicFilter.Q.value = 0.7;
    const musicBus = ctx.createGain();
    musicBus.gain.value = 0;
    musicFilter.connect(musicBus).connect(out);
    const sfxBus = ctx.createGain();
    sfxBus.gain.value = 0.55;
    sfxBus.connect(out);
    const mk = (v: number): GainNode => {
      const g = ctx.createGain();
      g.gain.value = v;
      g.connect(musicFilter);
      return g;
    };
    this.layer = { pad: mk(0.0), bass: mk(0.0), arp: mk(0.0), drums: mk(0.0), shimmer: mk(0.0) };
    this.out = out;
    this.musicBus = musicBus;
    this.musicFilter = musicFilter;
    this.sfxBus = sfxBus;
    const len = Math.floor(ctx.sampleRate * 1);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noise = buf;
    this.buildShimmer();
    this.nextAt = ctx.currentTime + 0.1;
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.ctx && this.out) this.out.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.03);
  }

  /** Pause stops scheduling and fades the score (cues already ringing finish). */
  setPaused(p: boolean): void {
    this.paused = p;
    this.applyMusicLevel();
  }

  /** True while a flight (or the menu ambience) should carry the score. */
  setPlaying(p: boolean): void {
    this.playing = p;
    this.applyMusicLevel();
  }

  setState(intensity: MusicIntensity, focus: boolean, overdrive: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.layer || !this.musicFilter) return;
    const now = ctx.currentTime;
    if (intensity !== this.intensity) {
      this.intensity = intensity;
      const L = this.layer;
      L.pad.gain.setTargetAtTime(intensity === 0 ? 0.22 : 0.16, now, 0.4);
      L.bass.gain.setTargetAtTime(intensity >= 1 ? 0.3 : 0, now, 0.3);
      L.arp.gain.setTargetAtTime(intensity >= 2 ? 0.07 : 0, now, 0.3);
      L.drums.gain.setTargetAtTime(intensity >= 2 ? (intensity === 3 ? 0.42 : 0.28) : 0, now, 0.25);
    }
    if (focus !== this.focus) {
      this.focus = focus;
      this.musicFilter.frequency.setTargetAtTime(focus ? 650 : 14000, now, focus ? 0.08 : 0.35);
      this.applyMusicLevel();
    }
    if (overdrive !== this.overdrive) {
      this.overdrive = overdrive;
      this.layer.shimmer.gain.setTargetAtTime(overdrive ? 0.11 : 0, now, overdrive ? 0.15 : 0.6);
    }
  }

  private applyMusicLevel(): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicBus) return;
    const on = this.playing && !this.paused;
    // FOCUS: a restrained duck under the bass drop (not a cut)
    const level = on ? (this.focus ? 0.34 : 0.5) : 0;
    this.musicBus.gain.setTargetAtTime(level, ctx.currentTime, on ? (this.focus ? 0.12 : 0.4) : 0.12);
    if (on) this.nextAt = Math.max(this.nextAt, ctx.currentTime + 0.05);
  }

  /** Call every frame: schedules the score a little ahead of the clock. */
  update(): void {
    const ctx = this.ctx;
    if (!ctx || !this.layer || this.paused || !this.playing || ctx.state !== "running") return;
    if (this.nextAt < ctx.currentTime - 0.25) this.nextAt = ctx.currentTime + 0.02; // after a stall
    while (this.nextAt < ctx.currentTime + 0.15) {
      this.scheduleStep(this.step, this.nextAt);
      this.nextAt += SIXTEENTH;
      this.step = (this.step + 1) % 64;
    }
  }

  private scheduleStep(step: number, t: number): void {
    const L = this.layer!;
    const bar = Math.floor(step / 16);
    const s = step % 16;
    const chord = PROGRESSION[bar];
    if (s === 0) for (const n of chord) this.pad(midi(n), t, SIXTEENTH * 16, L.pad);
    if (this.intensity >= 1 && s % 2 === 0) this.bass(midi(chord[0] - 12), t, L.bass, s % 8 === 0 ? 1 : 0.7);
    if (this.intensity >= 2) {
      const tone = chord[[0, 1, 2, 1][s % 4]] + 12 + (s >= 8 ? 12 : 0);
      this.arp(midi(tone), t, L.arp);
      if (s % 8 === 0) this.kick(t, L.drums);
      if (s % 2 === 1) this.hat(t, L.drums, 0.5);
      if (this.intensity === 3 && (s === 4 || s === 12)) this.snare(t, L.drums);
    }
    if (this.focus && s % 8 === 0) this.kick(t, L.pad, 0.7);
  }

  // --- instruments -------------------------------------------------------

  private claim(): boolean {
    if (this.voices >= MAX_VOICES) return false;
    this.voices++;
    return true;
  }

  private release = (): void => {
    this.voices = Math.max(0, this.voices - 1);
  };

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
    o.onended = this.release;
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
    src.onended = this.release;
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  private pad(f: number, t: number, dur: number, dest: AudioNode): void {
    const ctx = this.ctx!;
    if (!this.claim()) return;
    const g = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 1100;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25, t + 0.6);
    g.gain.setTargetAtTime(0.0001, t + dur - 0.3, 0.25);
    lp.connect(g).connect(dest);
    const a = ctx.createOscillator();
    const b = ctx.createOscillator();
    a.type = "sawtooth";
    b.type = "triangle";
    a.frequency.value = f;
    b.frequency.value = f * 1.004;
    a.connect(lp);
    b.connect(lp);
    a.onended = this.release;
    a.start(t);
    b.start(t);
    a.stop(t + dur + 0.6);
    b.stop(t + dur + 0.6);
  }

  private bass(f: number, t: number, dest: AudioNode, accent: number): void {
    this.osc("triangle", f, t, SIXTEENTH * 1.8, 0.5 * accent, dest, 0.004);
  }

  private arp(f: number, t: number, dest: AudioNode): void {
    this.osc("square", f, t, SIXTEENTH * 0.9, 0.18, dest, 0.003);
  }

  private kick(t: number, dest: AudioNode, level = 1): void {
    this.osc("sine", 120, t, 0.22, 0.9 * level, dest, 0.002, 42);
  }

  private hat(t: number, dest: AudioNode, level: number): void {
    this.noiseHit(t, 0.04, 0.25 * level, dest, "highpass", 7500);
  }

  private snare(t: number, dest: AudioNode): void {
    this.noiseHit(t, 0.12, 0.35, dest, "bandpass", 1800);
  }

  private buildShimmer(): void {
    const ctx = this.ctx!;
    const L = this.layer!;
    const trem = ctx.createOscillator();
    const tremGain = ctx.createGain();
    trem.frequency.value = 5.5;
    tremGain.gain.value = 0.35;
    const body = ctx.createGain();
    body.gain.value = 0.6;
    trem.connect(tremGain).connect(body.gain);
    for (const n of [81, 88, 93]) {
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.value = midi(n);
      o.connect(body);
      o.start();
      this.shimmerNodes.push(o);
    }
    if (this.noise) {
      const air = ctx.createBufferSource();
      air.buffer = this.noise;
      air.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 5200;
      bp.Q.value = 3;
      const ag = ctx.createGain();
      ag.gain.value = 0.25;
      air.connect(bp).connect(ag).connect(L.shimmer);
      air.start();
      this.shimmerNodes.push(air);
    }
    body.connect(L.shimmer);
    trem.start();
    this.shimmerNodes.push(trem);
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
    o.onended = this.release;
    o.start(t);
    o.stop(t + dur + 0.25);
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
