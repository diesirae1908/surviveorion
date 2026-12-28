// Orion community server: accounts, world/arena leaderboards, score submission.
// Zero dependencies — node:http + node:sqlite + node:crypto (Node 22.5+).
//
//   node server/index.mjs            # API on :8787
//   ORION_SERVE_DIST=1 node ...      # also serve the production build (dist/)
//   GOOGLE_CLIENT_ID=... node ...    # enable "Sign in with Google"
//   CLERK_PUBLISHABLE_KEY=pk_... CLERK_SECRET_KEY=sk_...   # enable Clerk sign-in
//   ORION_ADMIN_KEY=...              # unlock /admin dashboard + /api/admin/*
//   CLIP_INBOX_SECRET=...            # Grok fetch URL /clip-inbox/<secret>/
//   CLIP_INBOX_GOOGLE_SUB=...        # Lucas-only upload + future-day rehearsal
//   CLIP_INBOX_CALLSIGN=...          # optional callsign allowlist fallback
//   CLIP_INBOX_DIR=...               # override disk path (default /data/clip-inbox)
//   NOTION_TOKEN=...                 # optional: Grok cuts + (later) feedback -> Notion
//   NOTION_CLIPS_DATABASE_ID=...     # optional override; default is Praetor Lab Clips
//   CREW_CALLSIGNS=luciux            # boot-promote these callsigns to role=admin
//   STRIPE_SECRET_KEY=sk_test_...    # web Gold Patrol (test key on staging)
//   STRIPE_WEBHOOK_SECRET=whsec_...  # Checkout webhook signing secret
//   STRIPE_PRICE_MONTHLY=price_...   # USD $1.99/mo (lookup gold_patrol_monthly)
//   STRIPE_PRICE_YEARLY=price_...    # USD $14.99/yr (lookup gold_patrol_yearly)
//   ORION_PUBLIC_ORIGIN=https://...  # Checkout success/cancel URLs (staging host)
//
// Environment can also come from server/.env (KEY=value lines, not committed).

import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import "./env.mjs"; // loads server/.env before other modules read process.env
import * as store from "./db.mjs";
import { validateRun, MODES, GAME_MODES } from "./validate.mjs";
import { isNicknameBlocked, pickRejectionMessage, sanitizeCallsignForDisplay } from "./nickname.mjs";
import { qualifyingBadges } from "./badges.mjs";
import { isValidUtcDateStr } from "./dateUtils.mjs";
import { publishedRows, unionMutatorNames } from "./patrol-schedule.mjs";
import * as flags from "./flags.mjs";
import * as ordersLib from "./orders.mjs";
import {
  dailyLeaderboardCombinedWithBots,
  dailyRankCombinedWithBots,
  invalidateDailyBoard,
  nextAboveCombinedDailyWithBots,
} from "./dailyBoard.mjs";
import { hashString as botHashString } from "./dailyBots.mjs";
import { clerkEnabled, clerkPublishableKey, verifyClerkToken, clerkUserProfile } from "./clerk.mjs";
import { verifyAppleToken } from "./apple.mjs";
import { nextPatrolMidnight, patrolDateStr, patrolDayStartMs } from "./patrolDate.mjs";
import { isStaticMethod, serveStatic } from "./serve-static.mjs";
import { clipInboxAllowed, handleClipInboxPublic, handleClipInboxUpload, handleClipCutsPublic } from "./clip-inbox.mjs";
import { applyCors, isAppOrigin, isCorsPreflight } from "./cors.mjs";
import { userTier, resolveDailySubmit, lateFinishAllowed, clampMutatorRange, dailyAttemptBlocked, dailyFairnessLimit, PREMIUM_PRODUCTS } from "./tier.mjs";
import { verifyPremiumTransaction, sandboxTrustAllowed, entitlementFromPayload, decodeJws } from "./apple-iap.mjs";
import {
  RECOVERABLE_ACCOUNT_CODE,
  RECOVERABLE_ACCOUNT_ERROR,
  billingConfigured,
  billingPublicConfig,
  createCheckoutSession,
  createPortalSession,
  getStripe,
  isRecoverableAccount,
  applyStripeWebhookEvent,
  verifyWebhookSignature,
  syncUserBillingFromStripe,
} from "./stripe.mjs";
import { handlePaywallPost } from "./paywall.mjs";
import * as challenge from "./challenge.mjs";

const PORT = Number(process.env.PORT ?? 8787);
// The Google OAuth client id is public by design (it ships to every browser),
// so the production one doubles as the default — override via env if needed.
const GOOGLE_CLIENT_ID =
  process.env.GOOGLE_CLIENT_ID ??
  "846475365993-b9nmm32pqp6pinlkm9sm3cspthvsuceq.apps.googleusercontent.com";
// Optional: a separate "iOS" type OAuth client (native apps can't use the Web
// client's https redirect with ASWebAuthenticationSession). When set, the native
// app signs in against this client id instead, and id_token verification accepts
// either aud. Unset until Lucas creates the iOS client in Google Cloud console.
const GOOGLE_IOS_CLIENT_ID = process.env.GOOGLE_IOS_CLIENT_ID || null;
const SERVE_DIST = process.env.ORION_SERVE_DIST === "1";
// Set ORION_ADMIN_KEY to unlock /admin + /api/admin/* (analytics, feedback).
const ADMIN_KEY = process.env.ORION_ADMIN_KEY ?? "";
const DIST = path.resolve(process.env.ORION_DIST ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist"));
// Public origin used in minted challenge URLs and OG tags. Env, never the Host
// header (a spoofed Host would poison shared links). Staging sets its own.
const PUBLIC_ORIGIN = (process.env.ORION_PUBLIC_ORIGIN || challenge.DEFAULT_ORIGIN).replace(/\/+$/, "");

const CALLSIGN_RE = /^[A-Za-z0-9_\- ]{3,20}$/;
const COUNTRY_RE = /^([A-Z]{2})?$/;
/** Daily Patrol attempts per Pacific day — keep in sync with DAILY_MAX_ATTEMPTS in src/save.ts. */
const DAILY_MAX_ATTEMPTS = 3;

// --- tiny helpers ---

const json = (res, status, body) => {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(data),
  });
  res.end(data);
};

const readBody = (req) =>
  new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];
    req.on("data", (c) => {
      if (settled) return;
      size += c.length;
      if (size > 64 * 1024) {
        settled = true;
        req.pause();
        reject(Object.assign(new Error("body too large"), { status: 413 }));
      } else {
        chunks.push(c);
      }
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {});
      } catch {
        reject(new Error("invalid json"));
      }
    });
    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });

const readRawBody = (req, max = 256 * 1024) =>
  new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];
    req.on("data", (c) => {
      if (settled) return;
      size += c.length;
      if (size > max) {
        settled = true;
        req.pause();
        reject(Object.assign(new Error("body too large"), { status: 413 }));
      } else {
        chunks.push(c);
      }
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });

const authUser = (req) => {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? "");
  return m ? store.getSessionUser(m[1]) : null;
};

function cfSecretMatches(req) {
  const expected = process.env.ORION_CF_ORIGIN_SECRET;
  if (!expected) return false;
  const given = req.headers["x-orion-cf-secret"];
  if (typeof given !== "string") return false;
  const a = Buffer.from(given, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Hardened client IP: when ORION_CF_ORIGIN_SECRET is configured, trust
 * cf-connecting-ip ONLY when x-orion-cf-secret matches (constant-time compare).
 * When unset behind Render (e.g., staging or pre-Transform-Rule prod), fall back
 * to the rightmost x-forwarded-for hop set by Render's own edge so global users
 * do not collapse onto one internal proxy IP; otherwise use socket remoteAddress.
 */
function clientIp(req) {
  if (process.env.ORION_CF_ORIGIN_SECRET) {
    if (cfSecretMatches(req)) {
      const cf = req.headers["cf-connecting-ip"];
      if (typeof cf === "string" && cf.trim()) return cf.trim();
    }
    return req.socket?.remoteAddress ?? "?";
  }
  if (process.env.RENDER) {
    const xff = req.headers["x-forwarded-for"];
    if (typeof xff === "string" && xff.trim()) {
      const parts = xff.split(",").map((s) => s.trim()).filter(Boolean);
      if (parts.length > 0) return parts[parts.length - 1];
    }
  }
  return req.socket?.remoteAddress ?? "?";
}

/**
 * Mutator names for a Daily date from the schedule, or null if unknown (-> pool
 * worst case). Used only for validation ceilings, so it is the UNION of what any
 * client could fly (legacy pick plus the overlay entry, see patrol-schedule.mjs).
 */
function scheduledMutatorNames(rawDate) {
  const date = typeof rawDate === "string" && isValidUtcDateStr(rawDate) ? rawDate : patrolToday();
  return unionMutatorNames(loadMutatorSchedule()[date]);
}

/** What a date flies for clients that follow the `mutators.overlay` switch. */
const publishedMutatorRows = (date, rows) => publishedRows(rows, (id) => flags.overlayEntryOn(date, id));

const cleanPlatform = (p) => (["touch", "desktop"].includes(p) ? p : "");

/** Today's patrol date, 'YYYY-MM-DD' (America/Los_Angeles) — the Daily Patrol board key. */
const patrolToday = () => patrolDateStr();

let mutatorScheduleCache = null;
function loadMutatorSchedule() {
  if (mutatorScheduleCache) return mutatorScheduleCache;
  const candidates = [
    path.join(path.dirname(fileURLToPath(import.meta.url)), "mutator-schedule.json"),
    path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "ios", "App", "App", "Resources", "mutator-schedule.json"),
  ];
  for (const file of candidates) {
    try {
      if (fs.existsSync(file)) {
        mutatorScheduleCache = JSON.parse(fs.readFileSync(file, "utf8"));
        return mutatorScheduleCache;
      }
    } catch {
      // try the next path
    }
  }
  mutatorScheduleCache = {};
  return mutatorScheduleCache;
}

/**
 * Board mode from a submitted run. Boards are per platform: desktop keyboard,
 * phone touch stick, phone tilt. Older clients tagged runs by flight physics
 * ('classic' = inertia, 'tilt' = direct control) — coerce those to the
 * platform they were played on until every cached bundle rolls over.
 */
function boardMode(body) {
  const mode = body.mode ?? "desktop";
  if (MODES.includes(mode)) return mode;
  return cleanPlatform(body.platform) === "touch" ? "touch" : "desktop";
}

/** Game mode from a submitted run; older clients send none → Classic. */
const bodyGameMode = (body) =>
  GAME_MODES.includes(body.gameMode) ? body.gameMode : "classic";

/**
 * Hash a client-supplied random UUID. Returns null for missing/invalid ids
 * (old web clients, iOS 1.0). Never logs or stores the raw value.
 */
function bodyDeviceHash(body) {
  return store.hashDeviceId(body?.deviceId);
}

/** Optional 0-based run index. Missing or junk → null (old clients). */
function bodyRunIndex(body) {
  const n = body?.runIndex;
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  const i = Math.floor(n);
  if (i < 0 || i > 1_000_000) return null;
  return i;
}

/** Ruleset stamp from a score/run body; null when absent or malformed. */
function bodyRuleset(body) {
  const r = body?.ruleset;
  if (typeof r !== "string" || r.length === 0 || r.length > 120) return null;
  return /^[a-z0-9.@#:+]+$/.test(r) ? r : null;
}

/** Mutator ids the client says it flew ("a" or "a,b"); null when absent or malformed. Reporting only. */
function bodyMutator(body) {
  const m = body?.mutator;
  if (typeof m !== "string" || m.length === 0 || m.length > 80) return null;
  return /^[a-z0-9-]+(,[a-z0-9-]+)*$/.test(m) ? m : null;
}

/** Overdrive counters (odHot, odFires): int 0..10,000 or null. */
function bodyOdCount(v) {
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  const i = Math.floor(v);
  return i < 0 || i > 10_000 ? null : i;
}

/** Game mode from a leaderboard query (?gameMode=); null = invalid. */
function queryGameMode(url) {
  const gm = url.searchParams.get("gameMode") ?? "classic";
  return GAME_MODES.includes(gm) ? gm : null;
}

/**
 * Admin key check: Bearer header only (a ?key= param would leak the secret
 * into access logs and browser history). 404s when no key is set.
 */
const isAdmin = (req) => {
  if (!ADMIN_KEY) return false;
  const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? "");
  const given = m?.[1] ?? "";
  return given.length === ADMIN_KEY.length &&
    crypto.timingSafeEqual(Buffer.from(given), Buffer.from(ADMIN_KEY));
};

// --- rate limiting (in-memory, per key, auto-swept + bounded) ---

const BUCKETS_MAX_SIZE = 50_000;
const buckets = new Map();
function rateLimit(key, maxInWindow, windowMs = 60_000) {
  const now = Date.now();
  const entry = buckets.get(key);
  const times = entry ? entry.times.filter((t) => now - t < windowMs) : [];
  if (times.length >= maxInWindow) {
    if (entry) {
      entry.times = times;
      entry.lastSeen = now;
      entry.windowMs = windowMs;
    }
    return false;
  }
  times.push(now);
  if (!entry && buckets.size >= BUCKETS_MAX_SIZE) {
    let dropped = 0;
    for (const [k, v] of buckets) {
      if (now - v.lastSeen >= v.windowMs || dropped < 1000) {
        buckets.delete(k);
        dropped++;
      }
      if (buckets.size < BUCKETS_MAX_SIZE) break;
    }
  }
  buckets.set(key, { times, windowMs, lastSeen: now });
  return true;
}

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of buckets) {
    if (now - v.lastSeen >= v.windowMs) buckets.delete(k);
  }
}, 60_000).unref();

// --- anticheat switch & run tokens (Slice 1 anti-griefing floor) ---

const RUN_TOKEN_NONCE_TTL_MS = 3 * 24 * 3600 * 1000;

function anticheatState() {
  try {
    const r = flags.resolveFlag("anticheat", patrolToday(), flags.rowsForKey("anticheat"));
    if (!r || !r.enabled) return { on: false, params: null };
    return { on: true, params: r.params && typeof r.params === "object" ? r.params : {} };
  } catch {
    return { on: false, params: null };
  }
}

function authRateLimitOk(ip, fallbackKey, fallbackMax) {
  const ac = anticheatState();
  if (!ac.on) return rateLimit(`${fallbackKey}:${ip}`, fallbackMax);
  const perMin = typeof ac.params.authPerMinIp === "number" ? ac.params.authPerMinIp : 30;
  const perHr = typeof ac.params.authPerHourIp === "number" ? ac.params.authPerHourIp : 200;
  return (
    rateLimit(`auth-min:${ip}`, perMin, 60_000) &&
    rateLimit(`auth-hr:${ip}`, perHr, 3_600_000)
  );
}

function extractDeviceHash(body) {
  const fromId = store.hashDeviceId(body?.deviceId);
  if (fromId) return fromId;
  if (typeof body?.deviceHash === "string" && /^[0-9a-f]{16}$/i.test(body.deviceHash)) {
    return body.deviceHash.toLowerCase();
  }
  return "";
}

function signRunToken(payload, secret) {
  const data = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(data).digest("base64url");
  return `${data}.${sig}`;
}

function verifyRunTokenSignature(token, secret) {
  if (typeof token !== "string" || token.length < 20 || token.length > 512) return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) return null;
  const data = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto.createHmac("sha256", secret).update(data).digest("base64url");
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
    if (!parsed || typeof parsed !== "object") return null;
    if (typeof parsed.d !== "string" || typeof parsed.t !== "number" || !Number.isFinite(parsed.t)) return null;
    if (typeof parsed.n !== "string" || !/^[0-9a-f]{32}$/.test(parsed.n)) return null;
    if (typeof parsed.dh !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

// --- score receipts (scores.safeRetry) ---

const RETRY_KEY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** One answer for every flight that cannot be filed again, so it says nothing about who filed it. */
const RUN_ALREADY_FILED = { error: "this run was already filed", code: "RUN_ALREADY_FILED" };

/** `scores.safeRetry` (an ops switch, read for today so off works at once). */
function safeRetryOn() {
  try {
    return flags.resolveFlag("scores.safeRetry", patrolToday(), flags.rowsForKey("scores.safeRetry"))?.enabled === true;
  } catch {
    return false;
  }
}

/**
 * The flight a Daily submit belongs to, or null when nothing names one. A signed run token
 * already carries a random nonce; an unsigned or edited one is ignored here. Without a token
 * the client sends a random id made for that flight. It only finds a stored score: the token,
 * cap and date checks on a new one are unchanged.
 */
function scoreRetryKey(body) {
  const secret = process.env.ORION_RUN_SECRET || "";
  const token = secret ? verifyRunTokenSignature(body.runToken, secret) : null;
  if (token) return `token:${token.n}`;
  return typeof body.retryKey === "string" && RETRY_KEY_RE.test(body.retryKey) ? `flight:${body.retryKey}` : null;
}

/** The numbers a run is stored with. They never change after the flight ends, so every copy of a send has the same. */
const sameRun = (stored, run) =>
  ["score", "timeSurvived", "kills", "maxMultiplier", "mode", "gameMode"].every((k) => stored[k] === run[k]);

/**
 * What a refused conditional save may conclude. A copy of it could only be stored in the one place
 * its count names. Another run there proves none was, now or later, so the client may send again with
 * the real count. The same numbers prove nothing either way. An empty place proves it only once the
 * patrol is `closed` to this pilot: before that, a copy may still be on its way.
 */
function conditionalPlace(user, run, body, closed = false) {
  const holder = store.getDailyScoreAt(user.id, body.dailyDate, body.filedBefore);
  return {
    filed: store.countDailyScores(user.id, body.dailyDate),
    unfiled: holder ? !sameRun(holder, run) : closed,
  };
}

/** Same account and same stored run. A client that names no date left it to the first submit. */
function receiptMatches(receipt, user, run, body) {
  const named = typeof body.dailyDate === "string" && isValidUtcDateStr(body.dailyDate) ? body.dailyDate : null;
  return receipt.userId === user.id && (named === null || named === receipt.dailyDate) && sameRun(receipt, run);
}

/** Where a pilot stands now on a patrol's board (rank, next target, next wingmate, scores filed). */
function dailyStanding(user, dailyDate, now) {
  const info = dailyRankCombinedWithBots(user.id, dailyDate, now);
  return {
    dailyRank: info?.rank ?? null,
    nextAbove: sanitizeEntry(nextAboveCombinedDailyWithBots(user.id, dailyDate, now, info?.best ?? null)),
    nextWingmate: sanitizeEntry(store.nextWingmateAboveCombinedDaily(user.id, dailyDate, info?.best ?? null)),
    filed: store.countDailyScores(user.id, dailyDate),
  };
}

/** Answer a retry of a filed run: today's standing, nothing written, nothing celebrated twice. */
function replyFromReceipt(res, receipt, user, run, body) {
  if (!receiptMatches(receipt, user, run, body)) return json(res, 422, RUN_ALREADY_FILED);
  json(res, 200, {
    best: store.getUserBest(user.id, run.mode, run.gameMode),
    worldRank: null,
    countryRank: null,
    ...dailyStanding(user, receipt.dailyDate, Date.now()),
    newBadges: [],
  });
}

// --- auth primitives ---

// scrypt work scales with input size: cap passwords so a huge one can't
// stall the event loop. Anything longer than this is rejected up front.
const MAX_PASSWORD_LENGTH = 200;

const scryptAsync = promisify(crypto.scrypt);
const hashPassword = async (password, salt) =>
  (await scryptAsync(password, salt, 32)).toString("hex");

/**
 * Guest device secrets: a 256-bit random value handed out once at guest
 * creation and stored hashed (plain SHA-256 is fine — the secret is random,
 * not a human password, so there's nothing to brute-force).
 */
const newGuestSecret = () => crypto.randomBytes(32).toString("hex");
const hashGuestSecret = (secret) =>
  crypto.createHash("sha256").update(secret).digest("hex");
const guestSecretMatches = (secret, storedHash) => {
  if (typeof secret !== "string" || !storedHash) return false;
  const given = Buffer.from(hashGuestSecret(secret));
  const stored = Buffer.from(storedHash);
  return given.length === stored.length && crypto.timingSafeEqual(given, stored);
};

function issueSession(userId) {
  const token = crypto.randomBytes(32).toString("hex");
  store.createSession(userId, token);
  return token;
}

const publicUser = (u) => ({ callsign: u.callsign, country: u.country });

/**
 * Public-facing display filter: applied at every response boundary that
 * shows OTHER players' callsigns (leaderboards, profiles, friends,
 * gap-to-goal). isNicknameBlocked already stops a new/renamed callsign from
 * reaching the DB, but this catches legacy rows that predate the filter (or
 * a future BLOCKED_TERMS addition) — no rename, no DB write, just a masked
 * label for anyone other than the account owner. Deliberately NOT applied to
 * publicUser(): the account owner needs to see their own real callsign.
 */
const sanitizeEntry = (e) => (e ? { ...e, callsign: sanitizeCallsignForDisplay(e.callsign) } : e);
/** Drop server-only merge metadata before any leaderboard row reaches a client.
 * `virtual` stays on Daily Patrol ghost rows so the lobby can skip a profile
 * click (those callsigns are not accounts). userId never leaves the server. */
const publicBoardEntry = (e) => {
  const { virtual, userId: _u, ...rest } = e;
  const out = sanitizeEntry(rest);
  if (virtual) out.virtual = true;
  return out;
};
const sanitizeEntries = (list) => list.map(publicBoardEntry);

// --- Challenge links (the `ui.challenge` switch; logic in challenge.mjs) ---

/** Resolved `ui.challenge` switch for today: `{ on, param(name) }`. A resolve failure reads as OFF. */
function challengeSwitch() {
  try {
    return challenge.challengeSwitch(
      flags.resolveFlag("ui.challenge", patrolToday(), flags.rowsForKey("ui.challenge")),
    );
  } catch {
    return challenge.challengeSwitch(null);
  }
}

const challengeDeps = () => ({
  sw: challengeSwitch(),
  rateLimit,
  store,
  sanitize: sanitizeEntry,
  origin: PUBLIC_ORIGIN,
  today: patrolToday(),
});

/** Cached dist/index.html, re-read when its mtime changes. Null when absent. */
let indexCache = { mtimeMs: 0, html: null };
function readIndexHtml() {
  try {
    const file = path.join(DIST, "index.html");
    const { mtimeMs } = fs.statSync(file);
    if (indexCache.html === null || mtimeMs !== indexCache.mtimeMs) {
      indexCache = { mtimeMs, html: fs.readFileSync(file, "utf8") };
    }
    return indexCache.html;
  } catch {
    return null;
  }
}

/** GET/HEAD /c/<code>. Rate-limited cleanly (429) so floods cannot trigger unthrottled static reads. */
function serveChallengePage(req, res, rawCode) {
  const ip = clientIp(req);
  if (!rateLimit(`challenge-page:${ip}`, challenge.OG_RATE_MAX)) {
    if (req.method === "HEAD") {
      res.writeHead(429);
      return res.end();
    }
    return json(res, 429, { error: "slow down" });
  }
  const og = challenge.challengeOgFor({ ...challengeDeps(), rawCode, ip });
  const html = og ? readIndexHtml() : null;
  if (!og || html === null) return serveStatic(req, res, "/", DIST);
  const body = Buffer.from(challenge.withOgBlock(html, challenge.challengeOgBlock(og)), "utf8");
  res.writeHead(200, {
    "Content-Type": "text/html",
    "Content-Length": body.length,
    "Cache-Control": "no-cache",
  });
  res.end(req.method === "HEAD" ? undefined : body);
}

// --- Daily Orders / Pilot Ladder (the `orders` switch; nothing below runs or
// shows up when it resolves off for today) ---

/** The date's orders context, or null when the switch resolves off. */
function ordersContext(dateStr) {
  let r;
  try {
    r = flags.resolveFlag("orders", dateStr, flags.rowsForKey("orders"));
  } catch {
    return null;
  }
  if (!r || !r.enabled) return null;
  // Row params exactly as stored (same as the client): a pool entry a row lacks is OFF.
  const params = r.params && typeof r.params === "object" ? r.params : {};
  try {
    const od = flags.resolveFlag("overdrive", dateStr, flags.rowsForKey("overdrive"));
    const overdriveOn = !!(od && od.enabled);
    return {
      params,
      hash: r.hash,
      overdriveOn,
      odParams: overdriveOn ? od.params : null,
      picks: ordersLib.ordersForDate(dateStr, params, overdriveOn),
    };
  } catch {
    return null;
  }
}

/** Active `daily.fairness` params for a patrol date, or null when off. */
function dailyFairnessFor(dateStr) {
  try {
    const r = flags.resolveFlag("daily.fairness", dateStr, flags.rowsForKey("daily.fairness"));
    return r && r.enabled ? r.params : null;
  } catch {
    return null;
  }
}

/** Active `daily.lateFinish` params (an ops switch, read for today so off works at once), or null when off. */
function lateFinishParams() {
  try {
    const r = flags.resolveFlag("daily.lateFinish", patrolToday(), flags.rowsForKey("daily.lateFinish"));
    return r && r.enabled ? r.params : null;
  } catch {
    return null;
  }
}

/**
 * ui.lobby creatorNote: whether this pilot has flown enough patrol days to be shown the note from Lucas. Said only
 * in the reply to their own ranked save. The page shows it once. Off, or unreadable: false, and nothing is counted.
 */
function creatorNoteDue(user) {
  try {
    const r = flags.resolveFlag("ui.lobby", patrolToday(), flags.rowsForKey("ui.lobby"));
    if (r?.enabled !== true || r.params.creatorNote !== true) return false;
    return store.countPatrolDaysFlown(user.id) >= (r.params.creatorNoteDays ?? 7);
  } catch (e) {
    console.error("creator note not checked:", e?.message ?? e);
    return false;
  }
}

/** GET /api/me additions; empty when the `orders` switch is off for today. */
function meOrdersFields(user) {
  const today = patrolToday();
  if (!ordersContext(today)) return {};
  return {
    ladder: ladderOf(store.meritForUser(user.id)),
    cosmetics: store.getUserCosmetics(user.id),
    ordersToday: { date: today, done: store.ordersDoneForDay(user.id, today) },
  };
}

/** Ladder summary for a total Merit. */
const ladderOf = (merit) => ({ tier: ordersLib.tierForMerit(merit), merit });

/**
 * Add `ladder: { tier }` to board rows that have a numeric user id.
 * When `bots.v2` is ON for `dailyDate`, virtual rows also receive a deterministic
 * cosmetic tier (1..4) so real vs virtual rows are not trivially split by missing badges.
 */
function withLadder(list, dailyDate = patrolToday()) {
  if (!ordersContext(patrolToday())) return list;
  const merits = store.meritForUsers(list.map((e) => e.userId));
  const botsV2On = flags.resolveFlag("bots.v2", dailyDate, flags.rowsForKey("bots.v2"))?.enabled === true;
  return list.map((e) => {
    if (Number.isInteger(e.userId)) {
      return { ...e, ladder: { tier: ordersLib.tierForMerit(merits.get(e.userId) ?? 0) } };
    }
    if (e.virtual && botsV2On) {
      const tier = 1 + (botHashString(`orion-bot-ladder-${dailyDate}-${e.callsign}`) % 4);
      return { ...e, ladder: { tier } };
    }
    return e;
  });
}

/** Credit today's daily run against the date's orders. Returns the response block. */
function creditOrders({ user, body, run, dailyDate, filedBefore }) {
  const ctx = ordersContext(dailyDate);
  if (!ctx) return undefined;
  const meritBefore = store.meritForUser(user.id);
  const newIds = [];
  if (filedBefore < DAILY_MAX_ATTEMPTS && ctx.picks.length > 0) {
    const stats = body.orderStats && typeof body.orderStats === "object" ? body.orderStats : null;
    const { counters, rejected } = ordersLib.checkPlausible(
      stats,
      { timeSurvived: run.timeSurvived, odHot: bodyOdCount(body.odHot), odFires: bodyOdCount(body.odFires) },
      scheduledMutatorNames(dailyDate),
      ctx.odParams,
      ctx.overdriveOn,
    );
    if (rejected) store.insertOrderReject(dailyDate);
    const done = ordersLib.evaluate(ctx.picks, {
      timeSurvived: run.timeSurvived,
      kills: run.kills,
      maxMultiplier: run.maxMultiplier,
      ...counters,
    });
    for (const p of ctx.picks) {
      if (!done.includes(p.id)) continue;
      const fresh = store.insertOrderCompletion(user.id, {
        dailyDate,
        orderId: p.id,
        tier: p.tier,
        merit: ordersLib.meritForTier(ctx.params, p.tier),
        paramsHash: ctx.hash,
      });
      if (fresh) newIds.push(p.id);
    }
  }
  const meritAfter = store.meritForUser(user.id);
  const ladder = ladderOf(meritAfter);
  return {
    done: store.ordersDoneForDay(user.id, dailyDate),
    new: newIds,
    ladder: { ...ladder, tierUp: ladder.tier > ordersLib.tierForMerit(meritBefore) },
  };
}

/** Admin-only: today's (or a picked day's) public board, split real vs filler. */
function adminDayBoard(dailyDate) {
  const entries = sanitizeEntries(
    dailyLeaderboardCombinedWithBots({ dailyDate, limit: 100 }),
  );
  const realPilots = entries.filter((e) => !e.virtual).length;
  return {
    realPilots,
    fillerBots: entries.length - realPilots,
    entries,
  };
}

/** Shift a YYYY-MM-DD calendar date by N days (UTC date math; PT labels are already dates). */
function shiftYmd(dateStr, days) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function formatPtClock(ms) {
  return new Date(ms).toLocaleTimeString("en-US", {
    timeZone: "America/Vancouver",
    hour: "numeric",
    minute: "2-digit",
  }) + " PT";
}

/** "Dec 19, 1:00 AM" in Vancouver. Formatted here so the page never depends on the browser's timezone data. */
function formatVancouver(ms) {
  return new Date(ms).toLocaleString("en-US", {
    timeZone: "America/Vancouver",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * The two windows behind one picked date. Visits, runs and devices use the
 * Vancouver civil day; the board uses the Los Angeles patrol day. They can start
 * an hour apart (Vancouver stays on UTC-7 in winter), so each one carries its
 * own state: upcoming, partial or closed.
 */
function adminDayWindows(dateStr, now) {
  const view = ({ start, end }) => ({
    start,
    end,
    state: now < start ? "upcoming" : now < end ? "partial" : "closed",
    startLabel: formatVancouver(start),
    endLabel: formatVancouver(end),
  });
  const patrolStart = patrolDayStartMs(dateStr);
  return {
    now,
    nowLabel: formatVancouver(now),
    device: view(store.ptDateBounds(dateStr)),
    // The UTC to Los Angeles cutover (dd9fa66) rewound Aug 27 to Aug 26.
    // Either label can include submissions under both clocks.
    patrol: dateStr <= "2026-08-27" ? { state: "legacy" } : view({ start: patrolStart, end: nextPatrolMidnight(new Date(patrolStart)).getTime() }),
  };
}

const COMPARE_SNAP_MS = 15 * 60 * 1000;

/** Slim previous-day snapshot so the dashboard can show % vs the prior PT day.
 * When `sameTimeUntilMs` is set (viewing today), the previous window is clipped
 * to the last completed 15-minute mark since midnight PT. Finished days stay
 * full vs full. */
function adminPreviousDay(dateStr, { sameTimeUntilMs } = {}) {
  const prevDate = shiftYmd(dateStr, -1);
  let untilMs;
  let sameTime = false;
  let throughLabel = null;
  if (sameTimeUntilMs != null) {
    const todayBounds = store.ptDateBounds(dateStr);
    const prevBounds = store.ptDateBounds(prevDate);
    if (todayBounds && prevBounds) {
      const elapsed = Math.min(
        Math.max(0, sameTimeUntilMs - todayBounds.start),
        todayBounds.end - todayBounds.start,
      );
      const snapped = Math.floor(elapsed / COMPARE_SNAP_MS) * COMPARE_SNAP_MS;
      untilMs = prevBounds.start + snapped;
      sameTime = true;
      throughLabel = formatPtClock(untilMs);
    }
  }
  const prev = store.adminStatsForDay(prevDate, { untilMs });
  if (!prev) return null;
  const board = adminDayBoard(prev.date);
  return {
    date: prev.date,
    sameTime,
    throughLabel,
    traffic: { uniques: prev.traffic.uniques, visits: prev.traffic.visits },
    users: { new: prev.users.new },
    runs: {
      total: prev.runs.total,
      signedInPlayers: prev.runs.signedInPlayers,
      anonymous: prev.runs.anonymous,
    },
    board: sameTime
      ? { realPilots: prev.runs.signedInPlayers, fillerBots: null }
      : { realPilots: board.realPilots, fillerBots: board.fillerBots },
    gameLength: { avg: prev.gameLength.avg, median: prev.gameLength.median, max: prev.gameLength.max },
    score: { avg: prev.score.avg, median: prev.score.median, max: prev.score.max },
    combat: { avgKills: prev.combat.avgKills, bestMultiplier: prev.combat.bestMultiplier },
  };
}

/**
 * Auto-naming for Google/Clerk signups: the display name comes from a
 * third-party profile, not typed by hand, so there's no error slot to bounce
 * it back to. A blocked name (their real profile name tripped the filter,
 * rare, but a Google display name is fully player-controlled) just falls
 * back to the generic "Pilot" base instead of landing on the boards as-is;
 * the pilot can pick a real callsign afterward from their profile.
 */
function uniqueCallsign(base) {
  let name = base.replace(/[^A-Za-z0-9_\- ]/g, "").slice(0, 16).trim() || "Pilot";
  if (name.length < 3) name = `Pilot ${name}`.trim();
  if (isNicknameBlocked(name)) name = "Pilot";
  if (!store.getUserByCallsign(name)) return name;
  for (let i = 2; i < 10_000; i++) {
    const candidate = `${name} ${i}`.slice(0, 20);
    if (!store.getUserByCallsign(candidate)) return candidate;
  }
  return `Pilot ${crypto.randomInt(1e6)}`;
}

async function verifyGoogleToken(idToken) {
  const res = await fetch(
    `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
  );
  if (!res.ok) return null;
  const info = await res.json();
  if (info.aud !== GOOGLE_CLIENT_ID && (!GOOGLE_IOS_CLIENT_ID || info.aud !== GOOGLE_IOS_CLIENT_ID))
    return null;
  return info; // { sub, email, name, ... }
}

const arenaCode = () => {
  // unambiguous alphabet (no 0/O, 1/I)
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from(crypto.randomBytes(6), (b) => chars[b % chars.length]).join("");
};

// --- cached /api/config payload (invalidated on admin flag write or day rollover) ---

let configCache = null; // { today, flagGen, dataVersion, buf }
function invalidateConfigCache() {
  configCache = null;
}

function getConfigBuffer() {
  const today = patrolToday();
  const flagGen = store.getFlagVersionsGen();
  const dataVersion = store.getDbDataVersion();
  if (
    configCache &&
    configCache.today === today &&
    configCache.flagGen === flagGen &&
    configCache.dataVersion === dataVersion
  ) {
    return configCache.buf;
  }
  const payload = {
    googleClientId: GOOGLE_CLIENT_ID,
    googleIosClientId: GOOGLE_IOS_CLIENT_ID,
    clerkPublishableKey: clerkPublishableKey(),
    billing: billingPublicConfig(),
    // Switch registry; a failure here must never break the boot path.
    features: (() => {
      try {
        return flags.getFlagsSnapshot(today);
      } catch {
        return null;
      }
    })(),
  };
  const buf = Buffer.from(JSON.stringify(payload), "utf8");
  if (payload.features !== null) {
    configCache = { today, flagGen, dataVersion, buf };
  }
  return buf;
}

// --- routes ---

const routes = {
  "GET /api/config": (req, res) => {
    const buf = getConfigBuffer();
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Content-Length": buf.length,
    });
    res.end(buf);
  },

  // Mint a short-lived HMAC-signed run token on run launch (never blocks
  // launch client-side; returns { token: null } when ORION_RUN_SECRET is unset).
  "POST /api/run-token": async (req, res) => {
    if (!rateLimit(`run-token:${clientIp(req)}`, 60)) {
      return json(res, 429, { error: "slow down" });
    }
    const secret = process.env.ORION_RUN_SECRET || "";
    if (!secret) return json(res, 200, { token: null });
    const body = await readBody(req);
    const today = patrolToday();
    const payload = {
      dh: extractDeviceHash(body),
      d: today,
      t: Date.now(),
      n: crypto.randomBytes(16).toString("hex"),
      // launch of today's live Daily (an archive or Classic launch sends none): the
      // only proof daily.lateFinish accepts after the reset
      ...(body.liveDaily === today ? { ld: today } : {}),
    };
    json(res, 200, { token: signRunToken(payload, secret) });
  },

  "GET /api/billing/config": (req, res) => {
    json(res, 200, billingPublicConfig());
  },

  "POST /api/auth/register": async (req, res) => {
    if (!authRateLimitOk(clientIp(req), "reg", 10)) return json(res, 429, { error: "slow down" });
    const { callsign, password, country = "" } = await readBody(req);
    if (typeof callsign !== "string" || !CALLSIGN_RE.test(callsign.trim()))
      return json(res, 400, { error: "callsign must be 3-20 letters, digits, - or _" });
    if (isNicknameBlocked(callsign.trim())) return json(res, 400, { error: pickRejectionMessage() });
    if (typeof password !== "string" || password.length < 6 || password.length > MAX_PASSWORD_LENGTH)
      return json(res, 400, { error: "password must be 6-200 characters" });
    if (typeof country !== "string" || !COUNTRY_RE.test(country))
      return json(res, 400, { error: "invalid country" });
    if (store.getUserByCallsign(callsign.trim()))
      return json(res, 409, { error: "callsign already taken" });

    const salt = crypto.randomBytes(16).toString("hex");
    const passHash = await hashPassword(password, salt);
    let user;
    try {
      user = store.createUser({
        callsign: callsign.trim(),
        passSalt: salt,
        passHash,
        country,
      });
    } catch (e) {
      if (String(e?.message ?? "").includes("UNIQUE")) {
        return json(res, 409, { error: "callsign already taken" });
      }
      throw e;
    }
    json(res, 200, { token: issueSession(user.id), user: publicUser(user) });
  },

  // Quick save from the game-over screen: a name is enough to get on the
  // boards. Creates a real (passwordless) account: the device stays signed
  // in, and a password can be added later from the profile screen.
  // Guest accounts are DEVICE-LOCKED: creation hands the client a random
  // secret (kept in localStorage), and reclaiming an existing guest callsign
  // requires that secret: a stranger typing the same name gets a 409, not
  // that pilot's session. Pre-lock guests (no stored hash) bind a secret
  // only when the request carries a valid session for that same user id.
  // Names protected by a password, Google, or Clerk stay locked to their
  // owner as before.
  // `reopenCallsign` in place of `callsign` only ever reopens an existing
  // guest, never creates one: with its device secret (an explicit reopen),
  // or, for the app's own startup request for a pre-lock guest's first
  // secret (no key), only for the session holder of that same account.
  "POST /api/auth/guest": async (req, res, user) => {
    if (!authRateLimitOk(clientIp(req), "guest", 10)) return json(res, 429, { error: "slow down" });
    const { callsign: newName, reopenCallsign, country = "", guestSecret } = await readBody(req);
    // Recovery deliberately omits the signup field so even an older server cannot create a replacement.
    const reopening = reopenCallsign !== undefined;
    // a reopen and a signup are separate requests: both names at once is neither
    if (reopening && newName !== undefined) return json(res, 400, { error: "a reopen takes no signup callsign" });
    const callsign = reopening ? reopenCallsign : newName;
    if (typeof callsign !== "string" || !CALLSIGN_RE.test(callsign.trim()))
      return json(res, 400, { error: "callsign must be 3-20 letters, digits, - or _" });
    if (typeof country !== "string" || !COUNTRY_RE.test(country))
      return json(res, 400, { error: "invalid country" });

    // `user` was read before the body arrived: the account may be gone, renamed
    // or replaced since. Each refusal below is a 409, never a 401, which the
    // app would take for a sign-out.
    const existing = store.getUserByCallsign(callsign.trim());
    if (existing) {
      // Reclaiming an already-existing account, not creating or renaming
      // one — the nickname filter deliberately does NOT run on this branch.
      // A legacy account predating the filter (or a future blocklist
      // addition) must stay reachable by its own device secret; that
      // callsign is already masked from everyone else via
      // sanitizeCallsignForDisplay at every public read boundary.
      if (existing.pass_hash || existing.google_sub || existing.clerk_sub || existing.apple_sub)
        return json(res, 409, { error: "that callsign belongs to a registered pilot" });
      if (existing.guest_secret_hash) {
        if (!guestSecretMatches(guestSecret, existing.guest_secret_hash))
          return json(res, 409, { error: "that callsign is taken, pick another name" });
        return json(res, 200, {
          token: issueSession(existing.id),
          user: publicUser(existing),
          existing: true,
        });
      }
      // Pre-lock guest: bind a device secret only to the session holder.
      if (!user || user.id !== existing.id) {
        return json(res, 409, { error: "that callsign is taken, pick another name" });
      }
      const secret = newGuestSecret();
      store.setGuestSecretHash(existing.id, hashGuestSecret(secret));
      return json(res, 200, {
        token: issueSession(existing.id),
        user: publicUser(existing),
        existing: true,
        guestSecret: secret,
      });
    }

    if (reopening) return json(res, 409, { error: "could not reopen this guest pilot" });
    // New account: this IS a callsign creation, so the filter applies here.
    if (isNicknameBlocked(callsign.trim())) return json(res, 400, { error: pickRejectionMessage() });
    const secret = newGuestSecret();
    const created = store.createUser({
      callsign: callsign.trim(),
      country,
      guestSecretHash: hashGuestSecret(secret),
    });
    json(res, 200, {
      token: issueSession(created.id),
      user: publicUser(created),
      existing: false,
      guestSecret: secret,
    });
  },

  "POST /api/auth/login": async (req, res) => {
    if (!rateLimit(`login:${clientIp(req)}`, 15)) return json(res, 429, { error: "slow down" });
    const { callsign, password } = await readBody(req);
    const user = typeof callsign === "string" ? store.getUserByCallsign(callsign.trim()) : null;
    if (!user?.pass_hash || typeof password !== "string" || password.length > MAX_PASSWORD_LENGTH)
      return json(res, 401, { error: "unknown callsign or wrong password" });
    const hash = await hashPassword(password, user.pass_salt);
    if (!crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(user.pass_hash)))
      return json(res, 401, { error: "unknown callsign or wrong password" });
    json(res, 200, { token: issueSession(user.id), user: publicUser(user) });
  },

  "POST /api/auth/google": async (req, res) => {
    if (!GOOGLE_CLIENT_ID) return json(res, 400, { error: "google sign-in not configured" });
    if (!rateLimit(`google:${clientIp(req)}`, 15)) return json(res, 429, { error: "slow down" });
    const { idToken, country = "" } = await readBody(req);
    if (typeof idToken !== "string") return json(res, 400, { error: "missing idToken" });
    const info = await verifyGoogleToken(idToken);
    if (!info?.sub) return json(res, 401, { error: "google token rejected" });

    let user = store.getUserByGoogleSub(info.sub);
    let isNew = false;
    if (!user) {
      isNew = true;
      const base = info.name || info.email?.split("@")[0] || "Pilot";
      user = store.createUser({
        callsign: uniqueCallsign(base),
        googleSub: info.sub,
        country: COUNTRY_RE.test(country) ? country : "",
      });
    }
    json(res, 200, { token: issueSession(user.id), user: publicUser(user), isNew });
  },

  "POST /api/auth/apple": async (req, res) => {
    if (!rateLimit(`apple:${clientIp(req)}`, 15)) return json(res, 429, { error: "slow down" });
    const { identityToken, country = "", name = "" } = await readBody(req);
    if (typeof identityToken !== "string") return json(res, 400, { error: "missing identityToken" });
    const info = await verifyAppleToken(identityToken);
    if (!info?.sub) return json(res, 401, { error: "apple token rejected" });

    let user = store.getUserByAppleSub(info.sub);
    let isNew = false;
    if (!user) {
      isNew = true;
      const base = (typeof name === "string" && name.trim()) || info.email?.split("@")[0] || "Pilot";
      user = store.createUser({
        callsign: uniqueCallsign(base),
        appleSub: info.sub,
        country: COUNTRY_RE.test(country) ? country : "",
      });
    }
    json(res, 200, { token: issueSession(user.id), user: publicUser(user), isNew });
  },

  "POST /api/auth/clerk": async (req, res) => {
    if (!clerkEnabled()) return json(res, 400, { error: "clerk sign-in not configured" });
    if (!rateLimit(`clerk:${clientIp(req)}`, 15)) return json(res, 429, { error: "slow down" });
    const { sessionToken, country = "" } = await readBody(req);
    if (typeof sessionToken !== "string") return json(res, 400, { error: "missing sessionToken" });
    const payload = await verifyClerkToken(sessionToken);
    if (!payload?.sub) return json(res, 401, { error: "clerk token rejected" });

    let user = store.getUserByClerkSub(payload.sub);
    let isNew = false;
    if (!user) {
      isNew = true;
      const profile = await clerkUserProfile(payload.sub);
      user = store.createUser({
        callsign: uniqueCallsign(profile?.name || "Pilot"),
        clerkSub: payload.sub,
        country: COUNTRY_RE.test(country) ? country : "",
      });
    }
    json(res, 200, { token: issueSession(user.id), user: publicUser(user), isNew });
  },

  "POST /api/auth/logout": async (req, res) => {
    const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? "");
    if (m) store.deleteSession(m[1]);
    json(res, 200, { ok: true });
  },

  "GET /api/me": (req, res, user) => {
    if (!user) return json(res, 401, { error: "not signed in" });
    const t = userTier(user);
    const today = patrolToday();
    const dailyFiled = store.countDailyScores(user.id, today);
    const dailyUsed = Math.max(dailyFiled, store.getDailyAttemptLedgerCount(user.callsign, today, Date.now()));
    const dailyBest = store.getUserCombinedDailyBest(user.id, today);
    let creatorPreview;
    try {
      creatorPreview = clipInboxAllowed(user) ? flags.activeCreatorPreview() : null;
    } catch {
      creatorPreview = null;
    }
    json(res, 200, {
      user: publicUser(user),
      best: store.getUserBest(user.id),
      // filed: stored scores only, what a conditional save compares. `used` also counts the callsign ledger.
      dailyToday: { date: today, used: dailyUsed, best: dailyBest, filed: dailyFiled },
      pendingFriends: store.pendingFriendCount(user.id),
      // guest accounts have no password yet — the profile screen offers to set one
      hasPassword: !!user.pass_hash,
      guest: store.isGuestUser(user),
      appAccountToken: store.ensureAppleAccountToken(user.id),
      // patrol history calendar: bounds how far back "missed" can honestly
      // apply for this account (see src/dailyHistory.ts).
      joinedAt: user.created_at,
      clipInbox: t.clipInbox,
      tier: t.tier,
      premiumActive: t.premiumActive,
      premiumSource: user.premium_source ?? null,
      stripeCustomer: !!user.stripe_customer_id,
      stripeBilling: billingConfigured(),
      // Allowlisted creator only; absent for everyone else.
      ...(creatorPreview ? { creatorPreview } : {}),
      ...meOrdersFields(user),
    });
  },

  "POST /api/billing/checkout": async (req, res, user) => {
    // App Store binaries pay through StoreKit only (guideline 3.1.1): never mint a Stripe checkout for them.
    if (isAppOrigin(req.headers.origin)) return json(res, 403, { error: "checkout is not available in the app", code: "APP_CHECKOUT" });
    if (!user) return json(res, 401, { error: "not signed in" });
    if (!billingConfigured()) return json(res, 503, { error: "billing not configured" });
    if (!isRecoverableAccount(user)) {
      return json(res, 403, { error: RECOVERABLE_ACCOUNT_ERROR, code: RECOVERABLE_ACCOUNT_CODE });
    }
    if (!rateLimit(`billing-checkout:${user.id}`, 12)) return json(res, 429, { error: "slow down" });
    const stripe = getStripe();
    if (!stripe) return json(res, 503, { error: "billing not configured" });
    const body = await readBody(req);
    const plan = body.price;
    if (plan !== "monthly" && plan !== "yearly") return json(res, 400, { error: "invalid price plan" });
    try {
      const session = await createCheckoutSession({ stripe, user, plan, req, store });
      if (!session.url) return json(res, 500, { error: "checkout session missing url" });
      try {
        store.addBillingEvent("checkout_created", patrolToday());
      } catch {
        // counter must never change checkout
      }
      json(res, 200, { url: session.url });
    } catch (e) {
      json(res, 400, { error: e?.message ?? "checkout failed" });
    }
  },

  "POST /api/billing/portal": async (req, res, user) => {
    if (!user) return json(res, 401, { error: "not signed in" });
    if (!billingConfigured()) return json(res, 503, { error: "billing not configured" });
    if (!user.stripe_customer_id) return json(res, 400, { error: "no subscription to manage" });
    if (!rateLimit(`billing-portal:${user.id}`, 12)) return json(res, 429, { error: "slow down" });
    const stripe = getStripe();
    if (!stripe) return json(res, 503, { error: "billing not configured" });
    try {
      const session = await createPortalSession({ stripe, user, req });
      if (!session.url) return json(res, 500, { error: "portal session missing url" });
      json(res, 200, { url: session.url });
    } catch (e) {
      json(res, 400, { error: e?.message ?? "portal failed" });
    }
  },

  "POST /api/billing/sync": async (req, res, user) => {
    if (!user) return json(res, 401, { error: "not signed in" });
    if (!billingConfigured()) return json(res, 503, { error: "billing not configured" });
    if (!rateLimit(`billing-sync:${user.id}`, 20)) return json(res, 429, { error: "slow down" });
    const stripe = getStripe();
    if (!stripe) return json(res, 503, { error: "billing not configured" });
    try {
      const result = await syncUserBillingFromStripe({ stripe, user, store });
      const fresh = store.getUserById(user.id);
      const t = userTier(fresh);
      json(res, 200, {
        ok: true,
        ...result,
        tier: t.tier,
        premiumActive: t.premiumActive,
        premiumUntil: fresh.premium_until ?? null,
        stripeCustomer: !!fresh.stripe_customer_id,
      });
    } catch (e) {
      json(res, 400, { error: e?.message ?? "sync failed" });
    }
  },

  // StoreKit 2: persist a verified Apple signed transaction. Unverified
  // transaction ids are not trusted unless ORION_PREMIUM_SANDBOX=1.
  "POST /api/me/premium": async (req, res, user) => {
    if (!user) return json(res, 401, { error: "not signed in" });
    if (!rateLimit(`premium:${user.id}`, 8)) return json(res, 429, { error: "slow down" });
    const body = await readBody(req);
    const signed = body.signedTransaction;
    let ent = null;
    if (typeof signed === "string" && signed.length > 20) {
      const verified = verifyPremiumTransaction(signed);
      if (verified.ok) ent = verified.entitlement;
    }
    if (!ent && sandboxTrustAllowed()) {
      const decoded = typeof signed === "string" ? decodeJws(signed) : null;
      const payload = decoded?.payload ?? body;
      ent = entitlementFromPayload(payload);
      if (!ent && typeof body.productId === "string" && Number(body.expiresDate) > Date.now()) {
        if (PREMIUM_PRODUCTS.has(body.productId)) {
          ent = {
            productId: body.productId,
            transactionId: String(body.transactionId ?? ""),
            originalTransactionId: String(body.originalTransactionId ?? body.transactionId ?? ""),
            appAccountToken: body.appAccountToken ? String(body.appAccountToken) : null,
            expiresDate: Number(body.expiresDate),
            environment: "Sandbox",
          };
        }
      }
    }
    if (!ent) {
      return json(res, 400, {
        error: "could not verify Apple transaction",
        code: "VERIFY_UNAVAILABLE",
      });
    }
    if (ent.appAccountToken) {
      const expected = store.ensureAppleAccountToken(user.id);
      if (String(ent.appAccountToken).toLowerCase() !== String(expected).toLowerCase()) {
        return json(res, 409, {
          error: "this Apple purchase belongs to a different Orion account",
          code: "ACCOUNT_TOKEN_MISMATCH",
        });
      }
    }
    const originalId = ent.originalTransactionId || ent.transactionId;
    const claimed = store.claimAppleOriginalTransaction(originalId, user.id);
    if (!claimed.ok) {
      const inUse = claimed.code === "TRANSACTION_IN_USE";
      return json(res, 409, {
        error: inUse
          ? "this Apple purchase is already linked to another Orion account"
          : "Apple transaction is missing an id",
        code: claimed.code,
      });
    }
    store.setUserPremium(user.id, {
      until: ent.expiresDate,
      productId: ent.productId,
      transactionId: ent.transactionId,
    });
    const fresh = store.getUserById(user.id);
    const t = userTier(fresh);
    json(res, 200, { ok: true, tier: t.tier, premiumActive: t.premiumActive, premiumUntil: ent.expiresDate });
  },

  "PATCH /api/me": async (req, res, user) => {
    if (!user) return json(res, 401, { error: "not signed in" });
    const { callsign, country, password, cosmetics } = await readBody(req);
    const patch = {};
    // Equip a trail: only a ladder-unlocked one, and only while Orders is on.
    // Validated here, saved only after every other field passes.
    let trailToSave;
    if (cosmetics !== undefined) {
      if (!ordersContext(patrolToday())) return json(res, 400, { error: "cosmetics unavailable" });
      const trail = cosmetics && typeof cosmetics === "object" ? cosmetics.trail : undefined;
      if (trail !== null && typeof trail !== "string") return json(res, 400, { error: "invalid cosmetics" });
      if (trail !== null && !ordersLib.unlockedTrails(ordersLib.tierForMerit(store.meritForUser(user.id))).includes(trail))
        return json(res, 400, { error: "trail locked" });
      trailToSave = trail;
    }
    if (callsign !== undefined) {
      if (typeof callsign !== "string" || !CALLSIGN_RE.test(callsign.trim()))
        return json(res, 400, { error: "invalid callsign" });
      if (isNicknameBlocked(callsign.trim())) return json(res, 400, { error: pickRejectionMessage() });
      const existing = store.getUserByCallsign(callsign.trim());
      if (existing && existing.id !== user.id) return json(res, 409, { error: "callsign already taken" });
      patch.callsign = callsign.trim();
    }
    if (country !== undefined) {
      if (typeof country !== "string" || !COUNTRY_RE.test(country))
        return json(res, 400, { error: "invalid country" });
      patch.country = country;
    }
    // Guest-account upgrade: set a password once so the pilot can sign in
    // elsewhere. Accounts that already have one keep it (no change flow yet).
    if (password !== undefined) {
      if (user.pass_hash) return json(res, 400, { error: "password already set" });
      if (typeof password !== "string" || password.length < 6 || password.length > MAX_PASSWORD_LENGTH)
        return json(res, 400, { error: "password must be 6-200 characters" });
      patch.passSalt = crypto.randomBytes(16).toString("hex");
      patch.passHash = await hashPassword(password, patch.passSalt);
    }
    if (cosmetics !== undefined) store.setUserCosmetics(user.id, { trail: trailToSave });
    json(res, 200, {
      user: publicUser(store.updateUser(user.id, patch)),
      ...(cosmetics !== undefined ? { cosmetics: store.getUserCosmetics(user.id) } : {}),
    });
  },

  "DELETE /api/me": async (req, res, user) => {
    if (!user) return json(res, 401, { error: "not signed in" });
    if (!rateLimit(`delete:${user.id}`, 3)) return json(res, 429, { error: "slow down" });
    const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? "");
    if (m) store.deleteSession(m[1]);
    store.deleteUser(user.id);
    json(res, 200, { ok: true });
  },

  // A Daily filed only while the pilot still has `filedBefore` scores on that patrol, so of all
  // the copies of one send at most one is stored, with scores.safeRetry on or off.
  // Its own path, so a server that predates the check answers 404 instead of filing without it. The
  // page then offers Retry with the same request and never uses the route below for a Daily.
  "POST /api/scores/conditional": (req, res, user, url) => routes["POST /api/scores"](req, res, user, url, true),

  "POST /api/scores": async (req, res, user, _url, conditional = false) => {
    if (!user) return json(res, 401, { error: "not signed in" });
    if (!rateLimit(`score:${user.id}`, 6)) return json(res, 429, { error: "too many submissions" });
    const body = await readBody(req);
    // the patrol must be named: a copy that arrives after midnight would be counted on another day
    if (conditional && !(body.daily === true && isValidUtcDateStr(body.dailyDate) && Number.isSafeInteger(body.filedBefore) && body.filedBefore >= 0)) {
      return json(res, 422, { error: "a conditional save needs a dated daily and its count" });
    }
    // Daily Patrol is always Classic: the server enforces it.
    const gameMode = body.daily === true ? "classic" : bodyGameMode(body);
    const run = {
      score: body.score,
      timeSurvived: body.timeSurvived,
      kills: body.kills,
      maxMultiplier: body.maxMultiplier,
      mode: boardMode(body),
      gameMode,
    };
    // A Daily already filed is answered before any filing rule: the patrol may have closed,
    // the cap filled or the token aged since. Null with the switch off, so nothing is read or kept.
    const retryKey = body.daily === true && safeRetryOn() ? scoreRetryKey(body) : null;
    const receipt = retryKey ? store.getScoreReceipt(retryKey) : undefined;
    if (receipt) return replyFromReceipt(res, receipt, user, run, body);

    // Graze and kill-rate ceilings follow the Daily's actual mutators.
    // Date permissions are enforced right after; this only scales ceilings.
    run.mutatorNames = body.daily === true ? scheduledMutatorNames(body.dailyDate) : null;
    const err = validateRun(run);
    delete run.mutatorNames;
    if (err) return json(res, 422, { error: err });

    const today = patrolToday();
    // The network may deliver a save before the reset and repeat it after: a closed patrol alone
    // does not say whether the first copy was stored, so a conditional save is told.
    const patrolClosed = (status, error) =>
      json(res, status, conditional ? { ...error, ...conditionalPlace(user, run, body, true) } : error);
    const ac = anticheatState();
    const now = Date.now();
    const maxSec = typeof ac.params?.maxRankedSeconds === "number" ? ac.params.maxRankedSeconds : 1200;
    if (ac.on && body.daily === true) {
      if (run.timeSurvived > maxSec) return json(res, 422, { error: "run too long" });
    }

    // Run-token verification when anticheat + runToken + ORION_RUN_SECRET are active.
    let verified = null;
    let tokenNonce = null;
    let launchToken = null;
    const runSecret = process.env.ORION_RUN_SECRET || "";
    if (ac.on && ac.params.runToken === true && runSecret) {
      const rawToken = body.runToken;
      if (rawToken !== undefined && rawToken !== null && rawToken !== "" && typeof rawToken !== "string") {
        return json(res, 422, { error: "invalid run token" });
      }
      const hasToken = typeof rawToken === "string" && rawToken.length > 0;
      if (hasToken) {
        const parsed = verifyRunTokenSignature(rawToken, runSecret);
        if (!parsed) return json(res, 422, { error: "invalid run token" });
        const yesterday = shiftYmd(today, -1);
        if (parsed.d !== today && parsed.d !== yesterday) {
          return patrolClosed(422, { error: "run token expired", code: "RUN_TOKEN_EXPIRED" });
        }
        const reqDeviceHash = extractDeviceHash(body);
        if (parsed.dh && parsed.dh !== reqDeviceHash) {
          return json(res, 422, { error: "run token device mismatch" });
        }
        const minRatio = typeof ac.params.minWallClockRatio === "number" ? ac.params.minWallClockRatio : 0.85;
        const elapsedSec = (now - parsed.t) / 1000;
        if (elapsedSec < run.timeSurvived * minRatio) {
          return json(res, 422, { error: "invalid run timing" });
        }
        verified = 1;
        tokenNonce = parsed.n;
        launchToken = parsed;
      } else {
        // Legacy clients (e.g. iOS 1.1) or failed background token fetch: never
        // decided by spoofable platform === "ios". Governed strictly by switch params.
        if (ac.params.allowLegacyTokenless !== true) {
          return json(res, 422, { error: "run token required" });
        }
        const maxUnverified =
          typeof ac.params.tokenlessMaxScore === "number" ? ac.params.tokenlessMaxScore : 250000;
        if (run.score > maxUnverified) {
          return json(res, 422, { error: "score exceeds unverified ceiling" });
        }
        verified = 0;
      }
    }

    // Daily Patrol: today is always stampable. Past-day full scores need
    // Gold Patrol (premium/admin). Future/rehearsal dates need Crew. A run launched
    // live just before the reset needs daily.lateFinish and its launch token.
    const lateParams = lateFinishParams();
    const lateFinish =
      lateParams !== null &&
      lateFinishAllowed({
        dailyDate: body.dailyDate,
        today,
        token: launchToken,
        now,
        maxRankedSeconds: maxSec,
        submitGraceSeconds: lateParams.submitGraceSeconds ?? 0,
      });
    const dated = resolveDailySubmit(body, user, today, { lateFinish });
    if (dated.error) return patrolClosed(dated.error.status, dated.error);
    const dailyDate = dated.dailyDate;
    // The day whose ranked cap applies: a live launch keeps its own patrol's cap after
    // the reset, Gold included. Only an explicit archive flight is uncapped.
    const launchedLive = body.liveLaunch === true || (!!dailyDate && launchToken?.ld === dailyDate);
    const capDay = launchedLive && dailyDate && dailyDate < today ? dailyDate : today;

    const ruleset = bodyRuleset(body);
    const mutator = bodyMutator(body);
    const deviceHash = bodyDeviceHash(body);
    const runIndex = bodyRunIndex(body);
    const platform = cleanPlatform(body.platform);
    const odHot = bodyOdCount(body.odHot);
    const odFires = bodyOdCount(body.odFires);

    const fairness = dailyDate && dailyDate === capDay ? dailyFairnessFor(dailyDate) : null;
    const fairnessCap = fairness ? dailyFairnessLimit(fairness) : DAILY_MAX_ATTEMPTS;

    const txResult = store.withTransaction(() => {
      // Read again under the write lock: another process may have filed it meanwhile.
      const raced = retryKey ? store.getScoreReceipt(retryKey) : undefined;
      if (raced) return { receipt: raced };

      // Server-enforced ranked Daily budget. Count max of filed scores and
      // daily_attempt_ledger so DELETE /api/me + recreate same callsign cannot
      // reset attempts on the same day. When daily.fairness is ON on the run's
      // live board, enforceForGold caps both Free and Gold at rankedAttempts.
      let filedBefore = 0;
      if (dailyDate) {
        const filedScores = store.countDailyScores(user.id, dailyDate);
        // Compared under the write lock with the stored scores, never the ledger: that one follows
        // the callsign and expires. Nothing is written on a mismatch.
        if (conditional && filedScores !== body.filedBefore) {
          return {
            errorStatus: 409,
            errorBody: { error: "another score was filed on this patrol", code: "DAILY_COUNT_CHANGED", ...conditionalPlace(user, run, body) },
          };
        }
        const ledgerCount = store.getDailyAttemptLedgerCount(user.callsign, dailyDate, now);
        filedBefore = Math.max(filedScores, ledgerCount);
        const blocked = dailyAttemptBlocked(user, filedBefore, fairnessCap, {
          fairness: fairness ? { enabled: true, params: fairness } : null,
          dailyDate,
          today: capDay,
        });
        if (blocked) {
          // Legacy client safety (iOS 1.1 Gold, etc.): when daily.fairness is ON
          // and the caller did not declare fairnessAware: true, accept with 200
          // and write telemetry-only (runs row with ranked=0, no scores insert,
          // no ledger bump, no Orders credit) so older builds never retry-loop.
          if (fairness && body.fairnessAware !== true) {
            store.insertRun(user.id, {
              ...run,
              platform,
              deviceHash,
              runIndex,
              ruleset,
              mutator,
              odHot,
              odFires,
              ranked: 0,
            });
            return { errorStatus: 0, unrankedLegacy: true };
          }
          return {
            errorStatus: 429,
            errorBody: {
              // clients already out there match this sentence: keep it word for word
              error: "daily attempt limit reached, next patrol at midnight Pacific",
              code: "DAILY_LIMIT",
              // used: attempts charged on this patrol (stored scores or the callsign ledger, the higher).
              // Not the stored count a conditional save compares: that is `filed`, on its own replies.
              daily: { date: dailyDate, used: filedBefore, best: store.getUserCombinedDailyBest(user.id, dailyDate) },
            },
          };
        }
      }

      if (tokenNonce) {
        if (!store.consumeRunTokenNonce(tokenNonce, now + RUN_TOKEN_NONCE_TTL_MS)) {
          return { errorStatus: 422, errorBody: retryKey ? RUN_ALREADY_FILED : { error: "run token already used" } };
        }
      }

      const scoreId = store.insertScore(user.id, { ...run, dailyDate, ruleset, mutator, verified });
      if (retryKey) store.insertScoreReceipt(retryKey, scoreId, now + RUN_TOKEN_NONCE_TTL_MS);
      if (dailyDate) store.bumpDailyAttemptLedger(user.callsign, dailyDate, now);

      // Daily Orders: today's daily only (never archive, Classic, or anonymous),
      // credited from the validated fields above. The score is never affected.
      let ordersResult;
      if (body.daily === true && dailyDate && dailyDate === today) {
        try {
          ordersResult = creditOrders({
            user,
            body,
            run,
            dailyDate,
            filedBefore,
          });
        } catch (e) {
          console.error("orders credit failed:", e?.message ?? e);
        }
      }

      store.insertRun(user.id, {
        ...run,
        platform,
        deviceHash,
        runIndex,
        ruleset,
        mutator,
        odHot,
        odFires,
        ranked: 1,
      });

      // Skip all-time full-history worldRank scan on Daily Patrol submissions.
      const worldRank = dailyDate ? null : store.rankOf(user.id, { mode: run.mode, gameMode });
      const career = store.userCareer(user.id);
      const newBadges = qualifyingBadges(run, career, worldRank).filter((id) =>
        store.awardBadge(user.id, id),
      );
      const best = store.getUserBest(user.id, run.mode, gameMode);
      // The day as this filing left it, read under the lock so no other filing slips in between.
      // `used` counts the ledger too (the cap's view); `filed` in the reply is stored scores only.
      const daily = dailyDate
        ? { date: dailyDate, used: filedBefore + 1, best: store.getUserCombinedDailyBest(user.id, dailyDate) }
        : null;
      return { errorStatus: 0, unrankedLegacy: false, worldRank, newBadges, ordersResult, best, daily };
    });

    if (txResult.receipt) return replyFromReceipt(res, txResult.receipt, user, run, body);
    if (txResult.errorStatus) return json(res, txResult.errorStatus, txResult.errorBody);
    if (txResult.unrankedLegacy) {
      return json(res, 200, {
        ok: true,
        ranked: false,
        dailyRank: null,
        worldRank: null,
        countryRank: null,
        newBadges: [],
      });
    }

    if (dailyDate) invalidateDailyBoard(dailyDate);
    const { worldRank, newBadges, ordersResult, best, daily } = txResult;

    // Daily Patrol returns combined daily rank and skips all-time worldRank /
    // countryRank scans; non-daily Classic and Iron Rain keep all-time ranks.
    json(res, 200, {
      best,
      worldRank,
      countryRank:
        !dailyDate && user.country
          ? store.rankOf(user.id, { country: user.country, mode: run.mode, gameMode })
          : null,
      ...(dailyDate
        ? dailyStanding(user, dailyDate, now)
        : {
            dailyRank: null,
            nextAbove: sanitizeEntry(store.nextAbove(user.id, run.mode, gameMode)),
            nextWingmate: sanitizeEntry(store.nextWingmateAbove(user.id, run.mode, gameMode)),
          }),
      newBadges,
      ...(ordersResult ? { orders: ordersResult } : {}),
      ...(daily ? { daily } : {}),
      ...(dailyDate && creatorNoteDue(user) ? { creatorNote: true } : {}),
    });
  },

  // Anonymous visit beacon (one per browser session, fired at boot): powers
  // the Traffic section on /admin. First-party and cookie-less: the IP is
  // stored only as a truncated hash for unique-visitor counting. Country
  // comes from Cloudflare's cf-ipcountry edge header when present, falling
  // back to the client's locale/timezone guess.
  "POST /api/visit": async (req, res) => {
    const ip = clientIp(req);
    if (!rateLimit(`visit:${ip}`, 30)) return json(res, 429, { error: "slow down" });
    const body = await readBody(req);
    const headerCountry = String(req.headers["cf-ipcountry"] ?? "").toUpperCase();
    const clientCountry =
      typeof body.country === "string" && /^[A-Z]{2}$/.test(body.country) ? body.country : "";
    let ref = "";
    try {
      if (typeof body.ref === "string" && body.ref) ref = new URL(body.ref).hostname.slice(0, 100);
    } catch {
      // unparsable referrer: drop it
    }
    store.withTransaction(() => {
      store.addVisit({
        ipHash: crypto.createHash("sha256").update(ip).digest("hex").slice(0, 16),
        country: /^[A-Z]{2}$/.test(headerCountry) ? headerCountry : clientCountry,
        ref,
        path: body.path === "fullgame" ? "fullgame" : "daily",
        platform: cleanPlatform(body.platform),
        deviceHash: bodyDeviceHash(body),
      });
    });
    json(res, 200, { ok: true });
  },

  // Anonymous web Gold Patrol paywall funnel. Fire-and-forget from the client.
  // Native / Capacitor skips this path. No PII: patrol day, source, step,
  // signed-in yes/no, existing OR-21 device hash.
  "POST /api/paywall": async (req, res, user) => {
    const body = await readBody(req);
    const result = handlePaywallPost({
      body,
      ip: clientIp(req),
      signedIn: !!user,
      deviceHash: bodyDeviceHash(body),
      patrolDate: patrolToday(),
      rateLimit,
      addEvent: store.addPaywallEvent,
    });
    json(res, result.status, result.json);
  },

  // Challenge links: mint (or fetch) the signed-in pilot's code for today.
  "POST /api/challenge": async (req, res, user) => {
    const r = challenge.handleMint({
      ...challengeDeps(),
      user,
      patrolDate: patrolToday(),
      randomBytes: crypto.randomBytes,
    });
    json(res, r.status, r.json);
  },

  // Anonymous run telemetry (signed-in runs are logged via POST /api/scores).
  // Analytics only: never touches the leaderboards.
  "POST /api/runs": async (req, res) => {
    if (!rateLimit(`runs:${clientIp(req)}`, 10)) return json(res, 429, { error: "slow down" });
    const body = await readBody(req);
    const run = {
      score: body.score,
      timeSurvived: body.timeSurvived,
      kills: body.kills,
      maxMultiplier: body.maxMultiplier,
      mode: boardMode(body),
      gameMode: bodyGameMode(body),
    };
    const err = validateRun(run);
    if (err) return json(res, 422, { error: err });
    store.withTransaction(() => {
      store.insertRun(null, {
        ...run,
        platform: cleanPlatform(body.platform),
        deviceHash: bodyDeviceHash(body),
        runIndex: bodyRunIndex(body),
        ruleset: bodyRuleset(body),
        mutator: bodyMutator(body),
        odHot: bodyOdCount(body.odHot),
        odFires: bodyOdCount(body.odFires),
        ranked: body.ranked === false ? 0 : null,
      });
    });
    json(res, 200, { ok: true });
  },

  "GET /api/leaderboard/world": (req, res, user, url) => {
    const country = url.searchParams.get("country")?.toUpperCase() || null;
    if (country && !/^[A-Z]{2}$/.test(country)) return json(res, 400, { error: "invalid country" });
    const mode = url.searchParams.get("mode") ?? "desktop";
    if (!MODES.includes(mode)) return json(res, 400, { error: "invalid mode" });
    const gameMode = queryGameMode(url);
    if (!gameMode) return json(res, 400, { error: "invalid game mode" });
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 50)));
    const entries = sanitizeEntries(store.leaderboard({ country, mode, gameMode, limit }));
    const me =
      user && store.getUserBest(user.id, mode, gameMode)
        ? {
            rank: store.rankOf(user.id, { country, mode, gameMode }),
            best: store.getUserBest(user.id, mode, gameMode),
            inScope: !country || user.country === country,
          }
        : null;
    json(res, 200, { entries, me: me?.inScope ? me : null });
  },

  // Daily Patrol: best daily-run score per pilot for today's patrol date.
  // The board resets naturally when the date rolls over. mode=all merges
  // every device into one ranking (the daily-only lobby's inline board);
  // per-device mode still powers the /fullgame Leaderboard screen's tabs.
  "GET /api/leaderboard/daily": (req, res, user, url) => {
    const mode = url.searchParams.get("mode") ?? "desktop";
    const dailyDate = patrolToday();
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 50)));
    if (mode === "all") {
      const entries = sanitizeEntries(
        withLadder(dailyLeaderboardCombinedWithBots({ dailyDate, limit }), dailyDate),
      );
      const me = user ? dailyRankCombinedWithBots(user.id, dailyDate) : null;
      return json(res, 200, { date: dailyDate, entries, me });
    }
    if (!MODES.includes(mode)) return json(res, 400, { error: "invalid mode" });
    const entries = sanitizeEntries(withLadder(store.leaderboard({ mode, dailyDate, limit })));
    const myBest = user ? store.getUserDailyBest(user.id, mode, dailyDate) : 0;
    const me = myBest
      ? { rank: store.rankOf(user.id, { mode, dailyDate }), best: myBest }
      : null;
    json(res, 200, { date: dailyDate, entries, me });
  },

  // Patrol history calendar: one pilot's own completed-run record over a
  // bounded date range (a month at a time from the client). Signed-in only,
  // since a signed-out pilot's history lives entirely on their device (see
  // src/dailyHistory.ts for why the server can't help there anyway).
  "GET /api/me/daily-history": (req, res, user, url) => {
    if (!user) return json(res, 401, { error: "not signed in" });
    const from = url.searchParams.get("from") ?? "";
    const to = url.searchParams.get("to") ?? "";
    if (!isValidUtcDateStr(from) || !isValidUtcDateStr(to) || from > to)
      return json(res, 400, { error: "invalid date range" });
    // cap the span so a forged query can't force a full-table scan. Both
    // strings are already confirmed valid calendar dates above, so
    // Date.parse() here can't return NaN.
    const spanDays = (Date.parse(to) - Date.parse(from)) / 86_400_000;
    if (spanDays > 62) return json(res, 400, { error: "range too wide (max 62 days)" });
    // the client can't know the future, so clamp instead of rejecting it:
    // the current month's range naturally runs past today
    const clampedTo = to > patrolToday() ? patrolToday() : to;
    json(res, 200, { entries: store.dailyHistoryForUser(user.id, { from, to: clampedTo }) });
  },

  // Mutator names for the native Patrol Calendar. Free/premium stop at today.
  // Admin may look 14 days ahead (same horizon as web Crew Rehearsal).
  "GET /api/patrol-mutators": (req, res, user, url) => {
    const from = url.searchParams.get("from") ?? "";
    const to = url.searchParams.get("to") ?? "";
    const today = patrolToday();
    const t = userTier(user);
    const range = clampMutatorRange({ from, to, today, admin: t.admin });
    if (range.error) return json(res, 400, { error: range.error });
    if (range.empty) return json(res, 200, { entries: [], today, horizon: t.admin ? 14 : 0 });
    const schedule = loadMutatorSchedule();
    const entries = [];
    for (let d = range.from; d <= range.to; ) {
      const rows = publishedMutatorRows(d, schedule[d] ?? []);
      entries.push({
        date: d,
        name: rows[0]?.name ?? "CLASSIC",
        subline: rows[0]?.subline ?? "",
        names: rows.map((r) => r.name),
      });
      const [y, m, day] = d.split("-").map(Number);
      d = new Date(Date.UTC(y, m - 1, day + 1)).toISOString().slice(0, 10);
    }
    json(res, 200, { entries, today, horizon: t.admin ? 14 : 0 });
  },

  "POST /api/arenas": async (req, res, user) => {
    if (!user) return json(res, 401, { error: "not signed in" });
    if (!rateLimit(`arena:${user.id}`, 5)) return json(res, 429, { error: "slow down" });
    const { name } = await readBody(req);
    if (typeof name !== "string" || name.trim().length < 3 || name.trim().length > 30)
      return json(res, 400, { error: "arena name must be 3-30 characters" });
    let code = arenaCode();
    while (store.getArenaByCode(code)) code = arenaCode();
    const arena = store.createArena(user.id, name.trim(), code);
    json(res, 200, { arena: { code: arena.code, name: arena.name } });
  },

  "POST /api/arenas/join": async (req, res, user) => {
    if (!user) return json(res, 401, { error: "not signed in" });
    const { code } = await readBody(req);
    if (typeof code !== "string") return json(res, 400, { error: "missing code" });
    const arena = store.getArenaByCode(code.trim());
    if (!arena) return json(res, 404, { error: "no arena with that code" });
    store.joinArena(arena.id, user.id);
    json(res, 200, { arena: { code: arena.code, name: arena.name } });
  },

  "GET /api/arenas": (req, res, user) => {
    if (!user) return json(res, 401, { error: "not signed in" });
    json(res, 200, { arenas: store.userArenas(user.id) });
  },

  // --- friends ---

  "GET /api/friends": (req, res, user) => {
    if (!user) return json(res, 401, { error: "not signed in" });
    const { incoming, outgoing } = store.friendRequests(user.id);
    json(res, 200, {
      friends: sanitizeEntries(store.friendsOf(user.id)),
      incoming: sanitizeEntries(incoming),
      outgoing: sanitizeEntries(outgoing),
    });
  },

  "POST /api/friends/request": async (req, res, user) => {
    if (!user) return json(res, 401, { error: "not signed in" });
    if (!rateLimit(`friendreq:${user.id}`, 10)) return json(res, 429, { error: "slow down" });
    const { callsign } = await readBody(req);
    if (typeof callsign !== "string") return json(res, 400, { error: "missing callsign" });
    const target = store.getUserByCallsign(callsign.trim());
    if (!target || (target.id !== user.id && isNicknameBlocked(target.callsign)))
      return json(res, 404, { error: "no pilot with that callsign" });
    if (target.id === user.id) return json(res, 400, { error: "that's you, pilot" });

    const existing = store.getFriendship(user.id, target.id);
    if (existing?.status === "accepted") return json(res, 409, { error: "already wingmates" });
    if (existing?.requester_id === user.id) return json(res, 409, { error: "request already sent" });
    if (existing) {
      // they already asked us — treat the request as an accept
      store.acceptFriend(user.id, target.id);
      return json(res, 200, { status: "accepted" });
    }
    store.requestFriend(user.id, target.id);
    json(res, 200, { status: "pending" });
  },

  "POST /api/friends/accept": async (req, res, user) => {
    if (!user) return json(res, 401, { error: "not signed in" });
    const { callsign } = await readBody(req);
    const target = typeof callsign === "string" ? store.getUserByCallsign(callsign.trim()) : null;
    if (!target || !store.acceptFriend(user.id, target.id))
      return json(res, 404, { error: "no pending request from that pilot" });
    json(res, 200, { ok: true });
  },

  // Decline an incoming request, cancel an outgoing one, or unfriend.
  "POST /api/friends/remove": async (req, res, user) => {
    if (!user) return json(res, 401, { error: "not signed in" });
    const { callsign } = await readBody(req);
    const target = typeof callsign === "string" ? store.getUserByCallsign(callsign.trim()) : null;
    if (!target) return json(res, 404, { error: "pilot not found" });
    store.removeFriend(user.id, target.id);
    json(res, 200, { ok: true });
  },

  "GET /api/friends/leaderboard": (req, res, user, url) => {
    if (!user) return json(res, 401, { error: "not signed in" });
    const date = url.searchParams.get("date") ?? "";
    if (date) {
      if (!isValidUtcDateStr(date)) return json(res, 400, { error: "invalid date" });
      const today = patrolToday();
      const t = userTier(user);
      if (date > today && !t.admin) return json(res, 403, { error: "Crew rehearsal only", code: "CREW_REQUIRED" });
      return json(res, 200, {
        date,
        entries: sanitizeEntries(store.friendsDailyBoard(user.id, date)),
        me: null,
      });
    }
    const mode = url.searchParams.get("mode") ?? "desktop";
    if (!MODES.includes(mode)) return json(res, 400, { error: "invalid mode" });
    const gameMode = queryGameMode(url);
    if (!gameMode) return json(res, 400, { error: "invalid game mode" });
    json(res, 200, { entries: sanitizeEntries(store.friendsLeaderboard(user.id, mode, gameMode)), me: null });
  },

  "GET /api/friends/activity": (req, res, user) => {
    if (!user) return json(res, 401, { error: "not signed in" });
    json(res, 200, { activity: sanitizeEntries(store.friendActivity(user.id, 20)) });
  },

  "POST /api/clip-inbox": async (req, res, user) => {
    // Operator backfill: same Bearer as /admin, not a player session.
    if (isAdmin(req)) {
      if (!rateLimit("clip-inbox:admin", 8)) {
        return json(res, 429, { error: "too many uploads, try again in a minute" });
      }
      const callsign = process.env.CLIP_INBOX_CALLSIGN || "luciux";
      return handleClipInboxUpload(req, res, { callsign });
    }
    if (!user) return json(res, 401, { error: "not signed in" });
    if (!rateLimit(`clip-inbox:${user.id}`, 8)) {
      return json(res, 429, { error: "too many uploads, try again in a minute" });
    }
    return handleClipInboxUpload(req, res, user);
  },

  // Player feedback (works signed-in or anonymous; email is optional so we
  // can reach back out with follow-ups / rewards).
  "POST /api/feedback": async (req, res, user) => {
    if (!rateLimit(`feedback:${clientIp(req)}`, 4)) {
      return json(res, 429, { error: "too much feedback at once, try again in a minute" });
    }
    const body = await readBody(req);
    const message = String(body.message ?? "").trim();
    if (message.length < 3) return json(res, 400, { error: "tell us a little more" });
    if (message.length > 2000) return json(res, 400, { error: "message too long (2000 chars max)" });
    const email = String(body.email ?? "").trim();
    if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email))) {
      return json(res, 400, { error: "that email doesn't look right" });
    }
    const context = String(body.context ?? "").slice(0, 500);
    store.addFeedback({
      userId: user?.id ?? null,
      callsign: user?.callsign ?? null,
      email: email || null,
      message,
      context,
    });
    // signed-in reporters earn the DEBRIEFED badge
    const newBadges = user && store.awardBadge(user.id, "debriefed") ? ["debriefed"] : [];
    json(res, 200, { ok: true, newBadges });
  },

  // --- admin (requires ORION_ADMIN_KEY) ---

  "GET /api/admin/stats": (req, res, user, url) => {
    if (!isAdmin(req)) return json(res, 404, { error: "not found" });
    const dateParam = url.searchParams.get("date");
    if (dateParam && !/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
      return json(res, 400, { error: "invalid date" });
    }
    // `day` is the date-selector slice (defaults to today, PT); everything
    // else here is the existing all-time / rolling dashboard, unchanged.
    const day = store.adminStatsForDay(dateParam || undefined);
    if (dateParam && !day) return json(res, 400, { error: "invalid date" });
    if (day) {
      day.board = adminDayBoard(day.date);
      const todayDate = store.ptDateBounds().dateStr;
      day.previous = adminPreviousDay(day.date, {
        sameTimeUntilMs: day.date === todayDate ? Date.now() : undefined,
      });
      day.windows = adminDayWindows(day.date, Date.now());
      if (day.windows.patrol.state === "legacy") {
        day.firstScore = null;
      } else {
        const { start, end } = day.windows.patrol;
        const first = store.firstDailyScore(day.date, start, end);
        day.firstScore = {
          ...first,
          firstLabel: first.firstAt == null ? null : formatVancouver(first.firstAt),
          liveLabel: first.liveAt == null ? null : formatVancouver(first.liveAt),
        };
      }
    }
    if (day) {
      // Daily scores whose ruleset differs from what the server resolves for
      // that date. NULL = old bundle, counted as a mismatch (and shown apart).
      try {
        const need = flags.requiredGen(day.date);
        const m = store.rulesetHealthForDay(day.date, flags.serverRulesetFor(day.date), need);
        day.rulesetMismatch = m.mismatch;
        day.rulesetLegacy = m.legacy;
        day.staleBundle = m.stale;
        day.requiredGen = need;
        // Overlay day: how many scores say they flew the overlay entry vs the
        // legacy pick (reporting only, see store.mutatorMixForDay).
        const overlayId = loadMutatorSchedule()[day.date]?.[0]?.overlayId;
        day.overlayMix =
          typeof overlayId === "string"
            ? { id: overlayId, on: flags.overlayEntryOn(day.date, overlayId), ...store.mutatorMixForDay(day.date, overlayId) }
            : null;
        day.emergencyOff = flags.emergencyOffOn(day.date);
        const oc = ordersContext(day.date);
        day.orders = oc
          ? { on: true, picks: oc.picks.map((p) => ({ id: p.id, tier: p.tier, target: p.target })), ...store.ordersDayStats(day.date) }
          : { on: false };
      } catch {
        day.rulesetMismatch = null;
        day.staleBundle = null;
      }
    }
    if (day) {
      try {
        day.challenge = {
          on: challenge.challengeSwitch(
            flags.resolveFlag("ui.challenge", day.date, flags.rowsForKey("ui.challenge")),
          ).on,
          patrolNumber: challenge.patrolNumberFor(day.date),
          ...store.challengeDaySummary(day.date),
        };
      } catch {
        day.challenge = null;
      }
    }
    json(res, 200, { ...store.adminStats(), day });
  },

  // --- switch registry admin (Bearer ORION_ADMIN_KEY; 404 otherwise) ---

  "GET /api/admin/flags": (req, res) => {
    if (!isAdmin(req)) return json(res, 404, { error: "not found" });
    if (!rateLimit("flags:admin", 20)) return json(res, 429, { error: "slow down" });
    json(res, 200, flags.adminFlagsView(patrolToday()));
  },

  "POST /api/admin/flags": async (req, res) => {
    if (!isAdmin(req)) return json(res, 404, { error: "not found" });
    if (!rateLimit("flags:admin", 20)) return json(res, 429, { error: "slow down" });
    const body = await readBody(req);
    try {
      const row = flags.addFlagVersion({ ...body, actor: "admin" }, patrolToday());
      flags.invalidateFlagsCache();
      invalidateConfigCache();
      json(res, 200, { ok: true, row });
    } catch (e) {
      json(res, 400, { error: e?.message ?? "bad request" });
    }
  },

  "POST /api/admin/creator-preview": async (req, res) => {
    if (!isAdmin(req)) return json(res, 404, { error: "not found" });
    if (!rateLimit("flags:admin", 20)) return json(res, 429, { error: "slow down" });
    const body = await readBody(req);
    try {
      if (body.disarm === true) {
        flags.disarmCreatorPreview("admin");
        return json(res, 200, { ok: true, creatorPreview: null });
      }
      const armed = flags.armCreatorPreview({
        flags: body.flags,
        hours: body.hours,
        note: body.note,
        actor: "admin",
      });
      json(res, 200, { ok: true, creatorPreview: { flags: armed.flags, expiresAt: armed.expiresAt } });
    } catch (e) {
      json(res, 400, { error: e?.message ?? "bad request" });
    }
  },

  "GET /api/admin/feedback": (req, res) => {
    if (!isAdmin(req)) return json(res, 404, { error: "not found" });
    json(res, 200, { feedback: store.listFeedback(200) });
  },

  "GET /admin": (req, res) => {
    res.writeHead(200, {
      "Content-Type": "text/html",
      // the dashboard is a single inline-script page that only talks to /api
      "Content-Security-Policy":
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
        "connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; " +
        "frame-ancestors 'none'",
    });
    res.end(ADMIN_PAGE);
  },
};

// GET /api/players/:callsign: public pilot profile (stats + badges).
// When the viewer is signed in, includes their friendship with this pilot.
function playerProfile(req, res, user, callsign) {
  if (!rateLimit(`player:${clientIp(req)}`, 30)) return json(res, 429, { error: "slow down" });
  const target = store.getUserByCallsign(callsign);
  if (!target) return json(res, 404, { error: "pilot not found" });
  // A masked (blocked legacy) callsign cannot be looked up by its original
  // text, or the mask would be defeated by typing the name into the URL.
  // The owner still resolves their own record.
  if (user?.id !== target.id && isNicknameBlocked(target.callsign))
    return json(res, 404, { error: "pilot not found" });
  const career = store.userCareer(target.id);

  let friendship = null;
  if (user && user.id !== target.id) {
    const f = store.getFriendship(user.id, target.id);
    friendship = !f
      ? "none"
      : f.status === "accepted"
        ? "friends"
        : f.requester_id === user.id
          ? "outgoing"
          : "incoming";
  }

  // Classic keeps the legacy best/rank shape; Iron Rain rides alongside and
  // is only included once the pilot has actually flown it.
  const ironBest = {
    desktop: store.getUserBest(target.id, "desktop", "ironrain"),
    touch: store.getUserBest(target.id, "touch", "ironrain"),
    tilt: store.getUserBest(target.id, "tilt", "ironrain"),
  };
  const hasIronRain = ironBest.desktop > 0 || ironBest.touch > 0 || ironBest.tilt > 0;

  json(res, 200, {
    callsign: sanitizeCallsignForDisplay(target.callsign),
    country: target.country,
    joinedAt: target.created_at,
    best: {
      desktop: store.getUserBest(target.id, "desktop"),
      touch: store.getUserBest(target.id, "touch"),
      tilt: store.getUserBest(target.id, "tilt"),
    },
    rank: {
      desktop: store.rankOf(target.id, { mode: "desktop" }),
      touch: store.rankOf(target.id, { mode: "touch" }),
      tilt: store.rankOf(target.id, { mode: "tilt" }),
    },
    ironRain: hasIronRain
      ? {
          best: ironBest,
          rank: {
            desktop: store.rankOf(target.id, { mode: "desktop", gameMode: "ironrain" }),
            touch: store.rankOf(target.id, { mode: "touch", gameMode: "ironrain" }),
            tilt: store.rankOf(target.id, { mode: "tilt", gameMode: "ironrain" }),
          },
        }
      : null,
    runs: career.runs,
    totalKills: career.totalKills,
    totalTime: career.totalTime,
    bestTime: career.bestTime,
    // single-run career bests (locked-badge progress display)
    bestKills: career.bestKills,
    bestScore: career.bestScore,
    bestMultiplier: career.bestMultiplier,
    history: store.scoreHistory(target.id, 40),
    badges: store.userBadges(target.id),
    friendship,
    ...(ordersContext(patrolToday())
      ? { ladder: { tier: ordersLib.tierForMerit(store.meritForUser(target.id)) } }
      : {}),
  });
}

// GET /api/arenas/:code/leaderboard (dynamic segment, handled separately)
function arenaLeaderboard(req, res, user, code, url) {
  if (!user) return json(res, 401, { error: "not signed in" });
  const arena = store.getArenaByCode(code);
  if (!arena) return json(res, 404, { error: "arena not found" });
  if (!store.isArenaMember(arena.id, user.id)) return json(res, 403, { error: "not a member" });
  const mode = url.searchParams.get("mode") ?? "desktop";
  if (!MODES.includes(mode)) return json(res, 400, { error: "invalid mode" });
  const gameMode = queryGameMode(url);
  if (!gameMode) return json(res, 400, { error: "invalid game mode" });
  const entries = sanitizeEntries(store.leaderboard({ arenaId: arena.id, mode, gameMode, limit: 100 }));
  const me = store.getUserBest(user.id, mode, gameMode)
    ? {
        rank: store.rankOf(user.id, { arenaId: arena.id, mode, gameMode }),
        best: store.getUserBest(user.id, mode, gameMode),
      }
    : null;
  json(res, 200, { arena: { code: arena.code, name: arena.name }, entries, me });
}

// --- admin dashboard (self-contained HTML; data via /api/admin/*) ---

const ADMIN_PAGE = fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "admin.html"),
  "utf8",
);

// --- server ---

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  // baseline security headers on every response
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  applyCors(req, res);
  if (isCorsPreflight(req)) {
    res.writeHead(204);
    res.end();
    return;
  }
  try {
    if (req.method === "POST" && url.pathname === "/api/billing/webhook") {
      if (!billingConfigured() || !process.env.STRIPE_WEBHOOK_SECRET) {
        return json(res, 503, { error: "webhook not configured" });
      }
      const sig = req.headers["stripe-signature"];
      if (!sig) return json(res, 400, { error: "missing stripe-signature" });
      const raw = await readRawBody(req);
      let event;
      try {
        event = verifyWebhookSignature(raw, sig);
      } catch (e) {
        return json(res, 400, { error: e?.message ?? "invalid signature" });
      }
      const stripe = getStripe();
      await applyStripeWebhookEvent(event, { store, stripe });
      if (event?.type === "checkout.session.completed") {
        try {
          store.addBillingEvent("checkout_completed", patrolToday());
        } catch {
          // counter must never change webhook 200
        }
      }
      return json(res, 200, { received: true });
    }
    const arenaLb = /^\/api\/arenas\/([A-Za-z0-9]+)\/leaderboard$/.exec(url.pathname);
    if (req.method === "GET" && arenaLb) {
      return arenaLeaderboard(req, res, authUser(req), arenaLb[1], url);
    }
    const player = /^\/api\/players\/([^/]+)$/.exec(url.pathname);
    if (req.method === "GET" && player) {
      return playerProfile(req, res, authUser(req), decodeURIComponent(player[1]));
    }
    const chResolve = /^\/api\/challenge\/([^/]+)$/.exec(url.pathname);
    if (req.method === "GET" && chResolve) {
      const r = challenge.handleResolve({
        ...challengeDeps(),
        rawCode: chResolve[1],
        viewer: authUser(req),
        ip: clientIp(req),
      });
      return json(res, r.status, r.json);
    }
    const chEvent = /^\/api\/challenge\/([^/]+)\/event$/.exec(url.pathname);
    if (req.method === "POST" && chEvent) {
      const ac = anticheatState();
      const dayCapPerCodeEvent = ac.on
        ? (typeof ac.params.challengeEventCapPerIpDay === "number"
            ? ac.params.challengeEventCapPerIpDay
            : 20)
        : null;
      const r = challenge.handleEvent({
        ...challengeDeps(),
        rawCode: chEvent[1],
        body: await readBody(req),
        ip: clientIp(req),
        dayCapPerCodeEvent,
      });
      return json(res, r.status, r.json);
    }
    const chPage = /^\/c\/([0-9A-Za-z]{7})\/?$/.exec(url.pathname);
    if (chPage && SERVE_DIST && isStaticMethod(req.method)) {
      return serveChallengePage(req, res, chPage[1]);
    }
    const handler = routes[`${req.method} ${url.pathname}`];
    if (handler) return await handler(req, res, authUser(req), url);
    if (await handleClipInboxPublic(req, res, url)) return;
    if (await handleClipCutsPublic(req, res, url)) return;
    if (!url.pathname.startsWith("/api/") && SERVE_DIST && isStaticMethod(req.method)) {
      return serveStatic(req, res, url.pathname, DIST);
    }
    json(res, 404, { error: "not found" });
  } catch (e) {
    if (!res.writableEnded && !res.destroyed) {
      const status = typeof e?.status === "number" ? e.status : 400;
      if (status === 413) {
        const body = Buffer.from(JSON.stringify({ error: e?.message ?? "body too large" }), "utf8");
        res.writeHead(413, {
          "Content-Type": "application/json",
          "Content-Length": body.length,
          Connection: "close",
        });
        res.end(body, () => {
          req.destroy();
        });
      } else {
        json(res, status, { error: e?.message ?? "bad request" });
      }
    }
  }
});

// Expired sessions, run-token nonces, score receipts, and daily attempt ledger rows are
// swept on boot and once a day (Apple deletion privacy compliance + table hygiene).
function runDailyPurge() {
  store.purgeExpiredSessions();
  store.purgeExpiredRunTokenNonces();
  store.purgeExpiredScoreReceipts();
  store.purgeExpiredDailyAttemptLedger();
}
runDailyPurge();
setInterval(runDailyPurge, 24 * 3600 * 1000).unref();

server.listen(PORT, () => {
  console.log(`Orion server on http://localhost:${PORT}`);
  console.log(`  clerk sign-in:  ${clerkEnabled() ? "enabled" : "disabled (set CLERK_PUBLISHABLE_KEY + CLERK_SECRET_KEY)"}`);
  console.log(`  google sign-in: ${GOOGLE_CLIENT_ID ? "enabled" : "disabled (set GOOGLE_CLIENT_ID)"}`);
  console.log(`  static dist:    ${SERVE_DIST ? "serving" : "off (set ORION_SERVE_DIST=1)"}`);
  console.log(`  stripe billing: ${billingConfigured() ? "enabled" : "disabled (STRIPE_* env)"}`);
});
