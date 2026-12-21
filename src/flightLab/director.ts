import { PICKUPS, type PowerId } from "../config";
import { hashString } from "../math";
import type { World } from "../types";
import { spawnCharger, type Charger, type ChargerStats } from "./charger";
import type { LabEvent, RhythmPhase } from "./events";
import { RHYTHM } from "./tuning";

/**
 * Rhythm director: shapes the real engine run on SIM time only.
 *
 *   0-10s   launch: a useful power on the board, a soft target pack, and the
 *           first red charger lined up behind a swarm (the teaching moment)
 *   10-25s  build: extra ambient pressure, a second charger from a new side
 *   25-35s  staged attack: one named pattern per patrol day
 *   35-40s  lull: no new arrivals, a relief drop
 *   40-60s  big encounter: two patterns back to back plus an ambush
 *   60s+    cycles of pressure, a staged attack, relief; escalating forever
 *
 * Every decision comes from the patrol date (lab RNG, never the engine's
 * seeded streams) and the clock, so a retry on the same day replays the same
 * script and a new day varies sides, powers and patterns.
 */
export type StagedKind = "crossfire" | "net" | "stampede";

export interface DayPlan {
  date: string;
  seed: number;
  /** +1 = the first charger comes from the right wall, -1 = left. */
  side: 1 | -1;
  firstPower: PowerId;
  staged: StagedKind;
  bigOrder: [StagedKind, StagedKind];
  /** Small aim offset for the teaching charger (radians). */
  teachTilt: number;
  /** Second charger arrives from the top (+1) or bottom (-1). */
  secondVertical: 1 | -1;
}

const STAGED_KINDS: StagedKind[] = ["crossfire", "net", "stampede"];
const FIRST_POWERS: PowerId[] = ["shockwave", "pulse", "freeze"];

/** Small deterministic RNG (mulberry32). Lab only: never touches math.ts streams. */
export function labRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function planForDay(date: string): DayPlan {
  const seed = hashString(`orion-flightlab-${date}`);
  const r = labRng(seed);
  const staged = STAGED_KINDS[Math.floor(r() * STAGED_KINDS.length)];
  const rest = STAGED_KINDS.filter((k) => k !== staged);
  if (r() < 0.5) rest.reverse();
  return {
    date,
    seed,
    side: r() < 0.5 ? -1 : 1,
    firstPower: FIRST_POWERS[Math.floor(r() * FIRST_POWERS.length)],
    staged,
    bigOrder: [rest[0], rest[1]],
    teachTilt: (r() - 0.5) * 0.3,
    secondVertical: r() < 0.5 ? -1 : 1,
  };
}

/** Which beat the clock is in. */
export function rhythmPhaseAt(t: number): RhythmPhase {
  if (t < RHYTHM.buildFrom) return "launch";
  if (t < RHYTHM.stagedFrom) return "build";
  if (t < RHYTHM.lullFrom) return "staged";
  if (t < RHYTHM.bigFrom) return "lull";
  if (t < RHYTHM.cyclesFrom) return "big";
  const c = (t - RHYTHM.cyclesFrom) % RHYTHM.cycleLength;
  if (c < RHYTHM.cycleStagedAt) return "pressure";
  if (c < RHYTHM.cycleReliefAt) return "staged";
  return "relief";
}

/** Cycle index (0-based) for t >= cyclesFrom, else -1. */
export function cycleIndexAt(t: number): number {
  return t < RHYTHM.cyclesFrom ? -1 : Math.floor((t - RHYTHM.cyclesFrom) / RHYTHM.cycleLength);
}

/** Extra ambient spawns per second the director adds (negative = thinned). */
export function extraSpawnRate(t: number): number {
  const phase = rhythmPhaseAt(t);
  if (phase === "build") return RHYTHM.buildExtra * Math.min(1, (t - RHYTHM.buildFrom) / 10);
  if (phase === "staged") return -0.6;
  if (phase === "big") return RHYTHM.bigExtra;
  if (phase === "pressure") return RHYTHM.cycleExtraBase + RHYTHM.cycleExtraGrowth * cycleIndexAt(t);
  return 0;
}

/** True while no new hostiles may arrive (the lull, and each cycle's relief). */
export function arrivalsSuppressed(t: number): boolean {
  const phase = rhythmPhaseAt(t);
  return phase === "lull" || phase === "relief";
}

interface Beat {
  at: number;
  run: (d: Director) => void;
}

export interface DirectorHost {
  world: World;
  chargers: Charger[];
  chargerStats: ChargerStats;
  events: LabEvent[];
  /** Show the charger hint on the teaching encounter. */
  teachHint: boolean;
}

export class Director {
  readonly plan: DayPlan;
  private beats: Beat[] = [];
  private cyclesPlanned = -1;
  phase: RhythmPhase = "launch";
  /** Patterns started this flight, for the recap and tests. */
  readonly log: { at: number; what: string; x?: number; y?: number }[] = [];

  constructor(
    readonly host: DirectorHost,
    date: string,
  ) {
    this.plan = planForDay(date);
    this.planOpening();
  }

  private get world(): World {
    return this.host.world;
  }

  /** Before the engine tick: pace arrivals for the current beat. */
  before(dt: number): void {
    const w = this.world;
    if (w.phase !== "playing") return;
    const t = w.time;
    if (arrivalsSuppressed(t)) {
      // No new arrivals: ambient spending pauses, formation and evolution
      // countdowns hold still (the engine adds/subtracts dt this tick).
      w.sustainedSpawnCooldown = Math.max(w.sustainedSpawnCooldown, dt * 2);
      w.spawnAccumulator = Math.min(w.spawnAccumulator, 0.5);
      w.formationTimer -= dt;
      w.assemblyTimer += dt;
      return;
    }
    const extra = extraSpawnRate(t);
    if (extra > 0) w.spawnAccumulator += extra * dt;
    else if (extra < 0) w.spawnAccumulator = Math.max(-1, w.spawnAccumulator + extra * dt);
  }

  /** After the engine tick: fire due beats and announce phase changes. */
  after(): void {
    const w = this.world;
    if (w.phase !== "playing") return;
    const t = w.time;
    const ci = cycleIndexAt(t + 3);
    while (this.cyclesPlanned < ci) this.planCycle(++this.cyclesPlanned);
    const phase = rhythmPhaseAt(t);
    if (phase !== this.phase) {
      this.phase = phase;
      this.host.events.push({ type: "phase", name: phase });
    }
    while (this.beats.length > 0 && this.beats[0].at <= t) {
      const b = this.beats.shift()!;
      b.run(this);
    }
  }

  private add(at: number, run: (d: Director) => void): void {
    this.beats.push({ at, run });
    this.beats.sort((a, b) => a.at - b.at);
  }

  private planOpening(): void {
    const p = this.plan;
    const w = this.world;
    // Immediately useful power: the engine's first dealt orb becomes the
    // day's power, parked just ahead of the ship (no seeded draw changes).
    const first = w.pickups[0];
    if (first) {
      first.power = p.firstPower;
      first.x = -p.side * 1.8;
      first.y = 1.6;
      first.vx = 0;
      first.vy = 0;
    }
    // soft targets on the far side from the charger
    this.add(0.8, (d) => d.pack(-p.side * 0.3, -0.26, 5, 0.9, 1.1, "targets"));
    // the teaching moment: a swarm, then the charger right behind it
    this.add(3.4, (d) => d.pack(p.side * 0.3, 0.04, 12, 1.25, 1.3, "teach-swarm"));
    this.add(5.4, (d) =>
      d.charger((p.side > 0 ? 0 : Math.PI) + p.teachTilt, 3, 0.8, d.host.teachHint, "teach-charger"),
    );
    // build: pressure and a second charger from a new side
    this.add(13, (d) => d.pack(-p.side * 0.32, p.secondVertical * 0.28, 7, 1.0, 1.2, "pack"));
    this.add(16.2, (d) => d.pack(0.05 * p.side, p.secondVertical * 0.24, 9, 1.15, 1.2, "second-swarm"));
    this.add(17.5, (d) => d.charger(p.secondVertical > 0 ? Math.PI / 2 : -Math.PI / 2, 2, 0.8, false, "second-charger"));
    this.add(21.5, (d) => d.pack(p.side * 0.34, -p.secondVertical * 0.3, 8, 1.0, 1.2, "pack"));
    // staged attack
    this.add(RHYTHM.stagedFrom, (d) => d.staged(p.staged, 1, true));
    // lull
    this.add(RHYTHM.lullFrom, (d) => {
      d.banner("BREATHE", "Five quiet seconds. Grab the drop.", "lull");
      d.reliefDrop();
    });
    // big encounter
    this.add(RHYTHM.bigFrom, (d) => {
      d.banner("SWARM TIDE", "Twenty seconds. Use every charger.", "big");
      d.staged(p.bigOrder[0], 1.3, false);
    });
    this.add(RHYTHM.bigFrom + 8, (d) => d.staged(p.bigOrder[1], 1.3, false));
    this.add(RHYTHM.bigFrom + 13, (d) => d.charger(p.side > 0 ? (3 * Math.PI) / 4 : Math.PI / 4, 2, 0.7, false, "ambush"));
  }

  private planCycle(i: number): void {
    const p = this.plan;
    const r = labRng(hashString(`orion-flightlab-${p.date}-cycle-${i}`));
    const t0 = RHYTHM.cyclesFrom + i * RHYTHM.cycleLength;
    const grow = 1 + 0.25 * (i + 1);
    const kind = STAGED_KINDS[(STAGED_KINDS.indexOf(p.staged) + 1 + i) % STAGED_KINDS.length];
    const ambush = Math.floor(r() * 8) * (Math.PI / 4) + (r() - 0.5) * 0.3;
    const px = (r() < 0.5 ? -1 : 1) * (0.18 + r() * 0.16);
    const py = (r() < 0.5 ? -1 : 1) * (0.12 + r() * 0.16);
    this.add(t0 + 3, (d) => d.pack(px, py, Math.round(8 * grow), 1.1, 1.1, "pack"));
    this.add(t0 + 5, (d) => d.charger(ambush, 2, 0.6, false, "ambush"));
    this.add(t0 + 7, (d) => d.pack(-px, -py, Math.round(8 * grow), 1.1, 1.1, "pack"));
    this.add(t0 + RHYTHM.cycleStagedAt, (d) => d.staged(kind, grow, true));
    this.add(t0 + RHYTHM.cycleReliefAt, (d) => {
      d.banner("BREATHE", "Relief window.", "lull");
      if (i % 2 === 0) d.reliefDrop();
    });
  }

  // --- beat actions ---

  banner(title: string, sub: string, tone: "attack" | "lull" | "big"): void {
    this.host.events.push({ type: "banner", title, sub, tone });
  }

  /** A pack of engine spawn telegraphs at field fraction (fx, fy). */
  pack(fx: number, fy: number, n: number, radius: number, warn: number, what: string): void {
    const w = this.world;
    const hw = w.viewW / 2 - 1.0;
    const hh = w.viewH / 2 - 1.0;
    const cx = Math.max(-hw, Math.min(hw, fx * w.viewW));
    const cy = Math.max(-hh, Math.min(hh, fy * w.viewH));
    const r = labRng(hashString(`${this.plan.seed}-${what}-${w.time.toFixed(2)}`));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + r() * 0.6;
      const d = radius * Math.sqrt(0.15 + 0.85 * r());
      const x = Math.max(-hw, Math.min(hw, cx + Math.cos(a) * d));
      const y = Math.max(-hh, Math.min(hh, cy + Math.sin(a) * d));
      w.spawnTelegraphs.push({ x, y, timer: warn, duration: warn });
    }
    this.log.push({ at: w.time, what, x: cx, y: cy });
  }

  /** A ring of telegraphs around the ship (THE NET). */
  ring(n: number, radius: number, warn: number): void {
    const w = this.world;
    const hw = w.viewW / 2 - 0.8;
    const hh = w.viewH / 2 - 0.8;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const x = Math.max(-hw, Math.min(hw, w.ship.x + Math.cos(a) * radius));
      const y = Math.max(-hh, Math.min(hh, w.ship.y + Math.sin(a) * radius));
      w.spawnTelegraphs.push({ x, y, timer: warn, duration: warn });
    }
    this.log.push({ at: w.time, what: "net-ring" });
  }

  charger(angle: number, dashes: number, warn: number, teach: boolean, what: string): void {
    const c = spawnCharger(this.host.chargers, this.world, { angle, dashes, warn, teach }, this.host.chargerStats);
    this.log.push({ at: this.world.time, what, x: c.postX, y: c.postY });
  }

  staged(kind: StagedKind, scale: number, announce: boolean): void {
    const p = this.plan;
    const w = this.world;
    if (kind === "crossfire") {
      if (announce) this.banner("CROSSFIRE", "Two chargers. Make each one clear a swarm.", "attack");
      this.pack(-0.22, 0.1, Math.round(7 * scale), 1.0, 1.2, "crossfire-left");
      this.pack(0.22, -0.1, Math.round(7 * scale), 1.0, 1.2, "crossfire-right");
      this.charger(Math.PI, 2, 1.2, false, "crossfire-charger-left");
      this.charger(0, 2, 2.1, false, "crossfire-charger-right");
    } else if (kind === "net") {
      if (announce) this.banner("THE NET", "A ring closes. Let the charger cut you out.", "attack");
      this.ring(Math.round(14 * scale), Math.min(4.2, w.viewH * 0.4), 1.5);
      this.charger(p.secondVertical > 0 ? -Math.PI / 2 : Math.PI / 2, 2, 1.6, false, "net-charger");
    } else {
      if (announce) this.banner("STAMPEDE", "Three packs, one charger behind them.", "attack");
      const s = -p.side;
      this.pack(s * 0.28, -0.28, Math.round(7 * scale), 0.9, 1.1, "stampede-a");
      this.pack(s * 0.28, 0, Math.round(7 * scale), 0.9, 1.1, "stampede-b");
      this.pack(s * 0.28, 0.28, Math.round(7 * scale), 0.9, 1.1, "stampede-c");
      this.charger(s > 0 ? 0 : Math.PI, 3, 1.4, false, "stampede-charger");
    }
    this.log.push({ at: w.time, what: `staged-${kind}` });
  }

  /** Relief: a shield (or a shockwave if one is banked) near the ship, no seeded draws. */
  reliefDrop(): void {
    const w = this.world;
    const hw = w.viewW / 2 - PICKUPS.edgeInset;
    const hh = w.viewH / 2 - PICKUPS.edgeInset;
    const toCx = -w.ship.x;
    const toCy = -w.ship.y;
    const len = Math.hypot(toCx, toCy);
    const ux = len > 0.5 ? toCx / len : 0;
    const uy = len > 0.5 ? toCy / len : 1;
    const x = Math.max(-hw, Math.min(hw, w.ship.x + ux * 2.4));
    const y = Math.max(-hh, Math.min(hh, w.ship.y + uy * 2.4));
    const power: PowerId = w.powers.shieldActive ? "shockwave" : "shield";
    w.pickups.push({ x, y, power, age: 0, vx: 0, vy: 0 });
    this.host.events.push({ type: "reliefDrop", x, y });
    this.log.push({ at: w.time, what: "relief" });
  }
}
