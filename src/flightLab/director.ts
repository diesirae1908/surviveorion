import { PICKUPS, SPAWNER, type PowerId } from "../config";
import { escalate, hashString } from "../math";
import type { World } from "../types";
import { chargerPostAt, spawnCharger, type Charger, type ChargerStats } from "./charger";
import type { LabEvent, RhythmPhase } from "./events";
import { RHYTHM } from "./tuning";

/**
 * Rhythm director (Flight Lab 02): shapes the real engine run on SIM time.
 *
 *   0-10s   launch: a useful power beside the ship, light slow targets, a
 *           third of the engine's ambient and no formation, so a new pilot
 *           learns to steer in the open
 *   10-25s  learn the charger: a short line of drones lines up in front of
 *           the first red charger, which aims near 12 s and holds its first
 *           lock a full second; a second charger from a new angle later
 *   25-45s  two staged waves, each followed by a short relief
 *   45-60s  intense: the swarm tide with one quick charger, the twin
 *           charger pair at 50 s, then a third staged pattern
 *   60s+    cycles of pressure, a staged attack, relief; escalating, with a
 *           twin pair every other cycle
 *
 * Layout is written along the field's long axis and short axis, so a
 * portrait phone (10 x 16+) gets the same script turned 90 degrees instead
 * of packs squeezed onto the ship. Every decision comes from the patrol date
 * (lab RNG, never the engine's seeded streams) and the clock, so a retry on
 * the same day replays the same script and a new day varies it.
 */
export type StagedKind = "crossfire" | "net" | "stampede";

export interface DayPlan {
  date: string;
  seed: number;
  /** +1 = the first charger comes from the + end of the long axis, -1 = the other end. */
  side: 1 | -1;
  firstPower: PowerId;
  staged: StagedKind;
  staged2: StagedKind;
  /** The third pattern, closing the intense window (each day flies all three). */
  intenseStaged: StagedKind;
  /** Small aim offset for the teaching charger (radians). */
  teachTilt: number;
  /** Second charger comes in on the + (1) or - (-1) half of the short axis. */
  secondVertical: 1 | -1;
  /** The 50 s twin pair: first angle (long-axis frame) and the turn to the second. */
  pairAngle: number;
  pairTurn: number;
  /** The 45 s tide charger's angle (long-axis frame). */
  intenseAngle: number;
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

/** Pair angles: 8 compass headings, the second turned 100 to 145 degrees away. */
function pairAngles(r: () => number): { angle: number; turn: number } {
  const angle = Math.floor(r() * 8) * (Math.PI / 4) + (r() - 0.5) * 0.2;
  const turn = (r() < 0.5 ? -1 : 1) * (0.56 + r() * 0.24) * Math.PI;
  return { angle, turn };
}

export function planForDay(date: string): DayPlan {
  const seed = hashString(`orion-flightlab-${date}`);
  const r = labRng(seed);
  const staged = STAGED_KINDS[Math.floor(r() * STAGED_KINDS.length)];
  const rest = STAGED_KINDS.filter((k) => k !== staged);
  if (r() < 0.5) rest.reverse();
  const side: 1 | -1 = r() < 0.5 ? -1 : 1;
  const firstPower = FIRST_POWERS[Math.floor(r() * FIRST_POWERS.length)];
  const teachTilt = (r() - 0.5) * 0.3;
  const secondVertical: 1 | -1 = r() < 0.5 ? -1 : 1;
  const pair = pairAngles(r);
  const intenseAngle = Math.floor(r() * 8) * (Math.PI / 4) + (r() - 0.5) * 0.2;
  return {
    intenseAngle,
    date,
    seed,
    side,
    firstPower,
    staged,
    staged2: rest[0],
    intenseStaged: rest[1],
    teachTilt,
    secondVertical,
    pairAngle: pair.angle,
    pairTurn: pair.turn,
  };
}

/** Which beat the clock is in. */
export function rhythmPhaseAt(t: number): RhythmPhase {
  if (t < RHYTHM.learnFrom) return "launch";
  if (t < RHYTHM.stagedFrom) return "learn";
  if (t < RHYTHM.lullFrom) return "staged";
  if (t < RHYTHM.staged2From) return "lull";
  if (t < RHYTHM.lull2From) return "staged";
  if (t < RHYTHM.intenseFrom) return "lull";
  if (t < RHYTHM.cyclesFrom) return "intense";
  const c = (t - RHYTHM.cyclesFrom) % RHYTHM.cycleLength;
  if (c < RHYTHM.cycleStagedAt) return "pressure";
  if (c < RHYTHM.cycleReliefAt) return "staged";
  return "relief";
}

/** Cycle index (0-based) for t >= cyclesFrom, else -1. */
export function cycleIndexAt(t: number): number {
  return t < RHYTHM.cyclesFrom ? -1 : Math.floor((t - RHYTHM.cyclesFrom) / RHYTHM.cycleLength);
}

/** Share of the engine's own ambient rate kept (1 = untouched). */
export function ambientScale(t: number): number {
  if (t < RHYTHM.learnFrom) return RHYTHM.launchAmbient;
  if (t < RHYTHM.learnEase) {
    const k = (t - RHYTHM.learnFrom) / (RHYTHM.learnEase - RHYTHM.learnFrom);
    return RHYTHM.launchAmbient + (1 - RHYTHM.launchAmbient) * k;
  }
  return 1;
}

/** Extra ambient spawns per second the director adds (negative = thinned). */
export function extraSpawnRate(t: number): number {
  const phase = rhythmPhaseAt(t);
  if (phase === "learn") return RHYTHM.learnExtra * Math.max(0, Math.min(1, (t - RHYTHM.learnEase) / 7));
  if (phase === "staged") return -0.6;
  if (phase === "intense") return RHYTHM.intenseExtra;
  if (phase === "pressure") return RHYTHM.cycleExtraBase + RHYTHM.cycleExtraGrowth * cycleIndexAt(t);
  return 0;
}

/** True while no new hostiles may arrive (the short reliefs and each cycle's relief). */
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

interface PackOptions {
  /** Speed scale for the drones this pack pops (1 = engine speed). */
  speed?: number;
  /** Closest a telegraph may sit to the pilot. */
  minDist?: number;
}

export class Director {
  readonly plan: DayPlan;
  private beats: Beat[] = [];
  private cyclesPlanned = -1;
  /** Telegraphs whose drones pop slower (light targets, the bait line). */
  private slow: { x: number; y: number; speed: number }[] = [];
  /** Telegraphs already checked (the lab's own are added as they are placed). */
  private seenTelegraphs = new WeakSet<object>();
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

  /** Portrait fields run the script turned 90 degrees (long axis up). */
  private get portrait(): boolean {
    return this.world.viewH > this.world.viewW;
  }

  /** Long-axis frame angle to field angle. */
  rot(angle: number): number {
    return this.portrait ? angle + Math.PI / 2 : angle;
  }

  /** Long-axis frame point (u along the long axis, v across) to field units. */
  private pt(u: number, v: number): { x: number; y: number } {
    return this.portrait ? { x: -v, y: u } : { x: u, y: v };
  }

  /** Long-axis frame fractions to field units. */
  private frac(fu: number, fv: number): { x: number; y: number } {
    const w = this.world;
    const L = Math.max(w.viewW, w.viewH);
    const S = Math.min(w.viewW, w.viewH);
    return this.pt(fu * L, fv * S);
  }

  /** Before the engine tick: pace arrivals for the current beat. */
  before(dt: number): void {
    const w = this.world;
    if (w.phase !== "playing") return;
    const t = w.time;
    // the first engine formation waits for the learn window (never dropped)
    if (t < RHYTHM.firstFormationAt) {
      w.formationTimer = Math.min(w.formationTimer, w.nextFormationDelay - (RHYTHM.firstFormationAt - t));
    }
    if (arrivalsSuppressed(t)) {
      // No new arrivals: ambient spending pauses, formation and evolution
      // countdowns hold still (the engine adds/subtracts dt this tick).
      w.sustainedSpawnCooldown = Math.max(w.sustainedSpawnCooldown, dt * 2);
      w.spawnAccumulator = Math.min(w.spawnAccumulator, 0.5);
      w.formationTimer -= dt;
      w.assemblyTimer += dt;
      return;
    }
    // the engine adds its own rate this tick; hand back the share the
    // opening does not want (the engine's draws per spawn are unchanged)
    const keep = ambientScale(t);
    if (keep < 1) {
      const rate = escalate(t / 60, SPAWNER.spawnsPerSecond);
      w.spawnAccumulator -= (1 - keep) * rate * dt;
    }
    const extra = extraSpawnRate(t);
    if (extra > 0) w.spawnAccumulator += extra * dt;
    else if (extra < 0) w.spawnAccumulator = Math.max(-1, w.spawnAccumulator + extra * dt);
  }

  /**
   * Closest an engine ambient telegraph may land to the pilot at flight time
   * `t`: during the launch it keeps far enough off that a drone popping now
   * cannot reach an idle ship before the first charger locks (opening homing
   * plus the 10-12 s release), then eases to the engine's own standoff.
   */
  static ambientStandoff(t: number): number {
    if (t < RHYTHM.learnFrom) return RHYTHM.launchTravel * (RHYTHM.learnFrom - t) + RHYTHM.launchStandoff;
    if (t < RHYTHM.learnEase) return RHYTHM.launchStandoff;
    return 0;
  }

  /** Engine telegraphs that appeared this tick, moved off the pilot in the opening. */
  private spaceEngineTelegraphs(): void {
    const w = this.world;
    const min = Director.ambientStandoff(w.time);
    for (const t of w.spawnTelegraphs) {
      if (this.seenTelegraphs.has(t)) continue;
      this.seenTelegraphs.add(t);
      if (min <= 0) continue;
      const s = w.ship;
      const dx = t.x - s.x;
      const dy = t.y - s.y;
      const dist = Math.hypot(dx, dy);
      if (dist >= min) continue;
      const hw = w.viewW / 2 - 0.8;
      const hh = w.viewH / 2 - 0.8;
      const ux = dist > 1e-3 ? dx / dist : 1;
      const uy = dist > 1e-3 ? dy / dist : 0;
      // walk outward along the same bearing until clear (or the wall)
      t.x = Math.max(-hw, Math.min(hw, s.x + ux * min));
      t.y = Math.max(-hh, Math.min(hh, s.y + uy * min));
    }
  }

  /** After the engine tick: slow the light targets, fire due beats, announce phases. */
  after(): void {
    const w = this.world;
    if (w.phase === "playing") this.spaceEngineTelegraphs();
    if (this.slow.length > 0) {
      for (const e of w.events) {
        if (e.type !== "droneSpawn") continue;
        const i = this.slow.findIndex((s) => s.x === e.x && s.y === e.y);
        if (i < 0) continue;
        // popped this tick and already moved once: its previous spot is the telegraph
        const d = w.drones.find((dr) => dr.alive && dr.prevX === e.x && dr.prevY === e.y);
        if (d) d.speedMultiplier *= this.slow[i].speed;
        this.slow.splice(i, 1);
      }
    }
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
    const s = p.side;
    // Immediately useful power: the engine's first dealt orb becomes the
    // day's power, parked two units from the ship (no seeded draw changes).
    const first = w.pickups[0];
    if (first) {
      const at = this.pt(-s * 1.9, 1.1);
      first.power = p.firstPower;
      first.x = at.x;
      first.y = at.y;
      first.vx = 0;
      first.vy = 0;
    }
    // light, slow targets far from the ship: room to learn the stick
    this.add(0.6, (d) => d.packAt(d.pt(-s * 5.4, -1.4), 4, 0.8, 1.3, "targets", { speed: 0.5, minDist: RHYTHM.openingMinDist }));
    this.add(4.2, (d) => d.packAt(d.pt(-s * 2.6, 3.6), 3, 0.6, 1.3, "targets", { speed: 0.5, minDist: RHYTHM.openingMinDist }));
    // the teaching moment: a short line of drones in front of the first
    // charger, so its dash clears them if the pilot keeps the line in between
    const teachAngle = (s > 0 ? 0 : Math.PI) + p.teachTilt;
    this.add(8.4, (d) => d.lineSwarm(teachAngle, 6, 0.95, 0.46, 1.3, "teach-swarm", 0.7));
    this.add(10.0, (d) => d.charger(teachAngle, 2, 0.9, d.host.teachHint, "teach-charger"));
    // learn: a second charger from a new angle, with its own line to bait
    const second = s > 0 ? Math.PI - p.secondVertical * 0.62 : p.secondVertical * 0.62;
    this.add(15.0, (d) => d.packAt(d.pt(s * 3.6, -p.secondVertical * 3.0), 5, 0.9, 1.3, "pack", { speed: 0.8 }));
    this.add(17.2, (d) => d.lineSwarm(second, 6, 0.95, 0.46, 1.3, "second-swarm", 0.85));
    this.add(18.6, (d) => d.charger(second, 2, 0.8, false, "second-charger"));
    this.add(22.5, (d) => d.packAt(d.pt(-s * 4.2, p.secondVertical * 2.6), 6, 1.0, 1.2, "pack"));
    // staged wave A, a short relief, staged wave B, a short relief
    this.add(RHYTHM.stagedFrom, (d) => d.staged(p.staged, 1, true));
    this.add(RHYTHM.lullFrom, (d) => d.banner("BREATHE", "Three quiet seconds.", "lull"));
    this.add(RHYTHM.staged2From, (d) => d.staged(p.staged2, 1.15, true));
    this.add(RHYTHM.lull2From, (d) => {
      d.banner("BREATHE", "Grab the drop. The tide is next.", "lull");
      d.reliefDrop();
    });
    // intense: a tide of packs with one quick charger, the twin pair (which
    // gets both attack slots: the tide charger has burned out by then), then
    // one more staged pattern
    this.add(RHYTHM.intenseFrom, (d) => {
      d.banner("SWARM TIDE", "Fifteen seconds. Use every charger.", "big");
      d.pack(-0.24, 0.22, 9, 1.1, 1.2, "tide-a");
      d.pack(0.24, -0.22, 9, 1.1, 1.2, "tide-b");
      d.lineSwarm(p.intenseAngle, 5, 1.0, 0.5, 1.2, "tide-swarm");
      d.charger(p.intenseAngle, 1, 1.0, false, "tide-charger");
    });
    this.add(RHYTHM.intenseFrom + 5, (d) => d.pair(p.pairAngle, p.pairTurn, 1.2, true, "pair"));
    this.add(RHYTHM.intenseFrom + 11, (d) => d.staged(p.intenseStaged, 1.35, false));
  }

  private planCycle(i: number): void {
    const p = this.plan;
    const r = labRng(hashString(`orion-flightlab-${p.date}-cycle-${i}`));
    const t0 = RHYTHM.cyclesFrom + i * RHYTHM.cycleLength;
    const grow = 1 + 0.25 * (i + 1);
    const kind = STAGED_KINDS[(STAGED_KINDS.indexOf(p.staged) + 1 + i) % STAGED_KINDS.length];
    const ambush = Math.floor(r() * 8) * (Math.PI / 4) + (r() - 0.5) * 0.3;
    const fu = (r() < 0.5 ? -1 : 1) * (0.18 + r() * 0.16);
    const fv = (r() < 0.5 ? -1 : 1) * (0.12 + r() * 0.16);
    const pr = pairAngles(r);
    const n = Math.round(8 * grow);
    this.add(t0 + 3, (d) => d.pack(fu, fv, n, 1.1, 1.1, "pack"));
    // recurring late variety: a twin pair every other cycle, a lone ambush between
    if (i % 2 === 1) this.add(t0 + 4.5, (d) => d.pair(pr.angle, pr.turn, 1.1, i === 1, "pair"));
    else this.add(t0 + 5, (d) => d.charger(ambush, 2, 0.6, false, "ambush"));
    this.add(t0 + 7, (d) => d.pack(-fu, -fv, n, 1.1, 1.1, "pack"));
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

  /** A pack of engine spawn telegraphs at long/short-axis fractions (fu, fv). */
  pack(fu: number, fv: number, n: number, radius: number, warn: number, what: string, opts: PackOptions = {}): void {
    this.packAt(this.frac(fu, fv), n, radius, warn, what, opts);
  }

  /** A pack of engine spawn telegraphs around a field point (never on the pilot). */
  packAt(c: { x: number; y: number }, n: number, radius: number, warn: number, what: string, opts: PackOptions = {}): void {
    const w = this.world;
    const hw = w.viewW / 2 - 1.0;
    const hh = w.viewH / 2 - 1.0;
    const cx = Math.max(-hw, Math.min(hw, c.x));
    const cy = Math.max(-hh, Math.min(hh, c.y));
    const r = labRng(hashString(`${this.plan.seed}-${what}-${w.time.toFixed(2)}`));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + r() * 0.6;
      const d = radius * Math.sqrt(0.15 + 0.85 * r());
      this.telegraph(cx + Math.cos(a) * d, cy + Math.sin(a) * d, warn, opts);
    }
    this.log.push({ at: w.time, what, x: cx, y: cy });
  }

  /**
   * The bait line: `n` drones on the line from a charger's post (field angle
   * `angle` in the long-axis frame) toward the field centre, starting `start`
   * in front of the post, `gap` apart, with a small zigzag.
   */
  lineSwarm(angle: number, n: number, start: number, gap: number, warn: number, what: string, speed = 1): void {
    const w = this.world;
    const post = chargerPostAt(w, this.rot(angle));
    const len = Math.hypot(post.postX, post.postY) || 1;
    const ux = -post.postX / len;
    const uy = -post.postY / len;
    for (let i = 0; i < n; i++) {
      const along = Math.min(len - 1.2, start + gap * i);
      const zig = (i % 2 === 0 ? 1 : -1) * 0.14;
      this.telegraph(post.postX + ux * along - uy * zig, post.postY + uy * along + ux * zig, warn, {
        speed,
        minDist: RHYTHM.packMinDist,
      });
    }
    this.log.push({ at: w.time, what, x: post.postX, y: post.postY });
  }

  /** One engine telegraph, kept off the pilot: pushed out, else mirrored, else skipped. */
  private telegraph(x: number, y: number, warn: number, opts: PackOptions): void {
    const w = this.world;
    const hw = w.viewW / 2 - 0.8;
    const hh = w.viewH / 2 - 0.8;
    const min = opts.minDist ?? RHYTHM.packMinDist;
    const clampIn = (px: number, py: number): { x: number; y: number } => ({
      x: Math.max(-hw, Math.min(hw, px)),
      y: Math.max(-hh, Math.min(hh, py)),
    });
    const s = w.ship;
    let p = clampIn(x, y);
    let dx = p.x - s.x;
    let dy = p.y - s.y;
    let dist = Math.hypot(dx, dy);
    if (dist < min) {
      if (dist < 1e-3) {
        dx = -s.x || 1;
        dy = -s.y;
        dist = Math.hypot(dx, dy);
      }
      p = clampIn(s.x + (dx / dist) * min, s.y + (dy / dist) * min);
      if (Math.hypot(p.x - s.x, p.y - s.y) < min * 0.85) p = clampIn(s.x - (dx / dist) * min, s.y - (dy / dist) * min);
      if (Math.hypot(p.x - s.x, p.y - s.y) < min * 0.85) return; // no room: skip this one drone
    }
    const tg = { x: p.x, y: p.y, timer: warn, duration: warn };
    this.seenTelegraphs.add(tg);
    w.spawnTelegraphs.push(tg);
    if (opts.speed !== undefined && opts.speed !== 1) this.slow.push({ x: p.x, y: p.y, speed: opts.speed });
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
      const tg = { x, y, timer: warn, duration: warn };
      this.seenTelegraphs.add(tg);
      w.spawnTelegraphs.push(tg);
    }
    this.log.push({ at: w.time, what: "net-ring" });
  }

  /** One charger from long-axis frame angle `angle`. */
  charger(angle: number, dashes: number, warn: number, teach: boolean, what: string): void {
    const c = spawnCharger(this.host.chargers, this.world, { angle: this.rot(angle), dashes, warn, teach }, this.host.chargerStats);
    this.log.push({ at: this.world.time, what, x: c.postX, y: c.postY });
  }

  /**
   * The twin pair: two chargers from clearly different sides (100 to 145
   * degrees apart), each with a short bait line, the second arriving a beat
   * later. Both always spawn; the attack-slot rule only ever delays one.
   */
  pair(angle: number, turn: number, scale: number, announce: boolean, what: string): void {
    if (announce) this.banner("TWIN CHARGERS", "Two lines, one after the other. Sidestep twice.", "attack");
    const b = angle + turn;
    const n = Math.max(3, Math.round(4 * scale));
    this.lineSwarm(angle, n, 1.0, 0.5, 1.2, `${what}-swarm-a`);
    this.lineSwarm(b, n, 1.0, 0.5, 1.2, `${what}-swarm-b`);
    this.charger(angle, 1, 0.8, false, `${what}-a`);
    this.charger(b, 1, 1.5, false, `${what}-b`);
    this.host.events.push({ type: "pair", angleA: this.rot(angle), angleB: this.rot(b) });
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
      this.ring(Math.round(14 * scale), Math.min(4.2, Math.min(w.viewW, w.viewH) * 0.4), 1.5);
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
