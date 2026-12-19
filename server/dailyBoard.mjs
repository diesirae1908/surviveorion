// Combined Daily Patrol board: real SQLite rows + virtual bots merged at read
// time. Used by the daily leaderboard endpoint and daily rank/gap-to-goal.

import {
  dailyLeaderboardCombined,
  dailyRankCombined,
  getDbDataVersion,
  getScoresWriteGen,
  getUserCombinedDailyBest,
  nextAboveCombinedDaily,
} from "./db.mjs";
import { botsV2CacheTag, visibleDailyBots } from "./dailyBots.mjs";
import { resolveFlag, rowsForKey } from "./flags.mjs";

const BOARD_CACHE_TTL_MS = 5_000;
const BOARD_CACHE_MAX = 14;
const boardCache = new Map();

/**
 * The one place that decides which virtual rows a patrol date shows. Board,
 * rank and nearest target all read it, so they can never disagree. With
 * `board.realOnly` ON for the date there are none, whatever `bots.v2` says.
 * `tag` is the board cache key part: a switch change shows on the next read.
 */
function virtualRowsPolicy(dailyDate, botsV2Override) {
  if (resolveFlag("board.realOnly", dailyDate, rowsForKey("board.realOnly"))?.enabled === true) {
    return { tag: "realOnly", visible: () => [] };
  }
  const botsV2 =
    botsV2Override !== undefined ? botsV2Override : resolveFlag("bots.v2", dailyDate, rowsForKey("bots.v2"));
  return { tag: botsV2CacheTag(botsV2), visible: (nowMs) => visibleDailyBots(dailyDate, nowMs, botsV2) };
}

/** Drop cached merged board for one patrol date (or all dates if omitted). */
export function invalidateDailyBoard(dailyDate) {
  if (dailyDate) boardCache.delete(dailyDate);
  else boardCache.clear();
}

function mergeDailyEntries(realEntries, bots) {
  const merged = [
    ...realEntries.map((e) => ({ ...e, virtual: false, _submitAt: 0 })),
    ...bots,
  ];
  merged.sort((a, b) => {
    if (b.best !== a.best) return b.best - a.best;
    if (!!a.virtual !== !!b.virtual) return a.virtual ? 1 : -1;
    if (!a.virtual) {
      const ca = a._createdAt ?? 0;
      const cb = b._createdAt ?? 0;
      if (ca !== cb) return ca - cb;
      if (typeof a.userId === "number" && typeof b.userId === "number" && a.userId !== b.userId) {
        return a.userId - b.userId;
      }
    } else if (a._submitAt !== b._submitAt) {
      return a._submitAt - b._submitAt;
    }
    return a.callsign < b.callsign ? -1 : a.callsign > b.callsign ? 1 : 0;
  });
  return merged.map(({ _submitAt, _createdAt, virtual, ...rest }) => ({ ...rest, virtual: !!virtual }));
}

/**
 * Combined daily board with virtual bots (mode=all / TODAY'S BOARD).
 * Cached per date with a 5s TTL, invalidated immediately on any daily score
 * write (in-process write gen, explicit invalidateDailyBoard, or external
 * SQLite data_version bump).
 */
export function dailyLeaderboardCombinedWithBots({
  dailyDate,
  limit = 100,
  nowMs = Date.now(),
  botsV2 = undefined,
}) {
  const fetchLimit = Math.max(limit, 100);
  const writeGen = getScoresWriteGen();
  const dataVersion = getDbDataVersion();
  const policy = virtualRowsPolicy(dailyDate, botsV2);
  const cached = boardCache.get(dailyDate);
  if (
    cached &&
    cached.writeGen === writeGen &&
    cached.dataVersion === dataVersion &&
    cached.policyTag === policy.tag &&
    cached.fetchLimit >= fetchLimit &&
    Math.abs(nowMs - cached.nowMs) < BOARD_CACHE_TTL_MS
  ) {
    return cached.entries.slice(0, limit);
  }
  const real = dailyLeaderboardCombined({ dailyDate, limit: fetchLimit });
  const entries = mergeDailyEntries(real, policy.visible(nowMs));
  if (boardCache.size >= BOARD_CACHE_MAX && !boardCache.has(dailyDate)) {
    const oldest = boardCache.keys().next().value;
    boardCache.delete(oldest);
  }
  boardCache.set(dailyDate, { nowMs, fetchLimit, writeGen, dataVersion, policyTag: policy.tag, entries });
  return entries.slice(0, limit);
}

/**
 * Viewer rank on the merged board (real pilots only; null if no daily run).
 * Computed via fast covering-index SQL count + visible bots strictly above
 * `myBest` so rank stays exact past 1,000+ real pilots with no board slice.
 */
export function dailyRankCombinedWithBots(userId, dailyDate, nowMs = Date.now(), botsV2 = undefined) {
  const me = dailyRankCombined(userId, dailyDate);
  if (!me) return null;
  let botsAhead = 0;
  for (const b of virtualRowsPolicy(dailyDate, botsV2).visible(nowMs)) {
    if (b.best > me.best) botsAhead++;
  }
  return { rank: me.rank + botsAhead, best: me.best, mode: me.mode };
}

/**
 * Nearest pilot above on the merged board (bots count; wingmates stay DB-only).
 * Uses a single covering-index SQL lookup for real pilots + O(bots) scan of
 * cached visible bots, avoiding full-board materialization.
 */
export function nextAboveCombinedDailyWithBots(
  userId,
  dailyDate,
  nowMs = Date.now(),
  knownBest = null,
  botsV2 = undefined,
) {
  const myBest = knownBest ?? getUserCombinedDailyBest(userId, dailyDate);
  if (!myBest) return null;
  const realAbove = nextAboveCombinedDaily(userId, dailyDate, myBest);
  let botAbove = null;
  for (const b of virtualRowsPolicy(dailyDate, botsV2).visible(nowMs)) {
    if (b.best <= myBest) continue;
    if (!botAbove || b.best < botAbove.best) botAbove = b;
  }
  if (!realAbove && !botAbove) return null;
  if (!realAbove) return { callsign: botAbove.callsign, score: botAbove.best };
  if (!botAbove) return { callsign: realAbove.callsign, score: realAbove.score };
  // Real pilots sort ahead of bots on an exact score tie (same as mergeDailyEntries).
  return realAbove.score <= botAbove.best
    ? { callsign: realAbove.callsign, score: realAbove.score }
    : { callsign: botAbove.callsign, score: botAbove.best };
}
