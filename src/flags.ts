// Switch registry, client side. Same resolution algorithm as server/flags.mjs
// (pinned by scripts/test-flag-parity.ts), like patrolDate.ts / patrolDate.mjs.
//
// Rules for the run are resolved ONCE, in startRun(), from the run's patrol
// date, so a board never mixes rules and past-day replays keep that day's
// rules. Rows from the server are self-contained (params fully materialized at
// write time): this file uses them as-is and never re-merges or re-clamps.
// A param added in a later bundle must have a no-op default and be read only
// when present (`params.forms.starshell?.on === true`).

import registry from "../server/flags-registry.json";
import { nextPatrolMidnight, patrolDateStr } from "./patrolDate";

// --- types ---

/** A tunable form entry: `on` plus numeric/boolean knobs. */
export type FormParams = { on: boolean } & Record<string, number | boolean>;

/** OVERDRIVE rules, exactly the registry's `overdrive` params. */
export interface OverdriveParams {
  chargePerGraze: number;
  razorClearance: number;
  razorGrazeScale: number;
  outerClearance: number;
  outerGrazeScale: number;
  chargePerKill: number;
  maxKillChargePerSec: number;
  killChargeLockout: number;
  drainDelay: number;
  drainPerSec: number;
  hotDroneSpeedScale: number;
  hotRadius: number;
  hotMaxSeconds: number;
  burstRadius: number;
  mutatorHooks: boolean;
  /** Full charge waits (armed) until no hostile drone is in the graze band. Absent in older rows: false (as before). */
  armWhenClear?: boolean;
  forms: {
    pulse: { on: boolean; fanCount: number; fanSpreadDeg: number };
    shield: { on: boolean; radiusScale: number; refund: number };
    freeze: { on: boolean; radiusScale: number; chainRadius: number; chainMax: number };
    magnet: { on: boolean; maxPull: number };
    shockwave: { on: boolean; echoDelay: number; echoScale: number };
    missiles: { on: boolean; count: number; maxAlive: number };
    /** Phase 1b entries: absent in older rows, read only when present. */
    starshell?: FormParams;
    arc?: FormParams;
    autocannon?: FormParams;
    meteors?: FormParams;
    /** Generation 2 mutator-power forms (see `capsSince` in the registry). */
    razor?: FormParams;
    thunder?: FormParams;
    cloak?: FormParams;
    flare?: FormParams;
    ion?: FormParams;
    howlers?: FormParams;
    vortex?: FormParams;
  };
  /** Generation 2: scale of the swarm heat when a mutator keeps it always hot. Absent in older rows: 1. */
  alwaysHotScale?: number;
  /** Generation 3: track minimum clearance in band and allow outer -> mid -> razor upgrade inside cooldown. Absent in older rows: false. */
  bestClearanceInBand?: boolean;
  /** Generation 3: smoothly drain charge at hotMaxSeconds instead of hard-wiping to 0. Absent in older rows: false. */
  smoothHotDecay?: boolean;
  /**
   * Generation 4: the live Daily Patrol (ranked and its unranked practice, web and app) flies the
   * patrol flight (src/patrolFlight.ts). Absent in older rows: false. Read through
   * `dailyFlightRules` only.
   */
  dailyFlight?: boolean;
}
export type OverdriveRules = OverdriveParams;

export interface RunRules {
  rulesetId: string;
  overdrive: OverdriveRules | null;
  /** Unscored: a `?flags=` or creator preview run. Never submits. */
  preview: boolean;
}

export interface OverdriveFxParams {
  heatTint: boolean;
  formPopup: boolean;
  stings: boolean;
}
export interface HudParams {
  chainBar: boolean;
  pops: boolean;
  vignette: boolean;
  stickFade: boolean;
  killPopMinChain: number;
  vignetteMaxAlpha: number;
  /** Phase 1b entries, read only when present. */
  bezel?: boolean;
  edgeRadar?: boolean;
  hitStop?: boolean;
  hitStopShieldMs?: number;
  sky?: boolean;
  paceChip?: boolean;
  /** Growth-readiness visual and feel knobs, read only when present (`=== true`). */
  defaultRibbon?: boolean;
  streakParticles?: boolean;
  offensiveHitStop?: boolean;
  microShakeDefault?: boolean;
}
export interface ResultParams {
  deathMoment: boolean;
  resultV2: boolean;
  freezeMs: number;
  shareV2?: boolean;
  stories?: boolean;
}

/** Web lobby v3 (ui.lobby). Sub-switches default true; the whole layer is gated by `enabled`. */
export interface LobbyParams {
  tabBar: boolean;
  briefing: boolean;
  pilotTab: boolean;
  /**
   * Website only, read with `=== true` (rows written before these existed hold none: off).
   * `dayReport`: the day's best and what this device measured, on Patrol Complete.
   * `creatorContact`: "Talk to the creator" on the lobby, menu, settings and both results.
   * `updatesDot`: a "What's new" label with its unread dot on the lobby (never a popup for gated entries).
   * `creatorNote`: the one-time note from Lucas, for pilots with `creatorNoteDays` patrol days (counted by the server).
   */
  dayReport?: boolean;
  creatorContact?: boolean;
  updatesDot?: boolean;
  creatorNote?: boolean;
  creatorNoteDays?: number;
}

/** The ui.lobby day report, contact, What's new and creator note layer on this page. Never in the app binaries. */
export interface DayUiFeatures {
  dayReport: boolean;
  creatorContact: boolean;
  updatesDot: boolean;
  creatorNote: boolean;
}

/** Off unless ui.lobby is on with the param explicitly true, and never in an app build. */
export function dayUiFeatures(lobby: LobbyParams | null, appBinary: boolean): DayUiFeatures {
  const on = (v: unknown): boolean => !appBinary && !!lobby && v === true;
  return {
    dayReport: on(lobby?.dayReport),
    creatorContact: on(lobby?.creatorContact),
    updatesDot: on(lobby?.updatesDot),
    creatorNote: on(lobby?.creatorNote),
  };
}

/** Challenge links (ui.challenge). Sub-switches default true; the whole layer is gated by `enabled`. Read each with `=== true`. */
export interface ChallengeParams {
  mint: boolean;
  lobbyBanner: boolean;
  paceTarget: boolean;
  resultLine: boolean;
  challengeBack: boolean;
  ogMeta: boolean;
}

/**
 * App Store web shell (app.shell). The whole layer is gated by `enabled`; the sub-switches only
 * narrow the matching ui.lobby / ui.result params (AND), so read each with `!== false`.
 */
export interface AppShellParams {
  minShell?: number;
  briefing?: boolean;
  pilotTab?: boolean;
  stories?: boolean;
}

/** App Store rating prompt (app.review). Thresholds are read with `??` so a row missing a key keeps the default. */
export interface AppReviewParams {
  minSessions?: number;
  minRunSeconds?: number;
  onMedal?: boolean;
  onPersonalBest?: boolean;
}

/** Daily Orders (the `orders` gameplay-kind switch). Targets and merit are registry params. */
export interface OrdersParams {
  meritEasy: number;
  meritMedium: number;
  meritHard: number;
  pool: Record<string, { on: boolean; target: number }>;
}

/** Server anti-griefing floor (anticheat, client/ops kind). Same-day toggleable, never enters the ruleset. */
export interface AnticheatParams {
  runToken: boolean;
  minWallClockRatio: number;
  maxRankedSeconds: number;
  allowLegacyTokenless: boolean;
  tokenlessMaxScore: number;
  authPerMinIp: number;
  authPerHourIp: number;
  challengeEventCapPerIpDay: number;
}

/** Daily Patrol fairness cap (daily.fairness, gameplay kind, date-bound). Never enters the ruleset. */
export interface DailyFairnessParams {
  rankedAttempts: number;
  unrankedAfterCap: boolean;
  enforceForGold: boolean;
}

/** Date-bound medal calibration (medals.v2, gameplay kind). Always resolved by patrol date. Never enters the ruleset. */
export interface MedalsV2Params {
  copper: number;
  silver: number;
  gold: number;
  invertDifficultyFactor: boolean;
}

/** Date-bound daily filler bots v2 (bots.v2, gameplay kind). Resolved by patrol date so past boards never rewrite. */
export interface BotsV2Params {
  scaleByMutator: boolean;
  realisticTimes: boolean;
  tiltRatioPct: number;
  expandedNames: boolean;
}

/** Web Audio craft layer (ui.audio). Sub-switches default true; gated by `enabled`. */
export interface AudioParams {
  compressor: boolean;
  sharedNoise: boolean;
  killVoiceLimit: number;
  filteredSynths: boolean;
}

/** Cold-arrival and WebView funnel layer (ui.funnel). Sub-switches default true; gated by `enabled`. */
export interface FunnelParams {
  skipIntroGate: boolean;
  skipControlModalAfterFirst: boolean;
  skippableFirstFlight: boolean;
  skipFirstFlightOnChallenge: boolean;
  webViewAuthFallback: boolean;
  guestChallengeMint: boolean;
  briefingMs: number;
}

/** The `ui.*` presentation flags for today. null = off. */
export interface ClientFlags {
  overdriveFx: OverdriveFxParams | null;
  hud: HudParams | null;
  result: ResultParams | null;
  lobby: LobbyParams | null;
  challenge: ChallengeParams | null;
  audio: AudioParams | null;
  funnel: FunnelParams | null;
}

/** The two app-only switches. Kept out of `ClientFlags` so the website's snapshot never carries them. */
export interface AppFlags {
  appShell: AppShellParams | null;
  appReview: AppReviewParams | null;
}

export interface FlagRow {
  id: number;
  from: string;
  enabled: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  params: any;
  hash: string;
}

export interface ResolvedFlag {
  versionId: string;
  enabled: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  params: any;
  hash: string;
}

export interface FeaturesPayload {
  schema: number;
  today: string;
  flags: Record<string, { kind: string; versions: FlagRow[] }>;
}

interface PreviewFlag {
  enabled: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  params?: any;
}
export interface CreatorPreviewPayload {
  flags: Record<string, PreviewFlag>;
  expiresAt: number;
}

export interface RunRulesContext {
  daily?: boolean;
  training?: boolean;
  gameMode?: string;
  sandbox?: boolean;
  /** `?flags=` result from parsePreviewFlags (only pass it when the gate is open). */
  previewFlags?: Record<string, boolean>;
}

// --- registry views ---

type RegistryFlag = {
  kind: string;
  area: string;
  default: { enabled: boolean; params: unknown };
  bounds: Record<string, [number, number]>;
};
const REGISTRY = registry as unknown as {
  schema: number;
  capsSince?: Record<string, Record<string, number>>;
  flags: Record<string, RegistryFlag>;
};

/**
 * Engine generation of this bundle: the highest `since` generation in the
 * registry's `capsSince` (1 when none). Computed, never hand-written, so a
 * param added with a new generation moves it by itself.
 */
export const ENGINE_GEN: number = Math.max(
  1,
  ...Object.values(REGISTRY.capsSince ?? {}).flatMap((m) => Object.values(m)),
);

export const FLAG_KEYS: string[] = Object.keys(REGISTRY.flags);

const defaultParams = (key: string): unknown => REGISTRY.flags[key]?.default.params;

/** Rules while every switch is off: what the game was before the registry. */
export const BASE_RULES: RunRules = Object.freeze({
  rulesetId: "base",
  overdrive: null,
  preview: false,
}) as RunRules;

/** Build rules from bundled defaults plus overrides (tests, tools, `?flags=`). */
export function rulesFromDefaults(overrides: Record<string, boolean> = {}): RunRules {
  const on = overrides.overdrive ?? REGISTRY.flags.overdrive.default.enabled;
  return {
    rulesetId: on ? "overdrive@d#default" : "base",
    overdrive: on ? (structuredClone(defaultParams("overdrive")) as OverdriveRules) : null,
    preview: false,
  };
}

// --- pure resolution (mirrors server/flags.mjs resolveFlag / rulesetIdFor) ---

/**
 * Greatest `from <= date`, ties by greatest id. No row: the bundled default,
 * versionId "d". Returns null for an unknown key.
 */
export function resolveFlagFrom(key: string, date: string, rows: FlagRow[] | undefined): ResolvedFlag | null {
  let best: FlagRow | null = null;
  for (const r of rows ?? []) {
    if (r.from > date) continue;
    if (!best || r.from > best.from || (r.from === best.from && r.id > best.id)) best = r;
  }
  if (best) return { versionId: String(best.id), enabled: !!best.enabled, params: best.params, hash: best.hash };
  const def = REGISTRY.flags[key];
  if (!def) return null;
  return { versionId: "d", enabled: !!def.default.enabled, params: def.default.params, hash: "default" };
}

/** `"base"` while overdrive resolves off, else `overdrive@<id>#<hash>`. */
export function rulesetIdFrom(date: string, overdriveRows: FlagRow[] | undefined): string {
  const r = resolveFlagFrom("overdrive", date, overdriveRows);
  if (!r || !r.enabled) return "base";
  return `overdrive@${r.versionId}#${r.hash}`;
}

// --- remote state ---

const CACHE_KEY = "orion.flags.v1";
const CACHE_FRESH_MS = 24 * 3600 * 1000;

let remote: FeaturesPayload | null = null;
let remoteFetchedAt = 0;
let creatorPreview: CreatorPreviewPayload | null = null;
let waited = false;
let snapshotCache: { date: string; stamp: number; cp: boolean; flags: ClientFlags } | null = null;
let todayCache: { date: string; until: number } | null = null;

/** Today's patrol date, recomputed only after the next PT midnight (the formatter is costly per frame). */
function patrolToday(): string {
  const now = Date.now();
  if (!todayCache || now >= todayCache.until) {
    const d = new Date(now);
    todayCache = { date: patrolDateStr(d), until: nextPatrolMidnight(d).getTime() };
  }
  return todayCache.date;
}
let stamp = 0;
const waiters: Array<() => void> = [];
/** Why the flags changed, when a listener must know: a sign-out already has a next screen of its own. */
export type FlagsChangeReason = "sign-out";
type FlagsListener = (reason?: FlagsChangeReason) => void;
const listeners: FlagsListener[] = [];

function validRow(r: unknown): r is FlagRow {
  const o = r as FlagRow;
  return (
    !!o &&
    typeof o.id === "number" &&
    typeof o.from === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(o.from) &&
    typeof o.enabled === "boolean" &&
    !!o.params &&
    typeof o.params === "object" &&
    typeof o.hash === "string"
  );
}

function validPayload(p: unknown): p is FeaturesPayload {
  const o = p as FeaturesPayload;
  if (!o || typeof o !== "object" || o.schema !== 1 || typeof o.flags !== "object" || !o.flags) return false;
  for (const f of Object.values(o.flags)) {
    if (!f || !Array.isArray(f.versions) || !f.versions.every(validRow)) return false;
  }
  return true;
}

function changed(reason?: FlagsChangeReason): void {
  stamp++;
  snapshotCache = null;
  for (const fn of listeners) fn(reason);
}

/** Subscribe to remote/preview changes (main re-syncs its preview state). */
export function onFlagsChange(fn: FlagsListener): void {
  listeners.push(fn);
}

function loadCache(): void {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return;
    const j = JSON.parse(raw) as { fetchedAt?: number; payload?: unknown };
    if (j && typeof j.fetchedAt === "number" && validPayload(j.payload)) {
      remote = j.payload;
      remoteFetchedAt = j.fetchedAt;
    }
  } catch {
    // unreadable cache: ignore, defaults apply
  }
}
if (typeof localStorage !== "undefined") loadCache();

/** Store a `features` block from GET /api/config. Malformed payloads are ignored. */
export function setRemoteFeatures(payload: unknown): void {
  if (!validPayload(payload)) return;
  remote = payload;
  remoteFetchedAt = Date.now();
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ fetchedAt: remoteFetchedAt, payload }));
  } catch {
    // storage full or unavailable
  }
  changed();
  for (const w of waiters.splice(0)) w();
}

/** True when a fresh (under 24 h) copy of the rows is in memory. */
function flagsFresh(): boolean {
  return remote !== null && Date.now() - remoteFetchedAt < CACHE_FRESH_MS;
}

/** True once any rows are in memory (fresh, or a stale cache). False = no server answer and no cache yet. */
export function flagsLoaded(): boolean {
  return remote !== null;
}

/** Whether a launch should wait for flags first (stale or no cache, not yet waited). */
export function flagsNeedWait(): boolean {
  return !waited && !flagsFresh();
}

/** Resolve when fresh rows are in, or after `timeoutMs`, whichever comes first. Never rejects. */
export function flagsReady(timeoutMs: number): Promise<void> {
  if (flagsFresh()) {
    waited = true;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    const done = (): void => {
      waited = true;
      resolve();
    };
    waiters.push(done);
    setTimeout(() => {
      const i = waiters.indexOf(done);
      if (i >= 0) waiters.splice(i, 1);
      done();
    }, timeoutMs);
  });
}

/** Creator preview from GET /api/me; null clears it. Applied only while unexpired. */
export function setCreatorPreview(p: unknown, reason?: FlagsChangeReason): void {
  const o = p as CreatorPreviewPayload | null;
  if (o && typeof o === "object" && typeof o.expiresAt === "number" && o.flags && typeof o.flags === "object") {
    creatorPreview = o;
  } else {
    creatorPreview = null;
  }
  changed(reason);
}

/** The armed creator preview, or null when none or expired. */
export function activeCreatorPreview(now = Date.now()): CreatorPreviewPayload | null {
  if (!creatorPreview || creatorPreview.expiresAt <= now) return null;
  return Object.keys(creatorPreview.flags).length > 0 ? creatorPreview : null;
}

/** `?flags=overdrive:on,ui.hud:off` to `{ overdrive: true, "ui.hud": false }`. Unknown keys dropped. */
export function parsePreviewFlags(search: string): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  const raw = new URLSearchParams(search).get("flags");
  if (!raw) return out;
  for (const part of raw.split(",")) {
    const [k, v] = part.trim().split(":");
    if (!k || !REGISTRY.flags[k]) continue;
    if (v === "on" || v === "off") out[k] = v === "on";
  }
  return out;
}

// --- resolution against live state ---

/** One flag for a patrol date from the remote rows (bundled default when none). */
export function resolveFlag(key: string, patrolDate: string): ResolvedFlag | null {
  return resolveFlagFrom(key, patrolDate, remote?.flags[key]?.versions);
}

/** The effective flag after previews. `previewed` is true when a preview changed it. */
function effectiveFlag(
  key: string,
  patrolDate: string,
  previewFlags: Record<string, boolean> | undefined,
): { flag: ResolvedFlag; previewed: boolean } | null {
  const base = resolveFlag(key, patrolDate);
  if (!base) return null;
  let flag = base;
  let previewed = false;
  const cp = activeCreatorPreview();
  const cpFlag = cp?.flags[key];
  if (cpFlag && typeof cpFlag.enabled === "boolean") {
    flag = {
      versionId: "p",
      enabled: cpFlag.enabled,
      params: cpFlag.params ?? defaultParams(key),
      hash: "preview",
    };
    previewed = true;
  }
  if (previewFlags && key in previewFlags) {
    const useRow = flag.versionId !== "d" && flag.versionId !== "p";
    flag = {
      versionId: "p",
      enabled: previewFlags[key],
      params: useRow ? flag.params : defaultParams(key),
      hash: "preview",
    };
    previewed = true;
  }
  return { flag, previewed };
}

/**
 * Rules for a run, resolved once at startRun. The tutorial sandbox is always
 * BASE_RULES. Any active preview (creator or `?flags=`) makes the run an
 * unscored preview, prefixed `preview:`.
 */
export function resolveRunRules(patrolDate: string, ctx: RunRulesContext = {}): RunRules {
  if (ctx.sandbox) return BASE_RULES;
  const od = effectiveFlag("overdrive", patrolDate, ctx.previewFlags);
  const anyPreview =
    activeCreatorPreview() !== null || Object.keys(ctx.previewFlags ?? {}).length > 0;
  const on = !!od && od.flag.enabled;
  const baseId = on && od ? `overdrive@${od.flag.versionId}#${od.flag.hash}` : "base";
  if (!on && !anyPreview) return BASE_RULES;
  return {
    rulesetId: anyPreview ? `preview:${baseId}` : baseId,
    overdrive: on && od ? (structuredClone(od.flag.params) as OverdriveRules) : null,
    preview: anyPreview,
  };
}

/**
 * The ruleset string a bundle stamps on a submitted run: the base id as is, any
 * other id with `+g<ENGINE_GEN>`. `rulesetId` itself stays unchanged (client and
 * server parity compare it); the suffix tells the server what this bundle can
 * play. Scores are accepted with any stamp.
 *
 * `standardDaily`: this run was a Daily that did NOT fly the patrol flight. On a
 * row that carries the flight (an archive day) its id then ends in
 * `:standard`, so the day report counts it as a ruleset mismatch instead of a
 * flight. The generation stays the bundle's real one (it is not an old bundle).
 * Reporting only: nothing about the score, the board or a retry reads it.
 */
export function rulesetStamp(rules: RunRules, standardDaily = false): string {
  if (rules.rulesetId === "base") return "base";
  const course = standardDaily && dailyFlightRules(rules) ? ":standard" : "";
  return `${rules.rulesetId}${course}+g${ENGINE_GEN}`;
}

/**
 * Whether the run's pinned rules carry the patrol flight (`overdrive.dailyFlight`,
 * generation 4). Only the rules resolved at launch decide, so a row written
 * mid-flight never changes the flight in progress. Where it applies (the live
 * Daily only) is `flightApplies` in patrolFlight.ts.
 */
export function dailyFlightRules(rules: RunRules): boolean {
  return rules.overdrive?.dailyFlight === true;
}

/**
 * Whether a finished run may touch local personal state (best score/time, run
 * count, attempt refund). False for any preview: a preview run is unscored and
 * never spent an attempt.
 */
export function shouldRecordLocalBest(rules: RunRules, previewActive = false): boolean {
  return !rules.preview && !previewActive;
}

/** True when a finished run may be sent to the server. Pure, so tests can pin it. */
export function shouldSubmit(rules: RunRules, opts: { previewActive?: boolean } = {}): boolean {
  return !rules.preview && !opts.previewActive;
}

/**
 * `orders` params for a patrol date (honors a creator preview and `?flags=`),
 * or null when the switch is off. `orders` is gameplay-kind and date-bound, so
 * the date matters (past days keep that day's pool).
 */
export function ordersParamsFor(patrolDate: string, previewFlags?: Record<string, boolean>): OrdersParams | null {
  const e = effectiveFlag("orders", patrolDate, previewFlags && Object.keys(previewFlags).length > 0 ? previewFlags : undefined);
  return e && e.flag.enabled ? (e.flag.params as OrdersParams) : null;
}

/** `mutators.overlay` params: per overlay-entry on/off. Read each with `=== true`. */
export interface MutatorOverlayParams {
  entries?: Record<string, { on?: boolean }>;
}

/**
 * Whether the overlay Daily Mutator `id` may replace the legacy pick on a patrol
 * date (the `mutators.overlay` switch for that date, per entry). Off with no row,
 * which is also what every older bundle flies. Wired into `setOverlayGate`.
 */
export function overlayEntryOn(patrolDate: string, id: string, previewFlags?: Record<string, boolean>): boolean {
  const pf = previewFlags && Object.keys(previewFlags).length > 0 ? previewFlags : undefined;
  const e = effectiveFlag("mutators.overlay", patrolDate, pf);
  return !!e && e.flag.enabled && (e.flag.params as MutatorOverlayParams | undefined)?.entries?.[id]?.on === true;
}

/**
 * `daily.fairness` params for a patrol date (honors a creator preview and
 * `?flags=`), or null when the switch is off. Date-bound gameplay switch.
 */
export function dailyFairnessParamsFor(
  patrolDate: string,
  previewFlags?: Record<string, boolean>,
): DailyFairnessParams | null {
  const pf = previewFlags && Object.keys(previewFlags).length > 0 ? previewFlags : undefined;
  const e = effectiveFlag("daily.fairness", patrolDate, pf);
  return e && e.flag.enabled ? (e.flag.params as DailyFairnessParams) : null;
}

/**
 * `medals.v2` params for a patrol date (honors a creator preview and `?flags=`),
 * or null when the switch is off. Always resolved by patrol date so past Patrol
 * Calendar days keep their historical medal thresholds.
 */
export function medalsV2ParamsFor(
  patrolDate: string,
  previewFlags?: Record<string, boolean>,
): MedalsV2Params | null {
  const pf = previewFlags && Object.keys(previewFlags).length > 0 ? previewFlags : undefined;
  const e = effectiveFlag("medals.v2", patrolDate, pf);
  return e && e.flag.enabled ? (e.flag.params as MedalsV2Params) : null;
}

/**
 * `bots.v2` params for a patrol date (honors a creator preview and `?flags=`),
 * or null when the switch is off. Date-bound so past boards never rewrite.
 */
export function botsV2ParamsFor(
  patrolDate: string,
  previewFlags?: Record<string, boolean>,
): BotsV2Params | null {
  const pf = previewFlags && Object.keys(previewFlags).length > 0 ? previewFlags : undefined;
  const e = effectiveFlag("bots.v2", patrolDate, pf);
  return e && e.flag.enabled ? (e.flag.params as BotsV2Params) : null;
}

/** `daily.lateFinish` as the server last sent it. The server decides; this only words the guest result. */
export function dailyLateFinishOn(): boolean {
  return effectiveFlag("daily.lateFinish", patrolToday(), undefined)?.flag.enabled === true &&
    anticheatParams()?.runToken === true;
}

/** `scores.safeRetry` as the server last sent it. */
export function safeRetryOn(): boolean {
  return effectiveFlag("scores.safeRetry", patrolToday(), undefined)?.flag.enabled === true;
}

/** `anticheat` params for today (same-day ops/client switch), or null when off. */
export function anticheatParams(previewFlags?: Record<string, boolean>): AnticheatParams | null {
  const pf = previewFlags && Object.keys(previewFlags).length > 0 ? previewFlags : undefined;
  const e = effectiveFlag("anticheat", patrolToday(), pf);
  return e && e.flag.enabled ? (e.flag.params as AnticheatParams) : null;
}

/** `ui.audio` params for today, or null when off. */
export function audioParams(previewFlags?: Record<string, boolean>): AudioParams | null {
  return clientFlagsSnapshot(previewFlags).audio;
}

/** `ui.funnel` params for today, or null when off. */
export function funnelParams(previewFlags?: Record<string, boolean>): FunnelParams | null {
  return clientFlagsSnapshot(previewFlags).funnel;
}

/** The `ui.*` flags for today, cached per patrol date until flags change. */
export function clientFlagsSnapshot(preview?: Record<string, boolean>): ClientFlags {
  const previewFlags = preview && Object.keys(preview).length > 0 ? preview : undefined;
  const today = patrolToday();
  const cp = activeCreatorPreview() !== null; // flips on expiry with no change event
  if (!previewFlags && snapshotCache && snapshotCache.date === today && snapshotCache.stamp === stamp && snapshotCache.cp === cp) {
    return snapshotCache.flags;
  }
  const pick = <T>(key: string): T | null => {
    const e = effectiveFlag(key, today, previewFlags);
    return e && e.flag.enabled ? (e.flag.params as T) : null;
  };
  const flags: ClientFlags = {
    overdriveFx: pick<OverdriveFxParams>("ui.overdriveFx"),
    hud: pick<HudParams>("ui.hud"),
    result: pick<ResultParams>("ui.result"),
    lobby: pick<LobbyParams>("ui.lobby"),
    challenge: pick<ChallengeParams>("ui.challenge"),
    audio: pick<AudioParams>("ui.audio"),
    funnel: pick<FunnelParams>("ui.funnel"),
  };
  if (!previewFlags) snapshotCache = { date: today, stamp, cp, flags };
  return flags;
}

/**
 * `app.shell` and `app.review` for today (honors a creator preview and `?flags=` like the ui.*
 * flags). Read only by the App Store shell; uncached because it runs at boot and once per result.
 */
export function appFlags(preview?: Record<string, boolean>): AppFlags {
  const previewFlags = preview && Object.keys(preview).length > 0 ? preview : undefined;
  const today = patrolToday();
  const pick = <T>(key: string): T | null => {
    const e = effectiveFlag(key, today, previewFlags);
    return e && e.flag.enabled ? (e.flag.params as T) : null;
  };
  return { appShell: pick<AppShellParams>("app.shell"), appReview: pick<AppReviewParams>("app.review") };
}

/** Test seam: drop all remote and preview state. */
export function resetFlagsForTest(): void {
  remote = null;
  remoteFetchedAt = 0;
  creatorPreview = null;
  waited = false;
  snapshotCache = null;
  todayCache = null;
  stamp++;
}
