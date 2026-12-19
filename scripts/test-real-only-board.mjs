/**
 * `board.realOnly`: the date-bound switch that keeps filler bots off the Daily
 * board. Off = legacy / bots.v2 unchanged; on = board, rank and nearest target
 * agree on real pilots only, for that patrol date and later, never earlier.
 * Part 1 calls the board module, part 2 reads the same day over HTTP.
 * Run: node scripts/test-real-only-board.mjs
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "orion-real-only-"));
process.env.ORION_DB = path.join(tmp, "orion.db");

const store = await import("../server/db.mjs");
const flags = await import("../server/flags.mjs");
const { allDailyBotsForDate, dailyBotCount } = await import("../server/dailyBots.mjs");
const { dailyLeaderboardCombinedWithBots, dailyRankCombinedWithBots, nextAboveCombinedDailyWithBots } = await import(
  "../server/dailyBoard.mjs"
);
const { patrolDateStr, patrolDayStartMs } = await import("../server/patrolDate.mjs");

let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` - ${detail}` : ""}`);
  if (!ok) failures++;
}

const addDays = (d, n) => {
  const [y, m, dd] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10);
};
const endOf = (d) => patrolDayStartMs(d) + 86_399_000;
const board = (dailyDate, limit = 100, nowMs = endOf(dailyDate)) =>
  dailyLeaderboardCombinedWithBots({ dailyDate, limit, nowMs });
const fly = (userId, dailyDate, score, createdAt) =>
  store.db
    .prepare(
      `INSERT INTO scores (user_id, score, time_survived, kills, max_multiplier, mode, game_mode, daily_date, created_at)
       VALUES (?, ?, 60, 10, 2, 'desktop', 'classic', ?, ?)`,
    )
    .run(userId, score, dailyDate, createdAt);
const setFlag = (key, effectiveFrom, enabled, asOf, note = "test") =>
  flags.addFlagVersion({ key, effectiveFrom, enabled, params: {}, note, actor: "test" }, asOf);

// ---------- 1. Board module ----------

const BEFORE = "2026-10-04";
const DAY = "2026-10-05";
const EMPTY = "2026-10-06";
const SOLO = "2026-10-07";
const BIG = "2026-10-08";

const ace = store.createUser({ callsign: "RealAce" });
const tieEarly = store.createUser({ callsign: "TieEarly" });
const tieLate = store.createUser({ callsign: "TieLate" });
const low = store.createUser({ callsign: "RealLow" });
for (const d of [BEFORE, DAY]) {
  fly(ace.id, d, 5_000, 1000);
  fly(tieLate.id, d, 2_000, 3000);
  fly(tieEarly.id, d, 2_000, 2000);
  fly(low.id, d, 1_000, 4000);
}
fly(low.id, SOLO, 1_000, 5000);

const snapshot = (d) =>
  JSON.stringify([board(d), dailyRankCombinedWithBots(low.id, d, endOf(d)), nextAboveCombinedDailyWithBots(low.id, d, endOf(d))]);

// off: every bot of the day is on the board and counted, exactly as before
const offBefore = snapshot(BEFORE);
for (const d of [BEFORE, DAY]) {
  const bots = allDailyBotsForDate(d);
  const b = board(d);
  check(`off, ${d}: board is 4 real rows + every filler`, b.length === 4 + dailyBotCount(d) && b.filter((e) => e.virtual).length === bots.length, String(b.length));
  check(`off, ${d}: rank counts fillers above`, dailyRankCombinedWithBots(low.id, d, endOf(d))?.rank === 4 + bots.filter((x) => x.best > 1_000).length);
}
check("off: an empty day still shows fillers", board(EMPTY).length === dailyBotCount(EMPTY));
const scoresBefore = store.db.prepare(`SELECT COUNT(*) AS n, SUM(score) AS s FROM scores`).get();

// bots.v2 alone still drives the fillers; realOnly wins when both are on
setFlag("bots.v2", DAY, true, BEFORE);
const v2 = flags.resolveFlag("bots.v2", DAY, flags.rowsForKey("bots.v2"));
check(
  "off with bots.v2 on: fillers are the v2 set",
  JSON.stringify(board(DAY).filter((e) => e.virtual).map((e) => e.callsign).sort()) ===
    JSON.stringify(allDailyBotsForDate(DAY, v2).map((b) => b.callsign).sort()),
);

// the board for DAY is warm in the cache at this same nowMs: turning the switch on must show at once
setFlag("board.realOnly", DAY, true, BEFORE);
const on = board(DAY);
check("on: a warm cached board is not served after the switch", on.length === 4 && on.every((e) => e.virtual === false), `rows=${on.length}`);
check("on: real order kept, ties by earliest run", on.map((e) => e.callsign).join() === "RealAce,TieEarly,TieLate,RealLow", on.map((e) => e.callsign).join());
for (const [i, u] of [ace, tieEarly, tieLate, low].entries()) {
  const r = dailyRankCombinedWithBots(u.id, DAY, endOf(DAY));
  check(`on: ${u.callsign} rank matches the board row`, r?.rank === i + 1 && on[i].userId === u.id, `rank=${r?.rank}`);
}
const next = (u, d = DAY) => nextAboveCombinedDailyWithBots(u.id, d, endOf(d));
check("on: nearest target is a real pilot strictly above", next(low)?.score === 2_000 && /^Tie/.test(next(low).callsign), JSON.stringify(next(low)));
check("on: a tied pilot chases the next higher score, not the tie", next(tieLate)?.callsign === "RealAce" && next(tieEarly)?.callsign === "RealAce");
check("on: the leader has no target, never itself", next(ace) === null);

// empty and solo boards
check("on: empty day is an empty board, no rank, no target", board(EMPTY).length === 0 && dailyRankCombinedWithBots(low.id, EMPTY, endOf(EMPTY)) === null && next(low, EMPTY) === null);
check("on: solo day is one row, rank 1, no target", board(SOLO).length === 1 && dailyRankCombinedWithBots(low.id, SOLO, endOf(SOLO))?.rank === 1 && next(low, SOLO) === null);

// earlier dates
check("on: the day before is byte-identical (board, rank, target)", snapshot(BEFORE) === offBefore);

// rank past the 100-row board
const big = [];
store.withTransaction(() => {
  for (let i = 0; i < 130; i++) {
    const u = store.createUser({ callsign: `Big_${String(i).padStart(3, "0")}` });
    fly(u.id, BIG, 200_000 - i * 100, 10_000 + i);
    big.push(u);
  }
});
check("on: board is capped at 100 real rows", board(BIG).length === 100 && board(BIG).every((e) => !e.virtual));
check("on: rank 130 is exact beyond the board", dailyRankCombinedWithBots(big[129].id, BIG, endOf(BIG))?.rank === 130);
check("on: rank 130 chases rank 129", next(big[129], BIG)?.callsign === "Big_128", JSON.stringify(next(big[129], BIG)));

// emergency off on DAY
let refused = false;
try {
  setFlag("board.realOnly", DAY, true, DAY);
} catch {
  refused = true;
}
check("turning it ON the same day is refused", refused);
refused = false;
try {
  setFlag("board.realOnly", DAY, false, DAY, "");
} catch {
  refused = true;
}
check("emergency off without a reason is refused", refused);
const em = setFlag("board.realOnly", DAY, false, DAY, "rollback");
check("emergency off today: fillers are back on the next read", em.emergency === true && board(DAY).length === 4 + dailyBotCount(DAY), `rows=${board(DAY).length}`);
check("emergency off keeps it off on later days", board(EMPTY).length === dailyBotCount(EMPTY));
check("the day before never moved", snapshot(BEFORE) === offBefore);

const afterScores = store.db.prepare(`SELECT COUNT(*) AS n, SUM(score) AS s FROM scores WHERE daily_date != ?`).get(BIG);
check("the switch wrote or changed no score row", afterScores.n === scoresBefore.n && afterScores.s === scoresBefore.s);
const def = flags.loadRegistry().flags["board.realOnly"];
check("registry: default off, no params, description warns about the same-day rollback", def.default.enabled === false && Object.keys(def.default.params).length === 0 && /WARNING: Emergency off today/.test(def.description));
check("it never enters the ruleset", flags.serverRulesetFor(DAY) === "base");

// ---------- 2. HTTP: public board, submit response and admin day report ----------

const today = patrolDateStr();
const yesterday = addDays(today, -1);
setFlag("board.realOnly", today, true, yesterday);
fly(ace.id, today, 5_000, Date.now() - 2000);
fly(ace.id, yesterday, 5_000, Date.now() - 86_400_000);
store.createSession(low.id, "t".repeat(48));
store.db.close();

const port = await new Promise((resolve, reject) => {
  const s = net.createServer();
  s.on("error", reject);
  s.listen(0, "127.0.0.1", () => {
    const p = s.address().port;
    s.close(() => resolve(p));
  });
});
const ADMIN_KEY = "real-only-test-key";
const child = spawn(process.execPath, [path.join(here, "..", "server", "index.mjs")], {
  env: { ...process.env, PORT: String(port), ORION_ADMIN_KEY: ADMIN_KEY, ORION_FLAGS_SAME_DAY: "" },
  stdio: ["ignore", "pipe", "pipe"],
});
try {
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("server start timeout")), 8000);
    child.stdout.on("data", (c) => {
      if (String(c).includes("Orion server on")) {
        clearTimeout(t);
        resolve();
      }
    });
    child.on("exit", (code) => reject(new Error(`server exited ${code}`)));
  });
  const call = async (method, url, { token, body } = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };
  const sub = await call("POST", "/api/scores", {
    token: "t".repeat(48),
    body: { score: 100, timeSurvived: 30, kills: 5, maxMultiplier: 2, mode: "desktop", platform: "desktop", daily: true },
  });
  check("HTTP submit: real-only rank and target", sub.status === 200 && sub.body.dailyRank === 2 && sub.body.nextAbove?.callsign === "RealAce", JSON.stringify(sub.body));
  const pub = await call("GET", "/api/leaderboard/daily?mode=all&limit=200", { token: "t".repeat(48) });
  check("HTTP board: two real rows, no virtual flag, me matches", pub.body.date === today && pub.body.entries.length === 2 && pub.body.entries.every((e) => !("virtual" in e)) && pub.body.me?.rank === 2, JSON.stringify(pub.body));
  const adm = await call("GET", `/api/admin/stats?date=${today}`, { token: ADMIN_KEY });
  check("HTTP admin today: 2 real, 0 fillers", adm.body.day?.board.realPilots === 2 && adm.body.day.board.fillerBots === 0, JSON.stringify(adm.body.day?.board));
  const admPrev = await call("GET", `/api/admin/stats?date=${yesterday}`, { token: ADMIN_KEY });
  check("HTTP admin yesterday: fillers still there", admPrev.body.day?.board.fillerBots === dailyBotCount(yesterday), String(admPrev.body.day?.board.fillerBots));
  const sw = await call("GET", "/api/admin/flags", { token: ADMIN_KEY });
  check("HTTP admin switches: visible and ON today", sw.body.flags["board.realOnly"]?.kind === "gameplay" && sw.body.flags["board.realOnly"].today.enabled === true);
} catch (e) {
  check("HTTP run completed", false, String(e?.stack ?? e));
} finally {
  const gone = new Promise((resolve) => (child.exitCode === null ? child.once("exit", resolve) : resolve()));
  child.kill();
  await gone;
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
