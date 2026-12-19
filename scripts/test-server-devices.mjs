/**
 * Privacy-safe device retention (OR-21): hashed UUID, visit_days, d1 cohort,
 * first vs later run medians. In-memory SQLite, same pattern as
 * test-server-daily-history.mjs.
 * Run: node scripts/test-server-devices.mjs
 */
import { readFileSync } from "node:fs";

process.env.ORION_DB = ":memory:";

const {
  db,
  hashDeviceId,
  addVisit,
  insertRun,
  getDevice,
  upsertDevice,
  adminStatsForDay,
  ptDateBounds,
} = await import("../server/db.mjs");

let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` - ${detail}` : ""}`);
  if (!ok) failures++;
}

const ID_A = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee1";
const ID_B = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee2";
const ID_C = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee3";
const ID_D = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee4";
const HASH_A = hashDeviceId(ID_A);
const HASH_B = hashDeviceId(ID_B);
const HASH_C = hashDeviceId(ID_C);
const HASH_D = hashDeviceId(ID_D);

const today = "2026-09-27";
const yesterday = "2026-09-26";
const weekAgo = "2026-09-20";
const todayBounds = ptDateBounds(today);
const yBounds = ptDateBounds(yesterday);
const wBounds = ptDateBounds(weekAgo);
const tMid = todayBounds.start + 12 * 3600 * 1000;
const yMid = yBounds.start + 12 * 3600 * 1000;
const wMid = wBounds.start + 12 * 3600 * 1000;

// --- hashing ---

check("hashDeviceId is 16 hex chars", /^[0-9a-f]{16}$/.test(HASH_A), `hash=${HASH_A}`);
check("hashDeviceId is not the raw UUID", HASH_A !== ID_A && !ID_A.includes(HASH_A));
check("missing deviceId hashes to null", hashDeviceId(undefined) == null && hashDeviceId(null) == null);
check("garbage deviceId hashes to null", hashDeviceId("not-a-uuid") == null);
check("IP-like strings are rejected", hashDeviceId("1.2.3.4") == null);

// --- visit_days ---

addVisit({ ipHash: "aaaa", deviceHash: HASH_A, at: yMid });
let row = getDevice(HASH_A);
check("first visit creates a device", !!row, `row=${JSON.stringify(row)}`);
check("first visit sets visit_days to 1", row?.visitDays === 1, `visitDays=${row?.visitDays}`);
check("first_seen and last_seen match the visit", row?.firstSeen === yMid && row?.lastSeen === yMid);

addVisit({ ipHash: "aaaa", deviceHash: HASH_A, at: yMid + 3600 * 1000 });
row = getDevice(HASH_A);
check(
  "second visit same PT day does not bump visit_days",
  row?.visitDays === 1,
  `visitDays=${row?.visitDays}`,
);
check("same-day visit updates last_seen", row?.lastSeen === yMid + 3600 * 1000);
check("same-day visit keeps first_seen", row?.firstSeen === yMid);

addVisit({ ipHash: "aaaa", deviceHash: HASH_A, at: tMid });
row = getDevice(HASH_A);
check("next PT day bumps visit_days", row?.visitDays === 2, `visitDays=${row?.visitDays}`);
check("next-day visit updates last_seen", row?.lastSeen === tMid);

// --- missing deviceId (old web clients, iOS 1.0) ---

const beforeDevices = db.prepare(`SELECT COUNT(*) AS c FROM devices`).get().c;
addVisit({ ipHash: "bbbb", path: "daily", at: tMid });
insertRun(null, {
  score: 100,
  timeSurvived: 20,
  kills: 1,
  maxMultiplier: 1,
  mode: "desktop",
  gameMode: "classic",
  platform: "desktop",
  at: tMid,
});
const afterDevices = db.prepare(`SELECT COUNT(*) AS c FROM devices`).get().c;
const anonRun = db.prepare(`SELECT device_hash AS h, run_index AS i, score FROM runs ORDER BY id DESC LIMIT 1`).get();
check("visit without deviceId does not create a device", afterDevices === beforeDevices);
check("run without deviceId stores null hash and null run_index", anonRun?.h == null && anonRun?.i == null);
check("run without deviceId still stores the score", anonRun?.score === 100);

const storedRaw = db
  .prepare(
    `SELECT COUNT(*) AS c FROM visits WHERE ip_hash = ? OR device_hash = ?
     UNION ALL SELECT COUNT(*) AS c FROM runs WHERE device_hash = ?
     UNION ALL SELECT COUNT(*) AS c FROM devices WHERE device_hash = ?`,
  )
  .all(ID_A, ID_A, ID_A, ID_A)
  .reduce((s, r) => s + r.c, 0);
check("raw device UUID is never stored", storedRaw === 0, `hits=${storedRaw}`);

// --- d1 / d7 cohort on three synthetic devices ---
// A: first seen yesterday, returned today (already above).
// B: first seen yesterday, did not return.
// C: first seen today (new).
// D: first seen 7 days ago, returned today (d7).

addVisit({ ipHash: "b", deviceHash: HASH_B, at: yMid });
addVisit({ ipHash: "c", deviceHash: HASH_C, at: tMid });
addVisit({ ipHash: "d", deviceHash: HASH_D, at: wMid });
addVisit({ ipHash: "d", deviceHash: HASH_D, at: tMid });

const day = adminStatsForDay(today);
check("newDevices counts first-seen today (C)", day.retention.newDevices === 1, `new=${day.retention.newDevices}`);
check(
  "returningDevices counts A and D (first seen before today, active today)",
  day.retention.returningDevices === 2,
  `returning=${day.retention.returningDevices}`,
);
check(
  "d1Return is 1/2 (A returned, B did not; C is not in the yesterday cohort)",
  day.retention.d1Return === 0.5,
  `d1=${day.retention.d1Return}`,
);
check(
  "d7Return is 1 (D first seen 7 days ago and visited today)",
  day.retention.d7Return === 1,
  `d7=${day.retention.d7Return}`,
);

// --- first vs later run medians (run_index 0 vs > 0); NULL index excluded ---

insertRun(null, {
  score: 10,
  timeSurvived: 10,
  kills: 0,
  maxMultiplier: 1,
  mode: "desktop",
  gameMode: "classic",
  platform: "desktop",
  deviceHash: HASH_C,
  runIndex: 0,
  at: tMid,
});
insertRun(null, {
  score: 20,
  timeSurvived: 30,
  kills: 0,
  maxMultiplier: 1,
  mode: "desktop",
  gameMode: "classic",
  platform: "desktop",
  deviceHash: HASH_C,
  runIndex: 0,
  at: tMid + 1,
});
insertRun(null, {
  score: 50,
  timeSurvived: 80,
  kills: 0,
  maxMultiplier: 1,
  mode: "desktop",
  gameMode: "classic",
  platform: "desktop",
  deviceHash: HASH_A,
  runIndex: 2,
  at: tMid + 2,
});
insertRun(null, {
  score: 60,
  timeSurvived: 120,
  kills: 0,
  maxMultiplier: 1,
  mode: "desktop",
  gameMode: "classic",
  platform: "desktop",
  deviceHash: HASH_A,
  runIndex: 3,
  at: tMid + 3,
});
// NULL run_index already inserted above (time 20); must not pull first/later medians.

const day2 = adminStatsForDay(today);
check(
  "firstRunMedian uses run_index 0 only (10 and 30 → 10)",
  day2.gameLength.firstRunMedian === 10,
  `first=${day2.gameLength.firstRunMedian}`,
);
check(
  "laterRunMedian uses run_index > 0 only (80 and 120 → 80)",
  day2.gameLength.laterRunMedian === 80,
  `later=${day2.gameLength.laterRunMedian}`,
);

// --- empty / other-day slice still returns the new keys ---

const empty = adminStatsForDay("2026-08-01");
check("empty day still has retention keys at zero", empty.retention.returningDevices === 0 && empty.retention.newDevices === 0 && empty.retention.d1Return === 0 && empty.retention.d7Return === 0);
check("empty day first/later medians are 0", empty.gameLength.firstRunMedian === 0 && empty.gameLength.laterRunMedian === 0);

// --- historical days stay true after later visits ---
// Cohort day 0 = 2026-10-10. Every lookup below runs after all visits are stored,
// so devices.last_seen already points past the day being read.

const hist = (n) => hashDeviceId(`bbbbbbbb-bbbb-4ccc-8ddd-${String(n).padStart(12, "0")}`);
const dateOf = (offset) => new Date(Date.UTC(2026, 9, 10 + offset)).toISOString().slice(0, 10);
const dayAt = (offset, ms = 12 * 3600 * 1000) => ptDateBounds(dateOf(offset)).start + ms;
const seen = (n, at) => addVisit({ ipHash: `h${n}`, deviceHash: hist(n), at });
const ran = (n, at) =>
  insertRun(null, {
    score: 1,
    timeSurvived: 5,
    kills: 0,
    maxMultiplier: 1,
    platform: "desktop",
    deviceHash: hist(n),
    runIndex: 0,
    at,
  });
const retention = (offset, opts) => adminStatsForDay(dateOf(offset), opts).retention;

// 1: visits on days 0, 1, 3, 7 and 8, twice on each, plus a run on day 7.
for (const d of [0, 1, 3, 7, 8]) {
  seen(1, dayAt(d));
  seen(1, dayAt(d) + 3600 * 1000);
}
ran(1, dayAt(7) + 1);
// 2: day 0 only.
seen(2, dayAt(0));
// 3: last ms of day 0, then the first ms of day 1 (midnight splits the days).
seen(3, dayAt(1, 0) - 1);
seen(3, dayAt(1, 0));
// 4: visit on day 0, then only a run on day 7 (tab left open: no new visit beacon).
seen(4, dayAt(0));
ran(4, dayAt(7));

const r0 = retention(0);
check("day 0: four new devices, none returning", r0.newDevices === 4 && r0.returningDevices === 0, JSON.stringify(r0));
const r1 = retention(1);
check("day 1: D1 is 2/4 after later visits (devices 1 and 3)", r1.d1Return === 0.5 && r1.d1Eligible === 4, JSON.stringify(r1));
check("day 1: duplicate visits count once", r1.returningDevices === 2, JSON.stringify(r1));
const r3 = retention(3);
check("day 3: one returning device, no cohort in either window", r3.returningDevices === 1 && r3.d1Eligible === 0 && r3.d7Eligible === 0, JSON.stringify(r3));
const r7 = retention(7);
check("day 7: D7 is 2/4 (1 by visit and run, 4 by run only)", r7.d7Return === 0.5 && r7.d7Eligible === 4 && r7.returningDevices === 2, JSON.stringify(r7));
const r8 = retention(8);
check("day 8: returning, but the day 0 cohort is outside both windows", r8.returningDevices === 1 && r8.d1Eligible === 0 && r8.d7Eligible === 0, JSON.stringify(r8));

// The admin "same time" comparison cuts the day short with untilMs (exclusive).
check("untilMs at midnight counts nobody yet", retention(1, { untilMs: dayAt(1, 0) }).returningDevices === 0);
check("untilMs one ms later counts the midnight visit", retention(1, { untilMs: dayAt(1, 1) }).d1Return === 0.25);

// Re-reading earlier days after yet another visit changes nothing.
seen(1, dayAt(30));
seen(2, dayAt(30));
check(
  "earlier days are unchanged by later visits",
  [[0, r0], [1, r1], [3, r3], [7, r7], [8, r8]].every(([d, r]) => JSON.stringify(retention(d)) === JSON.stringify(r)),
);

// --- no eligible devices is not the same as zero returns ---

seen(5, dayAt(40));
const zero = retention(41);
const none = retention(42);
check("cohort that did not return: rate 0 with 1 eligible", zero.d1Return === 0 && zero.d1Eligible === 1, JSON.stringify(zero));
check("no cohort: rate 0 with 0 eligible", none.d1Return === 0 && none.d1Eligible === 0, JSON.stringify(none));

const adminHtml = readFileSync(new URL("../server/admin.html", import.meta.url), "utf8");
const helpers = ["pctRate", "returnRate", "returnText"].map((n) => adminHtml.match(new RegExp(`^const ${n} = .*$`, "m"))[0]);
const { returnRate, returnText } = new Function(`${helpers.join("\n")}\nreturn { returnRate, returnText };`)();
check("admin shows 0% when eligible devices did not return", returnText(zero, "d1") === "0%" && returnRate(zero, "d1") === 0);
check("admin shows n/a, and has no rate to compare, without eligible devices", returnText(none, "d1") === "n/a" && returnRate(none, "d1") === null);
check("admin shows a dash when retention is missing", returnText(undefined, "d1") === "-");

// --- idempotent additive schema (safe to re-run at boot on prod SQLite) ---

let migrateOk = true;
try {
  db.exec(`ALTER TABLE visits ADD COLUMN device_hash TEXT`);
  migrateOk = false;
} catch {
  // duplicate column, expected on a second boot
}
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS devices (
      device_hash TEXT PRIMARY KEY,
      first_seen INTEGER NOT NULL,
      last_seen INTEGER NOT NULL,
      visit_days INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS idx_visits_device ON visits(device_hash);
    CREATE INDEX IF NOT EXISTS idx_runs_device ON runs(device_hash);
  `);
} catch {
  migrateOk = false;
}
check("second-boot CREATE TABLE/INDEX IF NOT EXISTS is a no-op", migrateOk);
check("duplicate ALTER TABLE ADD COLUMN is caught (existing DBs)", migrateOk);

upsertDevice(HASH_A, tMid);
check("upsert of an existing hash does not reset visit_days", getDevice(HASH_A)?.visitDays === 2);

console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
