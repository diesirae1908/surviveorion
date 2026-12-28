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
export const DAILY_ATTEMPTS_KEY = "orion.dailyAttempts";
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
  /** 1-based attempt number that produced this result. 0 when not known (a best the server named, bareBest). */
  attempt: number;
}

/**
 * Whether a result's time and peak multiplier were measured here. A best known only from the server
 * has time 0; its multiplier of 1 is a placeholder then, and nothing may show either.
 */
export function hasRunDetails(result: { time: number }): boolean {
  return result.time > 0;
}

/** The account a day record belongs to. Local only. */
export interface DailyOwner {
  /** Lowercased callsign of the signed-in account owning this day's local counter. */
  owner?: string;
  /** That account's creation time (`joinedAt` from /api/me). A callsign can change hands, this cannot. */
  ownerSince?: number;
}

export interface DailyAttempts extends DailyOwner {
  /** UTC date (YYYY-MM-DD) these attempts belong to. */
  date: string;
  used: number;
  /** Best-scoring attempt of the day; medals are best-of-day on this SCORE. */
  best: DailyBestResult | null;
  /**
   * How many of `used` were spent before the record had an owner and are not on that account's
   * server count. Only these can be handed back by a flight launched without a name.
   */
  adopted?: number;
  /**
   * How many times today the record has passed to another account. A lower count under the same
   * number is a refund; under another number the record was rebuilt and can have lost attempts.
   */
  handovers?: number;
  /**
   * The server's count of saved scores when a profile last raised `used` to it, from 0 or from the mark before:
   * `used` was those flights and nothing else. An attempt spent here ends that, and a refund does not bring it
   * back. Today's record only, for a confirmed account that kept it all day. Missing is always safe.
   * With `quits`, it is the filed part of `used`, and the quits are the rest. A handover doesn't matter then.
   */
  raisedTo?: number;
  /**
   * How many of `used` were ranked flights given up here by the confirmed account (Main menu, or Restart on
   * Pause). The server never hears of one, so they come on top of its filed scores. Today's record only.
   */
  quits?: number;
}

const accountTime = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined;

const isFiledCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;

/** The owner fields of a stored record, left out when missing or malformed. */
function storedOwner(v: DailyOwner | undefined): DailyOwner {
  const owner = typeof v?.owner === "string" && v.owner.length > 0 ? v.owner : undefined;
  return { owner, ownerSince: owner ? accountTime(v?.ownerSince) : undefined };
}

/** Same account? Creation times decide when both are known, else the callsigns (records from older bundles). */
export function sameDailyOwner(a: DailyOwner, b: DailyOwner): boolean {
  if (a.ownerSince !== undefined && b.ownerSince !== undefined) return a.ownerSince === b.ownerSince;
  return a.owner === b.owner;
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

/** One patrol day's local Daily Patrol record, archived once that day is over.
 * Only the newest one keeps its owner fields, to check a pending rank. */
export interface DailyDayLog extends DailyOwner {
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
function archiveDailyDay(entry: DailyAttempts): void {
  const list = loadDailyHistoryRaw().filter((d) => d.date !== entry.date);
  list.push({ date: entry.date, attemptsUsed: entry.used, best: entry.best, ...storedOwner(entry) });
  list.sort((a, b) => (a.date < b.date ? 1 : -1));
  // Never accumulate a history of owners on shared devices.
  for (let i = 1; i < list.length; i++) {
    delete list[i].owner;
    delete list[i].ownerSince;
  }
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
          ...storedOwner(parsed),
        });
      }
      return fresh;
    }
    const used = Math.max(0, Math.floor(parsed.used));
    const account = storedOwner(parsed);
    return {
      date: fresh.date,
      used,
      // The app's copy comes back through Swift, which leaves a nil rank out.
      best: parsed.best ? { ...parsed.best, rank: parsed.best.rank ?? null } : null,
      ...account,
      ...(typeof parsed.adopted === "number" && parsed.adopted > 0 ? { adopted: Math.floor(parsed.adopted) } : {}),
      ...(typeof parsed.handovers === "number" && parsed.handovers > 0 ? { handovers: Math.floor(parsed.handovers) } : {}),
      ...(isFiledCount(parsed.raisedTo) && parsed.raisedTo <= used ? { raisedTo: parsed.raisedTo } : {}),
      ...(account.ownerSince !== undefined && isFiledCount(parsed.quits) && parsed.quits <= used ? { quits: parsed.quits } : {}),
    };
  } catch {
    return fresh;
  }
}

/**
 * One patrol day's local state: today's entry, or the history record of an earlier
 * day. A run that crosses midnight keeps writing to the day it launched on.
 */
export function loadDailyDay(date: string): DailyAttempts {
  const today = loadDailyAttempts(); // also archives a day that just ended
  if (today.date === date) return today;
  const past = loadDailyHistoryRaw().find((d) => d.date === date);
  return { date, used: past?.attemptsUsed ?? 0, best: past?.best ?? null, ...storedOwner(past) };
}

function saveDailyDay(state: DailyAttempts): void {
  if (state.date === patrolDayString()) {
    saveDailyAttempts(state);
    return;
  }
  archiveDailyDay(state);
  // Until the new day writes its own entry, the live slot still holds the day that
  // ended and every read archives it again: keep the two in step.
  try {
    const slot = JSON.parse(localStorage.getItem(DAILY_ATTEMPTS_KEY) ?? "null") as Partial<DailyAttempts> | null;
    if (slot?.date === state.date) saveDailyAttempts(state);
  } catch {
    // unreadable slot: the history record above is enough
  }
}

function saveDailyAttempts(state: DailyAttempts): void {
  localStorage.setItem(DAILY_ATTEMPTS_KEY, JSON.stringify(state));
}

export function dailyAttemptsLeft(maxAttempts = DAILY_MAX_ATTEMPTS): number {
  const cap = Number.isFinite(maxAttempts) && maxAttempts > 0 ? Math.floor(maxAttempts) : DAILY_MAX_ATTEMPTS;
  return Math.max(0, cap - loadDailyAttempts().used);
}

const wholeCount = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0);

/** The server's filed scores and the quits it never heard of. 0 without a filed count: `used` there can have the callsign's ledger in it. */
export const filedAndQuits = (day: DailyAttempts, filed?: number): number => (isFiledCount(filed) ? filed + (day.quits ?? 0) : 0);

/** A best the server named by its points alone: its time (0), multiplier, rank and attempt (0) are not known here. */
export const bareBest = (score: number): DailyBestResult => ({ score, time: 0, maxMultiplier: 1, rank: null, attempt: 0 });

/**
 * A pilot's day with what the server counted for the same pilot: the higher count and the better best.
 * A better best comes as points alone (bareBest): nothing is made up around it, not even which attempt it was.
 */
export function withServerDay(day: DailyAttempts, server: { used: number; best: number; filed?: number }): DailyAttempts {
  const used = Math.max(day.used, wholeCount(server.used), filedAndQuits(day, server.filed));
  const score = wholeCount(server.best);
  if (score === 0 || (day.best && score <= day.best.score)) return { ...day, used };
  return { ...day, used, best: bareBest(score) };
}

/**
 * Daily flights launched while nothing said whose they are: the session's profile had not loaded, or
 * the stored day is in another pilot's name. In memory only, with the sign-in that flew them.
 */
export interface EarlyFlights {
  date: string;
  /** Launches, less the free ones. */
  used: number;
  /** Their best. `attempt` counts within these flights. */
  best: DailyBestResult | null;
  /** The server's count of saved scores just before the first of these was sent. */
  from?: number;
  /**
   * The place each has if the count it was last sent with holds, by launch here from 1. Not proof that it
   * was filed. Only those sent with a known count before `day` was known.
   */
  places?: Map<number, number>;
  /** The place the first and only one was filed in, from the reply to its own save. Never from a count or a lost answer. */
  confirmed?: number;
  /** The attempts their pilot's day had before them. Final once `day` is set. */
  start?: number;
  /** The day they were added to, once their pilot was known. Nothing is added to them after that. */
  day?: DailyAttempts;
}

/** The number of an early flight sent before its day was known: every launch here counts, and so does what was filed before it. */
export function earlyAttempt(early: EarlyFlights, index = 0): number | undefined {
  const place = early.places?.get(index);
  return place && Math.max((early.start ?? 0) + index, place);
}

/**
 * A pilot's day with their early flights in it. A score saved meanwhile can be in both counts, and counts once.
 * `verified`: the pilot's confirmed account, only when the flights really join the day. If all of this account's
 * `day.used` is scores another tab's profile counted and known quits, a single flight's confirmed place among them
 * is in it. With any other attempt in `day.used` that is not sure, and the flight is added. The quits are taken as
 * flown before it: the order of one in another tab meanwhile is not known.
 */
export function withEarlyFlights(
  day: DailyAttempts, early: EarlyFlights, server: { used: number; best: number; filed?: number } = { used: 0, best: 0 },
  verified: DailyOwner = {},
): DailyAttempts {
  const filed = wholeCount(server.used);
  const { confirmed = 0 } = early;
  const { raisedTo = 0, quits = 0 } = day;
  const inDay =
    verified.ownerSince !== undefined && day.ownerSince === verified.ownerSince && day.date === early.date &&
    early.used === 1 && confirmed > 0 && confirmed <= raisedTo && raisedTo + quits === day.used;
  const before = early.from !== undefined ? early.from + quits : Math.max(filed, filedAndQuits(day, server.filed));
  early.start = inDay ? confirmed - 1 + quits : Math.max(day.used, before);
  const used = Math.max(day.used, early.start + early.used, filed);
  const next = withServerDay({ ...day, used }, server);
  if (!early.best || (next.best && next.best.score > early.best.score)) return next;
  const attempt = earlyAttempt(early, early.best.attempt) ?? Math.max(1, used - early.used + early.best.attempt);
  return { ...next, best: { ...early.best, attempt } };
}

/** Nobody was signed in after all: early flights are a guest's and go on the device's day, unless that names a pilot. */
export function keepGuestFlights(early: EarlyFlights): void {
  const state = loadDailyDay(early.date);
  if (early.day || state.owner) return;
  early.day = withEarlyFlights(state, early);
  saveDailyDay(early.day);
}

/**
 * Fold server-reported today attempts & best (from GET /api/me `dailyToday`)
 * into localStorage so cross-device play (desktop -> phone) never shows stale
 * attempts remaining. Uses Math.max(localUsed, serverUsed) and keeps the
 * higher daily best. `accountCreatedAt` is `joinedAt` from the same answer.
 * `mayClaim` false: another tab has signed someone in since, so this answer only
 * updates a record already in its own account's name.
 * `early`: this sign-in's flights from before the answer, added to the day it updates.
 */
export function syncDailyAttemptsFromServer(
  server: {
    date: string;
    used: number;
    best: number;
    /** Scores stored for the account that day. `used` also counts the callsign's ledger. Absent from older servers. */
    filed?: number;
  },
  ownerCallsign?: string | null,
  accountCreatedAt?: number | null,
  mayClaim = true,
  early?: EarlyFlights,
): DailyAttempts {
  const state = loadDailyAttempts();
  if (!server || server.date !== state.date) return state;
  const normOwner =
    typeof ownerCallsign === "string" && ownerCallsign.trim().length > 0
      ? ownerCallsign.trim().toLowerCase()
      : undefined;
  const account: DailyOwner = { owner: normOwner, ownerSince: normOwner ? accountTime(accountCreatedAt) : undefined };
  const another = !!state.owner && !!normOwner && !sameDailyOwner(state, account);
  if (!mayClaim && (another || !state.owner)) return state;
  const mine = early && !early.day && early.date === state.date && account.owner ? early : undefined;
  const withServer = (day: DailyAttempts): DailyAttempts =>
    mine ? (mine.day = withEarlyFlights(day, mine, server, account)) : withServerDay(day, server);

  // Switching to a different signed-in account on the same device: overwrite
  // with the new account's server state so Account A's attempts/best never
  // lock out Account B or unlock unranked early.
  if (another) {
    const next = withServer({ date: state.date, used: 0, best: null, ...account, handovers: (state.handovers ?? 0) + 1 });
    saveDailyAttempts(next);
    return next;
  }

  const next = withServer(state);
  if (account.owner) next.owner = account.owner;
  if (account.ownerSince !== undefined) next.ownerSince = account.ownerSince;
  // what nobody's name was on yet becomes this account's, less what its server count already covers
  const nameless = state.owner ? (state.adopted ?? 0) : account.owner ? state.used : 0;
  const adopted = Math.min(nameless, state.used - (mine?.from ?? wholeCount(server.used)));
  if (adopted > 0) next.adopted = adopted;
  else delete next.adopted;
  // Proof for another tab's early flight. Any other attempt here can be a quit the server never saw, whatever
  // the best is, and a record rebuilt after a handover can have lost one. Known quits are told apart from the
  // filed scores, so a day raised to exactly both is made of those.
  const { filed } = server;
  if (!mine && account.ownerSince !== undefined && isFiledCount(filed) && (state.quits
    ? filedAndQuits(state, filed) > Math.max(state.used, wholeCount(server.used))
    : filed === server.used && filed > state.used && !state.handovers && (state.used === 0 || state.raisedTo === state.used)
  )) next.raisedTo = filed;
  if (JSON.stringify(next) !== JSON.stringify(state)) saveDailyAttempts(next);
  return next;
}

/** Consume one attempt (called when a daily run actually starts). A record without an owner becomes `by`'s. */
export function useDailyAttempt(date = patrolDayString(), by: DailyOwner = {}): DailyAttempts {
  const state = loadDailyDay(date);
  if (!state.owner && by.owner) Object.assign(state, by, state.used > 0 ? { adopted: state.used } : {});
  delete state.raisedTo; // `used` has more than filed scores now
  state.used += 1;
  saveDailyDay(state);
  return state;
}

/**
 * Count a ranked flight as given up, once, by its caller. `spent` is its day with its attempt in it and `by` the
 * pilot who launched it. Spends nothing, and only touches today's record while it is still that confirmed
 * account's and has not changed hands since. Returns the day as saved, or nothing when nothing was written.
 */
export function recordDailyQuit(spent: DailyAttempts, by: DailyOwner): DailyAttempts | undefined {
  if (by.ownerSince === undefined || spent.ownerSince !== by.ownerSince) return;
  const state = loadDailyAttempts();
  const quits = state.quits ?? 0;
  if (state.date !== spent.date || state.ownerSince !== by.ownerSince || changedHands(state, spent) || quits >= state.used) return;
  state.quits = quits + 1;
  delete state.raisedTo; // it was with one quit less
  saveDailyAttempts(state);
  return state;
}

export const sameFlight = (a: DailyBestResult | null, b: DailyBestResult | null): boolean =>
  !!a && !!b && a.score === b.score && a.time === b.time && a.maxMultiplier === b.maxMultiplier;

/**
 * Two views of one pilot's day: the higher count and the better best. `was`: the number `known.best`'s flight
 * had here until the server confirmed it. If the day's best is that very flight, it takes the confirmed one.
 * Both can have the same quits, so the higher count of those too, for one confirmed account.
 * `filed`: the server's count in the reply to that account's own save. With the quits it is the least the day
 * can be. Only when that is more than both views had is the day known to be exactly those.
 * `flying`: a later flight of that account is still on, so it is in neither. With quits, the least is one more,
 * and the day is then not made of filed scores and quits alone.
 */
export function withKnownDay(day: DailyAttempts, known: DailyAttempts, was?: number, filed?: number, flying = false): DailyAttempts {
  let best = known.best && known.best.score > (day.best?.score ?? 0) ? known.best : day.best;
  if (best && known.best && best.attempt === was && best.attempt !== known.best.attempt && sameFlight(best, known.best)) {
    best = { ...best, attempt: known.best.attempt };
  }
  const next: DailyAttempts = { ...day, used: Math.max(day.used, known.used), best };
  const { quits = 0 } = day;
  const oneAccount = day.date === known.date && day.ownerSince !== undefined && day.ownerSince === known.ownerSince;
  if (oneAccount && known.quits && known.quits > quits) next.quits = known.quits;
  if (next.used !== day.used || next.quits !== day.quits) delete next.raisedTo; // it was the filed part of the old counts
  // The higher of the two, never the sum: a flight in `known.used` that was not sent can be one of the quits.
  const least = oneAccount ? filedAndQuits(next, filed) : 0;
  if (flying && next.quits && least > 0 && least + 1 > next.used) {
    next.used = least + 1;
    delete next.raisedTo;
  } else if (least > next.used) {
    next.used = least;
    next.raisedTo = filed;
  }
  return next;
}

/**
 * A confirmed flight took another number (crossed filings, numbered again by launch): a day whose best is that
 * flight under its old number `was` takes `of.best`'s. Anything else is left as it is.
 */
export function withAttemptOf(day: DailyAttempts, of: DailyAttempts, was: number): DailyAttempts {
  if (!day.best || !of.best || day.best.attempt !== was || !sameFlight(day.best, of.best)) return day;
  return { ...day, best: { ...day.best, attempt: of.best.attempt } };
}

/** The same, in the stored day of `of`'s owner and no other pilot's. */
export function renumberDailyBest(of: DailyAttempts, was: number): void {
  const state = loadDailyDay(of.date);
  if (!of.owner || !state.owner || !sameDailyOwner(state, of)) return;
  const next = withAttemptOf(state, of, was);
  if (next !== state) saveDailyDay(next);
}

const changedHands = (a: DailyAttempts, b: DailyAttempts): boolean => (a.handovers ?? 0) !== (b.handovers ?? 0);

/**
 * A page's copy of its pilot's day, brought up to the stored one, or left as it is while the record is another
 * pilot's. When another account takes the record and the pilot returns, it is rebuilt from filed scores alone:
 * what the page knew goes back in, once. Otherwise a lower count is another tab's refund, and stays.
 */
export function restoreDailyDay(known: DailyAttempts): DailyAttempts {
  const state = loadDailyDay(known.date);
  if (!sameDailyOwner(state, known)) return known;
  if (!changedHands(state, known)) return state;
  raiseDailyDay(known);
  return loadDailyDay(known.date);
}

/** Raise a pilot's stored day to what is certain. Never lowers a count and never touches another pilot's. `was`, `filed` and `flying`: see `withKnownDay`. */
export function raiseDailyDay(known: DailyAttempts, was?: number, filed?: number, flying = false): void {
  const state = loadDailyDay(known.date);
  if (!known.owner || !state.owner || !sameDailyOwner(state, known)) return;
  const next = withKnownDay(state, known, was, filed, flying);
  // a nameless attempt put back this way can still be handed back by its flight
  const adopted = Math.min(known.adopted ?? 0, next.used - state.used);
  if (adopted > 0) next.adopted = (state.adopted ?? 0) + adopted;
  // renamed since: the same account (its creation time) now goes by the name it filed this under
  if (known.ownerSince !== undefined && state.ownerSince === known.ownerSince) next.owner = known.owner;
  if (next.used !== state.used || next.best !== state.best || next.quits !== state.quits || next.owner !== state.owner) saveDailyDay(next);
}

/**
 * Return an attempt (death inside the free-death window: the run is free) to the day it was spent on.
 * `spent` is the record just after that launch. Another pilot's record is left alone, unless it was
 * adopted with this nameless attempt still in it.
 */
export function refundDailyAttempt(spent: DailyAttempts): void {
  const state = loadDailyDay(spent.date);
  if (sameDailyOwner(state, spent)) {
    // a record rebuilt without this attempt since: count it first, then return it
    const used = changedHands(state, spent) ? Math.max(state.used, spent.used) : state.used;
    state.used = Math.max(0, used - 1);
  } else if (!spent.owner && state.adopted) {
    state.used -= 1;
    state.adopted -= 1;
  } else {
    return;
  }
  delete state.raisedTo; // an early flight joins without `useDailyAttempt`: its refund must not make older proof fit again
  saveDailyDay(state);
}

// Patrol Complete popup: once per Pacific patrol day, the first time
// Daily attempts hit 0. Key matches the spec: patrolCompleteShown:{YYYY-MM-DD}.

export function patrolCompleteShownKey(date = patrolDayString()): string {
  return `patrolCompleteShown:${date}`;
}

/**
 * Days shown on this page. Storage can refuse reads or writes (private mode, a full or blocked
 * store): the popup then still shows once per page, never on every lobby, and never throws.
 */
const patrolCompleteShownHere = new Set<string>();

export function hasShownPatrolComplete(date = patrolDayString()): boolean {
  if (patrolCompleteShownHere.has(date)) return true;
  try {
    return localStorage.getItem(patrolCompleteShownKey(date)) === "1";
  } catch {
    return false;
  }
}

export function markPatrolCompleteShown(date = patrolDayString()): void {
  patrolCompleteShownHere.add(date);
  try {
    localStorage.setItem(patrolCompleteShownKey(date), "1");
  } catch {
    // denied: this page's memory holds it
  }
}

/** Test seam: forget the days this page has shown. */
export function resetPatrolCompleteShownForTest(): void {
  patrolCompleteShownHere.clear();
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

// The note from Lucas (ui.lobby creatorNote): once per account on this device, whatever its callsign.

const creatorNoteShownKey = (joinedAt: number): string => `creatorNoteShown:${joinedAt}`;

/**
 * True if the note may open now, marked as shown before it does. A device that cannot remember it
 * never shows it: it must not come back on a reload.
 */
export function consumeCreatorNote(joinedAt: number): boolean {
  const key = creatorNoteShownKey(joinedAt);
  try {
    if (localStorage.getItem(key) !== null) return false;
    localStorage.setItem(key, "1");
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

type DailyResult = Omit<DailyBestResult, "attempt"> & { attempt?: number };

/** A day after a finished run: its best is replaced if the run beats (or first sets) it. */
export function withDailyResult(day: DailyAttempts, result: DailyResult): DailyAttempts & { best: DailyBestResult } {
  const entry: DailyBestResult = { ...result, attempt: result.attempt ?? Math.max(1, day.used) };
  if (!day.best || entry.score >= day.best.score) return { ...day, best: entry };
  // a better earlier run keeps the share card, but the server's dailyRank
  // always reflects today's BEST run, so refresh the stored rank regardless
  return { ...day, best: { ...day.best, rank: result.rank ?? day.best.rank } };
}

/**
 * Record a finished daily run in its stored day. `attempt` is the run's own number
 * when the caller knows it (a retry may have started since).
 */
export function recordDailyResult(result: DailyResult, date = patrolDayString()): DailyBestResult {
  const state = withDailyResult(loadDailyDay(date), result);
  saveDailyDay(state);
  return state.best;
}

/** What one flight found as the best when it ended, and what it made itself. Kept in memory with the flight. */
export interface Landing<T> {
  /** Can itself be a flight refused later: it is then corrected. */
  before: T;
  own: T;
}

/**
 * Replay a best without one refused flight. Two flights can have the same numbers, so a value alone never says
 * whose it is: `later` are the other flights that could have set this best since, oldest first, without the
 * refused ones. Corrects what they found, and returns what to put in place of a best that is still `gone`'s.
 */
function replayWithout<T>(gone: Landing<T>, later: Landing<T>[], same: (a: T, b: T) => boolean, beats: (a: T, b: T) => boolean): (now: T) => T {
  let best = gone.before;
  for (const next of later) {
    if (same(next.before, gone.own)) next.before = best;
    best = beats(next.own, next.before) ? next.own : next.before;
  }
  // a later flight with the same numbers holds it in its own right
  const held = later.some((next) => same(next.own, gone.own));
  return (now) => (same(now, gone.own) && !held ? best : now);
}

type DayBest = DailyBestResult | null;

/** The best of a day without a refused flight. `later`: the same pilot's, the same day. */
export function dayBestWithout(gone: Landing<DayBest>, later: Landing<DayBest>[]): (now: DayBest) => DayBest {
  // as withDailyResult: the newer of two equal scores is kept
  return replayWithout(gone, later, sameFlight, (a, b) => !b || (!!a && a.score >= b.score));
}

/** One flight's go at the device's all-time records, which are shared by every pilot and tab. */
export interface RecordLanding {
  mode: GameMode;
  score: Landing<number>;
  time: Landing<number>;
}

/**
 * Take a refused flight out of the device's records. `later`: this page's flights since, whoever flew them.
 * A record is rewritten only while it still holds the refused value, so a better one saved since stays.
 */
export function dropRecords(gone: RecordLanding, later: RecordLanding[]): void {
  const since = later.filter((r) => r.mode === gone.mode);
  const settle = (key: "score" | "time", now: number, store: (v: number, mode: GameMode) => void): void => {
    if (gone[key].own <= gone[key].before) return; // it never held this one
    const left = replayWithout(gone[key], since.map((r) => r[key]), (a, b) => a === b, (a, b) => a > b)(now);
    if (left !== now) store(left, gone.mode);
  };
  settle("score", loadBestScore(gone.mode), saveBestScore);
  settle("time", loadBestTime(gone.mode), saveBestTime);
}

/** Store a day record changed by the caller, who has checked whose it is. */
export function changeDailyDay(date: string, change: (day: DailyAttempts) => DailyAttempts): void {
  saveDailyDay(change(loadDailyDay(date)));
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
