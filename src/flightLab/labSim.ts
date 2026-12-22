import { FIXED_DT } from "../config";
import { rulesFromDefaults } from "../flags";
import { createWorld } from "../gameState";
import type { InputState } from "../input";
import { hashString, setRunSeed } from "../math";
import type { World } from "../types";
import type { Charger, ChargerStats } from "./charger";
import { labRng, type Director } from "./director";
import type { LabEvent } from "./events";
import { FlightLayer } from "./flightLayer";
import type { FocusState } from "./focus";
import { RivalTracker, type DayRecords, type FlightRecord, type RecapStats } from "./rivalry";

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
 * One unranked Flight Lab flight: the real engine World plus the shared
 * flight layer (flightLayer.ts, also flown by the real Daily Patrol) and the
 * lab's own rivalry. `step` is the only way time moves, at the engine's
 * fixed step.
 */
export class LabRun {
  readonly world: World;
  readonly layer: FlightLayer;
  readonly rival: RivalTracker;

  /** This flight's seeded stand-in for Math.random inside sim calls. */
  private readonly simRandom: () => number;

  constructor(readonly opts: LabRunOptions) {
    setRunSeed(labSeed(opts.date));
    this.simRandom = labRng(labSimSeed(opts.date));
    // `daily: true` is the engine's patrol-script mode (the live front door
    // flies it): pickups and mines follow the seeded day script instead of
    // pilot-dependent refills, so every retry on a patrol day gets the same
    // drops and formations. No mutator is ever activated here, and nothing
    // ranked, stored or submitted is derived from this flag.
    this.world = withSimRandom(this.simRandom, () =>
      createWorld(opts.viewW, opts.viewH, opts.sandbox === true, 0, "classic", true, false, labRules()),
    );
    this.layer = withSimRandom(
      this.simRandom,
      () =>
        new FlightLayer(this.world, {
          date: opts.date,
          teachHint: opts.teachHint ?? !opts.records.taught,
          sandbox: opts.sandbox === true,
        }),
    );
    this.rival = new RivalTracker(opts.records, { practice: opts.practice === true });
  }

  get chargers(): Charger[] {
    return this.layer.chargers;
  }
  get chargerStats(): ChargerStats {
    return this.layer.chargerStats;
  }
  get focus(): FocusState {
    return this.layer.focus;
  }
  get events(): LabEvent[] {
    return this.layer.events;
  }
  get director(): Director | null {
    return this.layer.director;
  }
  get teachHint(): boolean {
    return this.layer.teachHint;
  }
  get maxChain(): number {
    return this.layer.maxChain;
  }
  /** The current (or last) Ram shell: its real full length and the hits it landed. */
  get ram(): { full: number; hits: number } {
    return this.layer.ram;
  }

  /** Current hostile movement scale (FOCUS). */
  get hostileScale(): number {
    return this.layer.hostileScale;
  }

  /** Seconds of Ram left (the engine's own Starshell timer; 0 when down). */
  get ramLeft(): number {
    return this.layer.ramLeft;
  }

  step(input: InputState, dt: number = FIXED_DT): void {
    const w = this.world;
    withSimRandom(this.simRandom, () =>
      this.layer.step(input, dt, () => this.rival.step(w.time, w.score, w.phase === "playing", this.layer.events)),
    );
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
