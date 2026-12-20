import { GAME_MODES, type GameMode, type SenseLevel } from "./config";
import type { ControlMode } from "./input";
import { patrolDateStr } from "./patrolDate";

export type { ControlMode, SenseLevel };

export type BooleanSetting = "sound" | "music" | "screenShake" | "inertia" | "recordRuns" | "recordingMode";

export type KeyAction = "up" | "down" | "left" | "right" | "pause";

/** KeyboardEvent.code lists per action — multiple codes = alternates (WASD + arrows). */
export type KeyBindings = Record<KeyAction, string[]>;

export const KEY_ACTIONS: KeyAction[] = ["up", "down", "left", "right", "pause"];

export const KEY_ACTION_LABELS: Record<KeyAction, string> = {
  up: "Up",
  down: "Down",
  left: "Left",
  right: "Right",
  pause: "Pause",
};

export const DEFAULT_KEYBINDS: KeyBindings = {
  up: ["KeyW", "ArrowUp"],
  down: ["KeyS", "ArrowDown"],
  left: ["KeyA", "ArrowLeft"],
  right: ["KeyD", "ArrowRight"],
  pause: ["Escape", "KeyP"],
};

export interface Settings {
  sound: boolean;
  music: boolean;
  screenShake: boolean;
  /**
   * Flight drift. OFF (the default) = directional direct control: the ship
   * goes where you point, no momentum (scores on the Tilt/Direct board).
   * ON = classic thrust-and-drift piloting (scores on the Classic board).
   */
  inertia: boolean;
  /** Phone tilt lean range: low = more lean for full speed, high = twitchier. */
  tiltSensitivity: SenseLevel;
  /** Cruise speed in directional no-inertia mode. */
  directSpeed: SenseLevel;
  /**
   * Opt-in local recording (canvas captureStream + MediaRecorder): OFF by
   * default. Remembered like every other setting; recorder.ts feature-detects
   * browser support independently, so this can be ON on an unsupported
   * browser with no effect (recordingSupported() gates the actual capture).
   */
  recordRuns: boolean;
  /**
   * CREW only. Capture lobby / game-over chrome, not just the run.
   * Desktop Chrome uses getDisplayMedia (this tab). Persist like recordRuns.
   */
  recordingMode: boolean;
  /**
   * Presentation weight. "lite" trims screen-wide effects (heat tint, vignettes,
   * freeze frames). The settings row is Phase 1b; until then
   * prefers-reduced-motion drives it (see effectiveEffects).
   */
  effects: "full" | "lite";
}

/** Mobile control preference + tilt calibration (separate from the boolean toggles). */
export interface ControlPrefs {
  mode: ControlMode;
  tiltNeutral: { beta: number; gamma: number } | null;
  /** true once the first-launch "enable tilt?" prompt has been answered */
  tiltPromptSeen: boolean;
}

const BEST_KEY = "orion.bestScore";
const BEST_TIME_KEY = "orion.bestTime";
const RUN_COUNT_KEY = "orion.runCount";
const SETTINGS_KEY = "orion.settings";
const CONTROLS_KEY = "orion.controls";
const KEYBINDS_KEY = "orion.keybinds";
const GAME_MODE_KEY = "orion.gameMode";
const DAILY_ATTEMPTS_KEY = "orion.dailyAttempts";
const DAILY_HISTORY_KEY = "orion.dailyHistory";
const FIRST_FLIGHT_DONE_KEY = "orion.firstFlightDone";

/** Guided Training Ground before a fresh device's first Daily (OR-04). */
export const FIRST_FLIGHT_SECONDS = 25;
export const FIRST_FLIGHT_HINT_ORB_AT = 8;
export const FIRST_FLIGHT_HINT_PATROL_AT = 18;

const SENSE_LEVELS: SenseLevel[] = ["low", "med", "high"];

function loadNumber(key: string): number {
  const raw = localStorage.getItem(key);
  const n = raw === null ? NaN : Number(raw);
  return Number.isFinite(n) ? n : 0;
}

/**
 * PBs are kept per game mode so NEW RECORD and PB deltas compare like-for-like.
 * Classic reuses the historic keys, so pre-modes bests migrate for free.
 */
function modeKey(base: string, mode: GameMode): string {
  return mode === "classic" ? base : `${base}.${mode}`;
}

export function loadBestScore(mode: GameMode = "classic"): number {
  return loadNumber(modeKey(BEST_KEY, mode));
}

export function saveBestScore(score: number, mode: GameMode = "classic"): void {
  localStorage.setItem(modeKey(BEST_KEY, mode), String(Math.floor(score)));
}

/** Longest survival time in seconds (personal best, local, per game mode). */
export function loadBestTime(mode: GameMode = "classic"): number {
  return loadNumber(modeKey(BEST_TIME_KEY, mode));
}

export function saveBestTime(seconds: number, mode: GameMode = "classic"): void {
  localStorage.setItem(modeKey(BEST_TIME_KEY, mode), String(seconds));
}

/** Last game mode launched (Classic / Iron Rain) — the menu remembers it. */
export function loadGameMode(): GameMode {
  const raw = localStorage.getItem(GAME_MODE_KEY);
  return GAME_MODES.includes(raw as GameMode) ? (raw as GameMode) : "classic";
}

export function saveGameMode(mode: GameMode): void {
  localStorage.setItem(GAME_MODE_KEY, mode);
}

/** Lifetime completed runs on this device (drives the new-pilot grace curve). */
export function loadRunCount(): number {
  return loadNumber(RUN_COUNT_KEY);
}

export function bumpRunCount(): void {
  localStorage.setItem(RUN_COUNT_KEY, String(loadRunCount() + 1));
}

export function loadFirstFlightDone(): boolean {
  try {
    return localStorage.getItem(FIRST_FLIGHT_DONE_KEY) === "1";
  } catch {
    return false;
  }
}

export function markFirstFlightDone(): void {
  try {
    localStorage.setItem(FIRST_FLIGHT_DONE_KEY, "1");
  } catch {
    // private mode
  }
}

/**
 * Fresh device, never finished or skipped First Flight. Native WebPlay
 * (`?nativePlay=daily`) skips this path: the first-flight end screen is
 * web HTML and Swift still owns native game-over chrome.
 */
export function shouldStartFirstFlight(
  runCount: number,
  firstFlightDone: boolean,
  nativePlay = false,
): boolean {
  if (nativePlay) return false;
  return runCount === 0 && !firstFlightDone;
}

/** End-screen / modal line. The in-flight strip uses the shorter variant. */
export const FIRST_FLIGHT_PATROL_LINE =
  "Everyone flies this same patrol today. 3 attempts. Best one goes on the board.";
export const FIRST_FLIGHT_PATROL_STRIP = "Same patrol for everyone. 3 attempts.";

/** Inline First Flight hint for the current survival time. */
export const FIRST_FLIGHT_OVERDRIVE_HINT = "Skim the swarm to run hot. A hot orb hits harder.";

/**
 * `overdriveOn` is true only when OVERDRIVE resolves on for today's patrol
 * (the caller passes it; default off keeps today's copy byte-identical).
 */
export function firstFlightHint(time: number, touch: boolean, overdriveOn = false): string {
  if (time >= FIRST_FLIGHT_HINT_PATROL_AT) {
    return FIRST_FLIGHT_PATROL_STRIP;
  }
  if (time >= FIRST_FLIGHT_HINT_ORB_AT) {
    return overdriveOn ? FIRST_FLIGHT_OVERDRIVE_HINT : "Grab the glowing orb, it fires itself";
  }
  return touch ? "Drag anywhere to fly" : "WASD or arrows";
}

// --- Daily-only site: attempt budget (client-side, per patrol day) ---
//
// The daily variant allows DAILY_MAX_ATTEMPTS Daily Patrol launches per UTC
// day (the same day boundary as the daily seed) for free pilots. Gold Patrol
// / admin skip the launch lock (client + server). The used counter still
// increments so stats stay honest. Purely local — incognito resets it, and
// that's accepted (Wordle model).

export const DAILY_MAX_ATTEMPTS = 3;

export const PATROL_COMPLETE_TITLE = "PATROL COMPLETE";
export const PATROL_COMPLETE_BODY_1 = "Zero attempts remain. See you tomorrow, pilot.";
export const PATROL_COMPLETE_BODY_GOLD =
  "Gold Patrol: unlimited Daily runs, plus every past patrol.";
export const PATROL_COMPLETE_BODY_1_FAIR =
  "All ranked attempts flown. Unranked practice is open now.";
export const PATROL_COMPLETE_BODY_GOLD_FAIR =
  "Gold Patrol: Full Past-Patrol Archive (140+ daily runs) and full history.";

/** Daily deaths inside this window don't count — the attempt is returned. */
export const DAILY_FREE_DEATH_SECONDS = 15;

/** Best daily result so far today, kept for the share card after lockout. */
export interface DailyBestResult {
  score: number;
  time: number;
  maxMultiplier: number;
  /** Daily board rank at submit time (null = unranked / signed out). */
  rank: number | null;
  /** 1-based attempt number that produced this result; 0 when this device does not know. */
  attempt: number;
}

/**
 * Whether a result's time and peak multiplier were measured here. A best known only from the server
 * has time 0; its multiplier of 1 is a placeholder then, and nothing may show either.
 */
export function hasRunDetails(result: { time: number }): boolean {
  return result.time > 0;
}

export interface DailyAttempts {
  /** UTC date (YYYY-MM-DD) these attempts belong to. */
  date: string;
  used: number;
  /** Best-scoring attempt of the day; medals are best-of-day on this SCORE. */
  best: DailyBestResult | null;
  /** Lowercased callsign of the signed-in account owning this day's local counter. */
  owner?: string;
}

/** Same Pacific day boundary as the Daily Patrol seed in main.ts. */
export function patrolDayString(date = new Date()): string {
  return patrolDateStr(date);
}

/** @deprecated Use patrolDayString. */
export function utcDateString(date = new Date()): string {
  return patrolDayString(date);
}

// --- Local per-device history (patrol calendar) ---
//
// The attempt budget above is deliberately throwaway (a stale date just
// resets it). The calendar needs to remember what actually happened on
// past days, so every time a day rolls over we archive its final state
// here before resetting. This is the ONLY place this device can tell
// "started a patrol but never finished it" (the tab closed, a crash) from
// "never opened the app that day": a signed-in player's completed runs are
// also visible to the server (see the daily-history API), but attempt
// starts never are. Local-only, same caveats as the attempt budget itself
// (incognito/clearing storage loses it), and rolling so it can't grow
// forever on a device played every day for years.

const DAILY_HISTORY_MAX_DAYS = 120;

/** One patrol day's local Daily Patrol record, archived once that day is over. */
export interface DailyDayLog {
  date: string;
  /** Attempts spent that day, whether or not any of them finished. */
  attemptsUsed: number;
  /** Best completed result that day, if any run actually finished. */
  best: DailyBestResult | null;
}

function isDailyDayLog(v: unknown): v is DailyDayLog {
  if (!v || typeof v !== "object") return false;
  const d = v as Partial<DailyDayLog>;
  return typeof d.date === "string" && typeof d.attemptsUsed === "number";
}

function loadDailyHistoryRaw(): DailyDayLog[] {
  try {
    const raw = localStorage.getItem(DAILY_HISTORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isDailyDayLog) : [];
  } catch {
    return [];
  }
}

/** Local Daily Patrol history for this device, newest first. Gaps in the
 * dates mean the app wasn't open that day, not that the day was missed. */
export function loadDailyHistory(): DailyDayLog[] {
  return loadDailyHistoryRaw().sort((a, b) => (a.date < b.date ? 1 : -1));
}

/** Archive a day's final attempt state (called when loadDailyAttempts()
 * below detects the patrol day has rolled over). Upserts by date and keeps
 * the log capped to the most recent DAILY_HISTORY_MAX_DAYS entries. */
function archiveDailyDay(entry: { date: string; used: number; best: DailyBestResult | null }): void {
  const list = loadDailyHistoryRaw().filter((d) => d.date !== entry.date);
  list.push({ date: entry.date, attemptsUsed: entry.used, best: entry.best });
  list.sort((a, b) => (a.date < b.date ? 1 : -1));
  localStorage.setItem(DAILY_HISTORY_KEY, JSON.stringify(list.slice(0, DAILY_HISTORY_MAX_DAYS)));
}

/** Today's attempt state; a stale date resets the budget (and archives the
 * day that just ended into the local history, see above). */
export function loadDailyAttempts(): DailyAttempts {
  const fresh: DailyAttempts = { date: patrolDayString(), used: 0, best: null };
  try {
    const raw = localStorage.getItem(DAILY_ATTEMPTS_KEY);
    if (!raw) return fresh;
    const parsed = JSON.parse(raw) as Partial<DailyAttempts>;
    if (parsed.date !== fresh.date || typeof parsed.used !== "number") {
      if (typeof parsed.date === "string" && typeof parsed.used === "number") {
        archiveDailyDay({
          date: parsed.date,
          used: Math.max(0, Math.floor(parsed.used)),
          best: parsed.best ?? null,
        });
      }
      return fresh;
    }
    return {
      date: fresh.date,
      used: Math.max(0, Math.floor(parsed.used)),
      best: parsed.best ?? null,
      owner: typeof parsed.owner === "string" && parsed.owner.length > 0 ? parsed.owner : undefined,
    };
  } catch {
    return fresh;
  }
}

function saveDailyAttempts(state: DailyAttempts): void {
  localStorage.setItem(DAILY_ATTEMPTS_KEY, JSON.stringify(state));
}

export function dailyAttemptsLeft(maxAttempts = DAILY_MAX_ATTEMPTS): number {
  const cap = Number.isFinite(maxAttempts) && maxAttempts > 0 ? Math.floor(maxAttempts) : DAILY_MAX_ATTEMPTS;
  return Math.max(0, cap - loadDailyAttempts().used);
}

// --- The day's count, squared with the server's ---
//
// The stored `used` mixes launches from this page with filings the server already counted.
// Adding the two charges a flight twice, and the larger of the two drops a quit the server
// never hears about. So each launch from this page is remembered until the day is over, with
// what is proven about it, and the count is worked out again from those facts whenever the
// server speaks. In memory only: a reload starts over from the stored number, which a reply
// never lowers. Limit: launches in another tab, or before a reload, are known only through
// that number, so one of those that never filed can be missing next to other devices' filings.
//
// The stored day is one slot for the whole device. Another tab, or the app around the page, can
// hand it to another pilot at any time, so a launch, a refund and a result each check whose it is.

/** Who a flight's launch, refund or result writes the stored day for. */
export interface DayWriter {
  /** The device is still signed in as this page is. */
  device: boolean;
  /** Nobody else has signed in on this page since the launch. */
  samePilot: boolean;
  /** Callsign at launch, null for a guest. */
  callsign: string | null;
}

let dayWriter: () => DayWriter = () => ({ device: true, samePilot: true, callsign: null });
/** Set once by the page; it is asked again at each write. */
export function setDayWriter(who: () => DayWriter): void {
  dayWriter = who;
}

/** The stored day carries the launching pilot's own name: theirs even from a tab with an older sign-in. */
function ownDay(state: DailyAttempts, by: DayWriter): boolean {
  return !!state.owner && state.owner === normCallsign(by.callsign);
}

/** One ranked launch from this page. */
export interface DailySpend {
  /** Patrol date it is charged to. */
  date: string;
  /** Owner of the stored day it was charged on. */
  owner: string | undefined;
  /** The stored day counted it. Not when that was another pilot's, or was started over since. */
  counted: boolean;
  /** Orders launches, whichever day they end up on. */
  launchedAt: number;
  /** Sign-in it counts for (Api.session); null for a guest's flight nobody filed. */
  session: number | null;
  /** The stored count right after its launch, or its place on the day of the pilot it moved to. */
  launchUsed: number;
  /** It moved to another pilot's day than the one it was launched on: a number shown before is void. */
  moved: boolean;
  /** When its first send that may have been stored left; null while none may have been. */
  sentAt: number | null;
  /** The server said it stored this flight. */
  stored: boolean;
  /** The server's count with this flight in it, when it said so. */
  filed: number | null;
  result: Pick<DailyBestResult, "score" | "time" | "maxMultiplier"> | null;
}

/** What the server reported for one sign-in and date. */
interface ReportedDay {
  date: string;
  session: number;
  /** Each count it reported, and when that first arrived. */
  counts: Map<number, number>;
  best: number;
  bestAt: number;
  /** Count in the reply the best's rank came from: an older reply has an older rank. */
  rankedAt: number;
}

/** In launch order. */
let spends: DailySpend[] = [];
let latestSpend: DailySpend | null = null;
let reported: ReportedDay | null = null;
/** The best entry known to be on the board, kept while an unfiled flight stands in its place. */
let filedBest: { date: string; owner: string | undefined; best: DailyBestResult; at: number } | null = null;
/** Orders launches, sends and replies. */
let clock = 0;

function spendsOf(session: number | null, date: string): DailySpend[] {
  return session === null ? [] : spends.filter((s) => s.session === session && s.date === date);
}

/**
 * Filings the server counted that cannot be this page's own. A report includes every own flight
 * the server numbered up to it, and may include any that had left by the time it arrived.
 * `upTo` looks only at the reports as of that count.
 */
function filedElsewhere(session: number, date: string, upTo = Infinity): number {
  if (!reported || reported.session !== session || reported.date !== date) return 0;
  const own = spendsOf(session, date);
  let most = 0;
  for (const [count, at] of reported.counts) {
    if (count > upTo) continue;
    const maybeOwn = own.filter((s) =>
      s.filed !== null ? s.filed <= count : s.sentAt !== null && s.sentAt < at,
    ).length;
    most = Math.max(most, count - maybeOwn);
  }
  return most;
}

/** The fewest attempts this sign-in can have used: filings from elsewhere plus every launch here. */
function provenUsed(session: number | null, date: string): number {
  return session === null ? 0 : filedElsewhere(session, date) + spendsOf(session, date).length;
}

/** Which attempt of the day this launch was, by everything known now. */
export function dailySpendAttempt(spend: DailySpend): number {
  const nth = spendsOf(spend.session, spend.date).indexOf(spend) + 1;
  // filed on an older server, without a number: later reports cannot say what came before it
  const unnumbered = spend.stored && spend.filed === null;
  if (spend.session === null || nth === 0 || unnumbered) return Math.max(1, spend.launchUsed);
  return Math.max(spend.launchUsed, filedElsewhere(spend.session, spend.date, spend.filed ?? Infinity) + nth);
}

function noteReport(session: number | null, date: string, used: number, best: number): void {
  if (session === null) return;
  if (!reported || reported.session !== session || reported.date !== date) {
    reported = { date, session, counts: new Map(), best: 0, bestAt: 0, rankedAt: 0 };
  }
  clock += 1;
  if (!reported.counts.has(used)) reported.counts.set(used, clock);
  if (best > reported.best) Object.assign(reported, { best, bestAt: clock });
}

/** On the board for certain: it carries a rank, or it came from the server in the first place. */
function isFiledEntry(b: DailyBestResult): boolean {
  return b.rank !== null || b.attempt < 1;
}

function rememberFiled(state: DailyAttempts, best: DailyBestResult): void {
  const same = filedBest?.date === state.date && filedBest.owner === state.owner && filedBest.best.score === best.score;
  filedBest = { date: state.date, owner: state.owner, best: { ...best }, at: same ? filedBest!.at : ++clock };
}

/**
 * The flight from this page an entry of this day describes. Two pilots can fly the same numbers, so
 * only launches this day counted qualify, and first those of the sign-in asking.
 */
function flownHere(state: DailyAttempts, b: DailyBestResult, session: number | null): DailySpend | undefined {
  const same = spends.filter(
    (s) => chargedOn(state, s) && s.result?.score === b.score && s.result.time === b.time,
  );
  return same.find((s) => s.session === session) ?? same[0];
}

/** A launch's number can turn out higher once the server has told this sign-in of filings from elsewhere. */
function refreshAttempt(state: DailyAttempts, best: DailyBestResult | null, session: number | null): void {
  const spend = best && best.attempt > 0 ? flownHere(state, best, session) : undefined;
  if (best && spend && session !== null && spend.session === session) best.attempt = dailySpendAttempt(spend);
}

/**
 * The day's filed best, with only the details proven to be its own. A score the server named but
 * this device cannot place has no time, multiplier, rank or attempt (0 = unknown; the app's
 * decoder needs a number): never those of a flight that merely scored the same.
 */
function filedEntry(state: DailyAttempts, session: number | null, score: number): DailyBestResult | null {
  if (score <= 0) return null;
  const kept =
    filedBest?.date === state.date && filedBest.owner === state.owner && filedBest.best.score === score
      ? filedBest
      : null;
  const stored = state.best?.score === score && isFiledEntry(state.best) ? state.best : null;
  const known = kept && kept.best.attempt > 0 ? kept.best : stored && stored.attempt > 0 ? stored : null;
  // a score already on the board before this flight was sent is some other flight's
  const knownAt = Math.min(
    kept?.at ?? Infinity,
    reported?.session === session && reported.date === state.date && reported.best === score
      ? reported.bestAt
      : Infinity,
  );
  const flown = spendsOf(session, state.date).find(
    (s) => s.stored && s.result?.score === score && s.sentAt !== null && s.sentAt < knownAt,
  );
  // a rank told before the flight could be placed is this same best's
  const rank = (kept?.best ?? stored)?.rank ?? null;
  const entry: DailyBestResult = known
    ? { ...known }
    : flown?.result
      ? { ...flown.result, rank, attempt: dailySpendAttempt(flown) }
      : { score, time: 0, maxMultiplier: 1, rank, attempt: 0 };
  refreshAttempt(state, entry, session);
  return entry;
}

/**
 * Charge this pilot's stored day with the launches of their sign-in that it does not count yet:
 * those made while the day was another pilot's. Each takes its place in launch order after what
 * the day already holds, a quit included. The number it had on the other pilot's day means nothing here.
 */
function adoptSpends(state: DailyAttempts, session: number | null): void {
  const own = spendsOf(session, state.date);
  for (const s of own.filter((x) => !chargedOn(state, x))) {
    const later = own.filter((x) => x.launchedAt > s.launchedAt && chargedOn(state, x));
    // one that may be on the board already may be in the count too: the server's number settles it
    const unsent = s.sentAt === null;
    if (unsent) {
      state.used += 1;
      for (const x of later) x.launchUsed += 1;
    }
    if (s.owner !== state.owner) {
      s.launchUsed = Math.max(own.indexOf(s) + 1, unsent ? state.used - later.length : 0);
      s.moved = true;
    }
    s.owner = state.owner;
    s.counted = true;
  }
}

/**
 * Make the stored day this pilot's. A day nobody owned is taken over as it is. Another pilot's is
 * started over, with only what this sign-in flew, so Account A's attempts/best never lock out
 * Account B or unlock unranked early.
 */
function claimDay(state: DailyAttempts, owner: string | undefined, session: number | null): DailyAttempts {
  if (!owner) return state;
  if (state.owner && state.owner !== owner) {
    const next: DailyAttempts = { date: state.date, used: 0, best: null, owner };
    for (const s of spends) if (s.date === state.date) s.counted = false;
    adoptSpends(next, session);
    const own = spendsOf(session, state.date);
    next.used = Math.max(next.used, own.length);
    for (const s of own) {
      if (s.result && s.result.score >= (next.best?.score ?? 0)) {
        next.best = { ...s.result, rank: null, attempt: dailySpendAttempt(s) };
      }
    }
    return next;
  }
  if (!state.owner) {
    for (const s of spends) if (s.date === state.date) s.owner ??= owner;
    if (filedBest?.date === state.date) filedBest.owner ??= owner;
    state = { ...state, owner };
  }
  adoptSpends(state, session);
  return state;
}

/** The stored count includes this launch: the day has not turned, nor changed hands, since. */
function chargedOn(state: DailyAttempts, spend: DailySpend): boolean {
  return spend.counted && spend.date === state.date && (!spend.owner || spend.owner === state.owner);
}

const normCallsign = (callsign?: string | null): string | undefined => callsign?.trim().toLowerCase() || undefined;

/**
 * Fold server-reported today attempts & best (from GET /api/me `dailyToday`)
 * into localStorage so cross-device play (desktop -> phone) never shows stale
 * attempts remaining. Never lowers this pilot's count or best. `session` is the
 * sign-in it was read for; without one the larger count simply wins.
 */
export function syncDailyAttemptsFromServer(
  server: {
    date: string;
    used: number;
    best: number;
  },
  ownerCallsign?: string | null,
  session: number | null = null,
): DailyAttempts {
  const before = loadDailyAttempts();
  if (!server || server.date !== before.date) return before;
  const serverUsed = Number.isFinite(server.used) ? Math.max(0, Math.floor(server.used)) : 0;
  const serverBest = Number.isFinite(server.best) ? Math.max(0, Math.floor(server.best)) : 0;
  const was = JSON.stringify(before);
  const state = claimDay(before, normCallsign(ownerCallsign), session);
  noteReport(session, state.date, serverUsed, serverBest);
  state.used = Math.max(state.used, serverUsed, provenUsed(session, state.date));
  if (serverBest > (state.best?.score ?? 0)) state.best = filedEntry(state, session, serverBest);
  else refreshAttempt(state, state.best, session);
  if (JSON.stringify(state) !== was) saveDailyAttempts(state);
  return state;
}

/**
 * Consume one attempt (called when a daily run actually starts). In a tab that lost the device to
 * another pilot the launch is only remembered here: their day is not charged for it.
 */
export function useDailyAttempt(): DailyAttempts {
  const state = loadDailyAttempts();
  const by = dayWriter();
  const counted = by.device || ownDay(state, by);
  if (counted) {
    state.used += 1;
    saveDailyAttempts(state);
  }
  latestSpend = {
    date: state.date,
    owner: counted ? state.owner : normCallsign(by.callsign),
    counted,
    launchedAt: ++clock,
    session: null,
    launchUsed: counted ? state.used : 0,
    moved: false,
    sentAt: null,
    stored: false,
    filed: null,
    result: null,
  };
  spends = [...spends.filter((s) => s.date === state.date), latestSpend];
  return state;
}

/** The attempt useDailyAttempt just consumed, put down to the sign-in that flies it. Null if none was. */
export function takeDailySpend(session: number | null): DailySpend | null {
  const spend = latestSpend;
  latestSpend = null;
  if (!spend) return null;
  spend.session = session;
  if (!spend.counted) {
    // no stored count to number it: it comes after this sign-in's other launches from this page
    const before = spends.filter((s) => s !== spend && s.session === session).map(dailySpendAttempt);
    spend.launchUsed = Math.max(0, ...before) + 1;
  }
  return spend;
}

/**
 * Return an attempt (death inside the free-death window: the run is free). It goes back to the
 * day that counted the launch, or nowhere, and never takes the day below what the server counted.
 */
export function refundDailyAttempt(spend?: DailySpend | null): void {
  const state = loadDailyAttempts();
  const by = dayWriter();
  if (spend) spends = spends.filter((s) => s !== spend);
  if (!by.device && !ownDay(state, by)) return;
  if (spend && !chargedOn(state, spend)) return;
  // the sign-in the server last spoke to can be a newer one than the flight's
  const proven = [spend?.session ?? null, reported?.session ?? null].map((session) => provenUsed(session, state.date));
  state.used = Math.max(0, state.used - 1, ...(spend ? proven : []));
  saveDailyAttempts(state);
}

/**
 * This flight's score is leaving for `pilot`. It, and any later launch that had no pilot yet,
 * count for that sign-in; an earlier guest flight stays only in the stored count. The pilot's
 * profile can have made the day theirs before these launches were: they are charged to it now,
 * while the server cannot have counted them. Returns what to call when this send is proven not to
 * have been stored.
 */
export function dailySpendSent(spend: DailySpend, pilot: DailyPilot): () => void {
  const { session } = pilot;
  const from = spends.indexOf(spend);
  if (from >= 0) for (const s of spends.slice(from)) s.session ??= session;
  spend.session = session;
  const state = loadDailyAttempts();
  if (state.owner && state.owner === normCallsign(pilot.callsign) && dayWriter().device) {
    const was = JSON.stringify(state);
    adoptSpends(state, session);
    if (JSON.stringify(state) !== was) saveDailyAttempts(state);
  }
  const before = spend.sentAt;
  spend.sentAt ??= ++clock;
  return () => {
    spend.sentAt = before;
  };
}

/** Who a score reply is for: the sign-in it was sent under and its callsign. */
export interface DailyPilot {
  session: number;
  callsign: string;
}

/**
 * The server filed this flight and said how the day stands. Charges it to the day it was really
 * filed on, once. False when that is not today: the new day is left alone.
 */
export function recordDailyFiling(
  spend: DailySpend | null,
  pilot: DailyPilot,
  day: { date: string; used: number; best: number },
  rank: number | null,
): boolean {
  let state = loadDailyAttempts();
  if (spend) Object.assign(spend, { stored: true, filed: day.used });
  if (day.date !== state.date) return false;
  if (spend && spend.date !== day.date) {
    // launched before midnight, filed after: it is the new day's, ahead of anything launched since
    spends = [...spends.filter((s) => s !== spend), spend].sort((a, b) => a.launchedAt - b.launchedAt);
    Object.assign(spend, { date: day.date, launchUsed: 0 });
  }
  state = claimDay(state, normCallsign(pilot.callsign), pilot.session);
  if (spend) Object.assign(spend, { owner: state.owner, counted: true });
  noteReport(pilot.session, day.date, day.used, day.best);
  state.used = Math.max(state.used, day.used, provenUsed(pilot.session, day.date));
  const filed = filedEntry(state, pilot.session, reported!.best);
  if (filed) {
    // the rank is that of the day's best, whichever flight the reply was for
    if (rank !== null && filed.score === day.best && day.used >= reported!.rankedAt) {
      filed.rank = rank;
      reported!.rankedAt = day.used;
    }
    rememberFiled(state, filed);
    if (!state.best || state.best.score <= filed.score) state.best = filed;
  }
  refreshAttempt(state, state.best, pilot.session);
  saveDailyAttempts(state);
  return true;
}

/**
 * The server refused this flight because the day's ranked attempts were already filed. Gives its
 * launch back, takes the reported count, and puts the filed best back in place of any flight the
 * board does not have. A null `best` is an older server that does not say: then only a flight
 * known not to be on the board is dropped, for the best filed one this device knows of.
 */
export function recordDailyRefusal(
  spend: DailySpend | null,
  pilot: DailyPilot,
  day: { date: string; used: number; best: number | null },
): boolean {
  let state = loadDailyAttempts();
  const shown = state.best ? flownHere(state, state.best, pilot.session) : undefined;
  spends = spends.filter((s) => s !== spend);
  if (day.date !== state.date) return false;
  if (spend && chargedOn(state, spend)) state.used = Math.max(0, state.used - 1);
  state = claimDay(state, normCallsign(pilot.callsign), pilot.session);
  noteReport(pilot.session, day.date, day.used, day.best ?? 0);
  state.used = Math.max(state.used, day.used, provenUsed(pilot.session, day.date));
  const unfiled = !!shown && (shown === spend || (!shown.stored && shown.sentAt === null));
  if (day.best !== null) {
    state.best = filedEntry(state, pilot.session, reported!.best);
  } else if (state.best && unfiled && !isFiledEntry(state.best)) {
    const kept = filedBest?.date === state.date && filedBest.owner === state.owner ? filedBest.best.score : 0;
    state.best = filedEntry(state, pilot.session, Math.max(reported!.best, kept));
  }
  if (state.best && isFiledEntry(state.best)) rememberFiled(state, state.best);
  saveDailyAttempts(state);
  return true;
}

// Patrol Complete popup: once per Pacific patrol day, the first time
// Daily attempts hit 0. Key matches the spec: patrolCompleteShown:{YYYY-MM-DD}.

export function patrolCompleteShownKey(date = patrolDayString()): string {
  return `patrolCompleteShown:${date}`;
}

export function hasShownPatrolComplete(date = patrolDayString()): boolean {
  return localStorage.getItem(patrolCompleteShownKey(date)) === "1";
}

export function markPatrolCompleteShown(date = patrolDayString()): void {
  localStorage.setItem(patrolCompleteShownKey(date), "1");
}

/** True if the popup should fire now. Marks the day as shown. Gold Patrol / admin never see it. */
export function consumePatrolCompletePopup(
  attemptsLeft: number,
  date = patrolDayString(),
  unlimited = false,
): boolean {
  if (unlimited || attemptsLeft > 0 || hasShownPatrolComplete(date)) return false;
  markPatrolCompleteShown(date);
  return true;
}

/**
 * The stored day is the one the flight that just ended belongs to: it counted the launch, and the
 * pilot who launched is still the one it is written for. Past midnight the new day counted nothing
 * yet and still takes that pilot's result. Otherwise neither its best nor its count say anything
 * about this flight.
 */
export function dayTakesResult(spend: DailySpend | null): boolean {
  const state = loadDailyAttempts();
  const by = dayWriter();
  if (!ownDay(state, by) && !(by.device && by.samePilot)) return false;
  return !spend || chargedOn(state, spend) || (spend.counted && spend.date !== state.date);
}

/** Remember what this flight did, for when its score is filed. */
export function noteDailyFlown(spend: DailySpend | null, result: NonNullable<DailySpend["result"]>): void {
  if (spend) spend.result = { score: result.score, time: result.time, maxMultiplier: result.maxMultiplier };
}

/**
 * Record a finished daily run if it beats (or first sets) today's best. It is the latest launch
 * unless `nth` says which one it was.
 */
export function recordDailyResult(result: Omit<DailyBestResult, "attempt">, nth?: number): DailyBestResult {
  const state = loadDailyAttempts();
  const attempt = nth ?? Math.max(1, state.used);
  const entry: DailyBestResult = { ...result, attempt };
  if (!state.best || entry.score >= state.best.score) {
    // not on the board yet: keep the filed best it covers in case it never gets there
    if (state.best && result.rank === null && isFiledEntry(state.best)) rememberFiled(state, state.best);
    state.best = entry;
    saveDailyAttempts(state);
    return entry;
  }
  // a better earlier run keeps the share card, but the server's dailyRank
  // always reflects today's BEST run — so refresh the stored rank regardless
  if (result.rank !== null) {
    state.best.rank = result.rank;
  }
  saveDailyAttempts(state);
  return state.best;
}

/** Best-of-day SCORE so far (medals are computed from this). */
export function dailyBestScoreToday(): number {
  return loadDailyAttempts().best?.score ?? 0;
}

function parseSense(v: unknown, fallback: SenseLevel): SenseLevel {
  return typeof v === "string" && SENSE_LEVELS.includes(v as SenseLevel)
    ? (v as SenseLevel)
    : fallback;
}

/** True when localStorage already holds an explicit boolean screenShake preference. */
export function hasSavedScreenShake(): boolean {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return typeof parsed?.screenShake === "boolean";
  } catch {
    return false;
  }
}

/**
 * Effective screen-shake state: strictly honors any explicitly saved user
 * preference (including `false`), and defaults fresh profiles to enabled when
 * `ui.hud.microShakeDefault` is ON.
 */
export function effectiveScreenShake(
  settings: Pick<Settings, "screenShake">,
  hasExplicitPref: boolean,
  microShakeDefault: boolean,
): boolean {
  return hasExplicitPref ? settings.screenShake : microShakeDefault;
}

export function loadSettings(opts?: { microShakeDefault?: boolean }): Settings {
  const defaults: Settings = {
    sound: true,
    music: true,
    // Fresh profiles default to micro-shake when ui.hud.microShakeDefault is ON.
    screenShake: opts?.microShakeDefault === true,
    inertia: false, // direct control by default; inertia is the opt-in add-on
    tiltSensitivity: "med",
    directSpeed: "med",
    recordRuns: false,
    recordingMode: false,
    effects: "full",
  };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return {
      ...defaults,
      ...parsed,
      screenShake: typeof parsed.screenShake === "boolean" ? parsed.screenShake : defaults.screenShake,
      tiltSensitivity: parseSense(parsed.tiltSensitivity, defaults.tiltSensitivity),
      directSpeed: parseSense(parsed.directSpeed, defaults.directSpeed),
      effects: parsed.effects === "lite" ? "lite" : "full",
    };
  } catch {
    return defaults;
  }
}

let reducedMotionMq: MediaQueryList | null | undefined;

/** Effective presentation weight: "lite" when chosen or when the OS asks for reduced motion. */
export function effectiveEffects(settings: Pick<Settings, "effects">): "full" | "lite" {
  if (settings.effects === "lite") return "lite";
  if (reducedMotionMq === undefined) {
    // one MediaQueryList for the session; .matches stays live
    try {
      reducedMotionMq =
        typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
    } catch {
      reducedMotionMq = null;
    }
  }
  return reducedMotionMq?.matches ? "lite" : "full";
}

export function saveSettings(settings: Settings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

/** Cycle Low → Med → High → Low. */
export function nextSenseLevel(level: SenseLevel): SenseLevel {
  const i = SENSE_LEVELS.indexOf(level);
  return SENSE_LEVELS[(i + 1) % SENSE_LEVELS.length]!;
}

export function loadControlPrefs(): ControlPrefs {
  const defaults: ControlPrefs = { mode: "stick", tiltNeutral: null, tiltPromptSeen: false };
  try {
    const raw = localStorage.getItem(CONTROLS_KEY);
    if (!raw) return defaults;
    return { ...defaults, ...JSON.parse(raw) };
  } catch {
    return defaults;
  }
}

export function saveControlPrefs(prefs: ControlPrefs): void {
  localStorage.setItem(CONTROLS_KEY, JSON.stringify(prefs));
}

function cloneBinds(b: KeyBindings): KeyBindings {
  return {
    up: [...b.up],
    down: [...b.down],
    left: [...b.left],
    right: [...b.right],
    pause: [...b.pause],
  };
}

export function loadKeyBindings(): KeyBindings {
  try {
    const raw = localStorage.getItem(KEYBINDS_KEY);
    if (!raw) return cloneBinds(DEFAULT_KEYBINDS);
    const parsed = JSON.parse(raw) as Partial<Record<KeyAction, unknown>>;
    const out = cloneBinds(DEFAULT_KEYBINDS);
    for (const action of KEY_ACTIONS) {
      const v = parsed[action];
      if (Array.isArray(v) && v.length > 0 && v.every((c) => typeof c === "string")) {
        out[action] = v as string[];
      }
    }
    return out;
  } catch {
    return cloneBinds(DEFAULT_KEYBINDS);
  }
}

export function saveKeyBindings(binds: KeyBindings): void {
  localStorage.setItem(KEYBINDS_KEY, JSON.stringify(binds));
}

/**
 * Bind `code` to `action` (replacing that action's keys). Removes the code from
 * any other action so one key never does two jobs.
 */
export function assignKey(binds: KeyBindings, action: KeyAction, code: string): KeyBindings {
  const next = cloneBinds(binds);
  for (const a of KEY_ACTIONS) {
    next[a] = next[a].filter((c) => c !== code);
  }
  next[action] = [code];
  // never leave an action empty — fall back to default if somehow cleared
  for (const a of KEY_ACTIONS) {
    if (next[a].length === 0) next[a] = [...DEFAULT_KEYBINDS[a]];
  }
  return next;
}

/** Pretty label for a KeyboardEvent.code. */
export function formatKeyCode(code: string): string {
  if (code.startsWith("Key") && code.length === 4) return code.slice(3);
  if (code.startsWith("Digit") && code.length === 6) return code.slice(5);
  const special: Record<string, string> = {
    Space: "Space",
    Escape: "Esc",
    ArrowUp: "↑",
    ArrowDown: "↓",
    ArrowLeft: "←",
    ArrowRight: "→",
    ShiftLeft: "LShift",
    ShiftRight: "RShift",
    ControlLeft: "LCtrl",
    ControlRight: "RCtrl",
    AltLeft: "LAlt",
    AltRight: "RAlt",
    MetaLeft: "Cmd",
    MetaRight: "Cmd",
    Enter: "Enter",
    Tab: "Tab",
    Backspace: "Backspace",
    Minus: "-",
    Equal: "=",
    BracketLeft: "[",
    BracketRight: "]",
    Semicolon: ";",
    Quote: "'",
    Comma: ",",
    Period: ".",
    Slash: "/",
    Backslash: "\\",
    Backquote: "`",
  };
  if (special[code]) return special[code];
  if (code.startsWith("Numpad")) return "Num" + code.slice(6);
  return code;
}

export function formatKeyList(codes: string[]): string {
  return codes.map(formatKeyCode).join(" / ");
}
