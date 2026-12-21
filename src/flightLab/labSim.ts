import { DRONE, FIXED_DT, POWERS } from "../config";
import { rulesFromDefaults } from "../flags";
import { createWorld, tick } from "../gameState";
import type { InputState } from "../input";
import { hashString, setRunSeed } from "../math";
import type { Assembly, Drone, World } from "../types";
import { createChargerStats, updateChargers, type Charger, type ChargerStats } from "./charger";
import { Director, labRng } from "./director";
import type { LabEvent } from "./events";
import { createFocus, focusOnGraze, hostileScale, updateFocus, type FocusState } from "./focus";
import { RivalTracker, type DayRecords, type FlightRecord, type RecapStats } from "./rivalry";
import { BURST, RAM } from "./tuning";

/** Rules the lab flies: bundled defaults with Overdrive on, in memory only. */
export function labRules(): ReturnType<typeof rulesFromDefaults> {
  return rulesFromDefaults({ overdrive: true });
}

/** Seed for the engine's two streams on a patrol day (same start every retry). */
export function labSeed(date: string): number {
  return hashString(`orion-flightlab-engine-${date}`);
}

/** Seed for the stray engine randomness inside one flight's sim calls. */
export function labSimSeed(date: string): number {
  return hashString(`orion-flightlab-sim-${date}`);
}

/**
 * Run `fn` with `Math.random` swapped for this flight's own seeded generator
 * and put the ambient one back in `finally`. The engine still draws drone
 * wobble, power targeting and crowd evolutions from Math.random; inside a
 * lab flight those draws now repeat for the same date and the same inputs.
 * Presentation (particles, popups, audio) runs outside these calls and keeps
 * the page's own randomness.
 */
function withSimRandom<T>(rng: () => number, fn: () => T): T {
  const ambient = Math.random;
  Math.random = rng;
  try {
    return fn();
  } finally {
    Math.random = ambient;
  }
}

export interface LabRunOptions {
  viewW: number;
  viewH: number;
  date: string;
  records: DayRecords;
  /** Show the charger hint on the teaching encounter. */
  teachHint?: boolean;
  /** No director, no spawner: tests place everything themselves. */
  sandbox?: boolean;
  /** Unscored practice: compares with the Daily best but can never claim one. */
  practice?: boolean;
}

/**
 * One unranked Flight Lab flight: the real engine World plus the lab layer.
 * `step` is the only way time moves, at the engine's fixed step.
 */
export class LabRun {
  readonly world: World;
  readonly chargers: Charger[] = [];
  readonly chargerStats: ChargerStats = createChargerStats();
  readonly focus: FocusState = createFocus();
  readonly events: LabEvent[] = [];
  readonly director: Director | null;
  readonly rival: RivalTracker;
  readonly teachHint: boolean;
  maxChain = 0;
  /** The current (or last) Ram shell: its real full length and the hits it landed. */
  readonly ram = { full: 0, hits: 0 };
  /** Sim time of recent kills, for burst detection. */
  private killTimes: number[] = [];
  private lastHitStopAt = -99;
  /** Raw engine displacement of each hostile last step (FOCUS pre-compensation). */
  private lastMove = new WeakMap<Drone, { dx: number; dy: number }>();
  private lastAnchor = new WeakMap<Assembly, { dx: number; dy: number }>();

  /** This flight's seeded stand-in for Math.random inside sim calls. */
  private readonly simRandom: () => number;

  constructor(readonly opts: LabRunOptions) {
    setRunSeed(labSeed(opts.date));
    this.simRandom = labRng(labSimSeed(opts.date));
    this.teachHint = opts.teachHint ?? !opts.records.taught;
    // `daily: true` is the engine's patrol-script mode (the live front door
    // flies it): pickups and mines follow the seeded day script instead of
    // pilot-dependent refills, so every retry on a patrol day gets the same
    // drops and formations. No mutator is ever activated here, and nothing
    // ranked, stored or submitted is derived from this flag.
    this.world = withSimRandom(this.simRandom, () =>
      createWorld(opts.viewW, opts.viewH, opts.sandbox === true, 0, "classic", true, false, labRules()),
    );
    this.director = opts.sandbox ? null : withSimRandom(this.simRandom, () => new Director(this, opts.date));
    this.rival = new RivalTracker(opts.records, { practice: opts.practice === true });
  }

  /** Current hostile movement scale (FOCUS). */
  get hostileScale(): number {
    return hostileScale(this.focus);
  }

  step(input: InputState, dt: number = FIXED_DT): void {
    withSimRandom(this.simRandom, () => this.stepSim(input, dt));
  }

  private stepSim(input: InputState, dt: number): void {
    const w = this.world;
    const k = w.phase === "playing" ? hostileScale(this.focus) : 1;

    // FOCUS: pull every hostile back along last step's raw motion so this
    // step nets k times its normal travel. Done BEFORE the engine tick so
    // contact checks run on exactly the positions that get drawn.
    // `drawnFrom` keeps where each pulled drone was last drawn (see below).
    const drawnFrom: { d: Drone; x: number; y: number }[] = [];
    if (k < 1) {
      for (const d of w.drones) {
        if (!d.alive || d.allied || d.assembly) continue;
        const m = this.lastMove.get(d);
        if (!m) continue;
        drawnFrom.push({ d, x: d.x, y: d.y });
        d.x -= (1 - k) * m.dx;
        d.y -= (1 - k) * m.dy;
      }
      for (const a of w.assemblies) {
        const m = this.lastAnchor.get(a);
        if (!m) continue;
        a.x -= (1 - k) * m.dx;
        a.y -= (1 - k) * m.dy;
        for (const d of a.members) {
          const mm = this.lastMove.get(d);
          if (!mm || !d.alive) continue;
          drawnFrom.push({ d, x: d.x, y: d.y });
          d.x -= (1 - k) * mm.dx;
          d.y -= (1 - k) * mm.dy;
        }
      }
    }
    const anchorsBefore = w.assemblies.map((a) => ({ a, x: a.x, y: a.y }));
    // the engine sweeps dead drones inside tick: keep this step's roster so a
    // drone grazed and then killed in the same step is still matched
    const rosterBefore = w.drones.slice();

    const shellBefore = w.phase === "playing" ? Math.max(0, w.powers.starshellTimer) : 0;

    this.director?.before(dt);
    tick(w, input, dt);

    for (const d of w.drones) this.lastMove.set(d, { dx: d.x - d.prevX, dy: d.y - d.prevY });
    for (const { a, x, y } of anchorsBefore) this.lastAnchor.set(a, { dx: a.x - x, dy: a.y - y });

    // engine events this step: match grazes to their drone (same tick, same spot)
    const now = w.time;
    for (const e of w.events) {
      if (e.type !== "graze") continue;
      const at = (dr: Drone): boolean => dr.x === e.x && dr.y === e.y;
      const d = w.drones.find(at) ?? rosterBefore.find(at);
      if (d) focusOnGraze(this.focus, d, now, this.events);
    }

    // Ram: what the gold bubble did in the engine tick (presentation events only)
    this.trackRamOn(shellBefore);
    this.trackRamHits(shellBefore);

    // chargers run on hostile time; their sweeps land in this step's events
    const firstLabEvent = this.events.length;
    updateChargers(this.chargers, w, dt * k, this.events, this.chargerStats);
    for (let i = firstLabEvent, n = this.events.length; i < n; i++) {
      const e = this.events[i];
      if (e.type === "chargerDown" && e.by === "ram" && w.powers.starshellTimer > 0) {
        this.ram.hits += 1;
        this.events.push({ type: "ramHit", x: e.x, y: e.y, n: this.ram.hits, charger: true });
      }
    }
    this.trackRamEnd(shellBefore);
    // Only credited kills feed the hit stop: the engine's own kills after the
    // pilot dies (a lingering blast) carry no points and earn nothing.
    const killsNow = w.events.filter((e) => e.type === "droneKilled" && e.points > 0).length;
    let combo = 0;
    for (let i = firstLabEvent; i < this.events.length; i++) {
      const e = this.events[i];
      if (e.type === "chargerCombo") combo = Math.max(combo, e.kills);
    }

    updateFocus(this.focus, dt, now, this.events);
    this.director?.after();
    this.maxChain = Math.max(this.maxChain, w.chainCount);
    this.rival.step(now, w.score, w.phase === "playing", this.events);
    this.detectBurst(killsNow, combo);

    // Presentation only (Flight Lab 04c), after every sim read of this step:
    // the engine stamps prevX/prevY at the start of its drone update, AFTER
    // the FOCUS pull-back, so the renderer interpolated each step from the
    // pulled-back point and a slowed drone stepped forward and back between
    // steps (seen at any frame rate not locked to the 60 Hz step). Draw from
    // where it was last drawn instead. The raw move is already kept above,
    // and the engine stamps prevX/prevY again at the next tick.
    for (const p of drawnFrom) {
      p.d.prevX = p.x;
      p.d.prevY = p.y;
    }
  }

  /** Seconds of Ram left (the engine's own Starshell timer; 0 when down). */
  get ramLeft(): number {
    return this.world.phase === "playing" ? Math.max(0, this.world.powers.starshellTimer) : 0;
  }

  /** A shell came up this step (pickup) or grew (Overdrive extension, a second pickup). */
  private trackRamOn(before: number): void {
    const w = this.world;
    const left = w.powers.starshellTimer;
    if (w.phase !== "playing" || left <= 0) return;
    if (before <= 0) {
      this.ram.full = left;
      this.ram.hits = 0;
      this.events.push({ type: "ramOn", full: left });
    } else if (left > before) {
      this.ram.full = Math.max(this.ram.full, left);
    }
  }

  /**
   * Engine ram kills this step: credited drone kills with no power source,
   * inside the bubble's contact reach of the pilot, while the shell was up.
   * The engine already killed and paid them; this only names them.
   */
  private trackRamHits(before: number): void {
    const w = this.world;
    if (before <= 0 && w.powers.starshellTimer <= 0) return;
    const s = w.ship;
    for (const e of w.events) {
      if (e.type !== "droneKilled" || e.points <= 0 || e.source !== undefined) continue;
      const r = POWERS.starshell.killRadius + DRONE.radius * e.scale * (e.wasFrozen ? DRONE.frozenScale : 1);
      if (Math.hypot(e.x - s.x, e.y - s.y) > r + 1e-6) continue;
      this.ram.hits += 1;
      this.events.push({ type: "ramHit", x: e.x, y: e.y, n: this.ram.hits, charger: false });
    }
  }

  /** The end of a shell: ticks inside the warning, then the moment it is gone. */
  private trackRamEnd(before: number): void {
    const w = this.world;
    if (w.phase !== "playing" || before <= 0) return;
    const left = Math.max(0, w.powers.starshellTimer);
    for (let b = RAM.warnFrom; b > 1e-6; b -= RAM.tickEvery) {
      if (before > b && left <= b && left > 0) this.events.push({ type: "ramTick", left: b });
    }
    if (left <= 0) this.events.push({ type: "ramOff", hits: this.ram.hits });
  }

  /**
   * Large bursts earn a short, bounded hit stop: many kills inside a tiny sim
   * window (shockwave, vortex), or a charger dash that swept a crowd. Never
   * two inside the cooldown, never longer than BURST.maxMs.
   */
  private detectBurst(killsNow: number, combo: number): void {
    const now = this.world.time;
    for (let i = 0; i < killsNow; i++) this.killTimes.push(now);
    this.killTimes = this.killTimes.filter((t) => now - t <= BURST.window);
    const n = Math.max(this.killTimes.length, combo >= 4 ? combo + 2 : 0);
    if (n >= BURST.minKills && now - this.lastHitStopAt >= BURST.cooldown) {
      this.lastHitStopAt = now;
      const ms = Math.min(BURST.maxMs, BURST.minMs + (n - BURST.minKills) * 6);
      this.events.push({ type: "hitStop", ms, kills: n });
      this.killTimes = [];
    }
  }

  recap(): RecapStats {
    const w = this.world;
    return {
      time: w.deathCause?.time ?? w.time,
      score: Math.floor(w.score),
      kills: w.kills,
      grazes: w.grazes,
      maxChain: this.maxChain,
      focus: this.focus.activations,
      bestStreak: this.focus.bestStreak,
      baitKills: this.chargerStats.baitKills,
      bestBait: this.chargerStats.bestBait,
      chargersSeen: this.chargerStats.seen,
      chargerDashes: this.chargerStats.dashes,
      diedToCharger: w.deathCause?.detail === "charger",
      newBest: this.rival.newBest,
      practice: this.rival.practice,
      prevBestScore: this.rival.prevBestScore,
      vsBest: [...this.rival.vsBest],
    };
  }

  /** The record a finished Daily run attaches to its slot (call once, after death). */
  record(atMs: number): FlightRecord {
    const s = this.recap();
    return {
      time: Math.round(s.time * 100) / 100,
      score: s.score,
      kills: s.kills,
      grazes: s.grazes,
      splits: [...this.rival.splits],
      focus: s.focus,
      baitKills: s.baitKills,
      at: atMs,
    };
  }
}
