import "./style.css";
import "./styles/result.css"; // result v2 + death-moment slide (ui.result)
import "./styles/pilot.css"; // pilot dossier (lobby v3 PILOT tab)
import "./styles/lobby.css"; // lobby v3 + tab bar (ui.lobby)
import "./styles/briefing.css"; // mission briefing (ui.lobby.briefing)
import "./styles/orders.css"; // orders panel, result block, ladder, board chips (orders)
import { Api, ApiError, DAILY_CAP_REASON, isDailyCap, scoreFailure, SUPERSEDED, type BoardMode, type DailyHistoryEntry, type PaywallSource, type PaywallStep, type SubmitResult, type UserInfo } from "./api";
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
import { createWorld, resizeWorld, tick, DEATH_TO_GAMEOVER_SECONDS } from "./gameState";
import { closestCallLabel } from "./highlights";
import {
  appFlags,
  clientFlagsSnapshot,
  dailyFairnessParamsFor,
  flagsLoaded,
  flagsNeedWait,
  flagsReady,
  onFlagsChange,
  overlayEntryOn,
  parsePreviewFlags,
  resolveRunRules,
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
  loadMintedUrl,
  paceTargetFor,
  parseChallengePath,
  saveMintedUrl,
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
import { Input, isControlTarget, isTypingTarget } from "./input";
import { sanitizePinnedRow } from "./nickname";
import { patrolDateStr } from "./patrolDate";
import { clamp01, hashString, setRunSeed } from "./math";
import { medalForScore, medalThresholdsFor, nextMedalHint } from "./medals";
import { goalLine, guestRankLine } from "./gameOverGoal";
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
  bumpRunCount,
  saveBestScore,
  saveBestTime,
  saveControlPrefs,
  saveKeyBindings,
  saveSettings,
  consumePatrolCompletePopup,
  dailyAttemptsLeft,
  dailyBestScoreToday,
  dailySpendAttempt,
  dailySpendSent,
  dayTakesResult,
  firstFlightHint,
  loadDailyAttempts,
  loadDailyHistory,
  markFirstFlightDone,
  noteDailyFlown,
  recordDailyFiling,
  recordDailyRefusal,
  recordDailyResult,
  refundDailyAttempt,
  setDayWriter,
  shouldStartFirstFlight,
  takeDailySpend,
  useDailyAttempt,
  DAILY_FREE_DEATH_SECONDS,
  DAILY_MAX_ATTEMPTS,
  DEFAULT_KEYBINDS,
  FIRST_FLIGHT_SECONDS,
  formatKeyCode,
  type BooleanSetting,
  type DailySpend,
  type DailyDayLog,
  type KeyBindings,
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
import { deriveGameOverRank, Ui, type CalendarCell, type GuestSaveForm, type MenuCommunity, type PatrolCalendarMonth } from "./ui";
import type { DailyLobbyInfo } from "./ui";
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
/** The sign-in (Api.session) that picked it. Set and cleared with the date. */
let webArchivePilot: number | null = null;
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
  webArchivePilot = date ? api.session : null;
}

/** False once the past patrol waiting to launch is no longer this pilot's to fly. */
function webArchiveAllowed(): boolean {
  return !webArchiveDate || (webArchivePilot === api.session && archiveGold());
}

/** Active `daily.fairness` params for today's live patrol, or null when off. */
function todayFairness(): DailyFairnessParams | null {
  return dailyFairnessParamsFor(patrolDateStr(), PREVIEW_FLAGS);
}

/** Ranked daily attempt cap for today's live patrol (default 3, clamped [3, 10]). */
function rankedDailyCap(): number {
  const f = todayFairness();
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
    dailyAttemptsLeft(rankedDailyCap()) <= 0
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

/** `wanted`: false once the asker is gone. Its reply then goes nowhere and counts as no outcome. */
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
    const session = api.session;
    // a launch keeps the paywall attached while it fades
    const inFront = (): boolean => !!screen && ui.paywallScreen === screen && state !== "launching";
    const wanted = (): boolean => inFront() && api.session === session;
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

/** Past Daily file in play (native `?date=` or website calendar). Not today. */
function archivePatrolDate(): string | null {
  const d = NATIVE_PATROL_DATE ?? webArchiveDate;
  if (!d || d === patrolDateStr()) return null;
  return d;
}

function isArchiveRun(): boolean {
  return NATIVE_ARCHIVE || archivePatrolDate() !== null;
}

// --- Challenge links (ui.challenge). Presentation and counters only: nothing here
// touches the run, the attempt budget, scoring or any submit. With the switch off
// (no row) every function below returns null/false early, so boot, lobby, run,
// result and share are unchanged. See src/challenge.ts for the models and copy. ---

/** The resolved link the pilot arrived on (null: none, off, self or dropped). */
let challengeTarget: ChallengeTarget | null = null;
let mintInFlight: Promise<void> | null = null;
let mintTriedDate = "";
/** How long the result-screen send-back button waits for the mint before falling back to the plain share. */
const MINT_HOLD_MAX_MS = 3000;
let lastChallengeScore = 0;

function challengeParams(): ChallengeParams | null {
  return clientFlagsSnapshot(PREVIEW_FLAGS).challenge;
}

/** Web daily only: never native, /fullgame, preview, archive or training. */
function challengeAllowed(): boolean {
  return DAILY_ONLY && !isAppBinary() && !PREVIEW_ACTIVE && !isArchiveRun() && challengeParams() !== null;
}

/** The target, unless the patrol rolled over since it resolved (a live target is only comparable on its own day). */
function activeChallengeTarget(): ChallengeTarget | null {
  const t = challengeTarget;
  if (!t || !challengeAllowed()) return null;
  if (t.status === "live" && t.patrolDate !== patrolDateStr()) return null;
  return t;
}

function fireChallengeEvent(code: string, step: ChallengeStep): void {
  try {
    const store = eventStoreScope(step) === "session" ? sessionStorage : localStorage;
    if (claimEvent(store, step, code)) api.challengeEvent(code, step);
  } catch {
    /* storage blocked: counters are vanity */
  }
}

/** Resolve the stashed arrival code. Silent on any failure: the pilot just sees the normal lobby. */
async function loadChallengeTarget(): Promise<void> {
  if (!challengeAllowed()) return;
  const code = loadChallengeContext(sessionStorage);
  if (!code) return;
  let t: ChallengeTarget | null = null;
  try {
    t = targetFromResolve(code, await api.resolveChallenge(code));
  } catch {
    return;
  }
  if (!t || t.self) return;
  challengeTarget = t;
  fireChallengeEvent(code, "opened");
  if (loadRunCount() === 0) fireChallengeEvent(code, "opened_new");
  repaintMenu();
}

/** Re-read the challenger's best after a run, so a retry sees a newer score. Never blocks. */
function refreshChallengeTarget(): void {
  const t = challengeTarget;
  if (!t || t.status !== "live" || !challengeAllowed()) return;
  void api
    .resolveChallenge(t.code)
    .then((r) => {
      const n = targetFromResolve(t.code, r);
      if (n && !n.self && challengeTarget === t) challengeTarget = n;
    })
    .catch(() => {});
}

function currentChallengeBanner(): BannerModel | null {
  const t = activeChallengeTarget();
  if (!t) return null;
  return bannerModel(t, {
    params: challengeParams(),
    attemptsLeft: unlimitedDailyRuns() ? null : dailyAttemptsLeft(rankedDailyCap()),
    dayBest: loadDailyAttempts().best?.score ?? null,
  });
}

function challengeResultFor(runScore: number, unnamed: boolean): ChallengeResultModel | null {
  const t = activeChallengeTarget();
  if (!t) return null;
  return challengeResultModel(runScore, t, {
    params: challengeParams(),
    preview: PREVIEW_ACTIVE,
    archive: isArchiveRun(),
    unnamed,
  });
}

/**
 * Own link for today, minted in the background so a share never waits on the network.
 * Returns the in-flight (or new) request, which never rejects; `force` (after a score submit)
 * ignores the one-try-per-day guard so a failed lobby mint does not block the retry.
 */
function prefetchChallengeMint(force = false): Promise<void> {
  if (mintInFlight) return mintInFlight;
  const today = patrolDateStr();
  if (
    !shouldMint({
      allowed: challengeAllowed(),
      signedIn: api.signedIn,
      params: challengeParams(),
      today,
      triedDate: mintTriedDate,
      cachedUrl: loadMintedUrl(sessionStorage, today),
      hasDayBest: !!loadDailyAttempts().best,
      force,
    })
  ) {
    return Promise.resolve();
  }
  mintTriedDate = today;
  const p: Promise<void> = api
    .mintChallenge()
    .then((r) => {
      if (r.active && r.url && r.patrolDate === today) saveMintedUrl(sessionStorage, today, r.url);
    })
    .catch(() => {})
    .finally(() => {
      if (mintInFlight === p) mintInFlight = null;
    });
  mintInFlight = p;
  return p;
}

/** Extra share fields for this share, or {} (switch off, no cached link, or not a challenge context). */
function challengeShareExtras(runScore: number | null): { challengeUrl?: string; versus?: ShareStats["versus"] } {
  if (!challengeAllowed()) return {};
  const params = challengeParams();
  const url = loadMintedUrl(sessionStorage, patrolDateStr());
  if (!url || params?.mint !== true) return {};
  const t = activeChallengeTarget();
  const v =
    runScore !== null && state === "gameover" && params?.challengeBack === true
      ? versusFor(runScore, t, params)
      : null;
  return t && v ? { challengeUrl: url, versus: { callsign: v.callsign, delta: v.gap, targetScore: t.score } } : { challengeUrl: url };
}

/** Counters for a share that went out carrying a challenge link. */
function noteChallengeShared(url: string | undefined): void {
  if (!url) return;
  fireChallengeEvent(url.slice(-7).toUpperCase(), "shared");
  const t = activeChallengeTarget() ?? challengeTarget;
  if (t) fireChallengeEvent(t.code, "back");
}

/** Ranked daily launch is blocked once rankedAttempts are spent (unless unlimitedDailyRuns). */
function dailyLaunchBlocked(): boolean {
  return (
    DAILY_ONLY &&
    !PREVIEW_ACTIVE &&
    !isArchiveRun() &&
    dailyAttemptsLeft(rankedDailyCap()) <= 0 &&
    !unlimitedDailyRuns()
  );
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

/** Whether a preview is on at this moment. PREVIEW_ACTIVE only learns of an expiry when refreshed. */
function previewOnNow(): boolean {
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
  PREVIEW_ACTIVE = previewOnNow();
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
  if (reason !== "sign-out" && mutatorIds(before) !== mutatorIds(after)) repaintMenu();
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

/** Patrol date label for preview/rehearsal / archive runs (today's PT date otherwise). */
function currentPatrolDateStr(): string {
  return NATIVE_PATROL_DATE ?? webArchiveDate ?? PREVIEW_REHEARSAL_DATE ?? patrolDateStr();
}

/** UTC date whose shared daily script preview/rehearsal runs use (today otherwise). */
function previewDailyDate(): Date {
  return PREVIEW_DAY ?? new Date();
}

/** Today's Daily Mutator(s): date-hash pick, preview override, or rehearsed day. */
function todaysMutators(): Mutator[] {
  if (PREVIEW_MUTATORS.length > 0) return PREVIEW_MUTATORS;
  if (PREVIEW_ACTIVE && PREVIEW_DAY) return getMutatorsForDate(PREVIEW_DAY);
  if (NATIVE_PATROL_DATE) return getMutatorsForDateStr(NATIVE_PATROL_DATE);
  if (webArchiveDate) return getMutatorsForDateStr(webArchiveDate);
  return getMutatorsForDateStr(patrolDateStr());
}

const canvas = document.getElementById("game") as HTMLCanvasElement;
const renderer = new Renderer(canvas);
const input = new Input(canvas);
const audio = new AudioSystem();
const particles = new Particles();
const popups = new Popups();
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
/** Combined daily board (bots included), cached from the lobby fetch. */
let cachedCombinedDaily: { callsign: string; score: number }[] | null = null;
/** Patrol date of `cachedCombinedDaily`: a tab left open over midnight holds yesterday's board. */
let cachedCombinedDate: string | null = null;
/** Daily death inside the free-death window: the attempt was returned. */
let runRefunded = false;
/** Server-signed run token requested asynchronously on run launch (never blocks start). */
let activeRunToken: string | null = null;
let activeRunTokenSeq = 0;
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
/** Share card data for a daily run. */
interface RunShare {
  score: number;
  time: number;
  maxMultiplier: number;
  rank: number | null;
  attempt: number;
  mutatorNames?: string[];
  medal?: import("./medals").MedalTier | null;
  preview?: boolean;
  trace?: TracePath;
  kills?: number;
  grazes?: number;
  causeLabel?: string;
}
/** Share card for the daily run that just ended (rank fills in on submit). */
let lastRunShare: RunShare | null = null;

/**
 * The server refuses anything shorter (server/validate.mjs). Compared with the exact time
 * sent: 180 ticks add up to just under three seconds, whatever the result rounds it to.
 */
const MIN_FILED_SECONDS = 3;

/**
 * Where a finished flight stands with the leaderboard.
 * open: a guest's flight waiting for a name or a signed-in pilot's OK. claiming: its signup is
 * out. sending: its score is out. retry: proven not stored, may be sent again. unsure: may or
 * may not be stored, never sent again. The others are final.
 */
type SaveState =
  | "none" | "open" | "claiming" | "sending" | "retry" | "saved" | "unsure" | "refused" | "closed" | "elsewhere";

/** A finished flight, frozen at its result. Late replies act on this, never on the live world. */
interface FinishedRun {
  /** Exactly what is filed for it. */
  run: Parameters<Api["submitScore"]>[0];
  score: number;
  /**
   * Patrol date of the board it is filed on: the launch date, except for a flight that files
   * itself undated, which takes the date of its latest send (see dateSend).
   */
  day: string;
  daily: boolean;
  refunded: boolean;
  archive: boolean;
  share: RunShare | null;
  view: Parameters<Ui["showGameOver"]>[0];
  thresholds: import("./medals").MedalThresholds | undefined;
  /** The one pilot it may be filed for: who flew it, or whom the guest chose. */
  pilot: UserInfo | null;
  /** Local day's owner when a signed-in pilot flew it (survives a callsign change). */
  dayOwner: string | undefined;
  /** The ranked attempt it spent; null when it spent none or had it handed back. */
  spend: DailySpend | null;
  /** Sign-in (Api.session) its latest send left under. */
  session: number;
  /** The server refused it because the day's ranked attempts were already filed. */
  overCap: boolean;
  /** Then: its pilot's best of that day without it. */
  refusedBest: number;
  save: SaveState;
  saveError: string;
  form: GuestSaveForm | null;
  typedName: string;
  provisional: string | null;
}
/** The flight whose result is up; null once the pilot launches or leaves. */
let finishedRun: FinishedRun | null = null;
/** Today's counted flights not confirmed on the board: a rank reply must not land on one of them. */
const unfiledToday = new Set<FinishedRun>();
/** The one guest signup in progress, kept across results. `wanted` turns false when the pilot leaves for Base. */
let guestClaim: { name: string; wanted: boolean } | null = null;
/** Patrol date and session at launch, for the flight in progress. */
let runDay = "";
let runPilot: { held: boolean; callsign: string | null; session: number } = { held: false, callsign: null, session: -1 };
/** Patrol date of a flight on today's board, ranked or practice. Null for a past patrol, a preview and every free mode. */
let runLiveDay: string | null = null;
/** The ranked attempt the flight in progress spent, if any. */
let runSpend: DailySpend | null = null;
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
setDayWriter(() => ({
  device: api.ownsDevice,
  // a guest's flight stays with whoever signs up, or in, during it
  samePilot: !runPilot.held || runPilot.session === api.session || flownByCurrentPilot(),
  callsign: runPilot.callsign,
}));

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

type TiltEnableResult = "ok" | "denied" | "no-data";

/** Permission + sensor warm-up + neutral capture. Non-"ok" = fall back to stick. */
async function enableTilt(): Promise<TiltEnableResult> {
  if (!TiltControl.supported()) return "denied";
  if (!(await input.tilt.requestPermission())) return "denied";
  input.tilt.start();
  // the first sensor reading can lag the permission grant by a few frames
  let neutral = input.tilt.calibrate();
  for (let i = 0; i < 20 && !neutral; i++) {
    await new Promise((r) => setTimeout(r, 50));
    neutral = input.tilt.calibrate();
  }
  if (!neutral) return "no-data";
  controls.mode = "tilt";
  controls.tiltNeutral = neutral;
  input.controlMode = "tilt";
  saveControlPrefs(controls);
  return "ok";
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
  controls.mode = "stick";
  input.controlMode = "stick";
  input.tilt.stop();
  saveControlPrefs(controls);
}

/** The patrol a share names: the one its flight is ranked on, today's for a preview or the lobby. */
function sharedPatrolNumber(f: FinishedRun | null): number {
  return f && !runIsPreview ? dailyNumber(new Date(`${f.day}T12:00:00Z`)) : dailyNumber();
}

/**
 * Share the finished run (game over) or today's best (lobby). `format` picks the
 * square card or the 1080x1920 story; WS-S draws the story, until then both
 * render the square card.
 */
function shareCurrent(format: ShareFormat): Promise<ShareOutcome> {
  // a profile that landed under this result may have moved its flight to another pilot's day
  if (state === "gameover" && finishedRun?.spend?.moved) refreshShareAttempt(finishedRun);
  // game over shares the run that just ended; the lobby shares today's best
  const source =
    state === "gameover" && lastRunShare ? lastRunShare : loadDailyAttempts().best;
  if (!source) return Promise.resolve("failed" as const);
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
        ? medalForScore(dailyBestScoreToday(), medalThresholdsFor(mutatorsToday, currentPatrolDateStr(), PREVIEW_FLAGS))
        : undefined;
  // ui.challenge: {} unless the switch is on and the pilot's own link is already cached
  // a score the board refused beats nobody on it
  const extras = challengeShareExtras(
    state === "gameover" && lastRunShare && !finishedRun?.overCap ? lastRunShare.score : null,
  );
  // a result left up past midnight still shares the patrol it is ranked on
  const own = state === "gameover" && finishedRun?.run.daily && !runIsPreview ? finishedRun : null;
  return sharePatrol(
    {
      dayNumber: sharedPatrolNumber(own),
      ...source,
      // the card reads "#N today"
      rank: own && patrolClosed(own) ? null : source.rank,
      maxAttempts: rankedDailyCap(),
      mutatorNames: sourceMutatorNames ?? todaysMutatorNames,
      medal,
      preview: state === "gameover" && lastRunShare ? lastRunShare.preview : PREVIEW_ACTIVE,
      callsign: api.user?.callsign || undefined,
      resultParams: clientFlagsSnapshot(PREVIEW_FLAGS).result,
      ...extras,
    },
    isTouchDevice(),
    format,
  ).then((outcome) => {
    if (outcome !== "failed") noteChallengeShared(extras.challengeUrl);
    return outcome;
  });
}

const ui = new Ui(settings, {
  onPlay: (gameMode) => beginLaunch(false, gameMode),
  onDaily: (preview) => beginLaunch(true, "classic", false, false, null, preview),
  onLaunchUnranked: () => beginLaunch(true, "classic", false, true),
  onResume: resume,
  // restarts keep the mode chosen at launch (no picker friction) and use the
  // quick warp — the "one more go" loop stays under ~1.5s
  onRestart: flyAgain,
  canRestart: () => restartAllowed(),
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
      const r = await enableTilt();
      if (r !== "ok") failTiltToStick(r);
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
  onUnlockGoldPatrol: (source) => {
    // an offer the calendar drew for an earlier sign-in or tier: the next frame redraws it
    if (source === "calendar_unlock" && !calendarCurrent()) return;
    openGoldPatrol(source ?? "lobby_upsell");
  },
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
/** The flight that candidate is about. */
let reviewRun: FinishedRun | null = null;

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
    syncLobbyPilot();
    queueMicrotask(readLobbyForNewPilot); // once the form took its own next step, often the menu
    if (isShellHost() && api.user) shellSignedOutPosted = false;
    if (isShellHost()) exportNativeSession();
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
  const attempts = loadDailyAttempts();
  const mutatorsToday = todaysMutators();
  const cap = rankedDailyCap();
  const lobbyDate = PREVIEW_REHEARSAL_DATE ?? patrolDateStr();
  const gold = isGoldPatrol();
  return {
    dayNumber: dailyNumber(PREVIEW_REHEARSAL_DATE ? previewDailyDate() : undefined),
    attemptsLeft: Math.max(0, cap - attempts.used),
    maxAttempts: cap,
    best: attempts.best,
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
let lobbyPilot = api.session;
/** The last sign-in the lobby's reads went out for. */
let lobbyReadFor: number | null = null;

/**
 * Bring what the menu kept in line with the account: the same one once its profile loads, or
 * another. Repainted in place if a menu is in front, never over a launch, a flight or a result.
 */
function syncLobbyPilot(paint = menuFront && !briefingOpen): void {
  const switched = lobbyPilot !== api.session;
  lobbyPilot = api.session;
  if (DAILY_ONLY) ui.refreshLobbyPilot(dailyLobbyInfo(), switched, paint);
  else ui.refreshMenu(menuCommunity(), paint);
}

/** The lobby's own reads. `extra`: in the background, for a sign-in no menu was painted for or a tab. */
function readLobby(extra = false): void {
  if (api.online) lobbyReadFor = api.session;
  fillDailyBoard(extra);
  fillLobbyWeek(extra);
}

function readLobbyForNewPilot(): void {
  if (!DAILY_ONLY || !menuFront || briefingOpen || community.isOpen || lobbyReadFor === api.session) return;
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

/** The result is gone: late replies may finish its save but no longer adopt a pilot or paint. */
function leaveResult(): void {
  finishedRun = null;
  if (guestClaim) guestClaim.wanted = false;
}

/** Handed straight to buttons as their handler, so it takes no option: a click would pass its event as one. */
function showMenu(): void {
  openMenu(false);
}

/**
 * Repaint the menu for a reply nobody pressed for. The briefing stays: painted over, it would never
 * be answered, with its keys still armed. Its Back paints the menu with whatever came meanwhile.
 */
function repaintMenu(): void {
  if (state === "menu" && !briefingOpen) showMenu();
}

/** `extra`: from the Patrol tab, over a lobby already read. A lost refresh keeps its data and the launch. */
function openMenu(extra: boolean): void {
  leaveResult();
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
    ui.setChallengeBanner(currentChallengeBanner());
    prefetchChallengeMint();
    ui.showDailyLobby(dailyLobbyInfo());
    readLobby(extra);
    maybeShowPatrolComplete(false);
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
          : "no patrols flown yet today. Be the first!",
      );
    })
    .catch(() => {});
}

/**
 * Fill the daily-only lobby's inline leaderboard: one ranking merging every
 * device. The UI shows the top 10 by default; the full board is kept client-
 * side for search. The viewer's row is pinned below when their rank is outside
 * the top 10 (no pin if anonymous or no daily run today). A reply asked for by
 * an earlier sign-in only feeds the public cache: its `me` is someone else.
 */
function fillDailyBoard(extra = false): void {
  if (!api.online) return;
  const asked = api.session;
  void api
    .dailyLeaderboardCombined(200, extra)
    .then((d) => {
      cachedCombinedDaily = d.entries.map((e) => ({ callsign: e.callsign, score: e.best }));
      cachedCombinedDate = d.date;
      if (api.session !== asked) return;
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
      if (api.session === asked) ui.setDailyBoard(null, extra);
    });
}

function fillLobbyWeek(extra = false): void {
  if (!api.signedIn || !api.online) return;
  const asked = api.session;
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
        if (api.session !== asked) return; // another pilot's week by now
        all.push(...r.entries);
        ui.setLobbyWeekServer(all);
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
/**
 * What the server said to one sign-in (Api.session). `days`: entries by date, never evicted (a few
 * dozen small rows at most) so flipping back to a month is instant. `months`: where each "YYYY-MM"
 * read stands, so one is never out twice and a month with zero entries is not asked for again.
 */
type CalendarServer = { session: number; days: Map<string, DailyHistoryEntry>; months: Map<string, "pending" | "fetched" | "failed"> };
let calendarServerHeld: CalendarServer | null = null;
/** The calendar drawn last, with what it showed of the account. Forgotten once its screen is gone. */
let calendarDrawn: { screen: HTMLElement; view: string } | null = null;

/** The rows of the sign-in held now: another pilot's are dropped before anyone reads them. */
function calendarServer(): CalendarServer {
  if (calendarServerHeld?.session !== api.session) {
    calendarServerHeld = { session: api.session, days: new Map(), months: new Map() };
  }
  return calendarServerHeld!;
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
  if (api.hasSession && !api.profileReady && !api.profileLoading) void api.refreshAccount();
  renderPatrolCalendar(true);
}

function calendarHandlers(): {
  onBack: () => void;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  onPlayDay: (date: string) => void;
} {
  const session = api.session;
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
      if (api.session === session) playArchiveDay(date); // else the next frame redraws it
    },
  };
}

/** Gold Patrol / admin: fly a past Daily from the website calendar. Free cannot. */
function playArchiveDay(date: string): void {
  const today = patrolDateStr();
  if (date > today) return;
  if (date === today) {
    beginLaunch(true);
    return;
  }
  if (!archiveGold()) {
    if (goldOfferAvailable() && !profileUnproven()) openGoldPatrol("archive_day");
    return;
  }
  beginLaunch(true, "classic", false, false, date);
}

/** A sign-in is held and its own profile has not landed: no tier to show, neither Gold nor free. */
function profileUnproven(): boolean {
  return api.hasSession && !api.profileReady;
}

/**
 * What the calendar shows of the account right now. `loading` and `unavailable` follow the visible
 * month for a named pilot, whatever their profile does, and the profile read for a token without one.
 */
function calendarAccount() {
  const read = calendarMonth ? calendarServer().months.get(monthKeyStr(calendarMonth)) : undefined;
  return {
    session: api.session,
    gold: archiveGold(),
    neutral: profileUnproven() && !nativeGold(),
    loading: api.signedIn ? read === "pending" : api.profileLoading,
    unavailable: api.signedIn ? read === "failed" : api.hasSession && !api.profileLoading,
  };
}

/** Build one month's grid from whatever data is available right now (local
 * history is synchronous; server rows already fetched are layered in
 * immediately, everything else fills in once its read settles). `loading`
 * tells the UI that read is still in flight, so it doesn't look like a
 * clean "no server data". */
function buildCalendarMonth(key: MonthKey, account: ReturnType<typeof calendarAccount>): PatrolCalendarMonth {
  const { gold, neutral } = account;
  const { days } = calendarServer();
  const bounds = patrolCalendarBounds();
  const today = patrolDateStr();
  const epochDate =
    api.signedIn && api.joinedAt
      ? maxDateStr(DAILY_EPOCH_DATE, new Date(api.joinedAt).toISOString().slice(0, 10))
      : DAILY_EPOCH_DATE;
  const local = localDailyMap();
  const pad = leadingPadding(key.year, key.month);
  const total = daysInMonth(key.year, key.month);

  const showFutureCalendarDays = api.profileReady && (api.tier === "admin" || api.clipInbox);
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

  const attempts = loadDailyAttempts();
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
    attemptsLeft: Math.max(0, rankedDailyCap() - attempts.used),
    unlimitedDaily: gold && unlimitedDailyRuns(),
    isPremiumOrAdmin: gold || neutral, // also what locks a past day and makes its card open the offer
    showFutureCalendarDays,
  };
}

/** Paint calendarMonth, asking the server for it if needed. `pressed`: the pilot opened or turned to it. */
function renderPatrolCalendar(pressed: boolean): void {
  if (!calendarMonth) return;
  readCalendarMonth(calendarMonth, pressed);
  const account = calendarAccount();
  const screen = ui.showPatrolCalendar(buildCalendarMonth(calendarMonth, account), calendarHandlers(), calendarFocusDate ?? undefined);
  calendarDrawn = { screen, view: Object.values(account).join() };
}

/**
 * One read per sign-in and month. Only a press asks again after a failure. A read nobody pressed
 * for is a background one: losing it does not count as offline (see `Api.request`).
 */
function readCalendarMonth(key: MonthKey, pressed: boolean): void {
  const server = calendarServer();
  const mKey = monthKeyStr(key);
  const read = server.months.get(mKey);
  if (!api.signedIn || !api.online || (read && !(pressed && read === "failed"))) return;
  server.months.set(mKey, "pending");
  const settle = (how: "fetched" | "failed", entries: DailyHistoryEntry[] = []): void => {
    if (api.session !== server.session) return; // another pilot's calendar by now
    for (const entry of entries) server.days.set(entry.date, entry);
    server.months.set(mKey, how);
    syncPatrolCalendar();
  };
  void api
    .dailyHistory(utcDateStr(key.year, key.month, 1), utcDateStr(key.year, key.month, daysInMonth(key.year, key.month)), !pressed)
    .then((r) => settle("fetched", [...r.entries]))
    .catch(() => settle("failed"));
}

/** The calendar in front still shows this account as it is. */
function calendarCurrent(): boolean {
  return calendarDrawn?.view === Object.values(calendarAccount()).join();
}

/**
 * Every redraw nobody pressed for comes through here: each frame, and when a month settles. Only
 * with the calendar itself in front. One covered by the briefing or a launch fade is left alone.
 */
function syncPatrolCalendar(): void {
  if (!calendarDrawn) return;
  if (!calendarDrawn.screen.isConnected) calendarDrawn = null;
  else if (state !== "launching" && !briefingOpen && !calendarCurrent() && !ui.hasPatrolComplete()) renderPatrolCalendar(false);
}

/** The latest launch asked for. One that waits (switches, tilt, the control picker) goes on only while it is this one. */
let launchRequest = 0;

/** Drop a launch still waiting, with its past patrol and its briefing. */
function cancelLaunch(): void {
  launchRequest += 1;
  setWebArchive(null);
  settleBriefed();
}

/**
 * Launch entry point: on touch devices with a motion sensor, first offer the
 * choice between the default touch stick and tilt mode.
 * Desktop has no sensor, so it goes straight in. `archive`: the past patrol picked, else none is flown.
 * `preview`: the button pressed said so, even if PREVIEW_ACTIVE was refreshed under it since.
 */
function beginLaunch(
  daily: boolean,
  gameMode: GameMode = "classic",
  training = false,
  unranked = false,
  archive: string | null = null,
  preview = false,
): void {
  ensureSessionRecording();
  if (state === "launching" || briefingOpen) return; // the open briefing answers for its own launch
  const request = ++launchRequest;
  setWebArchive(archive);
  if (daily && !training && !api.online) {
    setWebArchive(null); // a past patrol refused here must not become the next Daily
    ui.toast("Can't reach patrol command. Training Ground is open offline.");
    return;
  }
  const wantUnranked = unranked && daily && !training;
  if (wantUnranked && !unrankedDailyUnlocked()) {
    quitToMenu();
    return;
  }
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
  if (daily && !training && !wantUnranked && dailyLaunchBlocked()) {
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
    void flagsReady(1500).then(() => doLaunch(false, request));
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
    ui.showModeSelect(controls.mode, (mode) => {
      if (request !== launchRequest) return;
      controls.tiltPromptSeen = true;
      saveControlPrefs(controls);
      if (mode === "tilt") {
        void enableTilt().then((r) => {
          if (request !== launchRequest) return;
          if (r !== "ok") failTiltToStick(r); // permission denied -> fly with the stick
          doLaunch(false, request);
        });
      } else {
        setStickMode();
        doLaunch(false, request);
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
      void enableTilt().then((r) => {
        if (request !== launchRequest) return;
        if (r !== "ok") failTiltToStick(r);
        doLaunch(false, request);
      });
      return;
    }
    if (controls.mode !== "tilt") setStickMode();
  }
  doLaunch(false, request);
}

/** True while the mission briefing is up: launch handlers (Space, taps, retries) are ignored. */
let briefingOpen = false;

/** What the briefing of the launch under way showed, until that launch takes off or is dropped. */
let briefed: briefing.BriefingContext | null = null;

/**
 * The patrol to fly is no longer the one the briefing showed: its date or its conditions changed, or
 * a preview came and it would not count. A preview that ends is previewChoiceOver()'s to refuse.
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
  if (briefed && !briefingOutdated()) briefing.recordSeen(briefed);
  briefed = null;
}

/** Take an outdated briefing down, through its own Back. The next launch shows the patrol as it is now. */
function dropOutdatedBriefing(): void {
  if (briefingOpen && briefingOutdated()) briefing.cancelBriefing();
}

/**
 * Restart may replace the flight in progress: the same pilot, the same patrol and the same kind of
 * flight, with an attempt left if it needs one. Asked when Pause is drawn, at the press, after a
 * wait and at the end of the warp. Refused, the paused flight stays as it is.
 */
function restartAllowed(): boolean {
  if (!webArchiveAllowed()) return false;
  if (runIsTraining) return true; // First Flight and Training Ground are free
  // a preview that ended would come back ranked, a ranked flight under a new preview would come back free
  if (runIsDaily && runIsPreview !== previewOnNow()) return false;
  if (runLiveDay !== null) {
    if (runLiveDay !== patrolDateStr()) return false;
    // a guest who signed up in flight is still the one flying
    const signedUp = !runPilot.held && api.signedIn && api.isGuest;
    if (runPilot.session !== api.session && !flownByCurrentPilot() && !signedUp) return false;
  }
  return runIsUnranked ? unrankedDailyUnlocked() : !runIsDaily || !dailyLaunchBlocked();
}

/**
 * The free preview this launch was chosen as is gone, by its expiry or with its pilot: it would take
 * off ranked. The lobby then offers that flight, for another press.
 */
function previewChoiceOver(): boolean {
  return pendingPreview && !PREVIEW_ACTIVE;
}

/**
 * The launch under way may still fly: its past patrol is still its pilot's, a free preview is still
 * one, the patrol is the one its briefing showed, and a ranked Daily has an attempt left. Another tab
 * can spend the last one under the briefing or during the warp.
 */
function launchAllowed(): boolean {
  if (!webArchiveAllowed() || previewChoiceOver() || briefingOutdated()) return false;
  return !pendingDaily || pendingTraining || pendingUnranked || !dailyLaunchBlocked();
}

/** The warp in progress is a Restart from Pause: the paused world stays untouched until startRun. */
let warpKeepsPaused = false;

/** Fly again, by button or key. From its result, a past patrol is picked anew by whoever presses. */
function flyAgain(): void {
  if (state !== "launching" && finishedRun?.archive) setWebArchive(webArchiveDate);
  doLaunch(true);
}

/** `request`: the launch this goes on with after a wait. Left out, it is a new one. */
function doLaunch(quick = false, request?: number): void {
  if (state === "launching" || briefingOpen) return;
  if (request === undefined) {
    request = ++launchRequest;
    // a preview's result offers another preview, whoever is signed in by now
    const offered = PREVIEW_ACTIVE || (state === "gameover" && runIsDaily && runIsPreview);
    pendingPreview = pendingDaily && !pendingTraining && !pendingUnranked && offered;
  } else if (request !== launchRequest) return; // cancelled or replaced while it waited
  // An expired creator preview must not keep sandboxing the next real run.
  refreshPreviewActive();
  const restart = state === "paused";
  if (restart && !restartAllowed()) {
    ui.showPause(); // drawn again: Restart is off and no button keeps the focus
    return;
  }
  if (!restart && previewChoiceOver()) {
    quitToMenu();
    return;
  }
  // First launch of a session with stale or no switch rows: give the server a
  // moment (1.5 s max) so the run resolves today's rules, not yesterday's cache.
  if (flagsNeedWait()) {
    void flagsReady(1500).then(() => doLaunch(quick, request));
    return;
  }
  // Not from Pause: restartAllowed() above already answered for a Restart.
  if (!restart && !webArchiveAllowed()) {
    quitToMenu();
    return;
  }
  // daily-only retry path (Fly again / Space): the attempt budget still
  // rules, except for a preview run or an unlocked unranked practice replay.
  if (!restart && pendingUnranked && !unrankedDailyUnlocked()) {
    quitToMenu();
    return;
  }
  if (!restart && pendingDaily && !pendingUnranked && dailyLaunchBlocked()) {
    quitToMenu();
    return;
  }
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
      if (go && launchAllowed()) doLaunchAfterBriefing(quick);
      else quitToMenu();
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
  warpKeepsPaused = state === "paused";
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
  const lobbyInfo = dailyLobbyInfo();
  ui.refreshDailyLobby(lobbyInfo, false); // the hamburger rows lead back to the kept lobby: bring it up to date
  const attempts = loadDailyAttempts();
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
    todayBestScore: attempts.best?.score ?? null,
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

/** Seed for today's Daily Patrol: same patrol date label → same opening script. */
function dailySeed(): number {
  const dateStr =
    runIsDaily && PREVIEW_ACTIVE && PREVIEW_REHEARSAL_DATE
      ? PREVIEW_REHEARSAL_DATE
      : currentPatrolDateStr();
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
  pendingNativeAuth = null;
  finishedRun = null; // a pending guest claim stays: the pilot asked for it and only flew on
  runDay = currentPatrolDateStr();
  runPilot = { held: api.hasSession, callsign: api.user?.callsign ?? null, session: api.session };
  audio.unlock();
  // boards are per platform: phone tilt, phone touch stick, or desktop keys
  runMode = input.tiltActive ? "tilt" : isTouchDevice() ? "touch" : "desktop";
  runIsTraining = pendingTraining;
  runIsFirstFlight = pendingFirstFlight;
  runIsDaily = pendingDaily && !pendingTraining;
  runIsPreview = PREVIEW_ACTIVE;
  runIsUnranked = pendingUnranked && runIsDaily && !PREVIEW_ACTIVE && !isArchiveRun();
  runGameMode = runIsDaily || runIsTraining ? "classic" : pendingGameMode;
  // an attempt is spent the moment a ranked daily run starts (quitting mid-run
  // counts); preview and unranked practice runs never spend attempts
  if (DAILY_ONLY && runIsDaily && !PREVIEW_ACTIVE && !isArchiveRun() && !runIsUnranked) useDailyAttempt();
  runLiveDay = DAILY_ONLY && runIsDaily && !PREVIEW_ACTIVE && !isArchiveRun() ? patrolDateStr() : null;
  runSpend = takeDailySpend(api.hasSession ? api.session : null);
  runRefunded = false;
  activeRunToken = null;
  const tokenSeq = ++activeRunTokenSeq;
  if (!runIsTraining && !runIsFirstFlight && !runIsUnranked && !PREVIEW_ACTIVE && api.online) {
    void api.requestRunToken().then((tok) => {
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
    setActiveMutators(todaysMutators(), currentPatrolDateStr());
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
  const rules = resolveRunRules(currentPatrolDateStr(), {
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
  const runPatrolDate = currentPatrolDateStr();
  orders.onRunStart({
    patrolDate: runPatrolDate,
    daily: runIsDaily,
    today: runPatrolDate === patrolDateStr() && !isArchiveRun(),
    preview: PREVIEW_ACTIVE || world.rules.preview || runIsUnranked,
    training: runIsTraining,
    params: ordersParamsFor(runPatrolDate, PREVIEW_FLAGS),
  });
  // ui.challenge: the target is frozen here (no network mid-run). Absent unless the pilot
  // arrived on a live link with paceTarget on; then pace.ts pins the chip's second line to it.
  const runTarget =
    runIsDaily && !runIsFirstFlight && !runIsTraining && !runIsUnranked ? activeChallengeTarget() : null;
  const paceTarget = paceTargetFor(runTarget, challengeParams());
  pace.onRunStart({
    daily: runIsDaily,
    archive: isArchiveRun(),
    preview: PREVIEW_ACTIVE || world.rules.preview || runIsUnranked,
    online: api.online,
    fetchBoard: () => api.dailyLeaderboardCombined(100, true).then(toPaceRows),
    ...(paceTarget ? { target: paceTarget, firstFlight: runIsFirstFlight } : {}),
  });
  if (runTarget && runTarget.status === "live") fireChallengeEvent(runTarget.code, "flew");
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
    ui.showFirstFlightHud(() => skipFirstFlight(), {
      skippable: clientFlagsSnapshot(PREVIEW_FLAGS).funnel?.skippableFirstFlight === true,
    });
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
  ui.showTrainingEnd(DAILY_ONLY ? dailyAttemptsLeft(rankedDailyCap()) : 1, {
    firstFlight: true,
    onFlyPatrol: launchDailyAfterFirstFlight,
  });
}

/** Today's combined board, or null when it cannot be read. A background read: see `Api.request`. */
async function loadCombinedDailyBoard(): Promise<{ callsign: string; score: number }[] | null> {
  if (cachedCombinedDaily && cachedCombinedDate === patrolDateStr()) return cachedCombinedDaily;
  try {
    const d = await api.dailyLeaderboardCombined(200, true);
    cachedCombinedDaily = d.entries.map((e) => ({ callsign: e.callsign, score: e.best }));
    cachedCombinedDate = d.date;
    return cachedCombinedDaily;
  } catch {
    return null;
  }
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
  if (runIsFirstFlight && !pendingFirstFlight) {
    // a Skip still waiting stops there, and Restart flies First Flight again, not the patrol
    launchRequest += 1;
    pendingTraining = true;
    pendingFirstFlight = true;
  }
  audio.setThrustLevel(0);
  audio.pauseMusic();
  ui.showPause();
}

/** Shared with the app's play page. */
function resume(): void {
  if (state !== "paused") return;
  launchRequest += 1; // a Restart still waiting stops there; a past patrol's date and pilot stay
  state = "playing";
  ui.hideAll();
  if (runIsFirstFlight) {
    ui.showFirstFlightHud(() => skipFirstFlight(), {
      skippable: clientFlagsSnapshot(PREVIEW_FLAGS).funnel?.skippableFirstFlight === true,
    });
    ui.setTutorialHint(lastFirstFlightHint || firstFlightHint(world.time, isTouchDevice(), world.rules.overdrive !== null));
  }
  audio.resumeMusic();
}

function quitToMenu(): void {
  leaveResult();
  cancelLaunch();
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
    now: runIsPreview ? previewDailyDate() : undefined,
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
  // an archive flight dies free too, but spent none of today's attempts to hand back
  if (runRefunded && recordLocal && runSpend) {
    refundDailyAttempt(runSpend);
    runSpend = null;
  }
  if (recordLocal) bumpRunCount(); // new-pilot grace fades out with completed runs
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

async function emitNativePlayGameOver(medal: string | null, f: FinishedRun | null = null): Promise<void> {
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
  if (runIsDaily && lastRunShare && !runRefunded) {
    const stats = {
      dayNumber: sharedPatrolNumber(f),
      score: lastRunShare.score,
      time: lastRunShare.time,
      maxMultiplier: lastRunShare.maxMultiplier,
      rank: lastRunShare.rank,
      attempt: lastRunShare.attempt,
      mutatorNames: lastRunShare.mutatorNames,
      medal: lastRunShare.medal,
      preview: lastRunShare.preview,
      callsign: api.user?.callsign || undefined,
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
    callsign: api.user?.callsign ?? null,
    clipBase64,
    clipBasename: lastClipBasename,
    clipSidecar: lastClipSidecar ? JSON.stringify(lastClipSidecar) : null,
    clipExt: lastClipBlob ? clipExtension(lastClipBlob) : null,
  });
}

/** The result's parts that follow the signed-in account, re-read when a sign-in repaints it. */
function resultAccountView(): Pick<
  FinishedRun["view"],
  "attemptsLeft" | "canFlyUnranked" | "clipInbox" | "showGoldPatrolCta" | "showAnalyticsLink"
> {
  const gold = isGoldPatrol();
  const cappedDaily = DAILY_ONLY && runIsDaily;
  return {
    // a preview or past patrol's retry never draws from the real budget
    attemptsLeft:
      cappedDaily && !PREVIEW_ACTIVE && !isArchiveRun() && !runIsUnranked && !unlimitedDailyRuns()
        ? dailyAttemptsLeft(rankedDailyCap())
        : undefined,
    canFlyUnranked: unrankedDailyUnlocked(),
    clipInbox: api.clipInbox,
    showGoldPatrolCta: shouldShowGoldPatrolOnResult({
      isGold: gold,
      offerAvailable: IS_NATIVE_PLAY || goldOfferAvailable(),
      cappedDaily,
      isArchive: isArchiveRun(),
      dailyAttemptsUsed: loadDailyAttempts().used,
    }),
    showAnalyticsLink: (IS_NATIVE_PLAY || isShellHost()) && gold,
  };
}

/** Freeze the flight that just ended. The caller fills in its result view and share card. */
function freezeRun(): FinishedRun {
  return {
    run: {
      score: Math.floor(world.score),
      timeSurvived: world.time,
      kills: world.kills,
      maxMultiplier: world.maxMultiplier,
      mode: runMode,
      gameMode: runGameMode,
      platform: isTouchDevice() ? "touch" : "desktop",
      daily: (runIsDaily && !runRefunded) || undefined,
      dailyDate: runIsDaily ? (NATIVE_PATROL_DATE ?? webArchiveDate ?? undefined) : undefined,
      ruleset: rulesetStamp(world.rules),
      // Reporting only: which mutators this bundle flew (the admin day report
      // counts old-bundle runs on an overlay day). Never read for scoring.
      mutator: runIsDaily && getActiveMutators().length > 0 ? getActiveMutators().map((m) => m.id).join(",") : undefined,
      odHot: world.overdrive.hotCount,
      odFires: world.overdrive.fires,
      orderStats: orders.runStats() ?? undefined,
      runToken: activeRunToken ?? undefined,
      runIndex: Math.max(0, loadRunCount() - 1),
    },
    score: Math.floor(world.score),
    day: runDay,
    daily: runIsDaily,
    refunded: runRefunded,
    archive: isArchiveRun(),
    share: null,
    view: undefined as never,
    thresholds: undefined,
    pilot: null,
    dayOwner: undefined,
    spend: runSpend,
    session: -1,
    overCap: false,
    refusedBest: 0,
    save: "none",
    saveError: "",
    form: null,
    typedName: "",
    provisional: null,
  };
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
    ui.showTrainingEnd(DAILY_ONLY ? dailyAttemptsLeft(rankedDailyCap()) : 1, {
      firstFlight: runIsFirstFlight,
      onFlyPatrol: runIsFirstFlight ? launchDailyAfterFirstFlight : undefined,
      challengeLine: runIsFirstFlight ? firstFlightLine(activeChallengeTarget(), challengeParams()) : null,
    });
    if (IS_NATIVE_PLAY && !runIsFirstFlight) void emitNativePlayGameOver(null);
    return;
  }
  const finished = freezeRun();
  finishedRun = finished;
  if (flownByCurrentPilot()) dateSend(finished);
  // a guest's flight that ended after its patrol did: it keeps that patrol, out of today's record
  const closed = !runIsPreview && patrolClosed(finished);
  const cappedDaily = DAILY_ONLY && runIsDaily;
  // "today" is another patrol once the day closed, or a rehearsal came or went in flight
  const moved = closed || runIsPreview !== PREVIEW_ACTIVE;
  const mutatorsToday = !cappedDaily ? [] : moved ? getActiveMutators() : todaysMutators();
  const runPatrolDate = moved ? runDay : currentPatrolDateStr();
  // a refunded, preview, or unranked practice run never updates today's
  // best-of-day entry, medal record, or daily board submission.
  let dailyMedal: { tier: import("./medals").MedalTier | null; hint: string | null } | undefined;
  let resultThresholds: import("./medals").MedalThresholds | undefined;
  let runShare: RunShare | null = null;
  // False for a preview, a past or closed patrol, and a stored day that is another pilot's by now (signed
  // in from another tab, or by the app): then this flight has only its own numbers to go by.
  const onToday = !runIsPreview && !finished.archive && !closed && dayTakesResult(finished.spend);
  // best-of-day before this run lands, for the review prompt's "first medal / upgrade" test
  const dayBestBefore = cappedDaily && onToday && !runIsUnranked ? dailyBestScoreToday() : 0;
  if (cappedDaily && !runRefunded && !runIsUnranked) {
    const flown = { score: Math.floor(world.score), time: world.time, maxMultiplier: world.maxMultiplier };
    if (!closed) noteDailyFlown(finished.spend, flown);
    // remember the run for the share card (rank arrives with the submit)
    if (onToday) recordDailyResult({ ...flown, rank: null });
    // best-of-day medal (score): the real day's running best, or (preview, past
    // patrol) this run's own score against that patrol's thresholds.
    if (mutatorsToday.length > 0) {
      const thresholds = medalThresholdsFor(mutatorsToday, runPatrolDate, PREVIEW_FLAGS);
      resultThresholds = thresholds;
      const scoreNow = Math.floor(world.score);
      const bestScoreToday = onToday ? dailyBestScoreToday() : scoreNow;
      const medalTier = medalForScore(bestScoreToday, thresholds);
      dailyMedal = {
        tier: medalTier,
        // today's rivals and best of the day are no goal for a past patrol
        hint: finished.archive
          ? nextMedalHint(scoreNow, thresholds)
          : goalLine(scoreNow, thresholds, cachedCombinedDaily ?? [], bestScoreToday),
      };
      if (!medalTier && !finished.archive && !closed) {
        void loadCombinedDailyBoard().then((board) => {
          if (finishedRun !== finished) return;
          // a refusal may have taken this flight out of the day's best meanwhile
          const best = finished.overCap ? finished.refusedBest : bestScoreToday;
          ui.setGameOverGoalLine(goalLine(scoreNow, thresholds, board ?? [], best));
        });
      }
    }
    runShare = lastRunShare = {
      score: Math.floor(world.score),
      time: world.time,
      maxMultiplier: world.maxMultiplier,
      rank: null,
      // past midnight the day's count starts over; a patrol that closed, or a day that is someone
      // else's now, leaves the flight the number it launched with; a past patrol has none
      attempt: onToday
        ? Math.max(1, loadDailyAttempts().used)
        : finished.archive ? 0 : !runIsPreview && finished.spend ? dailySpendAttempt(finished.spend) : 1,
      mutatorNames: mutatorsToday.length > 0 ? mutatorsToday.map((m) => m.name) : undefined,
      medal: dailyMedal?.tier,
      preview: runIsPreview,
      trace: appendDeathPoint(traceToPath(world.shipTrack, world.clipArena, SHARE_TRACE_BOX), world.deathCause),
      kills: world.kills,
      grazes: world.grazes,
      causeLabel: world.deathCause ? causeText(world.deathCause) : undefined,
    };
  }
  // ui.result (presentation only, resolved for this run): result v2, the slide
  // after the death moment. Nothing below is submitted anywhere.
  const resultFlags = clientFlagsSnapshot(PREVIEW_FLAGS).result;
  // ui.challenge: win/lose line against the arrival link (null when off, preview, archive, unranked or refunded)
  lastChallengeScore = Math.floor(world.score);
  const challengeResult =
    cappedDaily && !runRefunded && !runIsUnranked && !runIsPreview ? challengeResultFor(lastChallengeScore, !api.signedIn) : null;
  if (challengeResult && challengeTarget) {
    fireChallengeEvent(challengeTarget.code, challengeResult.outcome);
    refreshChallengeTarget();
  }
  const view: FinishedRun["view"] = {
    challenge: challengeResult,
    resultV2: !!resultFlags?.resultV2,
    deathMoment: !!resultFlags?.deathMoment,
    stories: !!resultFlags?.shareV2 && !!resultFlags?.stories && (!isShellHost() || shellState.stories),
    effects: effectiveEffects(settings),
    track: world.shipTrack,
    field: world.clipArena,
    deathCause: world.deathCause,
    grazes: world.grazes,
    hotCount: world.overdrive.hotCount,
    medalThresholds: resultThresholds,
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
    showShare: cappedDaily && !runRefunded && !runIsUnranked,
    refunded: runRefunded,
    mutatorNames: mutatorsToday.length > 0 ? mutatorsToday.map((m) => m.name) : undefined,
    dailyMedal,
    preview: cappedDaily && runIsPreview,
    unranked: runIsUnranked,
    fairnessGoldCopy: todayFairness()?.enforceForGold === true,
    closestCallLabel: closestCallLabel(world.closestCall),
    prevBest: prevBestScore,
    runCount: loadRunCount(),
    clipReady: lastClipBlob !== null || sessionRecording !== null,
    clipCapped: lastClipCapped,
    patrolDate: archivePatrolDate() ?? undefined,
    ...resultAccountView(),
  };
  Object.assign(finished, { view, share: runShare, thresholds: resultThresholds });
  ui.showGameOver(view);
  submitRun(finished);
  // shell: keep Swift's Keychain copy and the SwiftUI fallback's attempts in step after every run
  if (isShellHost()) exportNativeSession();
  if (!runIsUnranked) {
    reviewRun = finished;
    recordReviewCandidate({
      medalBefore: resultThresholds ? medalForScore(dayBestBefore, resultThresholds) : null,
      medalAfter: dailyMedal?.tier ?? null,
      refunded: runRefunded,
    });
  }
  // Do not obscure Run 3's Result screen with Patrol Complete: let the pilot
  // read their score, rank, Share, and Fly Unranked first; Patrol Complete shows
  // cleanly when returning to the lobby (showMenu).
  if (IS_NATIVE_PLAY) void emitNativePlayGameOver(dailyMedal?.tier ?? null, finished);
}

/** Once-per-day PATROL COMPLETE overlay (shown cleanly on the lobby after Run 3). */
function maybeShowPatrolComplete(fromGameOver: boolean): void {
  if (!DAILY_ONLY || PREVIEW_ACTIVE || IS_NATIVE_PLAY) return;
  if (fromGameOver && (!runIsDaily || runRefunded || runIsTraining || runIsUnranked)) return;
  if (!consumePatrolCompletePopup(dailyAttemptsLeft(rankedDailyCap()), undefined, unlimitedDailyRuns())) return;
  audio.playOneShot(PATROL_COMPLETE_TRACK, PATROL_COMPLETE_VOLUME);
  ui.showPatrolComplete({
    isGold: isGoldPatrol(),
    fairness: todayFairness()?.enforceForGold === true,
    unrankedOpen: unrankedDailyUnlocked(),
    showGoldOffer: goldOfferAvailable(),
    onDismiss: () => maybeAskForReview(),
  });
}

/** This flight's result is the one on display. */
function resultShows(f: FinishedRun): boolean {
  return finishedRun === f && state === "gameover";
}

function isCurrentPilot(pilot: UserInfo | null): boolean {
  return !!pilot && api.signedIn && api.user?.callsign.toLowerCase() === pilot.callsign.toLowerCase();
}

/**
 * The flight began signed in and that pilot still is, so it files itself. The same sign-in is the
 * same pilot, renamed in flight or not named yet (a launch can precede the boot /api/me). Under a
 * later sign-in only the name at launch can tell.
 */
function flownByCurrentPilot(): boolean {
  if (!api.signedIn || !runPilot.held) return false;
  if (runPilot.session === api.session) return true;
  return !!runPilot.callsign && isCurrentPilot({ callsign: runPilot.callsign, country: "" });
}

/**
 * Date a score at the moment it is sent. An explicit date is the board's. Without one the server
 * uses its own day and its reply does not say which, so this device's patrol date at the send
 * stands in for it. Limit: a wrong device clock, or a request still on its way as midnight
 * passes, can name the day on the other side.
 */
function dateSend(f: FinishedRun): void {
  if (f.run.daily && !f.run.dailyDate) f.day = patrolDateStr();
}

/** A live patrol whose day ended: its board takes no more scores. */
function patrolClosed(f: FinishedRun): boolean {
  return f.run.daily === true && !f.archive && f.day !== patrolDateStr();
}

/**
 * Put a confirmed rank on this device's record of the day, if that record is still this
 * flight's day and this pilot's. Another tab may have signed the device in as someone else.
 */
function recordConfirmedRank(f: FinishedRun, rank: number): void {
  if (f.day !== patrolDateStr() || f.session !== api.session || !api.ownsDevice || !isCurrentPilot(f.pilot)) return;
  const { best, owner } = loadDailyAttempts();
  if (owner && owner !== f.pilot?.callsign.toLowerCase() && owner !== f.dayOwner) return;
  const numbers = { time: f.run.timeSurvived, maxMultiplier: f.run.maxMultiplier, rank };
  if (!best || best.score < f.score) {
    // a flight that moved here can have a later launch charged after it already
    recordDailyResult({ score: f.score, ...numbers }, f.spend?.moved ? dailySpendAttempt(f.spend) : undefined);
    return;
  }
  // the best may be a later flight the board does not have: this rank is not its rank
  for (const other of unfiledToday) {
    if (other !== f && other.score === best.score && other.run.timeSurvived === best.time) return;
  }
  // a score under the best refreshes its rank only, so the best keeps its own attempt number
  recordDailyResult({ score: -1, ...numbers });
}

/** Record and paint a score-submit response for the flight it belongs to. */
function renderRankResult(r: SubmitResult, f: FinishedRun): void {
  unfiledToday.delete(f);
  if (f.spend && r.ranked !== false) f.spend.stored = true;
  // the reply names the day it was filed on, which the date at the send only stands in for
  const day = f.run.daily && !f.archive ? r.daily : undefined;
  if (day) f.day = day.date;
  const closed = patrolClosed(f);
  const shows = resultShows(f);
  const current = isCurrentPilot(f.pilot);
  let minting = false;
  if (day) {
    // sent as one day's and filed on the next, or launched on another pilot's day: the number it
    // launched with was that day's
    const { spend } = f;
    const moved =
      !!spend &&
      (spend.moved || spend.date !== day.date ||
        (!!spend.owner && spend.owner !== f.pilot!.callsign.trim().toLowerCase()));
    const recorded =
      ownsDay(f) &&
      recordDailyFiling(f.spend, { session: f.session, callsign: f.pilot!.callsign }, day, r.dailyRank ?? null);
    if (f.share && f.spend) {
      const nth = recorded ? dailySpendAttempt(f.spend) : day.used;
      f.share.attempt = moved ? nth : Math.max(f.share.attempt, nth);
    }
    if (recorded) dayCorrected(f);
  }
  // daily-only site: the submit response carries the rank for the share card. A past patrol's is
  // another board's: only its result names it.
  if (DAILY_ONLY && f.daily && !f.archive && r.dailyRank) {
    // the share line reads "#N today", so a closed patrol leaves it out
    if (f.share && !closed) f.share.rank = r.dailyRank;
    if (!day) recordConfirmedRank(f, r.dailyRank); // an older server says nothing of the day itself
    // ui.challenge: the score is on the board, so a link can be minted now (cached for share).
    // The send-back button is held disabled until the mint settles (capped at 3 s, then the
    // plain share), so a tap cannot go out without the link. The share never awaits in its handler.
    if (shows && current && !closed && challengeAllowed()) {
      minting = true;
      const holdGuestShare =
        api.isGuest && clientFlagsSnapshot(PREVIEW_FLAGS).funnel?.guestChallengeMint === true;
      ui.holdChallengeBack();
      if (holdGuestShare) ui.setShareButtonsDisabled(true);
      const cap = new Promise<void>((res) => setTimeout(res, MINT_HOLD_MAX_MS));
      void Promise.race([prefetchChallengeMint(true), cap]).then(() => {
        if (!resultShows(f)) return;
        if (holdGuestShare) ui.setShareButtonsDisabled(false);
        ui.replaceChallengeBack(challengeResultFor(f.score, false));
      });
    }
  }
  if (!shows) return;
  syncSpaceHint(f);
  if (!minting) ui.replaceChallengeBack(current && !closed ? challengeResultFor(f.score, false) : null);
  ui.setGameOverRank(
    // deriveGameOverRank sanitizes opts.callsign internally (it's the
    // account's raw callsign, and `me` renders into a screenshot-prone
    // board row), so this call site doesn't need to do it itself.
    deriveGameOverRank(r, {
      isDaily: f.daily,
      callsign: f.pilot?.callsign ?? "You",
      country: f.pilot?.country ?? "",
      runScore: f.score,
      // a day that is no longer today is named, so its rank cannot read as today's
      archiveDate: f.archive || closed ? f.day : null,
    }),
  );
  const earned = (r.newBadges ?? [])
    .map((id) => badgeInfo(id))
    .filter((b): b is NonNullable<typeof b> => !!b);
  ui.showEarnedBadges(earned);
  if (current) ui.setGameOverOrders(r.orders);
}

/** Push the finished run to the leaderboards and show the resulting ranks. */
function submitRun(f: FinishedRun): void {
  // preview runs are sandboxed from every board: no submission, period.
  // A switch preview (rules.preview) never submits in any mode.
  if (!shouldSubmit(world.rules)) return;
  if (runIsDaily && runIsPreview) return;
  if (runIsUnranked) {
    // Unranked practice replay: telemetry-only /api/runs (never submits to /api/scores).
    if (api.online) void api.logRun({ ...f.run, daily: true, ranked: false }).catch(() => {});
    return;
  }
  if (f.run.daily && !f.archive) {
    for (const other of unfiledToday) if (other.day !== f.day) unfiledToday.delete(other);
    unfiledToday.add(f);
  }
  if (flownByCurrentPilot()) {
    f.pilot = { ...api.user! };
    f.dayOwner = loadDailyAttempts().owner;
    fileSignedInRun(f); // whatever `online` says: a lobby read lost in flight must not hold the score back
    return;
  }
  // A guest's flight. A failed background read must not hide the form, so `online` only gates the log.
  if (api.online) void api.logRun(f.run).catch(() => {}); // analytics only, fire-and-forget
  if (f.run.timeSurvived < MIN_FILED_SECONDS) {
    ui.clearGameOverRankSlot(); // the server refuses it whoever asks: no name to give
    ui.replaceChallengeBack(null);
    return;
  }
  // filed on the patrol it was flown on, however long the name takes
  if (f.run.daily) f.run.dailyDate = f.day;
  f.save = patrolClosed(f) ? "closed" : "open";
  if (f.daily && !f.refunded) {
    if (cachedCombinedDaily && cachedCombinedDate === f.day) f.provisional = provisionalLine(f, cachedCombinedDaily);
    else void loadCombinedDailyBoard().then((board) => showProvisionalRank(f, board));
  }
  paintSave(f);
}

/** Automatic filing for a flight flown signed in. Any failure offers Retry. */
function fileSignedInRun(f: FinishedRun): void {
  if (f.save === "sending" || f.save === "saved") return;
  if (!isCurrentPilot(f.pilot)) {
    f.save = "elsewhere";
    paintSave(f);
    return;
  }
  f.save = "sending";
  syncSpaceHint(f);
  dateSend(f);
  const notStored = noteSend(f);
  // never gated on api.online: an earlier request's failure may have passed, and this one's offers Retry
  api.submitScore(f.run).then(
    (r) => {
      f.save = "saved";
      renderRankResult(r, f);
    },
    (e) => {
      if (scoreFailure(e) !== "unsure") notStored();
      if (e instanceof ApiError && isDailyCap(e)) return refusedAtCap(f, e);
      // any other 429 is a limit that passes, whatever its words
      if (e instanceof ApiError && e.status !== 429 && scoreFailure(e) === "refused") return refusedForGood(f, e);
      f.save = "retry";
      if (resultShows(f)) ui.showGameOverSubmitError(() => fileSignedInRun(f));
      syncSpaceHint(f);
    },
  );
}

/** The sign-in this score leaves under. Returns what to call when it is proven not stored. */
function noteSend(f: FinishedRun): () => void {
  f.session = api.session;
  return f.spend ? dailySpendSent(f.spend, { session: f.session, callsign: f.pilot!.callsign }) : () => {};
}

/**
 * A reply about this flight may correct the stored day: a live Daily, still under the very sign-in
 * it was sent from (not a later one, even of the same pilot), on a device that is still theirs.
 */
function ownsDay(f: FinishedRun): boolean {
  return (
    DAILY_ONLY && f.run.daily === true && !f.archive &&
    f.session === api.session && api.ownsDevice && isCurrentPilot(f.pilot)
  );
}

/** The server read this score and said no, for the reason it gives: sending it again cannot help. */
function refusedForGood(f: FinishedRun, e: ApiError): void {
  // only Gold can file a past day: the patrol closed while the save was on its way
  f.save = e.code === "PREMIUM_REQUIRED" && patrolClosed(f) ? "closed" : "refused";
  f.saveError = `Score not saved. ${e.message.charAt(0).toUpperCase()}${e.message.slice(1)}`;
  paintSave(f);
}

/** The day's ranked attempts were filed before this one: it never counts, and sending it again cannot help. */
function refusedAtCap(f: FinishedRun, e: ApiError): void {
  f.save = "refused";
  f.overCap = true;
  f.saveError = `Score not saved. ${DAILY_CAP_REASON.charAt(0).toUpperCase()}${DAILY_CAP_REASON.slice(1)}`;
  // an older server names neither day nor best, only that at least the cap is filed
  const day = e.daily ?? { date: f.day, used: rankedDailyCap(), best: null };
  f.day = day.date;
  if (f.share) Object.assign(f.share, { rank: null, medal: null, attempt: 0 });
  if (reviewRun === f) reviewCandidate = null; // no rating ask over a score that did not count
  const wrote = ownsDay(f) && recordDailyRefusal(f.spend, { session: f.session, callsign: f.pilot!.callsign }, day);
  f.refusedBest = wrote ? dailyBestScoreToday() : (day.best ?? 0);
  correctMedal(f, f, f.refusedBest);
  if (wrote) dayCorrected(f);
  paintSave(f);
}

const medalRank = (tier: import("./medals").MedalTier | null): number =>
  tier ? ["copper", "silver", "gold"].indexOf(tier) + 1 : 0;

/**
 * Show the medal the day's best really earned on the result that is up. News about another flight
 * (`f`) never adds one to it: it only takes back a medal that a refused flight had lent it.
 */
function correctMedal(up: FinishedRun, f: FinishedRun, dayBest: number): void {
  const shown = up.view.dailyMedal;
  if (!shown || !up.thresholds) return;
  const best = Math.max(up.overCap ? 0 : up.score, dayBest);
  const tier = medalForScore(best, up.thresholds);
  if (up !== f && medalRank(tier) >= medalRank(shown.tier)) return;
  up.view.dailyMedal = { tier, hint: goalLine(up.score, up.thresholds, cachedCombinedDaily ?? [], best) };
  if (up.share) up.share.medal = up.overCap ? null : tier;
  if (resultShows(up)) ui.updateGameOverMedal(up.view.dailyMedal, up.overCap ? best : undefined);
}

/**
 * Number a result's share by what is known now. That only ever adds attempts, except for a flight
 * that moved to another pilot's day: the number it was shown with counted someone else's launches.
 */
function refreshShareAttempt(f: FinishedRun): void {
  if (!f.share || !f.spend || f.overCap) return;
  const nth = dailySpendAttempt(f.spend);
  f.share.attempt = f.spend.moved ? nth : Math.max(f.share.attempt, nth);
}

/**
 * A reply about `f` corrected the stored day. Bring what is in front in line with it, in place:
 * the result that is up (often a later flight's) or the lobby. A flight in progress, a launch on
 * its way or any other screen is left alone and reads the new day when it needs it. So is an open
 * briefing: its Back paints the lobby.
 */
function dayCorrected(f: FinishedRun): void {
  const up = finishedRun;
  for (const x of up && up !== f ? [f, up] : [f]) refreshShareAttempt(x);
  if (state === "gameover" && gameOverUiShown && up) {
    if (!up.archive && up.day === patrolDateStr()) correctMedal(up, f, dailyBestScoreToday());
    const { attemptsLeft, canFlyUnranked } = resultAccountView();
    Object.assign(up.view, { attemptsLeft, canFlyUnranked });
    ui.updateGameOverDay({ attemptsLeft, canFlyUnranked }, up.save !== "retry");
  } else if (state === "menu") {
    ui.refreshDailyLobby(dailyLobbyInfo(), !briefingOpen);
  }
  // shell: Swift keeps its own copy of the day
  if (isShellHost() && api.ownsDevice) exportNativeSession();
}

/** Space flies again, except over a score that still waits for its Retry. */
function syncSpaceHint(f: FinishedRun): void {
  if (resultShows(f)) ui.setResultSpaceFlies(f.save !== "retry");
}

function provisionalLine(f: FinishedRun, board: { callsign: string; score: number }[]): string | null {
  return guestRankLine({ score: f.score, board, signedIn: false, refunded: false });
}

/** A late board only adds the projected place, for the same flight, patrol and still no pilot. */
function showProvisionalRank(f: FinishedRun, board: { callsign: string; score: number }[] | null): void {
  if (!board || cachedCombinedDate !== f.day || f.day !== patrolDateStr()) return;
  if (!resultShows(f) || api.signedIn || f.pilot) return;
  f.provisional = provisionalLine(f, board);
  if (f.provisional && f.form?.live) f.form.setProvisional(f.provisional);
}

/** Draw where a guest-flown result stands, and the challenge action that goes with it. */
function paintSave(f: FinishedRun, error = ""): void {
  if (!resultShows(f)) return;
  paintSaveSlot(f, error);
  syncChallengeBack(f);
  syncSpaceHint(f);
}

/**
 * An unsaved result's challenge button asks for a name, so it is offered only while there is a
 * form to type one in, and held while a save is out. renderRankResult makes it the send-back.
 */
function syncChallengeBack(f: FinishedRun): void {
  if (!resultShows(f) || f.save === "saved" || f.save === "none") return;
  if (f.save === "claiming" || f.save === "sending" || (f.save === "open" && guestClaim)) {
    ui.holdChallengeBack();
    return;
  }
  ui.replaceChallengeBack(f.save === "open" && f.form?.live ? challengeResultFor(f.score, true) : null);
}

/** A live form is updated in place, never rebuilt. A save on its way leaves the slot as it is. */
function paintSaveSlot(f: FinishedRun, error: string): void {
  switch (f.save) {
    case "open": {
      if (api.signedIn && !guestClaim) {
        const pilot = { ...api.user! };
        ui.showGameOverPilotSave(pilot.callsign, () => {
          if (f.save !== "open") return;
          if (!isCurrentPilot(pilot)) return paintSave(f); // someone else since: ask again
          f.pilot = pilot;
          void fileGuestRun(f);
        });
        return;
      }
      if (!f.form?.live) {
        f.form = ui.showGameOverGuestPrompt({
          onSave: (name) => void saveAsGuest(f, name),
          onSignIn: (typed) => {
            f.typedName = typed;
            community.showAuth(() => signedInFromResult(f), {
              onBack: () => (resultShows(f) ? reopenResult(f) : showMenu()),
              onLate: () => {
                if (finishedRun) paintSave(finishedRun);
              },
            });
          },
          provisionalRankLine: f.provisional,
          name: f.typedName,
        });
      }
      if (guestClaim) f.form?.hold(guestClaim.name);
      else f.form?.release(error);
      return;
    }
    case "retry":
      ui.showGameOverSaveProblem(f.saveError, () => void fileGuestRun(f));
      return;
    case "closed":
      ui.showGameOverPatrolClosed(f.day);
      return;
    case "unsure":
      ui.showGameOverSaveProblem("We couldn't confirm this score was saved.");
      return;
    case "elsewhere":
      ui.showGameOverSaveProblem("Score not saved. The signed-in pilot changed.");
      return;
    case "refused":
      ui.showGameOverSaveProblem(f.saveError);
      return;
  }
}

/** Put an unsaved result back after its sign-in screen. Paints only: nothing is recorded or logged again. */
function reopenResult(f: FinishedRun): void {
  const view = { ...f.view, ...resultAccountView(), deathMoment: false };
  if (view.challenge) view.challenge = challengeResultFor(f.score, !api.signedIn);
  if (view.dailyMedal && f.thresholds && f.day === patrolDateStr()) {
    // best-of-day medal: the pilot who signed in may already hold a better one
    const best = Math.max(f.overCap ? 0 : f.score, api.ownsDevice ? dailyBestScoreToday() : 0);
    view.dailyMedal = {
      tier: medalForScore(best, f.thresholds),
      hint: goalLine(f.score, f.thresholds, cachedCombinedDaily ?? [], best),
    };
    if (f.share) f.share.medal = f.overCap ? null : view.dailyMedal.tier;
  }
  ui.showGameOver(view);
  ui.noteKeysMoved();
  paintSave(f);
}

/** Signed in without leaving the sign-in this result opened: that is the choice to save, once. */
function signedInFromResult(f: FinishedRun): void {
  if (!resultShows(f)) return;
  if (f.save === "open" && !guestClaim && api.signedIn) {
    f.pilot = { ...api.user! };
    void fileGuestRun(f); // sent before the repaint: the result comes back scoring, not asking again
  }
  reopenResult(f);
}

/** Create (or reopen) the guest pilot, then file this flight for them. */
async function saveAsGuest(f: FinishedRun, name: string): Promise<void> {
  if (guestClaim || f.save !== "open") return;
  if (api.signedIn) return paintSave(f); // a pilot signed in under the form: ask, do not assume
  if (patrolClosed(f)) {
    f.save = "closed"; // no account for a score its board will not take
    return paintSave(f);
  }
  const claim = { name, wanted: true };
  guestClaim = claim;
  f.save = "claiming";
  syncChallengeBack(f);
  let existing = false;
  let refusal = "";
  try {
    const r = await api.guestSignup(name, guessCountry(), () => claim.wanted);
    f.pilot = r.pilot;
    existing = r.existing;
    // shell: the guest session now exists, hand it to the Keychain before anything else can fail
    if (isShellHost()) shellSignedOutPosted = false;
    if (isShellHost()) exportNativeSession();
  } catch (e) {
    f.save = "open";
    // 409 = the name is locked to a registered pilot or another device's guest:
    // the server's message says which
    if (!(e instanceof ApiError)) refusal = "couldn't save, try again";
    else if (e.code !== SUPERSEDED || !api.signedIn) refusal = e.message;
  }
  guestClaim = null;
  // whichever guest result is up gets its form back, or the confirmed pilot to save as
  if (finishedRun?.save === "open") paintSave(finishedRun, refusal);
  if (!f.pilot) return;
  await fileGuestRun(f);
  // the name matched this device's existing guest pilot: scores merge
  if (existing && (f.save as SaveState) === "saved" && resultShows(f)) {
    ui.appendGameOverRankNote(`Welcome back, “${name}”: this run counts for your existing pilot.`);
  }
}

/**
 * File a guest-flown flight for its chosen pilot. One request at a time, only under that
 * pilot's own session, and again only when the last one is proven not to have been stored.
 */
async function fileGuestRun(f: FinishedRun): Promise<void> {
  if (f.save !== "open" && f.save !== "claiming" && f.save !== "retry") return;
  if (!isCurrentPilot(f.pilot)) {
    f.save = "elsewhere";
    return paintSave(f);
  }
  f.save = "sending";
  syncChallengeBack(f);
  syncSpaceHint(f);
  const notStored = noteSend(f);
  let r: SubmitResult;
  try {
    r = await api.fileScore(f.run);
  } catch (e) {
    const outcome = scoreFailure(e);
    if (outcome !== "unsure") notStored();
    if (e instanceof ApiError && isDailyCap(e)) return refusedAtCap(f, e);
    // its new pilot's day took the launch on as it was sent, and no reply comes to say so
    if (f.spend?.moved && ownsDay(f)) dayCorrected(f);
    if (e instanceof ApiError && outcome === "refused") return refusedForGood(f, e);
    f.save = outcome;
    if (outcome === "retry") {
      f.saveError = e instanceof ApiError && e.status === 429
        ? "Score not saved yet. Too many submissions, wait a minute and retry."
        : "Score not saved. Couldn't reach the leaderboard.";
    }
    return paintSave(f);
  }
  f.save = "saved";
  renderRankResult(r, f);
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
    if (state === "menu" || state === "gameover" || state === "paused" || briefingOpen) {
      if (!IS_NATIVE_PLAY) audio.resumeMusic();
    }
  }
});

window.addEventListener("orion-native-pause", () => {
  if (state === "playing") pause();
  audio.pauseMusic();
  audio.setThrustLevel(0);
});

const handleResize = (): void => {
  renderer.resize();
  // keep a mutated day's arena-size override (e.g. THE PIT) through rotates/resizes
  const inFlight = state === "playing" || state === "paused" || (state === "launching" && warpKeepsPaused);
  const scale = inFlight ? currentViewScale : 1;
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
    feel.onEvent(e, ctx);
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
  // launched before the boot /api/me: name the pilot as soon as it answers, before anyone can replace them
  if (runPilot.held && !runPilot.callsign && runPilot.session === api.session) {
    runPilot.callsign = api.user?.callsign ?? null;
  }
  syncPatrolCalendar();

  // cinematic transition timeline
  if (state === "intro" && fx?.kind === "intro") {
    fx.t += dt / INTRO_SECONDS;
    if (fx.t >= 1) endIntro();
  } else if (state === "launching" && fx?.kind === "warp") {
    fx.t += dt / warpSeconds;
    if (fx.t >= 1) {
      if (warpKeepsPaused ? restartAllowed() : launchAllowed()) {
        startRun();
        fx = { kind: "flash", t: 0 };
      } else if (warpKeepsPaused) {
        // the pilot, the day or the last attempt went during the warp: back to Pause, over the same flight
        state = "paused";
        fx = null;
        ui.showPause();
      } else {
        // a past patrol whose pilot changed, a preview that ended, or the last attempt spent elsewhere, with no flight to keep
        fx = null; // the app's play page keeps its state on the way out: without this it would leave every frame
        quitToMenu();
      }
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
        tick(world, input.sample(), FIXED_DT);
        if (state === "tutorial") tutorial?.update(FIXED_DT);
        drainEvents(world);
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
    /** Advance the simulation manually (rAF is throttled in headless tests). */
    step(seconds: number, override?: { turn?: number; thrust?: number }) {
      if (state !== "playing") return;
      const steps = Math.round(seconds / FIXED_DT);
      for (let i = 0; i < steps && world.phase !== "dead"; i++) {
        const sample = input.sample();
        tick(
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
 * A native sign-in the web asked for (showAuth in the shell): run its follow-up once, on the same
 * screen, and only with no launch since (`request`): that one left where the follow-up leads.
 */
let pendingNativeAuth: { done: () => void; state: AppState; request: number } | null = null;

/** Repaint the lobby after a native change (tier, session) when nothing else is on screen. */
function shellRepaint(): void {
  if (shellState.on) repaintMenu();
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
    pendingNativeAuth = onDone ? { done: onDone, state, request: launchRequest } : null;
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
    const pending = pendingNativeAuth;
    pendingNativeAuth = null;
    void api.adoptStoredSession().then(() => {
      applyCreatorAccess(api.clipInbox);
      syncLobbyPilot();
      const wanted = pending?.state === state && pending.request === launchRequest;
      if (signedIn && !shellSignedOutPosted && pending && wanted) pending.done();
      else shellRepaint();
    });
  });
  window.addEventListener("shellSettingsClosed", () => {
    pendingNativeAuth = null;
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
 * Whether Space or Enter on a result asks for another flight. Not in the beat after the result
 * changed under the keyboard (a form replaced by its rank, the way back from sign-in): that key
 * was meant for what was there before. Never over a score that waits for its Retry, wherever the
 * focus is: only the buttons leave that one behind. With focus left on the rank slot only Space flies, as the
 * hint says, and only once nothing is left to save there. Enter is the name form's own key.
 */
function resultTakesKey(e: KeyboardEvent): boolean {
  if (performance.now() - ui.keysMovedAt < INTRO_SKIP_AFTER * 1000) return false;
  const save = finishedRun?.save;
  if (save === "retry") return false;
  if (!(e.target instanceof HTMLElement) || !e.target.closest(".rank-line")) return true;
  return e.code === "Space" && save !== "open" && save !== "claiming" && save !== "sending";
}
// keyboard players can enter with any key; any input after a short beat skips
window.addEventListener("keydown", (e) => {
  if (e.repeat) return;
  if (isTypingTarget(e.target)) return; // don't hijack keys typed into a form field
  armLazyWebAudio();
  if (state === "gate" && !PHONE_LANDING) {
    ui.clearScreens();
    enterFromGate();
  } else if (state === "intro" && fx && fx.t * INTRO_SECONDS > INTRO_SKIP_AFTER) {
    endIntro();
  } else if (state === "gameover" && gameOverUiShown && (e.code === "Space" || e.code === "Enter")) {
    // a focused button or link is being pressed, or the sign-in screen is up
    if (isControlTarget(e.target)) return;
    if (community.isOpen || ui.hasPatrolComplete()) return;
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
    if (NATIVE_PATROL_DATE && NATIVE_PATROL_DATE > patrolDateStr() && !api.clipInbox) {
      postNativeLeave();
      return;
    }
    beginLaunch(!training, "classic", training);
    return;
  }
  if (PHONE_LANDING) return;
  if (
    state === "gate" &&
    !isShellHost() &&
    shouldSkipIntroGate(clientFlagsSnapshot(PREVIEW_FLAGS).funnel, DAILY_ONLY, false)
  ) {
    enterSkippedGateLobby();
    return;
  }
  repaintMenu();
});
if (!IS_NATIVE_PLAY) void bootNativeShell();

// traffic beacon: who's arriving, from where (admin dashboard only)
if (!isAppBinary()) api.logVisit(DAILY_ONLY ? "daily" : "fullgame", guessCountry());

requestAnimationFrame(frame);
