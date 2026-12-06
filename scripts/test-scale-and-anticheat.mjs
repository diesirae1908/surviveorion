/**
 * Slice 1 verification: SQLite scale/concurrency, covering indexes, >1,000-pilot
 * exact combined daily rank, hot-read cache invalidation, hardened clientIp,
 * static MIME + no Accept-Ranges, per-mutator kill-rate ceiling, runToken
 * verification/replay/tokenless cap, and DELETE /api/me attempt-ledger lock.
 *
 * Run: node scripts/test-scale-and-anticheat.mjs
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "orion-s1-"));
const dbPath = path.join(tmp, "orion.db");
const distDir = path.join(tmp, "dist");
fs.mkdirSync(distDir, { recursive: true });
fs.writeFileSync(path.join(distDir, "index.html"), "<!doctype html><html><body>ok</body></html>");
fs.writeFileSync(path.join(distDir, "site.webmanifest"), '{"name":"ORION"}');
fs.writeFileSync(path.join(distDir, "orion.ttf"), Buffer.from("fake-ttf-font-data"));

process.env.ORION_DB = dbPath;

const store = await import("../server/db.mjs");
const {
  dailyLeaderboardCombinedWithBots,
  dailyRankCombinedWithBots,
  nextAboveCombinedDailyWithBots,
} = await import("../server/dailyBoard.mjs");
const { visibleDailyBots } = await import("../server/dailyBots.mjs");
const { validateRun, killRateLimit, MUTATOR_KILL_RATE_SCALES } = await import("../server/validate.mjs");
const { patrolDateStr, patrolDayStartMs } = await import("../server/patrolDate.mjs");

let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` - ${detail}` : ""}`);
  if (!ok) failures++;
}

const today = patrolDateStr();

// ---------- 1. SQLite pragmas, covering indexes, and kill-rate ceilings ----------

{
  const journal = store.db.prepare("PRAGMA journal_mode").get()?.journal_mode;
  const sync = store.db.prepare("PRAGMA synchronous").get()?.synchronous;
  const busy = store.db.prepare("PRAGMA busy_timeout").get()?.timeout;
  const cache = store.db.prepare("PRAGMA cache_size").get()?.cache_size;
  const temp = store.db.prepare("PRAGMA temp_store").get()?.temp_store;
  check(
    "SQLite pragmas set (WAL, NORMAL=1, busy_timeout=5000, cache_size=-16000, temp_store=MEMORY=2)",
    journal === "wal" && sync === 1 && busy === 5000 && cache === -16000 && temp === 2,
    JSON.stringify({ journal, sync, busy, cache, temp }),
  );

  const idxs = new Set(
    store.db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'index'`)
      .all()
      .map((r) => r.name),
  );
  const wantIdxs = [
    "idx_scores_daily_board",
    "idx_scores_user_daily",
    "idx_scores_mode_board",
    "idx_sessions_expires",
    "idx_users_created",
    "idx_run_token_nonces_expires",
    "idx_daily_attempt_ledger_expires",
  ];
  check(
    "covering indexes created and redundant idx_scores_gamemode dropped",
    wantIdxs.every((n) => idxs.has(n)) && !idxs.has("idx_scores_gamemode"),
    `missing=${wantIdxs.filter((n) => !idxs.has(n)).join(",")}`,
  );
}

// Per-mutator kill-rate ceiling (Dec 20 Sunday double: THE FLOOD + DEMOLITION DAY)
{
  check(
    "MUTATOR_KILL_RATE_SCALES covers THE FLOOD and DEMOLITION DAY",
    MUTATOR_KILL_RATE_SCALES["THE FLOOD"] > 1 && MUTATOR_KILL_RATE_SCALES["DEMOLITION DAY"] > 1,
  );
  check(
    "killRateLimit: plain day stays 20/s, Flood+Demo Sunday double reaches 30/s",
    killRateLimit(["MENAGERIE"]) === 20 && killRateLimit(["THE FLOOD", "DEMOLITION DAY"]) === 30,
    `plain=${killRateLimit(["MENAGERIE"])} double=${killRateLimit(["THE FLOOD", "DEMOLITION DAY"])}`,
  );
  const floodDemoRun = {
    score: 500_000,
    timeSurvived: 60,
    kills: 1500, // 25 kills/s
    maxMultiplier: 10,
    mode: "desktop",
    mutatorNames: ["THE FLOOD", "DEMOLITION DAY"],
  };
  check("25 kills/s passes validateRun on THE FLOOD + DEMOLITION DAY", validateRun(floodDemoRun) === null);
  check(
    "25 kills/s still rejected on a plain day (MENAGERIE)",
    validateRun({ ...floodDemoRun, mutatorNames: ["MENAGERIE"] }) === "impossible kill rate",
  );
  check(
    "31 kills/s rejected even on THE FLOOD + DEMOLITION DAY",
    validateRun({ ...floodDemoRun, kills: 1861 }) === "impossible kill rate",
  );
}

// ---------- 2. Exact combined daily rank past 1,050 real pilots ----------

{
  const BIG_DATE = "2026-09-22";
  const endOfBigDay = patrolDayStartMs(BIG_DATE) + 86_399_000;
  const totalPilots = 1055;
  const pilotIds = [];
  store.withTransaction(() => {
    const insUser = store.db.prepare(
      `INSERT INTO users (callsign, callsign_lower, country, created_at) VALUES (?, ?, 'US', ?)`,
    );
    const insScore = store.db.prepare(
      `INSERT INTO scores (user_id, score, time_survived, kills, max_multiplier, mode, game_mode, daily_date, created_at)
       VALUES (?, ?, 60, 50, 4, 'desktop', 'classic', ?, ?)`,
    );
    for (let i = 0; i < totalPilots; i++) {
      const name = `Pilot_${String(i).padStart(4, "0")}`;
      const r = insUser.run(name, name.toLowerCase(), 1_000_000 + i);
      const uid = Number(r.lastInsertRowid);
      pilotIds.push(uid);
      // Strictly increasing scores: pilot 1054 is highest, pilot 0 is lowest (score 10,000).
      const score = 10_000 + i * 100;
      insScore.run(uid, score, BIG_DATE, 1_000_000 + i);
    }
    // Add two tied pilots at score 10,000 with later timestamps to test tie-breaking.
    const tEarly = insUser.run("TieEarly", "tieearly", 2_000_000);
    const tLate = insUser.run("TieLate", "tielate", 2_000_001);
    insScore.run(Number(tEarly.lastInsertRowid), 10_000, BIG_DATE, 1_500_000);
    insScore.run(Number(tLate.lastInsertRowid), 10_000, BIG_DATE, 1_600_000);
    pilotIds.push(Number(tEarly.lastInsertRowid), Number(tLate.lastInsertRowid));
  });

  const bots = visibleDailyBots(BIG_DATE, endOfBigDay);
  const lowestUid = pilotIds[0]; // score 10,000, created_at 1_000_000
  const tieEarlyUid = pilotIds[totalPilots]; // score 10,000, created_at 1_500_000
  const tieLateUid = pilotIds[totalPilots + 1]; // score 10,000, created_at 1_600_000
  const botsAboveLowest = bots.filter((b) => b.best > 10_000).length;

  const rLowest = dailyRankCombinedWithBots(lowestUid, BIG_DATE, endOfBigDay);
  const rTieEarly = dailyRankCombinedWithBots(tieEarlyUid, BIG_DATE, endOfBigDay);
  const rTieLate = dailyRankCombinedWithBots(tieLateUid, BIG_DATE, endOfBigDay);
  const expectedLowestRank = (totalPilots - 1) + botsAboveLowest + 1;
  check(
    "exact rank past 1,050 real pilots (no 1,000-row cap corruption)",
    rLowest?.rank === expectedLowestRank && rLowest.rank > 1050,
    `got=${rLowest?.rank} expected=${expectedLowestRank} botsAbove=${botsAboveLowest}`,
  );
  check(
    "deterministic created_at tie-break at 1,050+ pilots",
    rTieEarly?.rank === expectedLowestRank + 1 && rTieLate?.rank === expectedLowestRank + 2,
    `lowest=${rLowest?.rank} early=${rTieEarly?.rank} late=${rTieLate?.rank}`,
  );

  // Pilot 0 has score 10,000; Pilot 1 has score 10,100 (unless a bot sits between 10,000 and 10,100).
  const botBetween = bots
    .filter((b) => b.best > 10_000 && b.best < 10_100)
    .sort((a, b) => a.best - b.best)[0];
  const nextUp = nextAboveCombinedDailyWithBots(lowestUid, BIG_DATE, endOfBigDay);
  check(
    "nextAboveCombinedDailyWithBots resolves accurately past 1,050 pilots",
    botBetween
      ? nextUp?.callsign === botBetween.callsign && nextUp?.score === botBetween.best
      : nextUp?.callsign === "Pilot_0001" && nextUp?.score === 10_100,
    JSON.stringify(nextUp),
  );

  // Board read with default limit stays capped and fast.
  const top50 = dailyLeaderboardCombinedWithBots({ dailyDate: BIG_DATE, limit: 50, nowMs: endOfBigDay });
  check("dailyLeaderboardCombinedWithBots returns top 50 sorted descending", top50.length === 50 && top50[0].best >= top50[49].best);
}

// ---------- 3. Daily attempt ledger 2-day prune check (DB level) ----------

{
  const now = Date.now();
  store.bumpDailyAttemptLedger("PruneTarget", "2026-09-22", now);
  const before = store.getDailyAttemptLedgerCount("prunetarget", "2026-09-22", now);
  const rawRows = store.db.prepare(`SELECT callsign_hash FROM daily_attempt_ledger`).all();
  const hasPlaintext = rawRows.some((r) => r.callsign_hash.toLowerCase().includes("prunetarget"));
  store.purgeExpiredDailyAttemptLedger(now + 2 * 24 * 3600 * 1000 + 1000);
  const after = store.getDailyAttemptLedgerCount("prunetarget", "2026-09-22", now + 2 * 24 * 3600 * 1000 + 1000);
  check(
    "daily_attempt_ledger stores SHA-256 hash only and 2-day prune removes expired rows",
    before === 1 && !hasPlaintext && after === 0,
    `before=${before} hasPlaintext=${hasPlaintext} after=${after}`,
  );
}

// Seed 50 concurrency pilots + sessions before spawning server.
const concUsers = [];
store.withTransaction(() => {
  for (let i = 0; i < 50; i++) {
    const u = store.createUser({ callsign: `ConcPilot_${i}`, country: "CA" });
    const tok = crypto.randomBytes(24).toString("hex");
    store.createSession(u.id, tok);
    concUsers.push({ id: u.id, token: tok, callsign: u.callsign });
  }
});

// Close test process DB handle cleanly before live server tests (read-only peeks open separately).
store.db.close();

// ---------- HTTP server harness ----------

const ADMIN_KEY = "s1-admin-" + crypto.randomBytes(8).toString("hex");
const RUN_SECRET = "s1-run-secret-" + crypto.randomBytes(12).toString("hex");
const CF_SECRET = "s1-cf-secret-" + crypto.randomBytes(12).toString("hex");

const freePort = () =>
  new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = s.address().port;
      s.close((err) => (err ? reject(err) : resolve(port)));
    });
    s.on("error", reject);
  });

async function startServer(extraEnv = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(root, "server", "index.mjs")], {
    env: {
      ...process.env,
      ORION_DB: dbPath,
      PORT: String(port),
      ORION_SERVE_DIST: "1",
      ORION_DIST: distDir,
      ORION_ADMIN_KEY: ADMIN_KEY,
      ORION_RUN_SECRET: "",
      ORION_CF_ORIGIN_SECRET: "",
      ...extraEnv,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderrBuf = "";
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("server start timeout")), 8000);
    let buf = "";
    child.stdout.on("data", (c) => {
      buf += c.toString();
      if (buf.includes("Orion server on")) {
        clearTimeout(t);
        resolve();
      }
    });
    child.stderr.on("data", (c) => {
      const s = c.toString();
      buf += s;
      stderrBuf += s;
    });
    child.on("exit", (code) => {
      clearTimeout(t);
      reject(new Error(`server exited ${code}: ${buf}`));
    });
  });
  const origin = `http://127.0.0.1:${port}`;
  const call = async (method, url, { body, token, admin, headers: extraHeaders } = {}) => {
    const headers = { "Content-Type": "application/json", ...extraHeaders };
    if (admin) headers.Authorization = `Bearer ${ADMIN_KEY}`;
    else if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(origin + url, {
      method,
      headers,
      body: body !== undefined && method !== "GET" && method !== "HEAD" ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, headers: res.headers, body: await res.json().catch(() => ({})) };
  };
  const raw = async (method, url, headers = {}) => {
    const res = await fetch(origin + url, { method, headers });
    return { status: res.status, headers: res.headers, text: await res.text() };
  };
  return { child, origin, call, raw, getStderr: () => stderrBuf };
}

function makeSignedRunToken(payload, secret) {
  const data = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(data).digest("base64url");
  return `${data}.${sig}`;
}

const peek = async (sql, ...args) => {
  const { DatabaseSync } = await import("node:sqlite");
  const d = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return d.prepare(sql).all(...args);
  } finally {
    d.close();
  }
};

// ---------- 4. Server without ORION_RUN_SECRET gracefully returns { token: null } ----------

let srvNoSecret;
try {
  srvNoSecret = await startServer({ ORION_RUN_SECRET: "" });
  const rt = await srvNoSecret.call("POST", "/api/run-token", { body: {} });
  check("POST /api/run-token returns { token: null } when ORION_RUN_SECRET is unset", rt.status === 200 && rt.body.token === null, JSON.stringify(rt.body));
} finally {
  srvNoSecret?.child.kill();
}

// ---------- 5. Full live server suite (concurrency, static, clientIp, anticheat, ledger) ----------

let srv;
try {
  srv = await startServer({
    ORION_RUN_SECRET: RUN_SECRET,
    ORION_CF_ORIGIN_SECRET: CF_SECRET,
  });
  const { call, raw } = srv;

  // 5a. Static MIME types (.webmanifest, .ttf) and absence of Accept-Ranges
  {
    const wm = await raw("GET", "/site.webmanifest");
    const ttf = await raw("GET", "/orion.ttf");
    const idx = await raw("GET", "/");
    check(
      ".webmanifest serves application/manifest+json with no Accept-Ranges",
      wm.status === 200 && wm.headers.get("content-type") === "application/manifest+json" && wm.headers.get("accept-ranges") === null,
      `ct=${wm.headers.get("content-type")} ar=${wm.headers.get("accept-ranges")}`,
    );
    check(
      ".ttf serves font/ttf with no Accept-Ranges",
      ttf.status === 200 && ttf.headers.get("content-type") === "font/ttf" && ttf.headers.get("accept-ranges") === null,
      `ct=${ttf.headers.get("content-type")} ar=${ttf.headers.get("accept-ranges")}`,
    );
    check("static HTML also omits Accept-Ranges", idx.status === 200 && idx.headers.get("accept-ranges") === null);
  }

  // 5b. 200 concurrent mixed requests (/api/config, /api/leaderboard/daily, /api/scores)
  // Driven via a 64-worker pool to stay inside macOS's 128-entry TCP listen backlog
  // while genuinely interleaving concurrent reads and writes against SQLite.
  {
    const jobs = [];
    for (let i = 0; i < 200; i++) {
      if (i % 3 === 0) {
        jobs.push({ kind: "config", run: () => call("GET", "/api/config") });
      } else if (i % 3 === 1) {
        jobs.push({ kind: "board", run: () => call("GET", "/api/leaderboard/daily?mode=all") });
      } else {
        const idx = Math.floor(i / 3);
        const u = concUsers[idx % concUsers.length];
        jobs.push({
          kind: "score",
          run: () =>
            call("POST", "/api/scores", {
              token: u.token,
              body: {
                score: 5000 + idx * 10,
                timeSurvived: 30,
                kills: 15,
                maxMultiplier: 3,
                mode: "desktop",
                gameMode: "classic",
                platform: "desktop",
                daily: true,
              },
            }),
        });
      }
    }
    const results = new Array(jobs.length);
    const latencies = [];
    let cursor = 0;
    const workers = Array.from({ length: 64 }, async () => {
      while (cursor < jobs.length) {
        const j = cursor++;
        const t0 = performance.now();
        const res = await jobs[j].run();
        latencies.push(performance.now() - t0);
        results[j] = { kind: jobs[j].kind, res };
      }
    });
    await Promise.all(workers);
    latencies.sort((a, b) => a - b);
    const p95 = latencies[Math.floor(latencies.length * 0.95)];
    const all200 = results.every((r) => r.res.status === 200);
    const anyBusy =
      srv.getStderr().includes("SQLITE_BUSY") ||
      results.some((r) => JSON.stringify(r.res.body).includes("SQLITE_BUSY"));
    // Daily scores skip all-time worldRank and countryRank scans.
    const scoreResults = results.filter((r) => r.kind === "score").map((r) => r.res);
    const dailySkippedAllTime = scoreResults.every(
      (r) => r.body.worldRank === null && r.body.countryRank === null && typeof r.body.dailyRank === "number",
    );
    check(
      "200 concurrent mixed requests: all 200, zero SQLITE_BUSY",
      all200 && !anyBusy,
      `ok=${results.filter((r) => r.res.status === 200).length}/200 p95=${p95.toFixed(1)}ms busy=${anyBusy}`,
    );
    check("daily POST /api/scores skips worldRank/countryRank and returns dailyRank", dailySkippedAllTime);

    // Non-daily Classic run still returns worldRank.
    const classicRes = await call("POST", "/api/scores", {
      token: concUsers[0].token,
      body: {
        score: 9000,
        timeSurvived: 35,
        kills: 20,
        maxMultiplier: 3,
        mode: "desktop",
        gameMode: "classic",
        platform: "desktop",
        daily: false,
      },
    });
    check(
      "non-daily POST /api/scores keeps worldRank and countryRank",
      classicRes.status === 200 && typeof classicRes.body.worldRank === "number" && typeof classicRes.body.countryRank === "number",
      JSON.stringify({ w: classicRes.body.worldRank, c: classicRes.body.countryRank }),
    );
  }

  // 5c. Hardened clientIp: cf-connecting-ip ignored without matching x-orion-cf-secret
  {
    const statuses = [];
    for (let i = 0; i < 32; i++) {
      const r = await call("GET", `/api/players/ConcPilot_0`, {
        headers: {
          "cf-connecting-ip": `198.51.100.${i + 1}`,
          // First half no secret, second half wrong secret: both must be ignored.
          ...(i >= 16 ? { "x-orion-cf-secret": "wrong-secret" } : {}),
        },
      });
      statuses.push(r.status);
    }
    const first429 = statuses.indexOf(429);
    check(
      "GET /api/players/:callsign rate-limited at 30/min and ignores spoofed cf-connecting-ip without matching secret",
      first429 === 30 && statuses[30] === 429 && statuses[31] === 429,
      `first429=${first429}`,
    );
    // With matching x-orion-cf-secret, cf-connecting-ip IS trusted (separate bucket -> 200).
    const trusted = await call("GET", `/api/players/ConcPilot_0`, {
      headers: {
        "cf-connecting-ip": "203.0.113.77",
        "x-orion-cf-secret": CF_SECRET,
      },
    });
    check(
      "cf-connecting-ip IS trusted when x-orion-cf-secret matches ORION_CF_ORIGIN_SECRET",
      trusted.status === 200 && trusted.body.callsign === "ConcPilot_0",
      `status=${trusted.status}`,
    );
  }

  // 5d. DELETE /api/me + recreate same callsign blocked from Attempt 4 via daily_attempt_ledger
  {
    const cfHdr = { "cf-connecting-ip": "203.0.113.88", "x-orion-cf-secret": CF_SECRET };
    const reg1 = await call("POST", "/api/auth/register", {
      headers: cfHdr,
      body: { callsign: "ResetCheater", password: "password123", country: "US" },
    });
    const runBody = {
      score: 4000,
      timeSurvived: 20,
      kills: 10,
      maxMultiplier: 2,
      mode: "desktop",
      gameMode: "classic",
      platform: "desktop",
      daily: true,
    };
    const a1 = await call("POST", "/api/scores", { token: reg1.body.token, body: runBody });
    const a2 = await call("POST", "/api/scores", { token: reg1.body.token, body: runBody });
    const a3 = await call("POST", "/api/scores", { token: reg1.body.token, body: runBody });
    const del = await call("DELETE", "/api/me", { token: reg1.body.token });
    // Recreate with different casing on the same patrol day.
    const reg2 = await call("POST", "/api/auth/register", {
      headers: cfHdr,
      body: { callsign: "resetcheater", password: "password123", country: "US" },
    });
    const a4 = await call("POST", "/api/scores", { token: reg2.body.token, body: runBody });
    check(
      "DELETE /api/me + recreate same callsign blocked on Attempt 4 (429 via daily_attempt_ledger)",
      a1.status === 200 && a2.status === 200 && a3.status === 200 && del.status === 200 && reg2.status === 200 && a4.status === 429,
      JSON.stringify([a1.status, a2.status, a3.status, del.status, reg2.status, a4.status]),
    );
  }

  // 5e. Flip anticheat switch ON -> verify /api/config cache invalidates immediately
  {
    const cfgBefore = await call("GET", "/api/config");
    const acBefore = cfgBefore.body.features?.flags?.anticheat?.versions?.length ?? -1;
    const enableAc = await call("POST", "/api/admin/flags", {
      admin: true,
      body: {
        key: "anticheat",
        enabled: true,
        effectiveFrom: today,
        params: {
          runToken: true,
          minWallClockRatio: 0.85,
          maxRankedSeconds: 1200,
          allowLegacyTokenless: true,
          tokenlessMaxScore: 250000,
          authPerMinIp: 5,
          authPerHourIp: 20,
          challengeEventCapPerIpDay: 5,
        },
        note: "enable anticheat for test",
      },
    });
    const cfgAfter = await call("GET", "/api/config");
    const acAfter = cfgAfter.body.features?.flags?.anticheat?.versions?.length ?? -1;
    check(
      "anticheat switch enabled same-day and GET /api/config cache invalidated immediately",
      enableAc.status === 200 && acBefore === 0 && acAfter === 1,
      `before=${acBefore} after=${acAfter}`,
    );
  }

  // 5f. Run-token verification, 50ms fake reject, valid elapsed verified=1, replay reject, tokenless cap
  {
    const cfHdr = { "cf-connecting-ip": "203.0.113.91", "x-orion-cf-secret": CF_SECRET };
    const reg = await call("POST", "/api/auth/register", {
      headers: cfHdr,
      body: { callsign: "TokenPilot", password: "password123", country: "US" },
    });
    const tok = reg.body.token;
    const deviceId = crypto.randomUUID();
    const otherDeviceId = crypto.randomUUID();

    // Daily > maxRankedSeconds rejected 422.
    const tooLong = await call("POST", "/api/scores", {
      token: tok,
      body: {
        score: 50_000,
        timeSurvived: 1201,
        kills: 100,
        maxMultiplier: 4,
        mode: "desktop",
        gameMode: "classic",
        platform: "desktop",
        daily: true,
      },
    });
    check("anticheat ON: daily timeSurvived > maxRankedSeconds rejected 422", tooLong.status === 422 && tooLong.body.error === "run too long", JSON.stringify(tooLong.body));

    // Mint a real runToken via POST /api/run-token and immediately submit a 60s score (~50ms elapsed) -> 422!
    const mintRes = await call("POST", "/api/run-token", {
      headers: cfHdr,
      body: { deviceId },
    });
    check("POST /api/run-token returns signed token string", mintRes.status === 200 && typeof mintRes.body.token === "string" && mintRes.body.token.includes("."));

    const fast50ms = await call("POST", "/api/scores", {
      token: tok,
      body: {
        score: 50_000,
        timeSurvived: 60,
        kills: 100,
        maxMultiplier: 4,
        mode: "desktop",
        gameMode: "classic",
        platform: "desktop",
        daily: true,
        deviceId,
        runToken: mintRes.body.token,
      },
    });
    check("fake 50ms score with fresh runToken rejected 422", fast50ms.status === 422, JSON.stringify(fast50ms.body));

    // Tampered HMAC rejected 422.
    const tampered = await call("POST", "/api/scores", {
      token: tok,
      body: {
        score: 50_000,
        timeSurvived: 60,
        kills: 100,
        maxMultiplier: 4,
        mode: "desktop",
        gameMode: "classic",
        platform: "desktop",
        daily: true,
        deviceId,
        runToken: mintRes.body.token.slice(0, -4) + "AAAA",
      },
    });
    check("tampered HMAC runToken rejected 422", tampered.status === 422);

    // Valid elapsed token (backdated t by 60s, matching deviceHash) -> accepted 200, verified=1!
    const deviceHash = crypto.createHash("sha256").update(deviceId).digest("hex").slice(0, 16);
    const validNonce = crypto.randomBytes(16).toString("hex");
    const validToken = makeSignedRunToken(
      { dh: deviceHash, d: today, t: Date.now() - 60_000, n: validNonce },
      RUN_SECRET,
    );

    // Device mismatch rejected 422 (and does NOT burn the nonce).
    const mismatch = await call("POST", "/api/scores", {
      token: tok,
      body: {
        score: 40_000,
        timeSurvived: 50,
        kills: 80,
        maxMultiplier: 4,
        mode: "desktop",
        gameMode: "classic",
        platform: "desktop",
        daily: true,
        deviceId: otherDeviceId,
        runToken: validToken,
      },
    });
    check("runToken deviceHash mismatch rejected 422", mismatch.status === 422);

    const okElapsed = await call("POST", "/api/scores", {
      token: tok,
      body: {
        score: 300_000, // above tokenlessMaxScore (250k), succeeds because token is valid!
        timeSurvived: 55,
        kills: 120,
        maxMultiplier: 8,
        mode: "desktop",
        gameMode: "classic",
        platform: "desktop",
        daily: true,
        deviceId,
        runToken: validToken,
      },
    });
    const verifiedRows = await peek(
      `SELECT verified FROM scores s JOIN users u ON u.id = s.user_id WHERE u.callsign = 'TokenPilot' ORDER BY s.id DESC LIMIT 1`,
    );
    check(
      "valid elapsed runToken accepted 200 (above tokenless cap) with scores.verified = 1",
      okElapsed.status === 200 && verifiedRows[0]?.verified === 1,
      `status=${okElapsed.status} verified=${verifiedRows[0]?.verified}`,
    );

    // Replay same nonce -> rejected 422!
    const replay = await call("POST", "/api/scores", {
      token: tok,
      body: {
        score: 20_000,
        timeSurvived: 30,
        kills: 40,
        maxMultiplier: 3,
        mode: "desktop",
        gameMode: "classic",
        platform: "desktop",
        daily: true,
        deviceId,
        runToken: validToken,
      },
    });
    check("replayed runToken nonce rejected 422", replay.status === 422 && replay.body.error === "run token already used", JSON.stringify(replay.body));

    // Separate pilot so per-user 6/min score rate limit does not interfere with tokenless assertions.
    const reg2 = await call("POST", "/api/auth/register", {
      headers: { "cf-connecting-ip": "203.0.113.92", "x-orion-cf-secret": CF_SECRET },
      body: { callsign: "TokenlessPilot", password: "password123", country: "US" },
    });
    const tok2 = reg2.body.token;

    // Tokenless run claiming platform: "ios" above tokenlessMaxScore -> rejected 422!
    const iosOverCap = await call("POST", "/api/scores", {
      token: tok2,
      body: {
        score: 250_001,
        timeSurvived: 60,
        kills: 120,
        maxMultiplier: 8,
        mode: "touch",
        gameMode: "classic",
        platform: "ios",
        daily: true,
      },
    });
    check(
      "tokenless score above tokenlessMaxScore rejected 422 even with platform: 'ios'",
      iosOverCap.status === 422,
      JSON.stringify(iosOverCap.body),
    );

    // Tokenless run at or below tokenlessMaxScore -> accepted 200 with verified = 0!
    const legacyOk = await call("POST", "/api/scores", {
      token: tok2,
      body: {
        score: 100_000,
        timeSurvived: 60,
        kills: 80,
        maxMultiplier: 5,
        mode: "touch",
        gameMode: "classic",
        platform: "ios",
        daily: true,
      },
    });
    const unverifiedRows = await peek(
      `SELECT verified FROM scores s JOIN users u ON u.id = s.user_id WHERE u.callsign = 'TokenlessPilot' ORDER BY s.id DESC LIMIT 1`,
    );
    check(
      "tokenless score <= tokenlessMaxScore accepted 200 with scores.verified = 0",
      legacyOk.status === 200 && unverifiedRows[0]?.verified === 0,
      `status=${legacyOk.status} verified=${unverifiedRows[0]?.verified}`,
    );

    // Turning allowLegacyTokenless off rejects even a small tokenless score (422).
    await call("POST", "/api/admin/flags", {
      admin: true,
      body: {
        key: "anticheat",
        enabled: true,
        effectiveFrom: today,
        params: {
          runToken: true,
          minWallClockRatio: 0.85,
          maxRankedSeconds: 1200,
          allowLegacyTokenless: false,
          tokenlessMaxScore: 250000,
          authPerMinIp: 5,
          authPerHourIp: 20,
          challengeEventCapPerIpDay: 5,
        },
        note: "disable legacy tokenless",
      },
    });
    const noLegacy = await call("POST", "/api/scores", {
      token: tok2,
      body: {
        score: 10_000,
        timeSurvived: 30,
        kills: 20,
        maxMultiplier: 2,
        mode: "touch",
        gameMode: "classic",
        platform: "ios",
        daily: true,
      },
    });
    check(
      "tokenless score rejected 422 when allowLegacyTokenless is false (even with platform: 'ios')",
      noLegacy.status === 422 && noLegacy.body.error === "run token required",
      JSON.stringify(noLegacy.body),
    );
  }

  // 5g. NAT-safe IP authPerMinIp (set to 5 above) & challengeEventCapPerIpDay (set to 5 above)
  {
    const authIp = { "cf-connecting-ip": "203.0.113.95", "x-orion-cf-secret": CF_SECRET };
    const authStatuses = [];
    for (let i = 0; i < 6; i++) {
      const r = await call("POST", "/api/auth/guest", {
        headers: authIp,
        body: { callsign: `NatGuest_${i}`, country: "US" },
      });
      authStatuses.push(r.status);
    }
    check(
      "anticheat authPerMinIp (5/min) caps guest/register cleanly at 429",
      authStatuses.slice(0, 5).every((s) => s === 200) && authStatuses[5] === 429,
      authStatuses.join(","),
    );

    // Enable ui.challenge and test challengeEventCapPerIpDay (5/day per code+step+ip)
    await call("POST", "/api/admin/flags", {
      admin: true,
      body: { key: "ui.challenge", enabled: true, effectiveFrom: today, params: {}, note: "test" },
    });
    const mintCh = await call("POST", "/api/challenge", { token: concUsers[0].token });
    const evIp = { "cf-connecting-ip": "203.0.113.96", "x-orion-cf-secret": CF_SECRET };
    const evStatuses = [];
    for (let i = 0; i < 6; i++) {
      const r = await call("POST", `/api/challenge/${mintCh.body.code}/event`, {
        headers: evIp,
        body: { step: "opened" },
      });
      evStatuses.push(r.status);
    }
    check(
      "anticheat challengeEventCapPerIpDay (5/day) caps repeated events at 429",
      mintCh.status === 200 && evStatuses.slice(0, 5).every((s) => s === 200) && evStatuses[5] === 429,
      evStatuses.join(","),
    );

    // Oversized JSON body returns clean HTTP 413 instead of ECONNRESET
    const huge = await fetch(`${srv.origin}/api/visit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pad: "x".repeat(70 * 1024) }),
    });
    check("oversized body returns clean HTTP 413", huge.status === 413, `status=${huge.status}`);
  }
} catch (e) {
  check("live server suite completed without error", false, `${e?.stack ?? e} cause=${e?.cause?.stack ?? e?.cause ?? ""} stderr=${srv?.getStderr() ?? ""}`);
} finally {
  srv?.child.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (failures > 0) {
  console.error(`\n${failures} CHECK(S) FAILED`);
  process.exit(1);
}
console.log("\nALL SCALE & ANTICHEAT CHECKS PASSED");
