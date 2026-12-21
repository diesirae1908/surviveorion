/**
 * Slice 4 regression suite: Cold-arrival WebView funnel, auth fallback,
 * challenge URL survival, multi-touch handoff, full-history lobby streak,
 * calendar bounds, server-enforced guest Stripe guard, and date-versioned bots.v2.
 *
 * Run: npx tsx scripts/test-slice4-funnel.ts
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import net from "node:net";
import { fileURLToPath } from "node:url";

import {
  isCoarsePointerDevice,
  isInAppWebView,
  shouldShowControlModal,
  shouldShowGoldPatrolOnResult,
  shouldShowLobbyActivateChip,
  shouldSkipFirstFlightForChallenge,
  shouldSkipIntroGate,
} from "../src/funnel";
import { parseChallengePath } from "../src/challenge";
import { buildNavigatorShareData, SHARE_URL } from "../src/share";
import { fullHistoryStreak } from "../src/lobbyState";
import { patrolCalendarBoundsFor, type ServerDayEntry } from "../src/dailyHistory";
import type { FunnelParams } from "../src/flags";
import type { DailyDayLog } from "../src/save";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let failures = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` - ${detail}` : ""}`);
  if (!ok) failures++;
}

const FUNNEL_ON: FunnelParams = {
  skipIntroGate: true,
  skipControlModalAfterFirst: true,
  skippableFirstFlight: true,
  skipFirstFlightOnChallenge: true,
  webViewAuthFallback: true,
  guestChallengeMint: true,
  briefingMs: 1400,
};

// =========================================================================
// 1. In-app WebView detection (TikTok, IG, FB, Line, Snapchat vs Safari/Chrome)
// =========================================================================
{
  const webViews = [
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 BytedanceWebview/d8a21c6",
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/122.0.0.0 Mobile Safari/537.36 TikTok 34.1.0",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram 330.0.0.23.92",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 [FBAN/FBIOS;FBAV/460.0.0]",
    "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 [FB_IAB/FB4A;FBAV/450.0.0;]",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Line/14.4.0",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Snapchat/12.82.0",
  ];
  const realBrowsers = [
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0",
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.6478.122 Mobile Safari/537.36",
  ];
  check("isInAppWebView detects TikTok/Bytedance/IG/FB/Line/Snapchat", webViews.every((ua) => isInAppWebView(ua)));
  check("isInAppWebView returns false for Safari/Chrome/Firefox", realBrowsers.every((ua) => !isInAppWebView(ua)));
}

// =========================================================================
// 2. Coarse-pointer touchscreen laptop fix & funnel gating helpers
// =========================================================================
{
  const phone = isCoarsePointerDevice({
    matchMedia: (q) => ({ matches: q === "(pointer: coarse)" }),
    hasTouchStart: true,
    maxTouchPoints: 5,
  });
  const touchLaptop = isCoarsePointerDevice({
    matchMedia: (q) => ({ matches: q === "(pointer: fine)" }),
    hasTouchStart: true,
    maxTouchPoints: 10,
  });
  const desktop = isCoarsePointerDevice({
    matchMedia: (q) => ({ matches: q === "(pointer: fine)" }),
    hasTouchStart: false,
    maxTouchPoints: 0,
  });
  check("isCoarsePointerDevice: phone is touch", phone === true);
  check("isCoarsePointerDevice: Windows/Mac touchscreen laptop stays desktop", touchLaptop === false);
  check("isCoarsePointerDevice: standard desktop is not touch", desktop === false);

  check("shouldSkipIntroGate: ON on DAILY_ONLY web, OFF on shell/fullgame/null",
    shouldSkipIntroGate(FUNNEL_ON, true, false) === true &&
    shouldSkipIntroGate(FUNNEL_ON, false, false) === false &&
    shouldSkipIntroGate(FUNNEL_ON, true, true) === false &&
    shouldSkipIntroGate(null, true, false) === false,
  );
  check("shouldShowControlModal: skipped when ui.funnel.skipControlModalAfterFirst is ON",
    shouldShowControlModal({ touch: true, tiltSupported: true, tiltPromptSeen: false, funnel: FUNNEL_ON }) === false &&
    shouldShowControlModal({ touch: true, tiltSupported: true, tiltPromptSeen: false, funnel: null }) === true &&
    shouldShowControlModal({ touch: false, tiltSupported: false, tiltPromptSeen: false, funnel: null }) === false,
  );
  check("shouldSkipFirstFlightForChallenge: skips First Flight on /c/ arrival when ON",
    shouldSkipFirstFlightForChallenge(FUNNEL_ON, true) === true &&
    shouldSkipFirstFlightForChallenge(FUNNEL_ON, false) === false &&
    shouldSkipFirstFlightForChallenge(null, true) === false,
  );
  check("shouldShowGoldPatrolOnResult: skipped on Attempt 1, shown on Attempt 2+ and archive",
    shouldShowGoldPatrolOnResult({ isGold: false, offerAvailable: true, cappedDaily: true, isArchive: false, dailyAttemptsUsed: 1 }) === false &&
    shouldShowGoldPatrolOnResult({ isGold: false, offerAvailable: true, cappedDaily: true, isArchive: false, dailyAttemptsUsed: 2 }) === true &&
    shouldShowGoldPatrolOnResult({ isGold: false, offerAvailable: true, cappedDaily: true, isArchive: true, dailyAttemptsUsed: 0 }) === true &&
    shouldShowGoldPatrolOnResult({ isGold: true, offerAvailable: true, cappedDaily: true, isArchive: false, dailyAttemptsUsed: 3 }) === false,
  );
  check("shouldShowLobbyActivateChip: hidden on Visit 1 (runCount=0), visible from run 1+",
    shouldShowLobbyActivateChip("free", 0) === false &&
    shouldShowLobbyActivateChip("free", 1) === true &&
    shouldShowLobbyActivateChip("premium", 0) === true &&
    shouldShowLobbyActivateChip("admin", 0) === true,
  );
}

// =========================================================================
// 3. Challenge URL parsing (/c/<code> and ?c=<code>) + URL preservation + Share dedupe
// =========================================================================
{
  check("parseChallengePath reads /c/<code>", parseChallengePath("/c/7kq2mxa") === "7KQ2MXA");
  check("parseChallengePath reads /?c=<code> in single arg", parseChallengePath("/?c=7kq2mxa") === "7KQ2MXA");
  check("parseChallengePath reads ?c=<code> in search arg", parseChallengePath("/", "?c=7KQ2MXA&utm=tt") === "7KQ2MXA");
  check("parseChallengePath rejects /fullgame?c=<code>", parseChallengePath("/fullgame", "?c=7KQ2MXA") === null);
  check("parseChallengePath rejects malformed ?c=", parseChallengePath("/", "?c=bad") === null);

  const textWithChallenge = "ORION Patrol #145\nBeat it: https://surviveorion.com/c/7KQ2MXA";
  const share1 = buildNavigatorShareData(textWithChallenge, "https://surviveorion.com/c/7KQ2MXA");
  check("buildNavigatorShareData omits duplicate url when challenge URL is already in text", !("url" in share1) && share1.text === textWithChallenge);

  const textWithRoot = `ORION Patrol #145\n${SHARE_URL}`;
  const share2 = buildNavigatorShareData(textWithRoot, SHARE_URL);
  check("buildNavigatorShareData omits duplicate url when SHARE_URL is already in text", !("url" in share2));

  const textNoUrl = "ORION Patrol #145\n120,000 pts";
  const share3 = buildNavigatorShareData(textNoUrl, SHARE_URL);
  check("buildNavigatorShareData keeps url when text has no link", share3.url === SHARE_URL);
}

// =========================================================================
// 4. Multi-touch handoff + left-edge swipe guard in src/input.ts
// =========================================================================
{
  class FakeEventTarget {
    private listeners = new Map<string, Array<(e: any) => void>>();
    addEventListener(type: string, fn: (e: any) => void): void {
      const arr = this.listeners.get(type) ?? [];
      arr.push(fn);
      this.listeners.set(type, arr);
    }
    removeEventListener(type: string, fn: (e: any) => void): void {
      const arr = this.listeners.get(type);
      if (!arr) return;
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    }
    dispatch(type: string, evt: any): void {
      for (const fn of this.listeners.get(type) ?? []) fn(evt);
    }
  }
  const fakeWindow = new FakeEventTarget();
  const fakeDoc = Object.assign(new FakeEventTarget(), { hidden: false });
  (globalThis as any).window = fakeWindow;
  (globalThis as any).document = fakeDoc;

  const { Input, EDGE_SWIPE_GUARD_PX } = await import("../src/input");
  const canvas = new FakeEventTarget();
  const input = new Input(canvas as unknown as HTMLCanvasElement);
  const t = (id: number, x: number, y: number) => ({ identifier: id, clientX: x, clientY: y });
  const ev = (touches: any[], changedTouches: any[]) => ({ touches, changedTouches, preventDefault() {} });

  // Narrow left-edge touch (< 16px) is ignored as stick origin
  canvas.dispatch("touchstart", ev([t(1, EDGE_SWIPE_GUARD_PX - 4, 200)], [t(1, EDGE_SWIPE_GUARD_PX - 4, 200)]));
  check("left-edge touch (<16px) does not lock stick", !input.getTouchView().active);

  // Thumb A steers, Thumb B lands, Thumb A lifts -> clean handoff to Thumb B (zero deadlock)
  canvas.dispatch("touchstart", ev([t(10, 120, 200)], [t(10, 120, 200)]));
  canvas.dispatch("touchmove", ev([t(10, 180, 200)], [t(10, 180, 200)]));
  canvas.dispatch("touchstart", ev([t(10, 180, 200), t(11, 260, 240)], [t(11, 260, 240)]));
  canvas.dispatch("touchend", ev([t(11, 260, 240)], [t(10, 180, 200)]));
  const afterHandoff = input.getTouchView();
  check("multi-touch lift hands off to remaining thumb without deadlocking",
    afterHandoff.active && afterHandoff.originX === 260 && afterHandoff.originY === 240,
    JSON.stringify(afterHandoff),
  );
  canvas.dispatch("touchmove", ev([t(11, 260, 180)], [t(11, 260, 180)]));
  const afterDrag = input.sample();
  check("handed-off thumb steers cleanly upward", afterDrag.moveVector !== null && afterDrag.moveVector.y > 0.9);
  canvas.dispatch("touchend", ev([], [t(11, 260, 180)]));
  check("lifting final thumb releases stick", !input.getTouchView().active);
}

// =========================================================================
// 5. Full-history lobby streak (no 7-day cap) + patrolCalendarBounds
// =========================================================================
{
  const today = "2026-12-06";
  const twelveDays: DailyDayLog[] = [];
  for (let i = 1; i <= 12; i++) {
    const dt = new Date(Date.UTC(2026, 11, 6 - i)).toISOString().slice(0, 10);
    twelveDays.push({
      date: dt,
      attemptsUsed: 1,
      best: { score: 50000, time: 75, maxMultiplier: 4, rank: 10, attempt: 1 },
    });
  }
  const streakOpenToday = fullHistoryStreak(twelveDays, today, { used: 0, best: null });
  check("fullHistoryStreak returns 12 for 12-day streak (not capped at 7)", streakOpenToday === 12, `got=${streakOpenToday}`);

  const streakFlownToday = fullHistoryStreak(twelveDays, today, {
    used: 1,
    best: { score: 65000, time: 85, maxMultiplier: 5, rank: 8, attempt: 1 },
  });
  check("fullHistoryStreak increments to 13 once today is flown", streakFlownToday === 13, `got=${streakFlownToday}`);

  const serverMap = new Map<string, ServerDayEntry>();
  for (let i = 1; i <= 15; i++) {
    const dt = new Date(Date.UTC(2026, 11, 6 - i)).toISOString().slice(0, 10);
    serverMap.set(dt, { date: dt, best: 70000, bestTime: 90, runs: 1, rank: 5 });
  }
  const serverStreak = fullHistoryStreak([], today, { used: 0, best: null }, { signedIn: true, server: serverMap });
  check("fullHistoryStreak reads 15-day server history past 7-day weekStrip", serverStreak === 15, `got=${serverStreak}`);

  const bounds = patrolCalendarBoundsFor("2026-12-06", "2026-07-14");
  check(
    "patrolCalendarBoundsFor allows browsing back to 2026-07-14 regardless of joinedAt",
    bounds.min.year === 2026 && bounds.min.month === 6 && bounds.max.year === 2026 && bounds.max.month === 11,
    JSON.stringify(bounds),
  );
}

// =========================================================================
// 6. Static wiring checks on src/main.ts, src/ui.ts, src/audio.ts, src/style.css
// =========================================================================
{
  const mainSrc = fs.readFileSync(path.join(ROOT, "src/main.ts"), "utf8");
  const uiSrc = fs.readFileSync(path.join(ROOT, "src/ui.ts"), "utf8");
  const audioSrc = fs.readFileSync(path.join(ROOT, "src/audio.ts"), "utf8");
  const cssSrc = fs.readFileSync(path.join(ROOT, "src/style.css"), "utf8");

  check("audio.ts sets preload = 'none' (no eager 3-MP3 boot download)", audioSrc.includes('a.preload = "none"'));
  check("style.css raises .field font-size to 16px (fixes iOS auto-zoom)", /\.field\s*\{[^}]*font-size:\s*16px/s.test(cssSrc));
  check("main.ts keeps /c/<code> URL intact (no history.replaceState wiping /c/)",
    !mainSrc.includes('history.replaceState(null, "", `/${location.search}${location.hash}`)') &&
    mainSrc.includes("const arrivalChallengeCode = parseChallengePath(location.pathname, location.search)"),
  );
  check("main.ts removes joinedAt clamp from patrolCalendarBounds",
    /function patrolCalendarBounds\(\):[\s\S]{0,160}patrolCalendarBoundsFor\(patrolDateStr\(\),\s*DAILY_EPOCH_DATE\)/.test(mainSrc),
  );
  check("main.ts does not pop Patrol Complete immediately on Game Over", !mainSrc.includes("maybeShowPatrolComplete(true)"));
  check("main.ts has zero window.alert calls for billing errors", !mainSrc.includes("window.alert("));
  check("main.ts drops duplicate fillDailyHint() in DAILY_ONLY showMenu",
    !/if \(DAILY_ONLY\) \{[\s\S]{0,260}fillDailyHint\(\)/.test(mainSrc),
  );

  const v2Start = uiSrc.indexOf("private showGameOverV2(");
  const v2End = uiSrc.indexOf("private gameOverDetailsToggle(", v2Start);
  const v2Body = uiSrc.slice(v2Start, v2End);
  const rankIdx = v2Body.indexOf('rank.id = "rank-line"');
  const shareIdx = v2Body.indexOf("this.shareButton()");
  check("Result V2 places #rank-line ABOVE SHARE button", rankIdx > 0 && shareIdx > rankIdx, `rank=${rankIdx} share=${shareIdx}`);
  check("web Gold Patrol paywall removes false 'trends' bullet", !uiSrc.includes("streaks, trends"));
}

// =========================================================================
// 7. Server-side tests: bots.v2 date-versioning + Guest Stripe Guard + Guest /c/ mint
// =========================================================================
{
  const {
    allDailyBotsForDate,
    mutatorScoreFactorForDate,
    clearDailyBotCache,
  } = await import("../server/dailyBots.mjs");
  const { isNicknameBlocked } = await import("../server/nickname.mjs");
  const { isRecoverableAccount, RECOVERABLE_ACCOUNT_CODE } = await import("../server/stripe.mjs");

  // Pure recoverable account checks
  check("isRecoverableAccount rejects passwordless guest", !isRecoverableAccount({ id: 1, callsign: "Guest1" }));
  check("isRecoverableAccount accepts password/google/apple/clerk accounts",
    isRecoverableAccount({ pass_hash: "h" }) &&
    isRecoverableAccount({ google_sub: "g" }) &&
    isRecoverableAccount({ apple_sub: "a" }) &&
    isRecoverableAccount({ clerk_sub: "c" }),
  );

  // bots.v2 OFF vs ON pure checks
  clearDailyBotCache();
  const pastDate = "2026-10-15";
  const legacyA = allDailyBotsForDate(pastDate, null);
  const legacyOff = allDailyBotsForDate(pastDate, { enabled: false, params: {} });
  check("bots.v2 OFF is 100% byte-identical to legacy bots", JSON.stringify(legacyA) === JSON.stringify(legacyOff));

  const v2Flag = {
    versionId: "1",
    enabled: true,
    hash: "bv2test1",
    params: { scaleByMutator: true, realisticTimes: true, tiltRatioPct: 10, expandedNames: true },
  };
  const sampleDates = [
    "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10",
    "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-16", "2026-12-19",
    "2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24",
  ];
  const v2Bots = sampleDates.flatMap((d) => allDailyBotsForDate(d, v2Flag));
  const minTime = Math.min(...v2Bots.map((b) => b.bestTime));
  const maxTime = Math.max(...v2Bots.map((b) => b.bestTime));
  check("bots.v2 realisticTimes stays within 35s..170s (zero 300s-462s outliers)",
    minTime >= 35 && maxTime <= 170,
    `min=${minTime}s max=${maxTime}s count=${v2Bots.length}`,
  );

  const tiltCount = v2Bots.filter((b) => b.mode === "tilt").length;
  const tiltPct = (tiltCount / v2Bots.length) * 100;
  check("bots.v2 tiltRatioPct (~10%) stays far below legacy ~33%",
    tiltPct >= 4 && tiltPct <= 18,
    `tilt=${tiltCount}/${v2Bots.length} (${tiltPct.toFixed(1)}%)`,
  );

  const blockedV2 = v2Bots.filter((b) => isNicknameBlocked(b.callsign));
  check("bots.v2 expandedNames produces zero blocked nicknames", blockedV2.length === 0);

  // Mutator scaling check: OVERCHARGE (2026-12-16, 1.25x) vs THE PIT (2026-12-15, 0.833x)
  const fOvercharge = mutatorScoreFactorForDate("2026-12-16");
  const fPit = mutatorScoreFactorForDate("2026-12-15");
  check("bots.v2 mutatorScoreFactorForDate scales high-scoring days up and hard days down",
    fOvercharge > 1.15 && fPit < 0.9,
    `overcharge=${fOvercharge} pit=${fPit}`,
  );

  // Live ephemeral server test: Guest Stripe Guard + Guest /c/ mint + Date-resolved bots.v2 + orders chevrons
  const getFreePort = (): Promise<number> =>
    new Promise((resolve, reject) => {
      const s = net.createServer();
      s.listen(0, "127.0.0.1", () => {
        const addr = s.address() as net.AddressInfo;
        s.close(() => resolve(addr.port));
      });
      s.on("error", reject);
    });

  // The server flies one known patrol, whatever day or time zone runs this test.
  // Bots arrive over the day and the first one of this patrol is 36 minutes in,
  // so a wall clock would leave the board without bots for part of some days.
  const today = "2026-12-19";
  const patrolOpen = Date.parse("2026-12-19T08:00:00.000Z"); // midnight in Los Angeles (PST)
  const firstBotAt = Date.parse("2026-12-19T08:36:05.640Z");
  const patrolLastMs = Date.parse("2026-12-20T07:59:59.999Z");
  const botsOnPatrol = 25;
  const BOARD_CACHE_MS = 5_000;

  // Preloaded in the server process only: its Date stands still until `setServerClock` moves it.
  const clockModule = `const Real = Date; let now = ${patrolOpen + 10 * 60_000};
globalThis.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } };
process.on("message", (m) => { now = m.now; process.send({ now }); });
process.channel?.unref();`;

  const port = await getFreePort();
  const ADMIN_KEY = "slice4-test-admin-key";
  const child = spawn(process.execPath, [
    "--import",
    `data:text/javascript,${encodeURIComponent(clockModule)}`,
    path.join(ROOT, "server/index.mjs"),
  ], {
    env: {
      ...process.env,
      PORT: String(port),
      ORION_DB: ":memory:",
      ORION_ADMIN_KEY: ADMIN_KEY,
      ORION_FLAGS_SAME_DAY: "1",
      ORION_RUN_SECRET: "",
      STRIPE_SECRET_KEY: "sk_test_dummy_slice4",
      STRIPE_PRICE_MONTHLY: "price_monthly_slice4",
      STRIPE_PRICE_YEARLY: "price_yearly_slice4",
    },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  /** Moves the server clock and waits until the server confirms it. */
  const setServerClock = (ms: number): Promise<void> =>
    new Promise((resolve, reject) => {
      const onExit = (code: number | null) => reject(new Error(`server exited ${code} while setting its clock`));
      child.once("exit", onExit);
      child.once("message", (m) => {
        child.off("exit", onExit);
        const got = (m as { now?: number }).now;
        if (got === ms) resolve();
        else reject(new Error(`server clock is ${got}, expected ${ms}`));
      });
      child.send({ now: ms }, (err) => err && reject(err));
    });

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("server boot timeout")), 8000);
      let buf = "";
      child.stdout?.on("data", (c) => {
        buf += c.toString();
        if (buf.includes("Orion server on")) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.stderr?.on("data", (c) => {
        buf += c.toString();
      });
      child.on("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`server exited ${code}: ${buf}`));
      });
    });

    const origin = `http://127.0.0.1:${port}`;
    const call = async (method: string, url: string, opts: { body?: unknown; token?: string; admin?: boolean } = {}) => {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (opts.admin) headers.Authorization = `Bearer ${ADMIN_KEY}`;
      else if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
      const res = await fetch(origin + url, {
        method,
        headers,
        body: opts.body !== undefined && method !== "GET" ? JSON.stringify(opts.body) : undefined,
      });
      return { status: res.status, body: await res.json().catch(() => ({})) };
    };

    // Reopening an old name must never create it or issue a replacement device secret.
    const missing = await call("POST", "/api/auth/guest", { body: { reopenCallsign: "GuestPilotS4", country: "CA" } });
    check("a missing guest stays missing", missing.status === 409 && !missing.body.token && !missing.body.guestSecret);
    // Create passwordless guest account
    const guestRes = await call("POST", "/api/auth/guest", { body: { callsign: "GuestPilotS4", country: "CA" } });
    check("created passwordless guest pilot", guestRes.status === 200 && !!guestRes.body.token);
    const guestToken: string = guestRes.body.token;
    const reopened = await call("POST", "/api/auth/guest", {
      body: { reopenCallsign: "GuestPilotS4", country: "CA", guestSecret: guestRes.body.guestSecret },
    });
    check("reopening returns the same guest without changing the device secret",
      reopened.status === 200 && reopened.body.existing === true && !!reopened.body.token && !reopened.body.guestSecret);

    // Server rejects passwordless guest from Stripe checkout with 403 RECOVERABLE_ACCOUNT_REQUIRED
    const guestCheckout = await call("POST", "/api/billing/checkout", {
      token: guestToken,
      body: { price: "monthly" },
    });
    check(
      "POST /api/billing/checkout rejects passwordless guest with 403 RECOVERABLE_ACCOUNT_REQUIRED",
      guestCheckout.status === 403 && guestCheckout.body.code === RECOVERABLE_ACCOUNT_CODE,
      `status=${guestCheckout.status} body=${JSON.stringify(guestCheckout.body)}`,
    );

    // Enable ui.challenge, bots.v2, and orders for today
    await call("POST", "/api/admin/flags", {
      admin: true,
      body: { key: "ui.challenge", effectiveFrom: today, enabled: true, params: {}, note: "s4 test" },
    });
    const botsSwitch = await call("POST", "/api/admin/flags", {
      admin: true,
      body: { key: "bots.v2", effectiveFrom: today, enabled: true, params: {}, note: "s4 test" },
    });
    await call("POST", "/api/admin/flags", {
      admin: true,
      body: { key: "orders", effectiveFrom: today, enabled: true, params: {}, note: "s4 test" },
    });

    // Guest submits a daily score and mints /c/<code> cleanly
    const guestScore = await call("POST", "/api/scores", {
      token: guestToken,
      body: {
        score: 48000,
        timeSurvived: 85,
        kills: 90,
        maxMultiplier: 6,
        mode: "desktop",
        gameMode: "classic",
        platform: "desktop",
        daily: true,
      },
    });
    check("guest daily score accepted", guestScore.status === 200);
    const guestMint = await call("POST", "/api/challenge", { token: guestToken, body: {} });
    check(
      "signed-in guest mints /c/<code> cleanly when ui.challenge is ON",
      guestMint.status === 200 && guestMint.body.active === true && /^\/c\/|\/c\/[0-9A-Z]{7}$/.test(guestMint.body.url ?? ""),
      JSON.stringify(guestMint.body),
    );

    // Live daily board with bots.v2 + orders ON: realistic times + cosmetic ladder tiers on virtual rows
    const boardAt = async (ms: number) => {
      await setServerClock(ms);
      const res = await call("GET", "/api/leaderboard/daily?mode=all&limit=50");
      const entries: any[] = res.body.entries ?? [];
      const bots = entries.filter((e) => e.virtual === true);
      return {
        bots,
        // The guest's own run is on every read, so an empty bot list is never an empty or failed board.
        ok: res.status === 200 && res.body.date === today && entries.length === bots.length + 1 &&
          entries.some((e) => e.callsign === "GuestPilotS4" && !e.virtual && e.best === 48000),
      };
    };
    const realisticWithLadder = (bots: any[]) =>
      bots.every((b) => b.bestTime >= 35 && b.bestTime <= 170) &&
      bots.every((b) => b.ladder && b.ladder.tier >= 1 && b.ladder.tier <= 4);
    // A board computed at `at` shows exactly the scheduled bots due by then, by name, score and time.
    const scheduled = (bots: any[], at: number) => {
      const row = (b: any) => `${b.callsign} ${b.best} ${b.bestTime}s`;
      const due = allDailyBotsForDate(today, botsSwitch.body.row).filter((b: any) => b._submitAt <= at);
      const got = bots.map(row).sort().join(", ");
      const want = due.map(row).sort().join(", ");
      return { ok: got === want, detail: `bots=[${got}] due=[${want}]` };
    };

    const beforeFirst = await boardAt(firstBotAt - 1);
    check(
      "live daily board shows the guest and no bot 1 ms before the first bot arrives",
      beforeFirst.ok && beforeFirst.bots.length === 0,
      `bots=${beforeFirst.bots.length}`,
    );
    const cached = await boardAt(firstBotAt - 1 + BOARD_CACHE_MS - 1);
    check(
      "live daily board is still the cached one just under 5 s later",
      cached.ok && cached.bots.length === 0,
      `bots=${cached.bots.length}`,
    );
    const afterFirst = await boardAt(firstBotAt - 1 + BOARD_CACHE_MS);
    check(
      "live daily board shows the first bot once the 5 s cache ends",
      afterFirst.ok && afterFirst.bots.length === 1 && realisticWithLadder(afterFirst.bots),
      `bots=${afterFirst.bots.length} sample=${JSON.stringify(afterFirst.bots[0])}`,
    );
    const firstDue = scheduled(afterFirst.bots, firstBotAt - 1 + BOARD_CACHE_MS);
    check("live daily board shows the first bot once it arrives, and none that is still due", firstDue.ok, firstDue.detail);
    const { ok: fullBoardOk, bots: virtualRows } = await boardAt(patrolLastMs);
    const allDue = scheduled(virtualRows, patrolLastMs);
    check("live daily board shows every scheduled bot after the last arrival", allDue.ok, allDue.detail);
    check(
      "live daily board with bots.v2 + orders ON gives realistic times and ladder tiers (1..4) on bots",
      fullBoardOk && virtualRows.length === botsOnPatrol && realisticWithLadder(virtualRows),
      `bots=${virtualRows.length} sample=${JSON.stringify(virtualRows[0])}`,
    );

    // Upgrade guest with a password -> passes 403 guard (reaches 400 invalid plan validation)
    const upgradeRes = await call("PATCH", "/api/me", { token: guestToken, body: { password: "password123" } });
    check("guest upgrades with password via PATCH /api/me", upgradeRes.status === 200);
    const upgradedCheckout = await call("POST", "/api/billing/checkout", {
      token: guestToken,
      body: { price: "invalid" },
    });
    check(
      "password-backed pilot passes recoverable account guard (reaches plan check 400, not 403)",
      upgradedCheckout.status === 400 && upgradedCheckout.body.error === "invalid price plan",
      `status=${upgradedCheckout.status} body=${JSON.stringify(upgradedCheckout.body)}`,
    );
  } finally {
    child.kill("SIGTERM");
  }
}

if (failures > 0) {
  console.error(`\n${failures} Slice 4 check(s) failed.`);
  process.exit(1);
}
console.log("\nALL SLICE 4 FUNNEL, AUTH, RETENTION, BILLING & BOTS V2 CHECKS PASSED");
