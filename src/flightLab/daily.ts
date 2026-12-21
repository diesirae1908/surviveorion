import { formatPatrolShort, nextPatrolMidnight } from "../patrolDate";
import type { DayRecords, FlightRecord, LabStore } from "./rivalry";
import { DAILY, LAB_DAILY_KEY, LAB_PROBE_KEY, RIVAL } from "./tuning";

/**
 * Flight Lab local Daily (04): three scored launches per patrol date (Pacific
 * midnight, the game's own patrolDateStr), best score wins regardless of
 * survival time. Offline, on this device only, under one v4 key. It is not
 * Orion's ranked Daily Patrol and claims no rank, and offline storage is not
 * tamper-proof.
 *
 * A launch is debited the moment it takes off and stays debited through a
 * reload, a quit or a restart. Each launch gets a stable id; its result can
 * only attach to that id while it is still in flight, so a repeated or stale
 * finish never writes twice and never replaces a stored result. Every read
 * and write re-reads storage first, and merges what this page itself wrote
 * (the session copy) so a refused or full storage can never hand back an
 * older count and allow a fourth launch.
 */
export type AttemptStatus = "flying" | "done" | "forfeit";

export interface Attempt {
  id: string;
  /** Slot number, 1..DAILY.attempts. */
  n: number;
  status: AttemptStatus;
  /** Wall clock at takeoff (ms). */
  launchedAt: number;
  endedAt?: number;
  result?: FlightRecord;
}

export interface DailyDay {
  date: string;
  attempts: Attempt[];
  taught: boolean;
}

interface Shape {
  v: 3;
  days: Record<string, DailyDay>;
}

const RANK: Record<AttemptStatus, number> = { flying: 0, done: 1, forfeit: 1 };

function validAttempt(a: unknown): a is Attempt {
  const o = a as Attempt;
  if (!o || typeof o.id !== "string" || typeof o.n !== "number" || typeof o.launchedAt !== "number") return false;
  if (o.status !== "flying" && o.status !== "done" && o.status !== "forfeit") return false;
  if (o.status === "done") {
    const r = o.result;
    if (!r || typeof r.score !== "number" || !Number.isFinite(r.score) || typeof r.time !== "number" || !Array.isArray(r.splits)) return false;
  }
  return true;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** Launch order: takeoff time, then id (a stable tiebreak across tabs). */
const byLaunch = (a: Attempt, b: Attempt): number => a.launchedAt - b.launchedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Union of two views of one day: every attempt once, the further-along status wins. */
export function mergeDays(a: DailyDay | null, b: DailyDay | null, date: string): DailyDay {
  const byId = new Map<string, Attempt>();
  for (const src of [a, b]) {
    if (!src) continue;
    for (const at of src.attempts) {
      const have = byId.get(at.id);
      if (!have || RANK[at.status] > RANK[have.status]) byId.set(at.id, clone(at));
    }
  }
  const attempts = [...byId.values()].sort(byLaunch);
  return { date, attempts, taught: (a?.taught ?? false) || (b?.taught ?? false) };
}

/** The attempts that count: the first DAILY.attempts launches of the date. */
export function counted(day: DailyDay): Attempt[] {
  return [...day.attempts].sort(byLaunch).slice(0, DAILY.attempts);
}

/** Launches left today. */
export function launchesLeft(day: DailyDay): number {
  return Math.max(0, DAILY.attempts - counted(day).length);
}

/** The winning run: highest finished score, the earlier run on a tie. */
export function winningRun(day: DailyDay): Attempt | null {
  let best: Attempt | null = null;
  for (const a of counted(day)) {
    if (a.status !== "done" || !a.result) continue;
    if (!best || a.result.score > best.result!.score) best = a;
  }
  return best;
}

export function bestDailyScore(day: DailyDay): number {
  return winningRun(day)?.result?.score ?? 0;
}

/** What a flight compares against: finished scored runs of its date, in slot order. */
export function recordsFor(day: DailyDay, exceptId?: string): DayRecords {
  const flights = counted(day)
    .filter((a) => a.status === "done" && a.result && a.id !== exceptId)
    .map((a) => a.result!);
  return { date: day.date, flights, taught: day.taught };
}

export type LaunchResult = { ok: true; attempt: Attempt; day: DailyDay } | { ok: false; reason: "full"; day: DailyDay };
export type FinishResult = { applied: boolean; day: DailyDay };

let idSeq = 0;

export class DailyBook {
  /** Everything this page wrote, by date: merged into every read. */
  private session = new Map<string, DailyDay>();
  /** False once the browser refused a write: the Daily lives in this page only. */
  persistent: boolean;

  constructor(
    private store: LabStore,
    private now: () => number = () => Date.now(),
  ) {
    this.persistent = store.set(LAB_PROBE_KEY, "1");
  }

  private readShape(): Shape {
    try {
      const raw = this.store.get(LAB_DAILY_KEY);
      if (raw) {
        const j = JSON.parse(raw) as Shape;
        if (j && j.v === 3 && j.days && typeof j.days === "object") return j;
      }
    } catch {
      // unreadable: start clean (the session copy still holds this page's work)
    }
    return { v: 3, days: {} };
  }

  private storedDay(shape: Shape, date: string): DailyDay | null {
    const d = shape.days[date];
    if (!d || !Array.isArray(d.attempts)) return null;
    return { date, attempts: d.attempts.filter(validAttempt), taught: d.taught === true };
  }

  /** Fresh view of `date`: storage as it is now, plus this page's own writes. */
  read(date: string): DailyDay {
    return mergeDays(this.storedDay(this.readShape(), date), this.session.get(date) ?? null, date);
  }

  private write(day: DailyDay): void {
    this.session.set(day.date, clone(day));
    const shape = this.readShape();
    shape.days[day.date] = mergeDays(this.storedDay(shape, day.date), day, day.date);
    const keep = Object.keys(shape.days).sort().slice(-RIVAL.maxDays);
    const days: Record<string, DailyDay> = {};
    for (const k of keep) days[k] = shape.days[k];
    const json = JSON.stringify({ v: 3, days });
    const ok = this.store.set(LAB_DAILY_KEY, json);
    if (!ok) this.persistent = false;
  }

  /**
   * Debit one launch for `date` on takeoff. Refused when the date's three
   * launches are already counted (re-read first: another tab may have flown).
   */
  launch(date: string): LaunchResult {
    const day = this.read(date);
    const used = counted(day);
    if (used.length >= DAILY.attempts) return { ok: false, reason: "full", day };
    const t = Math.max(this.now(), ...day.attempts.map((a) => a.launchedAt + 1));
    const attempt: Attempt = {
      id: `${date}.${used.length + 1}.${t.toString(36)}.${(idSeq++).toString(36)}`,
      n: used.length + 1,
      status: "flying",
      launchedAt: t,
    };
    day.attempts.push(attempt);
    this.write(day);
    const after = this.read(date);
    if (!counted(after).some((a) => a.id === attempt.id)) return { ok: false, reason: "full", day: after };
    return { ok: true, attempt: clone(attempt), day: after };
  }

  /** Attach a finished flight to its own slot. Applied only while that slot is still in flight. */
  finish(date: string, id: string, record: FlightRecord, taught = false): FinishResult {
    return this.close(date, id, "done", record, taught);
  }

  /** Deliberate forfeit: the slot stays used and carries no score. */
  forfeit(date: string, id: string): FinishResult {
    return this.close(date, id, "forfeit");
  }

  private close(date: string, id: string, status: "done" | "forfeit", record?: FlightRecord, taught = false): FinishResult {
    const day = this.read(date);
    const a = day.attempts.find((x) => x.id === id);
    if (!a || a.status !== "flying" || !counted(day).some((x) => x.id === id)) return { applied: false, day };
    a.status = status;
    a.endedAt = this.now();
    if (record) a.result = clone(record);
    if (taught) day.taught = true;
    this.write(day);
    return { applied: true, day: this.read(date) };
  }
}

/** "Dec 21" for a patrol date. */
export const dayLabel = (date: string): string => formatPatrolShort(date);

/** "5h 12m" (or "12m", "under a minute") until the next Pacific midnight. */
export function resetIn(nowMs: number): string {
  const ms = Math.max(0, nextPatrolMidnight(new Date(nowMs)).getTime() - nowMs);
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return "under a minute";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}
