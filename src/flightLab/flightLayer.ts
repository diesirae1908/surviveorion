import { DRONE, FIXED_DT, POWERS } from "../config";
import { tick } from "../gameState";
import { redealDroneFlavor } from "../enemies";
import type { InputState } from "../input";
import { hashString, withSimRandom } from "../math";
import type { Assembly, Drone, World } from "../types";
import {
  SHARED_CHARGER_KILL_SCALE,
  createChargerStats,
  updateChargers,
  type Charger,
  type ChargerRules,
  type ChargerStats,
} from "./charger";
import { Director, labRng } from "./director";
import type { LabEvent } from "./events";
import { createFocus, focusOnGraze, hostileScale, updateFocus, type FocusState } from "./focus";
import { BURST, CHARGER, RAM } from "./tuning";

export interface FlightLayerOptions {
  /** Patrol date: the day's course (director plan) comes from it. */
  date: string;
  /** Show the charger hint on the teaching encounter. */
  teachHint?: boolean;
  /** No director: tests place everything themselves. */
  sandbox?: boolean;
  /**
   * Daily Patrol mode (`overdrive.dailyFlight` in the real game): the
   * director never draws from the engine's seeded streams and never makes
   * the spawner spend differently for different pilots (see Director), and a
   * destroyed charger pays within the server's per-kill ceiling. The sim's
   * stray randomness (`simRand`) runs on this flight's own sequence, seeded
   * from the date and restarted at every launch, so the same steering gives
   * the same flight whatever the page draws. The offline lab keeps its own
   * seeded course, randomness and pay (false).
   */
  shared?: boolean;
}

/**
 * The 04c flight on top of one real engine World, one fixed step at a time:
 * the red chargers, two-pass FOCUS (hostiles at 25% speed, the pilot at full
 * steering), the rhythm director (learnable opening, staged waves, relief
 * breaks) and the Ram feedback events. The engine ticks exactly once per
 * `step`; everything here runs around that tick on the same World. Shared by
 * the offline Flight Lab (LabRun) and the real Daily Patrol (patrolFlight.ts).
 */
export class FlightLayer {
  readonly chargers: Charger[] = [];
  readonly chargerStats: ChargerStats = createChargerStats();
  readonly focus: FocusState = createFocus();
  readonly events: LabEvent[] = [];
  readonly director: Director | null;
  readonly teachHint: boolean;
  readonly chargerRules: ChargerRules;
  maxChain = 0;
  /** The current (or last) Ram shell: its real full length and the hits it landed. */
  readonly ram = { full: 0, hits: 0 };
  /** Sim time of recent kills, for burst detection. */
  private killTimes: number[] = [];
  private lastHitStopAt = -99;
  /** Raw engine displacement of each hostile last step (FOCUS pre-compensation). */
  private lastMove = new WeakMap<Drone, { dx: number; dy: number }>();
  private lastAnchor = new WeakMap<Assembly, { dx: number; dy: number }>();
  /** Shared mode: this flight's own source for `simRand`; null in the lab. */
  private readonly simRandom: (() => number) | null;

  constructor(
    readonly world: World,
    opts: FlightLayerOptions,
  ) {
    this.teachHint = opts.teachHint === true;
    this.chargerRules = {
      killPointsScale: opts.shared === true ? SHARED_CHARGER_KILL_SCALE : CHARGER.killPointsScale,
    };
    this.simRandom = opts.shared === true ? labRng(hashString(`orion-flight-sim-${opts.date}`)) : null;
    if (this.simRandom) {
      world.flightCourse = true;
      withSimRandom(this.simRandom, () => redealDroneFlavor(world));
    }
    this.director = opts.sandbox ? null : new Director(this, opts.date, { shared: opts.shared === true });
  }

  /** Current hostile movement scale (FOCUS). */
  get hostileScale(): number {
    return hostileScale(this.focus);
  }

  /** Seconds of Ram left (the engine's own Starshell timer; 0 when down). */
  get ramLeft(): number {
    return this.world.phase === "playing" ? Math.max(0, this.world.powers.starshellTimer) : 0;
  }

  /**
   * One fixed step: the engine tick once, the flight around it. `beforeBurst`
   * runs after the director and before burst detection (the lab's rivalry
   * adds its events there).
   */
  step(input: InputState, dt: number = FIXED_DT, beforeBurst?: () => void): void {
    if (this.simRandom) withSimRandom(this.simRandom, () => this.advance(input, dt, beforeBurst));
    else this.advance(input, dt, beforeBurst);
  }

  private advance(input: InputState, dt: number, beforeBurst?: () => void): void {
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
    updateChargers(this.chargers, w, dt * k, this.events, this.chargerStats, this.chargerRules);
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
    beforeBurst?.();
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
}
