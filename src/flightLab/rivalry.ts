import type { LabEvent } from "./events";
import { FOCUS, LAB_KEY_PREFIX, LAB_STORAGE_KEY, RIVAL } from "./tuning";

/**
 * Personal rivalry, isolated by patrol day and by a lab-only storage key.
 * Nothing here is ever sent anywhere, and nothing is invented: every cue
 * compares against a flight this device actually flew today.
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

export interface DayRecords {
  date: string;
  flights: FlightRecord[];
  /** Pilot already baited a charger for 3+ kills: the hint can rest. */
  taught: boolean;
}

interface StoreShape {
  v: 1;
  days: Record<string, DayRecords>;
}

/** Minimal Storage surface (window.localStorage or a test double). */
export interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Best-effort storage: lab keys only, memory fallback when storage is missing or refuses. */
export class LabStore {
  private mem = new Map<string, string>();

  constructor(private kv: KeyValue | null) {}

  get(key: string): string | null {
    if (!key.startsWith(LAB_KEY_PREFIX)) return null;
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

  set(key: string, value: string): void {
    if (!key.startsWith(LAB_KEY_PREFIX)) return;
    this.mem.set(key, value);
    if (!this.kv) return;
    try {
      this.kv.setItem(key, value);
    } catch {
      // quota or privacy mode: memory keeps this session going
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

function readShape(store: LabStore): StoreShape {
  try {
    const raw = store.get(LAB_STORAGE_KEY);
    if (raw) {
      const j = JSON.parse(raw) as StoreShape;
      if (j && j.v === 1 && j.days && typeof j.days === "object") return j;
    }
  } catch {
    // unreadable: start clean
  }
  return { v: 1, days: {} };
}

function validFlight(f: unknown): f is FlightRecord {
  const o = f as FlightRecord;
  return !!o && typeof o.time === "number" && Number.isFinite(o.time) && typeof o.score === "number" && Array.isArray(o.splits);
}

export function loadDay(store: LabStore, date: string): DayRecords {
  const day = readShape(store).days[date];
  if (!day || !Array.isArray(day.flights)) return { date, flights: [], taught: false };
  return { date, flights: day.flights.filter(validFlight), taught: day.taught === true };
}

export function saveDay(store: LabStore, day: DayRecords): void {
  const shape = readShape(store);
  shape.days[day.date] = { date: day.date, flights: day.flights.slice(-RIVAL.maxFlights), taught: day.taught };
  const keep = Object.keys(shape.days).sort().slice(-RIVAL.maxDays);
  const days: Record<string, DayRecords> = {};
  for (const k of keep) days[k] = shape.days[k];
  store.set(LAB_STORAGE_KEY, JSON.stringify({ v: 1, days }));
}

export function bestTime(day: DayRecords): number {
  return day.flights.reduce((m, f) => Math.max(m, f.time), 0);
}

export function bestScore(day: DayRecords): number {
  return day.flights.reduce((m, f) => Math.max(m, f.score), 0);
}

export function lastFlight(day: DayRecords): FlightRecord | null {
  return day.flights.length > 0 ? day.flights[day.flights.length - 1] : null;
}

/** Most recent prior flight that reached split `k` (1 = 30 s). */
export function comparableFor(day: DayRecords, k: number): FlightRecord | null {
  for (let i = day.flights.length - 1; i >= 0; i--) {
    if (day.flights[i].splits.length >= k) return day.flights[i];
  }
  return null;
}

/** Seconds of warning before reaching a prior time `at`. */
export function cueLead(at: number): number {
  return Math.max(RIVAL.leadMin, Math.min(RIVAL.leadMax, at * RIVAL.leadFraction));
}

/**
 * Live comparison for one flight against the records as they stood at
 * launch (the flight in progress never compares against itself).
 */
export class RivalTracker {
  readonly splits: number[] = [];
  readonly prevBestTime: number;
  readonly prevBestScore: number;
  readonly lastTime: number;
  private cued = { last: false, best: false };
  private passed = { last: false, best: false };
  newBestTime = false;
  /** Latest split delta shown, for the HUD (null = none to show). */
  lastSplit: { at: number; delta: number } | null = null;

  constructor(readonly day: DayRecords) {
    this.prevBestTime = bestTime(day);
    this.prevBestScore = bestScore(day);
    this.lastTime = lastFlight(day)?.time ?? 0;
  }

  /** Marker to draw now: the next prior time still ahead, if any. */
  target(now: number): { kind: "last" | "best"; at: number } | null {
    const opts: { kind: "last" | "best"; at: number }[] = [];
    if (this.prevBestTime > 0 && now < this.prevBestTime) opts.push({ kind: "best", at: this.prevBestTime });
    if (this.lastTime > 0 && now < this.lastTime && this.lastTime < this.prevBestTime) opts.push({ kind: "last", at: this.lastTime });
    opts.sort((a, b) => a.at - b.at);
    return opts[0] ?? null;
  }

  step(now: number, score: number, alive: boolean, events: LabEvent[]): void {
    if (!alive) return;
    const k = this.splits.length + 1;
    if (now >= k * RIVAL.splitEvery) {
      this.splits.push(Math.round(score));
      const cmp = comparableFor(this.day, k);
      if (cmp) {
        const delta = Math.round(score) - cmp.splits[k - 1];
        this.lastSplit = { at: k * RIVAL.splitEvery, delta };
        events.push({ type: "split", at: k * RIVAL.splitEvery, delta });
      }
    }
    const best = this.prevBestTime;
    const last = this.lastTime;
    // "last" only matters when it is a different, earlier mark than the best
    const lastDistinct = last > 0 && last < best;
    if (lastDistinct && !this.cued.last && now >= last - cueLead(last) && now < last) {
      this.cued.last = true;
      events.push({ type: "rivalCue", kind: "last", at: last });
    }
    if (lastDistinct && !this.passed.last && now > last) {
      this.passed.last = true;
      events.push({ type: "rivalPassed", kind: "last", at: last });
    }
    if (best > 0 && !this.cued.best && now >= best - cueLead(best) && now < best) {
      this.cued.best = true;
      events.push({ type: "rivalCue", kind: "best", at: best });
    }
    if (best > 0 && !this.passed.best && now > best) {
      this.passed.best = true;
      this.newBestTime = true;
      events.push({ type: "rivalPassed", kind: "best", at: best });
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
  newBestTime: boolean;
  /** Today's best survival before this flight (0 = none). */
  prevBestTime: number;
  /** Delta at the last split shared with a prior flight, if any. */
  lastSplit: { at: number; delta: number } | null;
}

export const fmtTime = (s: number): string => {
  const t = Math.max(0, Math.floor(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};

/** Next 30 s mark after `t`. */
export function nextMark(t: number): number {
  return (Math.floor(t / RIVAL.splitEvery) + 1) * RIVAL.splitEvery;
}

/** One truthful, actionable line for the recap. Every branch reads a real stat. */
export function takeaway(s: RecapStats): string {
  if (s.diedToCharger) return "The charger only goes where its line points. Sidestep the moment the line turns solid.";
  if (s.newBestTime) return `New best today at ${fmtTime(s.time)}. Next mark: ${fmtTime(nextMark(s.time))}.`;
  if (s.chargerDashes > 0 && s.baitKills === 0) return "Lure the red charger through a swarm: its dash kills everything on the line.";
  if (s.time < 12) return "Early drones are slow. Drift into open lanes instead of racing, and grab the first power.";
  if (s.focus === 0) {
    return s.bestStreak > 0
      ? `Best near-miss streak: ${s.bestStreak} of ${FOCUS.needed}. Shave a second, different drone within ${FOCUS.window} seconds for FOCUS.`
      : `Shave past two different drones within ${FOCUS.window} seconds to trigger FOCUS: the swarm slows to a crawl.`;
  }
  if (s.lastSplit && s.lastSplit.delta < 0) {
    return `You were ${Math.abs(s.lastSplit.delta).toLocaleString()} behind your last flight at ${fmtTime(s.lastSplit.at)}. Bait more charger kills early.`;
  }
  if (s.prevBestTime > 0 && s.time < s.prevBestTime) {
    return `${fmtTime(s.prevBestTime - s.time)} short of today's best. The charger is your biggest scorer: ${s.bestBait} in one dash so far.`;
  }
  return `Best chain ${s.maxChain}. Every 5 kills inside 2 seconds pays a chain bonus.`;
}
