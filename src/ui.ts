import type { BoardMode, PaywallSource } from "./api";
import { countryFlag, countryName } from "./countries";
import { POWER_COLORS, POWER_HINTS, POWER_NAMES, SPAWNABLE_POWER_IDS, type GameMode } from "./config";
import type { DayInfo, ServerDayEntry } from "./dailyHistory";
import { isTypingTarget } from "./input";
import { medalForScore, medalThresholdsForDate, MEDAL_LABEL, type MedalThresholds, type MedalTier } from "./medals";
import { archivePatrolTag, formatPatrolShort, nextPatrolMidnight, patrolDateStr } from "./patrolDate";
import {
  FLY_THIS_PATROL,
  REPLAY_THIS_PATROL,
  patrolDayEligibleForArchiveCalendarAction,
} from "./dailyHistory";
import { getMutatorsForDate, type Mutator } from "./mutators";
import { glyphSvg } from "./mutatorGlyphs";
import {
  boardNeighborhood,
  fullHistoryStreak,
  insertGuestRank,
  lobbyPhase,
  nextMedalProgress,
  weekStrip,
  weekCellAriaLabel,
  type LobbyPhase,
  type WeekCell,
} from "./lobbyState";
import { isCoarsePointerDevice, shouldShowLobbyActivateChip } from "./funnel";
import { provisionalRank } from "./gameOverGoal";
import { buildChallengeLine, buildResultTop, GOLD_CARD_BELOW, SLIDE_MS } from "./resultView";
import type { BannerModel, ChallengeResultModel } from "./challenge";
import { DAILY_EPOCH_DATE } from "./share";
import type {
  BooleanSetting,
  ControlMode,
  DailyBestResult,
  KeyAction,
  KeyBindings,
  SenseLevel,
  Settings,
} from "./save";
import {
  DAILY_FREE_DEATH_SECONDS,
  FIRST_FLIGHT_PATROL_LINE,
  KEY_ACTION_LABELS,
  KEY_ACTIONS,
  PATROL_COMPLETE_BODY_1,
  PATROL_COMPLETE_BODY_1_FAIR,
  PATROL_COMPLETE_BODY_GOLD,
  PATROL_COMPLETE_BODY_GOLD_FAIR,
  PATROL_COMPLETE_TITLE,
  formatKeyList,
  hasRunDetails,
  loadDailyHistory,
  loadRunCount,
  effectiveEffects,
  saveSettings,
} from "./save";
import { canShareFiles, type ShareOutcome } from "./share";
import { isNicknameBlocked, pickRejectionMessage, sanitizeCallsignForDisplay } from "./nickname";
import { RECORDING_MAX_SECONDS, recordingSupported, recordingUnavailableReason } from "./recorder";
import {
  isAppBinary,
  isNativeApp,
  isNativePlay,
  nativeNotifPrefs,
  openPrivacyPolicy,
  postNativeOpenUrl,
  setNativeNotifDaily,
  setNativeNotifStreak,
} from "./native";
import {
  feedAutoShow,
  feedUnread,
  fetchUpdateFeed,
  loadLastSeenUpdateId,
  saveLastSeenUpdateId,
  type GameUpdate,
  type UpdateFeature,
  type UpdateFeed,
} from "./updates";
import { APP_STORE_URL } from "./webGate";
import { dailyFairnessParamsFor, type DayUiFeatures, type LobbyParams } from "./flags";
import { formatScore, nextPatrolLine, REPORT_CLOSED, REPORT_NO_RUN, reportDetailLines, reportKicker, type DayReport } from "./dayReport";
import {
  aheadLabel,
  boardV3Model,
  closesInLabel,
  lobbyV3Model,
  podiumName,
  podiumTag,
  type LobbyTab,
  type LobbyV3Model,
} from "./lobby/lobbyV3";
import { ordersPanel } from "./lobby/ordersPanel";
import { buildOrdersBlock } from "./resultView";
import { ladderNameHtml } from "./ladder";
import type { SubmitResult } from "./api";
import { pilotTarget, tabBar, type TabCallbacks } from "./lobby/tabBar";
import { ladderTierToday, todayView as ordersTodayView } from "./orders";
import { menuRowSpecs, type MenuRowId } from "./lobby/menuRows";

/** Flip false to hide the App Store CTA. Listing: apps.apple.com/app/id6811113450 */
const APP_STORE_LISTING_LIVE = true;

/** The "Get on iPhone" CTA: website only, an app never links to its own store page. */
function appStoreCtaLive(): boolean {
  return APP_STORE_LISTING_LIVE && !isAppBinary();
}

/** What Restart on Pause takes: one ranked attempt, nothing, or null when it can't replace the paused flight. */
export type RestartOffer = "attempt" | "free" | null;

/** ui.lobby creatorContact copy (Lucas's words, December 22, 2026 PT brief). */
export const CREATOR_CONTACT_LABEL = "Talk to the creator";
export const CREATOR_CONTACT_INTRO =
  "Hey, I’m Lucas. I’m building Orion. What felt great, what felt off, or what would you like to ask?";
export const CREATOR_CONTACT_SENT = "Thanks, pilot. Your message is in the inbox.";

/** ui.lobby creatorNote: Lucas's words (December 27, 2026 PT brief). `{email}` is the mail link. */
const CREATOR_NOTE_EMAIL = "praetorslab@gmail.com";
const creatorNoteLines = (contact: boolean): string[] => [
  "Hey pilot, Lucas here. I make Orion, and I noticed you keep coming back. Thank you!",
  `What would make it better? Write to me at {email}${contact ? `, or tap ${CREATOR_CONTACT_LABEL}` : ""}.`,
  "And if you know someone who'd like it, send them a challenge link.",
];

/** What PATROL COMPLETE shows and offers with the day report (ui.lobby dayReport). */
export interface PatrolReportView {
  report: DayReport;
  /** Same patrol and same pilot as when the card opened. Every action asks first. */
  current: () => boolean;
  /** Not current only because the patrol is over: the same pilot's card stays, closed. Otherwise the card goes. */
  closed?: () => boolean;
  /** The same day read again, so the card never keeps a best that is no longer the day's. */
  fresh?: () => DayReport;
  /** The way back from a card whose patrol closed while it was up: the lobby under it is the old day's. */
  toLobby?: () => void;
  /** Share the day's best through the lobby's own share; null when it may not. */
  share: (() => Promise<ShareOutcome>) | null;
  /** Fly unranked through the existing gate; null when it is not open. */
  flyUnranked: (() => void) | null;
}

/** A card or form over the screens in #ui. While it is up the keyboard stays in it and what is under it is inert. */
interface Overlay {
  /** Its element in #ui. */
  el: HTMLElement;
  /** What Tab starts from, and where the focus goes when it is lost. Never a button. */
  dialog: HTMLElement;
  onEscape: () => void;
  /** Where the focus was, and goes back to. */
  returnTo: HTMLElement | null;
  /** The same control in a screen drawn again meanwhile. */
  standIn?: () => HTMLElement | null;
}

const isEnterOrSpace = (e: KeyboardEvent): boolean => e.key === "Enter" || e.key === " " || e.code === "Enter" || e.code === "Space";

export interface UiCallbacks {
  onPlay: (gameMode: GameMode) => void;
  /** Launch today's Daily Patrol (shared-seed run, daily board — always Classic). `preview`: the button said so. */
  onDaily: (preview?: boolean) => void;
  /** Launch an unranked practice replay of today's Daily Patrol (strictly after ranked cap). */
  onLaunchUnranked?: () => void;
  onResume: () => void;
  /** Fly again from a result. */
  onRestart: () => void;
  /** Restart from Pause, for what the button said it takes. */
  onRestartPaused: (shown: RestartOffer) => void;
  restartOffer: () => RestartOffer;
  onQuitToMenu: () => void;
  onPauseRequest: () => void;
  onTutorial: () => void;
  /** Daily-only site: launch the free, unscored Training Ground. */
  onTraining: () => void;
  /** Daily-only site: share the result card (native sheet or clipboard). */
  onShare: () => Promise<ShareOutcome>;
  onToggle: (key: BooleanSetting) => void;
  /** Cycle Low/Med/High for a sensitivity setting. */
  onCycleSense: (key: "tiltSensitivity" | "directSpeed") => SenseLevel;
  onWorldArena: () => void;
  onArenas: () => void;
  onFriends: () => void;
  onProfile: () => void;
  /** Daily lobby: open the patrol calendar. Optional date scrolls that week into view (never unlocks). */
  onPatrolCalendar: (focusDate?: string) => void;
  /** Gold Patrol / admin: launch a past Daily from the calendar (YYYY-MM-DD). */
  onPlayArchiveDay: (date: string) => void;
  /** Switch control scheme; resolves with the mode actually in effect (tilt may be denied). */
  onControlModeChange: (mode: ControlMode) => Promise<ControlMode>;
  /** Re-capture the current phone attitude as tilt neutral. */
  onRecalibrate: () => void;
  /** A launch has been pressed and its flight has not started: nothing may open over it by itself. */
  launchPending: () => boolean;
  getControls: () => { mode: ControlMode; tiltSupported: boolean };
  getKeyBindings: () => KeyBindings;
  /** Assign a key to an action; returns the updated bindings. */
  onRebind: (action: KeyAction, code: string) => KeyBindings;
  onResetKeyBindings: () => KeyBindings;
  /** Submit player feedback (email optional); rejects with a message on failure. */
  onFeedback: (message: string, email: string) => Promise<void>;
  /** The callsign a message would be sent with (signed in), for the form's disclosure. */
  feedbackSender?: () => string | null;
  /** ui.lobby dayReport / creatorContact / updatesDot / creatorNote on this page (all off when absent). */
  dayFeatures?: () => DayUiFeatures;
  /** Whether a feature an upcoming What's new entry names is on for this page. */
  updateFeatureOn?: (feature: UpdateFeature) => boolean;
  /** Save the just-finished run's local clip (see recorder.ts); false = nothing to save. */
  onSaveClip: () => Promise<boolean>;
  /** Lucas-only: POST the clip pair to surviveorion's inbox. */
  onSendToInbox: () => Promise<boolean>;
  /** Rehearse a future patrol date (YYYY-MM-DD), or null to return to live today. */
  onRehearseDay: (date: string | null) => void;
  /** Daily-lobby/settings Google/password sign-in (needed for crew inbox). */
  onCrewSignIn: () => void;
  /** Open a public pilot record (daily board rows, with wingmate actions). */
  onPilot: (callsign: string) => void;
  /** Native play: open the Gold Patrol paywall sheet. Web: open Stripe paywall. */
  onUnlockGoldPatrol?: (source?: PaywallSource) => void;
  /** Web Gold Patrol: start Stripe Checkout for monthly or yearly. */
  onGoldPatrolWebCheckout?: (plan: "monthly" | "yearly") => void;
  /** Web: open Stripe Customer Portal (manage/cancel). */
  onManageGoldPatrol?: () => void;
  /** Native play: leave play and open native Analytics. */
  onNativeAnalytics?: () => void;
  /** App shell only: open the native Settings sheet (account, reminders, crew tools). Unset on the website. */
  onNativeSettings?: () => void;
  /** Lobby v3 tab bar: open the pilot dossier. Falls back to onProfile. */
  onPilotTab?: () => void;
  /** Lobby v3 tab bar: paint the lobby with its reads. Falls back to the last lobby painted. */
  onPatrolTab?: () => void;
  /** Lobby v3 tab bar: open the full board. Falls back to the current full board. */
  onBoardTab?: () => void;
  /** Result screen: share the story-format (1080x1920) card. */
  onShareStory?: () => Promise<ShareOutcome>;
}

/** One hamburger-menu destination (see lobbyMenuRows). */
export interface MenuRow {
  id: MenuRowId;
  label: string;
  run: () => void;
  notif?: boolean;
  visible: boolean;
}

export interface MenuCommunity {
  /** null → community server offline (hide community buttons) */
  callsign: string | null | undefined;
  /** Incoming friend requests — shows a dot on the Wingmates button. */
  pendingFriends?: number;
  /** Lucas-only: Record runs / Save clip / Send to inbox. Same allowlist as the inbox. */
  clipInbox?: boolean;
  tier?: "free" | "premium" | "admin";
  hasStripeCustomer?: boolean;
  /** Website Stripe checkout configured (Go Premium row). */
  webBillingEnabled?: boolean;
}

export interface GameOverStats {
  score: number;
  /** Score components (sum to score) for the "where did my points come from" line. */
  scoreKills: number;
  scoreSurvival: number;
  scoreBonuses: number;
  time: number;
  kills: number;
  maxMultiplier: number;
  best: number;
  /** Longest flight (seconds) before this run — 0 if none. */
  bestTime: number;
  isNewBest: boolean;
  isNewBestTime: boolean;
  /** Daily Patrol run (shared-seed board). */
  daily: boolean;
  /** Which board this run files on (Classic / Iron Rain). */
  gameMode: GameMode;
  touchDevice: boolean;
  /** Daily-only site: attempts left after this run (undefined = uncapped). */
  attemptsLeft?: number;
  /** Daily-only site: show the share-result button. */
  showShare?: boolean;
  /** ui.result.stories: show the STORY share button (file share only). */
  stories?: boolean;
  /** Daily-only site: death inside the free-death window — attempt returned. */
  refunded?: boolean;
  /** Daily-only site: today's mutator name(s), for the "DAILY PATROL" tag. */
  mutatorNames?: string[];
  /** Past Daily file (YYYY-MM-DD). Today's Daily omits this. */
  patrolDate?: string;
  /** Daily-only site: best-of-day medal (by score) + next-tier hint. */
  dailyMedal?: { tier: MedalTier | null; hint: string | null };
  /** This run used the ?mutator= preview override — not submitted anywhere. */
  preview?: boolean;
  /** Unranked practice replay of today's Daily Patrol after ranked attempts are spent. */
  unranked?: boolean;
  /** Unranked practice replay is unlocked now (daily.fairness on and attemptsLeft <= 0). */
  canFlyUnranked?: boolean;
  /** Gold Patrol fairness copy is active (daily.fairness enforceForGold). */
  fairnessGoldCopy?: boolean;
  /** "Razor-thin dodge at 1:24" style highlight line, or undefined for no grazes (see highlights.ts). */
  closestCallLabel?: string | null;
  /** Challenge result (ui.challenge). Absent or null: no line, no button. */
  challenge?: ChallengeResultModel | null;
  /** Personal best before this run (OR-07: hide New best on a first score). */
  prevBest?: number;
  /** Lifetime completed runs after this one is counted (OR-07). */
  runCount?: number;
  /** Opt-in local recording (see recorder.ts): a clip is ready to save. */
  clipReady?: boolean;
  /** That clip got cut short by RECORDING_MAX_SECONDS instead of stopping at game over. */
  clipCapped?: boolean;
  /** Lucas-only: Record / Save clip / Send to inbox (GET /api/me.clipInbox). */
  clipInbox?: boolean;
  /** Native play: pitch Gold Patrol on the web game-over overlay. */
  showGoldPatrolCta?: boolean;
  /** Native play: premium pilots can jump to native Analytics. */
  showAnalyticsLink?: boolean;
  /** `ui.result` params, resolved when the screen opens (absent = off). */
  resultV2?: boolean;
  /** The death moment is on: the screen slides up out of the veil. */
  deathMoment?: boolean;
  /** "lite" (setting or reduced motion): no count-up, no slide. */
  effects?: "full" | "lite";
  /** Result v2 inputs, all read from the finished world (never submitted). */
  deathCause?: import("./types").DeathCause | null;
  grazes?: number;
  hotCount?: number;
  /** Today's medal thresholds (daily with mutators only). */
  medalThresholds?: MedalThresholds;
}

/** The next flight a result offers, as drawn. */
interface GameOverNext {
  parts: HTMLElement[];
  /** Its button. None when nothing is left to fly today. */
  button?: HTMLButtonElement;
  /** Where a ranked button says what is left. Unset for practice. */
  count?: HTMLElement;
  /** "Space to fly again", when the result offers it. On screen only while Space does that (syncSpaceHint). */
  hint?: HTMLElement;
  /** What the hint follows, to put it back after a score stops holding the key. */
  hintAfter?: HTMLElement;
}

/**
 * Whether the result's rank slot keeps Space and Enter from flying again: a score that still waits for its
 * Retry, a sign-in or a pilot's Save, or one that is out (Scoring…, Saving…). Only its own buttons leave that
 * score behind. A guest's name form holds nothing: the page's keys fly over it, as the hint says.
 */
export function rankSlotHolds(slot: Element | null): boolean {
  if (!slot || slot.querySelector(".guest-save-row")) return false;
  const waiting = Array.from(slot.querySelectorAll("button")).some((b) => /^(retry|sign back in|save score)\b/i.test(b.textContent?.trim() ?? ""));
  return waiting || /…$/.test(slot.textContent?.trim() ?? "");
}

const canFlyRankedAgain = (stats: GameOverStats): boolean =>
  !stats.unranked && (stats.attemptsLeft === undefined || stats.attemptsLeft > 0);

/** What a ranked retry says is left. Retries keep the mode picked at launch, so without a cap it names that run. */
function rankedAgainLabel(stats: GameOverStats): string {
  const left = stats.attemptsLeft;
  if (left !== undefined) return stats.resultV2 ? `${left} ${left === 1 ? "ATTEMPT" : "ATTEMPTS"} LEFT` : `Fly again (${left} left)`;
  const run = stats.daily ? "Daily Patrol" : stats.gameMode === "ironrain" ? "Iron Rain" : "";
  if (stats.resultV2) return run.toUpperCase();
  return run ? `Fly again: ${run}` : "Fly again";
}

/**
 * Data for the game-over rank slot (see setGameOverRank): one primary rank
 * (Daily Patrol for daily runs, else World), an optional country rank, and
 * the pilot directly ahead of you (wingmate preferred) for the mini
 * comparison board. Ranks are nullable — a run can finish with no rank yet
 * (e.g. a 0-point death has no best score on the board to rank).
 */
export interface GameOverRankResult {
  primaryLabel: string;
  primaryRank: number | null;
  country: { code: string; rank: number } | null;
  target: { callsign: string; score: number; isWingmate: boolean } | null;
  me: { callsign: string; score: number; country: string };
  /** Archive files only: names the date's board so rank is not read as today. */
  boardCaption?: string | null;
}

/** Minimal slice of SubmitResult that the rank-slot decision needs (kept
 *  local so this stays DOM-free and unit-testable without importing api.ts). */
export interface GameOverRankInput {
  best: number;
  worldRank: number | null;
  countryRank: number | null;
  dailyRank?: number | null;
  nextAbove?: { callsign: string; score: number } | null;
  nextWingmate?: { callsign: string; score: number } | null;
}

/**
 * Pure decision logic for the game-over rank slot: which single rank to
 * lead with, whether a country rank exists, and who (if anyone) is worth
 * chasing. No DOM — deliberately separated from setGameOverRank's rendering
 * so this (the part that actually had the bugs: a literal "#null" when a
 * 0-point run had no rank yet, and three ranks stacked at once) is
 * unit-testable with plain objects (see scripts/test-gameover-rank.ts).
 */
export function deriveGameOverRank(
  r: GameOverRankInput,
  opts: {
    isDaily: boolean;
    callsign: string;
    country: string;
    runScore: number;
    /** Past Daily file. Today / omitted keeps the "Daily Patrol" label. */
    archiveDate?: string | null;
  },
): GameOverRankResult {
  // Daily files rank on that date's board. Today keeps "Daily Patrol".
  // A past date names the file so the slot cannot be read as today's board.
  // World rank otherwise. One primary number, not both stacked.
  const today = patrolDateStr();
  const archive = opts.isDaily && opts.archiveDate && opts.archiveDate !== today ? opts.archiveDate : null;
  const primaryLabel = !opts.isDaily
    ? "World rank"
    : archive
      ? `${formatPatrolShort(archive)} Patrol`
      : "Daily Patrol";
  const primaryRank = opts.isDaily ? (r.dailyRank ?? null) : r.worldRank;
  // gap-to-goal: the next pilot to hunt (a wingmate beats a stranger). For a ranked
  // Daily the server picked both above this pilot's best on that date's board, and
  // `best` is the all-time one, so only the run itself is compared. With no Daily rank
  // (a refunded flight) they come from the all-time board: nobody to chase here.
  const nextUp = opts.isDaily && primaryRank === null ? null : (r.nextWingmate ?? r.nextAbove);
  const target =
    nextUp && nextUp.score > (opts.isDaily ? opts.runScore : r.best)
      ? { callsign: nextUp.callsign, score: nextUp.score, isWingmate: !!r.nextWingmate }
      : null;
  return {
    primaryLabel,
    primaryRank,
    country: opts.country && r.countryRank !== null ? { code: opts.country, rank: r.countryRank } : null,
    target,
    // `me.callsign` renders into the exact board-row markup a player
    // screenshots to share their run (see setGameOverRank), and unlike
    // `target` (server-sanitized before it ever reaches this function) it's
    // the account's own raw callsign passed straight from main.ts, so it
    // needs the same display-time masking here (2026-08-17 review finding).
    me: { callsign: sanitizeCallsignForDisplay(opts.callsign), score: opts.runScore, country: opts.country },
    boardCaption: archive ? `${formatPatrolShort(archive)} board` : null,
  };
}

/** Live handle on a result's name form. The same elements stay up through both requests. */
export interface GuestSaveForm {
  /** Still on screen (a repaint or another screen drops it). */
  readonly live: boolean;
  /** Freeze the name while a claim is out; `name` shows a claim made on another result. */
  hold(name?: string): void;
  /** Give editing and sign-in back, with the reason under the field. */
  release(error?: string): void;
  /** "Would be #N of M today", once the board is known. Touches nothing else. */
  setProvisional(text: string): void;
}

/** How long a lobby that turned to a new patrol by itself drops presses meant for the old one. */
const LOBBY_TURN_HOLD_MS = 500;

/** Everything the daily-only lobby needs to paint itself. */
export interface DailyLobbyInfo {
  dayNumber: number;
  /** The live patrol date this was read on: a lobby painted from it is that day's, even if it is painted later. */
  patrolDate?: string;
  /** Null when this pilot's count is unknown (another pilot signed in on another tab). */
  attemptsLeft: number | null;
  maxAttempts: number;
  /** Best run of the day so far (share card after lockout). */
  best: DailyBestResult | null;
  /** Community server reachable → show the inline leaderboard. */
  online: boolean;
  touchDevice: boolean;
  /** Today's mutator(s): 1 normally, 2 on UTC Sundays, empty before the launch gate opens. */
  mutators: Mutator[];
  /** Today's medal score thresholds (already mutator-adjusted). Undefined before the launch gate opens. */
  medalThresholds?: MedalThresholds;
  /** The ?mutator= / ?day= preview override is active: unlimited, unscored runs. */
  preview?: boolean;
  /** Rehearsed UTC date when ?day= is active (shown on the preview badge). */
  previewDate?: string;
  /** Lucas-only: show the next-patrol picker and treat picks as sandboxed rehearsal. */
  creator?: boolean;
  upcomingDays?: Array<{ date: string; names: string }>;
  /** Signed-in callsign when the community server is up. */
  callsign?: string;
  country?: string;
  pendingFriends?: number;
  /** Gold Patrol / admin: Daily launch stays open after the free 3-attempt cap. */
  unlimitedDaily?: boolean;
  /** Unranked replay of today's patrol is unlocked (strictly after ranked cap). */
  canFlyUnranked?: boolean;
  /** Gold Patrol fairness copy is active (daily.fairness enforceForGold). */
  fairnessGoldCopy?: boolean;
  /** Website: show Gold Patrol upsell (Stripe checkout configured). */
  showWebGoldPatrol?: boolean;
  /** Website: pilot can open Stripe Customer Portal. */
  showManageGoldPatrol?: boolean;
  hasStripeCustomer?: boolean;
  /** Display prices from GET /api/config billing (checkout still uses Stripe price ids). */
  goldPatrolPrices?: { monthly: string; yearly: string };
  tier?: "free" | "premium" | "admin";
}

/** One row of the daily-only lobby's inline leaderboard (all devices merged). */
export interface DailyBoardRow {
  rank: number;
  callsign: string;
  country: string;
  score: number;
  mode: BoardMode;
  /** Highlight this row gold — it's the viewer's own placement. */
  isMe: boolean;
  /** Daily Patrol ghost: not a real account, no profile to open. */
  virtual?: boolean;
  /** Pilot Ladder tier chip (WS-O2); absent while the `orders` switch is off. */
  ladder?: { tier: number };
}

/**
 * Data for the daily-only lobby's inline board (see setDailyBoard):
 * `entries` is the full merged board for the day; the UI shows the top 10
 * by default (or search matches). `pinned` is the viewer's own row when
 * their rank falls outside the visible top 10 (null = already visible,
 * no daily score yet, or anonymous).
 */
export interface DailyBoardData {
  entries: DailyBoardRow[];
  pinned: DailyBoardRow | null;
}

const DAILY_BOARD_TOP_N = 10;

function normalizeCallsignSearch(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/** A calendar cell, or null for a padding cell outside the visible month. */
export type CalendarCell = (DayInfo & { dayOfMonth: number }) | null;

/** Everything the patrol history calendar needs to paint one month. */
export interface PatrolCalendarMonth {
  label: string;
  /** Sunday-start weeks; each always has exactly 7 cells. */
  weeks: CalendarCell[][];
  canGoPrev: boolean;
  canGoNext: boolean;
  signedIn: boolean;
  /** True while the signed-in server fetch for this month is still in
   * flight (the grid already shows local-only data underneath it). */
  loading: boolean;
  /** True when the server fetch failed (offline, etc.), same visual
   * fallback as loading=false but says so instead of looking like a clean
   * signed-in read. */
  serverUnavailable: boolean;
  /** Gold Patrol / admin: past-day Fly / Replay CTAs are live. Free: no launch. */
  canFlyArchive?: boolean;
  /** Website: past days show Gold Patrol unlock instead of fly. */
  showWebGoldPatrol?: boolean;
  /** Pacific patrol date (YYYY-MM-DD) for week headers and free-tier locks. */
  todayDate: string;
  /** Null when unknown, see `DailyLobbyInfo`. */
  attemptsLeft: number | null;
  unlimitedDaily: boolean;
  isPremiumOrAdmin: boolean;
  /** Crew / admin: show future patrol rows (rehearsal picker). Hidden for free and Gold. */
  showFutureCalendarDays: boolean;
}

const SENSE_LABEL: Record<SenseLevel, string> = {
  low: "LOW",
  med: "MED",
  high: "HIGH",
};

/** Subtle per-row device tag on the daily lobby board (title carries the full name). */
const DEVICE_TAG: Record<BoardMode, string> = {
  desktop: "Desktop",
  touch: "Phone",
  tilt: "Tilt",
};
const DEVICE_LABEL: Record<BoardMode, string> = {
  desktop: "Desktop",
  touch: "Phone",
  tilt: "Phone tilt",
};

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/**
 * The Daily Patrol board resets at midnight Pacific Time. Show that instant
 * in the player's local clock so PT pilots see "resets at 12:00 AM".
 */
export function dailyResetLabel(): string {
  const next = nextPatrolMidnight();
  const clock = next.toLocaleTimeString([], {
    timeZone: "America/Los_Angeles",
    hour: "numeric",
    minute: "2-digit",
  });
  return `${clock} PT`;
}

function fmtTime(s: number): string {
  return `${Math.floor(s / 60)}:${Math.floor(s % 60).toString().padStart(2, "0")}`;
}

/** Compact score, e.g. 150000 -> "150k" (thresholds are always round-5k). */
function fmtScoreShort(n: number): string {
  return n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
}

function isTouchDevice(): boolean {
  return isCoarsePointerDevice();
}

function medalIconHtml(tier: MedalTier): string {
  return `<img class="medal-icon" src="/medals/${tier}.svg" alt="${MEDAL_LABEL[tier]}" width="20" height="20">`;
}

/** One-line Flight School / First Flight strip. Prefers `.hint-strip`, else last <br> line. */
function tutorialHintStrip(html: string): string {
  const wrap = document.createElement("div");
  wrap.innerHTML = html;
  const tagged = wrap.querySelector(".hint-strip");
  const taggedText = tagged?.textContent?.replace(/\s+/g, " ").trim();
  if (taggedText) return taggedText;
  const lines = html
    .split(/<br\s*\/?>/i)
    .map((chunk) => {
      const d = document.createElement("div");
      d.innerHTML = chunk;
      return (d.textContent || "").replace(/\s+/g, " ").trim();
    })
    .filter(Boolean);
  if (lines.length > 1) return lines[lines.length - 1];
  return (wrap.textContent || "").replace(/\s+/g, " ").trim();
}

/** DOM overlay screens (menu / pause / game over) in the gold-and-red style. */
export class Ui {
  private root: HTMLElement;
  private pauseBtn: HTMLButtonElement;
  private dailyBoardFull: DailyBoardRow[] | null = null;
  private dailyBoardPinned: DailyBoardRow | null = null;
  private dailyBoardSearchQuery = "";
  private lobbyInfo: DailyLobbyInfo | null = null;
  /** What the arcade menu last painted its account from. */
  private menuAccount: MenuCommunity | null = null;
  /** ui.challenge banner for the next lobby render (null: the lobby is unchanged). */
  private challengeBanner: BannerModel | null = null;

  private challengeBannerPending = false;

  setChallengeBanner(m: BannerModel | null, pending = false): void {
    this.challengeBannerPending = pending;
    this.challengeBanner = m;
  }

  /** Update the banner in place after a late answer: a full lobby render would close an open menu or form. */
  refreshChallengeBanner(m: BannerModel | null): void {
    this.challengeBanner = m;
    const old = document.getElementById("challenge-banner");
    const next = this.challengeBannerEl();
    if (next) old?.replaceWith(next);
    else old?.remove();
  }

  /** Hide the challenge line and button while the link counts as the pilot's own. */
  hideChallengeResult(hide: boolean): void {
    const display = hide ? "none" : "";
    const line = this.root.querySelector<HTMLElement>(".rv-challenge");
    const button = document.getElementById("challenge-back-btn");
    if (line) line.style.display = display;
    if (button) button.style.display = display;
  }

  /** Keep a hidden insertion point when switching pilots while the owner check is pending. */
  private challengeBannerEl(): HTMLElement | null {
    const m = this.challengeBanner;
    if (!m && !this.challengeBannerPending) return null;
    const el = this.el("div", m ? `challenge-banner ${m.kind}` : "", m ? escapeHtml(m.text) : "");
    if (!m) el.style.display = "none";
    el.id = "challenge-banner";
    return el;
  }

  /** Result-screen button: shares the run (the share text carries the link), or asks for a name first. */
  private challengeBackButton(m: ChallengeResultModel | null | undefined): HTMLElement | null {
    if (!m || !m.buttonLabel) return null;
    if (m.needsName) {
      const ask = this.button(m.buttonLabel, false, () => {
        const input = document.querySelector<HTMLInputElement>("#rank-line input.field");
        input?.scrollIntoView({ block: "center" });
        input?.focus();
      });
      ask.id = "challenge-back-btn";
      ask.dataset.asks = "name"; // it follows the name form: held with it, gone without it
      return ask;
    }
    const btn = this.button(m.buttonLabel, false, () => {
      btn.disabled = true;
      void this.cb.onShare().then((outcome) => {
        btn.disabled = false;
        btn.textContent = outcome === "copied" ? "Copied" : outcome === "shared" ? "Sent" : "Couldn't share";
        setTimeout(() => (btn.textContent = m.buttonLabel), 1600);
      });
    });
    btn.id = "challenge-back-btn";
    return btn;
  }

  /** Disable or re-enable Share buttons briefly while a freshly claimed guest mints /c/<code>. */
  setShareButtonsDisabled(disabled: boolean): void {
    for (const btn of this.root.querySelectorAll<HTMLButtonElement>("button.share-btn")) {
      btn.disabled = disabled;
    }
  }

  /** The challenge button that only points at the name form, while there is none (a pilot is asked instead). */
  hideChallengeNameAsk(): void {
    if (document.querySelector("#challenge-back-btn[data-asks='name']")) this.replaceChallengeBack(null);
  }

  /** Disable the challenge button (label kept) while a save is out or the link mints. No-op if absent. */
  holdChallengeBack(): void {
    const old = document.getElementById("challenge-back-btn") as HTMLButtonElement | null;
    if (!old) return;
    if (document.activeElement === old) this.focusRankSlot();
    old.disabled = true;
  }

  /** Undo holdChallengeBack once what it waited for has come. */
  releaseChallengeBack(): void {
    const old = document.getElementById("challenge-back-btn") as HTMLButtonElement | null;
    if (old) old.disabled = false;
  }

  /**
   * Swap the challenge button for the one that works now. Null leaves a hidden marker in its
   * place, so a name form that comes back can offer it again. No-op if the result never had one.
   */
  replaceChallengeBack(m: ChallengeResultModel | null): void {
    const old = document.getElementById("challenge-back-btn");
    if (!old) return;
    let next = this.challengeBackButton(m);
    if (!next) {
      next = this.el("span", "", "");
      next.id = "challenge-back-btn";
      // an empty place for a later button: hidden both ways, so nothing reads it as one
      next.hidden = true;
      next.style.display = "none";
    }
    if (document.activeElement === old) this.focusRankSlot();
    old.replaceWith(next);
  }

  private lobbyWeekServer = new Map<string, ServerDayEntry>();
  private lobbyViewer: object | null = null;
  private lobbyCountdown: ReturnType<typeof setInterval> | null = null;
  private lobbyRulesOpen = false;
  private lobbyMenuKeyHandler: ((e: KeyboardEvent) => void) | null = null;
  /** ui.lobby params for today (null = switch off) and whether this surface may show v3 at all. */
  private lobbyParams: LobbyParams | null = null;
  private lobbyAllowedFlag = false;

  /**
   * Back action for whichever submenu screen is currently showing (Settings,
   * Powers, Feedback, the patrol calendar); null on every top-level screen
   * (Menu, Daily Lobby, Pause, Game Over) that has nothing to back out of.
   * Feeds both the always-visible corner arrow and the Escape key. Cleared
   * on every clear() so top-level screens never inherit a stale submenu's
   * back action.
   */
  private submenuBack: (() => void) | null = null;
  /** The screen element the current submenuBack belongs to, so a screen
   * rendered by ANOTHER class sharing this same #ui root (CommunityUi) can't
   * cause this Escape listener to fire a stale action on top of it. */
  private submenuBackScreen: HTMLElement | null = null;
  /** Latest updates.json entry for the lobby bell / FIELD UPDATE popup. */
  private lobbyFeed: UpdateFeed | null = null;
  private lobbyUpdatesGen = 0;

  constructor(
    private settings: Settings,
    private cb: UiCallbacks,
  ) {
    this.root = document.getElementById("ui")!;
    this.pauseBtn = document.createElement("button");
    this.pauseBtn.id = "pause-btn";
    this.pauseBtn.textContent = "II";
    this.pauseBtn.style.display = "none";
    this.pauseBtn.addEventListener("click", () => this.cb.onPauseRequest());
    document.body.appendChild(this.pauseBtn);

    // Before every other listener: a card or form over a screen takes the keyboard first (see openOverlay)
    window.addEventListener("keydown", (e) => this.onOverlayKey(e), true);
    window.addEventListener("keyup", (e) => {
      if (isEnterOrSpace(e)) this.keyHeldOver = false;
    }, true);

    // Escape backs out of a submenu, one level, same as tapping its corner
    // arrow. Gated on isTypingTarget (a form field wants its own Escape,
    // e.g. clearing itself) and on the submenu's screen still being the one
    // actually on display (guards against staleness if another class wiped
    // #ui in the meantime). Deliberately separate from gameplay pause: the
    // "playing"/"paused" Escape handling lives in Input.onPause and never
    // touches this, so a run's pause/resume is untouched either way.
    window.addEventListener("keydown", (e) => {
      if (e.code !== "Escape") return;
      if (isTypingTarget(e.target)) return;
      if (!this.submenuBack) return;
      if (!this.submenuBackScreen || !this.root.contains(this.submenuBackScreen)) return;
      e.preventDefault();
      const back = this.submenuBack;
      this.submenuBack = null;
      this.submenuBackScreen = null;
      back();
    });
  }

  /** Overlays open now, the front one last. Another class can wipe #ui: read them through `topOverlay`. */
  private overlays: Overlay[] = [];
  /** Enter or Space may still be down from the press that opened or closed an overlay: its repeats press nothing. */
  private keyHeldOver = false;

  private topOverlay(): Overlay | null {
    this.overlays = this.overlays.filter((o) => this.root.contains(o.el));
    return this.overlays[this.overlays.length - 1] ?? null;
  }

  /** Everything in #ui but the front overlay is out of reach while one is up, and in reach again once none is. */
  private syncInert(): void {
    const top = this.topOverlay();
    for (const child of Array.from(this.root.children)) child.toggleAttribute("inert", !!top && child !== top.el);
  }

  /**
   * Put a card or form over the screen. The focus goes to `first`: the dialog itself unless it is a field to
   * type in, never a button, so the key that opened it can press nothing in it.
   */
  private openOverlay(o: Omit<Overlay, "returnTo">, first: HTMLElement = o.dialog): void {
    const at = document.activeElement;
    const returnTo = at instanceof HTMLElement && at !== document.body ? at : null;
    o.dialog.tabIndex = -1;
    if (!this.root.contains(o.el)) this.root.appendChild(o.el);
    this.topOverlay();
    this.overlays.push({ ...o, returnTo });
    this.keyHeldOver = true;
    this.syncInert();
    first.focus({ preventScroll: true });
  }

  /** Take an overlay away. The focus goes back where it was if that is still there, never to another button. */
  private closeOverlay(el: Element | null): void {
    if (!el) return;
    const o = this.overlays.find((x) => x.el === el);
    this.overlays = this.overlays.filter((x) => x !== o);
    el.remove();
    this.syncInert();
    if (!o) return;
    this.keyHeldOver = true;
    this.noteKeysMoved();
    const top = this.topOverlay();
    if (top?.el.contains(document.activeElement)) return;
    const front = this.root.lastElementChild;
    for (const to of [o.returnTo?.isConnected ? o.returnTo : (o.standIn?.() ?? null), top?.dialog ?? null]) {
      if (!to || (top && !top.el.contains(to))) continue;
      to.focus({ preventScroll: true });
      if (document.activeElement === to) return;
    }
    if (front instanceof HTMLElement) this.parkFocus(front);
  }

  /** What Tab can reach in an overlay, in order. */
  private overlayStops(o: Overlay): HTMLElement[] {
    return Array.from(o.el.querySelectorAll<HTMLElement>("button, a[href], textarea, input, select")).filter(
      (c) => !(c as HTMLButtonElement).disabled && !c.closest("[hidden]"),
    );
  }

  private onOverlayKey(e: KeyboardEvent): void {
    const stop = (): void => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const presses = isEnterOrSpace(e);
    if (presses && !e.repeat) this.keyHeldOver = false;
    if (presses && e.repeat && this.keyHeldOver) return stop();
    const top = this.topOverlay();
    // a key that belongs to an input method (its Escape, its Enter) is the field's own
    if (!top || e.isComposing || e.keyCode === 229) return;
    const target = e.target instanceof HTMLElement ? e.target : null;
    if (e.code === "Escape" || e.key === "Escape") {
      stop();
      if (!e.repeat) top.onEscape();
      return;
    }
    if ((e.code === "Tab" || e.key === "Tab") && !e.ctrlKey && !e.altKey && !e.metaKey) {
      stop();
      const stops = this.overlayStops(top);
      if (e.shiftKey) stops.reverse();
      // from the dialog itself (not one of them) the first of the order; a control CSS hides refuses the focus
      const at = stops.indexOf(document.activeElement as HTMLElement);
      for (const next of [...stops.slice(at + 1), ...stops.slice(0, at + 1)]) {
        next.focus();
        if (document.activeElement === next) return;
      }
      top.dialog.focus({ preventScroll: true });
      return;
    }
    if (!presses) return;
    if (!target || !top.el.contains(target)) {
      stop(); // the focus was lost under it: nothing there may take the key
      top.dialog.focus({ preventScroll: true });
    } else if (e.repeat && !isTypingTarget(target)) {
      stop(); // one press, one action
    }
  }

  /** `keep`: an overlay that stays up, untouched, while the screen under it is drawn again. */
  private clear(keep: Element | null = null): void {
    this.stopLobbyCountdown();
    this.hideLobbyMenu();
    if (keep) {
      for (const child of Array.from(this.root.children)) if (child !== keep) child.remove();
    } else {
      if (this.topOverlay()) this.keyHeldOver = true;
      this.root.innerHTML = "";
      this.overlays = [];
      this.stopPatrolTimer();
    }
    this.submenuBack = null;
    this.submenuBackScreen = null;
    this.dailyBoardFull = null;
    this.dailyBoardPinned = null;
    this.dailyBoardSearchQuery = "";
    this.lobbyUpdatesGen += 1;
  }

  /**
   * Register `screen` as a submenu with a back action: wires the always-
   * visible corner arrow (the bottom Back row most screens also have can
   * scroll below the fold on phones) and arms the Escape listener above.
   */
  private makeSubmenu(screen: HTMLElement, onBack: () => void): void {
    const corner = document.createElement("button");
    corner.type = "button";
    corner.className = "corner-btn left";
    corner.title = "Back";
    corner.setAttribute("aria-label", "Back");
    corner.textContent = "BACK";
    corner.addEventListener("click", onBack);
    screen.appendChild(corner);
    this.submenuBack = onBack;
    this.submenuBackScreen = screen;
  }

  hideAll(): void {
    this.clear();
    this.pauseBtn.style.display = "block";
  }

  /** Remove every screen without bringing the in-game pause button back. */
  clearScreens(): void {
    this.clear();
    this.pauseBtn.style.display = "none";
  }

  /** What is in front now. Compare it later to tell whether the pilot has moved on. */
  frontScreen(): Element | null {
    return this.root.lastElementChild;
  }

  /** The screen under any popup. Going to another screen replaces it, a popup does not. */
  baseScreen(): Element | null {
    return this.root.children[0] ?? null;
  }

  /** The daily lobby is in front, with no menu, popup or other screen over it. */
  lobbyInFront(): boolean {
    return this.frontScreen()?.classList.contains("daily-lobby") === true;
  }

  /** The patrol date of the lobby in front, null while anything else is in front. */
  lobbyPatrolDate(): string | null {
    return this.lobbyInFront() ? (this.lobbyInfo?.patrolDate ?? null) : null;
  }

  /** Fade out whatever screen is showing (used by the launch transition). */
  fadeOutScreens(): void {
    this.pauseBtn.style.display = "none";
    for (const el of Array.from(this.root.children)) {
      el.classList.add("fade-out");
    }
  }

  hasPatrolComplete(): boolean {
    return !!document.getElementById("patrol-complete-catcher");
  }

  hidePatrolComplete(): void {
    this.stopPatrolTimer();
    this.closeOverlay(document.getElementById("patrol-complete-catcher"));
  }

  private stopPatrolTimer(): void {
    if (this.patrolReport) window.clearInterval(this.patrolReport.timer);
    this.patrolReport = null;
  }

  /** The day report card on screen: the patrol it is about, its clock, and its check of who and what it shows. */
  private patrolReport: { date: string; timer: number; sync: () => boolean } | null = null;

  /** The patrol whose day report is on screen, null when none is. */
  patrolReportDate(): string | null {
    return this.hasPatrolComplete() ? (this.patrolReport?.date ?? null) : null;
  }

  /** The day, the pilot or the day's best may have changed: the day report card follows, closes or goes. */
  syncPatrolReport(): void {
    if (this.hasPatrolComplete()) this.patrolReport?.sync();
  }

  /** The lobby is on screen, in front or under a card. */
  lobbyShowing(): boolean {
    return this.lobbyInFront() || (!!this.topOverlay() && this.baseScreen()?.classList.contains("daily-lobby") === true);
  }

  /** A form or card that sits over the result or lobby and takes the keyboard (Space and Enter must not fly). */
  modalOpen(): boolean {
    return (
      this.hasPatrolComplete() ||
      !!document.getElementById("field-update-catcher") ||
      !!document.getElementById("creator-note-catcher") ||
      !!this.root.querySelector(".feedback-overlay")
    );
  }

  private isGoldFairness(override?: boolean): boolean {
    if (override !== undefined) return override;
    return dailyFairnessParamsFor(patrolDateStr())?.enforceForGold === true;
  }

  /**
   * Chamfered PATROL COMPLETE overlay. Does not wipe the screen underneath
   * (lobby or game-over). Primary dismisses. Secondary is the App Store CTA.
   */
  showPatrolComplete(opts?: {
    isGold?: boolean;
    fairness?: boolean;
    unrankedOpen?: boolean;
    showGoldOffer?: boolean;
    onDismiss?: () => void;
    /** ui.lobby dayReport: the day's best and what was measured, with its own actions. */
    report?: PatrolReportView;
  }): void {
    this.hidePatrolComplete();
    const fairness = this.isGoldFairness(opts?.fairness);
    const view = opts?.report;
    const catcher = this.el("div", "patrol-complete-catcher", "");
    catcher.id = "patrol-complete-catcher";
    const card = this.el("div", `patrol-complete-modal chamfer${view ? " has-report" : ""}`, "");
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    const heading = this.el("div", "heading gold", PATROL_COMPLETE_TITLE);
    heading.id = "patrol-complete-title";
    card.setAttribute("aria-labelledby", heading.id);
    card.appendChild(heading);
    let onEscape = (): void => {
      this.hidePatrolComplete();
      opts?.onDismiss?.();
    };
    const unlock =
      !opts?.isGold && opts?.showGoldOffer !== false && this.cb.onUnlockGoldPatrol
        ? this.button("Unlock Gold Patrol", false, () => this.cb.onUnlockGoldPatrol?.("patrol_complete"))
        : null;
    const store = !opts?.isGold && appStoreCtaLive() && !isAppBinary() ? document.createElement("a") : null;
    if (store) {
      store.href = APP_STORE_URL;
      store.target = "_blank";
      store.rel = "noopener";
      store.textContent = "Get ORION on iPhone";
    }
    if (view) {
      // the buttons say what is open now: best, clock and actions first, then the other places as small links
      onEscape = this.fillPatrolReport(card, view, onEscape);
      const links = this.el("div", "patrol-report-links", "");
      if (unlock) unlock.className = "link-btn patrol-complete-unlock";
      if (store) store.className = "patrol-report-link";
      for (const link of [unlock, store]) if (link) links.appendChild(link);
      if (links.children.length > 0) card.appendChild(links);
    } else {
      const line1 = fairness && opts?.unrankedOpen ? PATROL_COMPLETE_BODY_1_FAIR : PATROL_COMPLETE_BODY_1;
      const line2 = fairness ? PATROL_COMPLETE_BODY_GOLD_FAIR : PATROL_COMPLETE_BODY_GOLD;
      card.appendChild(this.el("div", "patrol-complete-body", `<p>${line1}</p>${opts?.isGold ? "" : `<p>${line2}</p>`}`));
      const primary = this.button("See You Tomorrow", true, onEscape);
      primary.classList.add("chamfer");
      card.appendChild(primary);
      if (unlock) {
        unlock.classList.add("small-btn", "chamfer", "patrol-complete-unlock");
        card.appendChild(unlock);
      }
      if (store) {
        store.className = "patrol-complete-store chamfer";
        card.appendChild(store);
      }
    }
    catcher.appendChild(card);
    this.openOverlay({ el: catcher, dialog: card, onEscape });
  }

  /**
   * The day report's part of the card, kept true while it is up. Its actions belong to one patrol, one pilot and
   * the best on screen, checked at every press, on the clock, and when main.ts hears of a change (syncPatrolReport):
   * - the patrol closed: the old day keeps its name and its best, and only the way back is left;
   * - another pilot or session: the card goes;
   * - another best: it is shown, and a press on Share meant for the old one shares nothing.
   * Returns what Escape does, the same as the card's own way out.
   */
  private fillPatrolReport(card: HTMLElement, view: PatrolReportView, dismiss: () => void): () => void {
    let shown = view.report;
    let closedHere = false;
    const main = this.el("div", "patrol-report-main", "");
    main.setAttribute("aria-live", "polite");
    const actions = this.el("div", "patrol-report-actions", "");
    const nextLine = this.el("div", "patrol-report-next", "");
    nextLine.setAttribute("aria-live", "off"); // a clock is not news every minute
    card.appendChild(main);
    card.appendChild(actions);

    const leave = (): void => {
      // midnight may have passed since the last sync: the lobby under the card is then the closed day's too
      const rolled = closedHere || (!shown.closed && !!view.closed?.());
      dismiss();
      if (rolled) view.toLobby?.();
    };
    const share = this.button("Share best", true, () => {
      const best = shown.best;
      if (!sync() || !best || shown.best?.score !== best.score || shown.best.run !== best.run) return;
      share.disabled = true;
      card.focus({ preventScroll: true }); // a disabled button drops the focus
      void view.share!().then((outcome) => {
        share.disabled = false;
        if (share.isConnected && document.activeElement === card) share.focus({ preventScroll: true });
        share.textContent = outcome === "copied" ? "Copied!" : outcome === "shared" ? "Shared!" : "Couldn't share";
        window.setTimeout(() => (share.textContent = "Share best"), 1600);
      });
    });
    share.classList.add("chamfer", "patrol-report-share");
    const fly = this.button("Fly unranked", false, () => {
      if (!sync()) return;
      this.hidePatrolComplete();
      view.flyUnranked!();
    });
    fly.classList.add("chamfer", "small-btn", "patrol-report-fly");

    const paint = (): void => {
      const at = document.activeElement;
      const held = at instanceof HTMLElement && actions.contains(at) ? at : null;
      main.innerHTML = "";
      main.appendChild(this.patrolReportBlock(shown));
      if (shown.closed) main.appendChild(this.el("p", "patrol-report-closed", REPORT_CLOSED));
      else {
        nextLine.textContent = nextPatrolLine();
        main.appendChild(nextLine);
      }
      actions.innerHTML = "";
      if (!shown.closed && view.share && shown.best) actions.appendChild(share);
      if (!shown.closed && view.flyUnranked) actions.appendChild(fly);
      const only = actions.children.length === 0;
      const out = this.button(shown.closed ? "Back to lobby" : "See You Tomorrow", only, leave);
      out.classList.add("chamfer", "patrol-report-dismiss");
      if (!only) out.classList.add("small-btn");
      actions.appendChild(out);
      // the focus stays with its own button, and never moves to another one
      if (held) (held.isConnected ? held : card).focus({ preventScroll: true });
    };
    /** True while the card's actions still stand, for what it shows once this returns. */
    const sync = (): boolean => {
      if (shown.closed) {
        if (view.closed && !view.closed()) this.hidePatrolComplete();
        return false;
      }
      if (!view.current()) {
        if (!view.closed?.()) {
          this.hidePatrolComplete();
          return false;
        }
        closedHere = true;
        shown = { ...shown, closed: true };
        paint();
        return false;
      }
      const now = view.fresh?.() ?? shown;
      if (JSON.stringify(now) !== JSON.stringify(shown)) {
        shown = now;
        paint();
      } else nextLine.textContent = nextPatrolLine();
      return true;
    };
    paint();
    // the next patrol clock runs on the Pacific day (DST included)
    const timer = window.setInterval(() => (card.isConnected ? void sync() : this.stopPatrolTimer()), 15_000);
    this.patrolReport = { date: shown.date, timer, sync };
    return leave;
  }

  /** The best of the day, centered, with what is proven about it. Nothing about a run that is not known. */
  private patrolReportBlock(r: DayReport): HTMLElement {
    const block = this.el("div", "patrol-report", "");
    if (!r.best) {
      block.appendChild(this.el("p", "patrol-report-empty", REPORT_NO_RUN));
      return block;
    }
    const kicker = this.el("div", "patrol-report-kicker", reportKicker(r));
    if (r.best.run !== null) kicker.appendChild(this.el("span", "patrol-report-run", ` · Run ${r.best.run}`));
    block.appendChild(kicker);
    const score = this.el("div", "patrol-report-score", formatScore(r.best.score));
    score.setAttribute("aria-label", `Best of the day ${formatScore(r.best.score)}${r.best.run !== null ? `, run ${r.best.run}` : ""}`);
    block.appendChild(score);
    const lines = reportDetailLines(r);
    if (lines.length > 0) {
      const list = this.el("ul", "patrol-report-lines", "");
      for (const line of lines) {
        const li = document.createElement("li");
        li.className = `tone-${line.tone}`;
        li.textContent = line.text;
        list.appendChild(li);
      }
      block.appendChild(list);
    }
    return block;
  }

  /**
   * Web Gold Patrol paywall: monthly vs yearly before Stripe Checkout redirect.
   */
  showGoldPatrolPaywall(
    prices: { monthly: string; yearly: string },
    onSelect: (plan: "monthly" | "yearly") => void,
    onBack: () => void,
    opts?: { fairness?: boolean },
  ): void {
    this.clear();
    this.pauseBtn.style.display = "none";
    const fairness = this.isGoldFairness(opts?.fairness);
    const screen = this.el("div", "screen gold-patrol-paywall", "");
    this.makeSubmenu(screen, onBack);

    const crown = this.el("div", "paywall-crown", "");
    crown.appendChild(this.el("div", "paywall-crown-glow", ""));
    crown.appendChild(this.el("span", "paywall-crown-glyph", "♛"));
    screen.appendChild(crown);

    screen.appendChild(this.el("div", "heading gold small", "GOLD PATROL"));
    screen.appendChild(
      this.el(
        "div",
        "field-hint center",
        fairness
          ? "Full Past-Patrol Archive (140+ daily runs) and personal run history."
          : "Unlimited Daily runs, plus your full patrol archive.",
      ),
    );
    screen.appendChild(this.el("div", "divider", ""));

    const benefits = this.el("div", "paywall-benefits", "");
    const benefitLines: Array<[string, string]> = fairness
      ? [
          ["↻", "Full Past-Patrol Archive (140+ daily runs)"],
          ["▤", "Full personal run history, medals, and streaks"],
          ["★", "Support indie development"],
        ]
      : [
          ["∞", "Unlimited Daily Patrol runs today"],
          ["↻", "Replay any past Daily Patrol with full scores"],
          ["▤", "Full history: attempts, medals, and streaks"],
        ];
    for (const [icon, text] of benefitLines) {
      const row = this.el("div", "paywall-benefit", "");
      row.appendChild(this.el("span", "paywall-benefit-icon", icon));
      row.appendChild(this.el("span", "paywall-benefit-text", text));
      benefits.appendChild(row);
    }
    screen.appendChild(benefits);

    const errorEl = this.el("div", "form-error paywall-error", "");
    errorEl.id = "paywall-error";
    screen.appendChild(errorEl);

    const plans = this.el("div", "paywall-plans", "");
    const monthlyPlan = document.createElement("button");
    monthlyPlan.type = "button";
    monthlyPlan.className = "paywall-plan chamfer";
    monthlyPlan.dataset.plan = "monthly";
    monthlyPlan.dataset.origSub = "per month";
    monthlyPlan.appendChild(this.el("span", "paywall-plan-price", prices.monthly));
    monthlyPlan.appendChild(this.el("span", "paywall-plan-sub", "per month"));
    monthlyPlan.addEventListener("click", () => onSelect("monthly"));
    const yearlyPlan = document.createElement("button");
    yearlyPlan.type = "button";
    yearlyPlan.className = "paywall-plan chamfer featured";
    yearlyPlan.dataset.plan = "yearly";
    yearlyPlan.dataset.origSub = "per year, save 37%";
    yearlyPlan.appendChild(this.el("span", "paywall-plan-badge", "BEST VALUE"));
    yearlyPlan.appendChild(this.el("span", "paywall-plan-price", prices.yearly));
    yearlyPlan.appendChild(this.el("span", "paywall-plan-sub", "per year, save 37%"));
    yearlyPlan.addEventListener("click", () => onSelect("yearly"));
    plans.append(monthlyPlan, yearlyPlan);
    screen.appendChild(plans);

    screen.appendChild(
      this.el(
        "div",
        "paywall-disclosure",
        "Gold Patrol renews automatically until cancelled. Secure checkout by Stripe (USD). Manage or cancel anytime from Settings.",
      ),
    );

    const footer = this.el("div", "paywall-footer", "");
    const terms = document.createElement("a");
    terms.className = "legacy-auth-link";
    terms.href = "https://surviveorion.com/terms.html";
    terms.target = "_blank";
    terms.rel = "noopener";
    terms.textContent = "Terms";
    const privacy = document.createElement("a");
    privacy.className = "legacy-auth-link";
    privacy.href = "https://surviveorion.com/privacy.html";
    privacy.target = "_blank";
    privacy.rel = "noopener";
    privacy.textContent = "Privacy";
    if (isAppBinary()) {
      terms.addEventListener("click", (e) => {
        e.preventDefault();
        postNativeOpenUrl(terms.href);
      });
      privacy.addEventListener("click", (e) => {
        e.preventDefault();
        postNativeOpenUrl(privacy.href);
      });
    }
    footer.append(terms, this.el("span", "paywall-footer-dot", "·"), privacy);
    screen.appendChild(footer);

    this.root.appendChild(screen);
  }

  /** The web Gold Patrol paywall on the page, if any. Every opening is a new element. */
  get paywallScreen(): Element | null {
    return this.root.querySelector(".gold-patrol-paywall");
  }

  /** Update web Gold Patrol paywall plan loading state and inline error banner (replaces window.alert). */
  setPaywallState(opts: { loadingPlan?: "monthly" | "yearly" | null; error?: string | null }): void {
    const screen = this.paywallScreen;
    if (!screen) return;
    if (opts.loadingPlan !== undefined) {
      const btns = screen.querySelectorAll<HTMLButtonElement>("button.paywall-plan");
      for (const btn of btns) {
        const sub = btn.querySelector<HTMLElement>(".paywall-plan-sub");
        if (opts.loadingPlan) {
          btn.disabled = true;
          if (sub) {
            sub.textContent =
              btn.dataset.plan === opts.loadingPlan
                ? "Redirecting to Stripe..."
                : (btn.dataset.origSub ?? sub.textContent ?? "");
          }
        } else {
          btn.disabled = false;
          if (sub && btn.dataset.origSub) sub.textContent = btn.dataset.origSub;
        }
      }
    }
    if (opts.error !== undefined) {
      const err = screen.querySelector<HTMLElement>("#paywall-error");
      if (err) {
        err.textContent = opts.error ?? "";
        if (opts.error) err.scrollIntoView({ block: "nearest" });
      }
    }
  }

  /**
   * Guest Wingmates: explain the panel, then Sign in. Native play keeps
   * jumping straight to PILOT LOGIN (see main.ts onFriends).
   */
  showGuestWingmates(onSignIn: () => void, onBack: () => void): void {
    this.newPage();
    this.pauseBtn.style.display = "none";
    const screen = this.el("div", "screen", "");
    this.makeSubmenu(screen, onBack);
    screen.appendChild(this.el("div", "heading gold small", "WINGMATES"));
    screen.appendChild(this.el("div", "divider", ""));
    screen.appendChild(
      this.el(
        "div",
        "field-hint center",
        "Add pilots by callsign to race their best runs and see their latest flights.",
      ),
    );
    const empty = this.el("div", "empty-state", "");
    empty.appendChild(this.el("div", "empty-state-icon", "✦"));
    empty.appendChild(this.el("div", "empty-state-title", "No wingmates yet"));
    empty.appendChild(this.el("div", "empty-state-body", "Sign in to add wingmates"));
    const btn = this.button("Sign in to add wingmates", true, onSignIn);
    btn.classList.add("small-btn", "chamfer");
    empty.appendChild(btn);
    screen.appendChild(empty);
    const bar = this.tabBarFor("wingmates");
    if (bar) screen.appendChild(bar);
    this.root.appendChild(screen);
  }

  private toggleRow(keys: Array<[BooleanSetting, string]>): HTMLElement {
    const row = document.createElement("div");
    row.className = "toggles";
    for (const [key, label] of keys) {
      const btn = document.createElement("button");
      const paint = (): void => {
        btn.textContent = `${label}: ${this.settings[key] ? "ON" : "OFF"}`;
        btn.classList.toggle("off", !this.settings[key]);
      };
      paint();
      btn.addEventListener("click", () => {
        this.cb.onToggle(key);
        paint();
      });
      row.appendChild(btn);
    }
    return row;
  }

  /**
   * EFFECTS: FULL / LITE (player setting, always visible). LITE trims the
   * screen-wide effects. When the OS asks for reduced motion the game is forced
   * to LITE, so the button reads that and is disabled.
   */
  private effectsRow(): HTMLElement {
    const row = this.el("div", "toggles", "");
    const btn = document.createElement("button");
    const forced = (): boolean => this.settings.effects !== "lite" && effectiveEffects(this.settings) === "lite";
    const paint = (): void => {
      btn.textContent = forced()
        ? "Effects: LITE (reduced motion)"
        : `Effects: ${this.settings.effects === "lite" ? "LITE" : "FULL"}`;
      btn.disabled = forced();
    };
    paint();
    btn.addEventListener("click", () => {
      if (forced()) return;
      this.settings.effects = this.settings.effects === "lite" ? "full" : "lite";
      saveSettings(this.settings);
      paint();
    });
    row.appendChild(btn);
    return row;
  }

  /** Cycle button for Low/Med/High sensitivity settings. */
  private senseButton(key: "tiltSensitivity" | "directSpeed", label: string): HTMLButtonElement {
    const btn = document.createElement("button");
    const paint = (): void => {
      btn.textContent = `${label}: ${SENSE_LABEL[this.settings[key]]}`;
    };
    paint();
    btn.addEventListener("click", () => {
      this.cb.onCycleSense(key);
      paint();
    });
    return btn;
  }

  /**
   * Click-to-rebind rows for each flight action. Listening mode captures the
   * next keydown (Esc cancels unless rebinding Pause).
   */
  private buildKeybindEditor(onChanged: () => void): HTMLElement {
    const wrap = this.el("div", "keybinds", "");
    let listening: KeyAction | null = null;
    let stopListen: (() => void) | null = null;

    const cancelListen = (): void => {
      stopListen?.();
      stopListen = null;
      listening = null;
      paint();
    };

    const paint = (): void => {
      const binds = this.cb.getKeyBindings();
      wrap.innerHTML = "";
      for (const action of KEY_ACTIONS) {
        const row = document.createElement("button");
        row.className = "keybind-row";
        const label = KEY_ACTION_LABELS[action];
        const value =
          listening === action ? "Press a key…" : formatKeyList(binds[action]);
        row.innerHTML = `<span class="k">${label}</span><span class="v">${value}</span>`;
        if (listening === action) row.classList.add("listening");
        row.addEventListener("click", () => {
          if (listening === action) {
            cancelListen();
            return;
          }
          cancelListen();
          listening = action;
          paint();
          const onKey = (e: KeyboardEvent): void => {
            e.preventDefault();
            e.stopPropagation();
            // Esc cancels unless the player is rebinding Pause itself
            if (e.code === "Escape" && action !== "pause") {
              cancelListen();
              return;
            }
            // ignore bare modifiers
            if (
              ["ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "AltLeft", "AltRight", "MetaLeft", "MetaRight"].includes(
                e.code,
              )
            ) {
              return;
            }
            this.cb.onRebind(action, e.code);
            cancelListen();
            onChanged();
          };
          window.addEventListener("keydown", onKey, true);
          stopListen = () => window.removeEventListener("keydown", onKey, true);
        });
        wrap.appendChild(row);
      }
      const reset = this.button("Reset defaults", false, () => {
        cancelListen();
        this.cb.onResetKeyBindings();
        paint();
        onChanged();
      });
      reset.classList.add("small-btn");
      wrap.appendChild(reset);
    };
    paint();
    return wrap;
  }

  hideToast(): void {
    document.getElementById("orion-toast")?.remove();
  }

  /**
   * Transient notice that survives screen changes (lives on <body>, not the
   * screen root). Used for control fallbacks the player must know about.
   */
  toast(message: string, seconds = 7): void {
    this.hideToast();
    const el = this.el("div", "toast", "");
    el.id = "orion-toast";
    el.textContent = message;
    document.body.appendChild(el);
    setTimeout(() => {
      el.classList.add("fade-out");
      setTimeout(() => el.remove(), 600);
    }, seconds * 1000);
  }

  private button(label: string, primary: boolean, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.textContent = label;
    if (primary) btn.className = "primary";
    btn.addEventListener("click", onClick);
    return btn;
  }

  private el(tag: string, className: string, html: string): HTMLElement {
    const e = document.createElement(tag);
    e.className = className;
    e.innerHTML = html;
    return e;
  }

  /** Combined mark + wordmark (`brand/assets/logo/orion-logo-horizontal-gold.svg`). */
  private wordmarkTitle(extraClass = ""): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = extraClass ? `title ${extraClass}` : "title";
    wrap.innerHTML =
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 603 128" role="img" aria-label="ORION" class="wordmark-svg">` +
      `<g transform="translate(0,0) scale(1.28)">` +
      `<g fill="none" stroke="#ffd700" stroke-width="10">` +
      `<path d="M26.71 21.25 A37 37 0 0 1 73.29 21.25"/>` +
      `<path d="M78.75 26.71 A37 37 0 0 1 78.75 73.29"/>` +
      `<path d="M73.29 78.75 A37 37 0 0 1 26.71 78.75"/>` +
      `<path d="M21.25 73.29 A37 37 0 0 1 21.25 26.71"/>` +
      `</g>` +
      `<circle cx="50" cy="50" r="15" fill="#c41e3a"/>` +
      `</g>` +
      `<g transform="translate(172,14)" fill="#ffd700" fill-rule="evenodd">` +
      `<path transform="translate(0,0)" d="M22 0 L56 0 L78 22 L78 78 L56 100 L22 100 L0 78 L0 22 Z M30 22 L48 22 L56 30 L56 70 L48 78 L30 78 L22 70 L22 30 Z"/>` +
      `<path transform="translate(104,0)" d="M0 0 L56 0 L78 22 L78 38 L58 60 L78 100 L48 100 L28 60 L22 60 L22 100 L0 100 Z M22 20 L46 20 L56 30 L46 40 L22 40 Z"/>` +
      `<path transform="translate(203,0)" d="M0 0 L22 0 L22 100 L0 100 Z"/>` +
      `<path transform="translate(249,0)" d="M22 0 L56 0 L78 22 L78 78 L56 100 L22 100 L0 78 L0 22 Z M30 22 L48 22 L56 30 L56 70 L48 78 L30 78 L22 70 L22 30 Z"/>` +
      `<path transform="translate(353,0)" d="M0 22 L22 0 L24 0 L56 58 L56 0 L78 0 L78 78 L56 100 L54 100 L22 42 L22 100 L0 100 Z"/>` +
      `</g></svg>`;
    return wrap;
  }

  private settingsChip(onClick: () => void): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "corner-btn settings-chip chamfer";
    btn.title = "Settings";
    btn.textContent = "Settings";
    btn.addEventListener("click", onClick);
    return btn;
  }

  private static readonly LOBBY_ICON: Record<"bell" | "chat" | "gear" | "rec", string> = {
    bell:
      `<svg viewBox="0 0 24 24" aria-hidden="true">` +
      `<path d="M6.2 9.2a5.8 5.8 0 0 1 11.6 0c0 3.6.9 5.4 1.6 6.4H4.6c.7-1 1.6-2.8 1.6-6.4Z" fill="none" stroke="currentColor" stroke-width="1.7"/>` +
      `<path d="M10 18.2a2 2 0 0 0 4 0" fill="none" stroke="currentColor" stroke-width="1.7"/>` +
      `</svg>`,
    chat:
      `<svg viewBox="0 0 24 24" aria-hidden="true">` +
      `<path d="M5.4 7.4a1.6 1.6 0 0 1 1.6-1.6h11.6a1.6 1.6 0 0 1 1.6 1.6v7.6a1.6 1.6 0 0 1-1.6 1.6H9.2L5.4 19.2Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>` +
      `<path d="M8.4 9.6h7.2M8.4 12.6h4.8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>` +
      `</svg>`,
    gear:
      `<svg viewBox="0 0 24 24" aria-hidden="true">` +
      `<path d="M10.46 6.05L10.88 3.52L13.12 3.52L13.54 6.05L15.12 6.7L17.2 5.22L18.78 6.8L17.3 8.88L17.95 10.46L20.48 10.88L20.48 13.12L17.95 13.54L17.3 15.12L18.78 17.2L17.2 18.78L15.12 17.3L13.54 17.95L13.12 20.48L10.88 20.48L10.46 17.95L8.88 17.3L6.8 18.78L5.22 17.2L6.7 15.12L6.05 13.54L3.52 13.12L3.52 10.88L6.05 10.46L6.7 8.88L5.22 6.8L6.8 5.22L8.88 6.7Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>` +
      `<circle cx="12" cy="12" r="2.6" fill="none" stroke="currentColor" stroke-width="1.7"/>` +
      `</svg>`,
    rec:
      `<svg viewBox="0 0 24 24" aria-hidden="true">` +
      `<circle cx="12" cy="12" r="7.2" fill="none" stroke="currentColor" stroke-width="1.7"/>` +
      `<circle class="rec-disc" cx="12" cy="12" r="3.6" fill="currentColor"/>` +
      `</svg>`,
  };

  private lobbyIconBtn(
    kind: "bell" | "chat" | "gear",
    title: string,
    onClick: () => void,
  ): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `lobby-icon-btn chamfer lobby-icon-${kind}`;
    btn.title = title;
    btn.setAttribute("aria-label", title);
    btn.innerHTML = Ui.LOBBY_ICON[kind];
    if (kind === "bell") {
      const pill = this.el("span", "update-pill", "");
      pill.hidden = true;
      btn.appendChild(pill);
    }
    btn.addEventListener("click", onClick);
    return btn;
  }

  private buildTierChip(
    tier: "free" | "premium" | "admin",
    onGoPremium: () => void,
    openSettings: () => void,
  ): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    if (tier === "free") {
      btn.className = "lobby-icon-btn chamfer tier-chip tier-chip-free";
      btn.title = "Activate Gold Patrol";
      btn.setAttribute("aria-label", "Activate Gold Patrol");
      btn.innerHTML =
        `<svg class="tier-chip-icon" viewBox="0 0 24 24" aria-hidden="true">` +
        `<path d="M4 18h16M5 18l-1.4-8.4L9 13l3-6 3 6 5.4-3.4L19 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>` +
        `<span class="tier-chip-label">ACTIVATE</span>`;
      btn.addEventListener("click", onGoPremium);
    } else if (tier === "premium") {
      btn.className = "lobby-icon-btn chamfer tier-chip tier-chip-premium";
      btn.title = "Gold Patrol active";
      btn.setAttribute("aria-label", "Gold Patrol active. Open Settings.");
      btn.innerHTML = `<span class="tier-chip-label">PREMIUM</span>`;
      btn.addEventListener("click", openSettings);
    } else {
      btn.className = "lobby-icon-btn chamfer tier-chip tier-chip-crew";
      btn.title = "CREW";
      btn.setAttribute("aria-label", "CREW access. Open Settings.");
      btn.innerHTML = `<span class="tier-chip-label">CREW</span>`;
      btn.addEventListener("click", openSettings);
    }
    return btn;
  }

  /** CREW / clipInbox only. Same toggle as Settings "Recording mode". */
  private recordingModeIconBtn(): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "lobby-icon-btn chamfer lobby-icon-rec";
    btn.innerHTML = Ui.LOBBY_ICON.rec;
    const pill = this.el("span", "rec-mode-pill", "REC");
    btn.appendChild(pill);
    const paint = (): void => {
      const on = this.settings.recordingMode;
      btn.classList.toggle("rec-on", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      const label = on ? "Recording mode on" : "Recording mode";
      btn.setAttribute("aria-label", label);
      btn.title = label;
      pill.hidden = !on;
    };
    paint();
    btn.addEventListener("click", () => {
      this.cb.onToggle("recordingMode");
      paint();
    });
    return btn;
  }

  /** An entry of the feed this page may list that the pilot has not opened. */
  private updateUnread(): boolean {
    return !!this.lobbyFeed && feedUnread(this.lobbyFeed, loadLastSeenUpdateId());
  }

  /** ui.lobby dayReport / creatorContact / updatesDot on this page right now. */
  private dayUi(): DayUiFeatures {
    return this.cb.dayFeatures?.() ?? { dayReport: false, creatorContact: false, updatesDot: false, creatorNote: false };
  }

  private paintUpdatePill(): void {
    const unread = this.updateUnread();
    for (const dot of this.root.querySelectorAll(".whats-new-dot")) (dot as HTMLElement).hidden = !unread;
    // With the lobby v3 tab bar the dot lives on the PILOT tab; otherwise today's targets.
    const tabPills = this.root.querySelectorAll(".tab-pilot .update-pill");
    const pills = tabPills.length > 0 ? tabPills : this.root.querySelectorAll(".update-pill");
    for (const pill of pills) {
      (pill as HTMLElement).hidden = !unread;
    }
  }

  hideFieldUpdate(): void {
    this.closeOverlay(document.getElementById("field-update-catcher"));
  }

  /**
   * Non-blocking FIELD UPDATE overlay. Writes lastSeen on dismiss so the
   * same id never auto-fires again. Bell re-opens the latest entry anytime.
   */
  showFieldUpdate(update: GameUpdate, opts?: { persistOnDismiss?: boolean; clearPillNow?: boolean }): void {
    this.hideFieldUpdate();
    if (opts?.clearPillNow) {
      const pill = this.root.querySelector(".lobby-icon-bell .update-pill") as HTMLElement | null;
      if (pill) pill.hidden = true;
    }
    const catcher = this.el("div", "field-update-catcher", "");
    catcher.id = "field-update-catcher";
    const card = this.el("div", "field-update-modal chamfer", "");
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-label", `Field update: ${update.title}`);
    card.appendChild(this.el("div", "heading gold", "FIELD UPDATE"));
    card.appendChild(this.el("div", "field-update-date", escapeHtml(update.date)));
    card.appendChild(this.el("div", "field-update-title", escapeHtml(update.title)));
    const list = document.createElement("ul");
    list.className = "field-update-body";
    for (const line of update.body) {
      const item = document.createElement("li");
      item.textContent = line;
      list.appendChild(item);
    }
    card.appendChild(list);
    if (update.link) {
      const more = document.createElement("a");
      more.className = "field-update-more";
      more.href = update.link;
      more.target = "_blank";
      more.rel = "noopener";
      more.textContent = "See more →";
      if (isAppBinary()) {
        const href = update.link;
        more.addEventListener("click", (e) => {
          e.preventDefault();
          postNativeOpenUrl(href);
        });
      }
      card.appendChild(more);
    }
    const dismiss = (): void => {
      if (opts?.persistOnDismiss !== false) saveLastSeenUpdateId(update.id);
      this.hideFieldUpdate();
      this.paintUpdatePill();
    };
    const gotIt = this.button("GOT IT", true, dismiss);
    gotIt.classList.add("chamfer");
    card.appendChild(gotIt);
    catcher.appendChild(card);
    this.openOverlay({ el: catcher, dialog: card, onEscape: dismiss });
  }

  private bootLobbyUpdates(): void {
    const gen = ++this.lobbyUpdatesGen;
    void fetchUpdateFeed((f) => this.cb.updateFeatureOn?.(f) === true)
      .then((feed) => {
        if (gen !== this.lobbyUpdatesGen) return;
        if (!this.root.querySelector(".daily-lobby")) return;
        this.lobbyFeed = feed;
        this.paintUpdatePill();
        const latest = feed.latest;
        if (!latest) return;
        const lastSeen = loadLastSeenUpdateId();
        const runCount = loadRunCount();
        // with the lobby's own "What's new" line, an ordinary entry gets its dot and nothing opens by itself
        if (this.dayUi().updatesDot || !feedAutoShow(feed, lastSeen, runCount)) {
          if (lastSeen === null && runCount === 0) {
            saveLastSeenUpdateId(latest.id);
            this.paintUpdatePill();
          }
          return;
        }
        const info = this.lobbyInfo;
        const phase = info ? lobbyPhase(info, runCount) : "pre";
        if (phase !== "pre") {
          this.paintUpdatePill();
          return;
        }
        if (this.cb.launchPending()) return; // still unread: the bell has it, and the next lobby shows it
        // never over PATROL COMPLETE or another card: it stays unread for the next lobby
        if (this.modalOpen()) return;
        this.showFieldUpdate(latest, { persistOnDismiss: true, clearPillNow: true });
      })
      .catch(() => {});
  }

  private openLatestFieldUpdate(): void {
    const show = (update: GameUpdate): void => {
      this.showFieldUpdate(update, { persistOnDismiss: true, clearPillNow: true });
    };
    if (this.lobbyFeed?.latest) {
      show(this.lobbyFeed.latest);
      return;
    }
    const gen = this.lobbyUpdatesGen;
    const from = this.frontScreen();
    const failed = (): void => {
      // a late answer never opens over a screen the pilot has moved to
      if (gen !== this.lobbyUpdatesGen || this.frontScreen() !== from) return;
      // with the label on screen, never a blank press: say it could not load (nothing is marked read)
      if (this.dayUi().updatesDot) this.showFieldUpdateUnavailable();
    };
    void fetchUpdateFeed((f) => this.cb.updateFeatureOn?.(f) === true)
      .then((feed) => {
        this.lobbyFeed = feed;
        this.paintUpdatePill();
        if (gen !== this.lobbyUpdatesGen || this.frontScreen() !== from) return;
        if (feed.latest) show(feed.latest);
        else failed();
      })
      .catch(failed);
  }

  /** The feed could not be read: a plain card instead of nothing. */
  private showFieldUpdateUnavailable(): void {
    this.hideFieldUpdate();
    const catcher = this.el("div", "field-update-catcher", "");
    catcher.id = "field-update-catcher";
    const card = this.el("div", "field-update-modal chamfer", "");
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-label", "What's new");
    card.appendChild(this.el("div", "heading gold", "WHAT'S NEW"));
    card.appendChild(this.el("div", "field-update-title", "Field updates could not load right now. Try again in a moment."));
    const close = (): void => this.hideFieldUpdate();
    const gotIt = this.button("GOT IT", true, close);
    gotIt.classList.add("chamfer");
    card.appendChild(gotIt);
    catcher.appendChild(card);
    this.openOverlay({ el: catcher, dialog: card, onEscape: close });
  }

  /**
   * The note from Lucas (ui.lobby creatorNote), on the field update's card. Whether and when it opens is main.ts's.
   * `challenge`: the pilot's own challenge link is ready to go out with today's best.
   */
  showCreatorNote(opts: { challenge: boolean }): void {
    const contact = this.dayUi().creatorContact;
    const catcher = this.el("div", "field-update-catcher", "");
    catcher.id = "creator-note-catcher";
    const card = this.el("div", "field-update-modal creator-note chamfer", "");
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-label", "A note from Lucas");
    const body = this.el("div", "creator-note-body", "");
    body.id = "creator-note-body";
    card.setAttribute("aria-describedby", body.id);
    const mail = `<a class="creator-note-mail" href="mailto:${CREATOR_NOTE_EMAIL}">${CREATOR_NOTE_EMAIL}</a>`;
    for (const line of creatorNoteLines(contact)) body.appendChild(this.el("p", "", escapeHtml(line).replace("{email}", mail)));
    card.appendChild(body);
    const close = (): void => this.closeOverlay(catcher);
    if (contact) {
      const talk = this.button(CREATOR_CONTACT_LABEL, true, () => {
        close();
        this.showFeedback(null);
      });
      talk.classList.add("chamfer");
      card.appendChild(talk);
    }
    if (opts.challenge) {
      const send = this.shareButton("Send a challenge link");
      send.classList.add("small-btn");
      send.addEventListener("click", () => card.focus({ preventScroll: true })); // a disabled button drops the focus
      card.appendChild(send);
    }
    const quiet = this.el("button", "link-btn", "Close") as HTMLButtonElement;
    quiet.type = "button";
    quiet.addEventListener("click", close);
    card.appendChild(quiet);
    catcher.appendChild(card);
    this.openOverlay({ el: catcher, dialog: card, onEscape: close });
  }

  private appStoreBadge(): HTMLElement {
    const wrap = this.el("div", "lobby-app-store", "");
    const store = document.createElement("a");
    store.className = "app-store-badge";
    store.href = APP_STORE_URL;
    store.target = "_blank";
    store.rel = "noopener";
    store.setAttribute("aria-label", "Download on the App Store");
    const img = document.createElement("img");
    img.src = "/app-store-badge.svg";
    img.alt = "Download on the App Store";
    img.width = 180;
    img.height = 60;
    store.appendChild(img);
    wrap.appendChild(store);
    wrap.appendChild(this.el("div", "app-store-hint", "Daily reminder on your phone"));
    return wrap;
  }

  private lobbyStackButton(
    label: string,
    onClick: () => void,
    opts?: { sub?: string; notif?: boolean; extraClass?: string },
  ): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `menu-mode-btn training lobby-stack-btn chamfer${opts?.extraClass ? ` ${opts.extraClass}` : ""}`;
    btn.innerHTML = opts?.sub
      ? `<span class="daily-name">${escapeHtml(label)}</span><span class="daily-sub">${escapeHtml(opts.sub)}</span>`
      : `<span class="daily-name">${escapeHtml(label)}</span>`;
    if (opts?.notif) btn.appendChild(this.el("span", "notif-dot", ""));
    btn.addEventListener("click", onClick);
    return btn;
  }

  /** Share-result button with inline outcome feedback (Shared! / Copied!). */
  private shareButton(label = "Share result"): HTMLButtonElement {
    const btn = this.button(label, false, () => {
      btn.disabled = true;
      void this.cb.onShare().then((outcome) => {
        btn.disabled = false;
        btn.textContent =
          outcome === "copied" ? "Copied!" : outcome === "shared" ? "Shared!" : "Couldn't share";
        setTimeout(() => (btn.textContent = label), 1600);
      });
    });
    btn.classList.add("share-btn", "chamfer");
    return btn;
  }

  /** STORY button (ui.result.stories): shares the 1080x1920 card, or downloads PNG if file share is unavailable. */
  private storyButton(): HTMLButtonElement {
    const btn = this.button("Story", false, () => {
      btn.disabled = true;
      const downloadFallback = !isAppBinary() && !canShareFiles();
      void (this.cb.onShareStory?.() ?? Promise.resolve("failed" as const)).then((outcome) => {
        btn.disabled = false;
        btn.textContent =
          outcome === "copied"
            ? "Copied!"
            : outcome === "shared"
              ? downloadFallback
                ? "Saved PNG!"
                : "Shared!"
              : "Couldn't share";
        setTimeout(() => (btn.textContent = "Story"), 1600);
      });
    });
    btn.classList.add("share-btn", "story-btn", "chamfer");
    return btn;
  }

  /** Save-clip button for the opt-in local recording feature (see recorder.ts). */
  private saveClipButton(): HTMLButtonElement {
    const btn = this.button("Save clip", false, () => {
      btn.disabled = true;
      btn.textContent = "Saving...";
      void this.cb.onSaveClip().then((outcome) => {
        btn.textContent = outcome ? "Saved!" : "Couldn't save clip";
        setTimeout(() => {
          btn.textContent = "Save clip";
          btn.disabled = false;
        }, 1600);
      });
    });
    btn.classList.add("share-btn");
    return btn;
  }

  private sendInboxButton(): HTMLButtonElement {
    const btn = this.button("Send to inbox", false, () => {
      btn.disabled = true;
      btn.textContent = "Sending...";
      void this.cb.onSendToInbox().then((ok) => {
        btn.textContent = ok ? "Sent!" : "Couldn't send";
        setTimeout(() => {
          btn.textContent = "Send to inbox";
          btn.disabled = false;
        }, 1800);
      });
    });
    btn.classList.add("share-btn");
    return btn;
  }

  /**
   * Daily lobby briefing card: today's mutator(s) (name + flavor briefing +
   * hudRule in the subline slot, 2 on UTC Sundays) and today's medal score
   * thresholds, shown before launch. Patrol Calendar keeps the full subline.
   */
  private mutatorBriefingCard(
    mutators: Mutator[],
    thresholds: MedalThresholds,
    preview?: boolean,
    previewDate?: string,
  ): HTMLElement {
    const wrap = this.el("div", "mutator-card-wrap", "");
    wrap.appendChild(this.el("div", "mutator-card-glow", ""));
    const card = this.el("div", "mutator-card chamfer", "");
    if (preview) {
      const label = previewDate ? `PREVIEW · ${previewDate}` : "PREVIEW";
      card.appendChild(this.el("div", "preview-badge chamfer", label));
    }
    card.appendChild(this.el("div", "mutator-overline", "Today's briefing"));
    for (const m of mutators) {
      card.appendChild(
        this.el(
          "div",
          "mutator-row",
          `<span class="mutator-name">${escapeHtml(m.name)}</span>` +
            `<span class="mutator-briefing">${escapeHtml(m.briefing)}</span>` +
            `<span class="mutator-subline">${escapeHtml(m.hudRule)}</span>`,
        ),
      );
    }
    card.appendChild(
      this.el(
        "div",
        "medal-thresholds",
        `<span class="medal-pip copper">${medalIconHtml("copper")} ${MEDAL_LABEL.copper} ${fmtScoreShort(thresholds.copper)}</span>` +
          `<span class="medal-pip silver">${medalIconHtml("silver")} ${MEDAL_LABEL.silver} ${fmtScoreShort(thresholds.silver)}</span>` +
          `<span class="medal-pip gold">${medalIconHtml("gold")} ${MEDAL_LABEL.gold} ${fmtScoreShort(thresholds.gold)}</span>`,
      ),
    );
    wrap.appendChild(card);
    return wrap;
  }

  /** Lucas-only: pick a future patrol to record before it goes live. */
  private rehearsalDayPicker(info: DailyLobbyInfo): HTMLElement {
    const wrap = this.el("div", "creator-days", "");
    wrap.appendChild(this.el("div", "creator-days-label", "CREW REHEARSAL"));
    const select = document.createElement("select");
    select.className = "creator-day-select";
    const live = document.createElement("option");
    live.value = "";
    live.textContent = "Live today";
    select.appendChild(live);
    for (const day of info.upcomingDays ?? []) {
      const opt = document.createElement("option");
      opt.value = day.date;
      opt.textContent = `${day.date} · ${day.names}`;
      select.appendChild(opt);
    }
    select.value = info.previewDate ?? "";
    select.addEventListener("change", () => {
      this.cb.onRehearseDay(select.value || null);
    });
    wrap.appendChild(select);
    wrap.appendChild(
      this.el("div", "field-hint center", "Unlimited, not scored. Same mutators pilots will get that day."),
    );
    return wrap;
  }

  /** Daily lobby identity: signed-out Sign in, or the viewer's callsign. */
  private lobbyPilotBadge(info: DailyLobbyInfo): HTMLElement {
    const badge = document.createElement("button");
    badge.className = "pilot-badge";
    badge.type = "button";
    if (info.callsign) {
      const flag = info.country ? `${countryFlag(info.country)} ` : "";
      const name = escapeHtml(sanitizeCallsignForDisplay(info.callsign));
      const tier = info.tier ?? (info.unlimitedDaily ? "premium" : "free");
      const premiumMark =
        tier === "premium" || tier === "admin"
          ? `<span class="pilot-badge-premium">◆</span>`
          : "";
      badge.innerHTML =
        `<span class="wing">✦</span> ${flag}<b>${name}${premiumMark}</b> <span class="sub">pilot profile</span>`;
      badge.title = "Pilot profile";
      if ((info.pendingFriends ?? 0) > 0) {
        badge.appendChild(this.el("span", "notif-dot", ""));
      }
      badge.addEventListener("click", () => this.cb.onProfile());
    } else {
      badge.innerHTML =
        `<span class="wing">✦</span> Sign in <span class="sub">save your score, find wingmates</span>`;
      badge.title = "Sign in";
      badge.addEventListener("click", () => this.cb.onCrewSignIn());
    }
    return badge;
  }

  private menuBadge(community: MenuCommunity): HTMLElement {
    const badge = document.createElement("button");
    badge.className = "pilot-badge";
    badge.innerHTML = community.callsign
      ? `<span class="wing">✦</span> <b>${community.callsign.replace(/[&<>]/g, "")}</b> <span class="sub">pilot profile</span>`
      : `<span class="wing">✦</span> Pilot login <span class="sub">join the leaderboards</span>`;
    badge.addEventListener("click", () => this.cb.onProfile());
    return badge;
  }

  /** The arcade menu's account changed: its pages go back to the new one, and the badge in front follows. */
  refreshMenu(next: MenuCommunity, paint: boolean): void {
    if (!this.menuAccount) return;
    Object.assign(this.menuAccount, next);
    if (paint && next.callsign !== null) this.swapIfChanged(this.root.querySelector(".pilot-badge"), this.menuBadge(next));
  }

  showMenu(bestScore: number, touchDevice: boolean, community?: MenuCommunity): void {
    this.menuAccount = community ?? null;
    this.clear();
    this.pauseBtn.style.display = "none";

    const screen = this.el("div", "screen menu", "");
    screen.appendChild(this.wordmarkTitle());
    screen.appendChild(this.el("div", "subtitle", "Survive the swarm"));
    screen.appendChild(this.el("div", "divider", ""));

    if (bestScore > 0) {
      screen.appendChild(
        this.el(
          "div",
          "stats",
          `<div><span class="label">Best score</span><span class="value">${Math.floor(bestScore).toLocaleString()}</span></div>`,
        ),
      );
    }

    const launch = this.button("Launch: Classic", true, () => this.cb.onPlay("classic"));
    launch.classList.add("launch");
    screen.appendChild(launch);

    // Iron Rain: flat max-difficulty endurance for pilots past the warm-up
    const ironRain = this.el("button", "menu-mode-btn ironrain", "");
    ironRain.innerHTML =
      `<span class="daily-name">⚙ Iron Rain</span>` +
      `<span class="daily-sub">max difficulty from second zero. Skip the warm-up, its own board</span>`;
    ironRain.addEventListener("click", () => this.cb.onPlay("ironrain"));
    screen.appendChild(ironRain);

    // Daily Patrol: everyone flies the same swarm today, one shared board
    if (community && community.callsign !== null) {
      const daily = document.createElement("button");
      daily.className = "daily-btn";
      daily.innerHTML =
        `<span class="daily-name">☀ Daily Patrol</span>` +
        `<span class="daily-sub">everyone flies the same swarm. Its own board, resets at ${dailyResetLabel()}</span>` +
        `<span class="daily-hint" id="daily-hint"></span>`;
      daily.addEventListener("click", () => this.cb.onDaily());
      screen.appendChild(daily);
    }

    const learnRow = this.el("div", "menu-row", "");
    const howTo = this.button("How to play", false, () => this.cb.onTutorial());
    howTo.classList.add("small-btn");
    const powers = this.button("Powers", false, () =>
      this.showPowers(() => this.showMenu(bestScore, touchDevice, community)),
    );
    powers.classList.add("small-btn");
    learnRow.append(howTo, powers);
    screen.appendChild(learnRow);

    // community row (only when the server is reachable)
    if (community && community.callsign !== null) {
      const row = this.el("div", "menu-row", "");
      row.appendChild(this.button("Leaderboard", false, () => this.cb.onWorldArena()));
      row.appendChild(this.button("Arenas", false, () => this.cb.onArenas()));
      const friends = this.button("Wingmates", false, () => this.cb.onFriends());
      if ((community.pendingFriends ?? 0) > 0) {
        friends.appendChild(this.el("span", "notif-dot", ""));
      }
      row.appendChild(friends);
      screen.appendChild(row);

      screen.appendChild(this.menuBadge(community));
    }

    screen.appendChild(
      this.settingsChip(() =>
        this.showSettings(touchDevice, () => this.showMenu(bestScore, touchDevice, community), community),
      ),
    );

    this.root.appendChild(screen);
  }

  /**
   * Daily-only site lobby: slim header + TODAY hero, board card, my patrols.
   * Secondaries live in one menu. Gold Patrol upsell only when attempts run out.
   */
  showDailyLobby(info: DailyLobbyInfo, viewer = this.lobbyViewer): void {
    // Submenus reuse this lobby. A new sign-in must start without the old pilot's rows.
    if (viewer !== this.lobbyViewer) {
      this.lobbyViewer = viewer;
      this.lobbyWeekServer = new Map();
      this.dailyBoardFull = null;
      this.dailyBoardPinned = null;
      this.dailyBoardSearchQuery = "";
    }
    // nor does a new patrol start with the rows of the one before
    if (info.patrolDate !== this.lobbyInfo?.patrolDate) {
      this.dailyBoardFull = null;
      this.dailyBoardPinned = null;
    }
    if (this.lobbyParams && this.lobbyAllowed()) return this.showDailyLobbyV3(info);
    this.showDailyLobbyCurrent(info);
  }

  /**
   * The day's count or best changed while the lobby, or a screen opened from it, is up. The last
   * lobby's info is updated where it stands, so every way back paints the new day. If the lobby is
   * in front, only what changed is repainted: no refetch, popup, scroll or open menu. A lobby left
   * in the other layout is painted again whole, from the same info and board.
   */
  refreshDailyLobby(next: DailyLobbyInfo, paint = true, switched = false): void {
    const info = this.lobbyInfo;
    if (!info) return;
    const was = { ...info };
    const phase = lobbyPhase(info, loadRunCount());
    Object.assign(info, next);
    if (was.patrolDate) info.patrolDate = was.patrolDate; // mended in place, it is still that day's lobby (see syncLobbyDay)
    const screen = this.root.querySelector<HTMLElement>(".daily-lobby");
    if (!screen || !paint) return;
    // the layout changed under it, as when a crew preview ends: its parts cannot be mended one by one
    if (screen.classList.contains("lobby-v3") !== (!!this.lobbyParams && this.lobbyAllowed())) return this.showDailyLobby(info);

    const bestMoved = JSON.stringify(info.best) !== JSON.stringify(was.best);
    const countMoved = was.attemptsLeft !== info.attemptsLeft;
    const pilotMoved = switched || was.callsign !== info.callsign;
    const actionsMoved = (
      ["tier", "unlimitedDaily", "showWebGoldPatrol", "canFlyUnranked", "creator", "preview", "previewDate", "maxAttempts"] as const
    ).some((k) => was[k] !== info[k]);
    const sub = screen.querySelector(".lobby-launch-sub");
    const block = screen.querySelector(".lobby-result");
    if (!actionsMoved && lobbyPhase(info, loadRunCount()) === phase && !!block === !!info.best) {
      // same buttons: leave them be, a press on one may be under way
      if (block && bestMoved) block.replaceWith(this.resultBlock(info, phase));
      if (sub && countMoved) sub.innerHTML = this.launchSubHtml(info, phase);
    } else if (actionsMoved || bestMoved || countMoved || was.online !== info.online) {
      this.replaceLobbyHero(screen, info);
    }
    this.syncLobbyHeader(screen, info);
    this.syncLobbyOrders(screen);
    if (bestMoved || pilotMoved) {
      this.setLobbyWeekServer([...this.lobbyWeekServer.values()]);
      this.renderLobbyBoard(info);
      this.refreshLobbyHeroRank(info);
    }
  }

  /**
   * The account behind the lobby changed: its profile loaded, or (`switched`) another sign-in took
   * over. Then the week and the place of the one before go, and the public rows stay.
   */
  refreshLobbyPilot(next: DailyLobbyInfo, switched: boolean, paint: boolean): void {
    if (switched) {
      this.lobbyWeekServer = new Map();
      this.dailyBoardPinned = null;
      this.dailyBoardFull = this.dailyBoardFull?.map((r) => ({ ...r, isMe: r.callsign === next.callsign })) ?? null;
    }
    this.refreshDailyLobby(next, paint, switched);
    if (switched && paint) this.renderDailyBoardRows();
  }

  /** A lobby button's role and words: what the same control has in another paint of the lobby. */
  private lobbyControlKey(b: Element): string {
    return `${b.className}|${(b.textContent ?? "").trim()}`;
  }

  /**
   * Paint the lobby again with `paint` (for another pilot, or a new day). Focus held on one of its buttons
   * goes to the same control in the new lobby, the same role with the same words, and only then: a key meant
   * for one button never presses another. Focus parked on the lobby itself is parked on the new one. Focus
   * held nowhere in the lobby is left where it was.
   */
  repaintLobbyKeepingFocus(paint: () => void): void {
    const screen = this.root.querySelector<HTMLElement>(".daily-lobby");
    const held = document.activeElement;
    const parked = !!screen && held === screen;
    const key = screen && held && held !== screen && held.tagName === "BUTTON" && screen.contains(held) ? this.lobbyControlKey(held) : null;
    paint();
    if (key === null && !parked) return;
    const fresh = this.root.querySelector<HTMLElement>(".daily-lobby");
    const same = fresh && key !== null ? Array.from(fresh.querySelectorAll<HTMLElement>("button")).find((b) => this.lobbyControlKey(b) === key) : undefined;
    if (same) same.focus({ preventScroll: true });
    else if (fresh) this.parkFocus(fresh);
  }

  /**
   * The patrol day turned under the lobby in front: `paint` brings the new one, by itself. For a moment it
   * takes no press, because Launch Patrol now stands where the old day's Fly unranked was.
   */
  turnLobbyDay(paint: () => void): void {
    this.repaintLobbyKeepingFocus(paint);
    const fresh = this.root.querySelector<HTMLElement>(".daily-lobby");
    if (!fresh) return;
    const drop = (e: Event): void => {
      e.preventDefault();
      e.stopPropagation();
    };
    fresh.addEventListener("click", drop, true);
    window.setTimeout(() => fresh.removeEventListener("click", drop, true), LOBBY_TURN_HOLD_MS);
  }

  /** Put `fresh` where `old` is. Focus held there stays at that spot. */
  private swapInPlace(old: HTMLElement, fresh: HTMLElement): void {
    const focused = old.contains(document.activeElement);
    old.replaceWith(fresh);
    if (focused) this.parkFocus(fresh.tagName === "BUTTON" ? fresh.parentElement! : fresh);
  }

  /** Never onto a button: the key meant for the old one would press the new one. */
  private parkFocus(host: HTMLElement): void {
    host.tabIndex = -1;
    host.focus({ preventScroll: true });
  }

  /** The same, only if it reads differently now. */
  private swapIfChanged(old: HTMLElement | null, fresh: HTMLElement): void {
    if (old && old.outerHTML !== fresh.outerHTML) this.swapInPlace(old, fresh);
  }

  /** Header controls that changed are replaced one by one; the others keep their focus and press. */
  private syncLobbyHeader(screen: HTMLElement, info: DailyLobbyInfo): void {
    const model = screen.classList.contains("lobby-v3") ? this.lobbyModel(info) : null;
    const fresh = model ? this.lobbyV3Header(info, model) : this.lobbyHeader(info);
    screen.classList.toggle("has-rec", !!info.creator);
    if (model) this.swapIfChanged(screen.querySelector(".v3-id"), fresh.querySelector<HTMLElement>(".v3-id")!);
    const group = model ? ".v3-header-right" : ".lobby-header-icons";
    const host = screen.querySelector<HTMLElement>(group);
    if (!host) return;
    const focused = host.contains(document.activeElement);
    let at = host.firstElementChild;
    for (const want of Array.from(fresh.querySelector(group)!.children)) {
      let kept = at;
      while (kept && kept.outerHTML !== want.outerHTML) kept = kept.nextElementSibling;
      if (!kept) {
        host.insertBefore(want, at);
        continue;
      }
      while (at !== kept) {
        const gone: Element = at!;
        at = gone.nextElementSibling;
        gone.remove();
      }
      at = kept.nextElementSibling;
    }
    while (at) {
      const gone: Element = at;
      at = gone.nextElementSibling;
      gone.remove();
    }
    if (focused && !host.contains(document.activeElement)) this.parkFocus(host);
  }

  /** Lobby v3's orders, or null while the switch is off. */
  private lobbyOrders(): HTMLElement | null {
    const orders = ordersPanel(ordersTodayView());
    if (!orders) return null;
    const slot = this.el("div", "v3-orders", "");
    slot.appendChild(orders);
    return slot;
  }

  private syncLobbyOrders(screen: HTMLElement): void {
    const side = screen.querySelector(".v3-side");
    if (!side) return;
    const old = side.querySelector(".v3-orders");
    const fresh = this.lobbyOrders();
    if (old?.outerHTML === fresh?.outerHTML) return;
    old?.remove();
    if (fresh) side.appendChild(fresh); // always last there
  }

  private replaceLobbyHero(screen: HTMLElement, info: DailyLobbyInfo): void {
    const phase = lobbyPhase(info, loadRunCount());
    const model = screen.classList.contains("lobby-v3") ? this.lobbyModel(info) : null;
    const swap = (selector: string, build: () => HTMLElement): void => {
      const old = screen.querySelector<HTMLElement>(selector);
      if (old) this.swapInPlace(old, build());
    };
    if (model) {
      this.swapIfChanged(screen.querySelector(".v3-emblem"), this.lobbyV3Emblem(model));
      swap(".v3-hero", () => this.lobbyV3HeroText(info, model, phase));
      swap(".v3-launch", () => this.withTalkRow(this.lobbyV3Launch(info, phase), info));
    } else {
      swap(".lobby-hero", () => this.withTalkRow(this.todayHero(info), info));
    }
  }

  private lobbyModel(info: DailyLobbyInfo): LobbyV3Model | null {
    const ladderTier = ladderTierToday();
    return lobbyV3Model(info, this.lobbyParams, {
      width: typeof window !== "undefined" ? window.innerWidth : 0,
      streak: this.lobbyStreak(info),
      phase: lobbyPhase(info, loadRunCount()),
      patrolDate: patrolDateStr(),
      ...(ladderTier !== null ? { ladder: { tier: ladderTier } } : {}),
    });
  }

  /** Lobby v3 (ui.lobby): one hero, a launch slab, a podium board, a flight log and the tab bar. */
  private showDailyLobbyV3(info: DailyLobbyInfo): void {
    const params = this.lobbyParams;
    const model = this.lobbyModel(info);
    if (!model || !params) return this.showDailyLobbyCurrent(info);

    const keepWeek = this.lobbyWeekServer;
    const keepBoard = this.dailyBoardFull;
    const keepPinned = this.dailyBoardPinned;
    const keepRules = this.lobbyRulesOpen;
    this.clear();
    this.lobbyWeekServer = keepWeek;
    this.dailyBoardFull = keepBoard;
    this.dailyBoardPinned = keepPinned;
    this.lobbyRulesOpen = keepRules;
    this.lobbyInfo = info;
    this.pauseBtn.style.display = "none";

    const phase = lobbyPhase(info, loadRunCount());
    const screen = this.el(
      "div",
      `screen menu daily-lobby lobby-v3${model.desktop ? " is-desktop" : ""}${model.tabBar ? " has-tabbar" : ""}${info.creator ? " has-rec" : ""}`,
      "",
    );
    screen.appendChild(this.lobbyV3Header(info, model));

    const main = this.el("div", "v3-main", "");
    main.appendChild(this.lobbyV3Emblem(model));
    main.appendChild(this.lobbyV3HeroText(info, model, phase));
    const challengeBanner = this.challengeBannerEl();
    if (challengeBanner) main.appendChild(challengeBanner);
    main.appendChild(this.withTalkRow(this.lobbyV3Launch(info, phase), info));

    const side = this.el("div", "v3-side", "");
    if (model.sections.includes("board")) side.appendChild(this.lobbyBoardCard(info, true));
    const orders = this.lobbyOrders();
    if (orders) side.appendChild(orders);
    main.appendChild(side);
    main.appendChild(this.lobbyPatrolsCard(info, true));
    screen.appendChild(main);
    screen.appendChild(this.lobbyDesktopFooter(info));
    if (model.tabBar) {
      const bar = tabBar("patrol", this.tabCallbacks(), params);
      if (bar) screen.appendChild(bar);
    }
    this.root.appendChild(screen);
    this.renderLobbyBoard(info, true);
    this.paintUpdatePill();
    this.bootLobbyUpdates();
  }

  /** Identity (tap = Pilot tab), streak, and (tab bar off) the tier chip + hamburger. */
  private lobbyV3Header(info: DailyLobbyInfo, model: LobbyV3Model): HTMLElement {
    const header = this.el("div", "lobby-header v3-header", "");
    header.appendChild(this.lobbyBrand());
    const id = document.createElement("button");
    id.type = "button";
    id.className = "v3-id chamfer";
    const mark =
      `<svg class="v3-id-mark" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 L18.5 20 L12 16.5 L5.5 20 Z" fill="currentColor"/></svg>`;
    if (model.header.callsign) {
      const flag = info.country ? `${countryFlag(info.country)} ` : "";
      const name = escapeHtml(sanitizeCallsignForDisplay(model.header.callsign));
      id.innerHTML =
        `${mark}<span class="v3-id-text"><b class="v3-id-name">${flag}${name}</b>` +
        `<span class="v3-id-sub">${escapeHtml(model.header.metalWord)}</span></span>`;
      id.setAttribute("aria-label", `Pilot, ${sanitizeCallsignForDisplay(model.header.callsign)}`);
      id.addEventListener("click", () => (model.tabBar ? this.tabCallbacks().onPilot() : this.cb.onProfile()));
      if ((info.pendingFriends ?? 0) > 0 && model.hamburger) id.appendChild(this.el("span", "notif-dot", ""));
    } else {
      id.innerHTML = `${mark}<span class="v3-id-text"><b class="v3-id-name">SIGN IN</b></span>`;
      id.setAttribute("aria-label", "Sign in");
      id.addEventListener("click", () => this.cb.onCrewSignIn());
    }
    header.appendChild(id);
    const right = this.el("div", "v3-header-right", "");
    if (info.creator) right.appendChild(this.recordingModeIconBtn());
    // Subtle visible Day-1 streak nudge when streak === 0; full day count otherwise.
    const streakChip = this.el(
      "span",
      `v3-streak chamfer${model.header.streak === 0 ? " zero" : ""}`,
      model.header.streak === 0
        ? "START STREAK"
        : `<b>${model.header.streak}</b> DAY STREAK`,
    );
    right.appendChild(streakChip);
    if (model.hamburger) {
      const lobbyTier: "free" | "premium" | "admin" = info.tier ?? (info.unlimitedDaily ? "premium" : "free");
      if (shouldShowLobbyActivateChip(lobbyTier, loadRunCount())) {
        right.appendChild(
          this.buildTierChip(
            lobbyTier,
            () => this.cb.onUnlockGoldPatrol?.("guest_activate"),
            () => this.openLobbySettings(info),
          ),
        );
      }
      right.appendChild(this.lobbyMenuButton(info));
    }
    header.appendChild(right);
    return header;
  }

  /** The mutator emblem(s): lit hex glyph, one hero per screen (Sunday doubles side by side). */
  private lobbyV3Emblem(model: LobbyV3Model): HTMLElement {
    const wrap = this.el("div", `v3-emblem${model.hero.double ? " double" : ""}`, "");
    wrap.style.setProperty("--emblem", `${model.hero.emblemPx}px`);
    wrap.setAttribute("aria-hidden", "true");
    for (const m of model.hero.mutators) {
      wrap.appendChild(this.el("div", "v3-glyph", glyphSvg(m.id)));
    }
    if (model.hero.mutators.length === 0) wrap.classList.add("classic");
    return wrap;
  }

  private lobbyV3HeroText(info: DailyLobbyInfo, model: LobbyV3Model, phase: LobbyPhase): HTMLElement {
    const hero = this.el("div", `v3-hero phase-${phase}`, "");
    hero.appendChild(this.el("div", "v3-kicker", escapeHtml(model.hero.kicker)));
    if (model.hero.classic) {
      hero.appendChild(this.el("h1", "v3-name", "CLASSIC PATROL"));
    } else {
      const names = this.el("div", "v3-names", "");
      for (const m of model.hero.mutators) {
        const h = this.el("h1", "v3-name", escapeHtml(m.name));
        h.style.fontSize = `${m.nameSizePx}px`;
        names.appendChild(h);
      }
      hero.appendChild(names);
    }
    if (model.hero.line) hero.appendChild(this.el("div", "v3-line", escapeHtml(model.hero.line)));
    if (model.hero.chips.length > 0) {
      const chips = this.el("div", "v3-chips", "");
      for (const c of model.hero.chips) chips.appendChild(this.el("span", "v3-chip chamfer", escapeHtml(c)));
      hero.appendChild(chips);
    }
    if (info.preview) {
      const label = info.previewDate ? `PREVIEW · ${info.previewDate}` : "PREVIEW";
      hero.appendChild(this.el("div", "preview-badge chamfer", label));
    }
    if (info.creator && info.upcomingDays && info.upcomingDays.length > 0) {
      hero.appendChild(this.rehearsalDayPicker(info));
    }
    return hero;
  }

  /** Launch slab (existing `heroActions`), result block after a run, close timer and Training link. */
  private lobbyV3Launch(info: DailyLobbyInfo, phase: LobbyPhase): HTMLElement {
    const wrap = this.el("div", "v3-launch", "");
    if (phase === "offline") {
      wrap.appendChild(
        this.el(
          "div",
          "daily-offline",
          "Can't reach patrol command. Daily Patrol needs a connection. Training Ground is open offline.",
        ),
      );
      const train = this.button("Training Ground", true, () => this.cb.onTraining());
      train.classList.add("launch", "chamfer");
      wrap.appendChild(train);
      return wrap;
    }
    const showResult = (phase === "mid" || phase === "out" || (phase === "unlimited" && !!info.best)) && info.best;
    if (showResult) wrap.appendChild(this.resultBlock(info, phase));
    wrap.appendChild(this.heroActions(info, phase));
    if (phase !== "out") wrap.appendChild(this.lobbyV3Closes());
    return wrap;
  }

  /** "PATROL CLOSES IN H:MM:SS" (live, midnight PT) and the Training Ground link. */
  private lobbyV3Closes(): HTMLElement {
    const row = this.el("div", "v3-closes", "");
    const label = this.el("span", "v3-closes-label", `PATROL CLOSES IN <b class="v3-clock"></b>`);
    const clock = label.querySelector(".v3-clock") as HTMLElement;
    const paint = (): void => {
      clock.textContent = closesInLabel(nextPatrolMidnight().getTime() - Date.now());
    };
    paint();
    this.stopLobbyCountdown();
    this.lobbyCountdown = setInterval(paint, 1000);
    row.appendChild(label);
    const train = document.createElement("button");
    train.type = "button";
    train.className = "v3-train";
    train.textContent = "TRAINING GROUND\u00a0›";
    train.addEventListener("click", () => this.cb.onTraining());
    row.appendChild(train);
    return row;
  }

  /** Today as the lobby shows it, not the stored record: that one may be another tab's pilot's. */
  private lobbyDay(info: DailyLobbyInfo): { used: number; best: DailyBestResult | null } {
    return { used: info.attemptsLeft === null ? 0 : info.maxAttempts - info.attemptsLeft, best: info.best };
  }

  /** Full-history consecutive flown-day streak (not capped at weekStrip's 7 cells). */
  private lobbyStreak(info: DailyLobbyInfo): number {
    return fullHistoryStreak(loadDailyHistory(), patrolDateStr(), this.lobbyDay(info), {
      signedIn: !!info.callsign,
      server: this.lobbyWeekServer,
      epochDate: DAILY_EPOCH_DATE,
    });
  }

  /** The seven week cells (shared by the flight log). */
  private weekCells(info: DailyLobbyInfo): WeekCell[] {
    const today = patrolDateStr();
    return weekStrip(
      loadDailyHistory(),
      today,
      this.lobbyDay(info),
      (dateStr) => medalThresholdsForDate(new Date(`${dateStr}T00:00:00.000Z`)),
      { signedIn: !!info.callsign, server: this.lobbyWeekServer, epochDate: DAILY_EPOCH_DATE },
    );
  }

  private showDailyLobbyCurrent(info: DailyLobbyInfo): void {
    const keepWeek = this.lobbyWeekServer;
    const keepBoard = this.dailyBoardFull;
    const keepPinned = this.dailyBoardPinned;
    const keepRules = this.lobbyRulesOpen;
    this.clear();
    this.lobbyWeekServer = keepWeek;
    this.dailyBoardFull = keepBoard;
    this.dailyBoardPinned = keepPinned;
    this.lobbyRulesOpen = keepRules;
    this.lobbyInfo = info;
    this.pauseBtn.style.display = "none";

    const screen = this.el(
      "div",
      `screen menu daily-lobby lobby-v2${info.creator ? " has-rec" : ""}`,
      "",
    );
    screen.appendChild(this.lobbyHeader(info));
    const body = this.el("div", "lobby-body", "");
    body.appendChild(this.withTalkRow(this.todayHero(info), info));
    const side = this.el("div", "lobby-side", "");
    if (info.online) side.appendChild(this.lobbyBoardCard(info));
    side.appendChild(this.lobbyPatrolsCard(info));
    body.appendChild(side);
    screen.appendChild(body);
    screen.appendChild(this.lobbyDesktopFooter(info));
    this.root.appendChild(screen);
    this.renderLobbyBoard(info);
    this.paintUpdatePill();
    this.bootLobbyUpdates();
    // Keep the pre-redesign helpers compiled (calendar / fullgame still share the class).
    void this.lobbyIconBtn;
    void this.appStoreBadge;
    void this.lobbyStackButton;
    void this.mutatorBriefingCard;
    void this.lobbyPilotBadge;
  }

  private lobbySettingsCommunity(info: DailyLobbyInfo): MenuCommunity {
    const lobbyTier: "free" | "premium" | "admin" =
      info.tier ?? (info.unlimitedDaily ? "premium" : "free");
    return {
      callsign: info.callsign,
      pendingFriends: info.pendingFriends,
      clipInbox: info.creator,
      tier: lobbyTier,
      hasStripeCustomer: info.hasStripeCustomer,
      webBillingEnabled: info.showWebGoldPatrol,
    };
  }

  /** Back from a lobby page: the kept info is current, the one a dossier was built with may not be. */
  private backToLobby(info: DailyLobbyInfo): void {
    this.showDailyLobby(this.lobbyInfo ?? info);
  }

  private openLobbySettings(info: DailyLobbyInfo): void {
    const now = this.lobbyInfo ?? info;
    this.showSettings(now.touchDevice, () => this.backToLobby(info), this.lobbySettingsCommunity(now));
  }

  private lobbyHeader(info: DailyLobbyInfo): HTMLElement {
    const header = this.el("div", "lobby-header", "");
    header.appendChild(this.lobbyBrand());
    const icons = this.el("div", "lobby-header-icons", "");
    if (info.creator) icons.appendChild(this.recordingModeIconBtn());
    const lobbyTier: "free" | "premium" | "admin" =
      info.tier ?? (info.unlimitedDaily ? "premium" : "free");
    if (shouldShowLobbyActivateChip(lobbyTier, loadRunCount())) {
      icons.appendChild(
        this.buildTierChip(
          lobbyTier,
          () => this.cb.onUnlockGoldPatrol?.("guest_activate"),
          () => this.openLobbySettings(info),
        ),
      );
    }
    icons.appendChild(this.lobbyIdentityBtn(info));
    icons.appendChild(this.lobbyMenuButton(info));
    header.appendChild(icons);
    return header;
  }

  private lobbyBrand(): HTMLElement {
    const wrap = this.el("div", "lobby-logo", "");
    wrap.innerHTML =
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" class="lobby-mark" role="img" aria-label="ORION">` +
      `<g fill="none" stroke="#ffd700" stroke-width="10">` +
      `<path d="M26.71 21.25 A37 37 0 0 1 73.29 21.25"/>` +
      `<path d="M78.75 26.71 A37 37 0 0 1 78.75 73.29"/>` +
      `<path d="M73.29 78.75 A37 37 0 0 1 26.71 78.75"/>` +
      `<path d="M21.25 73.29 A37 37 0 0 1 21.25 26.71"/>` +
      `</g><circle cx="50" cy="50" r="15" fill="#c41e3a"/></svg>` +
      `<span class="lobby-word">ORION</span>`;
    return wrap;
  }

  private lobbyIdentityBtn(info: DailyLobbyInfo): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "lobby-icon-btn chamfer lobby-id-btn";
    const person =
      `<svg viewBox="0 0 24 24" aria-hidden="true">` +
      `<circle cx="12" cy="8.2" r="3.1" fill="none" stroke="currentColor" stroke-width="1.7"/>` +
      `<path d="M5.8 18.4c1.2-3 3.4-4.4 6.2-4.4s5 1.4 6.2 4.4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>` +
      `</svg>`;
    if (info.callsign) {
      const flag = info.country ? `${countryFlag(info.country)} ` : "";
      const name = escapeHtml(sanitizeCallsignForDisplay(info.callsign));
      btn.innerHTML = `${person}<span class="lobby-id-label">${flag}${name}</span>`;
      btn.title = "Pilot profile";
      btn.setAttribute("aria-label", `Pilot profile, ${sanitizeCallsignForDisplay(info.callsign)}`);
      if ((info.pendingFriends ?? 0) > 0) btn.appendChild(this.el("span", "notif-dot", ""));
      btn.addEventListener("click", () => this.cb.onProfile());
    } else {
      btn.innerHTML = `${person}<span class="lobby-id-label">SIGN IN</span>`;
      btn.title = "Sign in";
      btn.setAttribute("aria-label", "Sign in");
      btn.addEventListener("click", () => this.cb.onCrewSignIn());
    }
    return btn;
  }

  private lobbyMenuButton(info: DailyLobbyInfo): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "lobby-icon-btn chamfer lobby-menu-btn";
    btn.title = "Menu";
    btn.setAttribute("aria-label", "Menu");
    btn.innerHTML =
      `<svg viewBox="0 0 24 24" aria-hidden="true">` +
      `<path d="M6 8h12M6 12h12M6 16h12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>` +
      `</svg>`;
    const unread = this.updateUnread();
    const friends = (info.pendingFriends ?? 0) > 0;
    if (unread || friends) {
      const dot = this.el("span", unread ? "update-pill" : "notif-dot", "");
      if (unread) (dot as HTMLElement).hidden = false;
      btn.appendChild(dot);
    }
    btn.addEventListener("click", () => this.showLobbyMenu(info));
    return btn;
  }

  hideLobbyMenu(): void {
    if (this.lobbyMenuKeyHandler) {
      window.removeEventListener("keydown", this.lobbyMenuKeyHandler);
      this.lobbyMenuKeyHandler = null;
    }
    const catcher = document.getElementById("lobby-menu-catcher");
    const wasOpen = !!catcher;
    catcher?.remove();
    if (wasOpen) this.root.querySelector<HTMLButtonElement>(".lobby-menu-btn")?.focus();
  }

  /** Store the ui.lobby params and whether the web lobby may show at all (false in native play / Capacitor). */
  setLobbyFlags(p: LobbyParams | null, allowed: boolean): void {
    this.lobbyParams = p;
    this.lobbyAllowedFlag = allowed;
  }

  /** True on surfaces that may show the web lobby v3, tab bar, briefing and dossier. */
  lobbyAllowed(): boolean {
    return this.lobbyAllowedFlag;
  }

  /**
   * The hamburger destinations, in order, with their actions. Lobby v3 reads the
   * same rows so a new destination is added once. Row list and labels come from
   * the pure `menuRowSpecs` (lobby/menuRows.ts).
   */
  lobbyMenuRows(info: DailyLobbyInfo): MenuRow[] {
    const unread = this.updateUnread();
    const actions: Record<MenuRowId, () => void> = {
      training: () => this.cb.onTraining(),
      calendar: () => this.cb.onPatrolCalendar(),
      wingmates: () => this.cb.onFriends(),
      howto: () => this.cb.onTutorial(),
      powers: () => this.showPowers(() => this.backToLobby(info)),
      updates: () => this.openLatestFieldUpdate(),
      feedback: () => this.showFeedback(() => this.backToLobby(info)),
      settings: () => this.openLobbySettings(info),
      iphone: () => {
        window.open(APP_STORE_URL, "_blank", "noopener");
      },
      privacy: () => openPrivacyPolicy(),
    };
    const day = this.dayUi();
    return menuRowSpecs(info, {
      unreadUpdate: unread,
      appStoreLive: appStoreCtaLive(),
      creatorContact: day.creatorContact,
      updatesDot: day.updatesDot,
    }).map((r) => ({
      id: r.id,
      label: r.label,
      run: actions[r.id],
      notif: r.notif,
      visible: r.visible,
    }));
  }

  /** Handlers for the lobby v3 tab bar. */
  private tabCallbacks(): TabCallbacks {
    return {
      onPatrol: () => {
        if (this.cb.onPatrolTab) this.cb.onPatrolTab();
        else if (this.lobbyInfo) this.showDailyLobby(this.lobbyInfo);
      },
      onBoard: () => (this.cb.onBoardTab ? this.cb.onBoardTab() : this.showFullBoardFromTab()),
      onWingmates: () => this.cb.onFriends(),
      onPilot: () =>
        pilotTarget(this.lobbyParams) === "dossier" && this.cb.onPilotTab ? this.cb.onPilotTab() : this.cb.onProfile(),
      unread: () => this.updateUnread(),
      friendsPending: () => (this.lobbyInfo?.pendingFriends ?? 0) > 0,
    };
  }

  /** The tab bar for a tab screen that is not built through showCustomScreen (board, wingmates); null unless ui.lobby.tabBar is live. */
  tabBarFor(active: LobbyTab): HTMLElement | null {
    if (!this.lobbyParams || !this.lobbyAllowed()) return null;
    return tabBar(active, this.tabCallbacks(), this.lobbyParams);
  }

  /** The full board, from the tab bar (uses the lobby info of the last paint). */
  showFullBoardFromTab(): void {
    if (this.lobbyInfo) this.showFullBoard(this.lobbyInfo);
  }

  /**
   * A bare screen for the v3 tabs (dossier, board): clears the root, builds
   * `div.screen`, lets `build` fill it, then an optional back arrow and tab bar.
   */
  showCustomScreen(build: (root: HTMLElement) => void, opts: { back?: () => void; tab?: LobbyTab } = {}): void {
    this.newPage();
    const screen = this.el("div", "screen", "");
    if (opts.back) this.makeSubmenu(screen, opts.back);
    build(screen);
    if (opts.tab && this.lobbyAllowed()) {
      const bar = tabBar(opts.tab, this.tabCallbacks(), this.lobbyParams);
      if (bar) screen.appendChild(bar);
    }
    this.root.appendChild(screen);
  }

  showLobbyMenu(info: DailyLobbyInfo): void {
    this.hideLobbyMenu();
    const catcher = this.el("div", "lobby-menu-catcher", "");
    catcher.id = "lobby-menu-catcher";
    const sheet = this.el("div", "lobby-menu-sheet chamfer", "");
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-label", "Lobby menu");
    const close = (): void => this.hideLobbyMenu();
    catcher.addEventListener("click", (e) => {
      if (e.target === catcher) close();
    });

    const addRow = (label: string, onClick: () => void, opts?: { notif?: boolean }): void => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "lobby-menu-row chamfer";
      row.textContent = label;
      if (opts?.notif) row.appendChild(this.el("span", "notif-dot", ""));
      row.addEventListener("click", () => {
        close();
        onClick();
      });
      sheet.appendChild(row);
    };

    for (const r of this.lobbyMenuRows(info)) {
      if (r.visible) addRow(r.label, r.run, { notif: r.notif });
    }

    catcher.appendChild(sheet);
    this.root.appendChild(catcher);

    const focusables = (): HTMLElement[] =>
      Array.from(sheet.querySelectorAll<HTMLElement>("button"));
    const first = focusables()[0];
    first?.focus();
    this.lobbyMenuKeyHandler = (e: KeyboardEvent): void => {
      if (e.code === "Escape") {
        e.preventDefault();
        close();
        return;
      }
      if (e.code !== "Tab") return;
      const list = focusables();
      if (list.length === 0) return;
      const i = list.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      if (e.shiftKey) list[(i <= 0 ? list.length : i) - 1].focus();
      else list[(i + 1) % list.length].focus();
    };
    window.addEventListener("keydown", this.lobbyMenuKeyHandler);
  }

  private todayHero(info: DailyLobbyInfo): HTMLElement {
    const phase = lobbyPhase(info, loadRunCount());
    const hero = this.el("div", `lobby-hero chamfer phase-${phase}`, "");
    hero.appendChild(this.patrolLine(info, phase));
    const challengeBanner = this.challengeBannerEl();
    if (challengeBanner) hero.appendChild(challengeBanner);

    if (phase === "offline") {
      hero.appendChild(
        this.el(
          "div",
          "daily-offline",
          "Can't reach patrol command. Daily Patrol needs a connection. Training Ground is open offline.",
        ),
      );
      const train = this.button("Training Ground", true, () => this.cb.onTraining());
      train.classList.add("launch", "chamfer");
      hero.appendChild(train);
      return hero;
    }

    if (info.preview) {
      const label = info.previewDate ? `PREVIEW · ${info.previewDate}` : "PREVIEW";
      hero.appendChild(this.el("div", "preview-badge chamfer", label));
    }
    if (info.creator && info.upcomingDays && info.upcomingDays.length > 0) {
      hero.appendChild(this.rehearsalDayPicker(info));
    }

    const showResult = (phase === "mid" || phase === "out" || (phase === "unlimited" && !!info.best)) && info.best;

    if (showResult && info.best) {
      hero.appendChild(this.resultBlock(info, phase));
      hero.appendChild(this.heroActions(info, phase));
      hero.appendChild(this.collapsedMutators(info));
    } else {
      if (info.mutators.length === 0) {
        hero.appendChild(this.el("div", "lobby-classic", "CLASSIC PATROL"));
      } else {
        hero.appendChild(this.el("div", "lobby-kicker", this.mutatorKicker(info)));
        hero.appendChild(this.mutatorCards(info, phase === "pre" || phase === "unlimited"));
      }
      hero.appendChild(this.heroActions(info, phase));
      if (loadRunCount() > 0 && info.medalThresholds) {
        hero.appendChild(this.compactMedalLine(info.medalThresholds));
      }
    }
    return hero;
  }

  private patrolLine(info: DailyLobbyInfo, phase: LobbyPhase): HTMLElement {
    const row = this.el("div", "lobby-pline", "");
    const left = this.el("span", "lobby-pnum", `PATROL <b>#${info.dayNumber}</b>`);
    if (phase === "pre" && info.attemptsLeft !== null && !info.preview) {
      left.appendChild(this.el("span", "lobby-newtag", "NEW TODAY"));
    }
    row.appendChild(left);
    if (phase === "out") {
      row.appendChild(this.el("span", "lobby-reset", `${info.maxAttempts} of ${info.maxAttempts} flown`));
    } else {
      const date = patrolDateStr();
      const pretty = new Date(`${date}T12:00:00.000Z`).toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      });
      const phone = typeof window !== "undefined" && window.innerWidth < 600;
      row.appendChild(
        this.el(
          "span",
          "lobby-reset",
          phone ? `${pretty} · midnight PT` : `${pretty} · next patrol ${dailyResetLabel()}`,
        ),
      );
    }
    return row;
  }

  private mutatorKicker(info: DailyLobbyInfo): string {
    return info.mutators.length > 1 ? "Today's mutators · Sunday double" : "Today's mutators";
  }

  private mutatorCards(info: DailyLobbyInfo, tall: boolean): HTMLElement {
    const wrap = this.el("div", `lobby-muts${tall ? " tall" : ""}`, "");
    for (const m of info.mutators) {
      const card = this.el("div", "lobby-mut chamfer", "");
      card.innerHTML =
        `<div class="lobby-mut-g">${glyphSvg(m.id)}</div>` +
        `<div><div class="lobby-mut-n">${escapeHtml(m.name)}</div>` +
        `<div class="lobby-mut-b">${escapeHtml(m.briefing)}</div>` +
        `<div class="lobby-mut-r">${escapeHtml(m.hudRule)}</div></div>`;
      wrap.appendChild(card);
    }
    return wrap;
  }

  private collapsedMutators(info: DailyLobbyInfo): HTMLElement {
    const wrap = this.el("div", "lobby-mut-collapse", "");
    wrap.appendChild(this.el("div", "lobby-kicker", "Today's mutators"));
    const chips = this.el("div", "lobby-chips", "");
    for (const m of info.mutators) {
      const chip = this.el("span", "lobby-chip chamfer", `${glyphSvg(m.id)}${escapeHtml(m.name)}`);
      chips.appendChild(chip);
    }
    const rules = document.createElement("button");
    rules.type = "button";
    rules.className = "lobby-chip chamfer lobby-rules-chip";
    rules.textContent = this.lobbyRulesOpen ? "RULES ▾" : "RULES ›";
    chips.appendChild(rules);
    wrap.appendChild(chips);
    const cards = this.mutatorCards(info, false);
    cards.classList.toggle("is-collapsed", !this.lobbyRulesOpen);
    wrap.appendChild(cards);
    rules.addEventListener("click", () => {
      this.lobbyRulesOpen = !this.lobbyRulesOpen;
      cards.classList.toggle("is-collapsed", !this.lobbyRulesOpen);
      rules.textContent = this.lobbyRulesOpen ? "RULES ▾" : "RULES ›";
    });
    return wrap;
  }

  private resultBlock(info: DailyLobbyInfo, phase: LobbyPhase): HTMLElement {
    const best = info.best!;
    const block = this.el("div", "lobby-result", "");
    block.appendChild(
      this.el(
        "div",
        "lobby-kicker",
        phase === "out" ? "Complete · your best" : "Your best today",
      ),
    );
    block.appendChild(this.el("div", "lobby-score", Math.floor(best.score).toLocaleString()));
    const meta = this.el("div", "lobby-meta", "");
    meta.id = "lobby-result-meta";
    this.paintResultMeta(meta, info, best);
    block.appendChild(meta);
    if (info.medalThresholds) {
      const p = nextMedalProgress(best.score, info.medalThresholds);
      const bar = this.el("div", "lobby-bar", `<i style="width:${Math.round(p.ratio * 100)}%"></i>`);
      block.appendChild(bar);
      const bl = this.el("div", "lobby-bl", "");
      if (p.earned) {
        bl.appendChild(this.el("span", "", `${MEDAL_LABEL[p.earned]} ${fmtScoreShort(p.from)}`));
      } else {
        bl.appendChild(this.el("span", "", `0`));
      }
      if (p.next) {
        bl.appendChild(this.el("span", "", `${p.remaining.toLocaleString()} to ${MEDAL_LABEL[p.next]}`));
        bl.appendChild(this.el("span", "", `${MEDAL_LABEL[p.next]} ${fmtScoreShort(p.to)}`));
      } else {
        bl.appendChild(this.el("span", "", "GOLD"));
      }
      block.appendChild(bl);
    }
    return block;
  }

  private paintResultMeta(
    meta: HTMLElement,
    info: DailyLobbyInfo,
    best: { score: number; time: number; rank: number | null },
  ): void {
    const medal = info.medalThresholds ? medalForScore(best.score, info.medalThresholds) : null;
    const rankText = this.lobbyRankText(info, best);
    let html = "";
    if (medal) html += `${medalIconHtml(medal)}<span>${MEDAL_LABEL[medal]}</span>`;
    if (rankText) {
      if (html) html += `<span class="dot">·</span>`;
      html += `<span>${escapeHtml(rankText)}</span>`;
    }
    // no time: a best learned from the profile or another device, which gives points only
    if (hasRunDetails(best)) {
      if (html) html += `<span class="dot">·</span>`;
      html += `<span class="time">${fmtTime(best.time)}</span>`;
    }
    meta.innerHTML = html;
  }

  private refreshLobbyHeroRank(info: DailyLobbyInfo): void {
    const meta = document.getElementById("lobby-result-meta");
    if (!meta || !info.best) return;
    this.paintResultMeta(meta, info, info.best);
  }

  private lobbyRankText(info: DailyLobbyInfo, best: { score: number; rank: number | null }): string {
    if (info.callsign && best.rank !== null) return `#${best.rank} today`;
    if (info.callsign && this.dailyBoardPinned) return `#${this.dailyBoardPinned.rank} today`;
    if (info.callsign && this.dailyBoardFull) {
      const me = this.dailyBoardFull.find((r) => r.isMe);
      if (me) return `#${me.rank} today`;
    }
    if (!info.callsign && this.dailyBoardFull) {
      // nobody to rank against yet: "Would be #1" would mislead, and the block title already says "best"
      if (this.dailyBoardFull.length === 0) return "";
      const { rank } = provisionalRank(
        best.score,
        this.dailyBoardFull.map((r) => ({ callsign: r.callsign, score: r.score })),
      );
      return `Would be #${rank}`;
    }
    return "";
  }

  private heroActions(info: DailyLobbyInfo, phase: LobbyPhase): HTMLElement {
    const wrap = this.el("div", "lobby-actions", "");
    if (phase === "out") {
      if (info.canFlyUnranked && this.cb.onLaunchUnranked) {
        const unranked = this.button("FLY UNRANKED", false, () => this.cb.onLaunchUnranked?.());
        unranked.classList.add("launch", "chamfer");
        unranked.dataset.action = "fly-unranked";
        wrap.appendChild(unranked);
        wrap.appendChild(
          this.el("div", "field-hint center", "Practice today's patrol · not ranked"),
        );
      }
      const share = this.shareButton();
      share.classList.add("launch", "primary");
      share.textContent = "SHARE RESULT";
      wrap.appendChild(share);
      wrap.appendChild(this.countdownLine());
      if (info.showWebGoldPatrol && this.cb.onUnlockGoldPatrol) {
        // No prices in the info (the app) = no price on the plate; StoreKit's sheet shows it.
        const monthly = info.goldPatrolPrices?.monthly.replace(/\s*USD/i, "").trim();
        const fairness = this.isGoldFairness(info.fairnessGoldCopy);
        const upsellSub = fairness
          ? "Full Past-Patrol Archive (140+ daily runs)."
          : "Keep flying today. Unlimited runs.";
        const row = document.createElement("button");
        row.type = "button";
        row.className = "lobby-upsell chamfer";
        row.innerHTML =
          `<span class="t"><b>GOLD PATROL</b><br>${upsellSub}</span>` +
          `<span class="go">${monthly ? `${escapeHtml(monthly)}/MO ` : ""}›</span>`;
        row.addEventListener("click", () => this.cb.onUnlockGoldPatrol?.("lobby_upsell"));
        wrap.appendChild(row);
      }
      const train = document.createElement("button");
      train.type = "button";
      train.className = "lobby-train-link";
      train.textContent = "OR WARM UP IN TRAINING GROUND ›";
      train.addEventListener("click", () => this.cb.onTraining());
      wrap.appendChild(train);
      if (appStoreCtaLive() && !isAppBinary() && isTouchDevice()) {
        wrap.appendChild(this.appStoreBadge());
      }
      return wrap;
    }

    const canLaunch = info.preview || info.unlimitedDaily || info.attemptsLeft === null || info.attemptsLeft > 0;
    if (canLaunch) {
      const launch = this.button(phase === "pre" && !info.best ? "LAUNCH PATROL" : "FLY AGAIN", true, () =>
        this.cb.onDaily(info.preview),
      );
      launch.classList.add("launch", "chamfer");
      launch.appendChild(this.el("span", "lobby-launch-sub", this.launchSubHtml(info, phase)));
      wrap.appendChild(launch);
    }
    if (phase === "mid" || (phase === "unlimited" && info.best)) {
      wrap.appendChild(this.shareButton());
    }
    return wrap;
  }

  private launchSubHtml(info: DailyLobbyInfo, phase: LobbyPhase): string {
    if (info.preview) return "unlimited attempts, not scored";
    if (info.unlimitedDaily) {
      return phase === "pre" && !info.best ? "Unlimited today · Gold Patrol" : "FLY AGAIN · unlimited";
    }
    const left = info.attemptsLeft;
    if (left === null) return "Attempt count unavailable · best one counts";
    return (
      `${this.pipsHtml(left, info.maxAttempts)} ` +
      (left === 1 ? "last attempt today" : `${left} attempts left · best one counts`)
    );
  }

  private pipsHtml(left: number, max: number): string {
    let s = "";
    for (let i = 0; i < max; i++) s += `<i class="pip${i < left ? "" : " spent"}"></i>`;
    return `<span class="lobby-pips">${s}</span>`;
  }

  private compactMedalLine(thresholds: MedalThresholds): HTMLElement {
    return this.el(
      "div",
      "lobby-medals",
      `<span>${medalIconHtml("copper")} COPPER ${fmtScoreShort(thresholds.copper)}</span>` +
        `<span>${medalIconHtml("silver")} SILVER ${fmtScoreShort(thresholds.silver)}</span>` +
        `<span>${medalIconHtml("gold")} GOLD ${fmtScoreShort(thresholds.gold)}</span>`,
    );
  }

  private stopLobbyCountdown(): void {
    if (this.lobbyCountdown !== null) {
      clearInterval(this.lobbyCountdown);
      this.lobbyCountdown = null;
    }
  }

  private countdownLine(): HTMLElement {
    const line = this.el("div", "lobby-countdown", "");
    const paint = (): void => {
      const ms = nextPatrolMidnight().getTime() - Date.now();
      const totalMin = Math.max(0, Math.floor(ms / 60000));
      const h = Math.floor(totalMin / 60);
      const m = totalMin % 60;
      const clock = h > 0 ? `${h}h ${m}m` : `${m}m`;
      line.textContent = `New mutators in ${clock} · midnight PT`;
    };
    paint();
    this.stopLobbyCountdown();
    this.lobbyCountdown = setInterval(paint, 60_000);
    return line;
  }

  private lobbyBoardCard(info: DailyLobbyInfo, v3 = false): HTMLElement {
    const card = this.el("div", "lobby-card chamfer lobby-board-card", "");
    card.id = "daily-lobby-board-wrap";
    const head = this.el("div", "lobby-card-head", "");
    head.appendChild(this.el("span", "lobby-kicker", "Today's board"));
    if (v3) head.appendChild(this.el("span", "v3-you", ""));
    const more = document.createElement("button");
    more.type = "button";
    more.className = "lobby-more";
    more.textContent = "FULL BOARD ›";
    more.addEventListener("click", () => this.showFullBoard(info));
    head.appendChild(more);
    card.appendChild(head);
    const list = this.el("div", "lobby-board-list", `<div class="field-hint center">Loading…</div>`);
    list.id = "lobby-board-list";
    card.appendChild(list);
    return card;
  }

  private boardTopN(): number {
    if (typeof window === "undefined") return 8;
    if (window.innerWidth < 900) return 3;
    return window.innerHeight >= 860 ? 8 : 6;
  }

  /** `v3` defaults to "this list sits under the lobby v3 screen"; the v1 output is unchanged otherwise. */
  private renderLobbyBoard(info: DailyLobbyInfo, v3?: boolean): void {
    const list = document.getElementById("lobby-board-list");
    if (!list) return;
    const active = document.activeElement;
    const focused = !!active && list.contains(active);
    list.innerHTML = "";
    if (focused) this.parkFocus(list);
    if (v3 ?? list.closest(".lobby-v3") !== null) {
      this.renderLobbyBoardV3(info, list);
      return;
    }
    if (this.dailyBoardFull === null) {
      list.appendChild(this.el("div", "field-hint center", "Loading…"));
      return;
    }
    if (this.dailyBoardFull.length === 0) {
      list.appendChild(this.el("div", "field-hint center", "No scores posted yet today."));
      list.appendChild(this.openSpotRow(info));
      return;
    }
    const meRank = this.lobbyMeRank(info);
    const rows =
      meRank !== null && !info.callsign && info.best
        ? insertGuestRank(this.dailyBoardFull, meRank, {
            rank: meRank,
            callsign: "You",
            country: "",
            score: info.best.score,
            mode: "desktop",
            isMe: true,
            virtual: true,
          })
        : this.dailyBoardFull;
    const hood = boardNeighborhood(rows, meRank, this.boardTopN());
    for (const row of hood.top) list.appendChild(this.compactBoardRow(info, row));
    if (hood.gap) list.appendChild(this.el("div", "lobby-board-gap", "· · ·"));
    for (const row of hood.around) list.appendChild(this.compactBoardRow(info, row));
    if (meRank === null) list.appendChild(this.openSpotRow(info));
  }

  /** v3 board: podium (top 3), your row when outside it, "X is N ahead". Same data as v1. */
  private renderLobbyBoardV3(info: DailyLobbyInfo, list: HTMLElement): void {
    const tag = document.querySelector("#daily-lobby-board-wrap .v3-you") as HTMLElement | null;
    if (tag) tag.textContent = "";
    if (this.dailyBoardFull === null) {
      list.appendChild(this.el("div", "field-hint center", "Loading…"));
      return;
    }
    if (this.dailyBoardFull.length === 0) {
      list.appendChild(this.el("div", "field-hint center", "No scores posted yet today."));
      list.appendChild(this.openSpotRow(info));
      return;
    }
    const meRank = this.lobbyMeRank(info);
    const rows =
      meRank !== null && !info.callsign && info.best
        ? insertGuestRank(this.dailyBoardFull, meRank, {
            rank: meRank,
            callsign: "You",
            country: "",
            score: info.best.score,
            mode: "desktop",
            isMe: true,
            virtual: true,
          })
        : this.dailyBoardFull;
    const m = boardV3Model(rows, meRank, info.best?.score ?? null, !info.callsign);
    if (tag && m.youTag) tag.textContent = m.youTag;
    const pod = this.el("div", "v3-podium", "");
    for (const p of m.podium) {
      const clickable = !p.row.virtual;
      const el = this.el(
        "div",
        `v3-pod ${p.slot}${p.row.isMe ? " me" : ""}${clickable ? " link" : ""}`,
        `<span class="v3-pod-tag">${p.slot === "leader" ? "\u265b " : ""}${podiumTag(p.slot, p.row.rank, p.row.score, info.medalThresholds)}</span>` +
          `<span class="v3-pod-rk">${p.row.rank}</span>` +
          `<span class="v3-pod-nm">${ladderNameHtml(`${p.row.country ? `${countryFlag(p.row.country)} ` : ""}${escapeHtml(podiumName(p.row.callsign, p.row.isMe))}`, (p.row as DailyBoardRow).ladder?.tier)}</span>` +
          `<span class="v3-pod-pts">${Math.floor(p.row.score).toLocaleString()}</span>`,
      );
      if (clickable) {
        el.addEventListener("click", () => {
          if (p.row.isMe) this.cb.onProfile();
          else this.cb.onPilot(p.row.callsign);
        });
      }
      pod.appendChild(el);
    }
    list.appendChild(pod);
    if (m.you) list.appendChild(this.compactBoardRow(info, m.you as DailyBoardRow));
    if (meRank === null) {
      list.appendChild(this.openSpotRow(info));
    } else {
      const foot = this.el("div", "v3-board-foot", "");
      // alone on the board: the only row above is already this score
      if (m.yourBest !== null && rows.length > 1) {
        foot.appendChild(
          this.el("span", "", `Your best today: <b>${Math.floor(m.yourBest).toLocaleString()}</b>`),
        );
      }
      if (m.ahead) {
        foot.appendChild(
          this.el("span", "", `${escapeHtml(m.ahead.callsign)} is <b>${aheadLabel(m.ahead.points)}</b> ahead`),
        );
      }
      if (foot.childElementCount > 0) list.appendChild(foot);
    }
  }

  private compactBoardRow(info: DailyLobbyInfo, row: DailyBoardRow): HTMLElement {
    if (row.virtual && row.isMe && !info.callsign) return this.guestYouRow(info, row.rank);
    return this.lobbyBoardRow(row);
  }

  private lobbyMeRank(info: DailyLobbyInfo): number | null {
    if (info.callsign && this.dailyBoardFull) {
      const me = this.dailyBoardFull.find((r) => r.isMe);
      if (me) return me.rank;
    }
    if (info.callsign && this.dailyBoardPinned) return this.dailyBoardPinned.rank;
    if (info.callsign && info.best?.rank != null) return info.best.rank;
    if (!info.callsign && info.best && this.dailyBoardFull) {
      return provisionalRank(
        info.best.score,
        this.dailyBoardFull.map((r) => ({ callsign: r.callsign, score: r.score })),
      ).rank;
    }
    return null;
  }

  /** Unranked pilot's row. One who already flew today sees their own state, never "Fly to rank". */
  private openSpotRow(info: DailyLobbyInfo): HTMLElement {
    if (info.best && !info.callsign) return this.guestYouRow(info, null);
    const text = info.best ? "Your score is not on this board yet." : "Your spot is open. Fly to rank.";
    return this.el("div", "lobby-board-row open", `<span class="rk">?</span><span>${text}</span>`);
  }

  /** `rank` is null when nobody else is on the board: the score shows without a place. */
  private guestYouRow(info: DailyLobbyInfo, rank: number | null): HTMLElement {
    const wrap = this.el("div", "lobby-guest-you", "");
    const row = this.el(
      "div",
      "lobby-board-row me",
      `<span class="rk">${rank ?? "–"}</span>` +
        `<span class="flag"></span>` +
        `<span class="nm">You</span>` +
        `<span class="pts">${Math.floor(info.best?.score ?? 0).toLocaleString()}</span>`,
    );
    const hint = document.createElement("button");
    hint.type = "button";
    hint.className = "lobby-guest-hint";
    hint.textContent = "Sign in for future runs ›";
    const signIn = (): void => this.cb.onCrewSignIn();
    wrap.addEventListener("click", signIn);
    hint.addEventListener("click", (e) => {
      e.stopPropagation();
      signIn();
    });
    wrap.appendChild(row);
    wrap.appendChild(hint);
    return wrap;
  }

  private lobbyBoardRow(row: DailyBoardRow): HTMLElement {
    const clickable = !row.virtual;
    const el = this.el(
      "div",
      `lobby-board-row${clickable ? " link" : ""}${row.isMe ? " me" : ""}`,
      `<span class="rk">${row.rank}</span>` +
        `<span class="flag">${row.country ? countryFlag(row.country) : ""}</span>` +
        `<span class="nm">${ladderNameHtml(escapeHtml(row.callsign), row.ladder?.tier)}</span>` +
        `<span class="pts">${Math.floor(row.score).toLocaleString()}</span>`,
    );
    if (clickable) {
      el.addEventListener("click", () => {
        if (row.isMe) this.cb.onProfile();
        else this.cb.onPilot(row.callsign);
      });
    }
    return el;
  }

  showFullBoard(info: DailyLobbyInfo): void {
    this.newPage(info);
    const screen = this.el("div", "screen menu full-board", "");
    this.makeSubmenu(screen, () => this.showDailyLobby(info));
    screen.appendChild(this.el("div", "heading gold small", "TODAY'S BOARD"));
    const search = document.createElement("input");
    search.type = "search";
    search.className = "field daily-board-search chamfer";
    search.placeholder = "Search callsign…";
    search.id = "daily-board-search";
    search.autocomplete = "off";
    search.spellcheck = false;
    search.value = this.dailyBoardSearchQuery;
    search.addEventListener("input", () => {
      this.dailyBoardSearchQuery = search.value;
      this.renderDailyBoardRows();
    });
    screen.appendChild(search);
    const list = this.el("div", "board", "");
    list.id = "daily-lobby-board";
    screen.appendChild(list);
    const bar = this.tabBarFor("board");
    if (bar) screen.appendChild(bar);
    this.root.appendChild(screen);
    this.renderDailyBoardRows();
  }

  /** Clear for a page opened from the lobby: its rows stay for the way back. */
  private newPage(info = this.lobbyInfo): void {
    const week = this.lobbyWeekServer;
    const board = this.dailyBoardFull;
    const pinned = this.dailyBoardPinned;
    const q = this.dailyBoardSearchQuery;
    this.clear();
    this.lobbyInfo = info;
    this.lobbyWeekServer = week;
    this.dailyBoardFull = board;
    this.dailyBoardPinned = pinned;
    this.dailyBoardSearchQuery = q;
  }

  setLobbyWeekServer(entries: ServerDayEntry[]): void {
    this.lobbyWeekServer = new Map(entries.map((e) => [e.date, e]));
    if (this.lobbyInfo && this.root.querySelector(".lobby-patrols-card")) {
      const card = this.root.querySelector<HTMLElement>(".lobby-patrols-card")!;
      const v3 = this.root.querySelector(".lobby-v3") !== null;
      this.swapInPlace(card, this.lobbyPatrolsCard(this.lobbyInfo, v3));
      const chip = this.root.querySelector<HTMLElement>(".v3-streak");
      if (v3 && chip) {
        const n = this.lobbyStreak(this.lobbyInfo);
        chip.innerHTML = n === 0 ? "START STREAK" : `<b>${n}</b> DAY STREAK`;
        chip.classList.toggle("zero", n === 0);
        chip.hidden = false;
      }
    }
  }

  private lobbyPatrolsCard(info: DailyLobbyInfo, v3 = false): HTMLElement {
    const card = this.el("div", `lobby-card chamfer lobby-patrols-card${v3 ? " v3-flightlog" : ""}`, "");
    const head = this.el("div", "lobby-card-head", "");
    head.appendChild(this.el("span", "lobby-kicker", v3 ? "Flight log" : "My patrols"));
    const more = document.createElement("button");
    more.type = "button";
    more.className = "lobby-more";
    more.textContent = "CALENDAR ›";
    more.addEventListener("click", () => this.cb.onPatrolCalendar());
    head.appendChild(more);
    card.appendChild(head);

    const today = patrolDateStr();
    const cells = this.weekCells(info);
    const week = this.el("div", "lobby-week", "");
    for (const cell of cells) {
      week.appendChild(this.weekCellEl(cell, today));
    }
    card.appendChild(week);
    if (v3) return card;

    const streak = this.lobbyStreak(info);
    const medals = cells.filter((c) => c.state === "gold" || c.state === "silver" || c.state === "copper").length;
    const streakRow = this.el("div", "lobby-streak", "");
    if (streak === 0 && cells.every((c) => c.state === "today" || c.state === "missed" || c.state === "future")) {
      streakRow.appendChild(this.el("span", "", "Your first patrol starts the streak."));
    } else {
      const keep =
        cells[cells.length - 1]?.state === "today" ? "fly today to keep it" : "kept alive";
      const device = info.callsign ? "" : " · on this device";
      streakRow.appendChild(this.el("span", "", `<b>${streak}-day streak</b> · ${keep}${device}`));
      streakRow.appendChild(
        this.el("span", "", `${medals} ${medals === 1 ? "medal" : "medals"} this week`),
      );
    }
    card.appendChild(streakRow);

    const yday = cells[cells.length - 2];
    if (yday && (yday.state === "gold" || yday.state === "silver" || yday.state === "copper" || yday.state === "flown")) {
      const muts = getMutatorsForDate(new Date(`${yday.date}T00:00:00.000Z`));
      const name = muts[0]?.name ?? "Patrol";
      const local = loadDailyHistory().find((d) => d.date === yday.date);
      const server = this.lobbyWeekServer.get(yday.date);
      const rank = server?.rank ?? local?.best?.rank ?? null;
      const score = server?.best ?? local?.best?.score ?? null;
      const bits: string[] = [];
      if (rank !== null) bits.push(`#${rank}`);
      if (score !== null) bits.push(Math.floor(score).toLocaleString());
      if (yday.medal) bits.push(MEDAL_LABEL[yday.medal]);
      const line = this.el("div", "lobby-yday", "");
      line.appendChild(this.el("span", "", `Yesterday · <b>${escapeHtml(name)}</b>`));
      line.appendChild(this.el("span", "", bits.join(" · ")));
      card.appendChild(line);
    }
    return card;
  }

  private weekCellEl(cell: WeekCell, today: string): HTMLElement {
    const el = document.createElement("button");
    el.type = "button";
    el.className = `lobby-day${cell.date === today ? " today" : ""}`;
    el.setAttribute("aria-label", weekCellAriaLabel(cell));
    el.addEventListener("click", () => this.cb.onPatrolCalendar(cell.date));
    let inner = "";
    if (cell.medal) inner = medalIconHtml(cell.medal);
    else if (cell.state === "flown") inner = `<span class="flown-dia">◆</span>`;
    el.appendChild(this.el("div", `c ${cell.state}`, inner));
    el.appendChild(this.el("div", "dow", cell.date === today ? "TODAY" : cell.dow.slice(0, 3)));
    return el;
  }

  private lobbyDesktopFooter(info: DailyLobbyInfo): HTMLElement {
    const footer = this.el("div", "lobby-footer", "");
    const add = (label: string, onClick: () => void): void => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "lobby-foot-link";
      b.textContent = label;
      b.addEventListener("click", onClick);
      footer.appendChild(b);
    };
    add("Training Ground", () => this.cb.onTraining());
    footer.appendChild(this.el("span", "lobby-foot-dot", "·"));
    add("How to play", () => this.cb.onTutorial());
    if (appStoreCtaLive()) {
      footer.appendChild(this.el("span", "lobby-foot-dot", "·"));
      add("Get on iPhone", () => {
        window.open(APP_STORE_URL, "_blank", "noopener");
      });
    }
    footer.appendChild(this.el("span", "lobby-foot-dot", "·"));
    add("Privacy", () => openPrivacyPolicy());
    void info;
    return footer;
  }

  /**
   * Phone-class App Store landing. No lobby, no launch, no board.
   * Crew/QA escape is `?web=1` (sessionStorage override).
   */
  showPhoneLanding(): void {
    this.clear();
    this.pauseBtn.style.display = "none";

    const screen = this.el("div", "screen phone-landing", "");
    screen.appendChild(this.wordmarkTitle("landing-mark"));
    screen.appendChild(this.el("h1", "landing-headline", "ORION is on iPhone."));
    screen.appendChild(
      this.el("p", "landing-subline", "One patrol a day. Same swarm for every pilot."),
    );

    const cta = document.createElement("a");
    cta.className = "landing-cta chamfer";
    cta.href = APP_STORE_URL;
    cta.target = "_blank";
    cta.rel = "noopener";
    cta.textContent = "Get on iPhone";
    screen.appendChild(cta);

    const more = this.el("div", "landing-more", "");
    const expand = this.el("button", "landing-expand", "What is Daily Patrol?");
    const blurb = this.el(
      "p",
      "landing-blurb",
      "One short run a day, same for every pilot. Dodge the swarm, beat your best, climb the board.",
    );
    blurb.hidden = true;
    expand.addEventListener("click", () => {
      const open = blurb.hidden;
      blurb.hidden = !open;
      expand.setAttribute("aria-expanded", open ? "true" : "false");
    });
    expand.setAttribute("aria-expanded", "false");
    more.append(expand, blurb);
    screen.appendChild(more);

    const footer = this.el("div", "landing-footer", "");
    const crew = document.createElement("a");
    crew.className = "landing-crew";
    crew.textContent = "Crew: open in browser";
    const dest = new URL(location.href);
    dest.searchParams.set("web", "1");
    crew.href = `${dest.pathname}${dest.search}${dest.hash}`;
    const privacy = this.el("button", "full-game-link", "Privacy");
    privacy.addEventListener("click", () => openPrivacyPolicy());
    footer.append(crew, privacy);
    screen.appendChild(footer);

    this.root.appendChild(screen);
  }

  private dayRowMutatorCopy(day: DayInfo): { name: string; sub: string } {
    if (day.mutators.length === 0) {
      return { name: "CLASSIC", sub: "The standard swarm. No mutator today." };
    }
    if (day.mutators.length === 2) {
      const a = day.mutators[0]!;
      const b = day.mutators[1]!;
      return {
        name: `${a.name} + ${b.name}`.toUpperCase(),
        sub: `${a.subline} · ${b.subline}`,
      };
    }
    const m = day.mutators[0]!;
    return { name: m.name.toUpperCase(), sub: m.subline };
  }

  private weekSectionLabel(
    days: Array<DayInfo & { dayOfMonth: number }>,
    todayDate: string,
  ): string {
    if (days.some((d) => d.date === todayDate)) return "THIS WEEK";
    const start = days.reduce((a, b) => (a.date < b.date ? a : b));
    const d = new Date(`${start.date}T00:00:00.000Z`);
    const short = d
      .toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })
      .toUpperCase();
    return `WEEK OF ${short}`;
  }

  private buildDayRowStatus(
    day: DayInfo & { dayOfMonth: number },
    month: PatrolCalendarMonth,
  ): HTMLElement {
    const statusCol = this.el("div", "day-card-status", "");
    const isPremium = month.isPremiumOrAdmin;
    const lockedPast =
      !isPremium && day.date < month.todayDate && day.status !== "today";
    const showGoldLock =
      lockedPast && (day.status === "missed" || day.status === "untracked");

    if (day.status === "today") {
      statusCol.appendChild(this.el("span", "status-chip status-chip-today", "TODAY"));
      const attempts = this.el("span", "status-attempts", "");
      if (month.unlimitedDaily) {
        attempts.textContent = "∞";
      } else {
        attempts.textContent = month.attemptsLeft === null ? "" : `${month.attemptsLeft} left`;
      }
      statusCol.appendChild(attempts);
      return statusCol;
    }

    if (
      day.status === "completed" ||
      day.status === "completed-local-only"
    ) {
      statusCol.appendChild(
        this.el(
          "span",
          "day-card-score",
          Math.floor(day.score ?? 0).toLocaleString(),
        ),
      );
      if (day.medal) {
        statusCol.appendChild(
          this.el(
            "span",
            `day-card-medal day-card-medal-${day.medal}`,
            MEDAL_LABEL[day.medal].toUpperCase(),
          ),
        );
      } else if (day.rank !== undefined && day.rank !== null) {
        statusCol.appendChild(this.el("span", "status-attempts", `#${day.rank}`));
      }
      return statusCol;
    }

    if (showGoldLock) {
      statusCol.appendChild(this.el("span", "day-card-lock", "🔒"));
      statusCol.appendChild(this.el("span", "status-chip status-chip-gold", "GOLD"));
      return statusCol;
    }

    if (day.status === "attempted") {
      statusCol.appendChild(
        this.el("span", "status-chip status-chip-muted", "STARTED"),
      );
      return statusCol;
    }
    if (day.status === "missed") {
      statusCol.appendChild(
        this.el("span", "status-chip status-chip-muted", "MISSED"),
      );
      return statusCol;
    }
    if (day.status === "untracked") {
      statusCol.appendChild(
        this.el("span", "status-chip status-chip-muted", "NO RECORD"),
      );
      return statusCol;
    }
    if (day.status === "future") {
      statusCol.appendChild(
        this.el("span", "status-chip status-chip-rehearsal", "REHEARSAL"),
      );
      return statusCol;
    }
    return statusCol;
  }

  private appendCalendarDayAction(
    card: HTMLElement,
    day: DayInfo & { dayOfMonth: number },
    month: PatrolCalendarMonth,
    handlers: { onPlayDay?: (date: string) => void },
  ): void {
    const canFlyArchive = !!month.canFlyArchive;
    const showWebGoldPatrol = !!month.showWebGoldPatrol;
    const archivePast = patrolDayEligibleForArchiveCalendarAction(
      day.status,
      day.date,
      month.todayDate,
    );

    let actionBtn: HTMLButtonElement | null = null;

    if (
      day.status === "today" &&
      canFlyArchive &&
      handlers.onPlayDay &&
      (month.unlimitedDaily || month.attemptsLeft === null || month.attemptsLeft > 0)
    ) {
      actionBtn = this.button(FLY_THIS_PATROL, true, () => handlers.onPlayDay!(day.date));
    } else if (archivePast && canFlyArchive && handlers.onPlayDay) {
      const replayed =
        day.status === "completed" || day.status === "completed-local-only";
      actionBtn = this.button(
        replayed ? REPLAY_THIS_PATROL : FLY_THIS_PATROL,
        true,
        () => handlers.onPlayDay!(day.date),
      );
    } else if (archivePast && showWebGoldPatrol && this.cb.onUnlockGoldPatrol) {
      actionBtn = this.button("Unlock Gold Patrol", true, () =>
        this.cb.onUnlockGoldPatrol?.("calendar_unlock"),
      );
      actionBtn.classList.add("gold-patrol-plan");
    }

    if (!actionBtn) return;
    actionBtn.classList.add("day-card-action", "chamfer");
    actionBtn.addEventListener("click", (e) => e.stopPropagation());
    const actionWrap = this.el("div", "day-card-action-wrap", "");
    actionWrap.appendChild(actionBtn);
    card.appendChild(actionWrap);
  }

  private buildCalendarDayCard(
    day: DayInfo & { dayOfMonth: number },
    month: PatrolCalendarMonth,
    handlers: { onPlayDay?: (date: string) => void },
  ): HTMLElement {
    const todayClass = day.status === "today" ? " day-card-today" : "";
    const card = this.el("div", `day-card chamfer${todayClass}`, "");
    card.dataset.date = day.date;

    const d = new Date(`${day.date}T00:00:00.000Z`);
    const weekday = d
      .toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })
      .toUpperCase();
    const { name, sub } = this.dayRowMutatorCopy(day);

    const dateCol = this.el("div", "day-card-date", "");
    dateCol.appendChild(this.el("span", "day-card-weekday", weekday));
    dateCol.appendChild(this.el("span", "day-card-num", String(day.dayOfMonth)));

    const mutCol = this.el("div", "day-card-mutator", "");
    mutCol.appendChild(this.el("span", "day-card-name", name));
    mutCol.appendChild(this.el("span", "day-card-sub", sub));

    card.append(dateCol, mutCol, this.buildDayRowStatus(day, month));
    this.appendCalendarDayAction(card, day, month, handlers);

    const lockedPast =
      !month.isPremiumOrAdmin &&
      day.date < month.todayDate &&
      day.status !== "today";
    if (lockedPast) {
      card.setAttribute("aria-label", "Locked. Requires Gold Patrol.");
      card.classList.add("day-card-locked");
      card.addEventListener("click", () => this.cb.onUnlockGoldPatrol?.("calendar_unlock"));
    }

    return card;
  }

  /**
   * Highlight `focusDate` and bring its card fully into the week row.
   * Never clicks a day card: locked past days open the Gold Patrol paywall on click.
   */
  private scrollCalendarToDate(weekList: HTMLElement, focusDate?: string): void {
    if (!focusDate) return;
    const card = weekList.querySelector<HTMLElement>(`.day-card[data-date="${focusDate}"]`);
    if (!card) return;
    card.classList.add("day-card-from-strip");
    const reveal = (): void => {
      const section = card.closest<HTMLElement>(".week-section");
      const track = card.closest<HTMLElement>(".week-track");
      section?.scrollIntoView({ block: "nearest", inline: "nearest" });
      if (track) {
        track.style.scrollSnapType = "none";
        track.style.scrollBehavior = "auto";
      }
      card.scrollIntoView({ block: "center", inline: "center" });
      if (track && track.scrollWidth > track.clientWidth) {
        const left =
          card.getBoundingClientRect().left - track.getBoundingClientRect().left + track.scrollLeft;
        track.scrollLeft = left - (track.clientWidth - card.offsetWidth) / 2;
      }
    };
    reveal();
    requestAnimationFrame(() => requestAnimationFrame(reveal));
  }

  private attachWeekTrackPeekEffects(weekList: HTMLElement): void {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (window.matchMedia("(min-width: 900px)").matches) return;

    const tracks = weekList.querySelectorAll<HTMLElement>(".week-track");
    for (const track of tracks) {
      track.style.scrollBehavior = "smooth";
      const cards = track.querySelectorAll<HTMLElement>(".day-card");
      const observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            entry.target.classList.toggle(
              "day-card-peek",
              entry.intersectionRatio < 0.75,
            );
          }
        },
        { root: track, threshold: [0, 0.25, 0.5, 0.75, 1] },
      );
      cards.forEach((c) => observer.observe(c));
    }
  }

  /**
   * Patrol history calendar: a month at a time, Sunday-start grid, tap a
   * day for its mutator(s) and result. Reached from the daily lobby's
   * Patrol Calendar button. Returns its screen, so the caller can tell when it is gone.
   */
  showPatrolCalendar(
    month: PatrolCalendarMonth,
    handlers: {
      onBack: () => void;
      onPrevMonth: () => void;
      onNextMonth: () => void;
      onPlayDay?: (date: string) => void;
    },
    focusDate?: string,
  ): HTMLElement {
    this.clear();
    this.pauseBtn.style.display = "none";

    const screen = this.el("div", "screen calendar-screen calendar-screen-v2", "");
    this.makeSubmenu(screen, handlers.onBack);
    screen.appendChild(this.el("div", "heading gold small", "PATROL CALENDAR"));
    screen.appendChild(this.el("div", "divider", ""));

    const nav = this.el("div", "calendar-nav", "");
    const prev = this.button("‹", false, handlers.onPrevMonth);
    prev.disabled = !month.canGoPrev;
    prev.classList.add("calendar-nav-btn", "chamfer");
    prev.setAttribute("aria-label", "Previous month");
    const next = this.button("›", false, handlers.onNextMonth);
    next.disabled = !month.canGoNext;
    next.classList.add("calendar-nav-btn", "chamfer");
    next.setAttribute("aria-label", "Next month");
    nav.append(prev, this.el("span", "calendar-month-label", month.label), next);
    screen.appendChild(nav);

    if (month.showWebGoldPatrol && this.cb.onUnlockGoldPatrol) {
      const strip = document.createElement("button");
      strip.type = "button";
      strip.className = "gold-strip chamfer";
      strip.appendChild(this.el("span", "gold-strip-icon", "♛"));
      const copy = this.el("span", "gold-strip-copy", "");
      copy.appendChild(this.el("span", "gold-strip-eyebrow", "GOLD PATROL"));
      copy.appendChild(
        this.el(
          "span",
          "gold-strip-title",
          this.isGoldFairness()
            ? "Full Past-Patrol Archive (140+ daily runs) and personal history."
            : "Every past patrol. Unlimited daily runs.",
        ),
      );
      strip.append(copy, this.el("span", "gold-strip-chevron", "›"));
      strip.addEventListener("click", () => this.cb.onUnlockGoldPatrol?.("calendar_unlock"));
      screen.appendChild(strip);
    }

    const weekList = this.el("div", "week-list", "");
    const reversedWeeks = [...month.weeks].reverse();
    for (const week of reversedWeeks) {
      let days = week
        .filter((c): c is DayInfo & { dayOfMonth: number } => c !== null)
        .slice()
        .sort((a, b) => (a.date < b.date ? 1 : -1));
      if (!month.showFutureCalendarDays) {
        days = days.filter((d) => d.date <= month.todayDate);
      }
      if (days.length === 0) continue;

      const section = this.el("div", "week-section", "");
      const header = this.el("div", "week-header", "");
      header.appendChild(
        this.el(
          "span",
          "week-header-label",
          this.weekSectionLabel(days, month.todayDate),
        ),
      );
      header.appendChild(this.el("span", "week-header-rule", ""));
      section.appendChild(header);

      const track = this.el("div", "week-track", "");
      for (const day of days) {
        track.appendChild(this.buildCalendarDayCard(day, month, handlers));
      }
      section.appendChild(track);
      weekList.appendChild(section);
    }
    screen.appendChild(weekList);
    this.attachWeekTrackPeekEffects(weekList);

    if (month.loading) {
      screen.appendChild(this.el("div", "field-hint center", "Syncing your account's record…"));
    } else if (month.serverUnavailable) {
      screen.appendChild(
        this.el("div", "field-hint center", "Couldn't reach the server, showing this device's local history."),
      );
    } else if (!month.signedIn) {
      screen.appendChild(
        this.el(
          "div",
          "field-hint center",
          "Signed out: showing this device's local history only. Sign in to sync your full record.",
        ),
      );
    }
    this.root.appendChild(screen);
    this.scrollCalendarToDate(weekList, focusDate);
    return screen;
  }

  /**
   * Training Ground send-off (daily-only site): the run is unscored, so no
   * stats ceremony — just a nudge toward the real patrol.
   */
  showTrainingEnd(
    attemptsLeft: number,
    opts?: { firstFlight?: boolean; onFlyPatrol?: () => void; challengeLine?: string | null },
  ): void {
    this.clear();
    this.pauseBtn.style.display = "none";

    const screen = this.el("div", "screen gameover-screen", "");
    if (opts?.firstFlight) {
      screen.appendChild(this.el("div", "heading gold small", "FIRST FLIGHT"));
      screen.appendChild(this.el("div", "divider", ""));
      screen.appendChild(
        this.el(
          "div",
          "hint",
          FIRST_FLIGHT_PATROL_LINE,
        ),
      );
      if (opts.challengeLine) screen.appendChild(this.el("div", "hint", escapeHtml(opts.challengeLine)));
      const fly = (): void => {
        if (opts.onFlyPatrol) opts.onFlyPatrol();
        else this.cb.onDaily();
      };
      const daily = this.button("Fly today's patrol", true, fly);
      daily.classList.add("launch");
      screen.appendChild(daily);
      screen.appendChild(this.button("Skip", false, () => this.cb.onQuitToMenu()));
      this.root.appendChild(screen);
      return;
    }
    screen.appendChild(this.el("div", "heading gold small", "TRAINING OVER"));
    screen.appendChild(this.el("div", "divider", ""));
    screen.appendChild(
      this.el(
        "div",
        "hint",
        attemptsLeft > 0
          ? "Ready for the real thing?"
          : `Next patrol at ${dailyResetLabel()}`,
      ),
    );
    if (attemptsLeft > 0) {
      const daily = this.button("Fly the Daily Patrol", true, () => this.cb.onDaily());
      daily.classList.add("launch");
      screen.appendChild(daily);
    }
    screen.appendChild(this.button("Train again", attemptsLeft <= 0, () => this.cb.onRestart()));
    screen.appendChild(this.button("Back to base", false, () => this.cb.onQuitToMenu()));
    this.root.appendChild(screen);
  }

  /** Powers codex: what every pickup does, so nothing in a run is a mystery. */
  showPowers(onBack: () => void): void {
    this.newPage();
    this.pauseBtn.style.display = "none";

    const screen = this.el("div", "screen", "");
    this.makeSubmenu(screen, onBack);
    screen.appendChild(this.el("div", "heading gold small", "POWERS"));
    screen.appendChild(this.el("div", "divider", ""));
    screen.appendChild(
      this.el(
        "div",
        "field-hint center",
        "Pickups fire the instant you grab them, no button. Every power can appear from minute zero.",
      ),
    );

    const list = this.el("div", "powers-list", "");
    for (const id of SPAWNABLE_POWER_IDS) {
      list.appendChild(
        this.el(
          "div",
          "power-row",
          `<span class="power-dot" style="background:${POWER_COLORS[id]};box-shadow:0 0 8px ${POWER_COLORS[id]}"></span>` +
            `<span class="power-name">${POWER_NAMES[id]}</span>` +
            `<span class="power-desc">${POWER_HINTS[id]}</span>`,
        ),
      );
    }
    screen.appendChild(list);

    screen.appendChild(
      this.el(
        "div",
        "field-hint center",
        "Skill kills pay extra: pulse shots score 2x, shattering frozen drones scores 1.5x and builds your multiplier twice as fast.",
      ),
    );

    // suggest-a-power mini form: ideas land in the regular feedback log
    const suggest = this.el("div", "power-suggest", "");
    suggest.appendChild(
      this.el("div", "field-hint center", "Got an idea for a new power? Beam it in."),
    );
    const idea = document.createElement("textarea");
    idea.className = "field";
    idea.placeholder = "Name it, describe what it does…";
    idea.maxLength = 500;
    idea.rows = 2;
    suggest.appendChild(idea);
    const error = this.el("div", "form-error", "");
    suggest.appendChild(error);
    const send = this.button("Suggest power", false, () => {
      const text = idea.value.trim();
      if (text.length < 3) {
        error.textContent = "Tell us a little more first.";
        return;
      }
      send.disabled = true;
      send.textContent = "Transmitting…";
      error.textContent = "";
      this.cb
        .onFeedback(`[Power idea] ${text}`, "")
        .then(() => {
          suggest.innerHTML = "";
          suggest.appendChild(
            this.el(
              "div",
              "field-hint center",
              "Received, pilot. The best ideas fly in a future patrol.",
            ),
          );
        })
        .catch((e: unknown) => {
          send.disabled = false;
          send.textContent = "Suggest power";
          error.textContent =
            e instanceof Error ? e.message : "Transmission failed. Try again.";
        });
    });
    send.classList.add("small-btn");
    suggest.appendChild(send);
    screen.appendChild(suggest);

    const back = this.button("Back", false, onBack);
    back.classList.add("small-btn");
    screen.appendChild(back);
    this.root.appendChild(screen);
  }

  /** Settings screen: audio/shake toggles + flight manual. */
  showSettings(touchDevice: boolean, onBack: () => void, community?: MenuCommunity): void {
    this.newPage();
    this.pauseBtn.style.display = "none";

    const screen = this.el("div", "screen", "");
    this.makeSubmenu(screen, onBack);
    screen.appendChild(this.el("div", "heading gold small", "SETTINGS"));
    screen.appendChild(this.el("div", "divider", ""));

    const tier: "free" | "premium" | "admin" = community?.tier ?? "free";

    const accountSection = this.el("div", "settings-section", "");
    accountSection.appendChild(this.el("div", "manual-title", "ACCOUNT"));
    const accountPanel = this.el("div", "settings-panel chamfer", "");
    const tierRow = this.el("div", "settings-row", "");
    tierRow.appendChild(this.el("span", "settings-row-label", "ACCOUNT"));
    const badgeClass =
      tier === "admin"
        ? "tier-badge tier-badge-crew"
        : tier === "premium"
          ? "tier-badge tier-badge-premium"
          : "tier-badge tier-badge-free";
    const badgeLabel = tier === "admin" ? "CREW" : tier === "premium" ? "PREMIUM" : "FREE";
    tierRow.appendChild(this.el("span", badgeClass, badgeLabel));
    accountPanel.appendChild(tierRow);

    const showGoPremium =
      tier === "free" && community?.webBillingEnabled && this.cb.onUnlockGoldPatrol;
    const showManage =
      tier === "premium" && community?.hasStripeCustomer && this.cb.onManageGoldPatrol;
    if (showGoPremium || showManage) {
      accountPanel.appendChild(this.el("div", "settings-hairline", ""));
      if (showGoPremium) {
        const go = document.createElement("button");
        go.type = "button";
        go.className = "settings-row settings-row-link";
        go.innerHTML =
          `<span>Go Premium: unlock Gold Patrol</span><span class="settings-row-chevron">›</span>`;
        go.addEventListener("click", () => this.cb.onUnlockGoldPatrol?.("settings"));
        accountPanel.appendChild(go);
      } else if (showManage) {
        const manage = document.createElement("button");
        manage.type = "button";
        manage.className = "settings-row settings-row-link";
        manage.innerHTML =
          `<span>Manage Gold Patrol subscription</span><span class="settings-row-chevron">›</span>`;
        manage.addEventListener("click", () => this.cb.onManageGoldPatrol?.());
        accountPanel.appendChild(manage);
      }
    }
    if (this.cb.onNativeSettings) {
      // App shell: account, reminders, Manage Gold and crew tools are native screens.
      accountPanel.appendChild(this.el("div", "settings-hairline", ""));
      const native = document.createElement("button");
      native.type = "button";
      native.className = "settings-row settings-row-link";
      native.innerHTML = `<span>Account, reminders and crew tools</span><span class="settings-row-chevron">›</span>`;
      native.addEventListener("click", () => this.cb.onNativeSettings?.());
      accountPanel.appendChild(native);
      if ((tier === "premium" || tier === "admin") && this.cb.onNativeAnalytics) {
        const analytics = document.createElement("button");
        analytics.type = "button";
        analytics.className = "settings-row settings-row-link";
        analytics.innerHTML = `<span>Gold Patrol analytics</span><span class="settings-row-chevron">›</span>`;
        analytics.addEventListener("click", () => this.cb.onNativeAnalytics?.());
        accountPanel.appendChild(analytics);
      }
    }
    accountSection.appendChild(accountPanel);

    if (community?.callsign) {
      const profile = this.el(
        "button",
        "link-btn",
        `Pilot profile · ${escapeHtml(sanitizeCallsignForDisplay(community.callsign))}`,
      );
      profile.addEventListener("click", () => this.cb.onProfile());
      accountSection.appendChild(profile);
      accountSection.appendChild(
        this.el("div", "field-hint center", "Country, wingmates, and sign out live here."),
      );
    } else {
      const signIn = this.el("button", "link-btn", "Sign in");
      signIn.addEventListener("click", () => this.cb.onCrewSignIn());
      accountSection.appendChild(signIn);
      accountSection.appendChild(
        this.el(
          "div",
          "field-hint center",
          "Optional. Needed to save a score to the board from a new device.",
        ),
      );
    }
    screen.appendChild(accountSection);

    const manualTitle = this.el("div", "manual-title", "FLIGHT MANUAL");
    const manual = this.el("div", "manual", "");
    let paintManual: () => void;
    paintManual = (): void => {
      const controls = this.cb.getControls();
      const binds = this.cb.getKeyBindings();
      const rows = touchDevice
        ? controls.mode === "tilt"
          ? [
              ["Fly", "tilt your phone, the ship follows the lean"],
              ["Pause", "the II button, top right"],
            ]
          : this.settings.inertia
            ? [
                ["Fly", "drag anywhere, the ship flies where you point"],
                ["Pause", "the II button, top right"],
              ]
            : [
                ["Fly", "drag anywhere, ship goes that way"],
                ["Pause", "the II button, top right"],
              ]
        : this.settings.inertia
          ? [
              ["Thrust", formatKeyList(binds.up)],
              ["Turn", `${formatKeyList(binds.left)} ${formatKeyList(binds.right)}`],
              ["Pause", formatKeyList(binds.pause)],
            ]
          : [
              [
                "Fly",
                `${formatKeyList(binds.up)} ${formatKeyList(binds.left)} ${formatKeyList(binds.down)} ${formatKeyList(binds.right)}`,
              ],
              ["Pause", formatKeyList(binds.pause)],
            ];
      manual.innerHTML = rows
        .map(([k, v]) => `<div><span class="k">${k}</span><span class="v">${v}</span></div>`)
        .join("");
    };
    paintManual();

    if (community?.clipInbox) {
      const crewSection = this.el("div", "settings-section", "");
      crewSection.appendChild(this.el("div", "manual-title", "CREW"));
      const crewPanel = this.el("div", "settings-panel settings-panel-crew chamfer", "");
      if (recordingSupported()) {
        crewPanel.appendChild(this.toggleRow([["recordRuns", "Record runs"]]));
        crewSection.appendChild(
          this.el(
            "div",
            "field-hint center",
            "Saves a local clip of each run. Send to inbox posts the webm and JSON pair for Grok. " +
              "A quick toggle also shows up on the game-over screen after a run.",
          ),
        );
      } else {
        const row = this.el("div", "toggles", "");
        const dead = document.createElement("button");
        dead.textContent = "Record runs: unavailable";
        dead.disabled = true;
        dead.classList.add("off");
        row.appendChild(dead);
        crewPanel.appendChild(row);
        crewSection.appendChild(this.el("div", "field-hint center", recordingUnavailableReason()));
      }
      crewPanel.appendChild(this.toggleRow([["recordingMode", "Recording mode"]]));
      crewSection.appendChild(crewPanel);
      crewSection.appendChild(
        this.el(
          "div",
          "field-hint center",
          "Capture menus and game over, not just the run. Desktop Chrome: pick this tab when asked.",
        ),
      );
      screen.appendChild(crewSection);
    }

    const gameplaySection = this.el("div", "settings-section", "");
    gameplaySection.appendChild(this.el("div", "manual-title", "GAMEPLAY"));
    gameplaySection.appendChild(
      this.toggleRow([
        ["sound", "Sound"],
        ["music", "Music"],
        ["screenShake", "Shake"],
        ["inertia", "Inertia"],
      ]),
    );

    const senseRow = this.el("div", "toggles", "");
    senseRow.appendChild(this.senseButton("directSpeed", "Direct speed"));
    if (touchDevice && this.cb.getControls().tiltSupported) {
      senseRow.appendChild(this.senseButton("tiltSensitivity", "Tilt sense"));
    }
    gameplaySection.appendChild(senseRow);
    gameplaySection.appendChild(this.effectsRow());

    gameplaySection.appendChild(
      this.el(
        "div",
        "field-hint center",
        "Direct control is the default: the ship goes where you point. " +
          "Inertia ON adds thrust-and-drift piloting for flavor. Leaderboards don't care either way.",
      ),
    );

    if (touchDevice && this.cb.getControls().tiltSupported) {
      gameplaySection.appendChild(
        this.el(
          "div",
          "field-hint center",
          "Tilt steering: lean the phone to fly.",
        ),
      );
      const row = this.el("div", "toggles", "");
      const tiltBtn = document.createElement("button");
      const stickBtn = document.createElement("button");
      const recal = this.button("Recalibrate tilt", false, () => {
        this.cb.onRecalibrate();
        recal.textContent = "Recalibrated ✓";
        setTimeout(() => (recal.textContent = "Recalibrate tilt"), 1200);
      });
      recal.classList.add("small-btn");
      const paintControls = (): void => {
        const mode = this.cb.getControls().mode;
        tiltBtn.textContent = `Tilt: ${mode === "tilt" ? "ON" : "OFF"}`;
        tiltBtn.classList.toggle("off", mode !== "tilt");
        stickBtn.textContent = `Stick: ${mode === "stick" ? "ON" : "OFF"}`;
        stickBtn.classList.toggle("off", mode !== "stick");
        recal.style.display = mode === "tilt" ? "" : "none";
        paintManual();
      };
      tiltBtn.addEventListener("click", () => void this.cb.onControlModeChange("tilt").then(paintControls));
      stickBtn.addEventListener("click", () => void this.cb.onControlModeChange("stick").then(paintControls));
      paintControls();
      row.append(tiltBtn, stickBtn);
      gameplaySection.appendChild(row);
      gameplaySection.appendChild(recal);
    }
    screen.appendChild(gameplaySection);

    // re-paint the flight manual when Inertia is flipped
    const inertiaBtn = [...screen.querySelectorAll(".toggles button")].find((b) =>
      (b as HTMLButtonElement).textContent?.startsWith("Inertia"),
    );
    inertiaBtn?.addEventListener("click", () => paintManual());

    const pilotSection = this.el("div", "settings-section", "");
    pilotSection.appendChild(this.el("div", "manual-title", "PILOT"));
    pilotSection.appendChild(manualTitle);
    pilotSection.appendChild(manual);

    if (!touchDevice) {
      pilotSection.appendChild(this.el("div", "manual-title", "KEY BINDINGS"));
      pilotSection.appendChild(this.buildKeybindEditor(paintManual));
      pilotSection.appendChild(
        this.el("div", "field-hint center", "Click a binding, then press a key. Esc cancels."),
      );
    }

    pilotSection.appendChild(
      this.el(
        "div",
        "hint",
        "Powers auto-activate on pickup. Touching a drone is fatal, unless shielded.<br/>Chain kills to build your multiplier and climb the leaderboard.",
      ),
    );

    if (isNativeApp()) {
      pilotSection.appendChild(this.el("div", "manual-title", "REMINDERS"));
      const notifRow = this.el("div", "toggles", "");
      const dailyBtn = document.createElement("button");
      const streakBtn = document.createElement("button");
      const paintNotif = (): void => {
        const p = nativeNotifPrefs();
        dailyBtn.textContent = `Daily patrol: ${p.daily ? "ON" : "OFF"}`;
        dailyBtn.classList.toggle("off", !p.daily);
        streakBtn.textContent = `Streak at risk: ${p.streakAtRisk ? "ON" : "OFF"}`;
        streakBtn.classList.toggle("off", !p.streakAtRisk);
      };
      dailyBtn.addEventListener("click", () => {
        void setNativeNotifDaily(!nativeNotifPrefs().daily).then(paintNotif);
      });
      streakBtn.addEventListener("click", () => {
        void setNativeNotifStreak(!nativeNotifPrefs().streakAtRisk).then(paintNotif);
      });
      paintNotif();
      notifRow.append(dailyBtn, streakBtn);
      pilotSection.appendChild(notifRow);
      pilotSection.appendChild(
        this.el(
          "div",
          "field-hint center",
          "Local reminders only, at midnight Pacific. First launch never asks. Streak warning is off until you turn it on.",
        ),
      );
    }
    screen.appendChild(pilotSection);

    const privacySection = this.el("div", "settings-section", "");
    privacySection.appendChild(this.el("div", "manual-title", "PRIVACY"));
    const privacy = this.el("button", "link-btn", "Privacy policy");
    privacy.addEventListener("click", () => openPrivacyPolicy());
    privacySection.appendChild(privacy);

    const feedback = this.button(this.dayUi().creatorContact ? CREATOR_CONTACT_LABEL : "Send feedback", false, () =>
      this.showFeedback(() => this.showSettings(touchDevice, onBack, community)),
    );
    feedback.classList.add("small-btn");
    privacySection.appendChild(feedback);
    screen.appendChild(privacySection);

    const back = this.button("Back", false, onBack);
    back.classList.add("small-btn");
    screen.appendChild(back);
    this.root.appendChild(screen);
  }

  /** The result's way to write in: "Talk to the creator" when ui.lobby creatorContact is on. Over the result, never instead of it. */
  private resultContactLink(): HTMLElement {
    const contact = this.dayUi().creatorContact;
    const link = this.el("button", `link-btn result-contact${contact ? " creator-contact-link" : ""}`, contact ? CREATOR_CONTACT_LABEL : "Found a bug? Send feedback");
    (link as HTMLButtonElement).type = "button";
    link.addEventListener("click", () => this.showFeedback(null));
    return link;
  }

  /** The launch block with the talk line at its end, in every paint of it. */
  private withTalkRow(block: HTMLElement, info: DailyLobbyInfo): HTMLElement {
    const row = this.lobbyTalkRow(info);
    if (row) block.appendChild(row);
    return block;
  }

  /**
   * The lobby's own line (ui.lobby creatorContact / updatesDot), on phones and desktop, signed in or
   * not: plain words, no icon to guess, below the launch so it never competes with it.
   */
  private lobbyTalkRow(info: DailyLobbyInfo): HTMLElement | null {
    const day = this.dayUi();
    if (!day.creatorContact && !day.updatesDot) return null;
    const row = this.el("div", "lobby-talk-row", "");
    if (day.creatorContact) {
      const talk = document.createElement("button");
      talk.type = "button";
      talk.className = "lobby-talk-link";
      talk.textContent = CREATOR_CONTACT_LABEL;
      talk.addEventListener("click", () =>
        this.showFeedback(() => {
          this.backToLobby(info);
          this.root.querySelector<HTMLElement>(".lobby-talk-link")?.focus({ preventScroll: true });
        }),
      );
      row.appendChild(talk);
    }
    if (day.updatesDot) {
      const news = document.createElement("button");
      news.type = "button";
      news.className = "lobby-talk-link lobby-whats-new";
      news.textContent = "What's new";
      const dot = this.el("span", "whats-new-dot", "");
      dot.setAttribute("aria-label", "unread");
      (dot as HTMLElement).hidden = !this.updateUnread();
      news.appendChild(dot);
      news.addEventListener("click", () => this.openLatestFieldUpdate());
      row.appendChild(news);
    }
    return row;
  }

  /**
   * Feedback form: message + optional email for follow-ups and rewards.
   * Pass null for onBack to open it as an overlay ON TOP of the current
   * screen (used from game over, so the results/save-score UI underneath
   * survives) — Back then just closes the form.
   * With ui.lobby creatorContact it is "Talk to the creator": same route, fields, limits and badge.
   */
  private showFeedback(onBackOrNull: (() => void) | null): void {
    const overlay = onBackOrNull === null;
    const contact = this.dayUi().creatorContact;
    // An overlay sits on top of whatever submenu state was already active
    // (currently only ever Game Over, which has none). Save it so closing
    // the overlay restores it instead of leaving Escape pointed at a
    // closure that already ran.
    const prevBack = this.submenuBack;
    const prevScreen = this.submenuBackScreen;
    if (!overlay) {
      this.newPage();
      this.pauseBtn.style.display = "none";
    }

    const screen = this.el("div", `screen feedback-screen${overlay ? " feedback-overlay" : ""}${contact ? " creator-contact" : ""}`, "");
    const title = contact ? "TALK TO THE CREATOR" : "PILOT DEBRIEF";
    if (overlay) {
      screen.setAttribute("role", "dialog");
      screen.setAttribute("aria-modal", "true");
      screen.setAttribute("aria-label", title);
    }
    const onBack =
      onBackOrNull ??
      ((): void => {
        this.submenuBack = prevBack;
        this.submenuBackScreen = prevScreen;
        this.closeOverlay(screen);
      });
    this.makeSubmenu(screen, onBack);
    screen.appendChild(this.el("div", "heading gold small", title));
    screen.appendChild(this.el("div", "divider", ""));
    screen.appendChild(
      this.el(
        "div",
        "field-hint center",
        contact ? CREATOR_CONTACT_INTRO : "Bugs, ideas, balance gripes: every report sharpens the patrol.",
      ),
    );

    const message = document.createElement("textarea");
    message.className = "field feedback-message";
    message.placeholder = contact ? "" : "What's on your mind, pilot?";
    message.maxLength = 2000;
    message.rows = 5;
    if (contact) {
      message.id = "creator-contact-message";
      screen.appendChild(this.fieldLabel("Your message", message.id));
    }
    screen.appendChild(message);

    const email = document.createElement("input");
    email.className = "field";
    email.type = "email";
    email.placeholder = contact ? "" : "Email (optional)";
    email.maxLength = 254;
    email.autocomplete = "email";
    if (contact) {
      email.id = "creator-contact-email";
      screen.appendChild(this.fieldLabel("Email for a reply (optional)", email.id));
    }
    screen.appendChild(email);
    if (contact) {
      // what travels with the words: the signed-in callsign and the device line api.sendFeedback adds. With no
      // profile read yet a held sign-in still goes with the message, so the callsign is named as a possibility.
      const sender = this.cb.feedbackSender?.() ?? null;
      const note = this.el(
        "div",
        "field-hint center creator-contact-privacy",
        escapeHtml(
          sender
            ? `Sent with your callsign ${sanitizeCallsignForDisplay(sender)} and your browser and screen size, so bugs can be found. Never shown on the board.`
            : "Sent with your browser and screen size, and your callsign if signed in, so bugs can be found. Never shown on the board.",
        ),
      );
      const privacy = document.createElement("button");
      privacy.type = "button";
      privacy.className = "link-btn creator-contact-policy";
      privacy.textContent = "Privacy";
      privacy.addEventListener("click", () => openPrivacyPolicy());
      note.appendChild(document.createTextNode(" "));
      note.appendChild(privacy);
      screen.appendChild(note);
    } else {
      screen.appendChild(
        this.el(
          "div",
          "field-hint center",
          "Leave an email if you'd like a reply, or rewards for the best reports.",
        ),
      );
    }

    const error = this.el("div", "form-error", "");
    error.setAttribute("role", "alert");
    screen.appendChild(error);

    const sendLabel = contact ? "Send message" : "Transmit";
    let sending = false;
    const send = this.button(sendLabel, true, () => {
      if (sending) return; // one press, one message
      const text = message.value.trim();
      if (text.length < 3) {
        error.textContent = "Tell us a little more first.";
        return;
      }
      sending = true;
      const hadFocus = document.activeElement === send;
      send.disabled = true;
      if (hadFocus) screen.focus({ preventScroll: true }); // a disabled button drops the focus
      send.textContent = contact ? "Sending…" : "Transmitting…";
      error.textContent = "";
      this.cb
        .onFeedback(text, email.value.trim())
        .then(() => {
          sending = false;
          // the pilot left the form while it was out: a late answer must not take over what is on screen now
          if (!screen.isConnected) return;
          screen.innerHTML = ""; // wipes the corner arrow too, so re-arm it
          this.makeSubmenu(screen, onBack);
          screen.appendChild(this.el("div", "heading gold small", contact ? "MESSAGE SENT" : "TRANSMISSION RECEIVED"));
          screen.appendChild(this.el("div", "divider", ""));
          screen.appendChild(
            this.el(
              "div",
              "field-hint center",
              contact
                ? escapeHtml(CREATOR_CONTACT_SENT)
                : "Thank you, pilot. Your report is in the log." +
                    (email.value.trim() ? "<br/>We'll reach out if it earns a reward." : ""),
            ),
          );
          const back = this.button("Back", false, onBack);
          back.classList.add("small-btn");
          screen.appendChild(back);
          back.focus();
        })
        .catch((e: unknown) => {
          sending = false;
          if (!screen.isConnected) return;
          // the draft stays as typed
          send.disabled = false;
          if (hadFocus && document.activeElement === screen) send.focus({ preventScroll: true });
          send.textContent = sendLabel;
          error.textContent = e instanceof Error ? e.message : "Transmission failed. Try again.";
        });
    });
    const back = this.button("Back", false, onBack);
    back.classList.add("small-btn");
    const row = contact ? this.el("div", "creator-contact-actions", "") : screen;
    row.appendChild(send);
    row.appendChild(back);
    if (row !== screen) screen.appendChild(row);
    this.root.appendChild(screen);
    if (!overlay && !contact) return;
    this.openOverlay(
      {
        el: screen,
        dialog: screen,
        onEscape: onBack,
        standIn: () => this.root.querySelector<HTMLElement>(".gameover-actions .result-contact"),
      },
      // a phone's keyboard would hide the words above the field: there the pilot taps it
      contact && !isCoarsePointerDevice() ? message : screen,
    );
  }

  private fieldLabel(text: string, forId: string): HTMLElement {
    const label = document.createElement("label");
    label.className = "field-label";
    label.htmlFor = forId;
    label.textContent = text;
    return label;
  }

  /** Restart on the Pause screen last drawn. */
  private pauseRestart: HTMLButtonElement | null = null;

  showPause(): void {
    const pressed = !!this.pauseRestart && document.activeElement === this.pauseRestart;
    this.clear();
    this.pauseBtn.style.display = "none";

    const screen = this.el("div", "screen", "");
    const heading = this.el("div", "heading gold", "PAUSED");
    screen.appendChild(heading);
    screen.appendChild(this.el("div", "divider", ""));
    screen.appendChild(this.button("Resume", true, () => this.cb.onResume()));
    const offer = this.cb.restartOffer();
    const restart = this.button(offer === "attempt" ? "Restart (uses 1 attempt)" : "Restart", false, () =>
      this.cb.onRestartPaused(offer),
    );
    // refused, it keeps its place: a second tap must not land on Main menu
    restart.disabled = offer === null;
    restart.classList.add("pause-restart");
    this.pauseRestart = restart;
    screen.appendChild(restart);
    screen.appendChild(this.button("Main menu", false, () => this.cb.onQuitToMenu()));
    screen.appendChild(this.toggleRow([
      ["sound", "Sound"],
      ["music", "Music"],
      ["screenShake", "Shake"],
      ["inertia", "Inertia"],
    ]));
    const senseRow = this.el("div", "toggles", "");
    senseRow.appendChild(this.senseButton("directSpeed", "Direct speed"));
    if (this.cb.getControls().mode === "tilt" || this.cb.getControls().tiltSupported) {
      senseRow.appendChild(this.senseButton("tiltSensitivity", "Tilt sense"));
    }
    screen.appendChild(senseRow);
    if (this.cb.getControls().mode === "tilt") {
      const recal = this.button("Recalibrate tilt", false, () => {
        this.cb.onRecalibrate();
        recal.textContent = "Recalibrated ✓";
        setTimeout(() => (recal.textContent = "Recalibrate tilt"), 1200);
      });
      recal.classList.add("small-btn");
      screen.appendChild(recal);
    }
    // Native play and mobile web: switch Touch <-> Tilt without restarting the run.
    if ((isNativePlay() || isTouchDevice()) && this.cb.getControls().tiltSupported) {
      if (this.cb.getControls().mode === "tilt") {
        const toTouch = this.button("Switch to touch", false, () => {
          void this.cb.onControlModeChange("stick").then(() => this.showPause());
        });
        toTouch.classList.add("small-btn");
        screen.appendChild(toTouch);
      } else {
        const toTilt = this.button("Switch to tilt", false, () => {
          let asked = false;
          this.showTiltReadyConfirm(
            () => {
              if (asked) return;
              asked = true;
              const confirm = this.frontScreen();
              void this.cb.onControlModeChange("tilt").then(() => {
                // cancelled or resumed meanwhile: do not put Pause over the flight
                if (this.frontScreen() === confirm) this.showPause();
              });
            },
            () => this.showPause(),
          );
        });
        toTilt.classList.add("small-btn");
        screen.appendChild(toTilt);
      }
    }
    this.root.appendChild(screen);
    if (pressed) {
      // the keyboard was on a Restart that was refused: another Enter must not choose for the pilot
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }

  /**
   * Boot gate: browsers block audio until a gesture, so the very first thing
   * players see is a tap-to-enter splash — the tap unlocks the epic intro.
   */
  showIntroGate(onEnter: () => void): void {
    this.clear();
    this.pauseBtn.style.display = "none";

    const gate = this.el("div", "intro-gate", "");
    gate.appendChild(this.wordmarkTitle());
    gate.appendChild(this.el("div", "enter", isTouchDevice() ? "Tap to enter" : "CLICK TO ENTER"));
    gate.appendChild(
      this.el("div", "gate-tagline", "Dodge the swarm · 3 attempts daily · same run for every pilot"),
    );
    gate.addEventListener("pointerdown", () => {
      this.clear();
      onEnter();
    });
    this.root.appendChild(gate);
  }

  /**
   * Pre-launch control picker (touch devices with a motion sensor): the
   * default drag-anywhere stick, or phone tilt.
   */
  showModeSelect(current: ControlMode, onPick: (mode: ControlMode) => void): void {
    this.clear();
    this.pauseBtn.style.display = "none";

    const screen = this.el("div", "screen", "");
    screen.appendChild(this.el("div", "heading gold small", "CHOOSE YOUR CONTROLS"));
    screen.appendChild(this.el("div", "divider", ""));

    const stick = this.button("Touch: drag anywhere to fly", current !== "tilt", () =>
      onPick("stick"),
    );
    const tilt = this.button("Tilt: lean your phone to fly", current === "tilt", () => {
      this.showTiltReadyConfirm(
        () => onPick("tilt"),
        () => this.showModeSelect(current, onPick),
      );
    });
    screen.appendChild(stick);
    screen.appendChild(tilt);
    screen.appendChild(
      this.el(
        "div",
        "field-hint center",
        "Hold your phone at your comfortable play angle before tapping, that becomes neutral.",
      ),
    );
    this.root.appendChild(screen);
  }

  /**
   * Confirm comfortable play angle before starting motion / capturing neutral.
   * Cancel returns to the caller (control picker or pause).
   */
  showTiltReadyConfirm(onConfirm: () => void, onCancel: () => void): void {
    this.clear();
    this.pauseBtn.style.display = "none";

    const screen = this.el("div", "screen", "");
    screen.appendChild(this.el("div", "heading gold small", "HOLD YOUR POSITION"));
    screen.appendChild(this.el("div", "divider", ""));
    screen.appendChild(
      this.el(
        "div",
        "field-hint center",
        "Hold your phone at your comfortable play angle, then confirm. That becomes neutral.",
      ),
    );
    screen.appendChild(this.button("Confirm", true, onConfirm));
    const cancel = this.button("Cancel", false, onCancel);
    cancel.classList.add("small-btn");
    screen.appendChild(cancel);
    this.root.appendChild(screen);
  }

  /** Tutorial overlay: an instruction banner up top and a skip button. */
  showTutorialHud(onSkip: () => void): void {
    this.clear();
    this.pauseBtn.style.display = "none";

    const hint = this.el("div", "tutorial-hint", "");
    hint.id = "tutorial-hint";
    this.root.appendChild(hint);

    const skip = this.button("Skip tutorial", false, onSkip);
    skip.className = "tutorial-skip";
    this.root.appendChild(skip);
  }

  /**
   * First Flight overlay: the TUTORIAL tag, up for the whole flight (it opens by
   * itself and looks like the real game), the hint strip, and a gold one-press
   * skip that says where it goes. The space keeps the button's two lines apart
   * when they are read out.
   */
  showFirstFlightHud(onSkip: () => void): void {
    this.clear();
    this.pauseBtn.style.display = "none";

    this.root.appendChild(this.el("div", "first-flight-tag chamfer", "<b>TUTORIAL</b> <span>Costs no attempt</span>"));

    const hint = this.el("div", "tutorial-hint", "");
    hint.id = "tutorial-hint";
    this.root.appendChild(hint);

    const skip = this.button("", false, onSkip);
    skip.innerHTML = "<b>Skip tutorial</b> <span>Fly the real patrol</span>";
    skip.className = "tutorial-skip first-flight-skip chamfer";
    skip.dataset.action = "skip-first-flight";
    this.root.appendChild(skip);
  }

  setTutorialHint(html: string): void {
    const hint = document.getElementById("tutorial-hint");
    if (!hint) return;
    hint.textContent = tutorialHintStrip(html);
    // retrigger the pop-in animation on every new instruction
    hint.classList.remove("pop");
    void hint.offsetWidth;
    hint.classList.add("pop");
  }

  /**
   * Blocking tutorial message: the world pauses behind it, and a tap/click
   * anywhere dismisses it (leaving the same text as the top reminder banner).
   */
  showTutorialMessage(html: string, onDismiss: () => void): void {
    document.querySelector(".tutorial-catcher")?.remove();
    // hide the reminder banner while the modal is up — otherwise the same
    // text shows twice; it reappears (via setTutorialHint) on dismiss
    const hint = document.getElementById("tutorial-hint");
    if (hint) hint.style.display = "none";

    const catcher = this.el("div", "tutorial-catcher", "");
    const card = this.el("div", "tutorial-modal", html);
    card.appendChild(this.el("div", "tap-continue", "tap anywhere to continue"));
    catcher.appendChild(card);
    catcher.addEventListener("pointerdown", () => {
      catcher.remove();
      if (hint) hint.style.display = "";
      this.setTutorialHint(html);
      onDismiss();
    });
    this.root.appendChild(catcher);
  }

  /** Post-tutorial send-off: straight into a run, or back to the menu. */
  showTutorialEnd(onLaunch: () => void, onMenu: () => void): void {
    this.clear();
    this.pauseBtn.style.display = "none";

    const screen = this.el("div", "screen", "");
    screen.appendChild(this.el("div", "heading gold small", "YOU'RE READY, PILOT"));
    screen.appendChild(this.el("div", "divider", ""));
    screen.appendChild(
      this.el(
        "div",
        "hint",
        "Top today's board. Above all, survive.",
      ),
    );
    const launch = this.button("Launch", true, onLaunch);
    launch.classList.add("launch");
    screen.appendChild(launch);
    screen.appendChild(this.button("Main menu", false, onMenu));
    this.root.appendChild(screen);
  }

  /**
   * Game-over screen, redesigned around THIS RUN (2026-08-18: the shipped
   * `88e7632` pass fixed World rank #null and added the mini board, but
   * Lucas's original complaint — "buggy / too much info" — was still true:
   * Survived + Score + Peak multiplier + Kills + Best (all-time) + a score
   * breakdown sentence + a longest-flight delta + a rank summary + a
   * country rank + a gap sentence + the mini board, all stacked with equal
   * visual weight. Nothing competed with the score, because nothing was
   * demoted. Now: one hero number, this run's highlight/medal, a compact
   * comparison board, the actions a player actually came here for, and
   * everything else (all-time best, peak multiplier, kill count, the score
   * breakdown, the PB-time comparison) behind a single "Details" toggle —
   * see gameOverDetailsToggle. Reference for the hierarchy:
   * sam/pilot-safety-and-highlights (fa9d25e), NOT its callsign filter or
   * moderation, which main already ships its own (different, deliberately
   * kept) version of.
   */
  showGameOver(stats: GameOverStats): void {
    // A result drawn again (its score was refused, its pilot named) under a form the pilot is writing in: the
    // form is never touched, so its words, focus and phone keyboard stay. The new result goes under it.
    this.topOverlay();
    const form = this.overlays.find((o) => o.el.classList.contains("feedback-overlay"))?.el ?? null;
    this.clear(form);
    this.paintGameOver(stats);
    if (!form) return;
    while (this.root.lastElementChild && this.root.lastElementChild !== form) this.root.insertBefore(this.root.lastElementChild, form);
    this.syncInert();
  }

  private paintGameOver(stats: GameOverStats): void {
    this.pauseBtn.style.display = "none";
    if (stats.resultV2) {
      this.showGameOverV2(stats);
      return;
    }

    // transparent + slow fade: the canvas death veil provides the backdrop
    const screen = this.el("div", "screen gameover-screen", "");
    this.applyGameOverSlide(screen, stats);
    screen.appendChild(this.el("div", "heading", "GAME OVER"));
    if (stats.daily) {
      const today = patrolDateStr();
      const archive = stats.patrolDate && stats.patrolDate !== today ? stats.patrolDate : null;
      const label = stats.preview
        ? "DAILY PATROL PREVIEW"
        : stats.unranked
          ? "UNRANKED PRACTICE"
          : archive
            ? archivePatrolTag(archive)
            : "DAILY PATROL";
      const tag =
        stats.mutatorNames && stats.mutatorNames.length > 0
          ? `${label} &nbsp;·&nbsp; ${escapeHtml(stats.mutatorNames.join(" + "))}`
          : label;
      screen.appendChild(this.el("div", "daily-tag", tag));
      if (stats.unranked) {
        screen.appendChild(this.el("div", "preview-badge chamfer", "UNRANKED PRACTICE"));
      }
    } else if (stats.gameMode === "ironrain") {
      screen.appendChild(this.el("div", "ironrain-tag", "IRON RAIN"));
    }
    screen.appendChild(this.el("div", "divider", ""));

    // HERO: the one number a player actually came here for, this run's
    // score, biggest thing on the screen, no all-time comparison attached.
    // Survived time rides along as a subtitle since it's the other number
    // players intuitively track turn to turn.
    screen.appendChild(
      this.el(
        "div",
        "result-hero",
        `<span class="result-score">${Math.floor(stats.score).toLocaleString()}</span>` +
          `<span class="result-sub">pts &nbsp;·&nbsp; survived ${fmtTime(stats.time)}</span>`,
      ),
    );
    if (stats.isNewBest && (stats.prevBest ?? 0) > 0 && (stats.runCount ?? 0) > 1) {
      screen.appendChild(this.el("div", "new-best", "New best score"));
    }
    if (stats.challenge) {
      const line = buildChallengeLine(stats.challenge);
      line.classList.add("challenge-line");
      screen.appendChild(line);
    }

    // one memorable moment from the run, if it earned one (see highlights.ts)
    if (stats.closestCallLabel) {
      screen.appendChild(this.el("div", "result-highlight", `⚡ ${escapeHtml(stats.closestCallLabel)}`));
    }

    // best-of-day medal (score), or how close today's best is to the next tier
    if (stats.dailyMedal) {
      const { tier, hint } = stats.dailyMedal;
      const medalEl = this.el(
        "div",
        `medal-earned${tier ? ` ${tier}` : ""}`,
        tier ? `${medalIconHtml(tier)} ${MEDAL_LABEL[tier]} MEDAL` : (hint ?? ""),
      );
      medalEl.id = "medal-earned";
      screen.appendChild(medalEl);
    }

    // free death: the attempt went back to the budget — say so, or the
    // attempt count on the retry button looks wrong. Kept visible (not
    // demoted): it directly explains this run's retry state, not an
    // all-time comparison.
    if (stats.refunded) {
      screen.appendChild(
        this.el(
          "div",
          "run-delta gold",
          `Down inside ${DAILY_FREE_DEATH_SECONDS}s: that one's free, no attempt spent`,
        ),
      );
    }

    // COMPARISON: gap-to-goal sentence + the compact 2-row board (target
    // above, this run pinned below), filled async once the score
    // submission returns (setGameOverRank). Preview runs never score, so
    // skip the Scoring placeholder (OR-23).
    if (!stats.preview && !stats.unranked) {
      const rank = this.el("div", "rank-line", `<div class="field-hint center dim">Scoring…</div>`);
      rank.id = "rank-line";
      screen.appendChild(rank);
    }

    // NEXT ACTION: the one thing to do next, front and center.
    const capped = stats.attemptsLeft !== undefined;
    const canRetry = canFlyRankedAgain(stats);

    const actions = this.el("div", "gameover-actions", "");
    const next = (this.gameOverNext = this.buildGameOverNext(stats));
    for (const part of next.parts) actions.appendChild(part);
    const challengeBtn = this.challengeBackButton(stats.challenge);
    if (challengeBtn) actions.appendChild(challengeBtn);
    const navRow = this.el("div", "gameover-row", "");
    const menuBtn = this.button(capped ? "Back to base" : "Main menu", false, () => this.cb.onQuitToMenu());
    menuBtn.classList.add("small-btn", "chamfer");
    navRow.appendChild(menuBtn);
    if (stats.showShare) {
      const share = this.shareButton();
      share.classList.add("small-btn");
      navRow.appendChild(share);
      if (stats.stories && this.cb.onShareStory) {
        const story = this.storyButton();
        story.classList.add("small-btn");
        navRow.appendChild(story);
      }
    }
    actions.appendChild(navRow);
    if (!stats.touchDevice && canRetry) {
      next.hint = this.el("div", "field-hint center gameover-space-hint", "Space to fly again");
      next.hintAfter = navRow;
      actions.appendChild(next.hint);
    }

    this.appendGameOverClipControls(actions, stats);

    // DETAILS: everything that isn't the hero/highlight/medal/board —
    // all-time best, peak multiplier, kills, the score breakdown, the
    // PB-time comparison, country rank. Demoted behind one toggle so none
    // of it competes with the score above; one tap gets it back.
    actions.appendChild(this.gameOverDetailsToggle(stats));

    if (stats.showGoldPatrolCta) actions.appendChild(this.goldPatrolPitch(stats.fairnessGoldCopy));
    if (stats.showAnalyticsLink && this.cb.onNativeAnalytics) {
      const analytics = this.el("button", "link-btn", "View Analytics");
      analytics.addEventListener("click", () => this.cb.onNativeAnalytics?.());
      actions.appendChild(analytics);
    }

    // feedback CTA: post-run is when testers actually have something to say
    actions.appendChild(this.resultContactLink());
    screen.appendChild(actions);

    this.root.appendChild(screen);
  }

  /** What the result on screen offers to fly next, kept so a confirmed save can correct it in place. */
  private gameOverNext: GameOverNext | null = null;

  /** The next flight offered by either result layout: ranked, practice, or none left today. */
  private buildGameOverNext(stats: GameOverStats): GameOverNext {
    const v2 = !!stats.resultV2;
    const practice = (primary: boolean): HTMLButtonElement => {
      const btn = this.button(v2 ? "" : "FLY UNRANKED", primary, () => this.cb.onLaunchUnranked?.());
      btn.classList.add("gameover-primary");
      if (!primary) btn.classList.add("chamfer");
      btn.dataset.action = "fly-unranked";
      if (v2) btn.innerHTML = `<span>FLY UNRANKED</span><span class="rv-primary-sub">PRACTICE · NOT RANKED</span>`;
      return btn;
    };
    if (stats.unranked && this.cb.onLaunchUnranked) {
      const button = practice(true);
      const parts: HTMLElement[] = [button];
      if (!v2) parts.push(this.el("div", "field-hint center", "Practice run · does not affect today's rank"));
      return { parts, button };
    }
    if (canFlyRankedAgain(stats)) {
      const label = rankedAgainLabel(stats);
      const button = this.button(v2 ? "" : label, true, () => this.cb.onRestart());
      button.classList.add("gameover-primary");
      let count: HTMLElement = button;
      if (v2) {
        button.appendChild(this.el("span", "", "FLY AGAIN"));
        count = this.el("span", "rv-primary-sub", label);
        if (label) button.appendChild(count);
      }
      return { parts: [button], button, count };
    }
    const parts = [
      this.el("div", "daily-locked", "All patrols complete."),
      this.el("div", "daily-locked-sub", `Next patrol at ${dailyResetLabel()}`),
    ];
    if (!stats.canFlyUnranked || !this.cb.onLaunchUnranked) return { parts };
    const button = practice(false);
    parts.push(button);
    if (!v2) parts.push(this.el("div", "field-hint center", "Practice today's patrol · not ranked"));
    return { parts, button };
  }

  /**
   * The save told how many attempts are really spent: correct the next flight on the result already up, and
   * nothing else on it. A ranked button that stays ranked is the same button, so a press or focus on it holds.
   */
  refreshGameOverNext(stats: GameOverStats): void {
    const old = this.gameOverNext;
    if (!old) return;
    if (old.count && canFlyRankedAgain(stats)) {
      const label = rankedAgainLabel(stats);
      if (old.count.textContent !== label) old.count.textContent = label;
      return;
    }
    const next = this.buildGameOverNext(stats);
    if (!old.count && !next.count && !!old.button === !!next.button) return; // still practice, or still nothing
    const focused = !!old.button && document.activeElement === old.button;
    old.parts[0].replaceWith(...next.parts);
    for (const part of old.parts.slice(1)) part.remove();
    if (next.count) Object.assign(next, { hint: old.hint, hintAfter: old.hintAfter });
    else old.hint?.remove(); // Space has no ranked flight left to start
    this.gameOverNext = next;
    if (focused) next.button?.focus();
  }

  /** Result-screen slide: eased up out of the death veil (ui.result deathMoment). */
  private applyGameOverSlide(screen: HTMLElement, stats: GameOverStats): void {
    if (!stats.deathMoment) return;
    screen.classList.add("rv-slide");
    screen.style.setProperty("--rv-slide-ms", `${SLIDE_MS}ms`);
    if (stats.effects === "lite") screen.classList.add("rv-lite");
  }

  /** Opt-in clip controls (Lucas-only inbox, recording): shared by both result screens. */
  private appendGameOverClipControls(actions: HTMLElement, stats: GameOverStats): void {
    if (stats.clipInbox) {
      if (stats.clipReady) {
        const clipRow = this.el("div", "clip-save-row gameover-row", "");
        clipRow.appendChild(this.saveClipButton());
        clipRow.appendChild(this.sendInboxButton());
        actions.appendChild(clipRow);
        if (stats.clipCapped) {
          actions.appendChild(
            this.el(
              "div",
              "field-hint center",
              `Clip capped at ${fmtTime(RECORDING_MAX_SECONDS)}: saved up to the cutoff.`,
            ),
          );
        }
      } else if (recordingSupported()) {
        actions.appendChild(this.recordNextRunControl());
      }
    }
  }

  /** Gold Patrol pitch card. Same copy and button on both result screens. */
  private goldPatrolPitch(fairnessOverride?: boolean): HTMLElement {
    const fairness = this.isGoldFairness(fairnessOverride);
    const pitch = this.el("div", "gameover-gold-pitch chamfer", "");
    pitch.appendChild(this.el("div", "gameover-gold-glow", ""));
    const eyebrow = this.el("div", "gameover-gold-eyebrow", "");
    eyebrow.appendChild(this.el("span", "gameover-gold-crown", "♛"));
    eyebrow.appendChild(document.createTextNode("GOLD PATROL"));
    pitch.appendChild(eyebrow);
    pitch.appendChild(this.el("div", "gameover-gold-headline", "Fly every patrol."));
    pitch.appendChild(
      this.el(
        "div",
        "field-hint center",
        fairness
          ? "Full Past-Patrol Archive (140+ daily runs), full run history, support indie dev."
          : "Unlimited Daily runs, every past patrol, full history.",
      ),
    );
    const unlock = this.button("Unlock Gold Patrol", false, () => this.cb.onUnlockGoldPatrol?.("gameover"));
    unlock.classList.add("small-btn", "chamfer");
    pitch.appendChild(unlock);
    return pitch;
  }

  /**
   * Result screen v2 (ui.result resultV2): content from resultView.ts, actions
   * and callbacks wired here. FLY AGAIN primary, SHARE and BASE secondary,
   * Details keeps the breakdown, the Gold Patrol card sits below all of it.
   */
  private showGameOverV2(stats: GameOverStats): void {
    const today = patrolDateStr();
    const archive = stats.patrolDate && stats.patrolDate !== today ? stats.patrolDate : null;
    const screen = this.el("div", "screen gameover-screen result-v2", "");
    this.applyGameOverSlide(screen, stats);
    if (stats.effects === "lite") screen.classList.add("rv-lite");
    for (const part of buildResultTop({
      ...stats,
      archiveTag: archive ? archivePatrolTag(archive) : null,
    })) {
      screen.appendChild(part);
    }

    if (stats.refunded) {
      screen.appendChild(
        this.el(
          "div",
          "run-delta gold",
          `Down inside ${DAILY_FREE_DEATH_SECONDS}s: that one's free, no attempt spent`,
        ),
      );
    }

    const capped = stats.attemptsLeft !== undefined;
    const canRetry = canFlyRankedAgain(stats);
    const actions = this.el("div", "gameover-actions", "");
    const next = (this.gameOverNext = this.buildGameOverNext(stats));
    for (const part of next.parts) actions.appendChild(part);
    // GOLD_CARD_BELOW (resultView.ts): false puts the card right under FLY AGAIN
    if (!GOLD_CARD_BELOW && stats.showGoldPatrolCta) actions.appendChild(this.goldPatrolPitch(stats.fairnessGoldCopy));
    // Place #rank-line (guest callsign save prompt & rank board) ABOVE SHARE so
    // unsigned pilots claim a callsign and mint a /c/<code> link before sharing.
    if (!stats.preview && !stats.unranked) {
      const rank = this.el("div", "rank-line", `<div class="field-hint center dim">Scoring…</div>`);
      rank.id = "rank-line";
      actions.appendChild(rank);
    }
    const challengeBtn = this.challengeBackButton(stats.challenge);
    if (challengeBtn) actions.appendChild(challengeBtn);
    const navRow = this.el("div", "gameover-row", "");
    if (stats.showShare) {
      const share = this.shareButton();
      share.classList.add("small-btn");
      navRow.appendChild(share);
      if (stats.stories && this.cb.onShareStory) {
        const story = this.storyButton();
        story.classList.add("small-btn");
        navRow.appendChild(story);
      }
    }
    const menuBtn = this.button(capped || stats.unranked ? "Base" : "Main menu", false, () => this.cb.onQuitToMenu());
    menuBtn.classList.add("small-btn", "chamfer");
    navRow.appendChild(menuBtn);
    actions.appendChild(navRow);
    if (!stats.touchDevice && (canRetry || stats.unranked)) {
      next.hint = this.el("div", "field-hint center gameover-space-hint", "Space to fly again");
      next.hintAfter = navRow;
      actions.appendChild(next.hint);
    }
    this.appendGameOverClipControls(actions, stats);
    actions.appendChild(this.gameOverDetailsToggle(stats));
    // GOLD_CARD_BELOW (resultView.ts): true = below the actions, the chips and the board
    if (GOLD_CARD_BELOW && stats.showGoldPatrolCta) actions.appendChild(this.goldPatrolPitch(stats.fairnessGoldCopy));
    if (stats.showAnalyticsLink && this.cb.onNativeAnalytics) {
      const analytics = this.el("button", "link-btn", "View Analytics");
      analytics.addEventListener("click", () => this.cb.onNativeAnalytics?.());
      actions.appendChild(analytics);
    }
    actions.appendChild(this.resultContactLink());
    screen.appendChild(actions);
    this.root.appendChild(screen);
  }

  /**
   * Demoted run details behind a single collapsed-by-default toggle: kills,
   * peak multiplier, the all-time personal best, the score breakdown
   * sentence, and the longest-flight-vs-PB comparison — everything Lucas's
   * "too much info" complaint was actually about. A `#result-details-country`
   * slot is filled in later by setGameOverCountryRank once the score
   * submission returns (country rank is exactly the kind of all-time,
   * secondary number this toggle exists to hold).
   */
  private gameOverDetailsToggle(stats: GameOverStats): HTMLElement {
    const wrap = this.el("div", "result-details-wrap", "");
    const toggle = this.button("Details ▾", false, () => {
      const open = panel.classList.toggle("open");
      toggle.textContent = open ? "Details ▴" : "Details ▾";
    });
    toggle.classList.add("small-btn", "result-details-toggle");
    wrap.appendChild(toggle);

    const lines: string[] = [
      `Kills <b>${stats.kills}</b> &nbsp;·&nbsp; Peak multiplier <b>×${stats.maxMultiplier.toFixed(1)}</b>`,
    ];
    if (stats.best > 0) {
      lines.push(`Personal best (all-time): <b>${Math.floor(stats.best).toLocaleString()}</b>`);
    }
    if (stats.score > 0) {
      const fmt = (n: number): string => Math.floor(n).toLocaleString();
      lines.push(
        `<span>${fmt(stats.scoreKills)} pts from kills</span> · ` +
          `<span>${fmt(stats.scoreSurvival)} pts from survival</span>` +
          (stats.scoreBonuses >= 1 ? ` · <span>${fmt(stats.scoreBonuses)} pts bonus</span>` : ""),
      );
      // the daily site keeps the results screen lean — numbers only
      if (stats.attemptsLeft === undefined) {
        lines.push("Everything you score is multiplied. Chain kills to keep the multiplier hot.");
      }
    }
    // near-miss framing: how this flight compares to the longest one
    if (stats.isNewBestTime && stats.bestTime > 0) {
      lines.push("Your longest flight yet");
    } else if (stats.bestTime > 0 && stats.bestTime - stats.time >= 1) {
      const short = Math.ceil(stats.bestTime - stats.time);
      lines.push(`${short}s short of your longest flight (${fmtTime(stats.bestTime)})`);
    }

    const panel = this.el(
      "div",
      "result-details",
      lines.map((l) => `<div>${l}</div>`).join("") + `<div id="result-details-country"></div>`,
    );
    wrap.appendChild(panel);
    return wrap;
  }

  /** Compact one-tap way to turn recording on for the NEXT run, shown on
   * game over whenever this run had no clip but the browser can record
   * (see recorder.ts). The Settings toggle still exists (see showSettings);
   * this puts the same switch where a player is already looking right
   * after a run, since "recording is not findable" was the exact
   * complaint this fixes. Reads/writes the live settings object directly
   * (same pattern as toggleRow), so flipping it here takes effect on the
   * very next launch. */
  private recordNextRunControl(): HTMLElement {
    const row = this.el("div", "toggles record-next-run", "");
    const btn = document.createElement("button");
    const paint = (): void => {
      btn.textContent = this.settings.recordRuns ? "Recording next run: ON" : "🎥 Record next run";
      btn.classList.toggle("off", !this.settings.recordRuns);
    };
    paint();
    btn.classList.add("small-btn");
    btn.addEventListener("click", () => {
      this.cb.onToggle("recordRuns");
      paint();
    });
    row.appendChild(btn);
    return row;
  }

  /** Fill the details panel's country-rank line once the score submission
   * returns (see setGameOverRank). No-op if game over isn't the screen
   * currently up, or there's no country rank to show. */
  setGameOverCountryRank(country: { code: string; rank: number } | null): void {
    const slot = document.getElementById("result-details-country");
    if (!slot || !country) return;
    slot.innerHTML =
      `<div><span title="${countryName(country.code)}">${countryFlag(country.code)}</span> ` +
      `${countryName(country.code)} rank <b>#${country.rank}</b></div>`;
  }

  /**
   * Fill the game-over rank slot once the score submission returns: a
   * gap-to-goal sentence plus a 2-row mini comparison board reusing the
   * same board-row markup the lobby uses (`.board-row`, `.me`, rank/flag/name/
   * points columns) — the pilot you're chasing stacked directly above your
   * own highlighted row, so the gap reads as a fast visual comparison
   * instead of a parsed sentence. `primaryRank` is nullable because a rank
   * only exists once a best score is on the board (e.g. a 0-point run has
   * none yet) — the board shows "–" rather than a literal "#null" in that
   * case. Country rank isn't rendered here any more (see
   * setGameOverCountryRank): it's all-time, secondary chrome that belongs
   * in the demoted details panel, not stacked on top of the score.
   * Archive files set `boardCaption` so this slot cannot be read as today's board.
   */
  setGameOverRank(data: GameOverRankResult): void {
    this.fillRankSlot((line) => this.paintGameOverRank(line, data));
  }

  /**
   * Replace what the rank slot shows. If the keyboard was in there (the name field, Save,
   * Retry) focus moves to the slot itself: never to the page, where the next Enter or Space
   * is "fly again", and never to a button a repeated key would press. main.ts decides when a
   * key pressed there may fly again.
   */
  private fillRankSlot(build: (line: HTMLElement) => void): void {
    const line = document.getElementById("rank-line");
    if (!line) return;
    const active = document.activeElement;
    const hadFocus = !!active && line.contains(active);
    line.innerHTML = "";
    build(line);
    if (hadFocus) this.focusRankSlot();
    this.syncSpaceHint();
  }

  /** Show "Space to fly again" only while Space does that (rankSlotHolds). */
  private syncSpaceHint(): void {
    const next = this.gameOverNext;
    if (!next?.hint) return;
    const { hint } = next;
    if (rankSlotHolds(document.getElementById("rank-line"))) hint.remove();
    else if (!hint.isConnected && next.hintAfter?.isConnected) next.hintAfter.insertAdjacentElement("afterend", hint);
  }

  /** Keyboard focus on the result's rank slot itself (a control there was replaced under it). */
  focusRankSlot(): void {
    const line = document.getElementById("rank-line");
    if (!line) return;
    line.tabIndex = -1;
    line.focus({ preventScroll: true });
    this.noteKeysMoved();
  }

  /** When what the keyboard acts on last changed under the pilot (performance.now ms). */
  keysMovedAt = -Infinity;
  noteKeysMoved(): void {
    this.keysMovedAt = performance.now();
  }

  private paintGameOverRank(line: HTMLElement, data: GameOverRankResult): void {
    this.setGameOverCountryRank(data.country);
    // result v2: "#N TODAY" tag on a real daily rank only
    const rankTag = document.getElementById("result-rank-tag");
    if (rankTag && data.primaryLabel === "Daily Patrol" && data.primaryRank !== null) {
      rankTag.textContent = `#${data.primaryRank} TODAY`;
      rankTag.hidden = false;
    }
    if (data.boardCaption) {
      line.appendChild(this.el("div", "field-hint center dim", escapeHtml(data.boardCaption)));
    }

    if (data.target && data.me.score < data.target.score) {
      const gap = Math.max(1, Math.floor(data.target.score - data.me.score + 1)).toLocaleString();
      const who = data.target.isWingmate
        ? `your wingmate <b>${escapeHtml(data.target.callsign)}</b>`
        : `<b>${escapeHtml(data.target.callsign)}</b>`;
      line.appendChild(this.el("div", "rank-gap dim", `${gap} points to pass ${who}`));
    }

    const board = this.el("div", "board result-board", "");
    if (data.target && data.me.score < data.target.score) {
      board.appendChild(
        this.el(
          "div",
          "board-row",
          `<span class="rank">–</span>` +
            `<span class="flag">·</span>` +
            `<span class="name">${escapeHtml(data.target.callsign)}</span>` +
            `<span class="pts">${Math.floor(data.target.score).toLocaleString()}</span>`,
        ),
      );
    }
    board.appendChild(
      this.el(
        "div",
        "board-row me",
        `<span class="rank">${data.primaryRank !== null ? `#${data.primaryRank}` : "–"}</span>` +
          `<span class="flag">${data.me.country ? countryFlag(data.me.country) : "·"}</span>` +
          `<span class="name">${escapeHtml(data.me.callsign)}</span>` +
          `<span class="pts">${Math.floor(data.me.score).toLocaleString()}</span>`,
      ),
    );
    line.appendChild(board);
  }

  /**
   * Fill the result's orders slot once the score response carries a Daily
   * Orders block (WS-O2). Paints only when this run completed a new order or
   * crossed a ladder tier; a no-op otherwise or when no result is up.
   */
  setGameOverOrders(r: SubmitResult["orders"]): void {
    if (!r) return;
    const block = buildOrdersBlock(ordersTodayView(), r.new, r.ladder);
    if (!block) return;
    const slot = document.getElementById("result-orders-slot");
    if (slot) {
      slot.innerHTML = "";
      slot.appendChild(block);
      slot.hidden = false;
      return;
    }
    // old game-over layout (ui.result off): sit under the rank line like the badge celebration
    document.getElementById("rank-line")?.insertAdjacentElement("afterend", block);
  }

  /**
   * The day's best moved under the result that is up (an older flight was refused): its medal line follows, in
   * place. Nothing else on the screen is touched, so focus, the rank slot and any open form stay.
   */
  setGameOverMedal(medal: { tier: MedalTier | null; hint: string | null }): void {
    const el = document.getElementById("medal-earned");
    if (!el) return;
    el.className = `medal-earned${medal.tier ? ` ${medal.tier}` : ""}`;
    if (medal.tier) el.innerHTML = `${medalIconHtml(medal.tier)} ${MEDAL_LABEL[medal.tier]} MEDAL`;
    else el.textContent = medal.hint ?? "";
  }

  /** Refresh the no-medal goal line once the combined board arrives. */
  setGameOverGoalLine(text: string | null): void {
    const el = document.getElementById("medal-earned");
    if (!el || el.querySelector(".medal-icon")) return;
    el.textContent = text ?? "";
  }

  /** Small note under the rank line (e.g. "name already in use" heads-up). */
  appendGameOverRankNote(text: string): void {
    const line = document.getElementById("rank-line");
    if (line) line.appendChild(this.el("div", "rank-note", text));
  }

  /** The server cannot rank a live launch outside its patrol window. */
  showGameOverPatrolClosed(patrolDate: string, ahead = false): void {
    this.fillRankSlot((line) => {
      line.appendChild(
        this.el("div", "form-error", ahead
          ? `The ${formatPatrolShort(patrolDate)} patrol hasn't opened yet. Check your device clock. This run is not ranked.`
          : `The ${formatPatrolShort(patrolDate)} patrol has closed. This run is not ranked.`),
      );
    });
  }

  /**
   * Offer a retry after a submission failure. `unsure`: an earlier send may have been saved. A retry can't count twice.
   * `busy`: the server's minute limit turned this send away, so the retry has to wait a little.
   */
  showGameOverSubmitError(onRetry: () => void, unsure = false, busy = false): void {
    this.fillRankSlot((line) => {
      const first = unsure ? "Score not confirmed. It may already be saved." : busy ? "Score not saved yet." : "Score not saved.";
      line.appendChild(
        this.el("div", "form-error", busy
          ? `${first} Too many submissions, wait a minute and retry.`
          : unsure ? `${first} Retry to check.` : `${first} Couldn't reach the leaderboard.`),
      );
      const retry = this.button("Retry", false, onRetry);
      retry.classList.add("small-btn");
      line.appendChild(retry);
    });
  }

  /** Nothing to save or rank on this result (a flight the server always refuses). */
  clearGameOverRankSlot(): void {
    this.fillRankSlot(() => {});
  }

  /** A guest's flight, with a pilot signed in since: filing it under that name is their choice. */
  showGameOverPilotSave(callsign: string, onSave: () => void): void {
    this.fillRankSlot((line) => {
      line.appendChild(
        this.el("div", "guest-save-title", `Save this score as <b>${escapeHtml(sanitizeCallsignForDisplay(callsign))}</b>?`),
      );
      const save = this.oneShotButton("Save score", true, onSave);
      save.classList.add("small-btn");
      line.appendChild(save);
    });
  }

  /**
   * A button that acts once, then reads "Saving…" until the slot is repainted. It is held with
   * aria-disabled, not `disabled`, which would drop keyboard focus to the page.
   */
  private oneShotButton(label: string, primary: boolean, onClick: () => void): HTMLButtonElement {
    let used = false;
    const btn = this.button(label, primary, () => {
      if (used) return;
      used = true;
      btn.setAttribute("aria-disabled", "true");
      btn.textContent = "Saving…";
      onClick();
    });
    return btn;
  }

  /** The score is on its way again: take the old message and its button down. */
  showGameOverScoring(): void {
    const line = document.getElementById("rank-line");
    if (line) line.innerHTML = `<div class="field-hint center dim">Scoring…</div>`;
    this.syncSpaceHint();
  }

  /** A score only the pilot who flew it can save. `text` is plain; no action when nothing can save it. */
  showGameOverSignIn(text: string, action: { label: string; onClick: () => void } | null): void {
    // a key on the control it replaces stays in the slot, never on the page where it would fly
    this.fillRankSlot((line) => {
      line.appendChild(this.el("div", "form-error", escapeHtml(text)));
      if (action) line.appendChild(this.button(action.label, true, action.onClick));
    });
  }

  /**
   * Unsigned players: inline save-score form in the rank-line slot.
   * A name is enough — the save handler creates the account and files the run.
   * The form holds itself while the save is out: the field stays focused and readable
   * (readOnly and aria-disabled, never `disabled`, which would drop the focus to the page).
   */
  showGameOverGuestPrompt(handlers: {
    /** Rejects with a user-readable message shown under the field. */
    onSave: (name: string) => Promise<void>;
    /** Gets the name typed so far, so Back from the sign-in can put it back. */
    onSignIn: (typed: string) => void;
    /** Guest daily: keep a line above the name prompt for `setGameOverGuestRank`. */
    awaitingRank?: boolean;
    /** A name typed before the pilot left for the sign-in, put back as it was. */
    name?: string;
    /** An earlier result's save of `name` still out: the form shows it held until that settles. */
    held?: Promise<unknown>;
  }): void {
    const line = document.getElementById("rank-line");
    if (!line) return;
    line.innerHTML = "";

    if (handlers.awaitingRank) {
      const slot = this.el("div", "rank-provisional", "");
      slot.setAttribute("aria-live", "polite");
      line.appendChild(slot);
    }

    line.appendChild(
      this.el("div", "guest-save-title", "Enter a name to save your score to the leaderboard"),
    );
    const row = this.el("div", "form-row guest-save-row", "");
    const name = document.createElement("input");
    name.className = "field";
    name.placeholder = "Your name";
    name.maxLength = 20;
    if (handlers.name) name.value = handlers.name;
    const save = this.button("Save score", true, () => void submit());
    row.append(name, save);
    line.appendChild(row);
    const error = this.el("div", "form-error", "");
    line.appendChild(error);
    const signIn = this.el("button", "link-btn", "Already a pilot? Sign in") as HTMLButtonElement;
    let held = false;
    signIn.addEventListener("click", () => handlers.onSignIn(name.value));
    line.appendChild(signIn);

    const hold = (on: boolean): void => {
      held = on;
      name.readOnly = on;
      if (on) save.setAttribute("aria-disabled", "true");
      else save.removeAttribute("aria-disabled");
      save.textContent = on ? "Saving…" : "Save score";
      signIn.disabled = on;
      // the challenge button that points at this field waits with it
      const ask = document.querySelector<HTMLButtonElement>("#challenge-back-btn[data-asks='name']");
      if (ask) ask.disabled = on;
    };
    const submit = async (): Promise<void> => {
      if (held) return; // a second Enter or click while the first is out
      const value = name.value.trim();
      if (!/^[A-Za-z0-9_\- ]{3,20}$/.test(value)) {
        error.textContent = "3-20 characters: letters, digits, spaces, - or _";
        return;
      }
      // Cosmetic pre-check only — the server re-checks authoritatively
      // either way, so this just saves a round trip on the obvious cases.
      if (isNicknameBlocked(value)) {
        error.textContent = pickRejectionMessage();
        return;
      }
      error.textContent = "";
      hold(true);
      try {
        await handlers.onSave(value);
      } catch (e) {
        error.textContent = e instanceof Error ? e.message : "couldn't save, try again";
        hold(false);
      }
    };
    if (handlers.held) {
      hold(true);
      const release = (): void => hold(false);
      void handlers.held.then(release, release);
    }
    // a held key must not resubmit the name that was just refused
    name.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.repeat) void submit();
    });
    save.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.repeat) e.preventDefault();
    });
    this.syncSpaceHint();
  }

  /**
   * Fill "Would be #N of M today" in the guest form already on screen. Writes only
   * its own reserved line: the form keeps its text and focus and does not move, and
   * once a saved rank has replaced the form there is nothing left to write to.
   */
  setGameOverGuestRank(text: string | null): void {
    const slot = document.querySelector<HTMLElement>("#rank-line .rank-provisional");
    if (slot) slot.textContent = text ?? "";
  }

  /** Update the Daily Patrol menu hint once today's board loads. */
  setMenuDailyHint(html: string): void {
    const hint = document.getElementById("daily-hint");
    if (hint) hint.innerHTML = html;
  }

  /**
   * Paint the daily-only lobby's inline leaderboard once it loads. `null`
   * hides the board entirely (fetch failed) instead of leaving "Loading…"
   * stuck — a no-op if the lobby isn't the screen currently showing.
   * `keep`: a background read, whose failure leaves the rows already there.
   */
  setDailyBoard(data: DailyBoardData | null, keep = false): void {
    const wrap = document.getElementById("daily-lobby-board-wrap");
    const list = document.getElementById("daily-lobby-board");
    const search = document.getElementById("daily-board-search") as HTMLInputElement | null;
    if (data === null) {
      if (keep && this.dailyBoardFull) return;
      if (wrap) wrap.style.display = "none";
      this.dailyBoardFull = null;
      this.dailyBoardPinned = null;
      return;
    }
    if (wrap) wrap.style.display = "";
    this.dailyBoardFull = data.entries;
    this.dailyBoardPinned = data.pinned;
    if (search && search.value !== this.dailyBoardSearchQuery) {
      search.value = this.dailyBoardSearchQuery;
    }
    if (this.lobbyInfo) {
      this.renderLobbyBoard(this.lobbyInfo);
      this.refreshLobbyHeroRank(this.lobbyInfo);
    }
    if (list) this.renderDailyBoardRows();
  }

  private renderDailyBoardRows(): void {
    const list = document.getElementById("daily-lobby-board");
    if (!list || this.dailyBoardFull === null) return;
    list.innerHTML = "";
    const q = normalizeCallsignSearch(this.dailyBoardSearchQuery.trim());
    if (this.dailyBoardFull.length === 0) {
      list.appendChild(
        this.el("div", "field-hint center", "No scores posted yet today."),
      );
      return;
    }
    const visible = q
      ? this.dailyBoardFull.filter((row) =>
          normalizeCallsignSearch(row.callsign).includes(q),
        )
      : this.dailyBoardFull.slice(0, DAILY_BOARD_TOP_N);
    if (visible.length === 0) {
      list.appendChild(this.el("div", "field-hint center", "No matching callsigns."));
      return;
    }
    for (const row of visible) list.appendChild(this.dailyBoardRow(row, false));
    if (!q && this.dailyBoardPinned) list.appendChild(this.dailyBoardRow(this.dailyBoardPinned, true));
  }

  private dailyBoardRow(row: DailyBoardRow, pinned: boolean): HTMLElement {
    const clickable = !row.virtual;
    const el = this.el(
      "div",
      `board-row${clickable ? " link" : ""}${row.isMe ? " me" : ""}${pinned ? " pinned" : ""}`,
      `<span class="rank">${row.rank}</span>` +
        `<span class="flag" title="${countryName(row.country)}">${row.country ? countryFlag(row.country) : "·"}</span>` +
        `<span class="name">${ladderNameHtml(escapeHtml(row.callsign), row.ladder?.tier)}</span>` +
        `<span class="device" title="${DEVICE_LABEL[row.mode]}">${DEVICE_TAG[row.mode]}</span>` +
        `<span class="pts">${Math.floor(row.score).toLocaleString()}</span>`,
    );
    if (clickable) {
      el.addEventListener("click", () => {
        if (row.isMe) this.cb.onProfile();
        else this.cb.onPilot(row.callsign);
      });
    }
    return el;
  }

  /** Celebrate freshly earned badges on the game-over screen. */
  showEarnedBadges(badges: Array<{ icon: string; name: string }>): void {
    const rank = document.getElementById("rank-line");
    if (!rank || badges.length === 0) return;
    const wrap = this.el("div", "badge-earned", "");
    wrap.appendChild(this.el("div", "badge-earned-title", "BADGE EARNED"));
    for (const b of badges) {
      wrap.appendChild(
        this.el(
          "div",
          "badge-earned-row",
          `<span class="badge-icon">${b.icon}</span> ${b.name}`,
        ),
      );
    }
    rank.insertAdjacentElement("afterend", wrap);
  }
}
