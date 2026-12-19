// Account tier: free / premium / admin.
// Admin is allowlist (clip-inbox) or users.role='admin'. Admin implies Premium.

import { clipInboxAllowed } from "./clip-inbox.mjs";
import { isValidUtcDateStr } from "./dateUtils.mjs";

export const PREMIUM_PRODUCTS = new Set([
  "com.surviveorion.app.premium.monthly",
  "com.surviveorion.app.premium.yearly",
  "stripe.gold_patrol.monthly",
  "stripe.gold_patrol.yearly",
]);

export function userTier(user) {
  if (!user) {
    return { tier: "free", admin: false, premiumActive: false, clipInbox: false };
  }
  const clipInbox = clipInboxAllowed(user);
  const role = typeof user.role === "string" ? user.role.toLowerCase() : "free";
  const until = Number(user.premium_until || 0);
  const premiumUntilActive = Number.isFinite(until) && until > Date.now();
  const admin = clipInbox || role === "admin";
  const premiumActive = admin || premiumUntilActive || role === "premium";
  const tier = admin ? "admin" : premiumActive ? "premium" : "free";
  return { tier, admin, premiumActive, clipInbox };
}

/** Clamp daily.fairness rankedAttempts into [3, 10] (default 3). */
export function dailyFairnessLimit(params) {
  const raw = Number(params?.rankedAttempts);
  if (!Number.isFinite(raw)) return 3;
  return Math.min(10, Math.max(3, Math.floor(raw)));
}

/**
 * Legacy: free pilots stop at `max` filed Daily scores that day; Gold Patrol /
 * admin do not.
 * With `daily.fairness` active on today's live board (`dailyDate === today`),
 * `enforceForGold: true` caps BOTH Free and Gold at `rankedAttempts` (clamped
 * [3, 10]). Past archive dates (`dailyDate < today`) stay unlimited for Gold
 * and future rehearsal dates (`dailyDate > today`) stay unlimited for Admin.
 */
export function dailyAttemptBlocked(user, filedCount, max = 3, opts = {}) {
  const fairness = opts?.fairness;
  const fairnessLiveToday =
    !!fairness &&
    fairness.enabled !== false &&
    typeof opts.dailyDate === "string" &&
    typeof opts.today === "string" &&
    opts.dailyDate === opts.today;
  if (fairnessLiveToday) {
    const params = fairness.params ?? fairness;
    const limit = dailyFairnessLimit(params);
    if (!Number.isFinite(filedCount) || filedCount < limit) return false;
    if (params.enforceForGold === true) return true;
    return !userTier(user).premiumActive;
  }
  if (!Number.isFinite(filedCount) || filedCount < max) return false;
  return !userTier(user).premiumActive;
}

/**
 * Daily score date for POST /api/scores.
 * Today always allowed for Gold Patrol / admin. Free still hits the 3-attempt cap later.
 * Past dates require premium/admin, or `lateFinish` (see lateFinishAllowed). Future dates require admin.
 */
export function resolveDailySubmit(body, user, today, { lateFinish = false } = {}) {
  if (body?.daily !== true) return { dailyDate: null };
  const raw = body.dailyDate;
  const requested =
    typeof raw === "string" && isValidUtcDateStr(raw) ? raw : today;
  const t = userTier(user);
  if (requested < today && !t.premiumActive && !lateFinish) {
    // `liveLaunch` is the client's word: it only picks the honest message, never access.
    if (body.liveLaunch === true) {
      return {
        error: {
          status: 403,
          error: "That patrol has closed. This run is not ranked.",
          code: "PATROL_EXPIRED",
        },
      };
    }
    return {
      error: {
        status: 403,
        error: "Gold Patrol required to file a past-day score.",
        code: "PREMIUM_REQUIRED",
      },
    };
  }
  if (requested > today && !t.admin) {
    return {
      error: {
        status: 403,
        error: "Crew rehearsal only",
        code: "CREW_REQUIRED",
      },
    };
  }
  return { dailyDate: requested };
}

/**
 * `daily.lateFinish`: may a run launched live just before the reset still file on its
 * own board? `token` is the verified run token of this submit (signature, device and
 * wall-clock already checked; the nonce is spent with the insert). Its `ld` claim is
 * signed at launch only for that day's live Daily, so a token from an archive flight
 * or an older client never qualifies. Only the patrol that just closed, and only while
 * the launch is younger than one ranked run plus the submit grace.
 */
export function lateFinishAllowed({ dailyDate, today, token, now, maxRankedSeconds, submitGraceSeconds }) {
  if (!token?.dh || typeof dailyDate !== "string") return false;
  if (token.ld !== dailyDate || token.d !== dailyDate) return false;
  if (dailyDate !== addCivilDays(today, -1)) return false;
  return now - token.t <= (maxRankedSeconds + submitGraceSeconds) * 1000;
}

export function addCivilDays(dateStr, days) {
  const [y, m, d] = String(dateStr).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

/** Clamp a mutator catalog range so free/premium never see future names. */
export function clampMutatorRange({ from, to, today, admin, horizon = 14 }) {
  if (!isValidUtcDateStr(from) || !isValidUtcDateStr(to) || from > to) {
    return { error: "invalid date range" };
  }
  const maxTo = admin ? addCivilDays(today, horizon) : today;
  const clampedTo = to > maxTo ? maxTo : to;
  if (from > clampedTo) return { from, to: clampedTo, empty: true };
  return { from, to: clampedTo, empty: false };
}
