// The day report on PATROL COMPLETE (ui.lobby `dayReport`, website only). Pure apart from one
// small storage record, so every rule here runs in node (scripts/test-day-report.ts).
//
// What it may say, and from what:
// - The best of the day and its run number come from the pilot's own day record (`pilotDay`).
//   Attempt 0 means the run is not known: no "Run N" then.
// - Longest flight and FOCUS come only from this device's measurements of finished ranked flights
//   on that patrol, for that same day owner, and only when they cover every attempt of the day and
//   agree with its best. Anything less shows nothing: a missing measurement is never a zero.
// - "vs previous patrol" needs the signed-in account's own server history for the day before, read
//   under this same sign-in, and the same rules on both days. Never a guest's local day. A past patrol
//   replayed from the archive can raise that day's best, so an account that has, or may have had,
//   archive access gets no comparison, nor does a day with more flights than the ranked cap.
// - A rank is the one the server named when the best, or a later flight of the day, was filed, and
//   says which ("at filing", "at last filing"). The daily board mixes pilots and filler bots, so it is
//   never called a live or worldwide place.
// - A best the server has not confirmed says so (`scope`), and then has no comparison and no rank.
import { nextPatrolMidnight } from "./patrolDate";
import type { DailyAttempts, DailyOwner } from "./save";

/** One record, for one patrol day and one owner. Writing another day or owner replaces it. */
export const DAY_MEASURES_KEY = "orion.dayMeasures";

/** What this device measured of one finished ranked flight. Never sent anywhere. */
export interface RunMeasure {
  /** 1-based attempt number on the day record. */
  attempt: number;
  score: number;
  /** Survival time in seconds. */
  seconds: number;
  /** FOCUS activations when the flight flew the Daily flight (0 included), null when it did not. */
  focus: number | null;
}

export interface DayMeasures extends DailyOwner {
  date: string;
  runs: RunMeasure[];
}

/** The record as this page last wrote it, for a store that refuses writes or reads. */
let pageMeasures: DayMeasures | null = null;
let storageDenied = false;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

function validRun(v: unknown): v is RunMeasure {
  if (!v || typeof v !== "object") return false;
  const r = v as Partial<RunMeasure>;
  return (
    isCount(r.attempt) && (r.attempt as number) >= 1 &&
    isCount(r.score) &&
    typeof r.seconds === "number" && Number.isFinite(r.seconds) && r.seconds >= 0 &&
    (r.focus === null || isCount(r.focus))
  );
}

function validMeasures(v: unknown): v is DayMeasures {
  if (!v || typeof v !== "object") return false;
  const m = v as Partial<DayMeasures>;
  if (typeof m.date !== "string" || !DATE_RE.test(m.date) || !Array.isArray(m.runs)) return false;
  if (m.owner !== undefined && (typeof m.owner !== "string" || m.owner.length === 0)) return false;
  if (m.ownerSince !== undefined && !(typeof m.ownerSince === "number" && Number.isFinite(m.ownerSince) && m.ownerSince > 0)) return false;
  return m.runs.every(validRun);
}

/**
 * Same owner, strictly: a confirmed account matches only its own creation time, and a day with no
 * owner (a guest on this device) only another day with no owner. A callsign alone never matches,
 * so a renamed, reused or joined name is never mixed up with another pilot's flights.
 */
export function sameMeasureOwner(a: DailyOwner, b: DailyOwner): boolean {
  if (a.ownerSince !== undefined || b.ownerSince !== undefined) return a.ownerSince !== undefined && a.ownerSince === b.ownerSince;
  return !a.owner && !b.owner;
}

export function loadDayMeasures(): DayMeasures | null {
  if (storageDenied) return pageMeasures;
  try {
    const raw = localStorage.getItem(DAY_MEASURES_KEY);
    // the store works and holds none: another tab dropped a refused flight's, so this page's copy is no proof either
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    return validMeasures(parsed) ? parsed : null;
  } catch {
    return pageMeasures;
  }
}

function saveDayMeasures(m: DayMeasures | null): void {
  pageMeasures = m;
  try {
    if (m) localStorage.setItem(DAY_MEASURES_KEY, JSON.stringify(m));
    else localStorage.removeItem(DAY_MEASURES_KEY);
    storageDenied = false;
  } catch {
    storageDenied = true; // this page's memory holds it from now on
  }
}

/**
 * Keep one finished ranked flight's measurements. Recording the same attempt again (the result drawn
 * again) replaces it. A different day or owner replaces the whole record: only one is ever kept.
 */
export function recordRunMeasure(day: DailyOwner & { date: string }, run: RunMeasure): void {
  if (!DATE_RE.test(day.date) || !validRun(run)) return;
  const owner: DailyOwner = {
    ...(day.owner ? { owner: day.owner } : {}),
    ...(day.owner && day.ownerSince !== undefined ? { ownerSince: day.ownerSince } : {}),
  };
  const now = loadDayMeasures();
  const keep = now && now.date === day.date && sameMeasureOwner(now, owner) ? now.runs.filter((r) => r.attempt !== run.attempt) : [];
  saveDayMeasures({ date: day.date, ...owner, runs: [...keep, { ...run }].sort((a, b) => a.attempt - b.attempt) });
}

/** Forget a patrol's measurements (a flight of it was refused): the report then shows none. */
export function dropDayMeasures(date: string): void {
  const now = loadDayMeasures();
  if (now && now.date === date) saveDayMeasures(null);
}

/** Test seam. */
export function resetDayMeasuresForTest(): void {
  pageMeasures = null;
  storageDenied = false;
}

export interface DayReportInput {
  /** The patrol the report is about: the one flown, whatever the clock says now. */
  date: string;
  /** Today's patrol now. */
  today: string;
  /** The pilot's own record of `date`, null when none can be shown. */
  day: DailyAttempts | null;
  measures: DayMeasures | null;
  /** A best the same signed-in account filed on the patrol before, under the same rules; null when not proven. */
  previousBest: number | null;
  /** A confirmed account is signed in and owns `day`. */
  signedIn: boolean;
  /** The server has said this best is on the board. Not given: taken as confirmed. */
  confirmed?: boolean;
}

/** A best only this device vouches for: a guest's, or a signed-in pilot's the board has not confirmed. */
export type BestScope = "device" | "unconfirmed";

export interface DayReport {
  date: string;
  /** The patrol has closed since: nothing may be shared or flown from this card. */
  closed: boolean;
  best: { score: number; run: number | null } | null;
  /** Best minus the previous patrol's best, null when not proven comparable. */
  delta: number | null;
  /** Board place the server named at the day's last filing. */
  rankAtFiling: number | null;
  /** That filing was the best's own flight, the last of the day. Otherwise a later one may have moved the place. */
  rankFromBest?: boolean;
  /** Set when the server has not confirmed the best. */
  scope?: BestScope;
  /** Seconds, only when every attempt was measured here. */
  longest: number | null;
  /** Total FOCUS, only when every attempt flew the flight and was measured here, and above zero. */
  focus: number | null;
}

/** The measurements cover every attempt of the day and agree with its best. */
export function measuresCover(day: DailyAttempts, m: DayMeasures | null): m is DayMeasures {
  if (!m || m.date !== day.date || !sameMeasureOwner(m, day)) return false;
  if (!day.best || day.used < 1 || m.runs.length !== day.used) return false;
  for (let i = 0; i < m.runs.length; i++) if (m.runs[i].attempt !== i + 1) return false;
  return Math.max(...m.runs.map((r) => r.score)) === day.best.score;
}

export function buildDayReport(input: DayReportInput): DayReport {
  const { day } = input;
  const closed = input.date !== input.today;
  const empty: DayReport = { date: input.date, closed, best: null, delta: null, rankAtFiling: null, longest: null, focus: null };
  if (!day || day.date !== input.date || !day.best) return empty;
  const best = day.best;
  const run = Number.isSafeInteger(best.attempt) && best.attempt > 0 ? best.attempt : null;
  const covered = measuresCover(day, input.measures) ? input.measures : null;
  const focusRuns = covered?.runs.map((r) => r.focus) ?? [];
  const focusTotal = covered && focusRuns.every((f) => f !== null) ? focusRuns.reduce<number>((s, f) => s + (f ?? 0), 0) : null;
  const account = input.signedIn && !!day.owner;
  const scope: BestScope | null = !account ? "device" : input.confirmed === false ? "unconfirmed" : null;
  return {
    date: input.date,
    closed,
    best: { score: best.score, run },
    delta: scope === null && input.previousBest !== null && input.previousBest > 0 ? best.score - input.previousBest : null,
    rankAtFiling: scope === null && Number.isSafeInteger(best.rank) && (best.rank as number) >= 1 ? best.rank : null,
    rankFromBest: run !== null && run === day.used,
    ...(scope ? { scope } : {}),
    longest: covered ? Math.max(...covered.runs.map((r) => r.seconds)) : null,
    focus: focusTotal !== null && focusTotal > 0 ? focusTotal : null,
  };
}

/** The civil date before `date` (labels, not instants: DST cannot move it). */
export function previousPatrolDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/**
 * The previous patrol's best for this account, or null. Only from the signed-in account's own server
 * history read under this same sign-in, only for the patrol right before, only with a real score, and
 * only when both days ran the same rules. The history mixes in archive replays without saying so:
 * nothing for an account that can or may have been able to fly them, and nothing for a day whose
 * flights are not told or are more than its ranked cap.
 */
export function previousPatrolBest(opts: {
  date: string;
  verified: boolean;
  comparable: boolean;
  /** The account has archive access, may have had it, or its profile has not said. */
  archiveAccess: boolean;
  /** Ranked flights the patrol before allowed. */
  previousCap: number;
  history: { signIn: unknown; entries: ReadonlyArray<{ date: string; best: number; runs?: number }> } | null;
  signIn: unknown;
}): number | null {
  if (!opts.verified || !opts.comparable || opts.archiveAccess || !opts.history || opts.history.signIn !== opts.signIn) return null;
  const prev = previousPatrolDate(opts.date);
  const entry = opts.history.entries.find((e) => e.date === prev);
  if (!entry || !isCount(entry.runs) || entry.runs < 1 || entry.runs > opts.previousCap) return null;
  return Number.isFinite(entry.best) && entry.best > 0 ? Math.floor(entry.best) : null;
}

// --- words ---

export const REPORT_KICKER = "BEST OF THE DAY";
export const REPORT_NO_RUN = "No finished flight on this patrol. A new sky opens at midnight Pacific.";
export const REPORT_CLOSED = "This patrol has closed. Today's patrol is open in the lobby.";
export const REPORT_SCOPE: Record<BestScope, string> = {
  device: "On this device",
  unconfirmed: "On this device, not confirmed on the board",
};

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** "BEST OF THE DAY", or the day's own name once that patrol is over: "BEST OF DEC 22". */
export function reportKicker(r: Pick<DayReport, "date" | "closed">): string {
  if (!r.closed) return REPORT_KICKER;
  const [, m, d] = r.date.split("-").map(Number);
  return `BEST OF ${MONTHS[m - 1]} ${d}`;
}

export function formatScore(n: number): string {
  return Math.floor(n).toLocaleString("en-US");
}

/** 161 -> "2:41". */
export function formatFlight(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function deltaLine(delta: number): string {
  if (delta === 0) return "Level with previous patrol";
  return `${delta > 0 ? "+" : "-"}${formatScore(Math.abs(delta))} vs previous patrol`;
}

/** `own`: the place came with the best's own filing. If not known, a later one may have moved it. */
export function rankLine(rank: number, own = false): string {
  return `#${rank} on the board at ${own ? "filing" : "last filing"}`;
}

/** Time to the next Pacific midnight, e.g. "Next patrol in 5h 12m". */
export function nextPatrolLine(now: Date = new Date()): string {
  const ms = Math.max(0, nextPatrolMidnight(now).getTime() - now.getTime());
  const mins = Math.ceil(ms / 60_000);
  if (mins <= 1) return "Next patrol in under a minute";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `Next patrol in ${h > 0 ? `${h}h ` : ""}${m}m`;
}

/** The report's lines under the score, in order. */
export function reportDetailLines(r: DayReport): Array<{ text: string; tone: "up" | "even" | "quiet" }> {
  const out: Array<{ text: string; tone: "up" | "even" | "quiet" }> = [];
  if (r.delta !== null) out.push({ text: deltaLine(r.delta), tone: r.delta > 0 ? "up" : r.delta === 0 ? "even" : "quiet" });
  if (r.scope) out.push({ text: REPORT_SCOPE[r.scope], tone: "quiet" });
  if (r.rankAtFiling !== null) out.push({ text: rankLine(r.rankAtFiling, r.rankFromBest), tone: "quiet" });
  if (r.longest !== null) out.push({ text: `Longest flight ${formatFlight(r.longest)}`, tone: "quiet" });
  if (r.focus !== null) out.push({ text: `Focus ×${r.focus}`, tone: "quiet" });
  return out;
}
