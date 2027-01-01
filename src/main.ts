import "./style.css";
import "./styles/result.css"; // result v2 + death-moment slide (ui.result)
import "./styles/pilot.css"; // pilot dossier (lobby v3 PILOT tab)
import "./styles/lobby.css"; // lobby v3 + tab bar (ui.lobby)
import "./styles/briefing.css"; // mission briefing (ui.lobby.briefing)
import "./styles/orders.css"; // orders panel, result block, ladder, board chips (orders)
import { Api, ApiError, COUNT_UNKNOWN, sameSignIn, type BoardMode, type DailyCombinedResponse, type DailyHistoryEntry, type DailyTodayInfo, type PaywallSource, type PaywallStep, type SignIn, type SubmitResult } from "./api";
import { AudioSystem, PATROL_COMPLETE_TRACK, PATROL_COMPLETE_VOLUME } from "./audio";
import { badgeInfo } from "./badges";
import { CommunityUi } from "./community";
import { FIXED_DT, DIRECT_CRUISE, PALETTE, POWERS, POWER_COLORS, POWER_HINTS, POWER_NAMES, TILT_MAX_DEG, type GameMode } from "./config";
import { guessCountry } from "./countries";
import { isThirdPartyCrashNoise } from "./crashFilter";
import {
  dayInfoFor,
  daysInMonth,
  leadingPadding,
  maxDateStr,
  monthLabel,
  nextMonthOf,
  prevMonthOf,
  utcDateStr,
  type MonthKey,
} from "./dailyHistory";
import { createWorld, resizeWorld, DEATH_TO_GAMEOVER_SECONDS } from "./gameState";
import { closestCallLabel } from "./highlights";
import {
  appFlags,
  clientFlagsSnapshot,
  dailyFairnessParamsFor,
  dailyFlightRules,
  dayUiFeatures,
  resolveFlag,
  dailyLateFinishOn,
  flagsLoaded,
  flagsNeedWait,
  flagsReady,
  onFlagsChange,
  overlayEntryOn,
  parsePreviewFlags,
  resolveRunRules,
  safeRetryOn,
  shouldSubmit,
  shouldRecordLocalBest,
  rulesetStamp,
  ordersParamsFor,
  activeCreatorPreview,
  type ChallengeParams,
  type DailyFairnessParams,
} from "./flags";
import {
  bannerModel,
  challengeResultModel,
  claimEvent,
  eventStoreScope,
  firstFlightLine,
  loadChallengeContext,
  mintedUrl,
  paceTargetFor,
  parseChallengePath,
  shouldMint,
  storeChallengeContext,
  targetFromResolve,
  versusFor,
  type BannerModel,
  type ChallengeResultModel,
  type ChallengeStep,
  type ChallengeTarget,
} from "./challenge";
import * as feel from "./feel";
import * as overdriveFx from "./fx/overdriveFx";
import * as deathFx from "./fx/deathFx";
import * as orders from "./orders";
import * as pace from "./pace";
import * as briefing from "./lobby/briefing";
import { Input, isTypingTarget } from "./input";
import { sanitizeCallsignForDisplay, sanitizePinnedRow } from "./nickname";
import { nextPatrolMidnight, patrolDateStr } from "./patrolDate";
import { clamp01, hashString, setRunSeed } from "./math";
import { medalForScore, medalThresholdsFor, nextMedalHint } from "./medals";
import { BOARD_MAX_ROWS, goalLine, goalRivals, goalUsesBoard, guestRankLine, type DatedGoalBoard, type GoalBoardEntry } from "./gameOverGoal";
import {
  buildClipSidecar,
  clipSidecarBasename,
  isIosWebKit,
  type ClipSidecar,
  type ClipSidecarPower,
} from "./clipSidecar";
import {
  clearActiveMutators,
  getActiveMutators,
  getMutatorById,
  getMutatorsForDate,
  getMutatorsForDateStr,
  invalidateOverlayCache,
  mutatorViewScale,
  setActiveMutators,
  setOverlayGate,
  MUTATOR_POOL,
  type Mutator,
} from "./mutators";
import { Particles } from "./particles";
import { PatrolFlight } from "./patrolFlight";
import {
  buildDayReport,
  dropDayMeasures,
  loadDayMeasures,
  previousPatrolBest,
  previousPatrolDate,
  recordRunMeasure,
  sameMeasureOwner,
  type DayReport,
} from "./dayReport";
import type { UpdateFeature } from "./updates";
import { Popups } from "./popups";
import { Renderer, type TransitionFx } from "./render";
import { equippedTrail, type TrailCosmetic } from "./cosmetics";
import {
  clipExtension,
  saveClipToDevice,
  startDisplayRecording,
  startRecording,
  type RecordingHandle,
} from "./recorder";
import {
  effectiveEffects,
  effectiveScreenShake,
  hasSavedScreenShake,
  loadBestScore,
  loadBestTime,
  loadControlPrefs,
  loadFirstFlightDone,
  loadGameMode,
  loadKeyBindings,
  loadRunCount,
  loadSettings,
  saveGameMode,
  nextSenseLevel,
  assignKey,
  bareBest,
  bumpRunCount,
  changeDailyDay,
  dayBestWithout,
  dropRecords,
  filedAndQuits,
  sameFlight,
  saveBestScore,
  saveBestTime,
  saveControlPrefs,
  saveKeyBindings,
  saveSettings,
  consumeCreatorNote,
  consumePatrolCompletePopup,
  hasShownPatrolComplete,
  markPatrolCompleteShown,
  earlyAttempt,
  loadDailyDay,
  firstFlightHint,
  loadDailyAttempts,
  loadDailyHistory,
  markFirstFlightDone,
  raiseDailyDay,
  recordDailyQuit,
  recordDailyResult,
  refundDailyAttempt,
  renumberDailyBest,
  restoreDailyDay,
  sameDailyOwner,
  shouldStartFirstFlight,
  syncDailyAttemptsFromServer,
  useDailyAttempt,
  withDailyResult,
  withEarlyFlights,
  withKnownDay,
  withServerDay,
  withAttemptOf,
  DAILY_ATTEMPTS_KEY,
  DAILY_FREE_DEATH_SECONDS,
  DAILY_MAX_ATTEMPTS,
  DEFAULT_KEYBINDS,
  FIRST_FLIGHT_SECONDS,
  formatKeyCode,
  type BooleanSetting,
  type DailyAttempts,
  type DailyBestResult,
  type DailyDayLog,
  type DailyOwner,
  type EarlyFlights,
  type KeyBindings,
  type Landing,
  type RecordLanding,
} from "./save";
import {
  dailyNumber,
  sharePatrol,
  DAILY_EPOCH_DATE,
  renderShareCardPng,
  buildShareText,
  SHARE_TRACE_BOX,
  type ShareStats,
  type ShareFormat,
  type ShareOutcome,
} from "./share";
import { appendDeathPoint, traceToPath, type TracePath } from "./flightTrace";
import { causeText } from "./resultView";
import {
  bootNativeShell,
  exportNativeSession,
  hapticDeath,
  isAppBinary,
  isNativePlay,
  isShellHost,
  nativeGold,
  parseNativePlay,
  parseNativePlayDate,
  parseNativeUnranked,
  parseNativeShell,
  postNativeGameOver,
  postNativeLeave,
  postNativeOpenAnalytics,
  postNativeOpenManageGold,
  postNativePremium,
  postShell,
  setNativeGold,
  setPlayChrome,
} from "./native";
import {
  parseSessionEvent,
  parseShellAppVersion,
  parseShellSessions,
  parseTierEvent,
  resolveShellDecisionWithCache,
  saveCachedShellDecision,
  shellDecision,
  shellForceAllowed,
  shellForceRequested,
  type ShellDecision,
} from "./appShell";
import { calmForReview, reviewDecision, type ReviewReason } from "./reviewPrompt";
import { TiltControl } from "./tilt";
import { Tutorial } from "./tutorial";
import type { FxContext, World } from "./types";
import { deriveGameOverRank, rankSlotHolds, Ui, type CalendarCell, type MenuCommunity, type PatrolCalendarMonth, type PatrolReportView } from "./ui";
import type { DailyLobbyInfo, RestartOffer } from "./ui";
import { buildPilotDossier, pilotDossierModel, type PilotDossierCallbacks, type PilotDossierData } from "./lobby/pilotView";
import { DAILY_HISTORY_MAX_SPAN_DAYS, patrolCalendarBoundsFor } from "./dailyHistory";
import {
  isCoarsePointerDevice,
  shouldShowControlModal,
  shouldShowGoldPatrolOnResult,
  shouldSkipFirstFlightForChallenge,
  shouldSkipIntroGate,
} from "./funnel";
import { consumeWebOverride, shouldShowPhoneLanding } from "./webGate";

type AppState =
  | "gate" // tap-to-enter splash (unlocks audio for the intro)
  | "intro" // 5s boot cinematic
  | "menu"
  | "launching"
  | "playing"
  | "paused"
  | "tutorial"
  | "gameover";

/**
 * The site's two personalities, one build:
 * - the root (surviveorion.com) is "Orion Daily" — boots straight into a
 *   Daily Patrol lobby, 3 attempts per Pacific day (local budget, incognito
 *   bypass accepted), a free Training Ground, and a shareable result card;
 * - /fullgame (or ?fullgame=1) is the full arcade game — Classic, Iron Rain,
 *   arenas, wingmates, pilot login, the works.
 * The server SPA-fallbacks every unknown path to index.html, so /fullgame
 * needs no server-side route.
 */
const FULL_GAME =
  location.pathname.replace(/\/+$/, "") === "/fullgame" ||
  new URLSearchParams(location.search).has("fullgame");
const DAILY_ONLY = !FULL_GAME;
const NATIVE_PLAY = parseNativePlay(location.search);
const IS_NATIVE_PLAY = NATIVE_PLAY !== null;
const NATIVE_AUTO = new URLSearchParams(location.search).get("nativeAuto");
const NATIVE_PATROL_DATE = IS_NATIVE_PLAY && NATIVE_PLAY === "daily" ? parseNativePlayDate(location.search) : null;
const NATIVE_ARCHIVE = !!(NATIVE_PATROL_DATE && NATIVE_PATROL_DATE !== patrolDateStr());
/** Website Gold Patrol calendar: past Daily file for this session (cleared on lobby). */
let webArchiveDate: string | null = null;
const WEB_OVERRIDE = consumeWebOverride(location.search);
const PHONE_LANDING = shouldShowPhoneLanding({
  search: location.search,
  ua: navigator.userAgent,
  protocol: location.protocol,
  nativePlay: IS_NATIVE_PLAY,
  nativeApp: isAppBinary(),
  coarsePointer: window.matchMedia("(pointer: coarse)").matches,
  innerWidth: window.innerWidth,
  sessionOverride: WEB_OVERRIDE,
});

/** Account holds Gold Patrol / admin entitlement (archive access, analytics, no upsell). */
function isGoldPatrol(): boolean {
  return nativeGold() || api.goldPatrolUnlimited;
}

/** The same for the calendar's archive: never on a tier kept from an earlier sign-in. */
function archiveGold(): boolean {
  return nativeGold() || (api.profileReady && api.goldPatrolUnlimited);
}

function setWebArchive(date: string | null): void {
  webArchiveDate = date;
}

/**
 * False once the past patrol waiting to launch may no longer fly: a profile that has loaded proves
 * its Gold is gone. Whose launch it is stays holdLaunch's to say (samePilot), as for every flight.
 */
function webArchiveAllowed(): boolean {
  return !webArchiveDate || !api.profileReady || archiveGold();
}

/** Active `daily.fairness` params for a live patrol (today's by default), or null when off. */
function todayFairness(date = patrolDateStr()): DailyFairnessParams | null {
  return dailyFairnessParamsFor(date, PREVIEW_FLAGS);
}

/** Ranked daily attempt cap for a live patrol, today's by default (default 3, clamped [3, 10]). */
function rankedDailyCap(date?: string): number {
  const f = todayFairness(date);
  if (!f) return DAILY_MAX_ATTEMPTS;
  const raw = Number(f.rankedAttempts);
  if (!Number.isFinite(raw)) return DAILY_MAX_ATTEMPTS;
  return Math.min(10, Math.max(3, Math.floor(raw)));
}

/**
 * True when the pilot has unlimited ranked runs on today's live board.
 * Legacy (daily.fairness off): Gold Patrol / admin are unlimited.
 * With daily.fairness on and enforceForGold true: Gold pilots share the same
 * rankedAttempts cap on today's live board (past archive days stay unlimited via isGoldPatrol).
 */
function unlimitedDailyRuns(): boolean {
  if (!isGoldPatrol()) return false;
  if (todayFairness()?.enforceForGold === true) return false;
  return true;
}

/**
 * Unlimited unranked practice replays of today's seed unlock STRICTLY AFTER
 * all ranked attempts are spent (`attemptsLeft <= 0`) when `daily.fairness`
 * is ON with `unrankedAfterCap: true`.
 */
function unrankedDailyUnlocked(): boolean {
  const f = todayFairness();
  return (
    DAILY_ONLY &&
    !PREVIEW_ACTIVE &&
    !isArchiveRun() &&
    !!f &&
    f.unrankedAfterCap === true &&
    !unlimitedDailyRuns() &&
    rankedAttemptsLeft() === 0
  );
}

function webGoldPatrolPrices(): { monthly: string; yearly: string } {
  const d = api.billingDisplay;
  return {
    monthly: d?.monthly.displayAmount ?? "$1.99 USD",
    yearly: d?.yearly.displayAmount ?? "$14.99 USD",
  };
}

/** Website Stripe checkout (never inside the app binary: play page, web shell or Capacitor). */
function webStripeBillingAvailable(): boolean {
  return api.stripeBilling && !isAppBinary();
}

/**
 * A Gold offer is shown in a lobby surface: website Stripe checkout, or in the web shell the
 * native StoreKit sheet. The offer carries no price or link of its own (see `openGoldPatrol`
 * and `goldPlatePrice`); the play page has no lobby and never calls this.
 */
function goldOfferAvailable(): boolean {
  return isShellHost() || webStripeBillingAvailable();
}

/** Website price label from the Stripe config. Never in the app: StoreKit's sheet owns the price there. */
function goldPlatePrice(): string | null {
  return webStripeBillingAvailable() ? webGoldPatrolPrices().monthly.replace(/\s*USD/i, "").trim() : null;
}

const PAYWALL_SOURCE_SET = new Set<PaywallSource>([
  "calendar_unlock",
  "archive_day",
  "guest_activate",
  "wingmates",
  "lobby_upsell",
  "patrol_complete",
  "settings",
  "gameover",
]);

let paywallSource: PaywallSource = "lobby_upsell";

function asPaywallSource(raw: unknown, fallback: PaywallSource): PaywallSource {
  return typeof raw === "string" && PAYWALL_SOURCE_SET.has(raw as PaywallSource)
    ? (raw as PaywallSource)
    : fallback;
}

function trackPaywall(step: PaywallStep, source: PaywallSource = paywallSource): void {
  if (isAppBinary()) return;
  paywallSource = source;
  api.logPaywallEvent(source, step);
}

/** `wanted`: the paywall and the sign-in that asked are still the ones up. A reply for neither redirects or counts nothing. */
async function startStripeCheckout(plan: "monthly" | "yearly", wanted = (): boolean => true): Promise<void> {
  if (isAppBinary()) throw new ApiError("Not available in the app", 403);
  try {
    const url = await api.startStripeCheckout(plan);
    if (!wanted()) return;
    trackPaywall("checkout_redirect");
    location.assign(url);
  } catch (e) {
    if (wanted()) trackPaywall("checkout_error");
    throw e;
  }
}

async function startStripePortal(): Promise<void> {
  if (isAppBinary()) throw new ApiError("Not available in the app", 403);
  const url = await api.openStripePortal();
  location.assign(url);
}

function openWebGoldPatrolPaywall(source: PaywallSource = paywallSource): void {
  if (isAppBinary()) return;
  menuFront = false; // every way out of the paywall paints the menu again
  trackPaywall("open", source);
  let checkoutInFlight = false;
  const onDismiss = (): void => {
    trackPaywall("dismiss");
    showMenu();
  };
  const showPaywallAgain = (): void => {
    ui.showGoldPatrolPaywall(webGoldPatrolPrices(), runCheckout, onDismiss);
  };
  const runCheckout = (plan: "monthly" | "yearly"): void => {
    if (checkoutInFlight) return;
    trackPaywall(plan === "monthly" ? "plan_monthly" : "plan_yearly");
    // a request below leaves in this same step: its reply is for this paywall and this sign-in only
    const screen = ui.paywallScreen;
    const signIn = api.signIn;
    // a launch keeps the paywall attached while it fades
    const inFront = (): boolean => !!screen && ui.paywallScreen === screen && state !== "launching";
    const wanted = (): boolean => inFront() && api.signIn === signIn;
    const dropReply = (): void => {
      checkoutInFlight = false;
      if (inFront()) showMenu(); // still waiting here under another sign-in: name that pilot
    };
    void (async () => {
      try {
        if (!api.signedIn) {
          trackPaywall("auth_prompt");
          community.showAuth(() => {
            showPaywallAgain();
            runCheckout(plan);
          });
          return;
        }
        if (api.isGuest) {
          trackPaywall("auth_prompt");
          community.showRecoverableUpgrade(() => {
            showPaywallAgain();
            runCheckout(plan);
          }, showPaywallAgain);
          return;
        }
        checkoutInFlight = true;
        ui.setPaywallState({ loadingPlan: plan, error: null });
        await startStripeCheckout(plan, wanted);
        if (!wanted()) dropReply();
      } catch (e) {
        if (!wanted()) return dropReply();
        checkoutInFlight = false;
        if (e instanceof ApiError && e.code === "RECOVERABLE_ACCOUNT_REQUIRED") {
          api.isGuest = true;
          community.showRecoverableUpgrade(() => {
            showPaywallAgain();
            runCheckout(plan);
          }, showPaywallAgain);
          return;
        }
        const msg = e instanceof ApiError ? e.message : "Checkout failed. Please try again.";
        ui.setPaywallState({ loadingPlan: null, error: msg });
      }
    })();
  };
  ui.showGoldPatrolPaywall(webGoldPatrolPrices(), runCheckout, onDismiss);
}

/**
 * The one router for every Gold entry (lobby plate, dossier plate, calendar, result card,
 * wingmates, patrol complete, settings). App binary: the native StoreKit sheet through the
 * bridge. Website: the Stripe paywall. Nothing else calls `openWebGoldPatrolPaywall`.
 */
function openGoldPatrol(source: PaywallSource = "lobby_upsell"): void {
  if (isAppBinary()) postNativePremium(source);
  else openWebGoldPatrolPaywall(source);
}
/** Manage Gold: the native screen in the app, the Stripe portal on the website. */
function manageGoldPatrol(): void {
  if (isAppBinary()) {
    postNativeOpenManageGold();
    return;
  }
  void (async () => {
    try {
      await startStripePortal();
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : "Could not open billing portal";
      ui.toast(msg);
    }
  })();
}

/**
 * Patrol picked on purpose (native `?date=` or website calendar), decided when it is
 * picked. A live patrol never turns into an archive one because midnight passed.
 */
function archivePatrolDate(): string | null {
  return NATIVE_ARCHIVE ? NATIVE_PATROL_DATE : webArchiveDate;
}

function isArchiveRun(): boolean {
  return archivePatrolDate() !== null;
}

// --- Challenge links (ui.challenge). Presentation and counters only: nothing here
// touches the run, the attempt budget, scoring or any submit. With the switch off
// (no row) every function below returns null/false early, so boot, lobby, run,
// result and share are unchanged. See src/challenge.ts for the models and copy. ---

/** The resolved link the pilot arrived on, kept current for the lobby and the next launch (null: none or off). */
let challengeTarget: ChallengeTarget | null = null;
/** Arrival frozen at launch. Only live links are opponents. An expired link can still receive a reply. */
let runChallengeTarget: ChallengeTarget | null = null;
/** Which pilot `challengeTarget.self` was answered for (null: signed out), and the order of that read. */
let challengeAnswer: { viewer: Api["user"]; seq: number } = { viewer: null, seq: 0 };
let challengeReadSeq = 0;
let challengeRecheck: { viewer: Api["user"]; done: Promise<void> } | null = null;
/** The latest mint: a record means it was tried. Memory only, so a reload or a new sign-in asks the server again. */
let mintRecord: { signIn: object; date: string; url: string | null; pending: Promise<void> | null } | null = null;
/** How long the result-screen send-back button waits for the mint before falling back to the plain share. */
const MINT_HOLD_MAX_MS = 3000;

function challengeParams(): ChallengeParams | null {
  return clientFlagsSnapshot(PREVIEW_FLAGS).challenge;
}

/** Web daily only: never native, /fullgame, preview, archive or training. */
function challengeAllowed(): boolean {
  return DAILY_ONLY && !isAppBinary() && !PREVIEW_ACTIVE && !isArchiveRun() && challengeParams() !== null;
}

// Login and profile refresh replace the user object, even when a callsign is reused.
function challengeViewer(): Api["user"] {
  return api.user;
}

/**
 * Whether the pilot sent this link. Only the server knows (names can be masked), and its
 * answer holds for the pilot who asked. After a sign in, a rename or a guest save, a link
 * that was the pilot's own, or that shows the pilot's own display name, counts as own until
 * the new answer lands. Any other name is another pilot and stays.
 */
function ownsChallenge(): boolean {
  const t = challengeTarget;
  const viewer = challengeViewer();
  if (!t) return false;
  if (challengeAnswer.viewer === viewer) return t.self;
  return viewer !== null && (t.self || sanitizeCallsignForDisplay(viewer.callsign) === t.callsign);
}

/** The target, unless it is the pilot's own or the patrol rolled over since it resolved (a live target is only comparable on its own day). */
function activeChallengeTarget(): ChallengeTarget | null {
  const t = challengeTarget;
  if (!t || !challengeAllowed() || ownsChallenge()) return null;
  if (t.status === "live" && t.patrolDate !== patrolDateStr()) return null;
  return t;
}

/** The frozen opponent of the run on the result screen, while its patrol is open and the link is not the pilot's own. */
function runChallengeOpponent(): ChallengeTarget | null {
  const t = runChallengeTarget;
  return t?.status === "live" && challengeAllowed() && t.patrolDate === patrolDateStr() && !ownsChallenge() ? t : null;
}

function fireChallengeEvent(code: string, step: ChallengeStep): void {
  try {
    const store = eventStoreScope(step) === "session" ? sessionStorage : localStorage;
    if (claimEvent(store, step, code)) api.challengeEvent(code, step);
  } catch {
    /* storage blocked: counters are vanity */
  }
}

/** Ask the server for a link as the current pilot. An older answer never replaces a newer one. False: nothing changed. */
async function readChallenge(code: string): Promise<boolean> {
  const viewer = challengeViewer();
  const seq = ++challengeReadSeq;
  try {
    const t = targetFromResolve(code, await api.resolveChallenge(code));
    if (!t || seq < challengeAnswer.seq) return false;
    challengeTarget = t;
    challengeAnswer = { viewer, seq };
    return true;
  } catch {
    return false;
  }
}

/** Resolve the stashed arrival code. Silent on any failure: the pilot just sees the normal lobby. */
async function loadChallengeTarget(): Promise<void> {
  if (!challengeAllowed()) return;
  const code = loadChallengeContext(sessionStorage);
  if (!code || !(await readChallenge(code))) return;
  if (ownsChallenge()) {
    // signed in while the answer was out: nothing to announce, and the name alone is no proof
    if (state === "menu") void recheckChallengeViewer();
    return;
  }
  fireChallengeEvent(code, "opened");
  if (loadRunCount() === 0) fireChallengeEvent(code, "opened_new");
  if (state === "menu") showMenu();
}

/** Bring a late answer to the screen on show. A run keeps its frozen score: only an own link is taken off its result. */
function repaintChallenge(): void {
  if (state === "menu") ui.refreshChallengeBanner(currentChallengeBanner());
  else if (state === "gameover" && runChallengeTarget) ui.hideChallengeResult(!runChallengeOpponent());
}

/** Re-read the challenger's best after a run, so the next flight sees a newer score. Never blocks. */
function refreshChallengeTarget(): void {
  const t = challengeTarget;
  if (!t || t.status !== "live" || !challengeAllowed()) return;
  if (t.self && challengeAnswer.viewer === challengeViewer()) return;
  void readChallenge(t.code).then(repaintChallenge);
}

/**
 * The pilot may have changed (sign in or out, rename, guest save): check again whose link this
 * is. No request when the last answer was for this pilot or one is already out. Never rejects.
 */
function recheckChallengeViewer(): Promise<void> {
  const viewer = challengeViewer();
  if (!challengeTarget || challengeAnswer.viewer === viewer || !challengeAllowed()) return Promise.resolve();
  repaintChallenge();
  if (challengeRecheck?.viewer === viewer) return challengeRecheck.done;
  const done: Promise<void> = readChallenge(challengeTarget.code).then(() => {
    if (challengeRecheck?.done === done) challengeRecheck = null;
    repaintChallenge();
  });
  challengeRecheck = { viewer, done };
  return done;
}

function currentChallengeBanner(): BannerModel | null {
  const t = activeChallengeTarget();
  if (!t) return null;
  return bannerModel(t, {
    params: challengeParams(),
    attemptsLeft: unlimitedDailyRuns() ? null : rankedAttemptsLeft(),
    dayBest: pilotDay()?.best?.score ?? null,
  });
}

function challengeResultFor(runScore: number, unnamed: boolean): ChallengeResultModel | null {
  // Keep the line and action mounted but hidden while a matching display name is checked.
  // Sharing and counters still require a visible opponent.
  const t = runChallengeTarget;
  if (!t || !challengeAllowed() || t.patrolDate !== patrolDateStr()) return null;
  if (challengeAnswer.viewer === challengeViewer() && ownsChallenge()) return null;
  return challengeResultModel(runScore, t, {
    params: challengeParams(),
    preview: PREVIEW_ACTIVE,
    archive: isArchiveRun(),
    unnamed,
  });
}

/** The mint of this sign-in for today's patrol, or null. */
function currentChallengeMint(): typeof mintRecord {
  const m = mintRecord;
  return m && api.signedIn && m.signIn === api.signIn && m.date === patrolDateStr() ? m : null;
}

/**
 * Own link for today, minted in the background so a share never waits on the network.
 * Returns this sign-in's in-flight (or new) request, which never rejects; `force` (after a score
 * submit) ignores the one-try-per-day guard so a failed lobby mint does not block the retry.
 */
function prefetchChallengeMint(force = false): Promise<void> {
  const today = patrolDateStr();
  const own = currentChallengeMint();
  if (own?.pending) return own.pending;
  if (
    !shouldMint({
      allowed: challengeAllowed(),
      signedIn: api.signedIn,
      params: challengeParams(),
      today,
      triedDate: own ? today : "",
      cachedUrl: own?.url ?? null,
      hasDayBest: !!pilotDay()?.best,
      force,
    })
  ) {
    return Promise.resolve();
  }
  // the answer only ever writes to its own record, so a late one cannot reach another sign-in
  const m: NonNullable<typeof mintRecord> = { signIn: api.signIn, date: today, url: null, pending: null };
  mintRecord = m;
  m.pending = api
    .mintChallenge()
    .then((r) => {
      m.url = mintedUrl(r, today);
    })
    .catch(() => {})
    .finally(() => {
      m.pending = null;
    });
  return m.pending;
}

/** Extra share fields for this share, or {} (switch off, no cached link, or not a challenge context). */
function challengeShareExtras(runScore: number | null): { challengeUrl?: string; versus?: ShareStats["versus"] } {
  if (!challengeAllowed()) return {};
  const params = challengeParams();
  const url = currentChallengeMint()?.url;
  if (!url || params?.mint !== true) return {};
  const t = runChallengeOpponent();
  const v =
    runScore !== null && state === "gameover" && params?.challengeBack === true
      ? versusFor(runScore, t, params)
      : null;
  return t && v ? { challengeUrl: url, versus: { callsign: v.callsign, delta: v.gap, targetScore: t.score } } : { challengeUrl: url };
}

/** Whose link a share answers: the run's own opponent on the result, the arrival link in the lobby. */
function challengeSendBackCode(fromRun: boolean): string | null {
  if (fromRun) {
    if (runChallengeTarget?.status === "expired" && challengeAllowed() && !ownsChallenge()) return runChallengeTarget.code;
    return runChallengeOpponent()?.code ?? null;
  }
  return challengeTarget && !ownsChallenge() ? challengeTarget.code : null;
}

/** Counters for a share that went out carrying a challenge link. */
function noteChallengeShared(url: string | undefined, sendBackCode: string | null): void {
  if (!url) return;
  fireChallengeEvent(url.slice(-7).toUpperCase(), "shared");
  if (sendBackCode) fireChallengeEvent(sendBackCode, "back");
}

/**
 * Ranked daily launch is blocked once rankedAttempts are spent (unless unlimitedDailyRuns), and
 * while a held session's account is unknown: the launch path then asks first (checkBudget).
 */
function dailyLaunchBlocked(): boolean {
  return budgetUnchecked() || (DAILY_ONLY && !PREVIEW_ACTIVE && !isArchiveRun() && rankedAttemptsLeft() === 0 && !unlimitedDailyRuns());
}

/** A returning pilot whose profile has not loaded, or failed to: nothing says what is left to fly today. */
function budgetUnchecked(): boolean {
  return DAILY_ONLY && !PREVIEW_ACTIVE && !isArchiveRun() && api.accountPending === true && !unlimitedDailyRuns();
}

/** A launch on its way: waiting for the pilot's account, the motion sensor or the switch rows, then in the briefing and the warp. */
interface HeldLaunch {
  /** The screen it was asked from (showMenu moves it along when it repaints the lobby). */
  screen: Element | null;
  inLobby: boolean;
  /** Still on that screen, in that state. */
  here: () => boolean;
  /** Still there, as the same pilot. */
  wanted: () => boolean;
  /** Past the gates: same pilot, with the flight asked for still open to them. The screen no longer matters. */
  canFly: () => boolean;
  /** Tidy up after a launch that is no longer wanted. */
  dropped: () => void;
  /** Restart on Pause: the paused flight is kept until this one starts, and refused means back to it. */
  overPause?: boolean;
  /** Its briefing opened while the account was loading: takeoff waits for the count (startRun). */
  waitsForAccount?: boolean;
}
/** The launch being held, until startRun. The latest press wins. */
let launchCheck: HeldLaunch | null = null;

/** Hold the launch just asked for, in place of any other, until its answer comes. */
function holdLaunch(): HeldLaunch {
  const askedIn = state;
  const pilot = launchPilot();
  // a guest's press is not the go of whoever has signed in since, nor is one under a session refused meanwhile.
  // A Daily launched under a session still loading flies on as a guest's once the server refuses it; an archive
  // day does not: only that session could have opened it, and the server has said it was nobody's.
  const refusedArchive = (): boolean => !!webArchiveDate && !!pilot?.signIn?.refused;
  const samePilot = (): boolean => (knownPilot(pilot) ? pilotStillOn({ pilot }) : !launchPilot() && !refusedArchive());
  const held: HeldLaunch = {
    screen: ui.frontScreen(),
    inLobby: ui.lobbyInFront(),
    here: () => state === askedIn && ui.frontScreen() === held.screen,
    wanted: () => held.here() && samePilot(),
    canFly: () => {
      if (!samePilot() || !webArchiveAllowed() || previewChoiceOver() || briefingOutdated()) return false;
      if (pendingUnranked) return unrankedDailyUnlocked();
      return !pendingDaily || pendingTraining || !dailyLaunchBlocked() || (!!held.waitsForAccount && budgetUnchecked());
    },
    dropped: () => {
      if (IS_NATIVE_PLAY) {
        // nothing to press again here: back to Home
        if ((state === "gate" || state === "menu") && (held.here() || !ui.frontScreen())) quitToMenu();
      } else if (webArchiveDate && !held.here()) {
        setWebArchive(null); // the next Daily is today's, not the archive day left behind
        refreshLobby();
      }
    },
  };
  launchCheck = held;
  pendingNativeAuth = null; // launching leaves a sign-in whose account is still loading
  return held;
}

/**
 * Fly again pressed while the result waits for the account that is to save its score: the score goes first
 * and nothing flies, now or later by itself. The check ends after 8 s at most. Once it has failed, the
 * launch gates decide again, and only an account they then find known brings the score back first.
 */
function scoreGoesFirst(): boolean {
  const run = finishedRun;
  if (!run || state !== "gameover" || !api.holdsSession || !document.getElementById("rank-line")) return false;
  const auth = pendingNativeAuth?.answered && pendingNativeAuth.run === run ? pendingNativeAuth : null;
  if (!auth && !run.save?.asking) {
    if (!run.save || api.accountPending) return false;
    run.save.now();
    return true;
  }
  ui.toast("Checking your attempts…");
  void api.confirmAccount().then(() => {
    if (finishedRun === run) ui.hideToast();
    if (auth && pendingNativeAuth === auth) settleNativeAuth(auth);
  });
  return true;
}

/** Launch once the switch rows are in (1.5 s at most), if that is still what this pilot is waiting for. */
async function launchWithFlags(quick = false): Promise<void> {
  const check = holdLaunch();
  await flagsReady(1500);
  if (launchCheck !== check) return; // a newer press replaced this one
  launchCheck = null;
  if (check.wanted()) doLaunch(quick);
  else check.dropped();
}

/**
 * Ask the server whose session this is, then run `launch`, whose own gates decide with the real count.
 * Nothing happens if the pilot, the screen or the state has changed by then.
 */
async function checkBudget(launch: () => void): Promise<void> {
  const check = holdLaunch();
  ui.toast("Checking your attempts…");
  const known = await api.confirmAccount();
  if (launchCheck !== check) return; // a newer press has its own answer coming
  launchCheck = null;
  ui.hideToast();
  if (!check.wanted()) return;
  if (known) return launch();
  ui.toast(api.online ? "Couldn't check your attempts. Try again." : "Can't reach patrol command. Training Ground is open offline.");
  if (IS_NATIVE_PLAY && state !== "gameover") quitToMenu(); // nothing to press again here: back to Home
}

/**
 * What Restart on Pause would do now: replace the paused flight for one more attempt, for nothing, or
 * not at all (null). Only for the pilot who launched it, as the same kind of flight on the same patrol:
 * a new patrol, or a preview that has ended, is launched from the lobby.
 */
function restartOffer(): RestartOffer {
  const pilot = activeFlight.launchedBy;
  if (activeFlight.left || !(knownPilot(pilot) ? pilotStillOn({ pilot: pilot ?? null }) : !launchPilot())) return null;
  // checked before anything is refreshed: a refusal leaves the paused flight the preview it is
  if (previewOn() !== !!activeFlight.preview) return null;
  refreshPreviewActive();
  if (!runIsDaily) return "free";
  if (!PREVIEW_ACTIVE && currentPatrolDateStr() !== runPatrolDate) return null;
  if (runIsUnranked) return unrankedDailyUnlocked() ? "free" : null;
  if (dailyLaunchBlocked()) return null;
  return DAILY_ONLY && !PREVIEW_ACTIVE && !isArchiveRun() && !unlimitedDailyRuns() ? "attempt" : "free";
}

/**
 * Restart on Pause, for what the button said it costs (`shown`). The paused flight stays as it is until
 * the new one starts. Refused on the press, after a wait or at the end of the warp, the pilot is back on
 * Pause. Resume, Main menu or any other screen meanwhile drops it.
 */
async function restartPaused(shown: RestartOffer): Promise<void> {
  if (state !== "paused" || activeFlight.left) return;
  const held = holdLaunch();
  held.overPause = true;
  held.canFly = () => shown !== null && restartOffer() === shown;
  /** The latest press, on the Pause screen it was made on, with the flight not left. */
  const wanted = (): boolean => launchCheck === held && held.here() && !activeFlight.left;
  let known = true;
  if (flagsNeedWait()) await flagsReady(1500);
  if (wanted() && api.accountPending && !held.canFly()) {
    ui.toast("Checking your attempts…");
    known = await api.confirmAccount();
    if (!launchCheck || launchCheck === held) ui.hideToast();
  }
  if (!wanted() || !known) {
    if (wanted()) ui.toast("Couldn't check your attempts. Try again.");
    if (launchCheck === held) launchCheck = null;
    return;
  }
  if (!held.canFly()) return backToPause();
  // the flight that is paused, whatever was asked for since (a First Flight skip that was still waiting)
  pendingDaily = runIsDaily || runIsFirstFlight;
  pendingTraining = runIsTraining;
  pendingFirstFlight = runIsFirstFlight;
  pendingUnranked = runIsUnranked;
  doLaunchAfterBriefing(true);
}

/** A restart fell through: Pause again, over the flight it was asked from. */
function backToPause(): void {
  launchCheck = null;
  state = "paused";
  fx = null;
  ui.showPause();
}

/** Repaint the lobby if it is what the pilot is looking at. */
function refreshLobby(): void {
  if (state === "menu" && ui.lobbyInFront()) showMenu();
}

/** Show the menu for news the page got by itself. A launch held on the screen this covers has not been left. */
function repaintMenu(): void {
  const held = launchCheck?.here() ? launchCheck : null;
  if (held) held.inLobby = true; // showMenu moves it along
  showMenu();
  if (held && !DAILY_ONLY) held.screen = ui.frontScreen();
}

if (DAILY_ONLY) document.title = "ORION Daily";

/**
 * Playtest override: ?mutator=<id> (or ?mutator=<id1>,<id2> to preview a
 * Sunday-style double) forces today's Daily Mutator(s) for this session,
 * instead of the date-hash pick. Only ever applies where mutators normally
 * apply (Daily Patrol, via todaysMutators() below); Classic/Iron Rain/
 * Training Ground are untouched either way.
 *
 * Sandboxed by construction: every call site below that would spend a daily
 * attempt, submit a score, or record a local medal checks PREVIEW_ACTIVE
 * first and skips it, so a preview run can't touch boards, streaks, or the
 * attempt budget.
 *
 * Dev-only on localhost (Lucas's call, 2026-08-10): letting anyone rehearse a
 * specific mutator by id kills the everyone-discovers-the-day-together
 * scarcity that's the whole point of a daily. Restricted to localhost/127.0.0.1
 * (so `npm run dev` keeps the rehearsal tool for tuning). On production the
 * params are ignored unless the signed-in account is on the clip-inbox
 * allowlist (`GET /api/me` `clipInbox`). The lobby Crew Rehearsal picker
 * is allowlist-only everywhere, including localhost. A leftover
 * `?rehearsal=director` flag must not unlock future days for the next
 * account on that browser.
 *
 * `?day=YYYY-MM-DD` (same gate) forces the daily run seed and, unless
 * `?mutator=` overrides it, the mutator pick to that civil date — identical
 * shared instance to what pilots will get. Invalid dates fall back to today,
 * silently. Both params are sandboxed like any preview run.
 *
 * Unlike the real picker, no exclusion-tag compatibility check runs here,
 * the override forces exactly what's asked, including a combo that wouldn't
 * naturally pair, since testing an odd combo is sometimes the point. Unknown
 * ids are dropped silently; extra ids past the first two are dropped too
 * (matches the one-or-two-per-day rule); if nothing valid survives, this
 * falls back to today's real mutator(s).
 */
const PREVIEW_ALLOWED_HOST =
  !isNativePlay() &&
  (location.hostname === "localhost" ||
    location.hostname === "127.0.0.1" ||
    location.hostname === "surviveorion-dev.onrender.com");
try {
  localStorage.removeItem("orion.rehearsal");
} catch {
  /* private browsing */
}

function parsePreviewDayParam(): Date | null {
  const raw = new URLSearchParams(location.search).get("day");
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const d = new Date(`${raw}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== raw) return null;
  return d;
}

function parsePreviewMutators(): Mutator[] {
  return (
    new URLSearchParams(location.search)
      .get("mutator")
      ?.split(",")
      .map((id) => getMutatorById(id.trim()))
      .filter((m): m is Mutator => !!m)
      .slice(0, 2) ?? []
  );
}

/** Set after GET /api/me when this Google account is allowlisted. */
let creatorAccess = false;
let PREVIEW_DAY: Date | null = null;
let PREVIEW_MUTATORS: Mutator[] = [];
let PREVIEW_ACTIVE = false;
let PREVIEW_REHEARSAL_DATE: string | null = null;
/** `?flags=` switch overrides (only while the preview gate is open). */
let PREVIEW_FLAGS: Record<string, boolean> = {};

function previewGateOpen(): boolean {
  // Localhost keeps ?day= / ?mutator= for tuning. Production is allowlist
  // only: a leftover ?rehearsal=director in localStorage must not unlock
  // future days for whoever next signs in on that browser.
  return PREVIEW_ALLOWED_HOST || creatorAccess;
}

function syncPreview(): void {
  const allowed = previewGateOpen();
  if (allowed && PREVIEW_DAY === null && PREVIEW_MUTATORS.length === 0) {
    PREVIEW_DAY = parsePreviewDayParam();
    PREVIEW_MUTATORS = parsePreviewMutators();
  }
  if (!allowed) {
    PREVIEW_DAY = null;
    PREVIEW_MUTATORS = [];
  }
  // ?flags=overdrive:on,ui.hud:on previews switches, behind the same gate.
  PREVIEW_FLAGS = allowed ? parsePreviewFlags(location.search) : {};
  PREVIEW_REHEARSAL_DATE = PREVIEW_DAY?.toISOString().slice(0, 10) ?? null;
  // An armed creator preview (GET /api/me, allowlisted account only) sandboxes
  // runs the same way. resolveRunRules re-checks its expiry at every startRun.
  refreshPreviewActive();
}

/** Whether a launch now would be a sandboxed preview. */
function previewOn(): boolean {
  return (
    (previewGateOpen() && (PREVIEW_MUTATORS.length > 0 || PREVIEW_DAY !== null)) ||
    Object.keys(PREVIEW_FLAGS).length > 0 ||
    activeCreatorPreview() !== null
  );
}

/**
 * Recompute PREVIEW_ACTIVE only (no URL re-parse), so a time-expired creator preview drops out. What
 * it put in the overlay cache goes with it: an expiry sends no flags event to do that.
 */
function refreshPreviewActive(): void {
  const was = PREVIEW_ACTIVE;
  PREVIEW_ACTIVE = previewOn();
  if (was && !PREVIEW_ACTIVE) invalidateOverlayCache();
}

syncPreview();

// Overlay Daily Mutators (THE PASSAGE): the `mutators.overlay` switch decides,
// per patrol date, whether an overlay entry replaces the legacy pick. Off with
// no row, so before the rows arrive the day is the legacy one (what older
// bundles fly). When rows or a preview change the day, the lobby repaints once.
// Not for a preview ended by a sign-out or a deletion: what asked for it paints
// the next screen, and the pilot can be on another one by then.
setOverlayGate((date, id) => overlayEntryOn(date, id, PREVIEW_FLAGS));
onFlagsChange((reason) => {
  const before = getMutatorsForDateStr(patrolDateStr()); // first: a preview that ends drops the old pick
  syncPreview();
  invalidateOverlayCache();
  const after = getMutatorsForDateStr(patrolDateStr());
  dropOutdatedBriefing();
  if (reason !== "sign-out" && state === "menu" && mutatorIds(before) !== mutatorIds(after)) repaintMenu();
});

function mutatorIds(mutators: { id?: string }[]): string {
  return mutators.map((m) => m.id).join();
}

function addIsoDays(dateStr: string, n: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

function upcomingPatrols(n = 14): Array<{ date: string; names: string }> {
  const today = patrolDateStr();
  const out: Array<{ date: string; names: string }> = [];
  for (let i = 0; i < n; i++) {
    const date = addIsoDays(today, i);
    const muts = getMutatorsForDateStr(date);
    out.push({ date, names: muts.map((m) => m.name).join(" + ") || "CLASSIC" });
  }
  return out;
}

function applyCreatorAccess(on: boolean): void {
  creatorAccess = on;
  syncPreview();
  dropOutdatedBriefing(); // a crew link's ?day= or ?mutator= starts or stops counting here
}

function setRehearsalDay(dateStr: string | null): void {
  if (!previewGateOpen()) return;
  if (!dateStr) {
    PREVIEW_DAY = null;
    PREVIEW_MUTATORS = [];
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const d = new Date(`${dateStr}T00:00:00.000Z`);
    PREVIEW_DAY = Number.isNaN(d.getTime()) ? null : d;
    PREVIEW_MUTATORS = [];
  }
  syncPreview();
  if (state === "menu") showMenu();
}

if (PREVIEW_ACTIVE) {
  const bits = [
    PREVIEW_MUTATORS.length > 0
      ? `mutator(s): ${PREVIEW_MUTATORS.map((m) => m.id).join(" + ")}`
      : PREVIEW_DAY
        ? `mutator(s): ${getMutatorsForDate(PREVIEW_DAY).map((m) => m.id).join(" + ") || "vanilla"}`
        : null,
    PREVIEW_REHEARSAL_DATE ? `date: ${PREVIEW_REHEARSAL_DATE}` : null,
  ].filter(Boolean);
  console.log(
    `[preview] ${bits.join(" · ")} for this session. ` +
      "Sandboxed: no daily attempt spent, no score submitted, no medal recorded " +
      "(game over still shows the medal this score would earn).",
  );
  console.log(`Valid mutator ids: ${MUTATOR_POOL.map((m) => m.id).join(", ")}`);
}

/** Patrol a launch now would fly: archive pick, rehearsal date, else today's PT date. A run in progress reads `runPatrolDate`. */
function currentPatrolDateStr(): string {
  return archivePatrolDate() ?? (NATIVE_PATROL_DATE ? null : PREVIEW_REHEARSAL_DATE) ?? patrolDateStr();
}

/** UTC date whose shared daily script preview/rehearsal runs use (today otherwise). */
function previewDailyDate(): Date {
  return PREVIEW_DAY ?? new Date();
}

/** Today's Daily Mutator(s): date-hash pick, preview override, or rehearsed day. */
function todaysMutators(date = archivePatrolDate() ?? patrolDateStr()): Mutator[] {
  if (PREVIEW_MUTATORS.length > 0) return PREVIEW_MUTATORS;
  if (PREVIEW_ACTIVE && PREVIEW_DAY) return getMutatorsForDate(PREVIEW_DAY);
  return getMutatorsForDateStr(date);
}

const canvas = document.getElementById("game") as HTMLCanvasElement;
const renderer = new Renderer(canvas);
const input = new Input(canvas);
const audio = new AudioSystem();
const particles = new Particles();
const popups = new Popups();
/** The Daily Patrol flight (`overdrive.dailyFlight`): decided once per launch in startRun. */
const patrolFlight = new PatrolFlight({ particles, popups, audio, holdSim: (ms) => holdSim(ms) });
/** Stands in for the popups while the flight's FOCUS label is over the pilot (graze points still paid). */
const QUIET_POPUPS = { spawn: () => {} } as unknown as Popups;
let screenShakeExplicit = hasSavedScreenShake();
const settings = loadSettings({
  microShakeDefault: clientFlagsSnapshot(PREVIEW_FLAGS).hud?.microShakeDefault === true,
});
const controls = loadControlPrefs();
let keybinds: KeyBindings = loadKeyBindings();

let state: AppState = "gate";
let world: World = createWorld(renderer.viewW, renderer.viewH); // menu backdrop (not ticked)
let bestScore = loadBestScore();
let bestTime = loadBestTime();
/** Board mode (platform) locked at run start; tags the score submission. */
let runMode: BoardMode = "desktop";
let accumulator = 0;
let uiTime = 0;
let fx: TransitionFx | null = null; // cinematic overlay (warp / flash / death veil / intro)
let gameOverUiShown = false;
let lastRunWasBest = false;
let lastRunWasBestTime = false;
/** Longest flight before the run that just ended (for the game-over delta). */
let prevBestTime = 0;
/** Personal best before the run that just ended (OR-07 New best gate). */
let prevBestScore = 0;
/** Personal best passed mid-run (one celebration per run). */
let recordBeaten = false;
/** Daily Patrol: shared-seed run, files on today's board too. */
let pendingDaily = false;
let runIsDaily = false;
/** The flight took off as a preview. It stays one, or stays real, whatever PREVIEW_ACTIVE says later. */
let runIsPreview = false;
/** The launch under way was chosen as a free preview. Set anew by every launch, see previewChoiceOver(). */
let pendingPreview = false;
/** Patrol date of the run in progress or on the result screen, read once at launch. */
let runPatrolDate = patrolDateStr();
/** Unranked practice replay of today's Daily Patrol (strictly after ranked cap). */
let pendingUnranked = false;
let runIsUnranked = false;
/** Today's Daily Mutator arena-size override, applied to viewW/viewH (1 = normal). */
let currentViewScale = 1;
/** Training Ground (daily-only site): free, unscored practice run. */
let pendingTraining = false;
let runIsTraining = false;
/** Guided First Flight before a fresh device's first Daily (OR-04). */
let pendingFirstFlight = false;
let runIsFirstFlight = false;
let lastFirstFlightHint = "";
/** Combined daily board as the server sent it, cached from the lobby fetch. Read through `rivalsOn`. */
let cachedCombinedDaily: DatedGoalBoard | null = null;
/** Request order of board reads, so an older answer landing late never replaces a newer board. */
let boardReadSeq = 0;
let cachedBoardSeq = 0;
/** Daily death inside the free-death window: the attempt was returned. */
let runRefunded = false;
/** Server-signed run token requested asynchronously on run launch (never blocks start). */
let activeRunToken: string | null = null;
let activeRunTokenSeq = 0;
/**
 * How far this flight's save got, shared by the guest save, a sign-in, a redraw and every
 * Retry. In memory only; each launch gets a new object, so an older run still saving keeps its own.
 */
let activeFlight: {
  /** Who was signed in at launch, null for a guest. Read through `flightPilot`. No other account may file it. */
  launchedBy?: RunPilot | null;
  /** Launched as a sandboxed preview. */
  preview?: boolean;
  /** The pilot went back to the menu or the app's Home. The app's play page stays up for a moment after that. */
  left?: boolean;
  /** The launch day's local record with this attempt in it. Unset when no attempt was taken from it. */
  day?: DailyAttempts;
  /** Set when the launch had no name to count under. Its attempt is in here until that gives it a day. */
  early?: EarlyFlights;
  /** Which of the launches in `early` this is, from 1. */
  earlyIndex?: number;
  /** Who sent it first, null again if that session turned out to be nobody's. No other account may file it. */
  pilot?: RunPilot | null;
  /**
   * Daily: the scores this pilot had on the patrol before this run. The server files it only while
   * that holds, so a resend and a delayed first send can never both count. Set by the first send,
   * COUNT_UNKNOWN to ask for it first.
   */
  filedBefore?: number;
  /** `filedBefore` was out of date and has had its one correction. */
  recounted?: boolean;
  /** Where in `pageFlights` the launches that correction could not have counted begin. Only with `recounted`. */
  recountedAt?: number;
  /** Where in `pageFlights` the launches between this flight and `recountedAt` not sent yet at that correction are. */
  recountedUnsent?: number[];
  /** Its quit was saved in its day's quits. */
  quitRecorded?: boolean;
  /** scores.safeRetry: what names the flight to the server, fixed by its first send while on. */
  id?: { runToken?: string; retryKey?: string };
  /** The request in flight, or the one that filed it. */
  pending?: Promise<SubmitResult>;
  /** The score may be saved. `filedBefore` can't change until the server proves it is not (`ApiError.unfiled`). */
  unsure?: boolean;
  /** Nothing may be sent again. */
  closed?: boolean;
  /** The day's best when its result first opened on its pilot's day, and this run's own. */
  dayBest?: Landing<DailyBestResult | null>;
  /** The device's records when it ended, and this run's own. Unset when it can't set any. */
  records?: RecordLanding;
  /** The server refused it for the cap. No copy is or will be stored, so it counts nowhere. */
  capped?: boolean;
  /**
   * A current server's reply to it (a filing or the cap) said how many attempts its patrol has charged this account:
   * `daily.used`, the callsign's ledger included. With the sign-in it was sent on and the later flights already sent
   * then. Only a least for that sign-in's budget (rankedAttemptsLeft): never a stored count, never with quits added.
   */
  counted?: { signIn: SignIn; date: string; used: number; best: number; sent: Set<object> };
  /** Its result, once a Daily reply confirmed it filed: the number it carries can still move (keepLaunchOrder). */
  confirmed?: FinishedRun;
  /** ui.lobby creatorNote: its save said the note is due, for this sign-in. Cleared once it has been considered. */
  creatorNote?: SignIn;
  /** A free loss: its attempt was handed back, whatever was launched since. */
  refunded?: boolean;
  /**
   * A guest's launch with a sign-in still out (a login left with Back). If that choice is what signs in, the
   * result asks before filing this flight for it: the pilot never chose to fly it under that name.
   */
  asks?: object;
} = {};
/** Every flight launched on this page, oldest first. In memory only, to undo one the server refuses. */
let pageFlights: (typeof activeFlight)[] = [];
/**
 * This page's last view of its own pilot's day. In memory only. All tabs share one stored record, so
 * once another tab signs someone else in, this is where the pilot's attempts and best are kept.
 */
let pageDay: { signIn: SignIn; day: DailyAttempts } | null = null;
/** Opt-in local recording of the run in progress (see recorder.ts), if any. */
let activeRecording: RecordingHandle | null = null;
/** CREW recording mode: tab capture that keeps running through menus / game over. */
let sessionRecording: RecordingHandle | null = null;
/** Finished clip for the run that just ended, ready to download from the result screen. */
let lastClipBlob: Blob | null = null;
let lastClipReady: Promise<void> | null = null;
/** True if that clip got cut short by RECORDING_MAX_SECONDS instead of stopping at game over. */
let lastClipCapped = false;
/** Sidecar snapshotted at game-over so a later save cannot read a reset world. */
let lastClipSidecar: ClipSidecar | null = null;
let lastClipBasename: string | null = null;
/** Power pickups this run (world.time), snapshotted into the sidecar. */
let clipPowerLog: ClipSidecarPower[] = [];

function setRecBadge(on: boolean): void {
  let el = document.getElementById("orion-rec");
  if (on) {
    if (!el) {
      el = document.createElement("div");
      el.id = "orion-rec";
      el.textContent = "REC";
      document.body.appendChild(el);
    }
    return;
  }
  el?.remove();
}

function clipAudioStream(): MediaStream | null {
  return audio.captureStream();
}

/** User-gesture entry (Settings toggle or Launch). */
function ensureSessionRecording(): void {
  if (sessionRecording || !settings.recordingMode || !api.clipInbox || IS_NATIVE_PLAY) return;
  audio.unlock();
  void startDisplayRecording({
    preferMp4: isIosWebKit(),
    audioStream: clipAudioStream(),
  }).then((handle) => {
    if (!handle) return;
    sessionRecording = handle;
    setRecBadge(true);
  });
}

async function stopSessionRecording(keepBlob: boolean): Promise<Blob | null> {
  if (!sessionRecording) return lastClipBlob;
  const rec = sessionRecording;
  sessionRecording = null;
  setRecBadge(false);
  const blob = await rec.stop();
  if (keepBlob && blob) {
    lastClipBlob = blob;
    lastClipCapped = rec.hitCap;
  }
  return blob;
}
/** Share card for the daily run that just ended (rank fills in on submit). */
interface RunShare {
  /** Patrol number of the file flown (an archive run keeps its own, not today's). */
  dayNumber: number;
  score: number;
  time: number;
  maxMultiplier: number;
  rank: number | null;
  /** Null on an archive run: it has no attempt budget. */
  attempt: number | null;
  mutatorNames?: string[];
  medal?: import("./medals").MedalTier | null;
  preview?: boolean;
  trace?: TracePath;
  kills?: number;
  grazes?: number;
  causeLabel?: string;
}
let lastRunShare: RunShare | null = null;
/** The account a run was submitted under. `joinedAt` identifies it: a callsign can be renamed or change hands. */
interface RunPilot {
  signIn: SignIn;
  joinedAt: number | null;
  callsign: string;
  country: string;
  guest: boolean;
}
/**
 * A finished run, frozen when its result screen opens. Score responses are applied
 * to this, never to the live globals: by the time one lands the pilot may be in the
 * lobby or flying another patrol.
 */
interface FinishedRun {
  daily: boolean;
  /** Feeds its own day's local best and rank (never archive, preview, unranked or refunded). */
  countsToday: boolean;
  /** Patrol date the run was launched on, whatever the clock says now. */
  day: string;
  /**
   * FOCUS activations of this flight when it flew the Daily Patrol flight (0 when none
   * opened), null when it did not. Display only: never sent with the score.
   */
  focus: number | null;
  score: number;
  time: number;
  maxMultiplier: number;
  attempt: number;
  /** Local pilot and best at submission, after any guest signup sync. */
  dayOwner: DailyOwner;
  dayBest: number;
  share: RunShare | null;
  /** Who launched it, or who filed it when a guest did. Null for a guest who has not saved yet. */
  pilot: RunPilot | null;
  /** Put this result back after PILOT LOGIN replaced it. Display only: records and sends nothing. */
  repaint: () => void;
  /** Bring what this result offers to fly next up to the pilot's count, in place. Display only. */
  refreshNext: () => void;
  /**
   * The day's best changed under this result (an older flight was refused): its medal and share follow `best`, in
   * place. Its own score, attempt and rank slot stay. Display and share only: records and sends nothing.
   */
  remedal: (best: number) => void;
  /** It waits for the account of the sign-in that is to save it: being asked for, or `now` can ask again after a failure. */
  save?: { asking: boolean; now: () => void };
  /** A sign-in completed on this page while the result was up (its unsaved guest form asks before filing for it). */
  signedIn?: () => void;
}
/**
 * The server refuses anything shorter (server/validate.mjs). Compared with the exact time
 * sent: 180 ticks add up to just under three seconds, whatever the result rounds it to.
 */
const MIN_FILED_SECONDS = 3;
/** The run whose result screen is up; null once the pilot leaves it. */
let finishedRun: FinishedRun | null = null;
/** ui.lobby dayReport and creatorNote: the last ranked result of this page, the flight it came from and the sign-in it ended under. */
let reportFlight: { finished: FinishedRun; flight: typeof activeFlight; signIn: SignIn | null } | null = null;
/** ui.lobby dayReport: the signed-in account's server history as the lobby last read it, and the sign-in it was read under. */
let reportHistory: { signIn: SignIn | null; entries: Array<{ date: string; best: number; runs?: number }> } | null = null;
/**
 * A guest name being signed up from a result. Base drops it: its late reply then signs nobody in. Fly again keeps it:
 * the next result shows the name held until the reply (`out`), and asks before it files for that pilot.
 */
let guestClaim: { wanted: boolean; name: string; from: FinishedRun; out: Promise<void> } | null = null;
/** A newer ranked result supersedes older replies even if the best score is tied or unchanged. */
let latestDailyResult: FinishedRun | null = null;
/** Game mode picked on the menu; retries reuse it (Daily is always Classic). */
let pendingGameMode: GameMode = loadGameMode();
let runGameMode: GameMode = "classic";
let tutorial: Tutorial | null = null;

const INTRO_SECONDS = 5;
const INTRO_HIT_AT = 0.42 * INTRO_SECONDS; // when the title slams in
/** Grace before a tap/key skips the intro (so the gate tap doesn't skip it). */
const INTRO_SKIP_AFTER = 0.5;
const WARP_SECONDS = 2.1;
/** Retries skip the ceremony: a blink of warp instead of the full cinematic. */
const RETRY_WARP_SECONDS = 0.5;
const FLASH_SECONDS = 0.55;
const DEATH_VEIL_SECONDS = 1.9;
/** Veil progress at which the game-over screen starts fading in. */
const DEATH_UI_AT = 0.55;
/** ui.result deathMoment: show the result earlier in the veil (about 0.47 s sooner). Off path keeps DEATH_UI_AT. */
const DEATH_UI_AT_MOMENT = 0.3;
function deathUiAt(): number {
  return clientFlagsSnapshot(PREVIEW_FLAGS).result?.deathMoment ? DEATH_UI_AT_MOMENT : DEATH_UI_AT;
}
/** Any tap/key after this much death cinematic skips straight to the results. */
const DEATH_SKIP_AFTER = 0.5;

let warpSeconds = WARP_SECONDS;

audio.setSound(settings.sound);
audio.setMusic(settings.music);

function syncJuiceFlags(): void {
  const snap = clientFlagsSnapshot(PREVIEW_FLAGS);
  audio.setAudioParams(snap.audio);
  if (!screenShakeExplicit) {
    settings.screenShake = effectiveScreenShake(settings, false, snap.hud?.microShakeDefault === true);
  }
}
syncJuiceFlags();
onFlagsChange(syncJuiceFlags);

const api = new Api();

// --- crash reporting ---
// Uncaught errors from public testers would otherwise vanish silently.
// Ship them to the existing feedback log (visible on /admin), deduped and
// capped so a render-loop crash can't flood the server.
const reportedCrashes = new Set<string>();
function reportCrash(kind: string, detail: unknown): void {
  const err = detail instanceof Error ? detail : new Error(String(detail));
  // Drop known third-party/browser-injected noise before it spends a slot —
  // see crashFilter.ts. Without this, two of these in a row could fill the
  // cap and silently hide a genuine crash that lands right after them.
  if (isThirdPartyCrashNoise(err.message)) return;
  const key = `${err.name}:${err.message}`;
  if (reportedCrashes.has(key) || reportedCrashes.size >= 2) return;
  reportedCrashes.add(key);
  const message = `[crash] ${kind}: ${err.message}\n${(err.stack ?? "").slice(0, 1500)}`;
  void api.sendFeedback(message.slice(0, 2000), "").catch(() => {});
}
window.addEventListener("error", (e) => reportCrash("error", e.error ?? e.message));
window.addEventListener("unhandledrejection", (e) => reportCrash("promise", e.reason));

// --- tilt controls (mobile) ---

input.controlMode = controls.mode;
input.inertia = settings.inertia;
input.cruiseSpeed = DIRECT_CRUISE[settings.directSpeed];
input.tilt.maxTiltDeg = TILT_MAX_DEG[settings.tiltSensitivity];
input.setBindings(keybinds);
if (controls.tiltNeutral) input.tilt.setNeutral(controls.tiltNeutral);
// On platforms without a permission gate the sensor can warm up right away.
// On iOS we deliberately DON'T request permission here: the old first-tap
// request fired the motion dialog out of context (on "tap to enter"), players
// reflexively denied it, and Safari caches a denial for the whole session —
// silently killing tilt everywhere. The mode-select "Tilt" tap (a real,
// in-context click) is now the only place that asks.
if (controls.mode === "tilt" && !TiltControl.needsPermission()) {
  input.tilt.start();
}

/** "stale": nobody wants this answer any more. "needs-tap": see MotionAccess. Both leave the controls alone. */
type TiltEnableResult = "ok" | "denied" | "no-data" | "needs-tap" | "stale";

/** The latest request for tilt still running, and whether the sensor was already on before it. */
let tiltAsk: { wasOn: boolean } | null = null;

/**
 * Permission + sensor warm-up + neutral capture. "denied" and "no-data" = fall back to stick.
 * The permission dialog stays up as long as the player likes, so `wanted` is asked again after every
 * wait. A newer request, or choosing the stick, also makes this one stale.
 */
async function enableTilt(wanted: () => boolean): Promise<TiltEnableResult> {
  if (!TiltControl.supported()) return "denied";
  const ask = (tiltAsk = { wasOn: tiltAsk ? tiltAsk.wasOn : input.tilt.on });
  const end = (result: TiltEnableResult): TiltEnableResult => {
    if (tiltAsk !== ask) return "stale";
    tiltAsk = null;
    // a sensor left running would take the steering over in the middle of a later stick flight
    if (result === "stale" && !ask.wasOn) input.tilt.stop();
    return result;
  };
  const stale = (): boolean => tiltAsk !== ask || !wanted();
  const access = await input.tilt.requestPermission();
  if (stale()) return end("stale");
  if (access !== "granted") return end(access);
  input.tilt.start();
  // the first sensor reading can lag the permission grant by a few frames
  let neutral = input.tilt.calibrate();
  for (let i = 0; i < 20 && !neutral; i++) {
    await new Promise((r) => setTimeout(r, 50));
    if (stale()) return end("stale");
    neutral = input.tilt.calibrate();
  }
  if (!neutral) return end("no-data");
  controls.mode = "tilt";
  controls.tiltNeutral = neutral;
  input.controlMode = "tilt";
  saveControlPrefs(controls);
  return end("ok");
}

/**
 * Tilt couldn't start: fall back to the stick and SAY SO. iOS caches a motion
 * permission denial for the whole Safari session and auto-denies every later
 * request without showing the dialog, so the player needs to know how to
 * un-wedge it (silent stick fallback here read as "tilt is broken").
 */
function failTiltToStick(reason: TiltEnableResult): void {
  setStickMode();
  ui.toast(
    reason === "no-data"
      ? "No motion data from this device. Flying with the touch stick."
      : "Motion access is blocked, so tilt can't steer. Flying with the touch stick. " +
          (isAppBinary()
            ? "To fix it: allow Motion & Fitness for ORION in iOS Settings, then pick Tilt again."
            : "To fix it: quit and reopen your browser (or allow Motion & Orientation access" +
              " in its settings), then pick Tilt again."),
  );
}

function setStickMode(): void {
  tiltAsk = null; // a tilt request still waiting must not take the stick back
  controls.mode = "stick";
  input.controlMode = "stick";
  input.tilt.stop();
  saveControlPrefs(controls);
}

/**
 * Share the finished run (game over) or today's best (lobby). `format` picks the
 * square card or the 1080x1920 story; WS-S draws the story, until then both
 * render the square card.
 */
function shareCurrent(format: ShareFormat): Promise<ShareOutcome> {
  // game over shares the run that just ended; the lobby shares today's best
  const runShare = state === "gameover" ? lastRunShare : null;
  const dayBest = pilotDay()?.best ?? null;
  // A result drawn before its pilot was known has no attempt number, or only this device's count. Once the flight
  // is in its pilot's day, its place there counts if higher. That place is not proof that the score was filed.
  const { early, earlyIndex } = activeFlight;
  if (runShare && early?.day) {
    const place = earlyAttempt(early, earlyIndex);
    if (place !== undefined) runShare.attempt = Math.max(runShare.attempt ?? 0, place);
    else runShare.attempt ??= early.day.used;
  }
  const source = runShare ?? dayBest;
  if (!source) return Promise.resolve("failed" as const);
  // a result shared after its patrol closed: no "today" rank, no link to the new day
  const closed = runShare !== null && runPatrolDate !== patrolDateStr();
  // the lobby's "today's best" doesn't carry mutator/medal metadata (it's
  // a DailyBestResult, not a lastRunShare), so fill it in from today's
  // date the same way the briefing card does
  const mutatorsToday = todaysMutators();
  // pre-launch-gate days: mutatorsToday is empty (see mutators.ts
  // MUTATORS_START_DATE), so the share card carries no mutator line and
  // no medal line, exactly like it did before this feature shipped.
  const todaysMutatorNames = mutatorsToday.length > 0 ? mutatorsToday.map((m) => m.name) : undefined;
  const asShare = source as Partial<{ mutatorNames: string[]; medal: import("./medals").MedalTier | null }>;
  const sourceMedal = asShare.medal;
  const sourceMutatorNames = asShare.mutatorNames;
  const medal =
    sourceMedal !== undefined
      ? sourceMedal
      : mutatorsToday.length > 0
        ? medalForScore(dayBest?.score ?? 0, medalThresholdsFor(mutatorsToday, currentPatrolDateStr(), PREVIEW_FLAGS))
        : undefined;
  // ui.challenge: {} unless the switch is on and the pilot's own link is already cached
  const otherPilot = runShare && finishedRun && !pilotStillOn(finishedRun) ? finishedRun.pilot : null;
  const extras = closed || otherPilot ? {} : challengeShareExtras(runShare ? runShare.score : null);
  const sendBackCode = otherPilot ? null : challengeSendBackCode(runShare !== null);
  return sharePatrol(
    {
      dayNumber: dailyNumber(),
      ...source,
      ...(closed ? { rank: null } : {}),
      maxAttempts: rankedDailyCap(runShare ? runPatrolDate : undefined),
      mutatorNames: sourceMutatorNames ?? todaysMutatorNames,
      medal,
      preview: runShare ? !!runShare.preview : PREVIEW_ACTIVE,
      callsign: (otherPilot ?? api.user)?.callsign || undefined,
      resultParams: clientFlagsSnapshot(PREVIEW_FLAGS).result,
      ...extras,
    },
    isTouchDevice(),
    format,
  ).then((outcome) => {
    if (outcome !== "failed") noteChallengeShared(extras.challengeUrl, sendBackCode);
    return outcome;
  });
}

const ui = new Ui(settings, {
  onPlay: (gameMode) => beginLaunch(false, gameMode),
  onDaily: (preview) => {
    setWebArchive(null); // today's patrol, also if an archive launch was left waiting for the motion sensor
    beginLaunch(true, "classic", false, false, true, preview === true);
  },
  onLaunchUnranked: () => beginLaunch(true, "classic", false, true),
  onResume: resume,
  // restarts keep the mode chosen at launch (no picker friction) and use the
  // quick warp — the "one more go" loop stays under ~1.5s
  onRestart: () => flyAgain(),
  onRestartPaused: (shown) => void restartPaused(shown),
  restartOffer: () => restartOffer(),
  onQuitToMenu: quitToMenu,
  onPauseRequest: pause,
  onTutorial: startTutorial,
  onTraining: () => beginLaunch(false, "classic", true),
  onShare: () => shareCurrent("square"),
  onShareStory: () => shareCurrent("story"),
  onToggle: (key: BooleanSetting) => {
    settings[key] = !settings[key];
    if (key === "screenShake") screenShakeExplicit = true;
    saveSettings(settings);
    if (key === "sound") audio.setSound(settings.sound);
    if (key === "music") audio.setMusic(settings.music);
    // inertia is a flavor setting — it doesn't change which board the run ranks on
    if (key === "inertia") input.inertia = settings.inertia;
    if (key === "recordingMode") {
      if (settings.recordingMode) ensureSessionRecording();
      else void stopSessionRecording(true);
    }
  },
  onCycleSense: (key) => {
    settings[key] = nextSenseLevel(settings[key]);
    saveSettings(settings);
    if (key === "directSpeed") input.cruiseSpeed = DIRECT_CRUISE[settings.directSpeed];
    if (key === "tiltSensitivity") input.tilt.maxTiltDeg = TILT_MAX_DEG[settings.tiltSensitivity];
    return settings[key];
  },
  onWorldArena: () => community.showWorldArena(),
  onArenas: () => community.showArenas(),
  onFriends: () => {
    if (!isAppBinary() && !api.signedIn) {
      ui.showGuestWingmates(
        () => community.showAuth(() => community.showFriends()),
        showMenu,
      );
      return;
    }
    community.showFriends();
  },
  onProfile: () => (api.signedIn ? community.showProfile() : community.showAuth(showMenu)),
  onPilotTab: () => openPilotDossier(),
  onPatrolTab: () => openMenu(true),
  onBoardTab: () => {
    ui.showFullBoardFromTab();
    readLobbyForNewPilot(); // a sign-in from Wingmates had its own screen over the lobby
  },
  onPatrolCalendar: (focusDate) => openPatrolCalendar(focusDate),
  onPlayArchiveDay: (date) => playArchiveDay(date),
  onControlModeChange: async (mode) => {
    // Flight only. runMode (the board this run files on) stays whatever
    // startRun captured. Does not spend a Daily attempt or restart.
    if (mode === "tilt") {
      // never mid-flight: a late answer counts only in the state it was asked in, and on Pause only
      // while its own screen is still up (Cancel and Resume both leave it)
      const askedIn = state;
      const screen = ui.frontScreen();
      const r = await enableTilt(() => state === askedIn && (state !== "paused" || ui.frontScreen() === screen));
      if (r !== "ok" && r !== "stale") failTiltToStick(r);
    } else {
      setStickMode();
    }
    return controls.mode;
  },
  onRecalibrate: () => {
    const neutral = input.tilt.calibrate();
    if (neutral) {
      controls.tiltNeutral = neutral;
      saveControlPrefs(controls);
    }
  },
  feedbackSender: () => (api.signedIn ? (api.user?.callsign ?? null) : null),
  dayFeatures: () => dayFeatures(),
  updateFeatureOn: (f) => updateFeatureOn(f),
  onFeedback: async (message, email) => {
    await api.sendFeedback(message, email);
  },
  onSaveClip: async () => {
    if (sessionRecording) {
      if (!lastClipSidecar) snapshotClipSidecar();
      await stopSessionRecording(true);
    }
    if (!lastClipBlob) return false;
    const name = lastClipBasename ?? `orion-clip-${Date.now()}`;
    const filename = `${name}.${clipExtension(lastClipBlob)}`;
    const outcome = await saveClipToDevice(lastClipBlob, filename, { ios: isIosWebKit() });
    return outcome !== "failed";
  },
  onSendToInbox: async () => {
    if (!lastClipBlob || !lastClipSidecar || !lastClipBasename) return false;
    try {
      await api.uploadClipInbox(
        lastClipBlob,
        lastClipSidecar,
        lastClipBasename,
        clipExtension(lastClipBlob),
      );
      return true;
    } catch {
      return false;
    }
  },
  onRehearseDay: (date) => setRehearsalDay(date),
  onCrewSignIn: () =>
    community.showAuth(() => {
      applyCreatorAccess(api.clipInbox);
      showMenu();
    }),
  onPilot: (callsign) => community.showPilot(callsign, showMenu),
  onUnlockGoldPatrol: (source) => openGoldPatrol(source ?? "lobby_upsell"),
  onGoldPatrolWebCheckout: (plan) => {
    void (async () => {
      try {
        await startStripeCheckout(plan);
      } catch (e) {
        const msg = e instanceof ApiError ? e.message : "Checkout failed";
        ui.toast(msg);
      }
    })();
  },
  onManageGoldPatrol: () => manageGoldPatrol(),
  onNativeAnalytics: () => postNativeOpenAnalytics(),
  onNativeSettings: isShellHost() ? () => postShell({ type: "openSettings", section: "pilot" }) : undefined,
  launchPending: () => launchCheck !== null,
  getControls: () => ({ mode: controls.mode, tiltSupported: TiltControl.supported() }),
  getKeyBindings: () => keybinds,
  onRebind: (action, code) => {
    keybinds = assignKey(keybinds, action, code);
    saveKeyBindings(keybinds);
    input.setBindings(keybinds);
    return keybinds;
  },
  onResetKeyBindings: () => {
    keybinds = {
      up: [...DEFAULT_KEYBINDS.up],
      down: [...DEFAULT_KEYBINDS.down],
      left: [...DEFAULT_KEYBINDS.left],
      right: [...DEFAULT_KEYBINDS.right],
      pause: [...DEFAULT_KEYBINDS.pause],
    };
    saveKeyBindings(keybinds);
    input.setBindings(keybinds);
    return keybinds;
  },
});

// --- App shell (iOS 1.2, switch app.shell). The App Store binary boots this page as the web
// lobby v3 in one persistent WebView. Decided once at boot (after flagsReady) by the pure
// shellDecision: app.shell AND ui.lobby AND the build's protocol. Off: Swift shows its 1.1 Home
// and this page stays blank. Presentation only: no run rules, scoring, attempts or submit change. ---

const SHELL_VERSION = isShellHost() ? parseNativeShell(location.search) : null;
const SHELL_SESSIONS = parseShellSessions(location.search);
const SHELL_APP_VERSION = parseShellAppVersion(location.search);
const REVIEW_ASKED_KEY = "orion.review.askedVersion";
const SHELL_OFF: ShellDecision = { on: false, reason: "not-shell", lobby: null, stories: false };
let shellState: ShellDecision = SHELL_OFF;
/** `shellForce=1` from a server-confirmed crew/admin session: treated like a preview of app.shell + ui.lobby. */
let shellForced = false;
/** A good-moment candidate from the last result (app.review); asked at the next lobby repaint, never on the result. */
let reviewCandidate: ReviewReason | null = null;

function shellFlagPreview(): Record<string, boolean> {
  return shellForced ? { ...PREVIEW_FLAGS, "ui.lobby": true, "app.shell": true } : PREVIEW_FLAGS;
}

function decideShell(useCache = false): ShellDecision {
  const preview = shellFlagPreview();
  const input = {
    shellVersion: SHELL_VERSION,
    flagsLoaded: flagsLoaded() || shellForced,
    appShell: appFlags(preview).appShell,
    lobby: clientFlagsSnapshot(preview).lobby,
  };
  if (!useCache) return shellDecision(input);
  const storage = typeof localStorage !== "undefined" ? localStorage : null;
  return resolveShellDecisionWithCache(input, storage, { forced: shellForced });
}

/** The web lobby v3 is built on the website, and in the app only when the shell is on. */
function lobbyHostAllowed(): boolean {
  return isShellHost() ? shellState.on : !isAppBinary();
}

/** ui.lobby params for this host: the website's own, or the shell's AND-combined ones (null = off). */
function hostLobbyParams(): ReturnType<typeof clientFlagsSnapshot>["lobby"] {
  return isShellHost() ? shellState.lobby : clientFlagsSnapshot(PREVIEW_FLAGS).lobby;
}

/** ui.lobby params for today into the Ui (null = off). Never built on the play page or Capacitor. */
function syncLobbyFlags(): void {
  ui.setLobbyFlags(hostLobbyParams(), lobbyHostAllowed());
}
syncLobbyFlags();
onFlagsChange(() => {
  syncLobbyFlags();
  if (
    isShellHost() &&
    flagsLoaded() &&
    !shellForced &&
    SHELL_VERSION !== null &&
    Object.keys(PREVIEW_FLAGS).length === 0
  ) {
    const storage = typeof localStorage !== "undefined" ? localStorage : null;
    saveCachedShellDecision(storage, SHELL_VERSION, decideShell(false));
  }
});

const community = new CommunityUi(
  document.getElementById("ui")!,
  api,
  showMenu,
  () => {
    applyCreatorAccess(api.clipInbox);
    void recheckChallengeViewer();
    if (isShellHost() && api.user) shellSignedOutPosted = false;
    if (isShellHost()) exportNativeSession();
    // a reply that comes after its screen was left opens nothing, but the lobby must show the pilot it brought:
    // a new pilot signed in gets it painted for them (a focused control hands its focus to the same control
    // there); a sign-out, a deletion or the same pilot's profile mends it in place (its focus stays), and a
    // menu page in front keeps its place
    ui.syncPatrolReport(); // a day report of the pilot before goes first: the lobby is in front again then
    const lobbyUp = state !== "launching" && !briefingOpen && ui.lobbyInFront();
    if (lobbyUp && api.signedIn && lobbyPilot !== api.signIn) ui.repaintLobbyKeepingFocus(showMenu);
    else syncLobbyPilot(lobbyUp || undefined);
    // a guest result left for its sign-in and put back by Back: the pilot now signed in is asked, nothing is filed
    if (state === "gameover") finishedRun?.signedIn?.();
    queueMicrotask(readLobbyForNewPilot); // once the form took its own next step, often the menu
  },
);

community.tabBarFor = (tab) => ui.tabBarFor(tab);
community.funnelParamsFor = () => clientFlagsSnapshot(PREVIEW_FLAGS).funnel;

/** Manage-subscription row: website = a Stripe customer (portal); shell = any Gold subscriber (native Manage Gold covers Apple and Stripe). */
function manageGoldRow(): boolean {
  return isShellHost() ? api.tier === "premium" : api.stripeCustomer;
}

function menuCommunityExtras(): Pick<
  MenuCommunity,
  "tier" | "hasStripeCustomer" | "webBillingEnabled"
> {
  return {
    tier: api.tier,
    hasStripeCustomer: manageGoldRow(),
    webBillingEnabled: webStripeBillingAvailable(),
  };
}

/**
 * The daily lobby info object: what the lobby paints with and what the
 * hamburger / dossier menu rows act on. One builder for both callers.
 */
function dailyLobbyInfo(): DailyLobbyInfo {
  const mutatorsToday = todaysMutators();
  const cap = rankedDailyCap();
  const lobbyDate = PREVIEW_REHEARSAL_DATE ?? patrolDateStr();
  const gold = isGoldPatrol();
  return {
    dayNumber: dailyNumber(PREVIEW_REHEARSAL_DATE ? previewDailyDate() : undefined),
    patrolDate: patrolDateStr(),
    attemptsLeft: rankedAttemptsLeft(),
    maxAttempts: cap,
    best: pilotDay()?.best ?? null,
    online: api.online,
    touchDevice: isTouchDevice(),
    mutators: mutatorsToday,
    // pre-launch-gate days: mutatorsToday is empty (see mutators.ts
    // MUTATORS_START_DATE), so leave thresholds undefined too. The
    // lobby then skips the whole briefing card.
    medalThresholds:
      mutatorsToday.length > 0 ? medalThresholdsFor(mutatorsToday, lobbyDate, PREVIEW_FLAGS) : undefined,
    preview: PREVIEW_ACTIVE,
    previewDate: PREVIEW_REHEARSAL_DATE ?? undefined,
    creator: creatorAccess,
    upcomingDays: creatorAccess ? upcomingPatrols(14) : undefined,
    callsign: api.user?.callsign,
    country: api.user?.country,
    pendingFriends: api.pendingFriends,
    unlimitedDaily: unlimitedDailyRuns(),
    canFlyUnranked: unrankedDailyUnlocked(),
    fairnessGoldCopy: todayFairness()?.enforceForGold === true,
    showWebGoldPatrol: goldOfferAvailable() && !gold,
    showManageGoldPatrol: webStripeBillingAvailable() && api.stripeCustomer && gold,
    hasStripeCustomer: manageGoldRow(),
    tier: api.tier,
    goldPatrolPrices: webStripeBillingAvailable() ? webGoldPatrolPrices() : undefined,
  };
}

/** A menu, or a screen opened from it, is up: from its paint to the next launch. After a result too. */
let menuFront = false;
/** The sign-in the lobby's week and personal rank belong to. */
let lobbyPilot: object = api.signIn;
/** The last sign-in the lobby's reads went out for. */
let lobbyReadFor: object | null = null;

/**
 * Bring what the menu kept in line with the account: the same one once its profile loads, or
 * another. Repainted in place if a menu is in front, never over a launch, a flight or a result.
 */
function syncLobbyPilot(paint = menuFront && !briefingOpen && state === "menu"): void {
  const switched = lobbyPilot !== api.signIn;
  lobbyPilot = api.signIn;
  if (DAILY_ONLY) ui.refreshLobbyPilot(dailyLobbyInfo(), switched, paint);
  else ui.refreshMenu(menuCommunity(), paint);
}

/** A device clock a little ahead of the server's would be answered with the closed day's board. */
const LOBBY_TURN_GRACE_MS = 2000;
/** When the lobby in front is next held against the patrol date. */
let lobbyDayCheck = 0;
/** The patrol a lobby turned to by itself, until its board is read. */
let turnedBoardDue: string | null = null;
/** The network came back while that board was due, and no board read has gone out since. */
let networkBack = false;
/** Lobby board reads not answered yet. */
let boardReadsOut = 0;

/**
 * Every frame, and one comparison until the Pacific day turns: a lobby left open is then painted again for the
 * new patrol, with its board and attempts. Only while it is in front. Under a card, or behind a screen opened
 * from it, it waits for the way back. Nothing is launched, and a hidden tab turns once it is looked at again.
 */
function syncLobbyDay(): void {
  const now = Date.now();
  if (now < lobbyDayCheck || state !== "menu" || briefingOpen) return;
  const painted = ui.lobbyPatrolDate();
  if (painted === null) return;
  lobbyDayCheck = nextPatrolMidnight(new Date(now)).getTime() + LOBBY_TURN_GRACE_MS;
  if (painted === patrolDateStr(new Date(now))) return;
  turnedBoardDue = patrolDateStr(new Date(now));
  syncLobbyFlags(); // rows that start with this patrol
  ui.turnLobbyDay(() => openMenu(true)); // in the background: a read lost as a device wakes is not "offline"
}

/**
 * Every frame, and one comparison until the network returns to a lobby that turned without its board: then one
 * read, once that lobby is in front and no other board read is out. Only the board is painted.
 */
function syncTurnedBoard(): void {
  if (!networkBack || boardReadsOut > 0 || document.hidden || state !== "menu" || briefingOpen) return;
  const painted = ui.lobbyPatrolDate();
  if (painted === null) return;
  networkBack = false;
  if (painted === turnedBoardDue && painted === patrolDateStr()) fillDailyBoard(true);
}

/** The lobby's own reads. `extra`: in the background, for a sign-in no menu was painted for or a tab. */
function readLobby(extra = false): void {
  if (api.online) lobbyReadFor = api.signIn;
  fillDailyBoard(extra);
  fillLobbyWeek(extra);
}

function readLobbyForNewPilot(): void {
  if (!DAILY_ONLY || !menuFront || briefingOpen || state !== "menu" || community.isOpen || lobbyReadFor === api.signIn) return;
  readLobby(true);
}

function menuCommunity(): MenuCommunity {
  return {
    callsign: api.online ? (api.user?.callsign ?? undefined) : null,
    pendingFriends: api.pendingFriends,
    clipInbox: api.clipInbox,
    ...menuCommunityExtras(),
  };
}

/** Handed straight to buttons as their handler, so it takes no option: a click would pass its event as one. */
function showMenu(): void {
  openMenu(false);
}

/** `extra`: from the Patrol tab, over a lobby already read. A lost refresh keeps its data and the launch. */
function openMenu(extra: boolean): void {
  // a late answer or the startup redraw must not wipe the briefing: its own buttons paint what comes next
  if (briefingOpen) return;
  if (PHONE_LANDING) {
    ui.showPhoneLanding();
    return;
  }
  if (IS_NATIVE_PLAY || (isAppBinary() && !(isShellHost() && shellState.on))) {
    // play page, or a shell that is off / not decided yet: Swift owns the screen, stay blank
    ui.clearScreens();
    return;
  }
  syncLobbyPilot(false); // a guest save or a sign-out can have come since the last menu
  menuFront = true;
  if (DAILY_ONLY) {
    void recheckChallengeViewer();
    ui.setChallengeBanner(currentChallengeBanner(), challengeRecheck !== null);
    prefetchChallengeMint();
    // a late answer can repaint the lobby under a launch still being checked: that is not leaving it
    const waiting = launchCheck?.inLobby && launchCheck.screen === ui.frontScreen() ? launchCheck : null;
    // nor is it leaving a native sign-in asked for from this lobby
    const base = ui.baseScreen();
    const auth = base?.classList.contains("daily-lobby") && pendingNativeAuth?.screen === base ? pendingNativeAuth : null;
    ui.showDailyLobby(dailyLobbyInfo(), api.signIn);
    if (waiting) waiting.screen = ui.frontScreen();
    if (auth) auth.screen = ui.baseScreen();
    readLobby(extra);
    maybeShowPatrolComplete(false);
    maybeShowCreatorNote();
    maybeAskForReview();
    return;
  }
  bestScore = loadBestScore(pendingGameMode);
  bestTime = loadBestTime(pendingGameMode);
  ui.showMenu(bestScore, isTouchDevice(), menuCommunity());
  fillDailyHint();
}

/** Ask Swift for the rating dialog once, at the calm point after a good run. Swift keeps its own per-version guard. */
function maybeAskForReview(): void {
  if (!isShellHost() || !calmForReview(state, reviewCandidate !== null) || ui.hasPatrolComplete()) return;
  const reason = reviewCandidate as ReviewReason;
  reviewCandidate = null;
  // let the lobby paint first so the dialog lands on a calm screen
  window.setTimeout(() => {
    if (state !== "menu") return;
    if (ui.hasPatrolComplete()) return;
    // stored only when the ask is actually sent (a quick FLY within 700 ms must not burn the version)
    try {
      if (SHELL_APP_VERSION) localStorage.setItem(REVIEW_ASKED_KEY, SHELL_APP_VERSION);
    } catch {
      // private mode: Swift's guard still holds
    }
    postShell({ type: "requestReview", reason });
  }, 700);
}

/** Result screen: hold a review candidate when the run was a good moment (pure policy in reviewPrompt.ts). */
function recordReviewCandidate(run: {
  medalBefore: import("./medals").MedalTier | null;
  medalAfter: import("./medals").MedalTier | null;
  refunded: boolean;
}): void {
  if (!isShellHost()) return;
  let asked: string | null = null;
  try {
    asked = localStorage.getItem(REVIEW_ASKED_KEY);
  } catch {
    // private mode
  }
  const d = reviewDecision({
    params: appFlags(PREVIEW_FLAGS).appReview,
    shell: shellState.on,
    preview: PREVIEW_ACTIVE,
    archive: isArchiveRun(),
    training: runIsTraining || runIsFirstFlight,
    refunded: run.refunded,
    runSeconds: world.time,
    medalBefore: run.medalBefore,
    medalAfter: run.medalAfter,
    newPersonalBest: lastRunWasBest,
    sessions: SHELL_SESSIONS,
    appVersion: SHELL_APP_VERSION,
    askedVersion: asked,
  });
  reviewCandidate = d.ask ? d.reason : null;
}

/**
 * Fill the Daily Patrol hint with today's leader once the board loads.
 * MUST read the same combined (all-devices) ranking as TODAY'S BOARD below
 * it: this used to call the per-device daily board, so the hint could name
 * a different pilot (and a different, lower score) than TODAY'S BOARD #1
 * (2026-08-18 fix, Lucas's screenshot: desktop hint said 627k while the
 * combined board's #1 was a 1.01M phone score). The server already runs
 * every entry through sanitizeCallsignForDisplay before it reaches this
 * response; the `[&<>]` strip below is only HTML-escaping for the innerHTML
 * render, not content moderation.
 */
function fillDailyHint(): void {
  if (!api.online) return;
  void api
    .dailyLeaderboardCombined()
    .then((d) => {
      const top = d.entries[0];
      ui.setMenuDailyHint(
        top
          ? `today's leader: <b>${top.callsign.replace(/[&<>]/g, "")}</b> · ${top.best.toLocaleString()}`
          : "no scores posted yet today",
      );
    })
    .catch(() => {});
}

/**
 * Fill the daily-only lobby's inline leaderboard: one ranking merging every
 * device. The UI shows the top 10 by default; the full board is kept client-
 * side for search. The viewer's row is pinned below when their rank is outside
 * the top 10 (no pin if anonymous or no daily run today). `extra`: a background read, whose loss
 * keeps the rows and the online state (see Api.request). A board of another day than the one asked on (one of
 * the two clocks is past midnight, the other not) is never shown, and rows already there stay.
 */
function fillDailyBoard(extra = false): void {
  if (!api.online) return;
  const viewer = api.signIn;
  const date = patrolDateStr();
  networkBack = false; // this read is the one it was waiting for
  boardReadsOut++;
  void readCombinedDaily(extra)
    .then((d) => {
      if (viewer !== api.signIn || date !== patrolDateStr()) return; // the new day's lobby asks for its own
      if (d.date !== date) return ui.setDailyBoard(null, true);
      if (turnedBoardDue === date) turnedBoardDue = null;
      const myCallsign = api.user?.callsign;
      const entries = d.entries.map((e, i) => ({
        rank: i + 1,
        callsign: e.callsign,
        country: e.country,
        score: e.best,
        mode: e.mode,
        isMe: !!myCallsign && myCallsign === e.callsign,
        virtual: !!e.virtual,
        ladder: e.ladder,
      }));
      const inTopTen = entries.slice(0, 10).some((e) => e.isMe);
      const pinned =
        d.me && d.me.rank > 10 && myCallsign && !inTopTen
          ? sanitizePinnedRow({
              rank: d.me.rank,
              callsign: myCallsign,
              country: api.user?.country ?? "",
              score: d.me.best,
              mode: d.me.mode,
              isMe: true,
              ladder: api.me?.ladder ? { tier: api.me.ladder.tier } : undefined,
            })
          : null;
      ui.setDailyBoard({ entries, pinned });
    })
    .catch(() => {
      if (viewer === api.signIn && date === patrolDateStr()) ui.setDailyBoard(null, extra);
    })
    .finally(() => boardReadsOut--);
}

function fillLobbyWeek(extra = false): void {
  if (!api.signedIn || !api.online) return;
  const viewer = api.signIn;
  const today = patrolDateStr();
  const shiftDate = (dateStr: string, days: number): string => {
    const [y, m, d] = dateStr.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
  };
  const all: DailyHistoryEntry[] = [];
  const fetchChunk = (to: string, depth: number): void => {
    const from = shiftDate(to, -(DAILY_HISTORY_MAX_SPAN_DAYS - 1));
    const clampedFrom = from < DAILY_EPOCH_DATE ? DAILY_EPOCH_DATE : from;
    void api
      .dailyHistory(clampedFrom, to, extra)
      .then((r) => {
        if (viewer !== api.signIn) return;
        all.push(...r.entries);
        ui.setLobbyWeekServer(all);
        reportHistory = { signIn: viewer, entries: all }; // read under this sign-in, for "vs previous patrol"
        ui.syncPatrolReport();
        // Only fetch an earlier chunk if the pilot's streak actually reaches the boundary.
        const hitsBoundary = r.entries.some((e) => e.date === clampedFrom);
        if (hitsBoundary && clampedFrom > DAILY_EPOCH_DATE && depth < 6) {
          fetchChunk(shiftDate(clampedFrom, -1), depth + 1);
        }
      })
      .catch(() => {});
  };
  fetchChunk(today, 0);
}

// --- Patrol history calendar ---
//
// One month of day statuses at a time (see dailyHistory.ts for what each
// status means and why). Local history (save.ts) is always available
// instantly; a signed-in pilot's server history (api.ts dailyHistory) is
// fetched per month and layered on top, since it's the authoritative source
// once it answers (dayInfoFor prefers `server` over `local` when signed in).

/** Month currently shown, or null when the calendar isn't open. UTC
 * calendar months, matching the daily rollover boundary everywhere else. */
let calendarMonth: MonthKey | null = null;
/** Date the lobby strip asked to show. Scroll only; never click/unlock that day. */
let calendarFocusDate: string | null = null;
/** Reuse fetched months only within one sign-in, even if a callsign is reused. */
let calendarViewer: object | null = null;
const calendarServerCache = new Map<string, DailyHistoryEntry>();
/** "YYYY-MM" keys already fetched (or attempted), so re-opening a month
 * doesn't refire the request — including a month with zero entries, which
 * would otherwise look identical to "not fetched yet" and refetch forever. */
const calendarFetchedMonths = new Set<string>();
/** Months whose last read failed: shown as unavailable, and asked again only on a press. */
const calendarFailedMonths = new Set<string>();
/** Bumped on every navigation; a fetch response for a month the player has
 * since navigated away from is discarded instead of repainting a stale
 * screen (see renderPatrolCalendar). */
let calendarFetchToken = 0;
/** The calendar drawn last, with what it showed of the account. Forgotten once its screen is gone. */
let calendarDrawn: { screen: unknown; view: CalendarView } | null = null;

/** The rows held are the sign-in's held now: another pilot's are dropped before anyone reads them. */
function calendarFor(viewer: object): void {
  if (calendarViewer === viewer) return;
  calendarServerCache.clear();
  calendarFetchedMonths.clear();
  calendarFailedMonths.clear();
  // a read still out is the previous sign-in's: its answer is dropped, so it holds back none of this one's
  calendarReading = null;
  calendarViewer = viewer;
}

function monthKeyStr({ year, month }: MonthKey): string {
  return `${year}-${String(month + 1).padStart(2, "0")}`;
}

/** [earliest, latest] navigable months: always reaches back to DAILY_EPOCH_DATE (2026-07-14). */
function patrolCalendarBounds(): { min: MonthKey; max: MonthKey } {
  return patrolCalendarBoundsFor(patrolDateStr(), DAILY_EPOCH_DATE);
}

/** This device's local history, as a date -> log map (dayInfoFor wants
 * one entry at a time, loadDailyHistory returns the whole list). */
function localDailyMap(): Map<string, DailyDayLog> {
  const map = new Map<string, DailyDayLog>();
  for (const day of loadDailyHistory()) map.set(day.date, day);
  return map;
}

function monthKeyFromDate(date: string): MonthKey | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]) - 1 };
}

function clampMonthKey(key: MonthKey, min: MonthKey, max: MonthKey): MonthKey {
  const before =
    key.year < min.year || (key.year === min.year && key.month < min.month);
  const after =
    key.year > max.year || (key.year === max.year && key.month > max.month);
  if (before) return min;
  if (after) return max;
  return key;
}

function openPatrolCalendar(focusDate?: string): void {
  const { min, max } = patrolCalendarBounds();
  const fromStrip = focusDate ? monthKeyFromDate(focusDate) : null;
  calendarMonth = fromStrip ? clampMonthKey(fromStrip, min, max) : (calendarMonth ?? max);
  calendarFocusDate = fromStrip ? focusDate ?? null : null;
  // a profile that never landed gets one more try per opening
  if (api.holdsSession && !api.profileReady && !api.profileLoading) void api.refreshAccount();
  renderPatrolCalendar(true);
}

function calendarHandlers(): {
  onBack: () => void;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  onPlayDay: (date: string) => void;
} {
  const viewer = api.signIn;
  return {
    onBack: () => {
      calendarMonth = null;
      calendarFocusDate = null;
      if (state === "launching") {
        quitToMenu(); // Escape still works during the fade: stop the warp before any past date is dropped
        return;
      }
      cancelLaunch(); // a patrol picked here can still be waiting
      showMenu();
    },
    onPrevMonth: () => {
      if (!calendarMonth) return;
      calendarMonth = prevMonthOf(calendarMonth);
      calendarFocusDate = null;
      renderPatrolCalendar(true);
    },
    onNextMonth: () => {
      if (!calendarMonth) return;
      calendarMonth = nextMonthOf(calendarMonth);
      calendarFocusDate = null;
      renderPatrolCalendar(true);
    },
    onPlayDay: (date) => {
      if (api.signIn === viewer) playArchiveDay(date); // else the next frame redraws it
    },
  };
}

/** Gold Patrol / admin: fly a past Daily from the website calendar. Free cannot. */
function playArchiveDay(date: string): void {
  const today = patrolDateStr();
  if (date > today) return;
  if (date === today) {
    setWebArchive(null);
    beginLaunch(true);
    return;
  }
  if (!archiveGold()) {
    if (goldOfferAvailable() && !profileUnproven()) openGoldPatrol("archive_day");
    return;
  }
  // A refused offline launch must not redirect the next Daily to this date.
  setWebArchive(api.online ? date : null);
  beginLaunch(true);
}

/** A sign-in is held and its own profile has not landed: no tier to show, neither Gold nor free. */
function profileUnproven(): boolean {
  return api.holdsSession && !api.profileReady;
}

/**
 * What the calendar shows of the account right now. `loading` and `unavailable` follow the visible
 * month for a named pilot, whatever their profile does, and the profile read for a token without one.
 */
function calendarAccount() {
  calendarFor(api.signIn);
  const mKey = calendarMonth ? monthKeyStr(calendarMonth) : "";
  const failed = calendarFailedMonths.has(mKey);
  return {
    signIn: api.signIn,
    gold: archiveGold(),
    neutral: profileUnproven() && !nativeGold(),
    loading: api.signedIn ? api.online && !!mKey && !calendarFetchedMonths.has(mKey) && !failed : api.profileLoading,
    unavailable: api.signedIn ? failed : api.holdsSession && !api.profileLoading,
  };
}
type CalendarView = ReturnType<typeof calendarAccount>;

/** The same account as drawn: compared by value, with the sign-in by identity. */
function sameCalendarView(a: CalendarView, b: CalendarView): boolean {
  return a.signIn === b.signIn && a.gold === b.gold && a.neutral === b.neutral && a.loading === b.loading && a.unavailable === b.unavailable;
}

/** Build one month's grid from whatever data is available right now (local
 * history is synchronous; server rows already fetched are layered in
 * immediately, everything else fills in once its read settles). `loading`
 * tells the UI that read is still in flight, so it doesn't look like a
 * clean "no server data". */
function buildCalendarMonth(key: MonthKey, account: CalendarView): PatrolCalendarMonth {
  const { gold, neutral } = account;
  const days = calendarServerCache;
  const bounds = patrolCalendarBounds();
  const today = patrolDateStr();
  const epochDate =
    api.signedIn && api.joinedAt
      ? maxDateStr(DAILY_EPOCH_DATE, new Date(api.joinedAt).toISOString().slice(0, 10))
      : DAILY_EPOCH_DATE;
  const local = localDailyMap();
  const pad = leadingPadding(key.year, key.month);
  const total = daysInMonth(key.year, key.month);

  const showFutureCalendarDays = api.profileReady && (api.tier === "admin" || creatorAccess);
  const cells: CalendarCell[] = [];
  for (let i = 0; i < pad; i++) cells.push(null);
  for (let d = 1; d <= total; d++) {
    const dateStr = utcDateStr(key.year, key.month, d);
    let info = dayInfoFor(dateStr, {
      today,
      epochDate,
      signedIn: api.signedIn,
      local: local.get(dateStr) ?? null,
      server: days.get(dateStr) ?? null,
    });
    if (showFutureCalendarDays && info.status === "future") {
      info = { ...info, mutators: getMutatorsForDateStr(dateStr) };
    }
    cells.push({ ...info, dayOfMonth: d });
  }
  while (cells.length % 7 !== 0) cells.push(null);

  const weeks: CalendarCell[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));

  const beforeMin = key.year < bounds.min.year || (key.year === bounds.min.year && key.month <= bounds.min.month);
  const afterMax = key.year > bounds.max.year || (key.year === bounds.max.year && key.month >= bounds.max.month);

  return {
    label: monthLabel(key.year, key.month),
    weeks,
    canGoPrev: !beforeMin,
    canGoNext: !afterMax,
    signedIn: api.signedIn,
    loading: account.loading,
    serverUnavailable: account.unavailable,
    canFlyArchive: gold,
    showWebGoldPatrol: goldOfferAvailable() && !gold && !neutral,
    todayDate: today,
    attemptsLeft: rankedAttemptsLeft(),
    unlimitedDaily: gold && unlimitedDailyRuns(),
    isPremiumOrAdmin: gold || neutral, // also what locks a past day and makes its card open the offer
    showFutureCalendarDays,
  };
}

/**
 * Paint calendarMonth, asking the server for it if needed (one read per sign-in and month).
 * `pressed`: the pilot opened or turned to it, so a month that failed is asked for again.
 */
function renderPatrolCalendar(pressed = true): void {
  if (!calendarMonth) return;
  readCalendarMonth(calendarMonth, pressed);
  const account = calendarAccount();
  const screen = ui.showPatrolCalendar(buildCalendarMonth(calendarMonth, account), calendarHandlers(), calendarFocusDate ?? undefined);
  calendarDrawn = { screen, view: account };
}

/** The month read out now, under the latest token: a redraw nobody pressed for never sends it twice. */
let calendarReading: string | null = null;

/**
 * Read a month of the sign-in held now, unless it is fetched. A press asks again for one that failed
 * or is still out (the newest answer wins). A read nobody pressed for is a background one: losing it
 * does not count as offline (see `Api.request`).
 */
function readCalendarMonth(key: MonthKey, pressed: boolean): void {
  const viewer = api.signIn;
  calendarFor(viewer);
  const mKey = monthKeyStr(key);
  if (!api.signedIn || !api.online || calendarFetchedMonths.has(mKey)) return;
  if (!pressed && (calendarFailedMonths.has(mKey) || calendarReading === mKey)) return;
  const token = ++calendarFetchToken;
  calendarReading = mKey;
  const settle = (entries: DailyHistoryEntry[] | null): void => {
    // A slow first visit to this month must not replace a newer cached score, nor another pilot's.
    if (api.signIn !== viewer || token !== calendarFetchToken) return;
    calendarReading = null;
    if (entries) {
      calendarFetchedMonths.add(mKey);
      calendarFailedMonths.delete(mKey);
      for (const entry of entries) calendarServerCache.set(entry.date, entry);
    } else calendarFailedMonths.add(mKey);
    if (calendarMonth && monthKeyStr(calendarMonth) === mKey && calendarInFront()) renderPatrolCalendar(false);
  };
  void api
    .dailyHistory(utcDateStr(key.year, key.month, 1), utcDateStr(key.year, key.month, daysInMonth(key.year, key.month)), !pressed)
    .then((r) => settle([...r.entries]))
    .catch(() => settle(null));
}

/** The calendar drawn last is the screen in front: not covered by the briefing, a launch fade or a result. */
function calendarInFront(): boolean {
  const screen = calendarDrawn?.screen as { isConnected?: boolean } | undefined;
  return !!screen && screen.isConnected !== false && state !== "launching" && !briefingOpen && !ui.hasPatrolComplete();
}

/** Each frame: a calendar in front that no longer shows the account as it is now is drawn again. */
function syncPatrolCalendar(): void {
  if (!calendarDrawn) return;
  if ((calendarDrawn.screen as { isConnected?: boolean }).isConnected === false) calendarDrawn = null;
  else if (calendarInFront() && !sameCalendarView(calendarDrawn.view, calendarAccount())) renderPatrolCalendar(false);
}

/** Drop a launch still waiting, with its past patrol and its briefing. */
function cancelLaunch(): void {
  launchCheck = null;
  setWebArchive(null);
  settleBriefed();
}

/**
 * Launch entry point: on touch devices with a motion sensor, first offer the
 * choice between the default touch stick and tilt mode.
 * Desktop has no sensor, so it goes straight in.
 * `tapped` is false when the press had to wait for the account: its tap may no longer count for the browser.
 */
function beginLaunch(daily: boolean, gameMode: GameMode = "classic", training = false, unranked = false, tapped = true, preview = false): void {
  ensureSessionRecording();
  if (state === "launching" || briefingOpen || scoreGoesFirst()) return; // the open briefing answers for its own launch
  launchCheck = null; // this press replaces one still being checked
  // before the offline gate: a profile lost to the connection is asked for again here
  if (daily && !training && budgetUnchecked() && !(unranked && unrankedDailyUnlocked()) && !briefingHoldsBudget(false)) {
    void checkBudget(() => beginLaunch(daily, gameMode, training, unranked, false, preview));
    return;
  }
  if (daily && !training && !api.online) {
    ui.toast("Can't reach patrol command. Training Ground is open offline.");
    return;
  }
  const wantUnranked = unranked && daily && !training;
  if (wantUnranked && !unrankedDailyUnlocked()) {
    quitToMenu();
    return;
  }
  // `preview`: the button pressed said so, even if PREVIEW_ACTIVE was refreshed under it since
  pendingPreview = daily && !training && !wantUnranked && (preview || PREVIEW_ACTIVE);
  refreshPreviewActive(); // only now: it can erase what was offered
  if (previewChoiceOver()) {
    quitToMenu();
    return;
  }
  const funnel = clientFlagsSnapshot(PREVIEW_FLAGS).funnel;
  const hasChallenge =
    activeChallengeTarget() !== null ||
    loadChallengeContext(sessionStorage) !== null ||
    arrivalChallengeCode !== null;
  let firstFlight = false;
  if (
    daily &&
    !training &&
    !wantUnranked &&
    !PREVIEW_ACTIVE &&
    !webArchiveDate &&
    !NATIVE_ARCHIVE &&
    !shouldSkipFirstFlightForChallenge(funnel, hasChallenge) &&
    shouldStartFirstFlight(loadRunCount(), loadFirstFlightDone(), IS_NATIVE_PLAY)
  ) {
    firstFlight = true;
    training = true;
  }
  // daily-only site: out of attempts -> back to the lobby (shows the countdown).
  // Preview runs and unlocked unranked replays never hit this lockout.
  if (daily && !training && !wantUnranked && dailyLaunchBlocked() && !briefingHoldsBudget(false)) {
    quitToMenu();
    return;
  }
  pendingDaily = daily;
  pendingTraining = training;
  pendingFirstFlight = firstFlight;
  pendingUnranked = wantUnranked;
  if (!daily && !training) {
    pendingGameMode = gameMode;
    saveGameMode(gameMode); // the menu remembers the last mode flown
  }
  if (IS_NATIVE_PLAY && NATIVE_AUTO === "stick") {
    setStickMode();
    void launchWithFlags();
    return;
  }
  if (IS_NATIVE_PLAY && NATIVE_AUTO === "tiltconfirm") {
    ui.showTiltReadyConfirm(
      () => {},
      () => ui.showModeSelect(controls.mode, () => {}),
    );
    return;
  }
  const touch = isTouchDevice();
  const tiltSupported = TiltControl.supported();
  if (
    shouldShowControlModal({
      touch,
      tiltSupported,
      tiltPromptSeen: controls.tiltPromptSeen,
      funnel,
    })
  ) {
    const archiveDay = webArchiveDate;
    ui.showModeSelect(controls.mode, (mode) => {
      // an earlier choice dropped meanwhile must not turn this one into today's Daily
      webArchiveDate = archiveDay;
      controls.tiltPromptSeen = true;
      saveControlPrefs(controls);
      if (mode === "tilt") {
        void launchOnTilt(true);
      } else {
        setStickMode();
        doLaunch();
      }
    });
    return;
  }
  if (touch && tiltSupported) {
    if (!controls.tiltPromptSeen) {
      controls.tiltPromptSeen = true;
      saveControlPrefs(controls);
    }
    if (controls.mode === "tilt" && !input.tilt.ready) {
      void launchOnTilt(tapped);
      return;
    }
    if (controls.mode !== "tilt") setStickMode();
  }
  doLaunch();
}

/**
 * Get the tilt sensor going for the launch just asked for, then launch, on the stick if the player said
 * no or the phone has no data. Nothing happens if the pilot, the screen or the state has changed by then.
 */
async function launchOnTilt(tapped: boolean): Promise<void> {
  if (state === "launching" || briefingOpen) return;
  // the control picker can stay up for long: no motion request for a flight that cannot go ahead
  if (!clearedToLaunch(() => void launchOnTilt(false))) return;
  const check = holdLaunch();
  const r = await enableTilt(() => launchCheck === check && check.wanted());
  if (launchCheck !== check) return; // a newer press has its own answer coming
  launchCheck = null;
  if (r === "stale" || !check.wanted()) return check.dropped();
  if (r === "needs-tap" && !tapped) {
    // this Confirm is the tap the browser wants
    ui.showTiltReadyConfirm(() => void launchOnTilt(true), quitToMenu);
    return;
  }
  if (r !== "ok") failTiltToStick(r); // permission denied -> fly with the stick
  doLaunch();
}

/** True while the mission briefing is up: launch handlers (Space, taps, retries) are ignored. */
let briefingOpen = false;

/** What the briefing of the launch under way showed, until that launch takes off or is dropped. */
let briefed: briefing.BriefingContext | null = null;

/**
 * The patrol to fly is no longer the one the briefing showed: its date has passed, its conditions
 * changed on the same patrol, or a preview came and it would not count. A briefed launch never flies
 * a patrol it did not show: it stops with nothing spent, and the next press briefs the patrol now
 * live. Midnight under a launch without a briefing stays the day model's (it flies the new patrol),
 * and a flight already up is never stopped. A preview that ends is previewChoiceOver()'s to refuse.
 */
function briefingOutdated(): boolean {
  if (!briefed) return false;
  if (PREVIEW_ACTIVE && !briefed.preview) return true;
  return briefed.patrolDate !== currentPatrolDateStr() || mutatorIds(briefed.mutators) !== mutatorIds(todaysMutators());
}

/**
 * The launch its briefing confirmed is over: it took off, was refused or was stopped. The day counts
 * as briefed, unless the patrol changed since: that one is briefed again.
 */
function settleBriefed(): void {
  if (briefed && !briefingOutdated() && briefed.patrolDate === currentPatrolDateStr()) briefing.recordSeen(briefed);
  briefed = null;
}

/** Take an outdated briefing down, through its own Back. The next launch shows the patrol as it is now. */
function dropOutdatedBriefing(): void {
  if (briefingOpen && briefingOutdated()) briefing.cancelBriefing();
}

/**
 * The gates of the pending launch. False if it is refused (back to the lobby), or has to wait for the
 * pilot's account first: `again` then runs once that is known.
 */
function clearedToLaunch(again: () => void, quick = false): boolean {
  launchCheck = null;
  const briefingAsks = pendingDaily && !pendingTraining && !pendingUnranked && briefingHoldsBudget(quick);
  if (pendingDaily && budgetUnchecked() && !(pendingUnranked && unrankedDailyUnlocked()) && !briefingAsks) {
    void checkBudget(again);
    return false;
  }
  // daily-only retry path (Fly again / Space): the attempt budget still
  // rules, except for a preview run or an unlocked unranked practice replay.
  if (pendingUnranked && !unrankedDailyUnlocked()) {
    quitToMenu();
    return false;
  }
  if (pendingDaily && !pendingUnranked && dailyLaunchBlocked() && !briefingAsks) {
    quitToMenu();
    return false;
  }
  return true;
}

/**
 * A ranked Daily whose briefing is to show, for a held session whose account is still loading: the
 * briefing opens at once, and takeoff waits for the count at the end of the warp (startRun), so nothing
 * ranked flies unchecked. Every other launch asks for the account first (checkBudget).
 */
function briefingHoldsBudget(quick: boolean): boolean {
  return budgetUnchecked() && briefing.shouldShow({ ...buildBriefingContext(quick), mode: "daily", archive: false, quick });
}

/** The warp is over and the count is still loading: takeoff waits for it here, then the gates decide again. */
function awaitAccountAtTakeoff(held: HeldLaunch): void {
  launchCheck = held;
  fx = null;
  ui.toast("Checking your attempts…");
  void api.confirmAccount().then(() => {
    if (launchCheck !== held || state !== "launching") return;
    ui.hideToast();
    held.waitsForAccount = false; // a count still unknown now refuses the takeoff
    fx = { kind: "flash", t: 0 };
    startRun();
    if ((state as AppState) !== "playing" && budgetUnchecked()) { // startRun moved it on, or back to the lobby
      ui.toast(api.online ? "Couldn't check your attempts. Try again." : "Can't reach patrol command. Training Ground is open offline.");
    }
  });
}

/**
 * The free preview this launch was chosen as is gone, by its expiry or with its pilot: it would take
 * off ranked. The lobby then offers that flight, for another press.
 */
function previewChoiceOver(): boolean {
  return pendingPreview && !PREVIEW_ACTIVE;
}

/** Fly again, by button or key: a new launch. A preview's result offers another preview, whoever is signed in by now. */
function flyAgain(): void {
  if (state === "launching" || briefingOpen) return;
  const offered = PREVIEW_ACTIVE || (state === "gameover" && runIsDaily && runIsPreview);
  pendingPreview = pendingDaily && !pendingTraining && !pendingUnranked && offered;
  doLaunch(true);
}

function doLaunch(quick = false): void {
  if (state === "launching" || briefingOpen || scoreGoesFirst()) return;
  // An expired creator preview must not keep sandboxing the next real run.
  refreshPreviewActive();
  if (previewChoiceOver()) {
    quitToMenu();
    return;
  }
  // First launch of a session with stale or no switch rows: give the server a
  // moment (1.5 s max) so the run resolves today's rules, not yesterday's cache.
  if (flagsNeedWait()) {
    void launchWithFlags(quick);
    return;
  }
  if (!clearedToLaunch(() => doLaunch(quick), quick)) return;
  const held = holdLaunch(); // the briefing and the warp still belong to this press
  if (pendingDaily && !pendingTraining && !pendingUnranked && budgetUnchecked()) held.waitsForAccount = true;
  // Mission briefing (ui.lobby, web only). Every early return above stays first,
  // so a blocked or waiting launch never opens it. The stub never shows.
  const briefingCtx = buildBriefingContext(quick);
  if (briefing.shouldShow(briefingCtx)) {
    audio.unlock();
    briefingOpen = true;
    briefed = briefingCtx;
    pendingPreview ||= briefingCtx.preview; // its own PREVIEW tag is what LAUNCH answers
    void briefing.maybeShowBriefing(briefingCtx).then((go) => {
      briefingOpen = false;
      if (!go) briefed = null; // taken back: nothing was confirmed
      if (go && held.canFly()) return doLaunchAfterBriefing(quick);
      launchCheck = null;
      quitToMenu();
    });
    return;
  }
  doLaunchAfterBriefing(quick);
}

/** Everything the briefing needs, read from the launch state (nothing is spent or changed). */
function buildBriefingContext(quick: boolean): briefing.BriefingContext {
  const patrolDate = currentPatrolDateStr();
  const mode: briefing.BriefingContext["mode"] = pendingFirstFlight
    ? "firstFlight"
    : pendingTraining
      ? "training"
      : pendingDaily
        ? "daily"
        : pendingGameMode;
  const mutators = pendingDaily && !pendingTraining ? todaysMutators() : [];
  return {
    patrolDate,
    patrolNumber: dailyNumber(new Date(`${patrolDate}T12:00:00Z`)),
    mutators: mutators.map((m) => ({ id: m.id, name: m.name, subline: m.subline, hudRule: m.hudRule, tags: m.tags })),
    quick,
    mode,
    archive: isArchiveRun(),
    preview: PREVIEW_ACTIVE,
    effects: effectiveEffects(settings),
    shake: settings.screenShake,
    params: hostLobbyParams(),
    allowed: lobbyHostAllowed(),
    funnel: clientFlagsSnapshot(PREVIEW_FLAGS).funnel,
    // audio.briefingStamp lands with WS-B; absent until then.
    playStamp: () => (audio as { briefingStamp?: () => void }).briefingStamp?.(),
  };
}

function doLaunchAfterBriefing(quick: boolean): void {
  menuFront = false;
  calendarMonth = null; // kept until here, so a calendar that stays up after a refused press stays whole
  audio.unlock();
  audio.pauseMusic();
  warpSeconds = quick ? RETRY_WARP_SECONDS : WARP_SECONDS;
  audio.warp(warpSeconds);
  state = "launching";
  fx = { kind: "warp", t: 0 };
  ui.fadeOutScreens();
}

/**
 * Pilot dossier (lobby v3 PILOT tab, WS-P). Paints at once from local data, then
 * repaints when the server history and profile land (only while the dossier is
 * still the screen on show). Outside the daily-only lobby it opens the profile,
 * like the old PILOT button.
 */
function openPilotDossier(): void {
  if (!DAILY_ONLY) {
    if (api.signedIn) community.showProfile();
    else community.showAuth(showMenu);
    return;
  }
  const today = patrolDateStr();
  const signedIn = api.signedIn;
  const epochDate =
    signedIn && api.joinedAt
      ? maxDateStr(DAILY_EPOCH_DATE, new Date(api.joinedAt).toISOString().slice(0, 10))
      : DAILY_EPOCH_DATE;
  const lobbyInfo = dailyLobbyInfo(); // what the hamburger rows act on
  const base: PilotDossierData = {
    signedIn,
    guest: !signedIn,
    callsign: api.user?.callsign ?? null,
    country: api.user?.country ?? "",
    joinedAt: api.joinedAt,
    today,
    epochDate,
    history: [],
    local: loadDailyHistory(),
    todayBestScore: lobbyInfo.best?.score ?? null,
    profile: null,
    loading: signedIn && api.online,
    menuRows: ui.lobbyMenuRows(lobbyInfo),
    goldPlate: {
      show: !!lobbyInfo.showWebGoldPatrol,
      priceLabel: lobbyInfo.showWebGoldPatrol ? goldPlatePrice() : null,
    },
    canFlyArchive: isGoldPatrol(),
    ladder: api.me ? { merit: api.me.ladder.merit, equippedTrail: api.me.cosmetics.trail ?? null } : null,
  };
  const dossierCb: PilotDossierCallbacks = {
    onPatrolCalendar: (date) => openPatrolCalendar(date),
    onGoldPlate: () => openGoldPatrol("lobby_upsell"),
    onSignIn: () => community.showAuth(openPilotDossier),
    onAccount: () => community.showProfile(),
    onTrail: (id) =>
      api.updateProfile({ cosmetics: { trail: id } }).then(
        () => true,
        () => false,
      ),
  };
  let host: HTMLElement | null = null;
  const paint = (data: PilotDossierData): void => {
    ui.showCustomScreen(
      (root) => {
        root.classList.add("pd-screen");
        host = buildPilotDossier(pilotDossierModel(data), dossierCb);
        root.append(host);
      },
      { tab: "pilot", back: () => showMenu() },
    );
  };
  paint(base);
  if (!signedIn || !api.online || !api.user) return;

  // History since the pilot's first patrol (server spans are capped, so fetch in chunks) plus the profile.
  const chunks: Array<[string, string]> = [];
  for (let from = epochDate, n = 0; from <= today && n < 6; n++) {
    const end = new Date(`${from}T00:00:00.000Z`);
    end.setUTCDate(end.getUTCDate() + DAILY_HISTORY_MAX_SPAN_DAYS - 1);
    const to = end.toISOString().slice(0, 10) < today ? end.toISOString().slice(0, 10) : today;
    chunks.push([from, to]);
    const next = new Date(`${to}T00:00:00.000Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    from = next.toISOString().slice(0, 10);
  }
  const mine = host as HTMLElement | null;
  void Promise.all([
    Promise.all(chunks.map(([f, t]) => api.dailyHistory(f, t).then((r) => r.entries).catch(() => [] as DailyHistoryEntry[]))),
    api.playerProfile(api.user.callsign).catch(() => null),
  ]).then(([parts, profile]) => {
    if (!mine || !mine.isConnected) return; // the pilot left the dossier meanwhile
    paint({ ...base, history: parts.flat(), profile, loading: false });
  });
}

/**
 * Equipped cosmetics for the next frame; null trail = the default hull trail.
 * Called every frame, so it is cached until `api.me` is replaced (GET /api/me,
 * a score response or an equip all swap that object). Signed out, or with the
 * `orders` switch off, `api.me` is null and nothing extra is drawn. Previews
 * show the trail too (visual only).
 */
let cosmeticsFor: { me: typeof api.me; value: { trail: TrailCosmetic | null } } | null = null;
function currentCosmetics(): { trail: TrailCosmetic | null } {
  const me = api.me;
  if (!cosmeticsFor || cosmeticsFor.me !== me) {
    cosmeticsFor = { me, value: { trail: me ? equippedTrail(me.cosmetics.trail, me.ladder.tier) : null } };
  }
  return cosmeticsFor.value;
}

/** Seed for the run's Daily Patrol: same patrol date label → same opening script. */
function dailySeed(): number {
  const dateStr =
    runIsDaily && runIsPreview && PREVIEW_REHEARSAL_DATE
      ? PREVIEW_REHEARSAL_DATE
      : runPatrolDate;
  return hashString(`orion-daily-${dateStr}`);
}

/** Board entries to pace rows: the signed-in pilot's own row is `self`; rows without a callsign are dropped. */
function toPaceRows(d: { entries: { callsign: string; best: number }[] }): pace.PaceRow[] {
  const me = api.user?.callsign;
  return d.entries
    .filter((e) => !!e.callsign)
    .map((e) => ({ callsign: e.callsign, score: e.best, self: !!me && me === e.callsign }));
}

function startRun(): void {
  reviewCandidate = null; // a new run voids any held review ask
  const held = launchCheck;
  launchCheck = null;
  if (held?.waitsForAccount && budgetUnchecked() && held.canFly()) return awaitAccountAtTakeoff(held);
  if (held?.overPause && !held.canFly()) return backToPause();
  // during the launch warp the pilot changed, the last attempt was flown elsewhere, or the patrol
  // rolled over (practice is locked again on the new one)
  if (held?.canFly() === false || briefingOutdated() || previewChoiceOver() || (pendingUnranked && !unrankedDailyUnlocked())) {
    state = "menu"; // the app's play page leaves without changing these itself
    fx = null;
    quitToMenu();
    return;
  }
  finishedRun = null; // late answers for the previous run no longer own the screen
  pendingNativeAuth = null;
  audio.unlock();
  // boards are per platform: phone tilt, phone touch stick, or desktop keys
  runMode = input.tiltActive ? "tilt" : isTouchDevice() ? "touch" : "desktop";
  runIsTraining = pendingTraining;
  runIsFirstFlight = pendingFirstFlight;
  runIsDaily = pendingDaily && !pendingTraining;
  runIsUnranked = pendingUnranked && runIsDaily && !PREVIEW_ACTIVE && !isArchiveRun();
  runGameMode = runIsDaily || runIsTraining ? "classic" : pendingGameMode;
  // Read the clock once: everything below, the result and the submit use this date,
  // so a run that lasts past midnight stays on the patrol it was launched on.
  runPatrolDate = currentPatrolDateStr();
  if (held?.overPause) noteQuit(); // the paused flight ends here
  runIsPreview = PREVIEW_ACTIVE;
  activeFlight = { launchedBy: launchPilot(), preview: PREVIEW_ACTIVE };
  if (!activeFlight.launchedBy && api.choosing) activeFlight.asks = api.choice;
  pageFlights.push(activeFlight);
  // an attempt is spent the moment a ranked daily run starts (quitting mid-run
  // counts); preview and unranked practice runs never spend attempts
  if (DAILY_ONLY && runIsDaily && !PREVIEW_ACTIVE && !isArchiveRun() && !runIsUnranked) {
    // another tab may have signed a different pilot in: their count is not this flight's to spend,
    // so it is counted on this page alone, if the pilot's own count is known
    const own = pilotDay();
    const held = holdsDay(loadDailyDay(runPatrolDate));
    if (!currentPilot() && (api.holdsSession || !held)) {
      // no name to spend it under yet: it waits with this sign-in, and no stored day changes
      activeFlight.early = earlyFlights() ?? (api.signIn.early = { date: runPatrolDate, used: 0, best: null });
      activeFlight.early.used += 1;
      activeFlight.earlyIndex = activeFlight.early.used;
    } else {
      activeFlight.day = held ? useDailyAttempt(runPatrolDate, pilotOwner()) : own ? { ...own, ...pilotOwner(), used: own.used + 1 } : undefined;
      if (activeFlight.day) pageDay = { signIn: api.signIn, day: activeFlight.day };
    }
  }
  runRefunded = false;
  activeRunToken = null;
  const tokenSeq = ++activeRunTokenSeq;
  if (!runIsTraining && !runIsFirstFlight && !runIsUnranked && !PREVIEW_ACTIVE && api.online) {
    void api.requestRunToken(undefined, runIsDaily && !isArchiveRun() ? runPatrolDate : undefined).then((tok) => {
      if (activeRunTokenSeq === tokenSeq) activeRunToken = tok;
    });
  }
  // PBs are per game mode — the NEW RECORD beat compares like-for-like
  bestScore = loadBestScore(runGameMode);
  bestTime = loadBestTime(runGameMode);
  // Daily Mutators apply ONLY to Daily Patrol; Classic/Iron Rain/Training
  // Ground never see an override (see mutators.ts). todaysMutators() folds
  // in the ?mutator= preview override, if one's active.
  if (runIsDaily) {
    setActiveMutators(todaysMutators(runPatrolDate), runPatrolDate);
  } else {
    clearActiveMutators();
  }
  currentViewScale = runIsDaily ? mutatorViewScale() : 1;
  // Daily Patrol deals everyone the same script (and no beginner grace);
  // normal runs soften the opening for a player's first few flights.
  setRunSeed(runIsDaily ? dailySeed() : null);
  const grace = runIsDaily || runIsTraining ? 0 : clamp01(1 - loadRunCount() / 3);
  // Switch rules resolve once, from the run's patrol date (archive and
  // rehearsal dates included), so a board never mixes rules.
  const rules = resolveRunRules(runPatrolDate, {
    daily: runIsDaily,
    training: runIsTraining,
    gameMode: runGameMode,
    sandbox: false,
    previewFlags: PREVIEW_FLAGS,
  });
  world = createWorld(
    renderer.viewW * currentViewScale,
    renderer.viewH * currentViewScale,
    false,
    grace,
    runGameMode,
    runIsDaily,
    runIsTraining,
    rules,
  );
  world.clipView = { w: canvas.clientWidth, h: canvas.clientHeight };
  // The Daily Patrol flight, decided here once from the pinned rules: the live
  // Daily and its unranked practice only (website and app alike), never an
  // archive day, Training, First Flight or another mode.
  patrolFlight.launch(world, {
    rules,
    patrolDate: runPatrolDate,
    daily: runIsDaily,
    archive: isArchiveRun(),
    training: runIsTraining,
    firstFlight: runIsFirstFlight,
    gameMode: runGameMode,
  });
  orders.onRunStart({
    patrolDate: runPatrolDate,
    daily: runIsDaily,
    today: runPatrolDate === patrolDateStr() && !isArchiveRun(),
    preview: PREVIEW_ACTIVE || world.rules.preview || runIsUnranked,
    training: runIsTraining,
    params: ordersParamsFor(runPatrolDate, PREVIEW_FLAGS),
  });
  // Freeze the arrival for replies. Pace and comparisons require a live opponent.
  runChallengeTarget =
    runIsDaily && !runIsFirstFlight && !runIsTraining && !runIsUnranked ? activeChallengeTarget() : null;
  const paceTarget = paceTargetFor(runChallengeTarget, challengeParams());
  pace.onRunStart({
    daily: runIsDaily,
    archive: isArchiveRun(),
    preview: PREVIEW_ACTIVE || world.rules.preview || runIsUnranked,
    online: api.online,
    fetchBoard: () => api.dailyLeaderboardCombined(BOARD_MAX_ROWS, true).then(toPaceRows),
    ...(paceTarget ? { target: paceTarget, firstFlight: runIsFirstFlight } : {}),
  });
  if (runChallengeTarget?.status === "live") fireChallengeEvent(runChallengeTarget.code, "flew");
  void setPlayChrome(true);
  recordBeaten = false;
  particles.clear();
  popups.clear();
  accumulator = 0;
  state = "playing";
  settleBriefed();
  ui.hideAll();
  if (runIsFirstFlight) {
    lastFirstFlightHint = firstFlightHint(0, isTouchDevice(), world.rules.overdrive !== null);
    ui.showFirstFlightHud(() => skipFirstFlight());
    ui.setTutorialHint(lastFirstFlightHint);
  }
  audio.playTrack(runIsTraining ? "training" : "game");
  // opt-in local recording (settings toggle + browser support gate both live
  // in recorder.ts); starts fresh every run, previous clip discarded. Training
  // Ground never reaches the game-over screen (no save-clip button to use it),
  // so skip it there rather than burn CPU for nothing.
  lastClipBlob = null;
  lastClipReady = null;
  lastClipCapped = false;
  lastClipSidecar = null;
  lastClipBasename = null;
  clipPowerLog = [];
  activeRecording =
    !sessionRecording && settings.recordRuns && api.clipInbox && !runIsTraining
      ? startRecording(canvas, { preferMp4: isIosWebKit(), audioStream: clipAudioStream() })
      : null;
  // dev-only console handle for manual playtesting (never in prod builds)
  if (import.meta.env.DEV) (window as unknown as { orionWorld: World }).orionWorld = world;
}

/** Flight school: a sandbox world with scripted static drones, no spawner. */
function skipFirstFlight(): void {
  if (!runIsFirstFlight || state === "launching") return;
  markFirstFlightDone();
  pendingDaily = true;
  pendingTraining = false;
  pendingFirstFlight = false;
  const quick = clientFlagsSnapshot(PREVIEW_FLAGS).funnel?.skippableFirstFlight === true;
  doLaunch(quick);
}

function launchDailyAfterFirstFlight(): void {
  markFirstFlightDone();
  pendingDaily = true;
  pendingTraining = false;
  pendingFirstFlight = false;
  doLaunch();
}

function completeFirstFlight(): void {
  if (!runIsFirstFlight || state !== "playing") return;
  markFirstFlightDone();
  pendingDaily = true;
  pendingTraining = false;
  pendingFirstFlight = false;
  state = "gameover";
  fx = null;
  gameOverUiShown = true;
  audio.setThrustLevel(0);
  audio.pauseMusic();
  void setPlayChrome(false);
  ui.showTrainingEnd(DAILY_ONLY ? (rankedAttemptsLeft() ?? 1) : 1, {
    firstFlight: true,
    onFlyPatrol: launchDailyAfterFirstFlight,
  });
}

function datedBoard(d: DailyCombinedResponse): DatedGoalBoard {
  // An incomplete row makes both the rank and the nearest opponent uncertain.
  if (typeof d.date !== "string" || !Array.isArray(d.entries) ||
      d.entries.some((e) => !Number.isFinite(e?.best) || typeof e.callsign !== "string" || !e.callsign.trim())) {
    throw new Error("Incomplete daily board");
  }
  return { date: d.date, entries: d.entries.map((e) => ({ callsign: e.callsign, score: e.best })) };
}

/** Pilots to chase on a patrol date, from the cached board (own row and other dates left out). */
function rivalsOn(patrolDate: string, score: number): GoalBoardEntry[] {
  // Check before removing the pilot's own row. A truncated board cannot
  // identify the nearest rival when the run is below every visible score.
  const rows = cachedCombinedDaily?.entries;
  if (rows && rows.length >= BOARD_MAX_ROWS && rows.every((e) => e.score > score)) return [];
  const own = (flightPilot() ?? api.user)?.callsign;
  return goalRivals(cachedCombinedDaily, patrolDate, own ? sanitizeCallsignForDisplay(own) : null);
}

/** Read today's combined board and cache it for `rivalsOn`. `optional`: see `Api.request`. */
async function readCombinedDaily(optional = false): Promise<DailyCombinedResponse> {
  const viewer = api.signIn;
  const seq = ++boardReadSeq;
  const d = await api.dailyLeaderboardCombined(BOARD_MAX_ROWS, optional);
  const board = datedBoard(d);
  if (viewer === api.signIn && seq > cachedBoardSeq) {
    cachedBoardSeq = seq;
    cachedCombinedDaily = board;
  }
  return d;
}

/** The run on screen is compared with today's live board (never archive, closed patrol, preview, unranked or refunded). */
function comparesWithToday(run: FinishedRun): boolean {
  if (!run.daily || run.day !== patrolDateStr() || isArchiveRun()) return false;
  return !runIsPreview && shouldSubmit(world.rules) && !runIsUnranked && !runRefunded;
}

/**
 * One fresh board read per result, shared by the goal line and the guest rank: other
 * pilots may have posted since the lobby loaded. Nothing waits for it. The answer is
 * dropped when it fails, the result is gone, the pilot changed (guest signup included)
 * or the patrol day turned.
 */
async function refreshResultBoard(
  run: FinishedRun,
  goal: { thresholds: import("./medals").MedalThresholds; bestToday: number } | null,
): Promise<void> {
  if (!comparesWithToday(run)) return;
  const signedIn = api.signedIn;
  const guest = !signedIn && !run.pilot && !api.holdsSession;
  if (!goal && !guest) return;
  const viewer = api.signIn;
  const pilot = api.user?.callsign;
  try {
    await readCombinedDaily(true);
  } catch {
    return;
  }
  if (finishedRun !== run || api.signIn !== viewer || api.signedIn !== signedIn || api.user?.callsign !== pilot) return;
  if (cachedCombinedDaily?.date !== run.day || patrolDateStr() !== run.day) return;
  const board = rivalsOn(run.day, run.score);
  if (goal) ui.setGameOverGoalLine(goalLine(run.score, goal.thresholds, board, goal.bestToday));
  if (guest) ui.setGameOverGuestRank(guestRankLine({ score: run.score, board, signedIn: false, refunded: false }));
}

function startTutorial(): void {
  menuFront = false;
  audio.unlock();
  clearActiveMutators();
  currentViewScale = 1;
  world = createWorld(renderer.viewW, renderer.viewH, true);
  particles.clear();
  popups.clear();
  accumulator = 0;
  fx = null;
  state = "tutorial";
  audio.playTrack("tutorial"); // training-ground.mp3, not the battle track
  ui.showTutorialHud(() => quitToMenu());
  tutorial = new Tutorial(
    world,
    {
      touch: isTouchDevice(),
      inertia: settings.inertia,
      moveKeys: [keybinds.up, keybinds.left, keybinds.down, keybinds.right]
        .map((codes) => formatKeyCode(codes[0] ?? ""))
        .join(" "),
    },
    // each lesson pauses the world behind a message; a tap resumes it
    (html) => ui.showTutorialMessage(html, () => tutorial?.dismiss()),
  );
}

function finishTutorial(): void {
  tutorial = null;
  state = "menu"; // stop ticking the sandbox; the send-off screen takes over
  ui.showTutorialEnd(
    // daily-only site: the send-off launch goes into today's patrol
    () => beginLaunch(DAILY_ONLY),
    () => quitToMenu(),
  );
}

function pause(): void {
  if (state !== "playing" || briefingOpen) return; // the briefing already holds First Flight still, see frame()
  state = "paused";
  // a Skip still waiting stops there; Restart flies the paused flight again (see restartPaused)
  launchCheck = null;
  audio.setThrustLevel(0);
  audio.pauseMusic();
  ui.showPause();
}

function resume(): void {
  if (state !== "paused" || activeFlight.left) return; // the app's play page stays on Pause after it was left
  if (launchCheck?.overPause) launchCheck = null; // a Restart still waiting stops there
  state = "playing";
  ui.hideAll();
  if (runIsFirstFlight) {
    ui.showFirstFlightHud(() => skipFirstFlight());
    ui.setTutorialHint(lastFirstFlightHint || firstFlightHint(world.time, isTouchDevice(), world.rules.overdrive !== null));
  }
  audio.resumeMusic();
}

/**
 * This page's flight is given up before its end. If it took an attempt from its confirmed pilot's day, remember
 * that: the server never hears of it, and a later profile would hide it behind a score filed elsewhere. Called
 * before the flight is left or replaced, so it counts once. The app shell's Home counts today's attempts: a quit
 * saved here is told to it, from Main menu or a Restart that takes off, before the next flight spends.
 */
function noteQuit(): void {
  const flight = activeFlight;
  const launched = flight.launchedBy;
  if (flight.left || flight.early || flight.refunded || !flight.day) return;
  let quit: DailyAttempts | undefined;
  try {
    catchUpDays(flight);
    quit = recordDailyQuit(flight.day, pilotOwner(knownPilot(flight.launchedBy)));
  } catch {
    // storage refused: the pilot still leaves or restarts
    return;
  }
  // in the day's quits now, on every host: a count since a correction must not take it again
  if (quit) flight.quitRecorded = true;
  // only for the verified pilot still on the sign-in the flight launched under
  try {
    const pilot = currentPilot();
    if (quit && quit.ownerSince !== undefined && isShellHost() && api.signedIn && api.joinedAt !== null && !api.sessionReplaced &&
      launched?.signIn === api.signIn && !api.signIn?.refused && pilot?.callsign && sameDailyOwner(quit, pilotOwner(pilot))) {
      postShell({ type: "dailyQuit", date: quit.date, ownerSince: quit.ownerSince, used: quit.used, quits: quit.quits ?? 0 });
    }
  } catch {
    // the bridge failed: the pilot still leaves or restarts
  }
}

function quitToMenu(): void {
  // a restart still in its warp has not replaced the paused flight yet
  if (state === "playing" || state === "paused" || (state === "launching" && launchCheck?.overPause)) {
    noteQuit();
  }
  activeFlight.left = true; // no restart of it takes off any more
  setWebArchive(null);
  settleBriefed(); // a refused launch that flies the patrol it showed still counts as briefed
  finishedRun = null;
  if (guestClaim) guestClaim.wanted = false;
  pendingUnranked = false;
  runIsUnranked = false;
  if (IS_NATIVE_PLAY) {
    audio.setThrustLevel(0);
    audio.pauseMusic();
    void setPlayChrome(false);
    if (activeRecording) {
      const rec = activeRecording;
      activeRecording = null;
      void rec.stop();
    }
    postNativeLeave();
    return;
  }
  if (launchCheck?.overPause) launchCheck = null;
  state = "menu";
  fx = null;
  tutorial = null;
  audio.setThrustLevel(0);
  audio.playTrack("menu");
  void setPlayChrome(false);
  // an unfinished run (quit mid-flight, no game-over screen) never offers a
  // clip: stop and discard rather than leaving the recorder running
  if (activeRecording) {
    const rec = activeRecording;
    activeRecording = null;
    void rec.stop();
  }
  clearActiveMutators();
  currentViewScale = 1;
  world = createWorld(renderer.viewW, renderer.viewH);
  particles.clear();
  popups.clear();
  showMenu();
}

/** Freeze clip metadata at death so a later Save clip cannot read a reset world. */
function snapshotClipSidecar(): void {
  const mutators = getActiveMutators().slice();
  const input = {
    score: world.score,
    survivalTime: world.time,
    closestCall: world.closestCall,
    topGrazes: world.topGrazes,
    track: world.shipTrack,
    arena: world.clipArena,
    view: world.clipView,
    mutators,
    daily: runIsDaily,
    gameMode: runGameMode,
    powers: clipPowerLog.slice(),
    now: runIsPreview ? previewDailyDate() : runIsDaily ? new Date(`${runPatrolDate}T20:00:00Z`) : undefined,
  };
  lastClipSidecar = buildClipSidecar(input);
  lastClipBasename = clipSidecarBasename(input);
}

/** Death: start the crimson veil; the game-over screen fades in mid-veil. */
function onGameOver(): void {
  state = "gameover";
  fx = { kind: "death", t: 0 };
  gameOverUiShown = false;
  audio.setThrustLevel(0);
  audio.playTrack("gameover");
  void setPlayChrome(false);
  // stop recording now, not when the game-over UI shows: finalizing the clip
  // (MediaRecorder flush) overlaps the death cinematic instead of adding a
  // delay before the result screen appears. Snapshot sidecar fields first so
  // a later Save clip cannot read a reset world.
  if (sessionRecording) {
    snapshotClipSidecar();
  } else if (activeRecording) {
    snapshotClipSidecar();
    const rec = activeRecording;
    activeRecording = null;
    lastClipReady = rec.stop().then((blob) => {
      lastClipBlob = blob;
      lastClipCapped = rec.hitCap;
    });
  }
  // Training Ground runs are unscored: no PBs, no run count, no submission
  if (runIsTraining) return;
  // instant wipeouts are free: a daily death inside the grace window hands
  // the attempt back so a botched start doesn't burn the day's budget
  runRefunded = DAILY_ONLY && runIsDaily && !runIsUnranked && world.time < DAILY_FREE_DEATH_SECONDS;
  // A preview run (creator preview or ?flags=) or unranked practice replay is
  // sandboxed: it never spent an attempt, so it refunds none, and it never
  // touches the run count or personal bests.
  const recordLocal = shouldRecordLocalBest(world.rules, runIsPreview) && !runIsUnranked;
  // Same for an archive run: it spent nothing, so today's count stays put.
  if (runRefunded && recordLocal && !isArchiveRun()) {
    activeFlight.refunded = true;
    catchUpDays();
    const spent = activeFlight.day;
    if (spent) {
      refundDailyAttempt(spent);
      activeFlight.day = { ...spent, used: spent.used - 1 };
      keepPageDay(spent, (day) => ({ ...day, used: Math.max(0, day.used - 1) }));
      // The refund can drop the count below what this page's own profile already proved: reapply that
      // profile, only for the same account and day, and only when its filings plus the quits here exceed it.
      const server = api.dailyToday;
      const pilot = pilotOwner();
      const filed = server?.filed;
      if (
        server?.date === spent.date && filed !== undefined && Number.isSafeInteger(filed) && filed > 0 && filed !== COUNT_UNKNOWN &&
        pilot.ownerSince !== undefined && pilot.ownerSince === spent.ownerSince
      ) {
        const day = loadDailyAttempts();
        if (
          // With quits, or on a record that never changed hands, at any count: a free death after this same account's
          // profile counted scores filed on another device is never filed itself, and filings, the ledger and quits
          // are each charges it was never one of, so the profile's count cannot exceed what the pilot spent. The
          // refund above deleted `raisedTo`, so the sync cannot leave a proof marker on a count above zero. A record
          // rebuilt after a handover can have lost a quit or a launch: without quits it is left as it is.
          day.date === spent.date && day.ownerSince !== undefined && day.ownerSince === pilot.ownerSince &&
          ((day.quits ?? 0) > 0 || !day.handovers) && filed + (day.quits ?? 0) > day.used
        ) {
          // The refund above is already saved. This record is larger and may not fit: a full storage
          // must not stop the result screen, so only that refusal is ignored here.
          try {
            syncDailyAttemptsFromServer(server, pilot.owner, pilot.ownerSince, false);
            catchUpDays();
          } catch (e) {
            if (!(e instanceof DOMException && e.name === "QuotaExceededError")) throw e;
          }
        }
      }
    } else if (activeFlight.early) {
      activeFlight.early.used -= 1; // spent there, so handed back there
    }
  }
  if (recordLocal) {
    bumpRunCount(); // new-pilot grace fades out with completed runs
    // all tabs share the records: one may have raised them since launch, or taken a refused run out
    bestScore = loadBestScore(runGameMode);
    bestTime = loadBestTime(runGameMode);
    activeFlight.records = {
      mode: runGameMode,
      score: { before: bestScore, own: Math.floor(world.score) },
      time: { before: bestTime, own: world.time },
    };
  }
  prevBestScore = bestScore;
  lastRunWasBest = recordLocal && world.score > bestScore;
  if (lastRunWasBest) {
    bestScore = world.score;
    saveBestScore(bestScore, runGameMode);
  }
  prevBestTime = bestTime;
  lastRunWasBestTime = recordLocal && world.time > bestTime;
  if (lastRunWasBestTime) {
    bestTime = world.time;
    saveBestTime(bestTime, runGameMode);
  }
}

async function emitNativePlayGameOver(medal: string | null): Promise<void> {
  // read before any await: a practice run must never carry the last ranked run's share
  const unranked = runIsUnranked;
  const callsign = (flightPilot() ?? api.user)?.callsign || null;
  if (lastClipReady) {
    await lastClipReady.catch(() => {});
    lastClipReady = null;
  }
  let sharePngBase64: string | null = null;
  let shareText: string | null = null;
  let clipBase64: string | null = null;
  if (IS_NATIVE_PLAY && lastClipBlob && lastClipBlob.size < 12_000_000) {
    clipBase64 = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => {
        const s = String(reader.result ?? "");
        const comma = s.indexOf(",");
        resolve(comma >= 0 ? s.slice(comma + 1) : s);
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(lastClipBlob as Blob);
    });
  }
  if (runIsDaily && lastRunShare && !runRefunded && !unranked) {
    const stats = {
      dayNumber: lastRunShare.dayNumber,
      score: lastRunShare.score,
      time: lastRunShare.time,
      maxMultiplier: lastRunShare.maxMultiplier,
      rank: lastRunShare.rank,
      attempt: lastRunShare.attempt,
      mutatorNames: lastRunShare.mutatorNames,
      medal: lastRunShare.medal,
      preview: lastRunShare.preview,
      callsign: callsign ?? undefined,
    };
    shareText = buildShareText(stats);
    try {
      const blob = await renderShareCardPng(stats);
      if (blob) {
        sharePngBase64 = await new Promise<string | null>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => {
            const s = String(reader.result ?? "");
            const comma = s.indexOf(",");
            resolve(comma >= 0 ? s.slice(comma + 1) : s);
          };
          reader.onerror = () => resolve(null);
          reader.readAsDataURL(blob);
        });
      }
    } catch {
      sharePngBase64 = null;
    }
  }
  postNativeGameOver({
    score: Math.floor(world.score),
    timeSurvived: world.time,
    kills: world.kills,
    medal,
    sharePngBase64,
    shareText,
    callsign,
    clipBase64,
    clipBasename: lastClipBasename,
    clipSidecar: lastClipSidecar ? JSON.stringify(lastClipSidecar) : null,
    clipExt: lastClipBlob ? clipExtension(lastClipBlob) : null,
    unranked,
  });
}

function showGameOverUi(): void {
  gameOverUiShown = true;
  if (runIsTraining) {
    if (runIsFirstFlight) {
      markFirstFlightDone();
      pendingDaily = true;
      pendingTraining = false;
      pendingFirstFlight = false;
    }
    ui.showTrainingEnd(DAILY_ONLY ? (rankedAttemptsLeft() ?? 1) : 1, {
      firstFlight: runIsFirstFlight,
      onFlyPatrol: runIsFirstFlight ? launchDailyAfterFirstFlight : undefined,
      challengeLine: runIsFirstFlight ? firstFlightLine(activeChallengeTarget(), challengeParams()) : null,
    });
    if (IS_NATIVE_PLAY && !runIsFirstFlight) void emitNativePlayGameOver(null);
    return;
  }
  const cappedDaily = DAILY_ONLY && runIsDaily;
  const mutatorsToday = cappedDaily ? getActiveMutators() : [];
  const archive = isArchiveRun();
  // launched live, finished after its patrol closed: it still belongs to its own day
  const closed = cappedDaily && !archive && !runIsPreview && runPatrolDate !== patrolDateStr();
  // a refunded, preview, or unranked practice run never updates its day's
  // best-of-day entry, medal record, or daily board submission. An archive run
  // files on its own date's board and never touches today's entry either.
  // Nor does one already refused for the cap, when the result is drawn again.
  const flight = activeFlight;
  const countsToday = cappedDaily && !runIsPreview && !runIsUnranked && !runRefunded && !archive && !flight.capped;
  // Another account may have taken the local record over since launch, here or in another tab.
  // The result then shows the pilot's own day as this page knows it and leaves that record alone.
  // If the pilot has it back, it was rebuilt without this launch.
  catchUpDays();
  const stored = loadDailyDay(runPatrolDate);
  const ownDay = ownsDay(stored);
  let day: DailyAttempts = ownDay ? stored : (flightDay() ?? { date: runPatrolDate, used: 0, best: null });
  const runAttempt = Math.max(1, day.used);
  let runShare: RunShare | null = null;
  let dailyMedal: { tier: import("./medals").MedalTier | null; hint: string | null } | undefined;
  let resultThresholds: import("./medals").MedalThresholds | undefined;
  /** Set when the goal line names a pilot to chase, so a fresh board can change it. */
  let boardGoal: Parameters<typeof refreshResultBoard>[1] = null;
  // best-of-day before this run lands, for the review prompt's "first medal / upgrade" test
  const dayBestBefore = cappedDaily && !runIsPreview && !runIsUnranked && !archive ? (day.best?.score ?? 0) : 0;
  if (cappedDaily && !runRefunded && !runIsUnranked && !flight.capped) {
    if (countsToday) {
      // remember the run for the share card (rank arrives with the submit)
      const result = { score: Math.floor(world.score), time: world.time, maxMultiplier: world.maxMultiplier, rank: null };
      // drawn again after a guest signed in, the day can be another pilot's: theirs is then the best to give back
      const handedOver = !!flight.day?.owner && !!day.owner && !sameDailyOwner(flight.day, day);
      if (!flight.dayBest || handedOver) flight.dayBest = { before: day.best, own: { ...result, attempt: runAttempt } };
      if (ownDay) {
        recordDailyResult(result, runPatrolDate);
        day = loadDailyDay(runPatrolDate);
      } else {
        day = withDailyResult(day, result);
      }
      if (activeFlight.early && !activeFlight.day) Object.assign(activeFlight.early, withDailyResult(activeFlight.early, result));
      else keepPageDay(day, (known) => withDailyResult(known, { ...result, attempt: runAttempt }));
      if (ownDay || activeFlight.day) activeFlight.day = day; // what a pilot who signs back in gets back
    }
    // best-of-day medal (score): the real day's running best, or (preview,
    // archive) this run's own score against that patrol's thresholds.
    if (mutatorsToday.length > 0) {
      const thresholds = medalThresholdsFor(mutatorsToday, runPatrolDate, PREVIEW_FLAGS);
      resultThresholds = thresholds;
      const scoreNow = Math.floor(world.score);
      const bestScoreToday = runIsPreview || archive ? scoreNow : (day.best?.score ?? 0);
      const medalTier = medalForScore(bestScoreToday, thresholds);
      dailyMedal = {
        tier: medalTier,
        // an archive or closed patrol has no board to chase here and no "today" to beat
        hint: archive || closed
          ? nextMedalHint(bestScoreToday, thresholds)
          : goalLine(scoreNow, thresholds, rivalsOn(runPatrolDate, scoreNow), bestScoreToday),
      };
      if (!medalTier && goalUsesBoard(scoreNow, thresholds)) boardGoal = { thresholds, bestToday: bestScoreToday };
    }
    runShare = lastRunShare = {
      dayNumber: runIsPreview ? dailyNumber() : dailyNumber(new Date(`${runPatrolDate}T20:00:00Z`)),
      score: Math.floor(world.score),
      time: world.time,
      maxMultiplier: world.maxMultiplier,
      rank: null,
      // no number when the attempt was never counted here
      attempt: archive ? null : runIsPreview ? 1 : ownDay ? day.used : day.used || null,
      mutatorNames: mutatorsToday.length > 0 ? mutatorsToday.map((m) => m.name) : undefined,
      medal: dailyMedal?.tier,
      preview: runIsPreview,
      trace: appendDeathPoint(traceToPath(world.shipTrack, world.clipArena, SHARE_TRACE_BOX), world.deathCause),
      kills: world.kills,
      grazes: world.grazes,
      causeLabel: world.deathCause ? causeText(world.deathCause) : undefined,
    };
  }
  const finished: FinishedRun = {
    daily: runIsDaily,
    countsToday,
    day: runPatrolDate,
    focus: patrolFlight.focusCount(),
    score: Math.floor(world.score),
    time: world.time,
    maxMultiplier: world.maxMultiplier,
    attempt: runAttempt,
    dayOwner: countsToday ? day : {},
    dayBest: countsToday ? (day.best?.score ?? 0) : 0,
    share: runShare,
    pilot: flightPilot(),
    repaint: () => {
      ui.showGameOver(resultStats());
      if (challengeResult && ownsChallenge()) ui.hideChallengeResult(true);
    },
    refreshNext: () => ui.refreshGameOverNext(resultStats()),
    remedal: (best) => {
      const thresholds = resultThresholds;
      if (!countsToday || !thresholds || !dailyMedal) return;
      const tier = medalForScore(best, thresholds);
      const hint = closed
        ? nextMedalHint(best, thresholds)
        : goalLine(finished.score, thresholds, rivalsOn(finished.day, finished.score), best);
      dailyMedal = { tier, hint };
      if (runShare) runShare.medal = tier;
      ui.setGameOverMedal(dailyMedal);
    },
  };
  finishedRun = finished;
  if (countsToday) latestDailyResult = finished;
  // ui.lobby dayReport: this flight's own numbers for its day's PATROL COMPLETE, on its own patrol and
  // owner only, kept on this device and never sent. Drawn again, it replaces itself.
  if (countsToday && ownDay && dayFeatures().dayReport) {
    recordRunMeasure(day, { attempt: runAttempt, score: finished.score, seconds: finished.time, focus: finished.focus });
  }
  if (countsToday) reportFlight = { finished, flight, signIn: api.signIn };
  // ui.result (presentation only, resolved for this run): result v2, the slide
  // after the death moment. Nothing below is submitted anywhere.
  const resultFlags = clientFlagsSnapshot(PREVIEW_FLAGS).result;
  // ui.challenge: win/lose line against the launch opponent (null when off, preview, archive, unranked or refunded)
  const challengeEligible = cappedDaily && !runRefunded && !runIsUnranked && !runIsPreview && !closed && !flight.capped;
  const challengeResult = challengeEligible ? challengeResultFor(finished.score, !api.signedIn && !finished.pilot) : null;
  const hideOpponent = !!challengeResult && ownsChallenge();
  if (challengeResult && runChallengeTarget && !hideOpponent) fireChallengeEvent(runChallengeTarget.code, challengeResult.outcome);
  if (challengeEligible) refreshChallengeTarget();
  const gold = isGoldPatrol();
  const resultStats = (): Parameters<typeof ui.showGameOver>[0] => ({
    // a run refused for the cap keeps its own numbers and claims nothing of the day
    challenge: flight.capped ? null : challengeResult,
    resultV2: !!resultFlags?.resultV2,
    deathMoment: !!resultFlags?.deathMoment,
    stories: !!resultFlags?.shareV2 && !!resultFlags?.stories && (!isShellHost() || shellState.stories),
    effects: effectiveEffects(settings),
    deathCause: world.deathCause,
    grazes: world.grazes,
    hotCount: world.overdrive.hotCount,
    medalThresholds: flight.capped ? undefined : resultThresholds,
    score: world.score,
    scoreKills: world.scoreKills,
    scoreSurvival: world.scoreSurvival,
    scoreBonuses: world.scoreBonuses,
    time: world.time,
    kills: world.kills,
    maxMultiplier: world.maxMultiplier,
    best: bestScore,
    bestTime: prevBestTime,
    isNewBest: lastRunWasBest,
    isNewBestTime: lastRunWasBestTime,
    daily: runIsDaily,
    gameMode: runGameMode,
    touchDevice: isTouchDevice(),
    // what the next launch can use: today's budget, also after a run that crossed midnight.
    // a preview or archive run's retry never draws from the real budget
    attemptsLeft:
      cappedDaily && !runIsPreview && !archive && !runIsUnranked && !unlimitedDailyRuns()
        ? (rankedAttemptsLeft() ?? undefined)
        : undefined,
    showShare: cappedDaily && !runRefunded && !runIsUnranked && !flight.capped,
    refunded: runRefunded,
    mutatorNames: mutatorsToday.length > 0 ? mutatorsToday.map((m) => m.name) : undefined,
    dailyMedal: flight.capped ? undefined : dailyMedal,
    preview: cappedDaily && runIsPreview,
    unranked: runIsUnranked,
    canFlyUnranked: unrankedDailyUnlocked(),
    fairnessGoldCopy: todayFairness()?.enforceForGold === true,
    closestCallLabel: closestCallLabel(world.closestCall),
    prevBest: prevBestScore,
    runCount: loadRunCount(),
    clipReady: lastClipBlob !== null || sessionRecording !== null,
    clipCapped: lastClipCapped,
    clipInbox: api.clipInbox,
    patrolDate: runIsDaily && !runIsPreview ? runPatrolDate : undefined,
    showGoldPatrolCta: shouldShowGoldPatrolOnResult({
      isGold: gold,
      offerAvailable: IS_NATIVE_PLAY || goldOfferAvailable(),
      cappedDaily,
      isArchive: archive,
      dailyAttemptsUsed: archive ? (pilotDay()?.used ?? 0) : day.used,
    }),
    showAnalyticsLink: (IS_NATIVE_PLAY || isShellHost()) && gold,
  });
  ui.showGameOver(resultStats());
  if (hideOpponent) ui.hideChallengeResult(true);
  submitRun(finished);
  // result v2 has no goal line
  void refreshResultBoard(finished, resultFlags?.resultV2 ? null : boardGoal);
  // shell: keep Swift's Keychain copy and the SwiftUI fallback's attempts in step after every run
  if (isShellHost()) exportNativeSession();
  if (!runIsUnranked) {
    recordReviewCandidate({
      medalBefore: resultThresholds ? medalForScore(dayBestBefore, resultThresholds) : null,
      medalAfter: dailyMedal?.tier ?? null,
      refunded: runRefunded,
    });
  }
  // Do not obscure Run 3's Result screen with Patrol Complete: let the pilot
  // read their score, rank, Share, and Fly Unranked first; Patrol Complete shows
  // cleanly when returning to the lobby (showMenu).
  if (IS_NATIVE_PLAY) void emitNativePlayGameOver(dailyMedal?.tier ?? null);
}

/** Once-per-day PATROL COMPLETE overlay (shown cleanly on the lobby after Run 3). */
function maybeShowPatrolComplete(fromGameOver: boolean): void {
  if (!DAILY_ONLY || PREVIEW_ACTIVE || IS_NATIVE_PLAY) return;
  if (fromGameOver && (!runIsDaily || runRefunded || runIsTraining || runIsUnranked)) return;
  const reporting = dayFeatures().dayReport;
  // a filed last flight of a patrol that closed while its result was up: that patrol's card, once
  if (reporting && maybeShowClosedPatrol()) return;
  if (!consumePatrolCompletePopup(rankedAttemptsLeft() ?? 1, undefined, unlimitedDailyRuns())) return;
  audio.playOneShot(PATROL_COMPLETE_TRACK, PATROL_COMPLETE_VOLUME);
  ui.showPatrolComplete({
    isGold: isGoldPatrol(),
    fairness: todayFairness()?.enforceForGold === true,
    unrankedOpen: unrankedDailyUnlocked(),
    showGoldOffer: goldOfferAvailable(),
    onDismiss: afterPatrolComplete,
    ...(reporting ? { report: todayReportView() } : {}),
  });
}

/** PATROL COMPLETE was put away: what waited for the lobby to be calm. */
function afterPatrolComplete(): void {
  maybeAskForReview();
  maybeShowCreatorNote();
}

// --- ui.lobby day report, Talk to the creator, What's new, note from Lucas (website only, independent of gameplay) ---

/** Let the lobby paint, and a quick launch go first, before a card opens by itself. */
const CREATOR_NOTE_DELAY_MS = 700;

/**
 * ui.lobby creatorNote: the note from Lucas, once per pilot on this device, on the lobby after a ranked run whose
 * save said it is due. Considered once per run: if anything else has the screen by then, a later run brings it.
 */
function maybeShowCreatorNote(): void {
  if (ui.hasPatrolComplete()) return; // putting it away asks again
  const last = reportFlight;
  const signIn = last?.flight.creatorNote;
  if (!last || !signIn) return;
  last.flight.creatorNote = undefined;
  window.setTimeout(() => {
    if (!dayFeatures().creatorNote || PREVIEW_ACTIVE || reportFlight !== last) return;
    if (state !== "menu" || launchCheck || briefingOpen || !ui.lobbyInFront()) return;
    if (api.signIn !== signIn || !api.signedIn || api.joinedAt === null || sessionElsewhere()) return;
    if (!consumeCreatorNote(api.joinedAt)) return;
    ui.showCreatorNote({ challenge: !!challengeShareExtras(null).challengeUrl && !!pilotDay()?.best });
  }, CREATOR_NOTE_DELAY_MS);
}

/** The layer's switches on this page now. Never in the app builds. */
function dayFeatures(): ReturnType<typeof dayUiFeatures> {
  return dayUiFeatures(clientFlagsSnapshot(PREVIEW_FLAGS).lobby, IS_NATIVE_PLAY || isAppBinary());
}

/** Whether what an upcoming What's new entry describes works on this page today. */
function updateFeatureOn(f: UpdateFeature): boolean {
  if (f === "dayReport" || f === "creatorContact") return dayFeatures()[f];
  // the flight: today's live Daily on this website would fly it (a preview proves nothing for players)
  if (!DAILY_ONLY || IS_NATIVE_PLAY || isAppBinary() || PREVIEW_ACTIVE) return false;
  const rules = resolveRunRules(patrolDateStr());
  return !rules.preview && dailyFlightRules(rules);
}

/** A confirmed account is signed in on this page, and `owner` is its day. */
function verifiedOwner(owner: DailyOwner): boolean {
  const me = pilotOwner();
  return api.signedIn && api.joinedAt !== null && me.ownerSince !== undefined && sameMeasureOwner(owner, me);
}

/** The rules that make two patrols' scores comparable: the overdrive row and the fairness row. Unknown before the config loads. */
function rulesKey(date: string): string | null {
  if (!flagsLoaded()) return null;
  const od = resolveFlag("overdrive", date);
  const fair = resolveFlag("daily.fairness", date);
  return JSON.stringify([
    od?.enabled ? `${od.versionId}#${od.hash}` : "base",
    fair?.enabled ? `${fair.versionId}#${fair.hash}` : "off",
  ]);
}

function rulesComparable(a: string, b: string): boolean {
  const ka = rulesKey(a);
  return ka !== null && ka === rulesKey(b);
}

/** Another tab has signed in or out since this page did. Storage that refuses reads proves nothing. */
function sessionElsewhere(): boolean {
  try {
    return api.sessionReplaced;
  } catch {
    return false;
  }
}

/** The sign-in a day report card on screen belongs to: the frame loop sees it change (syncReportPilot). */
let reportCardFor: SignIn | null = null;

/** Whether the pilot a card opens for is still the one here: same sign-in on this page, the same stored one, same account. */
function reportPilot(): () => boolean {
  const signIn = api.signIn;
  const since = pilotOwner().ownerSince;
  const elsewhere = sessionElsewhere();
  reportCardFor = signIn;
  // an account still loading when the card opened is the same pilot once its profile names it
  return () => api.signIn === signIn && sessionElsewhere() === elsewhere && (since === undefined || pilotOwner().ownerSince === since);
}

/** Every frame, and only a comparison: a sign-in that changed under a card takes the card away. */
function syncReportPilot(): void {
  if (!reportCardFor || reportCardFor === api.signIn) return;
  reportCardFor = null;
  ui.syncPatrolReport();
}

/** The server has said this day's best is on the board: in the account's own day, or in the reply to its flight. */
function bestOnBoard(day: DailyAttempts): boolean {
  const best = day.best;
  if (!best) return false;
  if (api.dailyToday?.date === day.date && api.dailyToday.best >= best.score) return true;
  return pageFlights.some((f) => {
    const run = f.confirmed;
    return !!run && !f.capped && !f.refunded && run.day === day.date && run.score === best.score && pilotStillOn(run);
  });
}

/** The account can replay past patrols, or may have been able to: its history can then hold a replay's best. */
function mayHaveReplayed(): boolean {
  return !api.profileReady || isGoldPatrol() || creatorAccess || api.clipInbox || api.stripeCustomer || api.tier !== "free";
}

/** The day report of today's patrol for the pilot on this page, read now. */
function todayReport(date: string): DayReport {
  const found = pilotDay();
  const day = found && found.date === date ? found : null;
  const verified = !!day && verifiedOwner(day);
  const previous = previousPatrolDate(date);
  return buildDayReport({
    date,
    today: date,
    day,
    measures: loadDayMeasures(),
    previousBest: previousPatrolBest({
      date,
      verified,
      comparable: rulesComparable(previous, date),
      archiveAccess: mayHaveReplayed(),
      previousCap: rankedDailyCap(previous),
      history: reportHistory,
      signIn: api.signIn,
    }),
    signedIn: verified,
    confirmed: !!day && bestOnBoard(day),
  });
}

/** Today's card: the pilot's own day, checked again (same patrol, same pilot, same best) before any action. */
function todayReportView(): PatrolReportView {
  const date = patrolDateStr();
  const samePilot = reportPilot();
  const current = (): boolean => patrolDateStr() === date && samePilot();
  return {
    report: todayReport(date),
    current,
    closed: () => patrolDateStr() !== date && samePilot(),
    fresh: () => todayReport(date),
    // the lobby under it is the closed day's: painted again for today, with the focus the card gave back to it
    toLobby: () => {
      if (state === "menu") ui.repaintLobbyKeepingFocus(showMenu);
    },
    // the lobby's own share of the day's best (shareCurrent outside a result)
    share: () => (current() && state === "menu" ? shareCurrent("square") : Promise.resolve("failed" as const)),
    flyUnranked: unrankedDailyUnlocked()
      ? () => {
          // the existing practice gate, asked again at the press
          if (current() && unrankedDailyUnlocked()) beginLaunch(true, "classic", false, true);
        }
      : null,
  };
}

/**
 * The last ranked flight of a patrol filed after that patrol closed (a late finish the server took): on
 * the way back, that patrol's card, once, with nothing to share or fly. Today's marker, launches and
 * practice are untouched. A refused, capped or unconfirmed flight, or another pilot now, shows nothing.
 */
function maybeShowClosedPatrol(): boolean {
  const last = reportFlight;
  if (!last) return false;
  const { finished, flight } = last;
  const today = patrolDateStr();
  if (finished.day === today) return false;
  reportFlight = null; // considered once
  if (!finished.countsToday || flight.confirmed !== finished || flight.capped || flight.refunded) return false;
  if (last.signIn !== api.signIn || !pilotStillOn(finished)) return false;
  const day = loadDailyDay(finished.day);
  if (!verifiedOwner(day) || !sameMeasureOwner(day, finished.dayOwner)) return false;
  const gold = isGoldPatrol() && todayFairness(finished.day)?.enforceForGold !== true;
  if (gold || day.used < rankedDailyCap(finished.day) || hasShownPatrolComplete(finished.day)) return false;
  markPatrolCompleteShown(finished.day);
  audio.playOneShot(PATROL_COMPLETE_TRACK, PATROL_COMPLETE_VOLUME);
  ui.showPatrolComplete({
    isGold: isGoldPatrol(),
    fairness: todayFairness(finished.day)?.enforceForGold === true,
    unrankedOpen: false,
    showGoldOffer: goldOfferAvailable(),
    onDismiss: afterPatrolComplete,
    report: {
      report: buildDayReport({
        date: finished.day,
        today,
        day,
        measures: loadDayMeasures(),
        previousBest: null, // a closed day's card makes no comparison
        signedIn: true,
        confirmed: bestOnBoard(day),
      }),
      current: () => false,
      closed: reportPilot(),
      share: null,
      flyUnranked: null,
    },
  });
  return true;
}

function currentPilot(): RunPilot | null {
  if (!api.user) return null;
  return { signIn: api.signIn, joinedAt: api.joinedAt, callsign: api.user.callsign, country: api.user.country, guest: api.isGuest };
}

/** Who a launch belongs to: the pilot signed in, unnamed while the profile of a held session loads, or null for a guest. */
function launchPilot(): RunPilot | null {
  return currentPilot() ?? (api.holdsSession ? { signIn: api.signIn, joinedAt: null, callsign: "", country: "", guest: false } : null);
}

/**
 * A pilot with what is known by now: their session's profile may have loaded or been renamed since,
 * or the server may have refused that session, which makes them a guest (null).
 */
function knownPilot(p: RunPilot | null | undefined): RunPilot | null {
  if (!p || p.signIn?.refused) return null;
  if (p.signIn === api.signIn) return currentPilot() ?? p;
  return p.signIn?.account ? { ...p, ...p.signIn.account } : p;
}

/** Who a flight belongs to, null for a guest. */
function flightPilot(flight = activeFlight): RunPilot | null {
  flight.launchedBy = knownPilot(flight.launchedBy);
  // a score out, saved or maybe saved under a session stays with it, even if that session is refused later
  const sender = knownPilot(flight.pilot) ?? (flight.pending || flight.unsure ? flight.pilot : null);
  // the count asked for under a refused session is nobody's
  if (flight.pilot && !sender) flight.filedBefore = flight.recounted = flight.recountedAt = flight.recountedUnsent = undefined;
  flight.pilot = sender;
  return sender ?? flight.launchedBy;
}

/** How a day record names a pilot, by default the one on this page. Empty for a guest or a profile not loaded yet. */
function pilotOwner(pilot = currentPilot()): DailyOwner {
  return pilot?.callsign ? { owner: pilot.callsign.trim().toLowerCase(), ownerSince: pilot.joinedAt ?? undefined } : {};
}

/** Whether a day can be shown to the pilot on this page: their own, or one nobody has signed in on. */
function fitsPilot(day: DailyOwner): boolean {
  if (!day.owner) return true;
  const pilot = pilotOwner();
  if (pilot.owner) return sameDailyOwner(day, pilot);
  // Signed out, the device's count stays. While a session has no confirmed account, or was refused
  // before it had one, nothing says this day is theirs.
  return !api.holdsSession && !api.signIn?.refused;
}

/** Whether the stored day is this page's to show and spend. After another tab's sign-in or out, only one in this pilot's name is. */
function holdsDay(day: DailyOwner): boolean {
  return fitsPilot(day) && (!api.sessionReplaced || (!!day.owner && !!pilotOwner().owner));
}

/** This sign-in's flights of the day that still wait for a name, if any. */
function earlyFlights(): EarlyFlights | undefined {
  const early = api.signIn?.early;
  return early && !early.day && early.date === patrolDateStr() ? early : undefined;
}

/** Bring what this page and a flight know of a day up to the stored one, and put back what it lost if it was rebuilt. */
function catchUpDays(flight = activeFlight): void {
  flight.day ??= flight.early?.day;
  if (pageDay) pageDay = { ...pageDay, day: restoreDailyDay(pageDay.day) };
  if (flight.day) flight.day = restoreDailyDay(flight.day);
}

/** Today for the pilot on this page, never another pilot's. Null when nothing here knows it. */
function pilotDay(): DailyAttempts | null {
  catchUpDays();
  const stored = loadDailyAttempts();
  const server = api.dailyToday?.date === stored.date ? api.dailyToday : null;
  let day: DailyAttempts | null = null;
  if (holdsDay(stored)) day = stored;
  else if (pageDay?.day.date === stored.date && fitsPilot(pageDay.day)) day = pageDay.day;
  // nothing flown on this page: the server's count, or a day on which this device has no flights at all
  else if (server || (!stored.owner && !stored.used && !stored.best)) day = { date: stored.date, used: 0, best: null, ...pilotOwner() };
  // a pilot named here with no profile yet (a guest just saved or signed in), whose launches here wait as this
  // sign-in's early flights: those are all this page knows of their day. Nothing is stored under the name.
  else if (pilotOwner().owner && earlyFlights()?.date === stored.date) day = { date: stored.date, used: 0, best: null, ...pilotOwner() };
  if (!day) return null;
  const early = earlyFlights();
  if (early && api.user && api.joinedAt !== null) {
    // the account is known, but another tab's pilot had the stored day when it was confirmed
    const owner = pilotOwner();
    day = early.day = { ...withEarlyFlights(day, early, server ?? undefined, owner), ...owner };
    raiseDailyDay(day);
    catchUpDays();
  } else if (server) {
    day = withServerDay(day, server);
  }
  pageDay = { signIn: api.signIn, day };
  return early && !early.day ? withEarlyFlights(day, early) : day;
}

/** Ranked attempts the pilot on this page has left today, null when unknown. */
function rankedAttemptsLeft(): number | null {
  const day = pilotDay();
  if (!day) return null;
  // A flight the server proved it had not stored, then counted again, spent its attempt on top of the scores
  // filed before it and the day's quits: the least this pilot has used. Only an ordinary flight sent on this
  // live sign-in by the verified pilot whose day this is. The highest such bound, never a sum.
  // Plus this pilot's ranked launches on this page since the correction, the one up now too: that count
  // can't hold them. A saved quit is in the day's quits already. A flight filed before it may be in the count.
  // So may one already sent when it came, reply or not; one up then and not sent yet can't be.
  // Corrections to the same filed count share one bound: that count plus the distinct launches it can't hold
  // (each corrected flight, its unsent ones, launches from the group's first correction), each charged once.
  // Different counts stay separate bounds: a resend can be inside the larger one.
  let used = day.used;
  const counts = (f: (typeof pageFlights)[number] | undefined): boolean =>
    !!f && !f.early && !f.preview && !f.refunded && !f.capped && !f.quitRecorded && !!api.signIn && f.launchedBy?.signIn === api.signIn &&
    !!f.day?.owner && f.day.date === day.date && f.day.owner === day.owner && f.day.ownerSince === day.ownerSince;
  // launches at or after each position, counted once per read and only if a correction asks
  let later: number[] | undefined;
  const laterFrom = (at: number): number => {
    if (!later) {
      later = new Array<number>(pageFlights.length + 1).fill(0);
      for (let i = pageFlights.length - 1; i >= 0; i--) later[i] = later[i + 1] + (counts(pageFlights[i]) ? 1 : 0);
    }
    return later[Math.min(at, pageFlights.length)];
  };
  // per filed count: the page indices it can't hold outside the suffix, and where its earliest suffix begins
  const groups = new Map<number, { indices: Set<number>; from?: number }>();
  let index = -1;
  for (const f of pageFlights) {
    index++;
    if (!f.recounted || f.early || f.preview || f.refunded || f.capped) continue;
    const filed = f.filedBefore;
    const sender = f.pilot;
    const pilot = currentPilot();
    const since = api.joinedAt;
    const owner = day.owner;
    if (
      filed !== undefined && Number.isSafeInteger(filed) && filed > 0 && filed < COUNT_UNKNOWN &&
      since !== null && !api.signIn?.refused && !!owner && day.ownerSince === since &&
      !!f.day?.owner && f.day.date === day.date && f.day.owner === owner && f.day.ownerSince === since &&
      !!sender && sender.signIn === api.signIn && sender.joinedAt === since && pilotOwner(sender).owner === owner &&
      !!pilot && pilot.signIn === api.signIn && pilotOwner(pilot).owner === owner
    ) {
      let group = groups.get(filed);
      if (!group) groups.set(filed, (group = { indices: new Set<number>() }));
      group.indices.add(index);
      const at = f.recountedAt;
      if (at !== undefined) {
        for (const i of f.recountedUnsent ?? []) if (i < at && counts(pageFlights[i])) group.indices.add(i);
        if (group.from === undefined || at < group.from) group.from = at;
      }
    }
  }
  for (const [filed, { indices, from }] of groups) {
    // launches from `from` that counts accepts are in laterFrom already; every other index adds one
    let distinct = from === undefined ? 0 : laterFrom(from);
    for (const i of indices) if (from === undefined || i < from || !counts(pageFlights[i])) distinct++;
    used = Math.max(used, filedAndQuits(day, filed) + distinct);
  }
  // What a current server's reply counted for a flight sent on this sign-in (its ledger included, so the profile
  // need not have loaded), plus this pilot's ranked launches after that flight not sent when it came: their
  // attempts are not in it. One more least, never added to the others.
  for (let i = 0; i < pageFlights.length; i++) {
    const counted = pageFlights[i].counted;
    if (!counted || counted.date !== day.date || !api.signIn || counted.signIn !== api.signIn) continue;
    let since = 0;
    for (const f of pageFlights.slice(i + 1)) {
      if (counted.sent.has(f) || f.preview || f.refunded || f.capped || f.launchedBy?.signIn !== api.signIn) continue;
      if ((f.day ?? f.early)?.date === day.date) since++;
    }
    used = Math.max(used, counted.used + since);
  }
  return Math.max(0, rankedDailyCap() - used);
}

/** The flight's own day when another pilot has the stored record: this page's copy, or the one from launch. */
function flightDay(): DailyAttempts | undefined {
  const launch = activeFlight.day;
  if (!launch && activeFlight.early && activeFlight.early === earlyFlights()) return pilotDay() ?? undefined;
  return launch && pageDay?.day.date === launch.date && sameDailyOwner(pageDay.day, launch) ? pageDay.day : launch;
}

/**
 * A guest's flight is being saved for a named pilot (its Save, a login from its result, or that pilot's explicit
 * Save), on a device whose day was in another pilot's name when it was flown. Until now it counted on that device's
 * day, as every signed-out launch does. From here it is the saving pilot's: it and every later guest launch of this
 * page on that patrol, flown or still on, leave that day, in launch order. If this sign-in's profile has already put
 * the pilot's own day on the device, they are charged on it now, after whatever it holds. Otherwise they wait as
 * this sign-in's early flights, and the profile of the confirmed account (or pilotDay meanwhile) puts them there.
 * Earlier guest flights, other pages' and the other pilot's stored day stay as they are: nothing is written to a day
 * named for someone else or from a name alone, and nothing is filed here. `runs`: results of these flights still in
 * memory, whose number and medal were the device's.
 */
function moveGuestLaunches(from: typeof activeFlight, runs: [typeof activeFlight, FinishedRun | null][]): void {
  const to = pilotOwner();
  const date = from.day?.date;
  if (!to.owner || !date || from.launchedBy || from.pilot || from.early || !from.day?.owner || sameDailyOwner(from.day, to)) return;
  const signIn = api.signIn;
  const held = signIn?.early;
  if (held && (held.day || held.date !== date)) return; // this sign-in's early flights have a day already
  const moving = pageFlights.slice(pageFlights.indexOf(from)).filter((f) =>
    (f === from || !f.pilot) && !f.launchedBy && !f.early && !f.preview && !f.refunded && !f.capped &&
    !!f.day?.owner && f.day.date === date && !sameDailyOwner(f.day, to));
  if (!moving.length) return;
  const numbers = new Map<typeof activeFlight, number>();
  let best: DailyBestResult | null;
  const stored = loadDailyDay(date);
  if (!held && holdsDay(stored) && sameDailyOwner(stored, to)) {
    // The pilot's own day, already on this device (their profile put it there). Launches of theirs on this page since come after these
    // flights, which were flown first: a result of theirs already on the day moves up, one still on is
    // numbered by the day when it ends.
    const later = pageFlights.slice(pageFlights.indexOf(from) + 1).filter((f) =>
      !moving.includes(f) && !f.refunded && !f.preview && f.day?.date === date && sameDailyOwner(f.day, to));
    const k = moving.length;
    const base = Math.max(0, stored.used - later.length);
    // a flight that lands past the patrol's cap is refused when it is sent (dropCappedRun): it never adds to a full day
    let day: DailyAttempts = { ...stored, used: Math.min(stored.used + k, Math.max(stored.used, rankedDailyCap(date))) };
    delete day.raisedTo; // `used` has more than filed scores now
    for (const f of later) {
      const own = f.dayBest?.own;
      if (!own) continue;
      const was = own.attempt;
      f.dayBest = { before: f.dayBest!.before, own: { ...own, attempt: was + k } };
      day = withAttemptOf(day, { ...day, best: f.dayBest.own }, was);
      numbers.set(f, was + k);
    }
    moving.forEach((f, i) => {
      numbers.set(f, base + i + 1);
      const own = f.dayBest?.own;
      if (own) {
        const moved = { ...own, attempt: base + i + 1 };
        f.dayBest = { before: day.best, own: moved };
        day = withDailyResult(day, moved);
      }
    });
    changeDailyDay(date, () => day);
    for (const f of [...moving, ...later]) f.day = { ...day };
    pageDay = { signIn, day };
    best = day.best;
  } else {
    if (!signIn) return;
    const early = held ?? (signIn.early = { date, used: 0, best: null });
    for (const f of moving) {
      f.early = early;
      f.earlyIndex = ++early.used;
      numbers.set(f, f.earlyIndex);
      f.day = undefined;
      // already sent with a known count before it was early: noted as send() notes it, so a profile that comes
      // after that filing does not count it twice
      if (f.filedBefore !== undefined && f.filedBefore !== COUNT_UNKNOWN) {
        early.from ??= f.filedBefore;
        (early.places ??= new Map()).set(f.earlyIndex, f.filedBefore + 1);
      }
      const own = f.dayBest?.own;
      if (!own) continue;
      const moved = { ...own, attempt: f.earlyIndex };
      f.dayBest = { before: early.best, own: moved };
      early.best = withDailyResult(early, moved).best;
    }
    best = early.best;
  }
  for (const [f, run] of runs) {
    const n = numbers.get(f);
    if (!run || !n) continue;
    // early, the lowest number it can have on its pilot's day: a share only ever raises it once that day is known
    run.attempt = n;
    run.dayOwner = f.early ? {} : to;
    run.dayBest = best?.score ?? 0;
    if (run.share && run.share.attempt !== null) run.share.attempt = n;
    try {
      if (finishedRun === run) {
        run.remedal(best?.score ?? 0);
        run.refreshNext(); // the attempts left were the device's
      }
    } catch {
      // display only: the flights have moved
    }
  }
}

/** Change this page's copy of a day, if that is the same pilot's. */
function keepPageDay(of: DailyAttempts, change: (day: DailyAttempts) => DailyAttempts): void {
  if (pageDay?.day.date === of.date && sameDailyOwner(pageDay.day, of)) pageDay = { ...pageDay, day: change(pageDay.day) };
}

/**
 * Whether a local day record is this flight's to change. All tabs share one record, and any
 * sign-in can give it to another account. A guest's flight follows whoever signs in on this page.
 */
function ownsDay(day: DailyOwner, flight = activeFlight): boolean {
  if (flight.early && !flight.day) return false; // nobody's yet
  if (!day.owner) return !api.sessionReplaced || (!!flight.day && !flight.day.owner);
  const launched = flightPilot(flight);
  const pilot = pilotOwner(launched ?? currentPilot());
  if (pilot.owner && sameDailyOwner(day, pilot)) return true;
  return !launched?.callsign && !!flight.day && sameDailyOwner(day, flight.day);
}

/** The account this run belongs to is the one signed in now. An unconfirmed account is not. */
function pilotStillOn(run: Pick<FinishedRun, "pilot">): boolean {
  const p = knownPilot(run.pilot);
  if (!p || p.signIn === api.signIn) return true;
  return api.signedIn && p.joinedAt !== null && p.joinedAt === api.joinedAt;
}

/**
 * The server refused a Daily for the cap. The count it was sent under still held, so no copy of it is
 * or will be stored: take it out of every copy of its own pilot's day, stored and on this page. Another
 * pilot's day is left alone, and a newer flight keeps its own attempt and best. The device's all-time
 * records are everyone's, so there every flight since counts, whoever flew it.
 */
function dropCappedRun(run: FinishedRun, flight: typeof activeFlight): void {
  flight.capped = true;
  dropDayMeasures(run.day); // its measurements are no proof of anything now: the report shows none for that day
  if (!run.countsToday || !flight.dayBest) return;
  catchUpDays(flight);
  const since = pageFlights.slice(pageFlights.indexOf(flight) + 1).filter((f) => !f.capped);
  const its = (day: DailyAttempts | undefined): day is DailyAttempts => !!day && day.date === run.day && ownsDay(day, flight);
  // whose each copy is, before any of them changes
  const newer = since.filter((f) => its(f.day) || (!!f.early && f.early === flight.early));
  const onPage = its(pageDay?.day);
  const stored = its(loadDailyDay(run.day));
  const bestLeft = dayBestWithout(flight.dayBest, newer.flatMap((f) => f.dayBest ?? []));
  const pilot = pilotOwner();
  // The profile's day, only for a day already in this verified pilot's name below: a callsign alone never claims
  // one. The cap reply's own count (flight.counted) is a least for the budget (rankedAttemptsLeft). Its best, as
  // points alone, only fills a day left with no best at all: one this page vouches for stays until a fresh profile.
  const server = api.dailyToday?.date === run.day ? api.dailyToday : null;
  const counted = flight.counted?.signIn === api.signIn && flight.counted.date === run.day ? flight.counted : null;
  // The cap reply's best is the best of everything this account has filed on the patrol. A higher best left by an
  // older flight of this page that was never sent, or was refused, was never filed for it, and no send can file it
  // now: it gives way to the server's. A newer flight's result, and one still waiting for its reply, stay until then.
  const waiting = pageFlights.filter((f) => f !== flight && !!f.pending && !f.confirmed && !f.capped);
  const provisional = [...newer, ...waiting].flatMap((f) => (f.dayBest?.own ? [f.dayBest.own] : []));
  const unfiled = (best: DailyBestResult | null): boolean =>
    !!best && !!counted && best.score > counted.best && !provisional.some((own) => sameFlight(own, best));
  const without = <T extends DailyAttempts>(day: T, cap = rankedDailyCap(run.day)): T => {
    // its attempt was not one of the day's, which are all used (`cap`)
    const left = { ...day, used: Math.max(cap, day.used - 1), best: bestLeft(day.best) };
    // A copy with no name yet (this page's guest launches, or early flights) goes to the pilot the flight was sent
    // for: it only loses the best that account's filings disprove, and gets no account's best in its place.
    const named = !!day.owner && sameDailyOwner(day, pilot);
    if (counted && unfiled(left.best) && (named || !day.owner)) left.best = named && counted.best > 0 ? bareBest(counted.best) : null;
    // a guest's result can have opened before their profile told of a better one
    if (server && day.owner && sameDailyOwner(day, pilot)) left.best = withServerDay(left, server).best;
    if (!left.best && counted && counted.best > 0 && day.owner && sameDailyOwner(day, pilot)) left.best = bareBest(counted.best);
    return left;
  };
  if (stored) changeDailyDay(run.day, (day) => without(day));
  if (pageDay && onPage) pageDay = { ...pageDay, day: without(pageDay.day) };
  for (const f of newer) if (f.day) f.day = without(f.day);
  if (flight.day) flight.day = without(flight.day);
  if (flight.early?.day) flight.early.day = flight.day;
  // still waiting for its pilot's name: there it is only this session's launches, not a whole day
  else if (flight.early) Object.assign(flight.early, without(flight.early, 0));
  // A later result still up, of the same pilot and patrol: its medal and share follow the corrected best. Its own
  // score, attempt and waiting rank slot stay. Display only: a failed paint keeps the corrected records.
  const shown = finishedRun;
  const later = activeFlight;
  if (state === "gameover" && shown && shown !== run && shown.countsToday && shown.day === run.day && newer.includes(later)) {
    try {
      shown.remedal((later.day ?? (later.early && !later.early.day ? later.early : undefined))?.best?.score ?? 0);
    } catch {
      // keep the medal on screen; the stored day is already right
    }
  }
  if (flight.records) {
    dropRecords(flight.records, since.flatMap((f) => f.records ?? []));
    // what this page shows and compares with, also for a flight under way
    bestScore = loadBestScore(runGameMode);
    bestTime = loadBestTime(runGameMode);
    const { records, capped } = activeFlight;
    if (records) {
      prevBestScore = records.score.before;
      prevBestTime = records.time.before;
      lastRunWasBest = !capped && records.score.own > prevBestScore;
      lastRunWasBestTime = !capped && records.time.own > prevBestTime;
    }
  }
  // a redraw made a second share of the same flight
  if (flight === activeFlight || lastRunShare === run.share) lastRunShare = null;
}

/**
 * Crossed filings: two flights of one sign-in out on one patrol are stored in the order they reach the server,
 * and each reply numbers its flight by that order. The pilot launched them in another, so the numbers confirmed
 * so far are handed out again by launch: none is renumbered by arrival alone. Only this
 * page's confirmed flights of that same sign-in and day take part; the set of numbers stays the server's.
 */
function keepLaunchOrder(flight: typeof activeFlight, owner: DailyOwner): void {
  const signIn = flight.pilot?.signIn;
  const day = flight.confirmed?.day;
  if (!signIn || !day) return;
  const mine = pageFlights.filter((f) =>
    !!f.confirmed && f.confirmed.day === day && f.confirmed.countsToday && f.pilot?.signIn === signIn && !f.refunded && !f.capped);
  const numbers = mine.map((f) => f.confirmed!.attempt).sort((a, b) => a - b);
  mine.forEach((f, i) => {
    const run = f.confirmed!;
    const was = run.attempt;
    const now = numbers[i]!;
    if (was === now) return;
    run.attempt = now;
    if (run.share && run.share.attempt !== null) run.share.attempt = now;
    if (f.dayBest?.own) f.dayBest.own = { ...f.dayBest.own, attempt: now };
    if (!owner.owner) return;
    const of: DailyAttempts = {
      date: day, used: 0, owner: owner.owner, ownerSince: owner.ownerSince,
      best: { score: run.score, time: run.time, maxMultiplier: run.maxMultiplier, rank: null, attempt: now },
    };
    renumberDailyBest(of, was);
    keepPageDay(of, (d) => withAttemptOf(d, of, was));
  });
}

/**
 * Apply a score-submit response to the run it belongs to: today's stored rank, then
 * the rank line + badge celebration if that run's result screen is still up. A rank
 * that lands after a change of pilot stays with the pilot who flew it.
 *
 * The reply is also the first to say which attempt this was: a guest who signs in to save it
 * may have scores from before. `flight` is the launch it came from.
 *
 * `handedOver`: it was sent on a sign-in replaced since, with the device's day given to another account in
 * between. The result shows its own rank, and no day is written and nothing exported, even with its pilot back.
 */
function renderRankResult(r: SubmitResult, run: FinishedRun, flight: typeof activeFlight, handedOver = false): void {
  const onScreen = finishedRun === run;
  const ownRun = pilotStillOn(run) && !handedOver;
  const pilot = ownRun ? api.user : knownPilot(run.pilot);
  const confirmed = DAILY_ONLY && run.countsToday && !!r.filed;
  const { early, earlyIndex = 0 } = flight;
  // Launched before its pilot was known: `run.dayOwner` can be a redraw's guess by callsign, and an earlier
  // pilot's. Only this run's own confirmed account is sure, never whoever is signed in now.
  const flownBy = knownPilot(run.pilot);
  const verified: DailyOwner = early && flownBy && flownBy.joinedAt !== null ? pilotOwner(flownBy) : {};
  if (confirmed && handedOver) flight.confirmed = run;
  else if (confirmed) {
    // the pilot's day can have missed this run: rebuilt since, or not known at launch
    // the same account renamed since launch (its creation time) goes by its current name
    const renamed = !!run.dayOwner.owner && !!flownBy && flownBy.joinedAt !== null && flownBy.joinedAt === run.dayOwner.ownerSince;
    const { owner, ownerSince } = verified.owner ? verified : renamed ? pilotOwner(flownBy) : run.dayOwner.owner ? run.dayOwner : pilotOwner(flownBy);
    const was = run.attempt;
    // The server files a Daily only in the place its count names. A higher total has scores filed after it,
    // which a redraw already has in `was`: then the number it landed with here is the one to compare.
    const place = (flight.filedBefore ?? COUNT_UNKNOWN) + 1;
    const filedAt = Math.min(place, r.filed!);
    // Another tab's profile can count this flight before its own day is known: keep the place it was filed in.
    if (
      early && !early.day && early.used === 1 && earlyIndex === 1 && place <= COUNT_UNKNOWN && r.filed === place &&
      flownBy?.signIn === api.signIn && api.signIn.early === early
    ) early.confirmed = place;
    // Both are guesses if the pilot was unknown at launch. Once the flight has joined their day, that tells
    // how many came before it, so `joined` goes first for every confirmed save.
    const joined = early?.day && sameDailyOwner(early.day, { owner, ownerSince }) ? (early.start ?? 0) + earlyIndex : undefined;
    const here = joined ?? (r.filed! > place ? (flight.dayBest?.own?.attempt ?? was) : was);
    // The reply's own day counts what this account was charged on the patrol, its name's older filings
    // included: for the page's latest launch, sent on this sign-in, that is its number at least. Never a count.
    const charged = r.daily && r.daily.date === run.day && flight.pilot?.signIn === api.signIn && pageFlights.at(-1) === flight ? r.daily.used : 0;
    run.attempt = Math.max(here, filedAt, charged); // launches and quits counted here stay counted
    // without a name yet, the share finds its number with the flight's day (shareCurrent)
    if (run.share && (owner || run.share.attempt !== null)) run.share.attempt = run.attempt;
    const best = { score: run.score, time: run.time, maxMultiplier: run.maxMultiplier, rank: null, attempt: run.attempt };
    const known: DailyAttempts = { date: run.day, used: r.filed!, best, owner, ownerSince };
    const since = pageFlights.slice(pageFlights.indexOf(flight) + 1).filter((f) =>
      f.day?.date === run.day && !!owner && sameDailyOwner(f.day, known));
    // a flight launched while this reply was out, and not sent itself, comes on top of the server's count
    known.used += since.filter((f) => !f.pilot && !f.refunded).length;
    // So does one of the same account and patrol sent on this same live sign-in and still waiting for its reply, when
    // its score is above the best this reply gives the day: that best covers every score in the count (a Daily is
    // Classic, and so is the server's best), so the count cannot hold it. A score is only ever used to show a flight
    // is not in the count, never that it is. Equal scores prove nothing. Older servers send no day: nothing is added.
    // One past the patrol's cap is refused when its reply comes (dropCappedRun): it never adds to a full day.
    const day = r.daily?.date === run.day ? r.daily : null;
    if (day && owner && flight.pilot?.signIn === api.signIn && flownBy?.joinedAt === ownerSince) {
      const waiting = pageFlights.filter((f) =>
        f !== flight && !!f.pending && !f.confirmed && !f.capped && !f.refunded && !f.preview && !f.early &&
        f.pilot?.signIn === flight.pilot?.signIn && f.day?.date === run.day && sameDailyOwner(f.day, known) &&
        (f.dayBest?.own?.score ?? 0) > day.best).length;
      known.used = Math.min(known.used + waiting, Math.max(known.used, rankedDailyCap(run.day)));
    }
    // a refusal can still put this run back as the best (dropCappedRun): under its confirmed number
    if (owner && flight.dayBest?.own) flight.dayBest.own = { ...flight.dayBest.own, attempt: run.attempt };
    for (const { dayBest } of since) {
      if (dayBest) dayBest.before = withKnownDay({ ...known, best: dayBest.before }, known, was).best;
    }
    // The profile will add this flight to its pilot's day, and only then is it sure whose the stored one is:
    // raised now, the flight would count twice, or on an earlier owner of the same callsign.
    const profileCountsIt = !!early && !early.day && !!owner && !verified.owner;
    if (!profileCountsIt) {
      // the server never hears of a quit: its count adds up with those of the very account that flew this, and no other
      const filed = flownBy && flownBy.joinedAt !== null && flownBy.joinedAt === ownerSince ? r.filed : undefined;
      // a later flight of theirs still on, never sent or given up: neither a filed score nor a quit
      const flying = since.includes(activeFlight) && !activeFlight.pilot && !activeFlight.left && !activeFlight.refunded &&
        activeFlight.day?.ownerSince === ownerSince &&
        (state === "playing" || state === "paused" || (state === "launching" && !!launchCheck?.overPause));
      raiseDailyDay(known, was, filed, flying);
      if (ownRun && !pageDay && owner) pageDay = { signIn: api.signIn, day: known };
      else if (owner) keepPageDay(known, (day) => withKnownDay(day, known, was, filed, flying));
    }
    flight.confirmed = run;
    keepLaunchOrder(flight, { owner, ownerSince });
  }
  // daily-only site: the submit response carries the rank for the share card. An
  // archive rank belongs to another day's board, so it never reaches today's state.
  if (DAILY_ONLY && run.countsToday && r.dailyRank) {
    const closed = run.day !== patrolDateStr();
    // the share line reads "#N today", so a closed patrol leaves it out
    if (run.share && !closed && ownRun) run.share.rank = r.dailyRank;
    // A late rank is stored only while it still describes its own day's best: no
    // better run recorded since.
    const ranked = { score: run.score, time: run.time, maxMultiplier: run.maxMultiplier, rank: r.dailyRank, attempt: run.attempt };
    // until the account is confirmed, an early flight's rank waits with the flight (trySubmit)
    // A flight launched as a guest and filed under a sign-in (a save or the login from its result): once that account
    // is confirmed, its day is the one this filing joined, so the rank goes there. An early flight whose day is not
    // known yet keeps waiting with the flight (trySubmit).
    const joinedAs = (): DailyOwner => {
      const sender = ownRun && !run.dayOwner.owner && (!early || early.day) ? knownPilot(flight.pilot) : null;
      return sender && sender.joinedAt !== null && sender.signIn === api.signIn ? pilotOwner(sender) : {};
    };
    const itsPilots = (day: DailyAttempts): boolean => {
      if (sameDailyOwner(run.dayOwner, day) && (!early || !run.dayOwner.owner || (!!verified.owner && sameDailyOwner(verified, day)))) return true;
      const as = joinedAs();
      return !!as.owner && sameDailyOwner(as, day);
    };
    const isItsBest = (day: DailyAttempts): boolean =>
      run === latestDailyResult && run.day === day.date && itsPilots(day) && (day.best?.score ?? 0) === run.dayBest;
    if (!handedOver && isItsBest(loadDailyDay(run.day))) recordDailyResult(ranked, run.day);
    if (!handedOver && pageDay && isItsBest(pageDay.day)) pageDay = { ...pageDay, day: withDailyResult(pageDay.day, ranked) };
    // ui.challenge: the score is on the board, so a link can be minted now (cached for share).
    // The send-back button is held disabled until the mint settles (capped at 3 s, then the
    // plain share), so a tap cannot go out without the link. The share never awaits in its handler.
    // A link always points at today's board, so a closed patrol mints none.
    if (closed || !ownRun) {
      // nothing to send back: the button drawn with the result goes
      if (onScreen) ui.replaceChallengeBack(null);
    } else if (challengeAllowed() && !onScreen) {
      void prefetchChallengeMint(true);
    } else if (challengeAllowed()) {
      const score = run.score;
      const holdGuestShare =
        api.isGuest && clientFlagsSnapshot(PREVIEW_FLAGS).funnel?.guestChallengeMint === true;
      ui.holdChallengeBack();
      if (holdGuestShare) ui.setShareButtonsDisabled(true);
      const cap = new Promise<void>((res) => setTimeout(res, MINT_HOLD_MAX_MS));
      void Promise.race([Promise.all([prefetchChallengeMint(true), recheckChallengeViewer()]), cap]).then(() => {
        if (state !== "gameover" || finishedRun !== run) return;
        if (holdGuestShare) ui.setShareButtonsDisabled(false);
        const model = challengeResultFor(score, false);
        ui.replaceChallengeBack(model);
        if (model) ui.hideChallengeResult(ownsChallenge());
      });
    }
  }
  if (confirmed && ownRun) {
    if (onScreen) run.refreshNext();
    else {
      // An earlier flight's reply landing under a later result of the same sign-in and patrol: that result's next
      // action follows the live budget too. Never a guest's, another pilot's or another day's result.
      const visible = finishedRun;
      if (
        state === "gameover" && visible && visible === latestDailyResult && visible.countsToday && visible.day === run.day &&
        !!visible.pilot && knownPilot(visible.pilot)?.signIn === api.signIn && pilotStillOn(visible)
      ) {
        try {
          visible.refreshNext();
        } catch {
          // keep the previous next action on screen: the live budget still decides a launch
        }
      }
    }
    if (isShellHost()) exportNativeSession(); // the last copy Swift got was from before the reply
    // The lobby in front is mended where it stands: count and best, no refetch, popup or new buttons. A screen
    // opened from it keeps the lobby's info up to date for the way back.
    if (!onScreen && state === "menu" && !briefingOpen) {
      ui.refreshDailyLobby(dailyLobbyInfo(), ui.lobbyShowing());
      ui.syncPatrolReport(); // its best is on the board now
    }
  }
  if (!onScreen) return;
  ui.setGameOverRank(
    // deriveGameOverRank sanitizes opts.callsign internally (it's the
    // account's raw callsign, and `me` renders into a screenshot-prone
    // board row), so this call site doesn't need to do it itself.
    deriveGameOverRank(r, {
      isDaily: run.daily,
      callsign: pilot?.callsign ?? "You",
      country: pilot?.country ?? "",
      runScore: run.score,
      archiveDate: run.daily ? run.day : null,
    }),
  );
  if (!ownRun) {
    ui.appendGameOverRankNote("Saved for the pilot who flew this run.");
    return; // badges and orders belong to that pilot's session
  }
  const earned = (r.newBadges ?? [])
    .map((id) => badgeInfo(id))
    .filter((b): b is NonNullable<typeof b> => !!b);
  ui.showEarnedBadges(earned);
  ui.setGameOverOrders(r.orders);
}

/** Refusals that mean the run's own patrol is over (PREMIUM_REQUIRED: a server without daily.lateFinish). */
const PATROL_CLOSED_CODES = new Set(["PATROL_EXPIRED", "RUN_TOKEN_EXPIRED", "PREMIUM_REQUIRED", "CREW_REQUIRED"]);

/** Push the finished run to the leaderboards and show the resulting ranks. */
function submitRun(finished: FinishedRun): void {
  // preview runs are sandboxed from every board: no submission, period.
  // A switch preview (rules.preview) never submits in any mode.
  if (!shouldSubmit(world.rules)) return;
  if (runIsDaily && runIsPreview) return;
  // A mid-flight request can fail even when the score endpoint is reachable.
  // An eligible Daily still gets its guest form or a real submit and Retry.
  const flight = activeFlight;
  if (!api.online && !finished.countsToday && !flight.pilot) return;
  const run = {
    score: Math.floor(world.score),
    timeSurvived: world.time,
    kills: world.kills,
    maxMultiplier: world.maxMultiplier,
    mode: runMode,
    gameMode: runGameMode,
    platform: isTouchDevice() ? "touch" : "desktop",
    daily: (runIsDaily && !runRefunded) || undefined,
    // always named, so a finish after midnight can never land on the next day's board
    dailyDate: runIsDaily ? runPatrolDate : undefined,
    liveLaunch: (runIsDaily && !runRefunded && !isArchiveRun()) || undefined,
    // the course this world really flew, pinned on it at launch (reporting only)
    ruleset: rulesetStamp(world.rules, runIsDaily && !world.flightCourse),
    // Reporting only: which mutators this bundle flew (the admin day report
    // counts old-bundle runs on an overlay day). Never read for scoring.
    mutator: runIsDaily && getActiveMutators().length > 0 ? getActiveMutators().map((m) => m.id).join(",") : undefined,
    odHot: world.overdrive.hotCount,
    odFires: world.overdrive.fires,
    orderStats: orders.runStats() ?? undefined,
    runToken: activeRunToken ?? undefined,
  };
  if (runIsUnranked) {
    // Unranked practice replay: telemetry-only /api/runs (never submits to /api/scores).
    void api.logRun({ ...run, daily: true, ranked: false }).catch(() => {});
    return;
  }
  /** The server's exact words (422) for a run shorter than MIN_FILED_SECONDS, and for a run token already spent. */
  const RUN_TOO_SHORT = "run too short";
  const RUN_TOKEN_USED = "run token already used";
  /** The server has no board left for this run: say so, and never offer a retry. */
  const handlePatrolRefusal = (e: unknown): boolean => {
    if (!run.liveLaunch || !(e instanceof ApiError) || !e.code || !PATROL_CLOSED_CODES.has(e.code)) return false;
    if (finishedRun === finished) ui.showGameOverPatrolClosed(finished.day, e.code === "CREW_REQUIRED");
    return true;
  };
  /**
   * A sign-in syncs that pilot's own day record. Compare the reply against that snapshot
   * so a successful save can restore this run or rank a higher best.
   */
  const syncDayRecord = (): void => {
    if (finished.day !== patrolDateStr()) return;
    // A returning pilot's count at launch (less a refund). A first guest save has none.
    catchUpDays(flight);
    if (!finished.countsToday || finished !== latestDailyResult) return;
    const local = loadDailyAttempts();
    if (!ownsDay(local, flight)) return; // another tab's pilot has it
    finished.dayOwner = local;
    finished.dayBest = local.best?.score ?? 0;
  };
  /** A guest's launch whose sign-in, still out at takeoff, has signed in since: it asks before filing for them. */
  const asksFirst = !flight.launchedBy && !flight.pilot && !!flight.asks && api.signIn.choice === flight.asks;
  const launcher = flightPilot(flight);
  // an account deleted here while it flew can never be signed back in: its score is nobody's, as a guest's
  let pilot = (finished.pilot = launcher?.signIn?.deleted ? null : (launcher ?? (asksFirst ? null : currentPilot())));
  /** Who was signed in when this result was drawn: a score that is nobody's yet goes to no later session by itself. */
  const drawnFor = api.signIn;
  /** The result is still on screen. What is said here goes into its own line and covers nothing else. */
  const shown = (): boolean => finishedRun === finished && !!document.getElementById("rank-line");
  /** Sign in to save this result. In the app it stays up under native Settings, so it is noted as waiting. */
  const signInToSave = (done: () => void, onBack?: () => void): void => {
    community.showAuth(done, onBack);
    if (pendingNativeAuth?.done !== done) return;
    pendingNativeAuth.run = finished;
    launchCheck = null; // asked for after that launch, which must not go off under Settings
  };
  /** The name typed in the guest form before its sign-in, put back with the result. */
  let typedName = "";
  /** From the guest form: a sign-in completed there files this result once; Back puts the result back. */
  const signInAsGuest = (typed = ""): void => {
    typedName = typed;
    // signed in from this result to save it: its launches go to that pilot before it is drawn for them
    signInToSave(() => {
      moveGuestLaunches(flight, [[flight, finished]]);
      showGameOverUi();
    }, backToResult);
  };
  /** Back from the sign-in this result opened: the same result and typed name. Nothing is recorded or sent again. */
  const backToResult = (): void => {
    if (finishedRun !== finished || state !== "gameover") return showMenu();
    finished.repaint();
    paintUnsaved();
  };
  /** The slot of a result nobody has filed yet, for whoever is signed in now. */
  const paintUnsaved = (): void => {
    if (!shown() || finished.pilot || sent || saved) return;
    if (api.signedIn && !sameSignIn(api.signIn, drawnFor)) askToSave();
    else if (!api.holdsSession) promptGuest(true);
  };
  /**
   * A pilot signed in since this guest result was drawn, or by a sign-in left with Back before it flew. Filing it under
   * their name is their choice: one explicit Save files it once, for that pilot only.
   */
  const askToSave = (): void => {
    const who = currentPilot();
    if (!who || !shown()) return;
    ui.showGameOverPilotSave(who.callsign, () => {
      if (finishedRun !== finished || finished.pilot || sent || saved) return;
      if (api.signIn !== who.signIn || !api.user) return paintUnsaved(); // someone else since: ask them, or the guest
      pilot = finished.pilot = currentPilot();
      syncDayRecord();
      ui.showGameOverScoring();
      void trySubmit();
    });
    // no name to give any more: the pilot is asked. A key that was on it moves to the question, not the page.
    ui.hideChallengeNameAsk();
  };
  finished.signedIn = () => {
    if (shown() && !finished.pilot && !sent && !saved && api.signedIn && !sameSignIn(api.signIn, drawnFor)) askToSave();
  };
  const pilotChanged = (): void => {
    if (finishedRun !== finished) return;
    ui.showGameOverSignIn("Score not saved. The pilot changed during signup.", { label: "Switch pilot", onClick: () => signInAsGuest() });
  };
  /** `again`: the same form put back after a sign-in screen, with nothing logged twice. */
  const promptGuest = (again = false): void => {
    if (api.online && !again) void api.logRun(run).catch(() => {}); // analytics only, fire-and-forget
    if (run.timeSurvived < MIN_FILED_SECONDS) {
      ui.clearGameOverRankSlot(); // the server refuses it whoever asks: no name to give
      ui.replaceChallengeBack(null);
      return;
    }
    // past midnight a guest can only be filed with launch proof and the switch on: without
    // them, do not ask for a name the score cannot use
    const closed = run.liveLaunch === true && finished.day !== patrolDateStr();
    const cannotFileLate = () => !run.runToken || !dailyLateFinishOn();
    if (closed && cannotFileLate()) {
      ui.showGameOverPatrolClosed(finished.day);
      return;
    }
    const formSession = api.signIn;
    /** An earlier result's name still signing up: this form shows it held, and asks once it lands. */
    const claimed = guestClaim?.wanted && guestClaim.from !== finished ? guestClaim : null;
    const guestHandlers = {
      onSave: async (name: string) => {
        if (finished.pilot) return;
        if (api.signIn !== formSession) return pilotChanged();
        let reusedName = false;
        if (!api.signedIn) {
          // The patrol may have rolled over while the name form was open.
          if (run.liveLaunch && finished.day !== patrolDateStr() && cannotFileLate()) {
            if (finishedRun === finished) ui.showGameOverPatrolClosed(finished.day);
            return;
          }
          let over = (): void => {};
          const claim = (guestClaim = { wanted: true, name, from: finished, out: new Promise<void>((r) => (over = r)) });
          try {
            reusedName = await api.guestSignup(name, guessCountry(), "save", () => claim.wanted);
            syncDayRecord();
            if (guestClaim === claim) guestClaim = null;
            over();
            // a later result drawn while this was out asks before it files for the new pilot
            if (finishedRun !== finished) finishedRun?.signedIn?.();
          } catch (e) {
            if (guestClaim === claim) guestClaim = null;
            over();
            if (e instanceof ApiError && e.code === "PILOT_CHANGED") return pilotChanged();
            // 409 = the name is locked to a registered pilot or another
            // device's guest — the server's message says which
            if (e instanceof ApiError && e.status === 409) throw new Error(e.message);
            throw e;
          }
          // the new name may be the pilot who sent the link
          if (finishedRun === finished) void recheckChallengeViewer();
        }
        // shell: the guest session now exists, hand it to the Keychain before anything else can fail
        if (isShellHost()) shellSignedOutPosted = false;
        if (isShellHost()) exportNativeSession();
        // Once signup succeeds the name form must never be used to retry under another account.
        pilot = finished.pilot = currentPilot();
        // Keep the disabled form and input focus until the reply so Enter cannot launch a flight.
        await trySubmit();
        // the name matched this device's existing guest pilot: scores merge
        if (reusedName && saved && finishedRun === finished && pilotStillOn(finished)) ui.appendGameOverRankNote(`Welcome back, “${name.trim()}”: this run counts for your existing pilot.`);
      },
      onSignIn: signInAsGuest,
      awaitingRank: comparesWithToday(finished),
      name: claimed ? claimed.name : typedName,
      held: claimed?.out,
    };
    ui.showGameOverGuestPrompt(guestHandlers);
  };
  // From here the run belongs to this pilot: no other account may file it.
  let saved = false;
  let sent = false; // in flight or filed; only a failure opens it again
  /** How often the stored day of this run's patrol has gone to another account. */
  const handovers = (): number => loadDailyDay(finished.day).handovers ?? 0;
  /**
   * A reply to a send from a sign-in replaced since, with the device's day given to another account in between.
   * Even with the same pilot back, that day was rebuilt from the server without this page's sends: the reply is
   * no evidence about it. A renewal of the same account with no other one in between is not this.
   */
  const handedOverSince = (session: SignIn, before: number): boolean => session !== api.signIn && handovers() !== before;
  /** The sign-in the last send went out on, and the day's handovers then: what its reply is evidence about. */
  let sender: { session: SignIn; held: number } | null = null;
  /** One send per flight at a time. It notes how it ended before any result reads it. */
  const send = async (): Promise<SubmitResult> => {
    const session = api.signIn;
    const heldBefore = handovers();
    sender = { session, held: heldBefore };
    // a Daily never goes out without its count, whatever the server answers
    const conditional = !!run.daily;
    flight.pilot ??= pilot;
    if (conditional) {
      flight.filedBefore ??= api.filedOn(finished.day);
      if (flight.early && flight.filedBefore !== COUNT_UNKNOWN) {
        flight.early.from ??= flight.filedBefore;
        // Its place if this count holds, noted now: the profile can come before the reply, or the reply never.
        // Not proof that it was filed. A corrected count sends it again and replaces this.
        if (!flight.early.day && flight.earlyIndex) (flight.early.places ??= new Map()).set(flight.earlyIndex, flight.filedBefore + 1);
      }
      if (safeRetryOn()) flight.id ??= run.runToken ? { runToken: run.runToken } : { runToken: undefined, retryKey: crypto.randomUUID() };
    }
    try {
      if (!conditional) return await api.submitScore(run);
      return await api.submitScore(flight.id ? { ...run, ...flight.id } : run, flight.filedBefore);
    } catch (e) {
      const refusal = e instanceof ApiError && e.refused(conditional) ? e : null;
      const moved = refusal?.code === "DAILY_COUNT_CHANGED";
      const patrolClosed = PATROL_CLOSED_CODES.has(refusal?.code ?? "");
      // sent only to learn the count: the server stores nothing under it, whatever was lost
      const asking = conditional && flight.filedBefore === COUNT_UNKNOWN;
      if (!refusal && !asking) flight.unsure = true;
      // The network can send a save twice and show only the second answer, so even a first refusal
      // proves nothing by itself. Only the server's word that no copy was stored does, also after a
      // lost reply. A count above the server's (a restored database) never gets that word: filing
      // under the lower one would leave the first copy free to file later.
      if (conditional && !asking && (moved || patrolClosed)) flight.unsure = !refusal?.unfiled;
      // A run known not to be stored goes out again, once, with the right count. Overtaken again, it stops, unless
      // every score filed since its count is one of this page's own flights of the same sign-in and patrol, confirmed
      // in those places (crossed filings): then it goes out once more behind them. Each place counts once, and only
      // from a flight whose filing is certain: two flights naming one place, or one that may be saved twice, prove nothing.
      const ownPlaces = (from: number, to: number): number => new Set(pageFlights.flatMap((f) =>
        f !== flight && !!f.confirmed && !f.unsure && f.confirmed.day === finished.day && !!flight.pilot?.signIn &&
        f.pilot?.signIn === flight.pilot.signIn && f.filedBefore !== undefined && f.filedBefore >= from && f.filedBefore < to
          ? [f.filedBefore] : [])).size;
      // Sent before the device changed hands (see handedOverSince): the count is still this run's account's, so its
      // own next send uses it, but nothing is sent again or redrawn from it for whoever is on now (trySubmit).
      const stale = handedOverSince(session, heldBefore);
      const again = moved && !flight.unsure && refusal?.filed !== undefined &&
        (!flight.recounted ||
          (flight.filedBefore !== undefined && refusal.filed > flight.filedBefore &&
            ownPlaces(flight.filedBefore, refusal.filed) >= refusal.filed - flight.filedBefore));
      if (again) {
        flight.filedBefore = refusal.filed;
        flight.recounted = !asking;
        // a count-only question proves nothing; otherwise this page's next launch is the first the new count can't hold
        flight.recountedAt = flight.recounted ? pageFlights.length : undefined;
        // Launched since this flight and not sent yet: the new count can't hold them either. One already sent may be
        // in it, even with its reply missing. Not on the page: every earlier unsent launch, to be safe.
        flight.recountedUnsent = undefined;
        if (flight.recounted) {
          const unsent: number[] = [];
          for (let i = pageFlights.indexOf(flight) + 1; i < pageFlights.length; i++) if (!pageFlights[i].pilot) unsent.push(i);
          if (unsent.length) flight.recountedUnsent = unsent;
        }
        // The result still up offers only what the proven count leaves. Its rank line and this resend stay.
        // A later result can be up instead: the same verified pilot's newest ranked one on this patrol, on the
        // sign-in this was sent under. The count bounds its budget too, so only its next action follows; this
        // older score changes nothing else on it. Never another pilot's, a guest's or any other result's.
        // Only that display is guarded: a refused storage write during a handover or another render error must
        // not lose the corrected score. An old button can stay up (the live budget still decides); a lost score cannot.
        const visible = finishedRun;
        if (flight.recounted && state === "gameover" && visible && !stale) {
          try {
            // Checked inside the catch: sessionReplaced reads storage, and a refused read only keeps the old button.
            // Its own result never needs that read.
            const since = api.joinedAt;
            const samePilotsLater =
              visible !== finished && visible === latestDailyResult && visible.countsToday &&
              visible.day === finished.day && !!session && session === api.signIn && !session.refused &&
              api.signedIn && !api.sessionReplaced && since !== null &&
              !!finished.dayOwner.owner && finished.dayOwner.ownerSince === since &&
              !!visible.dayOwner.owner && visible.dayOwner.ownerSince === since &&
              sameDailyOwner(finished.dayOwner, visible.dayOwner);
            if (visible === finished || samePilotsLater) visible.refreshNext();
          } catch {
            // keep the previous next action on screen
          }
        }
        if (session === api.signIn) return send();
      }
      // the place is taken, or no later answer could tell whether the lost one was saved
      if (moved && !again) flight.closed = true;
      if (flight.unsure && (!conditional || patrolClosed)) flight.closed = true;
      // Its run token was spent: a copy may have been stored with it, and no send of this run can be now.
      if (refusal?.status === 422 && refusal.message === RUN_TOKEN_USED) flight.unsure = flight.closed = true;
      flight.pending = undefined;
      throw e;
    }
  };
  const unsaved = (): string => (flight.unsure ? "Score not confirmed. It may already be saved." : "Score not saved.");
  // retry bypasses the api.online gate: a transient failure marks us offline
  const trySubmit = async (): Promise<void> => {
    if (sent) return;
    if (flight.capped) return sayCapped();
    pilot = finished.pilot = flightPilot(flight) ?? knownPilot(pilot);
    if (!pilot) return promptGuest(); // the session it was sent under was nobody's
    // a redraw waits for a request already out, whoever is signed in now: it sends nothing
    if (!flight.pending) {
      if (flight.closed) return sayClosed();
      // a session that replaced the launch one may be the same pilot's: wait for its profile
      if (!pilotStillOn(finished)) return api.holdsSession && api.joinedAt === null ? afterSignIn() : askForPilot();
      if (pilot.signIn !== api.signIn) {
        syncDayRecord();
        if (isShellHost()) exportNativeSession();
      }
      // The device says it is offline: nothing leaves it, and Retry sends the same frozen run once it is back.
      // Only the browser's own word stops a send, never an earlier failed read (api.online).
      if (navigator.onLine === false) {
        if (finishedRun === finished) {
          ui.replaceChallengeBack(null);
          ui.showGameOverSubmitError(trySubmit, !!flight.unsure);
        }
        return;
      }
      // a guest's flight saved for the pilot signed in now: from here it and the guest launches after it are theirs
      if (finished.countsToday && pilot.signIn === api.signIn) {
        moveGuestLaunches(flight, [[flight, finished], [activeFlight, finishedRun]]);
      }
    }
    sent = true;
    const session = api.signIn;
    let result: SubmitResult;
    /** What the reply said its patrol has charged this account, kept for the budget of the sign-in that sent it. */
    const noteCounted = (daily: DailyTodayInfo | undefined): void => {
      if (!daily || daily.date !== finished.day || session !== api.signIn || !finished.countsToday) return;
      const sent = new Set<object>(pageFlights.slice(pageFlights.indexOf(flight) + 1).filter((f) => !!f.pilot));
      flight.counted = { signIn: session, date: daily.date, used: daily.used, best: daily.best, sent };
    };
    // the send-back waits for a score on the board (each of these leaves a screen without one alone)
    if (finishedRun === finished) ui.holdChallengeBack();
    try {
      result = await (flight.pending ??= send());
    } catch (e) {
      sent = false;
      // also once the result is gone: the lobby and the next refresh must not keep claiming the run
      if (e instanceof ApiError && e.dailyCap) {
        noteCounted(e.daily);
        if (!flight.capped) {
          dropCappedRun(finished, flight);
          if (isShellHost()) exportNativeSession();
          // The day report on screen can show this flight as the best: that card goes at once, on its own patrol
          // and pilot only, and the lobby under it is mended below.
          if (pilotStillOn(finished) && ui.patrolReportDate() === finished.day) ui.hidePatrolComplete();
          // This page's count was out of date: get the real one, and the best another device may have filed.
          // A lobby on screen is mended where it stands, count, best and launch controls, with no refetch,
          // popup or move of the focus. A screen opened from it keeps the lobby's info for the way back.
          // Once now, from what this page knows since the refusal, as the profile can be slow or lost, and again
          // when it answers.
          const mend = (): void => {
            if (state === "menu" && !briefingOpen) ui.refreshDailyLobby(dailyLobbyInfo(), ui.lobbyShowing());
          };
          mend();
          if (pilotStillOn(finished)) void api.refreshAccount().then(mend);
        }
        // the key that pressed Retry stays on the slot through the repaint: the next one must not act on the page
        const slot = finishedRun === finished ? document.getElementById("rank-line") : null;
        const slotHadFocus = !!slot && !!document.activeElement && slot.contains(document.activeElement);
        if (slot) finished.repaint();
        if (finishedRun === finished) ui.replaceChallengeBack(null);
        sayCapped();
        if (slotHadFocus && finishedRun === finished) ui.focusRankSlot();
        return;
      }
      if (finishedRun !== finished) return;
      // not on the board: nothing to send back
      ui.replaceChallengeBack(null);
      if (flight.closed) return sayClosed();
      // Refused for its count after the device changed hands (see send), with the scores its own account had already
      // filed reaching the patrol's cap, which binds every pilot: no send can file it, so nothing offers one. This
      // says nothing of the pilot on now, whose day is left alone. Below the cap, Retry stays: it asks who is on first.
      if (
        e instanceof ApiError && e.code === "DAILY_COUNT_CHANGED" && sender && handedOverSince(sender.session, sender.held) &&
        e.filed !== undefined && todayFairness(finished.day)?.enforceForGold === true && e.filed >= rankedDailyCap(finished.day)
      ) {
        ui.showGameOverSignIn(`${unsaved()} The pilot who flew it had no ranked attempts left on this patrol.`, null);
        return;
      }
      if (handlePatrolRefusal(e)) return;
      if (e instanceof ApiError && e.code === "RUN_ALREADY_FILED") {
        ui.showGameOverSignIn("This run was already filed. It can't be saved again.", null);
        return;
      }
      // shorter than the three seconds the server files: its own reason, and nothing to send again
      if (e instanceof ApiError && e.status === 422 && e.message === RUN_TOO_SHORT && !flight.unsure) {
        ui.showGameOverSignIn("Score not saved. Run too short", null);
        return;
      }
      if (!(e instanceof ApiError) || e.status !== 401) ui.showGameOverSubmitError(trySubmit, !!flight.unsure, e instanceof ApiError && e.busy);
      else if (session === api.signIn && pilot.callsign) askForPilot();
      else if (session === api.signIn) void afterSignIn(); // never had a profile: /api/me says whose it is, or nobody's
      else void trySubmit(); // refused for a session already replaced: the new one decides
      return;
    }
    saved = true;
    noteCounted(result.daily);
    if (result.creatorNote === true && finished.countsToday) flight.creatorNote = session;
    // The profile can be in while another tab's pilot had the stored day: this flight joins its own day before the reply is applied.
    if (flight.early && flight.early === earlyFlights() && api.joinedAt !== null) pilotDay();
    const early = finished.countsToday && finished === latestDailyResult ? flight.early : undefined;
    // A redraw can have named an earlier pilot of the same callsign. Only this flight's own confirmed account corrects that.
    const flownBy = knownPilot(finished.pilot);
    const guessedWrong =
      !!early?.day && !!flownBy?.callsign && flownBy.joinedAt !== null &&
      sameDailyOwner(early.day, pilotOwner(flownBy)) && !sameDailyOwner(early.day, finished.dayOwner);
    if (early?.day && (!finished.dayOwner.owner || guessedWrong)) {
      // the profile came after the result: compare with the day the flight was added to
      finished.dayOwner = early.day;
      finished.dayBest = early.day.best?.score ?? 0;
      finished.attempt = early.day.used;
    } else if (early?.best && !early.day) {
      // saved before anyone's name is known: the rank waits with the flight
      early.best = withDailyResult(early, { ...early.best, score: finished.score, rank: result.dailyRank ?? null }).best;
    }
    if (finishedRun === finished) ui.releaseChallengeBack(); // a mint below holds it again until the link is ready
    renderRankResult(result, finished, flight, !!sender && handedOverSince(sender.session, sender.held));
  };
  const sayCapped = (): void => {
    if (finishedRun === finished) ui.showGameOverSignIn("All ranked attempts used for this patrol. Check the board for your best.", null);
  };
  /** Sending again can't help, so nothing offers it. */
  const sayClosed = (): void => {
    if (finishedRun !== finished) return;
    ui.showGameOverSignIn(`${unsaved()} ${flight.unsure ? "Check the leaderboard." : "Another score from this account was saved at the same time."}`, null);
  };
  /** The session was refused or replaced. Say the score is not saved and who can save it. */
  const askForPilot = (): void => {
    if (finishedRun !== finished) return;
    const flownBy = sanitizeCallsignForDisplay(pilot?.callsign ?? "");
    const other = api.signedIn && !pilotStillOn(finished);
    const asked = api.signIn;
    // a sign-in left with Back can still complete under this prompt: use it before asking for another
    const signInAgain = (): void => void (api.signedIn && api.signIn !== asked ? afterSignIn() : signBackIn());
    if (!pilot || pilot.joinedAt === null) {
      ui.showGameOverSignIn(`${unsaved()} Your session ended and we couldn't confirm which account flew this run.`, null);
    } else if (other && api.joinedAt === null) {
      askAgain(`${unsaved()} Couldn't check which pilot is signed in.`, afterSignIn);
    } else if (other) {
      const now = sanitizeCallsignForDisplay(api.user?.callsign ?? "");
      ui.showGameOverSignIn(
        now === flownBy
          ? `${unsaved()} You are signed in to a different ${now} account from the one that flew this run.`
          : `${unsaved()} ${flownBy} flew this run and you are signed in as ${now}.`,
        { label: "Switch pilot", onClick: signInAgain },
      );
    } else {
      ui.showGameOverSignIn(`${unsaved()} Your session ended. Sign back in as ${flownBy} to save this run.`, {
        label: "Sign back in",
        onClick: signInAgain,
      });
    }
  };
  const askAgain = (text: string, again: () => Promise<void>): void =>
    ui.showGameOverSignIn(text, { label: "Try again", onClick: () => void again() });
  let reclaiming = false;
  const signBackIn = async (): Promise<void> => {
    if (reclaiming || finishedRun !== finished) return;
    const front = ui.frontScreen();
    if (pilot?.guest) {
      // a guest has no password: this device's secret reopens the account, as in the save form
      reclaiming = true;
      const reopening = api.guestSignup(pilot.callsign, pilot.country, "reopen");
      const { choice } = api;
      try {
        await reopening;
        if (isShellHost()) shellSignedOutPosted = false;
        const reopened = api.signIn;
        await afterSignIn();
        // The normal resend exports after restoring the attempt. If the result has gone
        // away or the profile is offline, Swift still needs the new guest session.
        if (!sent && api.signIn === reopened && api.signedIn && isShellHost()) exportNativeSession();
        return;
      } catch (e) {
        if (finishedRun !== finished || state !== "gameover" || launchCheck) return; // flying again by now
        if (choice !== api.choice) return; // a newer sign-in decides, and may still be on screen
        if (!(e instanceof ApiError) || e.status !== 409) {
          return askAgain(`${unsaved()} Couldn't reach the leaderboard.`, signBackIn);
        }
        // 409: the name now needs a real sign-in, but never over a screen opened since
        if (ui.frontScreen() !== front) return;
      } finally {
        reclaiming = false;
      }
    }
    signInToSave(
      () => void afterSignIn(true),
      () => {
        if (finishedRun !== finished) return showMenu();
        finished.repaint();
        askForPilot();
      },
    );
  };
  /**
   * Runs once per completed sign-in: file the frozen run for its own pilot, or say why not. `fromLogin`: PILOT
   * LOGIN may have taken the screen, and gives it back if it is still up. A result left for another screen stays left.
   */
  const afterSignIn = async (fromLogin = false): Promise<void> => {
    const login = fromLogin ? ui.baseScreen() : null;
    const now = (): void => void afterSignIn();
    if (finishedRun === finished && api.accountPending) {
      finished.save = { asking: true, now };
      await api.confirmAccount();
    }
    finished.save = undefined;
    if (finishedRun !== finished || sent) return;
    if (!shown()) {
      if (!login || ui.baseScreen() !== login) return;
      finished.repaint();
    }
    const owner = flightPilot(flight) ?? knownPilot(pilot);
    // not the pilot the guest signed in as to save it
    if (!owner && api.holdsSession && !sameSignIn(api.signIn, drawnFor)) return pilotChanged();
    if (api.accountPending) {
      finished.save = { asking: false, now };
      return askAgain(`${unsaved()} Couldn't check which pilot is signed in.`, afterSignIn);
    }
    pilot = finished.pilot = owner ?? currentPilot();
    if (!pilot) return promptGuest();
    if (!pilotStillOn(finished)) return askForPilot();
    ui.showGameOverScoring();
    trySubmit();
  };
  if (pilot) void trySubmit();
  else if (asksFirst) askToSave(); // set with its session, so its pilot is named
  else if (api.holdsSession) {
    // a guest who signed in mid-flight: a name form would replace that session before its profile loads
    ui.showGameOverScoring();
    void afterSignIn();
  } else promptGuest();
}

input.onPause = () => {
  if (state === "playing") pause();
  else if (state === "paused") resume();
};

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (state === "playing") pause();
    audio.pauseMusic();
    audio.setThrustLevel(0);
  } else {
    audio.resume();
    ui.syncPatrolReport(); // the day, or the sign-in in another tab, may have changed while this one was away
    syncLobbyDay();
    if (state === "menu" || state === "gameover" || state === "paused" || briefingOpen) {
      if (!IS_NATIVE_PLAY) audio.resumeMusic();
    }
  }
});

// Only noted here: the frame loop reads the board once its lobby is in front (syncTurnedBoard).
window.addEventListener("online", () => {
  networkBack = turnedBoardDue !== null;
});

// Another tab changed the day record. If it was rebuilt for this pilot, put back what this page knows now,
// before a refund there can look like the loss, or a refresh here forgets it.
window.addEventListener("storage", (e) => {
  if (e.key === DAILY_ATTEMPTS_KEY) pilotDay();
});
// The day report on screen follows it, and goes if another tab signed in or out.
window.addEventListener("storage", () => ui.syncPatrolReport());

window.addEventListener("orion-native-pause", () => {
  if (state === "playing") pause();
  audio.pauseMusic();
  audio.setThrustLevel(0);
});

const handleResize = (): void => {
  renderer.resize();
  // keep a mutated day's arena-size override (e.g. THE PIT) through rotates/resizes
  // and the paused flight's under a restart's warp, which may still go back to it
  const scale = state === "playing" || state === "paused" || launchCheck?.overPause ? currentViewScale : 1;
  resizeWorld(world, renderer.viewW * scale, renderer.viewH * scale);
};
window.addEventListener("resize", handleResize);
// iOS fires these instead of (or before) window resize when the browser
// chrome collapses or the phone rotates; without them the canvas mis-sizes.
window.visualViewport?.addEventListener("resize", handleResize);
window.addEventListener("orientationchange", () => setTimeout(handleResize, 100));

function isTouchDevice(): boolean {
  return input.touchUsed || isCoarsePointerDevice();
}

/** Wall-clock time (uiTime seconds) until which sim ticks are held. */
let simHoldUntil = 0;

/** Hold the sim for `ms` of wall-clock time. Sim time does not advance, so score and determinism are untouched. */
function holdSim(ms: number): void {
  simHoldUntil = Math.max(simHoldUntil, uiTime + ms / 1000);
}

function fxContext(w: World): FxContext {
  return {
    world: w,
    particles,
    popups,
    audio,
    holdSim,
    flags: clientFlagsSnapshot(PREVIEW_FLAGS),
    effects: effectiveEffects(settings),
  };
}

/** Route gameplay events to audio, particles, and state transitions. */
function drainEvents(w: World): void {
  if (w.events.length === 0) return;
  const ctx = fxContext(w);
  feel.primeFire(w.events);
  for (const e of w.events) {
    // presentation modules first; each is gated by its own switch and is a
    // no-op with every switch off. droneKilled and graze live in feel.ts.
    overdriveFx.onEvent(e, ctx);
    // the Daily flight's FOCUS label sits on the pilot: a graze keeps its spark, sound and pay, not its "+N"
    feel.onEvent(e, e.type === "graze" && patrolFlight.quietGraze(w) ? { ...ctx, popups: QUIET_POPUPS } : ctx);
    deathFx.onEvent(e, ctx);
    orders.onEvent(e);
    switch (e.type) {
      case "mineExploded":
        particles.burst(e.x, e.y, ["#ff8844", PALETTE.gold, PALETTE.redBright], 26, 7, 0.8, 0.15);
        if (ctx.flags.hud?.streakParticles) particles.impactFlash(e.x, e.y, 0.85, PALETTE.white);
        audio.mineBoom();
        break;
      case "pickup":
        particles.burst(e.x, e.y, [POWER_COLORS[e.power], PALETTE.white], 12, 3.5, 0.5, 0.1);
        // a form fire drops the pickup text: the form name owns the ship
        if (!feel.pickupLabelSuppressed(w.events, e.power, ctx) && !feel.firePopQuiet(ctx)) {
          popups.spawn(e.x, e.y, POWER_NAMES[e.power].toUpperCase(), POWER_COLORS[e.power], 0.32);
          // the hint line lingers longer so new pilots learn what they grabbed
          popups.spawn(e.x, e.y - 0.55, POWER_HINTS[e.power], POWER_COLORS[e.power], 0.22, 1.7);
        }
        audio.pickup();
        clipPowerLog.push({ id: e.power, name: POWER_NAMES[e.power], time: world.time });
        break;
      case "pickupVanish":
        // THE PASSAGE: the orb you passed on implodes; the chosen orb's own sound already played
        particles.burst(e.x, e.y, [POWER_COLORS[e.power], PALETTE.white], 8, 2, 0.35, 0.08);
        break;
      case "pickupExpire":
        // an untouched pair fades: quiet and bronze, expiries are frequent
        particles.burst(e.x, e.y, [PALETTE.bronze], 8, 2, 0.35, 0.08);
        break;
      case "shieldUp":
        audio.shieldUp();
        break;
      case "starshellUp":
        particles.burst(world.ship.x, world.ship.y, [PALETTE.starshell, PALETTE.goldPale, PALETTE.white], 20, 5, 0.6, 0.12);
        // the shell makes ramming safe — say so, or players never dare
        if (!feel.firePopQuiet(ctx)) popups.spawn(world.ship.x, world.ship.y + 1.3, "RAM THEM!", PALETTE.starshell, 0.5, 1.4);
        audio.starshellUp();
        break;
      case "shieldDetonate":
        particles.burst(e.x, e.y, [PALETTE.shield, PALETTE.white], 30, 8, 0.8, 0.14);
        audio.shieldDetonate();
        break;
      case "shockwave":
        particles.burst(e.x, e.y, [PALETTE.gold, PALETTE.goldPale], 26, 8, 0.7, 0.14);
        if (ctx.flags.hud?.streakParticles) particles.impactFlash(e.x, e.y, 0.9, PALETTE.white);
        audio.shockwave();
        break;
      case "pulseCharge":
        audio.pulseCharge(POWERS.pulse.chargeTime);
        break;
      case "pulseFire":
        particles.burst(e.x, e.y, [PALETTE.pulse, PALETTE.white], 10, 4, 0.4, 0.1);
        audio.pulseFire();
        break;
      case "afterburnerCharge":
        audio.pulseCharge(POWERS.afterburner.chargeTime);
        break;
      case "dash":
        audio.dash();
        break;
      case "dashGrace":
        // the arrival second is free — tell the pilot so the dash feels safe
        popups.spawn(world.ship.x, world.ship.y + 1.3, "UNTOUCHABLE", PALETTE.afterburner, 0.38, 1.0);
        break;
      case "freeze":
        particles.burst(e.x, e.y, [PALETTE.freeze, PALETTE.white], 24, 6, 0.7, 0.12);
        audio.freeze();
        break;
      case "missilesFire":
        audio.missilesFire();
        break;
      case "missileBlast":
        particles.burst(e.x, e.y, [PALETTE.missiles, PALETTE.gold, "#ff9966"], 14, 4.5, 0.5, 0.11);
        audio.missileBlast();
        break;
      case "assembly": {
        // crowded drones just fused into a creature — name the threat
        const label = { lance: "LANCE", wheel: "WHEEL", hunter: "HUNTER", bomb: "BOMB" }[e.kind];
        popups.spawn(e.x, e.y, label, PALETTE.redBright, 0.4, 1.0);
        audio.assemblyForm();
        break;
      }
      case "assemblyBurst":
        // a creature shattered/detonated back into loose drones
        particles.burst(
          e.x,
          e.y,
          e.kind === "bomb"
            ? ["#ffee55", PALETTE.gold, PALETTE.white]
            : [PALETTE.redBright, "#ffaa33", PALETTE.white],
          e.kind === "bomb" ? 40 : 22,
          e.kind === "bomb" ? 8 : 5,
          0.7,
          0.13,
        );
        audio.mineBoom();
        break;
      case "autocannonFire":
        audio.autocannonFire();
        break;
      case "meteorStrike":
        particles.burst(e.x, e.y, [PALETTE.meteors, PALETTE.goldPale, "#ff8844"], 20, 6, 0.65, 0.13);
        audio.meteorStrike();
        break;
      case "vortexOpen":
        particles.burst(e.x, e.y, [PALETTE.vortex, "#c4b8ff"], 14, 3, 0.5, 0.1);
        audio.vortexOpen();
        break;
      case "vortexCollapse":
        particles.burst(e.x, e.y, [PALETTE.vortex, PALETTE.white, "#c4b8ff"], 32, 8, 0.85, 0.15);
        if (ctx.flags.hud?.streakParticles) particles.impactFlash(e.x, e.y, 1.0, PALETTE.white);
        audio.vortexCollapse();
        break;
      case "arcZap":
        particles.burst(e.x, e.y, [PALETTE.arc, PALETTE.white, "#c8f0ff"], 14, 5, 0.55, 0.1);
        audio.arcZap();
        break;
      case "arcFizzle":
        particles.burst(e.x, e.y, [PALETTE.arc, "#a8d8ff"], 10, 3, 0.35, 0.08);
        audio.arcFizzle();
        break;
      case "chainBonus":
        if (!feel.firePopQuiet(ctx)) feel.countPop(ctx, "chain", e.count, e.x, e.y);
        audio.chainBonus();
        break;
      case "pulseMultiKill":
        if (!feel.firePopQuiet(ctx)) feel.countPop(ctx, "pulse", e.hits, e.x, e.y);
        audio.chainBonus();
        break;
      case "droneSpawn":
        particles.burst(e.x, e.y, [PALETTE.redBright, PALETTE.redDark], 8, 2.5, 0.35, 0.08);
        break;
      case "ringWarning":
        audio.ringWarning();
        break;
      case "razorUp":
        if (!feel.firePopQuiet(ctx)) popups.spawn(world.ship.x, world.ship.y + 1.2, "RAZOR", PALETTE.razor, 0.5, 1.1);
        audio.starshellUp();
        break;
      case "thunderCharge":
        audio.pulseCharge(POWERS.thunder.chargeTime);
        break;
      case "thunderFire":
        audio.thunderRay();
        break;
      case "thunderHop":
        audio.thunderHop();
        break;
      case "cloakUp":
        if (!feel.firePopQuiet(ctx)) popups.spawn(world.ship.x, world.ship.y + 1.2, "CLOAK", PALETTE.cloak, 0.5, 1.1);
        audio.shieldUp();
        break;
      case "cloakDown":
        audio.shockwave();
        break;
      case "flareDrop":
        particles.burst(e.x, e.y, [PALETTE.flare, PALETTE.gold], 16, 4, 0.5, 0.1);
        audio.pickup();
        break;
      case "ionCharge":
        audio.pulseCharge(POWERS.ion.chargeTime);
        break;
      case "ionPulse":
        particles.burst(e.x, e.y, [PALETTE.ion, PALETTE.white], 14, 5, 0.5, 0.1);
        audio.shockwave();
        break;
      case "howlersUp":
        if (!feel.firePopQuiet(ctx)) popups.spawn(world.ship.x, world.ship.y + 1.2, "HOWLERS", PALETTE.howlers, 0.5, 1.1);
        audio.assemblyForm();
        break;
      case "lighthouseSpawn":
        particles.burst(e.x, e.y, [PALETTE.gold, PALETTE.goldPale], 10, 3, 0.4, 0.08);
        break;
      case "lighthouseKill":
        particles.burst(e.x, e.y, [PALETTE.gold, PALETTE.white], 18, 5, 0.55, 0.11);
        audio.mineBoom();
        break;
      case "death":
        particles.burst(e.x, e.y, [PALETTE.gold, PALETTE.redBright, PALETTE.white], 60, 9, 1.2, 0.18);
        audio.death();
        void hapticDeath();
        break;
    }
  }
  w.events.length = 0;
}

let last = performance.now();

function frame(now: number): void {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  uiTime += dt;
  syncPatrolCalendar();
  syncReportPilot();
  syncLobbyDay();
  syncTurnedBoard();

  // cinematic transition timeline
  if (state === "intro" && fx?.kind === "intro") {
    fx.t += dt / INTRO_SECONDS;
    if (fx.t >= 1) endIntro();
  } else if (state === "launching" && fx?.kind === "warp") {
    fx.t += dt / warpSeconds;
    if (fx.t >= 1) {
      fx = { kind: "flash", t: 0 }; // before startRun, which clears it if the launch is refused
      startRun();
    }
  } else if (fx?.kind === "flash") {
    fx.t += dt / FLASH_SECONDS;
    if (fx.t >= 1) fx = null;
  } else if (state === "gameover" && fx?.kind === "death") {
    fx.t = Math.min(1, fx.t + dt / DEATH_VEIL_SECONDS);
    if (!gameOverUiShown && fx.t >= deathUiAt()) showGameOverUi();
  }

  if ((state === "tutorial" && tutorial?.waiting) || (state === "playing" && briefingOpen)) {
    // a lesson message is up, or the briefing over First Flight: freeze the world (and
    // drop banked time so dismissing doesn't trigger a burst of catch-up ticks)
    accumulator = 0;
    audio.setThrustLevel(0);
  } else if (state === "playing" || state === "tutorial") {
    if (uiTime < simHoldUntil) {
      // hold beat (death freeze, hit-stop): no ticks, no banked catch-up time
      accumulator = 0;
    } else {
      accumulator += dt;
      while (accumulator >= FIXED_DT) {
        patrolFlight.tick(world, input.sample(), FIXED_DT);
        if (state === "tutorial") tutorial?.update(FIXED_DT);
        drainEvents(world);
        patrolFlight.drain();
        accumulator -= FIXED_DT;
      }
    }

    audio.setThrustLevel(world.phase === "playing" ? world.ship.thrusting : 0);

    // Devil Daggers beat: crossing the personal best mid-run is celebrated
    // the moment it happens — the run flips from routine to all-in.
    if (
      state === "playing" &&
      world.phase === "playing" &&
      !world.training && // training is unscored — no record beats in there
      !recordBeaten &&
      bestScore > 0 &&
      world.score > bestScore
    ) {
      recordBeaten = true;
      popups.spawn(world.ship.x, world.ship.y + 1.4, "NEW RECORD", PALETTE.gold, 0.7);
      particles.burst(
        world.ship.x,
        world.ship.y,
        [PALETTE.gold, PALETTE.goldPale, PALETTE.white],
        40,
        6,
        0.9,
        0.14,
      );
      audio.newRecord();
    }

    if (state === "playing" && runIsFirstFlight && world.phase === "playing") {
      const hint = firstFlightHint(world.time, isTouchDevice(), world.rules.overdrive !== null);
      if (hint !== lastFirstFlightHint) {
        lastFirstFlightHint = hint;
        ui.setTutorialHint(hint);
      }
    }

    if (world.phase === "dead") {
      // dying in flight school just restarts the lesson
      if (state === "tutorial") startTutorial();
      else onGameOver();
    } else if (state === "tutorial" && tutorial?.done) {
      finishTutorial();
    } else if (state === "playing" && runIsFirstFlight && world.time >= FIRST_FLIGHT_SECONDS) {
      completeFirstFlight();
    }
  }

  particles.update(dt);
  popups.update(dt);
  const flightLive = state === "playing" || state === "paused";
  patrolFlight.frame(dt, flightLive, state === "paused", effectiveEffects(settings) === "lite");

  renderer.render(world, particles, popups, {
    alpha: state === "playing" ? accumulator / FIXED_DT : 1,
    uiTime,
    shakeEnabled: settings.screenShake && (state === "playing" || state === "tutorial"),
    showHud: state === "playing" || state === "paused" || state === "tutorial",
    showShip:
      state !== "menu" && state !== "launching" && state !== "gate" && state !== "intro",
    bestScore,
    daily:
      state === "launching"
        ? pendingDaily
        : (state === "playing" || state === "paused") && runIsDaily,
    tutorial: state === "launching" && pendingFirstFlight,
    unranked:
      state === "launching"
        ? pendingUnranked
        : (state === "playing" || state === "paused") && runIsUnranked,
    touch: state === "playing" || state === "tutorial" ? input.getTouchView() : null,
    fx,
    flags: clientFlagsSnapshot(PREVIEW_FLAGS),
    effects: effectiveEffects(settings),
    pace: pace.snapshot(world),
    cosmetics: currentCosmetics(),
    overlay: flightLive ? patrolFlight.overlay(state === "playing" ? accumulator / FIXED_DT : 1, uiTime) : null,
  });

  requestAnimationFrame(frame);
}

// debug/testing hook (used by automated playtests) — dev builds only, so the
// public daily site doesn't ship a ready-made cheat/automation surface
if (import.meta.env.DEV) Object.defineProperty(window, "__orion", {
  value: {
    get world() {
      return world;
    },
    get state() {
      return state;
    },
    get audio() {
      return audio;
    },
    /** The Daily flight controller (its FOCUS count feeds the result). */
    get patrolFlight() {
      return patrolFlight;
    },
    /** Advance the simulation manually (rAF is throttled in headless tests). */
    step(seconds: number, override?: { turn?: number; thrust?: number }) {
      if (state !== "playing") return;
      const steps = Math.round(seconds / FIXED_DT);
      for (let i = 0; i < steps && world.phase !== "dead"; i++) {
        const sample = input.sample();
        patrolFlight.tick(
          world,
          {
            turn: override?.turn ?? sample.turn,
            thrust: override?.thrust ?? sample.thrust,
            heading: override ? null : sample.heading,
            moveVector: override ? null : sample.moveVector,
            inertia: sample.inertia,
            cruiseSpeed: sample.cruiseSpeed,
          },
          FIXED_DT,
        );
        drainEvents(world);
        patrolFlight.drain();
      }
      if (world.phase === "dead") onGameOver();
    },
  },
});

// --- boot: tap-to-enter gate → epic intro → menu ---

/** The gate tap doubles as the audio unlock, so the intro can roar. */
function enterFromGate(): void {
  if (state !== "gate") return;
  audio.unlock();
  // daily-only site: skip the 5s cinematic — a daily habit wants zero friction
  if (DAILY_ONLY) {
    state = "menu";
    audio.playTrack("menu");
    showMenu();
    return;
  }
  audio.intro(INTRO_SECONDS, INTRO_HIT_AT);
  state = "intro";
  fx = { kind: "intro", t: 0 };
}

function endIntro(): void {
  fx = null;
  state = "menu";
  audio.stopIntro(); // cut the scheduled riser/braam if the player skipped early
  audio.playTrack("menu");
  showMenu();
}

/**
 * Skip the death ceremony: after a short beat, any tap/key fast-forwards the
 * explosion + veil so the results (and the retry button) arrive instantly.
 */
function skipDeathCinematic(): void {
  if (state === "playing" && world.phase === "dying" && world.deathTimer >= DEATH_SKIP_AFTER) {
    world.deathTimer = DEATH_TO_GAMEOVER_SECONDS; // next tick flips to game over
  } else if (state === "gameover" && fx?.kind === "death" && !gameOverUiShown) {
    fx.t = Math.max(fx.t, deathUiAt());
  }
}

const apiInit = api.init();

/** How long the shell waits for flags before deciding (Swift's own fallback is 8 s of silence). */
const SHELL_FLAGS_WAIT_MS = 2500;
/** `shellForce=1` also needs the server-confirmed crew session, so it waits for /api/me too. */
const SHELL_FORCE_WAIT_MS = 4000;
let shellSignedOutPosted = false;
let shellAudioArmed = false;
let webAudioNeedsArm = false;
let webAudioArmed = false;
/** Raw challenge code parsed from arrival URL before api.init resolves fresh flags. */
const arrivalChallengeCode = parseChallengePath(location.pathname, location.search);
/**
 * A native sign-in the web asked for (showAuth in the shell): run its follow-up once, on the same screen
 * (a repaint by the page itself moves `screen` along). `answered`: signed in, the account is loading.
 */
interface NativeAuth {
  done: () => void;
  state: AppState;
  screen: Element | null;
  answered: boolean;
  /** The sign-in that answered. */
  signIn?: SignIn;
  /** Asked for to save this result. */
  run?: FinishedRun;
}
let pendingNativeAuth: NativeAuth | null = null;

/** A guest's score goes to the session that answered their sign-in, never to one the app put in its place since. */
function answerReplaced(auth: NativeAuth): boolean {
  return !!auth.run && !knownPilot(auth.run.pilot) && api.holdsSession && api.signIn !== auth.signIn;
}

/**
 * The account of a native sign-in has loaded, or could not be: go on where it was asked for. Settings has
 * closed by now, so the pilot may have gone to another screen or launched meanwhile.
 */
function settleNativeAuth(auth: NativeAuth): void {
  const here = pendingNativeAuth === auth && auth.state === state && auth.screen === ui.baseScreen();
  if (pendingNativeAuth === auth) pendingNativeAuth = null;
  if (!here) return refreshLobby();
  // a result says itself what is left to do when the session was refused
  if (shellSignedOutPosted && !auth.run) return shellRepaint();
  auth.done();
}

/** Repaint the lobby after a native change (tier, session) when nothing else is on screen. */
function shellRepaint(): void {
  if (!shellState.on || state !== "menu") return;
  const auth = pendingNativeAuth?.screen === ui.baseScreen() ? pendingNativeAuth : null;
  showMenu();
  if (auth) auth.screen = ui.baseScreen();
}

/**
 * Shell boot: wait for flags (bounded), decide once, tell Swift. `shellReady` lets Swift drop its
 * splash; `shellFallback` sends it to the 1.1 Home. A run in progress is never pulled back by a
 * later flag change: the decision is frozen until the next cold launch.
 */
async function bootShellHost(): Promise<void> {
  state = "menu"; // no tap-to-enter gate: Swift's splash covers the boot, audio arms on the first tap
  api.onSessionRejected = () => {
    if (shellSignedOutPosted) return;
    shellSignedOutPosted = true;
    postShell({ type: "signedOut" });
  };
  community.nativeAccountRoute = (section, onDone) => {
    if (!shellState.on) return false;
    pendingNativeAuth = onDone ? { done: onDone, state, screen: ui.baseScreen(), answered: false } : null;
    postShell({ type: "openSettings", section });
    return true;
  };
  window.addEventListener("orion-native-tier", (e) => {
    const gold = parseTierEvent(e);
    if (gold === null) return;
    setNativeGold(gold);
    shellRepaint();
    void api.refreshAccount().then(shellRepaint);
  });
  window.addEventListener("orion-native-session", (e) => {
    const signedIn = parseSessionEvent(e);
    if (signedIn === null) return;
    if (signedIn) shellSignedOutPosted = false;
    // a late expiry notice does not answer a sign-in still open; shellSettingsClosed ends that one
    const waiting = pendingNativeAuth;
    const pending = signedIn && !waiting?.answered ? waiting : null;
    if (pending) pending.answered = true;
    const adopted = api.adoptStoredSession(); // the session changes at once, its account comes later
    if (pending) pending.signIn = api.signIn;
    else if (pendingNativeAuth?.answered && answerReplaced(pendingNativeAuth)) pendingNativeAuth = null;
    void adopted.then(() => {
      applyCreatorAccess(api.clipInbox);
      if (pending) return settleNativeAuth(pending);
      shellRepaint();
      // The app brought a pilot back under a guest's result: its name form is for nobody now, so they are asked and
      // nothing is filed. Not over a sign-in asked for here, even one this session replaced, nor a name on its way.
      if (waiting || state !== "gameover") return;
      if (!finishedRun?.save && guestClaim?.from !== finishedRun) finishedRun?.signedIn?.();
    });
  });
  window.addEventListener("shellSettingsClosed", () => {
    if (!pendingNativeAuth?.answered) pendingNativeAuth = null;
  });
  try {
    if (shellForceRequested(location.search)) {
      await Promise.race([apiInit, new Promise<void>((r) => setTimeout(r, SHELL_FORCE_WAIT_MS))]);
      shellForced = shellForceAllowed(location.search, api);
    } else {
      await flagsReady(SHELL_FLAGS_WAIT_MS);
    }
    shellState = decideShell(true);
  } catch {
    shellState = { ...SHELL_OFF, reason: "load-error" };
  }
  syncLobbyFlags();
  postShell(shellState.on ? { type: "shellReady" } : { type: "shellFallback", reason: shellState.reason });
  if (shellState.on) showMenu();
}

function armLazyWebAudio(): void {
  if (!webAudioNeedsArm) return;
  if (!webAudioArmed) {
    webAudioArmed = true;
    audio.unlock();
    if (state === "menu") audio.playTrack("menu");
  } else if (state === "menu" && !audio.isMusicPlaying()) {
    // iOS Safari can reject HTMLAudioElement.play() on pointerdown/scroll;
    // retry cleanly on the next click/touchend while still on the lobby.
    audio.unlock();
    audio.resumeMusic();
  }
}

function enterSkippedGateLobby(): void {
  state = "menu";
  webAudioNeedsArm = true;
  showMenu();
}

if (!IS_NATIVE_PLAY) {
  if (PHONE_LANDING) ui.showPhoneLanding();
  else if (isShellHost()) void bootShellHost();
  else if (shouldSkipIntroGate(clientFlagsSnapshot(PREVIEW_FLAGS).funnel, DAILY_ONLY, false)) {
    enterSkippedGateLobby();
  } else {
    ui.showIntroGate(enterFromGate);
  }
}
/**
 * Whether Space or Enter on a result asks for another flight (from the Web branch, read off the QA
 * result). Not in the beat after the result changed under the keyboard (a form replaced by its rank,
 * the way back from sign-in): that key was meant for what was there before. Never over a score that
 * waits for its Retry, sign-in or a pilot's Save, wherever the focus is: only the buttons leave that one behind. With
 * focus left on the rank slot only Space flies, as the hint says, and only once nothing is left to
 * save or send there. Enter is the name form's own key.
 */
function resultTakesKey(e: KeyboardEvent): boolean {
  if (performance.now() - ui.keysMovedAt < INTRO_SKIP_AFTER * 1000) return false;
  const slot = document.getElementById("rank-line");
  const form = !!slot?.querySelector(".guest-save-row");
  // also a guest's score a pilot signed in since is asked to save: only its own Save files it. Nor while the
  // score is out (Scoring…, Saving…): a key from the login that sent it is not a new flight. The hint follows the same rule.
  if (rankSlotHolds(slot)) return false;
  if (!(e.target instanceof HTMLElement) || !e.target.closest(".rank-line")) return true;
  return e.code === "Space" && !form;
}
// keyboard players can enter with any key; any input after a short beat skips
window.addEventListener("keydown", (e) => {
  if (e.repeat) return;
  if (isTypingTarget(e.target, e.code)) return;
  armLazyWebAudio();
  if (state === "gate" && !PHONE_LANDING) {
    ui.clearScreens();
    enterFromGate();
  } else if (state === "intro" && fx && fx.t * INTRO_SECONDS > INTRO_SKIP_AFTER) {
    endIntro();
  } else if (state === "gameover" && gameOverUiShown && (e.code === "Space" || e.code === "Enter")) {
    if (community.isOpen || ui.hasPatrolComplete() || ui.modalOpen()) return;
    if (!resultTakesKey(e)) return;
    flyAgain(); // instant retry without reaching for the mouse
  } else {
    skipDeathCinematic();
  }
});
window.addEventListener("click", () => {
  audio.resume();
  armLazyWebAudio();
});
window.addEventListener("touchend", () => {
  audio.resume();
  armLazyWebAudio();
});
window.addEventListener("pointerdown", () => {
  audio.resume();
  armLazyWebAudio();
  if (isShellHost() && !shellAudioArmed) {
    shellAudioArmed = true;
    audio.unlock();
    if (state === "menu" && shellState.on) audio.playTrack("menu");
  }
  if (state === "intro" && fx && fx.t * INTRO_SECONDS > INTRO_SKIP_AFTER) endIntro();
  else skipDeathCinematic();
});

// Re-render the menu once the community server responds (session restore,
// server availability) so the community buttons appear/disappear correctly.
window.addEventListener("orion-open-gold-patrol-paywall", (e: Event) => {
  const raw = (e as CustomEvent<{ source?: unknown }>).detail?.source;
  openGoldPatrol(asPaywallSource(raw, "wingmates"));
});

// ui.challenge arrival (/c/<code> or /?c=<code>): stash the code for this session
// while keeping the arrival URL intact in the address bar so "Open in Safari"
// from in-app WebViews (TikTok/IG) preserves the challenge link. The raw code is
// captured at boot into `arrivalChallengeCode` before api.init resolves fresh
// flags, fixing the cold-start race when cached flags do not yet have ui.challenge ON.
function captureChallengeArrival(): void {
  if (!challengeAllowed()) return;
  const arrival = arrivalChallengeCode ?? parseChallengePath(location.pathname, location.search);
  if (!arrival) return;
  storeChallengeContext(sessionStorage, arrival);
}
captureChallengeArrival();

void apiInit.then(async () => {
  applyCreatorAccess(api.clipInbox);
  captureChallengeArrival();
  void loadChallengeTarget();
  const billingReturn = new URLSearchParams(location.search).get("billing");
  if (billingReturn === "success" || billingReturn === "cancel") {
    const clean = new URL(location.href);
    clean.searchParams.delete("billing");
    history.replaceState({}, "", `${clean.pathname}${clean.search}${clean.hash}`);
    if (billingReturn === "success") {
      if (api.stripeBilling) {
        try {
          await api.syncStripeBilling();
        } catch {
          /* refreshAccount still runs */
        }
      }
      await api.refreshAccount();
      ui.toast(
        isGoldPatrol()
          ? "Gold Patrol active. Welcome aboard, pilot."
          : "Checkout complete. Your Gold Patrol status will update shortly.",
      );
    }
  }
  if (IS_NATIVE_PLAY) {
    const training = NATIVE_PLAY === "training";
    // The app names a date only for a past patrol or a crew rehearsal. One that is today's was a
    // rehearsal when it was tapped, and midnight passed as this page opened: never a ranked launch.
    if (NATIVE_PATROL_DATE && (!NATIVE_ARCHIVE || (NATIVE_PATROL_DATE > patrolDateStr() && !api.clipInbox))) {
      postNativeLeave();
      return;
    }
    beginLaunch(!training, "classic", training, parseNativeUnranked(location.search));
    return;
  }
  if (PHONE_LANDING) return;
  // one failed profile request must not leave the lobby without the pilot's attempts and practice
  if (DAILY_ONLY && api.accountPending) {
    void api.confirmAccount().then((known) => {
      if (!known) return;
      applyCreatorAccess(api.clipInbox);
      refreshLobby();
    });
  }
  if (
    state === "gate" &&
    !isShellHost() &&
    shouldSkipIntroGate(clientFlagsSnapshot(PREVIEW_FLAGS).funnel, DAILY_ONLY, false)
  ) {
    enterSkippedGateLobby();
    return;
  }
  if (state === "menu") repaintMenu();
});
if (!IS_NATIVE_PLAY) void bootNativeShell();

// traffic beacon: who's arriving, from where (admin dashboard only)
if (!isAppBinary()) api.logVisit(DAILY_ONLY ? "daily" : "fullgame", guessCountry());

requestAnimationFrame(frame);
