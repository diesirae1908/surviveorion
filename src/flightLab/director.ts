import { DRONE, OPENING, PICKUPS, SHIP, SPAWNER, type PowerId } from "../config";
import { ambientSpawnRate } from "../enemies";
import { hashString } from "../math";
import {
  mutatorAmbientRateScale,
  mutatorExtraPowerIds,
  mutatorFormationsOnly,
  mutatorPickupHoldOne,
  mutatorPickupPairs,
  mutatorPowerWeights,
} from "../mutators";
import type { Drone, SpawnTelegraph, World } from "../types";
import { chargerPostAt, lockTimeAt, spawnCharger, type Charger, type ChargerStats } from "./charger";
import type { LabEvent, RhythmPhase } from "./events";
import { CHARGER, RHYTHM } from "./tuning";

/**
 * Rhythm director (Flight Lab 03): shapes the real engine run on SIM time.
 *
 *   0-10s   launch: a useful power beside the ship, light slow targets, a
 *           quarter of the engine's ambient and no formation, so a new pilot
 *           learns to steer in the open
 *   10-25s  learn the charger: a short line of drones lines up in front of
 *           the first red charger, which aims near 12 s, holds its first
 *           lock a full second and dashes once; a second charger from a new
 *           angle at 18 s, then a power drop to fly for
 *   25-45s  two lighter staged waves, each followed by a short relief
 *   45-60s  intense: the swarm tide with one quick charger and its bait
 *           line, then the day's third staged pattern
 *   60s+    cycles of pressure, a staged attack, relief; escalating, with
 *           the twin charger pair from 64.5 s and every other cycle
 *
 * After every landed dash the field breathes (no ambient pop, no next
 * windup for a moment), and the first minute's lab drones fly a little
 * slower; the course's own beats never move. Layout is written along the
 * field's long axis and short axis, so a portrait phone (10 x 16+) gets the
 * same script turned 90 degrees instead of packs squeezed onto the ship.
 * Every decision comes from the patrol date (lab RNG, never the engine's
 * seeded streams) and the clock, so all three runs and practice on one day
 * fly the same course and a new day varies it.
 *
 * Shared mode (the real Daily Patrol, `overdrive.dailyFlight`): every pilot
 * must get the same seeded script whatever they do, so
 *   - the director's own drones pop with no seeded draw (`unseeded`
 *     telegraphs: their count depends on where the pilot is), and one about
 *     to pop on the pilot is moved off first;
 *   - the breather after a dash runs on the course clock (windows planned
 *     from each charger beat), never on the moment a dash really landed,
 *     which depends on the pilot;
 *   - a zero-ambient day (formation, creature and Flood days) gets no
 *     director drones and no extra ambient, and the extra ambient scales
 *     with the day's ambient rate;
 *   - a formation-only day (`mutatorFormationsOnly`: GREAT WALL, YEAR OF THE
 *     SERPENT) gets its first formation at that day's own time, then nearly its
 *     own pace (`RHYTHM.ownFormationCurve`), since formations are its only
 *     drones, and its first serpent train flies straight in. The reliefs
 *     still hold that clock;
 *   - power placements (the opening orb, the 22.6 s drop, relief drops) only
 *     happen on a day whose drop table is the standard one, and their power
 *     and spot come from the date (`courseDrop`), never from what the pilot
 *     has banked or where the ship is.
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
  /** The first twin pair (64.5 s): first angle (long-axis frame) and the turn to the second. */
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

/**
 * The Daily flight's relief power number `n` (0 = the 42 s breather, then one
 * per relief drop): shield and shockwave in turn, the date picks which is first.
 */
export function courseReliefPower(date: string, n: number): PowerId {
  return (hashString(`orion-flight-relief-${date}`) + n) % 2 === 0 ? "shield" : "shockwave";
}

/**
 * Where the Daily flight's drop `key` lands, as long/short-axis fractions of
 * the field. Off the centre, well inside the walls, and only in the two
 * quadrants the tide and crossfire packs never use.
 */
export function courseDropSpot(date: string, key: string): { fu: number; fv: number } {
  const r = labRng(hashString(`orion-flight-drop-${date}-${key}`));
  const side = r() < 0.5 ? -1 : 1;
  return { fu: side * (0.08 + r() * 0.08), fv: side * (0.08 + r() * 0.12) };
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

/**
 * Staged pattern of cycle `i`: the rotation from the day's first pattern.
 * With `noRepeat` (the real Daily) it steps on once more when it would
 * repeat the pattern flown just before (the intense window's for cycle 0),
 * so the same attack never comes twice in a row. The offline lab keeps its
 * plain rotation.
 */
export function cycleStagedKind(p: DayPlan, i: number, noRepeat = false): StagedKind {
  const at = STAGED_KINDS.indexOf(p.staged) + 1 + i;
  const k = STAGED_KINDS[at % STAGED_KINDS.length];
  if (!noRepeat) return k;
  const prev = i === 0 ? p.intenseStaged : cycleStagedKind(p, i - 1, true);
  return k === prev ? STAGED_KINDS[(at + 1) % STAGED_KINDS.length] : k;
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

/** Piecewise linear lookup: flat before the first point, flat after the last. */
export function curveAt(curve: readonly (readonly [number, number])[], t: number): number {
  if (t <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    const [t1, v1] = curve[i];
    if (t <= t1) {
      const [t0, v0] = curve[i - 1];
      return v0 + (v1 - v0) * ((t - t0) / (t1 - t0));
    }
  }
  return curve[curve.length - 1][1];
}

/** Share of the engine's own ambient rate kept (1 = untouched). */
export function ambientScale(t: number): number {
  if (t < RHYTHM.learnFrom) return RHYTHM.launchAmbient;
  return curveAt(RHYTHM.ambientCurve, t);
}

/** Share of the engine's formation and evolution cadence kept (1 = untouched). */
export function formationScale(t: number): number {
  return curveAt(RHYTHM.formationCurve, t);
}

/** The same share on a formation-only day, where formations are the only drones. */
export function ownFormationScale(t: number): number {
  return t < RHYTHM.learnFrom ? 1 : curveAt(RHYTHM.ownFormationCurve, t);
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

export interface DirectorOptions {
  /** The real Daily Patrol: no seeded draws, no pilot-dependent spawner spending (see above). */
  shared?: boolean;
}

/** Closest a director drone may pop to the pilot in shared mode (world units, centre to centre). */
export const SHARED_POP_CLEARANCE = SHIP.radius + DRONE.radius + 0.9;

/**
 * True when the day's drop table is the standard one: no mutator weights,
 * extra powers, pairs or hold-one drops. Only then may the director place a
 * power itself (a monopower or pair day keeps exactly its own drops).
 */
export function standardDropDay(): boolean {
  return (
    Object.keys(mutatorPowerWeights()).length === 0 &&
    mutatorExtraPowerIds().length === 0 &&
    !mutatorPickupPairs() &&
    !mutatorPickupHoldOne()
  );
}

export class Director {
  readonly plan: DayPlan;
  readonly shared: boolean;
  /** Shared mode: clock windows (sim seconds) after each planned dash, see `breathing`. */
  readonly breathers: { from: number; to: number }[] = [];
  private beats: Beat[] = [];
  private cyclesPlanned = -1;
  /** Telegraphs whose drones pop slower (light targets, the bait line). */
  private slow: { x: number; y: number; speed: number }[] = [];
  /** Telegraphs already checked (the lab's own are added as they are placed). */
  private seenTelegraphs = new WeakSet<object>();
  /** Drones that already took their pace (each one exactly once). */
  private paced = new WeakSet<object>();
  /** The head of a formation-only day's first train, while it flies in; null once it has, undefined before. */
  private firstTrain: Drone | null | undefined = undefined;
  phase: RhythmPhase = "launch";
  /** Patterns started this flight, for the recap and tests. */
  readonly log: { at: number; what: string; x?: number; y?: number }[] = [];

  constructor(
    readonly host: DirectorHost,
    date: string,
    opts: DirectorOptions = {},
  ) {
    this.shared = opts.shared === true;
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
    if (this.shared) this.clearPops(dt);
    const t = w.time;
    // the first engine formation waits for the learn window (never dropped),
    // unless formations are all the day has
    const ownClock = this.formationsOnly;
    if (!ownClock && t < RHYTHM.firstFormationAt) {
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
    // formations and evolutions run on a slower clock through the first
    // minute (the clock alone: the course stays the same whatever the pilot does)
    const fk = formationScale(t);
    if (fk < 1) {
      w.formationTimer -= (1 - (ownClock ? ownFormationScale(t) : fk)) * dt;
      w.assemblyTimer += (1 - fk) * dt;
    }
    if (this.recovering) {
      // a breather after a dash: ambient pops wait, the course's own beats run on
      // (shared mode: on the course clock, so the spawner spends the same for everyone)
      w.sustainedSpawnCooldown = Math.max(w.sustainedSpawnCooldown, dt * 2);
      w.spawnAccumulator = Math.min(w.spawnAccumulator, 0.5);
      return;
    }
    // the engine adds its own rate this tick; hand back the share the
    // opening does not want (the engine's draws per spawn are unchanged)
    const keep = ambientScale(t);
    if (keep < 1) {
      w.spawnAccumulator -= (1 - keep) * ambientSpawnRate(w) * dt;
    }
    const extra = extraSpawnRate(t);
    if (extra > 0) w.spawnAccumulator += extra * (this.shared ? mutatorAmbientRateScale() : 1) * dt;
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

  /**
   * Room to recover right after a charger dash lands (no arrivals, wide
   * standoff). The lab reads the real landing; shared mode reads the course
   * clock (`breathing`), the same for every pilot.
   */
  get recovering(): boolean {
    if (this.shared) return this.breathing(this.world.time);
    return this.world.time - this.host.chargerStats.lastImpactAt < RHYTHM.recoverAfterDash;
  }

  /** Shared mode: `t` falls in a planned post-dash window. */
  breathing(t: number): boolean {
    return this.breathers.some((b) => t >= b.from && t < b.to);
  }

  /**
   * Shared mode: plan the breathers of a charger placed now, from the course
   * clock alone: arrival, the windup, its lock and a short dash per planned
   * dash, then RHYTHM.recoverAfterDash of quiet.
   */
  private planBreathers(warn: number, dashes: number, first: boolean): void {
    const t0 = this.world.time;
    let at = t0 + warn + CHARGER.enterTime + CHARGER.windupTime;
    for (let i = 0; i < dashes; i++) {
      at += lockTimeAt(at, first && i === 0) + 0.4;
      this.breathers.push({ from: at, to: at + RHYTHM.recoverAfterDash });
      at += CHARGER.recoverTime + CHARGER.windupTime;
    }
    const now = this.world.time;
    for (let i = this.breathers.length - 1; i >= 0; i--) if (this.breathers[i].to < now) this.breathers.splice(i, 1);
  }

  /** Shared mode on a zero-ambient day: the director places no drones of its own. */
  private get placesDrones(): boolean {
    return !this.shared || mutatorAmbientRateScale() > 0;
  }

  /** Shared mode on a day whose only drones are its formations. */
  private get formationsOnly(): boolean {
    return this.shared && mutatorFormationsOnly();
  }

  /**
   * A formation-only day's first serpent train. A train starts far outside the
   * view and wanders from its first step, so it could take 13 s to show up.
   * This one starts just outside the view on its own line to the pilot, and its head holds
   * that line until it is in view. Then it wanders like any other. No draw: the
   * engine already spent the train's own.
   */
  private bringFirstTrain(): void {
    const w = this.world;
    if (this.firstTrain === undefined) {
      if (!w.events.some((e) => e.type === "formation" && e.kind === "serpent")) return;
      const train = w.drones.filter((d) => d.formation === "serpent");
      this.firstTrain = train[0] ?? null;
      if (this.firstTrain) this.lineUpTrain(train);
    }
    const head = this.firstTrain;
    if (!head) return;
    const outside = Math.abs(head.x) >= w.viewW / 2 || Math.abs(head.y) >= w.viewH / 2;
    if (outside && head.alive && head.scriptMode) return;
    head.scriptWander = SPAWNER.formations.serpent.wander;
    this.firstTrain = null;
  }

  /**
   * Put a train that just spawned in single file on its line to the pilot, the
   * head RHYTHM.firstTrainApproach outside the view along it. A pilot beside the
   * wall it would come through gets it from across the field instead.
   */
  private lineUpTrain(train: Drone[]): void {
    const w = this.world;
    const s = w.ship;
    const head = train[0];
    const dist = Math.hypot(head.x - s.x, head.y - s.y) || 1;
    // how far from the pilot a line in direction (x, y) leaves the view
    const edge = (x: number, y: number): number =>
      Math.min(x === 0 ? Infinity : (Math.sign(x) * w.viewW / 2 - s.x) / x, y === 0 ? Infinity : (Math.sign(y) * w.viewH / 2 - s.y) / y);
    let ux = (head.x - s.x) / dist;
    let uy = (head.y - s.y) / dist;
    const off = Math.hypot(s.x, s.y);
    if (off > 0.5 && edge(ux, uy) + RHYTHM.firstTrainApproach < OPENING.telegraphMinDistance) {
      ux = -s.x / off;
      uy = -s.y / off;
    }
    const start = edge(ux, uy) + RHYTHM.firstTrainApproach;
    train.forEach((d, i) => {
      const at = start + SPAWNER.formations.serpent.spacing * i;
      d.x = d.prevX = s.x + ux * at;
      d.y = d.prevY = s.y + uy * at;
    });
    head.scriptDirX = -ux;
    head.scriptDirY = -uy;
    head.scriptWander = 0;
  }

  /**
   * Shared mode: a director drone that pops this tick never lands on the
   * pilot. It moves straight out to SHARED_POP_CLEARANCE (inside the field),
   * else it waits a quarter second and is checked again. No draw either way.
   */
  private clearPops(dt: number): void {
    const w = this.world;
    const s = w.ship;
    const hw = w.viewW / 2 - 0.8;
    const hh = w.viewH / 2 - 0.8;
    const min = SHARED_POP_CLEARANCE;
    for (const tg of w.spawnTelegraphs) {
      if (!tg.unseeded || tg.timer > dt + 1e-9) continue;
      const dx = tg.x - s.x;
      const dy = tg.y - s.y;
      const dist = Math.hypot(dx, dy);
      if (dist >= min) continue;
      const ux = dist > 1e-3 ? dx / dist : s.x > 0 ? -1 : 1;
      const uy = dist > 1e-3 ? dy / dist : 0;
      const nx = Math.max(-hw, Math.min(hw, s.x + ux * min));
      const ny = Math.max(-hh, Math.min(hh, s.y + uy * min));
      if (Math.hypot(nx - s.x, ny - s.y) >= min - 1e-6) {
        this.moveSlow(tg.x, tg.y, nx, ny);
        tg.x = nx;
        tg.y = ny;
      } else {
        tg.timer += 0.25;
      }
    }
  }

  /** Keep a slowed telegraph's pace entry on it when it moves. */
  private moveSlow(x: number, y: number, nx: number, ny: number): void {
    const e = this.slow.find((p) => p.x === x && p.y === y);
    if (e) {
      e.x = nx;
      e.y = ny;
    }
  }

  /** Engine telegraphs that appeared this tick, moved off the pilot in the opening. */
  private spaceEngineTelegraphs(): void {
    const w = this.world;
    const min = Math.max(Director.ambientStandoff(w.time), this.recovering ? RHYTHM.recoverStandoff : 0);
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
    if (this.firstTrain !== null && this.formationsOnly) this.bringFirstTrain();
    if (this.slow.length > 0) {
      for (const e of w.events) {
        if (e.type !== "droneSpawn") continue;
        const i = this.slow.findIndex((s) => s.x === e.x && s.y === e.y);
        if (i < 0) continue;
        // popped this tick and already moved once: its previous spot is the telegraph
        const d = w.drones.find((dr) => dr.alive && dr.prevX === e.x && dr.prevY === e.y);
        if (d) {
          d.speedMultiplier *= this.slow[i].speed;
          this.paced.add(d);
        }
        this.slow.splice(i, 1);
      }
    }
    // every other new drone (engine ambient, formations) takes the first
    // minute's pace once, when it first appears
    const pace = curveAt(RHYTHM.enginePaceCurve, w.time);
    for (const d of w.drones) {
      if (this.paced.has(d)) continue;
      this.paced.add(d);
      if (pace !== 1) d.speedMultiplier *= pace;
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
    const first = standardDropDay() ? w.pickups[0] : undefined;
    if (first) {
      const at = this.pt(-s * 1.9, 1.1);
      first.power = p.firstPower;
      first.x = at.x;
      first.y = at.y;
      first.vx = 0;
      first.vy = 0;
    }
    // light, slow targets far from the ship: room to learn the stick
    this.add(0.6, (d) => d.packAt(d.pt(-s * 5.4, -1.4), 3, 0.8, 1.3, "targets", { speed: 0.5, minDist: RHYTHM.openingMinDist }));
    this.add(4.2, (d) => d.packAt(d.pt(-s * 2.6, 3.6), 3, 0.6, 1.3, "targets", { speed: 0.5, minDist: RHYTHM.openingMinDist }));
    // the teaching moment: a short line of drones in front of the first
    // charger, so its dash clears them if the pilot keeps the line in between
    const teachAngle = (s > 0 ? 0 : Math.PI) + p.teachTilt;
    this.add(8.4, (d) => d.lineSwarm(teachAngle, 6, 0.95, 0.46, 1.3, "teach-swarm", 0.7));
    // one dash only: the second encounter waits its turn instead of stacking
    this.add(10.0, (d) => d.charger(teachAngle, 1, 0.9, d.host.teachHint, "teach-charger"));
    // learn: a second charger from a new angle, with its own line to bait
    const second = s > 0 ? Math.PI - p.secondVertical * 0.62 : p.secondVertical * 0.62;
    this.add(17.0, (d) => d.lineSwarm(second, 5, 0.95, 0.46, 1.3, "second-swarm", 0.75));
    this.add(18.0, (d) => d.charger(second, 1, 0.8, false, "second-charger"));
    // a power to fly for before the first staged wave (the pilot still has to reach it)
    this.add(22.6, (d) => {
      if (!standardDropDay()) return;
      const power: PowerId = p.firstPower === "shockwave" ? "pulse" : "shockwave";
      if (d.shared) d.courseDrop("learn", power);
      else d.powerDrop(power);
    });
    // staged wave A, a short relief, staged wave B, a short relief
    this.add(RHYTHM.stagedFrom, (d) => d.staged(p.staged, 0.7, true));
    this.add(RHYTHM.lullFrom, (d) => d.banner("BREATHE", "Three quiet seconds.", "lull"));
    this.add(RHYTHM.staged2From, (d) => d.staged(p.staged2, 0.8, true));
    this.add(RHYTHM.lull2From, (d) => {
      d.banner("BREATHE", "Grab the drop. The tide is next.", "lull");
      d.reliefDrop(0);
    });
    // intense: a tide of packs with one quick charger and its bait line, then
    // the day's third staged pattern; the twin pair opens the cycles at 60 s
    this.add(RHYTHM.intenseFrom, (d) => {
      d.banner("SWARM TIDE", "Fifteen seconds. Line up the charger.", "big");
      d.pack(-0.24, 0.22, 6, 1.1, 1.3, "tide-a", { speed: 0.9 });
      d.pack(0.24, -0.22, 6, 1.1, 1.3, "tide-b", { speed: 0.9 });
      d.lineSwarm(p.intenseAngle, 6, 1.0, 0.5, 1.2, "tide-swarm");
      d.charger(p.intenseAngle, 1, 1.0, false, "tide-charger");
    });
    this.add(RHYTHM.intenseFrom + 7, (d) => d.staged(p.intenseStaged, 0.9, false));
  }

  private planCycle(i: number): void {
    const p = this.plan;
    const r = labRng(hashString(`orion-flightlab-${p.date}-cycle-${i}`));
    const t0 = RHYTHM.cyclesFrom + i * RHYTHM.cycleLength;
    const grow = 0.9 + 0.25 * i;
    const kind = cycleStagedKind(p, i, this.shared);
    const ambush = Math.floor(r() * 8) * (Math.PI / 4) + (r() - 0.5) * 0.3;
    const fu = (r() < 0.5 ? -1 : 1) * (0.18 + r() * 0.16);
    const fv = (r() < 0.5 ? -1 : 1) * (0.12 + r() * 0.16);
    const pr = i === 0 ? { angle: p.pairAngle, turn: p.pairTurn } : pairAngles(r);
    const n = Math.round(8 * grow);
    this.add(t0 + 3, (d) => d.pack(fu, fv, n, 1.1, 1.1, "pack"));
    // recurring late variety: the twin pair opens the cycles and returns every
    // other cycle, a lone ambush in between
    if (i % 2 === 0) this.add(t0 + 4.5, (d) => d.pair(pr.angle, pr.turn, 1.1, i === 0, "pair"));
    else this.add(t0 + 5, (d) => d.charger(ambush, 2, 0.6, false, "ambush"));
    this.add(t0 + 7, (d) => d.pack(-fu, -fv, n, 1.1, 1.1, "pack"));
    this.add(t0 + RHYTHM.cycleStagedAt, (d) => d.staged(kind, grow, true));
    this.add(t0 + RHYTHM.cycleReliefAt, (d) => {
      d.banner("BREATHE", "Relief window.", "lull");
      if (i % 2 === 0) d.reliefDrop(1 + i / 2);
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
    if (!this.placesDrones) return;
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
    if (!this.placesDrones) return;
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

  /** A telegraph the director places (shared mode: it pops with no seeded draw). */
  private newTelegraph(x: number, y: number, warn: number): SpawnTelegraph {
    const tg: SpawnTelegraph = { x, y, timer: warn, duration: warn };
    if (this.shared) tg.unseeded = true;
    return tg;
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
    const tg = this.newTelegraph(p.x, p.y, warn);
    this.seenTelegraphs.add(tg);
    w.spawnTelegraphs.push(tg);
    // the first minute's lab drones fly a little slower unless a beat says otherwise
    const speed = opts.speed ?? curveAt(RHYTHM.labSpeedCurve, w.time);
    if (speed !== 1) this.slow.push({ x: p.x, y: p.y, speed });
  }

  /**
   * A ring of telegraphs around the ship (THE NET). `gap` leaves an open arc
   * (radians) facing the roomiest side of the field, so the escape is always
   * there to find: through the gap, or out along the charger's cut. Points
   * that would fall outside the field are dropped, never pushed back onto
   * the wall: for a pilot near a wall or a corner the wall itself closes that
   * side, and no drone can pop on top of the ship.
   */
  ring(n: number, radius: number, warn: number, gap = 0): void {
    if (!this.placesDrones) return;
    const w = this.world;
    const hw = w.viewW / 2 - 0.8;
    const hh = w.viewH / 2 - 0.8;
    const open = Math.atan2(-w.ship.y, -w.ship.x || 1);
    for (let i = 0; i < n; i++) {
      // gap: the first and last drone sit on the two edges of the open arc
      const a = gap > 0 && n > 1 ? open + gap / 2 + (i / (n - 1)) * (Math.PI * 2 - gap) : open + (i / n) * Math.PI * 2;
      const x = w.ship.x + Math.cos(a) * radius;
      const y = w.ship.y + Math.sin(a) * radius;
      if (Math.abs(x) > hw || Math.abs(y) > hh) continue;
      const tg = this.newTelegraph(x, y, warn);
      this.seenTelegraphs.add(tg);
      w.spawnTelegraphs.push(tg);
      const speed = curveAt(RHYTHM.labSpeedCurve, w.time);
      if (speed !== 1) this.slow.push({ x, y, speed });
    }
    this.log.push({ at: w.time, what: "net-ring" });
  }

  /** One charger from long-axis frame angle `angle`. */
  charger(angle: number, dashes: number, warn: number, teach: boolean, what: string): void {
    if (this.shared) this.planBreathers(warn, dashes, this.host.chargerStats.seen === 0);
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
    // the first minute's lighter waves ask one dash less of each charger
    const dashes = (k: number): number => (scale < 1 ? Math.max(1, k - 1) : k);
    if (kind === "crossfire") {
      if (announce) this.banner("CROSSFIRE", "Two chargers. Make each one clear a swarm.", "attack");
      this.pack(-0.22, 0.1, Math.round(7 * scale), 1.0, 1.2, "crossfire-left");
      this.pack(0.22, -0.1, Math.round(7 * scale), 1.0, 1.2, "crossfire-right");
      this.charger(Math.PI, dashes(2), 1.2, false, "crossfire-charger-left");
      this.charger(0, dashes(2), 2.1, false, "crossfire-charger-right");
    } else if (kind === "net") {
      if (announce) this.banner("THE NET", "A ring closes. Let the charger cut you out.", "attack");
      // the first minute's net leaves a wide door; later nets close it down
      const gap = scale < 1 ? 1.4 : Math.max(0.6, 1.2 - 0.2 * scale);
      this.ring(Math.round(14 * scale), Math.min(4.2, Math.min(w.viewW, w.viewH) * 0.4), 1.5, gap);
      this.charger(p.secondVertical > 0 ? -Math.PI / 2 : Math.PI / 2, dashes(2), 1.6, false, "net-charger");
    } else {
      if (announce) this.banner("STAMPEDE", "Three packs, one charger behind them.", "attack");
      const s = -p.side;
      this.pack(s * 0.28, -0.28, Math.round(7 * scale), 0.9, 1.1, "stampede-a");
      this.pack(s * 0.28, 0, Math.round(7 * scale), 0.9, 1.1, "stampede-b");
      this.pack(s * 0.28, 0.28, Math.round(7 * scale), 0.9, 1.1, "stampede-c");
      this.charger(s > 0 ? 0 : Math.PI, dashes(3), 1.4, false, "stampede-charger");
    }
    this.log.push({ at: w.time, what: `staged-${kind}` });
  }

  /**
   * A power orb toward the field centre, a few units from the pilot: worth
   * flying for, never under the ship. No seeded draws.
   */
  powerDrop(power: PowerId): void {
    const w = this.world;
    const hw = w.viewW / 2 - PICKUPS.edgeInset;
    const hh = w.viewH / 2 - PICKUPS.edgeInset;
    const toCx = -w.ship.x;
    const toCy = -w.ship.y;
    const len = Math.hypot(toCx, toCy);
    const ux = len > 0.5 ? toCx / len : 1;
    const uy = len > 0.5 ? toCy / len : 0;
    const x = Math.max(-hw, Math.min(hw, w.ship.x + ux * 3));
    const y = Math.max(-hh, Math.min(hh, w.ship.y + uy * 3));
    w.pickups.push({ x, y, power, age: 0, vx: 0, vy: 0 });
    this.host.events.push({ type: "reliefDrop", x, y });
    this.log.push({ at: w.time, what: "power" });
  }

  /**
   * Shared mode: the same power on the same spot for every pilot of the day.
   * It holds still and never expires, so any ship can fly to it. No seeded draws.
   */
  courseDrop(key: string, power: PowerId): void {
    const w = this.world;
    const hw = w.viewW / 2 - PICKUPS.edgeInset;
    const hh = w.viewH / 2 - PICKUPS.edgeInset;
    const spot = courseDropSpot(this.plan.date, key);
    const at = this.frac(spot.fu, spot.fv);
    const x = Math.max(-hw, Math.min(hw, at.x));
    const y = Math.max(-hh, Math.min(hh, at.y));
    w.pickups.push({ x, y, power, age: 0, vx: 0, vy: 0 });
    this.host.events.push({ type: "reliefDrop", x, y, power });
    this.log.push({ at: w.time, what: key === "learn" ? "power" : "relief", x, y });
  }

  /**
   * Relief drop number `n`. The lab: a shield (or a shockwave if one is
   * banked) near the ship. Shared mode: the day's own. No seeded draws.
   */
  reliefDrop(n: number): void {
    if (!standardDropDay()) return;
    if (this.shared) return this.courseDrop(`relief-${n}`, courseReliefPower(this.plan.date, n));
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
