import type { LabEvent } from "./events";
import { FOCUS, LAB_V4_PREFIX, RIVAL } from "./tuning";

/**
 * Personal rivalry for the local Daily, score first. Nothing here is ever sent
 * anywhere, and nothing is invented: every cue compares against a scored run
 * this device actually flew on this patrol date.
 */
export interface FlightRecord {
  /** Survival seconds. */
  time: number;
  score: number;
  kills: number;
  grazes: number;
  /** Score at each 30 s mark the flight reached. */
  splits: number[];
  focus: number;
  baitKills: number;
  /** Wall-clock end time (ms), for ordering only. */
  at: number;
}

/** The scored runs a flight compares against (finished Daily runs of its date). */
export interface DayRecords {
  date: string;
  flights: FlightRecord[];
  /** Pilot already baited a charger for 3+ kills: the hint can rest. */
  taught: boolean;
}

/** Minimal Storage surface (window.localStorage or a test double). */
export interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * Best-effort storage for Flight Lab 04 keys only (`orion.flightlab.v4.`).
 * `set` reports whether the browser kept the value; a refused or full storage
 * keeps it in memory for this page and answers false.
 */
export class LabStore {
  private mem = new Map<string, string>();

  constructor(private kv: KeyValue | null) {}

  static allowed(key: string): boolean {
    return key.startsWith(LAB_V4_PREFIX);
  }

  get(key: string): string | null {
    if (!LabStore.allowed(key)) return null;
    if (this.kv) {
      try {
        const v = this.kv.getItem(key);
        if (v !== null) return v;
      } catch {
        // storage refused: fall back to memory
      }
    }
    return this.mem.get(key) ?? null;
  }

  /** True when the browser's storage accepted the value (memory always keeps it). */
  set(key: string, value: string): boolean {
    if (!LabStore.allowed(key)) return false;
    this.mem.set(key, value);
    if (!this.kv) return false;
    try {
      this.kv.setItem(key, value);
      return true;
    } catch {
      // quota, privacy mode or the page sandbox: memory keeps this session going
      return false;
    }
  }
}

/** Default lab storage: the browser's, if it exists and answers. */
export function defaultLabStore(): LabStore {
  let kv: KeyValue | null = null;
  try {
    if (typeof localStorage !== "undefined") kv = localStorage;
  } catch {
    kv = null;
  }
  return new LabStore(kv);
}

export function bestScore(day: DayRecords): number {
  return day.flights.reduce((m, f) => Math.max(m, f.score), 0);
}

/** The highest-scoring run (the earliest one on a tie), or null. */
export function bestFlight(day: DayRecords): FlightRecord | null {
  let best: FlightRecord | null = null;
  for (const f of day.flights) if (!best || f.score > best.score) best = f;
  return best;
}

/** One split against the best run: score at a 30 s mark both runs reached. */
export interface SplitDelta {
  at: number;
  score: number;
  delta: number;
}

/**
 * Live comparison for one flight against the scored runs as they stood at
 * launch (the flight in progress never compares against itself). Practice
 * compares too, but can never claim a best.
 */
export class RivalTracker {
  readonly splits: number[] = [];
  readonly prevBestScore: number;
  /** The best run's splits (targets where comparable). */
  readonly bestSplits: number[];
  readonly practice: boolean;
  /** Every split shared with the best run, in order. */
  readonly vsBest: SplitDelta[] = [];
  private cued = false;
  private passed = false;
  /** This flight's score passed a real earlier best (Daily runs only). */
  newBest = false;
  /** Practice passed the Daily best (never stored, never a best). */
  aboveInPractice = false;

  constructor(
    readonly day: DayRecords,
    opts: { practice?: boolean } = {},
  ) {
    this.practice = opts.practice === true;
    this.prevBestScore = bestScore(day);
    this.bestSplits = [...(bestFlight(day)?.splits ?? [])];
  }

  /** Score target to show now (today's best while it is still ahead), or null. */
  target(score: number): { best: number; k: number } | null {
    const best = this.prevBestScore;
    if (best <= 0 || score >= best) return null;
    const k = score / best;
    return k >= RIVAL.cueAt ? { best, k } : null;
  }

  /** Next split target from the best run, if that run reached it. */
  nextSplitTarget(): number | null {
    const k = this.splits.length;
    return k < this.bestSplits.length ? this.bestSplits[k] : null;
  }

  step(now: number, score: number, alive: boolean, events: LabEvent[]): void {
    if (!alive) return;
    const s = Math.round(score);
    const k = this.splits.length + 1;
    if (now >= k * RIVAL.splitEvery) {
      this.splits.push(s);
      if (this.bestSplits.length >= k) {
        const delta = s - this.bestSplits[k - 1];
        this.vsBest.push({ at: k * RIVAL.splitEvery, score: s, delta });
        events.push({ type: "split", at: k * RIVAL.splitEvery, delta });
      }
    }
    const best = this.prevBestScore;
    if (best <= 0) return;
    if (!this.cued && s >= best * RIVAL.cueAt && s < best) {
      this.cued = true;
      events.push({ type: "rivalCue", best });
    }
    if (!this.passed && s > best) {
      this.passed = true;
      if (this.practice) this.aboveInPractice = true;
      else this.newBest = true;
      events.push({ type: "rivalPassed", best, practice: this.practice });
    }
  }
}

export interface RecapStats {
  time: number;
  score: number;
  kills: number;
  grazes: number;
  maxChain: number;
  focus: number;
  bestStreak: number;
  baitKills: number;
  bestBait: number;
  chargersSeen: number;
  chargerDashes: number;
  diedToCharger: boolean;
  /** Passed a real earlier Daily best in flight (practice never sets it). */
  newBest: boolean;
  practice: boolean;
  /** Today's best Daily score before this flight (0 = none). */
  prevBestScore: number;
  /** Splits against the best run, where both reached the mark. */
  vsBest: SplitDelta[];
}

export const fmtTime = (s: number): string => {
  const t = Math.max(0, Math.floor(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};

export const fmtPts = (n: number): string => Math.round(n).toLocaleString("en-US");

/** One truthful, actionable line for the recap. Every branch reads a real stat. */
export function takeaway(s: RecapStats): string {
  if (s.diedToCharger) return "The charger only goes where its line points. Sidestep the moment the line turns solid.";
  if (s.newBest && s.prevBestScore > 0) {
    return `New best by ${fmtPts(s.score - s.prevBestScore)}. Bait earlier and the multiplier carries further.`;
  }
  if (s.chargerDashes > 0 && s.baitKills === 0) return "Stand behind a swarm when the charger aims: its dash clears the whole line for points.";
  if (s.time < 12) return "Early drones are slow. Drift into open lanes, grab the first power, wait for the charger at 12 s.";
  const behind = [...s.vsBest].reverse().find((v) => v.delta < 0);
  if (behind) {
    return `${fmtPts(-behind.delta)} behind your best run at ${fmtTime(behind.at)}. Line up a charger before that mark.`;
  }
  if (s.focus === 0) {
    return s.bestStreak > 0
      ? `Close passes: ${s.bestStreak} of ${FOCUS.needed}. Pass close to a second, different drone within ${FOCUS.window} s for FOCUS.`
      : `Fly close past two different drones within ${FOCUS.window} s, without touching them: the swarm slows for ${FOCUS.duration} s.`;
  }
  if (s.bestBait < 5) return `Best charger dash: ${s.bestBait} kills. A longer line behind you pays more, if you sidestep in time.`;
  return `Best chain ${s.maxChain}. Every 5 kills inside 2 seconds pays a chain bonus.`;
}
