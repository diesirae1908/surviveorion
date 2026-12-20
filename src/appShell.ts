/**
 * App Store web shell (iOS 1.2): the binary boots the bundled web lobby v3 in one persistent
 * WKWebView instead of the SwiftUI Home. This module is the pure side: the on/off decision
 * (`app.shell` AND `ui.lobby` AND the build's protocol), the URL params Swift passes, the
 * cached last-known shell decision for slow cold launches, and the bridge message shapes.
 * No DOM, so node tests pin it. The boot wiring lives in main.ts.
 *
 * Swift contract (WS-N): `index.html?shell=1&appv=<ver>&sessions=<n>[&shellForce=1][&goldPatrol=1]`.
 * Web to native: shellReady, shellFallback{reason}, openSettings{section}, openManageGold,
 * openAnalytics, requestReview{reason}, chrome{playing}, signedOut,
 * dailyQuit{date, ownerSince, used, quits} (plus the 1.1 messages).
 * Native to web: orion-native-tier{gold}, orion-native-session{signedIn}, shellSettingsClosed,
 * orion-native-pause.
 */

import type { AppShellParams, LobbyParams } from "./flags";

/** Why the shell is off. Posted to Swift as `shellFallback.reason` and kept for QA. */
export type ShellReason =
  | "on"
  | "not-shell"
  | "no-flags"
  | "switch-off"
  | "lobby-off"
  | "old-build"
  | "load-error";

export interface ShellDecision {
  on: boolean;
  reason: ShellReason;
  /** ui.lobby params AND-combined with app.shell (null when the shell is off). */
  lobby: LobbyParams | null;
  /** The STORY share button is allowed in the shell (ui.result.stories AND app.shell.stories). */
  stories: boolean;
}

export interface ShellDecisionInput {
  /** `?shell=` protocol integer, null when this page is not a shell. */
  shellVersion: number | null;
  /** Rows (or a stale cache) are in memory. False = offline first launch. */
  flagsLoaded: boolean;
  appShell: AppShellParams | null;
  lobby: LobbyParams | null;
}

const OFF = (reason: ShellReason): ShellDecision => ({ on: false, reason, lobby: null, stories: false });

/**
 * The one decision. ON only when the app.shell switch is on, ui.lobby is on (turning the lobby
 * off sends the app back to SwiftUI, never to the old web lobby) and the build's protocol is at
 * least `minShell`. Sub-switches only narrow: app.shell.briefing / pilotTab AND the lobby ones.
 */
export function shellDecision(i: ShellDecisionInput): ShellDecision {
  if (i.shellVersion === null) return OFF("not-shell");
  if (!i.flagsLoaded) return OFF("no-flags");
  if (!i.appShell) return OFF("switch-off");
  if (!i.lobby) return OFF("lobby-off");
  if (i.shellVersion < (i.appShell.minShell ?? 1)) return OFF("old-build");
  return {
    on: true,
    reason: "on",
    lobby: {
      tabBar: i.lobby.tabBar,
      briefing: i.lobby.briefing && i.appShell.briefing !== false,
      pilotTab: i.lobby.pilotTab && i.appShell.pilotTab !== false,
    },
    stories: i.appShell.stories !== false,
  };
}

/** `shellForce=1` is a request only; it counts for a server-confirmed crew or admin session. */
export function shellForceRequested(search: string): boolean {
  return new URLSearchParams(search).get("shellForce") === "1";
}

export function shellForceAllowed(search: string, session: { clipInbox: boolean; tier: string }): boolean {
  return shellForceRequested(search) && (session.clipInbox || session.tier === "admin");
}

/** Foreground launches the app has counted (`sessions=`). 0 when absent or junk. */
export function parseShellSessions(search: string): number {
  const v = new URLSearchParams(search).get("sessions");
  return v && /^\d{1,6}$/.test(v) ? Number(v) : 0;
}

/** The app's marketing version (`appv=`), bounded and charset-checked. null when absent. */
export function parseShellAppVersion(search: string): string | null {
  const v = new URLSearchParams(search).get("appv");
  return v && /^[0-9A-Za-z.\-]{1,16}$/.test(v) ? v : null;
}

export type SettingsSection = "pilot" | "crew";

/** Web to native messages the shell adds in 1.2 (the 1.1 ones live in native.ts). */
export type ShellMessage =
  | { type: "shellReady" }
  | { type: "shellFallback"; reason: ShellReason }
  | { type: "openSettings"; section: SettingsSection }
  | { type: "openManageGold" }
  | { type: "requestReview"; reason: string }
  | { type: "chrome"; playing: boolean }
  | { type: "signedOut" }
  /** Main menu, or a Restart that takes off, on a ranked flight just saved one more quit on today's record: its counts, for native Home. */
  | { type: "dailyQuit"; date: string; ownerSince: number; used: number; quits: number };

/** Native to web: `orion-native-tier` detail. Anything but a boolean is ignored. */
export function parseTierEvent(e: Event): boolean | null {
  const g = (e as CustomEvent<{ gold?: unknown }>).detail?.gold;
  return typeof g === "boolean" ? g : null;
}

/** Native to web: `orion-native-session` detail. Anything but a boolean is ignored. */
export function parseSessionEvent(e: Event): boolean | null {
  const s = (e as CustomEvent<{ signedIn?: unknown }>).detail?.signedIn;
  return typeof s === "boolean" ? s : null;
}

export const SHELL_CACHE_KEY = "orion.shell.v1";
/** Cached ON shell decisions expire after 7 days without a fresh server decision. */
export const SHELL_CACHE_MAX_AGE_MS = 7 * 24 * 3600 * 1000;

export type ShellStorageLike = Pick<Storage, "getItem" | "setItem">;

interface CachedShellRecord {
  version: 1;
  shellVersion: number;
  savedAt: number;
  decision: ShellDecision;
}

function validCachedDecision(raw: unknown): raw is ShellDecision {
  const d = raw as ShellDecision | null;
  if (!d || typeof d !== "object") return false;
  if (d.on !== true || d.reason !== "on" || typeof d.stories !== "boolean") return false;
  if (!d.lobby || typeof d.lobby !== "object") return false;
  return (
    typeof d.lobby.tabBar === "boolean" &&
    typeof d.lobby.briefing === "boolean" &&
    typeof d.lobby.pilotTab === "boolean"
  );
}

/**
 * Read a last-known ON shell decision from storage for this `shellVersion`.
 * Returns null if absent, expired, mismatched, malformed, or last known OFF.
 */
export function loadCachedShellDecision(
  storage: ShellStorageLike | null,
  shellVersion: number,
  now = Date.now(),
): ShellDecision | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(SHELL_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedShellRecord> | null;
    if (!parsed || parsed.version !== 1) return null;
    if (parsed.shellVersion !== shellVersion) return null;
    if (typeof parsed.savedAt !== "number" || !Number.isFinite(parsed.savedAt)) return null;
    if (parsed.savedAt > now + 60_000 || now - parsed.savedAt > SHELL_CACHE_MAX_AGE_MS) return null;
    if (!validCachedDecision(parsed.decision)) return null;
    return {
      on: true,
      reason: "on",
      lobby: {
        tabBar: parsed.decision.lobby!.tabBar,
        briefing: parsed.decision.lobby!.briefing,
        pilotTab: parsed.decision.lobby!.pilotTab,
      },
      stories: parsed.decision.stories,
    };
  } catch {
    return null;
  }
}

/** Persist a live shell decision (ON or OFF, so emergency OFF immediately clears cached ON). */
export function saveCachedShellDecision(
  storage: ShellStorageLike | null,
  shellVersion: number,
  decision: ShellDecision,
  now = Date.now(),
): void {
  if (!storage) return;
  try {
    const rec: CachedShellRecord = {
      version: 1,
      shellVersion,
      savedAt: now,
      decision: decision.on && decision.lobby
        ? {
            on: true,
            reason: "on",
            lobby: {
              tabBar: decision.lobby.tabBar,
              briefing: decision.lobby.briefing,
              pilotTab: decision.lobby.pilotTab,
            },
            stories: decision.stories,
          }
        : OFF(decision.reason),
    };
    storage.setItem(SHELL_CACHE_KEY, JSON.stringify(rec));
  } catch {
    // storage unavailable or quota exceeded
  }
}

/**
 * Resolve the shell decision with cold-launch cache fallback:
 * - Live flags always win (including `app.shell` emergency OFF) and update the cache.
 * - Forced crew preview (`forced: true`) never reads or writes the cache.
 * - Only when live flags did not arrive (`!flagsLoaded`) do we fall back to a valid cached ON decision.
 */
export function resolveShellDecisionWithCache(
  input: ShellDecisionInput,
  storage: ShellStorageLike | null,
  opts: { forced?: boolean; now?: number } = {},
): ShellDecision {
  const live = shellDecision(input);
  if (input.shellVersion === null || opts.forced) return live;
  const now = opts.now ?? Date.now();
  if (input.flagsLoaded) {
    saveCachedShellDecision(storage, input.shellVersion, live, now);
    return live;
  }
  const cached = loadCachedShellDecision(storage, input.shellVersion, now);
  return cached ?? live;
}
