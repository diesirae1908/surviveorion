// Cold-arrival, WebView, and pointer-detection helpers (ui.funnel, Slice 4).
// Pure functions with injectable env arguments so every rule is testable in Node.

import type { FunnelParams } from "./flags";

const IN_APP_WEBVIEW_RE = /TikTok|BytedanceWebview|Instagram|FBAN|FBAV|Line\/|Snapchat/i;

/**
 * True inside social in-app WebViews (TikTok, Instagram, Facebook, Line, Snapchat)
 * where Google GIS fails with 403 disallowed_useragent.
 */
export function isInAppWebView(
  ua = typeof navigator !== "undefined" ? navigator.userAgent : "",
): boolean {
  return IN_APP_WEBVIEW_RE.test(ua);
}

export interface PointerEnv {
  matchMedia?: (query: string) => { matches: boolean };
  hasTouchStart?: boolean;
  maxTouchPoints?: number;
}

function defaultPointerEnv(): PointerEnv {
  if (typeof window === "undefined") return {};
  return {
    matchMedia: typeof window.matchMedia === "function" ? (q) => window.matchMedia(q) : undefined,
    hasTouchStart: "ontouchstart" in window,
    maxTouchPoints: typeof navigator !== "undefined" ? navigator.maxTouchPoints : 0,
  };
}

/**
 * Coarse-pointer touch detection: returns true on phones/tablets and false on
 * touchscreen laptops (Windows/Mac) whose primary pointer is fine (mouse/trackpad).
 */
export function isCoarsePointerDevice(env: PointerEnv = defaultPointerEnv()): boolean {
  if (typeof env.matchMedia === "function") {
    try {
      if (env.matchMedia("(pointer: coarse)").matches) return true;
      if (env.matchMedia("(pointer: fine)").matches) return false;
    } catch {
      // fall through to touch capability check
    }
  }
  return Boolean(env.hasTouchStart) || (env.maxTouchPoints ?? 0) > 0;
}

/** Skip the web tap-to-enter splash on DAILY_ONLY pages when ui.funnel.skipIntroGate is ON. */
export function shouldSkipIntroGate(
  funnel: FunnelParams | null,
  dailyOnly: boolean,
  shellHost: boolean,
): boolean {
  return dailyOnly && !shellHost && funnel?.skipIntroGate === true;
}

/**
 * Whether beginLaunch should interrupt with the CHOOSE YOUR CONTROLS modal.
 * When ui.funnel.skipControlModalAfterFirst is ON, mobile web defaults straight
 * to Touch Stick (and marks tiltPromptSeen) while Tilt stays in Settings/Pause.
 */
export function shouldShowControlModal(opts: {
  touch: boolean;
  tiltSupported: boolean;
  tiltPromptSeen: boolean;
  funnel: FunnelParams | null;
}): boolean {
  if (!opts.touch || !opts.tiltSupported) return false;
  if (opts.funnel?.skipControlModalAfterFirst === true) return false;
  return true;
}

/** Auto-skip First Flight when arriving on a /c/<code> challenge link. */
export function shouldSkipFirstFlightForChallenge(
  funnel: FunnelParams | null,
  hasChallenge: boolean,
): boolean {
  return hasChallenge && funnel?.skipFirstFlightOnChallenge === true;
}

/** Show the Gold Patrol pitch card on Game Over (skip Attempt 1 of today's daily). */
export function shouldShowGoldPatrolOnResult(opts: {
  isGold: boolean;
  offerAvailable: boolean;
  cappedDaily: boolean;
  isArchive: boolean;
  dailyAttemptsUsed: number;
}): boolean {
  if (opts.isGold || !opts.offerAvailable) return false;
  if (opts.cappedDaily && !opts.isArchive && opts.dailyAttemptsUsed < 2) return false;
  return true;
}

/** Hide Visit-1 lobby ACTIVATE crown until the pilot has finished at least one run. */
export function shouldShowLobbyActivateChip(
  tier: "free" | "premium" | "admin",
  runCount: number,
): boolean {
  return tier !== "free" || runCount >= 1;
}
