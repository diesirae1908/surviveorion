/**
 * Admin day report: the Vancouver day and the Los Angeles patrol day as two
 * windows with their own state, the first real Classic score of a patrol, runs
 * of 30s+ that went hot, and what /admin prints for them. Real server over HTTP
 * on a temporary database with synthetic rows, its clock driven from here.
 * Run: node scripts/test-admin-report.mjs
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "orion-admin-report-"));
const dbPath = path.join(tmp, "orion.db");
const ADMIN = crypto.randomBytes(16).toString("hex");
const HOUR = 3600_000;
const DAY = 24 * HOUR;

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `: ${JSON.stringify(detail)}`}`);
  if (!ok) failures++;
};

// Winter dates: Los Angeles is UTC-8. Vancouver is UTC-7 all year since 2026, as
// long as this Node ships that timezone data; with older data there is no gap.
const patrolStart = (d) => Date.parse(`${d}T08:00:00Z`);
const vanHour = Number(
  new Intl.DateTimeFormat("en-US", { timeZone: "America/Vancouver", hour: "2-digit", hourCycle: "h23" }).format(patrolStart("2026-12-18")),
);
const GAP = vanHour * HOUR;
const deviceStart = (d) => patrolStart(d) - GAP;
console.log(`Vancouver is ${vanHour}h ahead of Los Angeles in December 2026 (tz data ${process.versions.tz})`);

const D = "2026-12-18";
const PREV = "2026-12-17";
const MISSING = "2026-12-03"; // only runs without the overdrive counter
const ZERO = "2026-12-04"; // counter known, never hot
const OUTSIDE = "2026-12-05"; // rehearsal and archive rows, nothing live
const AT_OPEN = "2026-12-06"; // one row on the first ms
const AT_CLOSE = "2026-12-07"; // one row on the last ms
const ARCHIVE = "2026-12-08"; // archive flights only
const EMPTY = "2026-12-09";

const clockFile = path.join(tmp, "clock.mjs");
fs.writeFileSync(
  clockFile,
  `const Real = Date; let now = ${patrolStart(D) + 12 * HOUR};
globalThis.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } };
process.on("message", (m) => { now = m.now; process.send({ ok: m.now }); });
process.channel?.unref();`,
);
const port = await new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, "127.0.0.1", () => {
    const p = s.address().port;
    s.close(() => resolve(p));
  });
});
const child = spawn(process.execPath, ["--import", pathToFileURL(clockFile).href, path.join(root, "server", "index.mjs")], {
  env: { ...process.env, ORION_DB: dbPath, PORT: String(port), ORION_ADMIN_KEY: ADMIN, ORION_CF_ORIGIN_SECRET: "" },
  stdio: ["ignore", "pipe", "pipe", "ipc"],
});
let log = "";
child.stderr.on("data", (c) => (log += c));

const at = (ms) =>
  new Promise((resolve) => {
    child.once("message", resolve);
    child.send({ now: ms });
  });
async function report(date, key = ADMIN) {
  const res = await fetch(`http://127.0.0.1:${port}/api/admin/stats${date ? `?date=${date}` : ""}`, {
    headers: key ? { Authorization: `Bearer ${key}` } : {},
  });
  return { status: res.status, day: (await res.json()).day };
}

/** The page's own script, run against a stub document: returns what renderDay writes. */
function loadPage() {
  const html = fs.readFileSync(path.join(root, "server", "admin.html"), "utf8");
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  const els = {};
  const document = { getElementById: (id) => (els[id] ??= { style: {}, addEventListener() {} }) };
  const renderDay = new Function("document", "localStorage", `${script}\nreturn renderDay;`)(document, { getItem: () => null });
  return (day) => {
    renderDay(day);
    return els["day-body"].innerHTML;
  };
}
/** Value printed in the metric whose label starts with `label` (undefined = not on the page). */
const metric = (html, label) => {
  for (const m of html.matchAll(/<div class="metric"><div class="metric-top"><div class="v">(.*?)<\/div>(.*?)<\/div><div class="k">(.*?)<\/div>/g)) {
    if (m[3].startsWith(label)) return { value: m[1], delta: m[2], label: m[3] };
  }
  return undefined;
};

try {
  await new Promise((resolve, reject) => {
    child.stdout.on("data", (c) => String(c).includes("Orion server on") && resolve());
    child.on("exit", (code) => reject(new Error(`server exited ${code}: ${log}`)));
  });

  // ---------- synthetic rows ----------
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA busy_timeout = 5000; BEGIN");
  const addUser = db.prepare(`INSERT INTO users (callsign, callsign_lower, created_at) VALUES (?, ?, 1)`);
  const user = (name) => Number(addUser.run(name, name.toLowerCase()).lastInsertRowid);
  const addScore = db.prepare(
    `INSERT INTO scores (user_id, score, time_survived, kills, max_multiplier, mode, game_mode, daily_date, created_at)
     VALUES (?, ?, 60, 10, 2, 'desktop', ?, ?, ?)`,
  );
  const score = (u, points, day, when, gameMode = "classic") => addScore.run(u, points, gameMode, day, when);
  const addRun = db.prepare(
    `INSERT INTO runs (score, time_survived, kills, max_multiplier, od_hot, created_at) VALUES (1, ?, 0, 1, ?, ?)`,
  );
  const addDevice = db.prepare(`INSERT INTO devices (device_hash, first_seen, last_seen) VALUES (?, ?, ?)`);

  const early = user("EarlyLow");
  // D: the first live row is a low score its pilot beat later, on a board of 120 better pilots.
  const open = patrolStart(D);
  score(early, 9_000, D, open + 1_000, "ironrain"); // other mode
  score(early, 9_000, null, open + 1_000); // not a Daily
  score(early, 9_000, PREV, open + 2_000); // archive flight of the day before
  score(early, 10, D, open + 60_000);
  score(early, 20, D, open + 2 * HOUR);
  for (let i = 0; i < 120; i++) score(user(`Pilot${i}`), 1_000 + i, D, open + 3 * HOUR + i);
  score(early, 5, OUTSIDE, patrolStart(OUTSIDE) - 1);
  score(early, 5, OUTSIDE, patrolStart(OUTSIDE) + DAY);
  score(early, 5, AT_OPEN, patrolStart(AT_OPEN));
  score(early, 5, AT_CLOSE, patrolStart(AT_CLOSE) + DAY - 1);
  score(early, 5, ARCHIVE, patrolStart(ARCHIVE) + 5 * DAY);
  score(early, 500, ARCHIVE, patrolStart(ARCHIVE) + 3 * DAY);

  const dayOpen = deviceStart(D);
  addRun.run(30, 1, dayOpen); // both limits inclusive
  addRun.run(95, 4, dayOpen + DAY - 1);
  addRun.run(45, 0, dayOpen + HOUR); // known, never hot
  addRun.run(60, null, dayOpen + HOUR); // missing
  addRun.run(29.99, 3, dayOpen + HOUR); // too short
  addRun.run(10, null, dayOpen + HOUR); // too short
  addRun.run(99, 9, dayOpen - 1); // the day before
  addRun.run(99, 9, dayOpen + DAY); // the day after
  addRun.run(40, null, deviceStart(MISSING) + HOUR);
  addRun.run(40, 0, deviceStart(ZERO) + HOUR);

  // D1 cohort of D: two devices that never came back. No D7 cohort.
  for (const h of ["a", "b"]) addDevice.run(h, deviceStart(PREV) + HOUR, deviceStart(PREV) + HOUR);
  db.exec("COMMIT");

  // ---------- windows ----------
  const states = async (date) => {
    const { windows } = (await report(date)).day;
    return `${windows.device.state}/${windows.patrol.state}`;
  };
  await at(dayOpen + 12 * HOUR);
  const { day: mid } = await report(D);
  check("device window is the Vancouver day", mid.windows.device.start === dayOpen && mid.windows.device.end === dayOpen + DAY, mid.windows);
  check("patrol window is the Los Angeles day", mid.windows.patrol.start === open && mid.windows.patrol.end === open + DAY, mid.windows);
  check("report carries the server clock", mid.windows.now === dayOpen + 12 * HOUR, mid.windows);
  check("both windows are partial at midday", (await states(D)) === "partial/partial");
  if (GAP) {
    check("patrol bounds are labelled in Vancouver time", /^Dec 18, 1:00\sAM$/.test(mid.windows.patrol.startLabel) && /^Dec 19, 1:00\sAM$/.test(mid.windows.patrol.endLabel), mid.windows.patrol);
    await at(dayOpen);
    check("winter hour, first ms: the new day is partial, its patrol is not open", (await states(D)) === "partial/upcoming", await states(D));
    check("winter hour: the day before is closed, its patrol is still live", (await states(PREV)) === "closed/partial", await states(PREV));
    check("winter hour: the default day is the Vancouver one", (await report()).day.date === D);
    await at(open - 1);
    check("last ms of the winter hour keeps both states", (await states(D)) === "partial/upcoming" && (await states(PREV)) === "closed/partial");
  } else {
    check("December 2026 requires updated Vancouver timezone data", false, process.versions.tz);
  }
  await at(dayOpen - 1);
  check("one ms before the day nothing has started", (await states(D)) === "upcoming/upcoming");
  await at(open);
  check("first ms of the patrol opens it and closes the previous one", (await states(D)) === "partial/partial" && (await states(PREV)) === "closed/closed");
  await at(open + DAY);
  check("both closed at the end of the patrol", (await states(D)) === "closed/closed");
  const summer = (await report("2026-09-10")).day.windows;
  check("summer: both windows are the same instants", summer.device.start === summer.patrol.start && summer.device.end === summer.patrol.end, summer);
  const spring = (await report("2027-03-14")).day.windows.patrol;
  check("spring patrol lasts 23 hours", spring.end - spring.start === 23 * HOUR, spring);
  const fall = (await report("2026-11-01")).day.windows.patrol;
  check("clock-change day: the patrol is 25 hours", fall.end - fall.start === 25 * HOUR, fall);

  // ---------- first real score ----------
  const first = async (date) => (await report(date)).day.firstScore;
  const fD = await first(D);
  check("first live score is the early low one, off the board and beaten later", fD.liveAt === open + 60_000 && fD.firstAt === fD.liveAt && fD.live === 122, fD);
  check("that pilot is not on the truncated board", !(await report(D)).day.board.entries.some((e) => e.callsign === "EarlyLow"));
  check("first score carries totals and times only", Object.keys(fD).sort().join() === "after,before,firstAt,firstLabel,live,liveAt,liveLabel,total", Object.keys(fD));
  const fOut = await first(OUTSIDE);
  check("one ms early and the closing ms are outside the live patrol", fOut.liveAt === null && fOut.liveLabel === null && fOut.before === 1 && fOut.after === 1 && fOut.live === 0, fOut);
  check("the opening ms is live", (await first(AT_OPEN)).liveAt === patrolStart(AT_OPEN));
  check("the last ms is live", (await first(AT_CLOSE)).liveAt === patrolStart(AT_CLOSE) + DAY - 1);
  const fArc = await first(ARCHIVE);
  check("archive only: no live score, first later submission kept", fArc.liveAt === null && fArc.after === 2 && fArc.firstAt === patrolStart(ARCHIVE) + 3 * DAY, fArc);
  const fNone = await first(EMPTY);
  check("no row: zero and nulls, fillers ignored", fNone.total === 0 && fNone.firstAt === null && fNone.liveAt === null && fNone.before === 0 && fNone.after === 0, fNone);

  // ---------- 30s+ hot runs ----------
  const hot = async (date) => (await report(date)).day.runs.hot30;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  check("30s inclusive, day bounds exact, missing apart", same(await hot(D), { hot: 2, known: 3, missing: 1 }), await hot(D));
  check("only missing data", same(await hot(MISSING), { hot: 0, known: 0, missing: 1 }), await hot(MISSING));
  check("known zero", same(await hot(ZERO), { hot: 0, known: 1, missing: 0 }), await hot(ZERO));
  check("no runs at all", same(await hot(EMPTY), { hot: 0, known: 0, missing: 0 }), await hot(EMPTY));

  // ---------- unchanged parts ----------
  await at(dayOpen + 12 * HOUR + 7 * 60_000);
  const { day: now } = await report(D);
  check("same-time cutoff still snaps to 15 minutes", now.previous.sameTime === true && /^12:00\sPM PT$/.test(now.previous.throughLabel), now.previous);
  check("previous day payload is unchanged", Object.keys(now.previous).join() === "date,sameTime,throughLabel,traffic,users,runs,board,gameLength,score,combat", Object.keys(now.previous));
  check("no key, no report", (await report(D, null)).status === 404 && (await report(D, "wrong")).status === 404);
  const source = fs.readFileSync(path.join(root, "server", "db.mjs"), "utf8");
  const sql = source.match(/export function firstDailyScore[\s\S]*?`([\s\S]*?)`/)[1];
  const plan = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(1, 2, 1, 2, D).map((r) => r.detail).join(" | ");
  check("first score reads one day of a covering index", /^SEARCH scores USING COVERING INDEX idx_scores_daily_board \(daily_date=\? AND game_mode=\?\)$/.test(plan), plan);
  db.close();

  // ---------- what /admin prints ----------
  const page = loadPage();
  const html = page(now);
  check("page: partial day says so, with eligible counts", metric(html, "D1 return so far (2 eligible)")?.value === "0%" && metric(html, "D7 return so far (0 eligible)")?.value === "n/a", [metric(html, "D1"), metric(html, "D7")]);
  check("page: retention shows no change against a payload without it", ["Returning devices", "New devices", "D1", "D7"].every((k) => metric(html, k)?.delta === ""));
  check("page: other numbers keep their change", metric(html, "Run records")?.delta.includes("delta"));
  check("page: hot runs show count, denominator and missing", metric(html, "Run records of 30s+ that went hot")?.value === "2 of 3 (67%)" && metric(html, "Run records of 30s+ with no overdrive data")?.value === "1", metric(html, "Run records of 30s+"));
  check("page: guest saves are counted as records", html.includes("same flight twice"));
  check("page: partial board is never compared with signed-in players", metric(html, "Real scores")?.delta === "");
  check("page: two labelled windows", html.includes("Visits and runs: Vancouver day") && html.includes("Board: Los Angeles patrol day") && html.includes("Partial, still counting") && html.includes("Live, still open"));
  check("page: first score time", metric(html, "First real score")?.value === now.firstScore.liveLabel);
  if (GAP) {
    await at(dayOpen + 60_000);
    const newDay = page((await report(D)).day);
    const oldDay = page((await report(PREV)).day);
    check("page, winter hour: states differ on each date", newDay.includes("Partial, still counting") && newDay.includes("Not open yet") && oldDay.includes("Closed, full day") && oldDay.includes("Live, still open"));
  }
  await at(open + 2 * DAY);
  const closed = page((await report(D)).day);
  check("page: a closed day drops 'so far'", metric(closed, "D1 return (2 eligible)")?.value === "0%" && !closed.includes("so far"));
  check("page: closed boards still compare", metric(closed, "Real scores")?.delta.includes("delta"));
  const arc = page((await report(ARCHIVE)).day);
  check("page: archive only is not a live first score", metric(arc, "First real score")?.value === "None" && metric(arc, "Scores filed after")?.value === "2" && metric(arc, "Scores filed after").label.includes("first Dec 11"), metric(arc, "Scores filed after"));
  const out = page((await report(OUTSIDE)).day);
  check("page: only the earliest group is dated", metric(out, "Scores filed before").label.includes(`, first ${GAP ? "Dec 5" : "Dec 4"}`) && !metric(out, "Scores filed after").label.includes(", first"));
  const none = page((await report(EMPTY)).day);
  check("page: an empty closed patrol says None, no data says n/a", metric(none, "First real score")?.value === "None" && metric(none, "Run records of 30s+ that went hot")?.value === "n/a" && !none.includes("Scores filed"));
  check("page: missing only is n/a, known zero is 0%", metric(page((await report(MISSING)).day), "Run records of 30s+ that")?.value === "n/a" && metric(page((await report(ZERO)).day), "Run records of 30s+ that")?.value === "0 of 1 (0%)");
  for (const date of ["2026-07-01", "2026-08-26", "2026-08-27"]) {
    const legacy = (await report(date)).day;
    check("UTC and transition dates omit live timing " + date, legacy.firstScore === null && legacy.windows.patrol.state === "legacy" && metric(page(legacy), "First real score")?.value === "n/a");
  }
  check("first complete Pacific date has a report", (await report("2026-08-28")).day.firstScore?.total === 0);
  await at(dayOpen - 1);
  const upcoming = (await report(D)).day;
  check("future day returns are unavailable even for eligible devices", upcoming.retention.d1Eligible === 2 && metric(page(upcoming), "D1 return")?.value === "-" && metric(page(upcoming), "D7 return")?.value === "-");
  const future = page((await report("2026-12-25")).day);
  check("page: an unopened patrol says None yet", metric(future, "First real score")?.value === "None yet");

  // A page newer than the server: no new field, no retention.
  const { windows, firstScore, retention, ...old } = structuredClone(now);
  delete old.runs.hot30;
  const oldHtml = page(old);
  check("page: an older payload renders dashes, not zeros", ["D1 return", "D7 return", "Returning devices", "First real score", "Run records of 30s+ that"].every((k) => metric(oldHtml, k)?.value === "-"));
  check("page: nothing undefined or NaN on any of them", [html, closed, arc, out, none, future, oldHtml].every((h) => !/undefined|NaN|null/.test(h)));
} catch (e) {
  failures++;
  console.error(e);
} finally {
  if (child.exitCode === null) {
    const gone = new Promise((resolve) => child.once("exit", resolve));
    child.kill();
    await gone;
  }
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
