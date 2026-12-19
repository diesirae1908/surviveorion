/**
 * `scores.safeRetry`: the reply to a saved Daily is lost and the client sends the run again.
 * On: one score, and the pilot's standing back. Off: exactly what the server did before.
 * Real server processes over HTTP on a temporary SQLite file, synthetic pilots only.
 * Run: node scripts/test-safe-retry-server.mjs
 */
import crypto from "node:crypto";
import { scoreLab } from "./fixtures/score-server.mjs";

const D = "2026-12-17"; // launch patrol (a Thursday)
const D1 = "2026-12-18";
const MIDNIGHT = Date.parse("2026-12-18T08:00:00Z"); // midnight PT between D and D1
const DAY = 86_400_000;
const EVENING = MIDNIGHT - 3 * 3600_000;
const SECRET = crypto.randomBytes(16).toString("hex");

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `: ${JSON.stringify(detail)}`}`);
  if (!ok) failures++;
};

const lab = scoreLab();
const { sql } = lab;
let server;
let clock = EVENING;
let n = 0;

const at = (ms) => server.at((clock = ms));
const boot = async (secret) => {
  if (server) await server.stop();
  server = await lab.start({ now: clock, secret });
};
async function pilot() {
  const callsign = `Retry${++n}`;
  const r = await server.call("POST", "/api/auth/guest", { callsign, country: "CA" });
  if (r.status !== 200) throw new Error(`signup ${callsign}: ${JSON.stringify(r)}`);
  return { callsign, token: r.body.token, deviceId: crypto.randomUUID() };
}
/** One launch: its token when the server signs one, else a random id, then a minute of flight. */
async function fly(p, over = {}) {
  const runToken = (await server.call("POST", "/api/run-token", { deviceId: p.deviceId, liveDaily: D })).body.token ?? undefined;
  await at(clock + 60_000);
  return {
    score: 9000, timeSurvived: 28.25, kills: 40, maxMultiplier: 3.5, mode: "desktop", gameMode: "classic", platform: "desktop",
    daily: true, dailyDate: D, liveLaunch: true, fairnessAware: true, deviceId: p.deviceId, orderStats: { grazes: 30 },
    ...(runToken ? { runToken } : { retryKey: crypto.randomUUID() }), ...over,
  };
}
const send = (p, run, to = server) => to.call("POST", "/api/scores", run, p.token);
const sendProtected = (p, run, to = server) => to.call("POST", "/api/scores/protected", run, p.token);
const refusedUnfiled = (r) => r.status === 409 && r.body.code === "SAFE_RETRY_OFF";
const count = (q, ...a) => Number(sql(`SELECT COUNT(*) AS c FROM ${q}`, ...a)[0].c);
const ledgerHash = (p) => crypto.createHash("sha256").update(p.callsign.toLowerCase()).digest("hex");
/** Everything a filed score writes for one pilot. */
const trace = (p) => {
  const id = sql(`SELECT id FROM users WHERE callsign = ?`, p.callsign)[0]?.id ?? -1;
  return JSON.stringify({
    scores: count(`scores WHERE user_id = ?`, id),
    runs: count(`runs WHERE user_id = ?`, id),
    ledger: sql(`SELECT daily_date AS d, count AS c FROM daily_attempt_ledger WHERE callsign_hash = ?`, ledgerHash(p)).map((r) => `${r.d}:${r.c}`),
    badges: count(`badges WHERE user_id = ?`, id),
    orders: count(`order_completions WHERE user_id = ?`, id),
    receipts: count(`score_receipts r JOIN scores s ON s.id = r.score_id WHERE s.user_id = ?`, id),
  });
};
const scores = (p) => JSON.parse(trace(p)).scores;
const receipts = () => count("score_receipts");
const nonces = () => count("run_token_nonces");
const refusedGenerically = (r) => r.status === 422 && JSON.stringify(r.body) === JSON.stringify({ error: "this run was already filed", code: "RUN_ALREADY_FILED" });
const safe = (on) => server.setFlag("scores.safeRetry", on, D);

const LAYOUTS = [
  { name: "default rules, no run secret", secret: "", strict: false },
  { name: "default rules, token not checked", secret: SECRET, strict: false },
  { name: "daily.fairness + anticheat, signed token", secret: SECRET, strict: true },
  { name: "daily.fairness + anticheat, no token", secret: SECRET, strict: true, tokenless: true },
];

try {
  await boot("");
  await server.setFlag("orders", true, D);

  for (const { name, secret, strict, tokenless } of LAYOUTS) {
    await boot(secret);
    await server.setFlag("anticheat", strict, D);
    await server.setFlag("daily.fairness", strict, D);
    const launch = (p, over) => fly(p, tokenless ? { runToken: undefined, retryKey: crypto.randomUUID(), ...over } : over);
    const signed = !!secret && !tokenless;

    // ---- off: the old behaviour, pinned ----
    await safe(false);
    {
      const before = receipts();
      const p = await pilot();
      const run = await launch(p);
      const first = await send(p, run);
      const again = await send(p, run);
      check(`${name}, off: first submit files`, first.status === 200 && first.body.dailyRank >= 1, first);
      if (strict && signed) {
        check(`${name}, off: the retry is refused with the old answer`, again.status === 422 && JSON.stringify(again.body) === `{"error":"run token already used"}` && scores(p) === 1, again);
      } else {
        check(`${name}, off: the retry counts twice, as before`, again.status === 200 && scores(p) === 2, again);
      }
      check(`${name}, off: no receipt`, receipts() === before);
    }

    // ---- on ----
    await safe(true);
    const p = await pilot();
    const run = await launch(p);
    check(`${name}: the client names the flight ${signed ? "by its token" : "by a random id"}`, !!run.runToken === signed && !!run.retryKey === !signed);
    const first = await send(p, run);
    const filed = trace(p);
    const spent = nonces();
    check(`${name}: first submit files once, with its receipt`, first.status === 200 && first.body.newBadges.length > 0 && first.body.orders !== undefined && JSON.parse(filed).scores === 1 && JSON.parse(filed).receipts === 1, [first, filed]);
    const again = await send(p, run);
    check(`${name}: the retry returns rank and best`, again.status === 200 && again.body.dailyRank === first.body.dailyRank && again.body.best === 9000, again);
    check(`${name}: nothing is written or celebrated twice`, trace(p) === filed && nonces() === spent && again.body.newBadges.length === 0 && !("orders" in again.body), [trace(p), filed, again.body]);

    const rival = await pilot();
    await send(rival, await launch(rival, { score: 9900 }));
    await boot(secret);
    const later = await send(p, run);
    check(`${name}: after a restart the retry returns the current rank`, later.status === 200 && later.body.dailyRank === first.body.dailyRank + 1 && later.body.nextAbove?.score > 9000 && trace(p) === filed, later);

    // another pilot, or other numbers, under the same flight
    const thief = await pilot();
    const clean = trace(thief);
    const taken = await send(thief, { ...run, deviceId: p.deviceId });
    check(`${name}: another pilot is refused, with nothing about the first`, refusedGenerically(taken) && trace(thief) === clean, taken);
    await at(clock + 61_000);
    const bent = [];
    for (const over of [{ score: 9001 }, { timeSurvived: 28.5 }, { kills: 41 }, { maxMultiplier: 3.6 }, { mode: "touch" }, { dailyDate: D1 }]) bent.push(await send(p, { ...run, ...over }));
    check(`${name}: changed data is refused the same way`, bent.every(refusedGenerically) && trace(p) === filed, bent);

    // same numbers, two launches
    const twin = await pilot();
    const a = await send(twin, await launch(twin));
    const b = await send(twin, await launch(twin));
    check(`${name}: two identical flights both count`, a.status === 200 && b.status === 200 && scores(twin) === 2, [a, b]);

    // the third attempt, then the cap
    const cap = await pilot();
    let last;
    for (let i = 0; i < 3; i++) last = await launch(cap, { score: 9000 + i });
    await send(cap, await launch(cap));
    await send(cap, await launch(cap));
    const third = await send(cap, last);
    const full = trace(cap);
    const thirdAgain = await send(cap, last);
    await at(clock + 61_000);
    const fourth = await send(cap, await launch(cap));
    check(`${name}: a retry of the third attempt is not a fourth`, third.status === 200 && thirdAgain.status === 200 && scores(cap) === 3, [third, thirdAgain]);
    check(`${name}: a real fourth is still refused, with no receipt`, fourth.status === 429 && trace(cap) === full, fourth);

    // two at once, in one process and across two
    const race = await pilot();
    const raced = await launch(race);
    const both = await Promise.all([send(race, raced), send(race, raced)]);
    check(`${name}: two copies at once file one score`, both.every((r) => r.status === 200 && r.body.dailyRank === both[0].body.dailyRank) && scores(race) === 1, both);
    const second = await lab.start({ now: clock, secret });
    const results = [];
    for (let i = 0; i < 8; i++) {
      const q = await pilot();
      const r = await launch(q);
      await second.at(clock);
      const pair = await Promise.all([send(q, r), send(q, r, second)]);
      results.push([pair.map((x) => x.status), JSON.parse(trace(q))]);
    }
    await second.stop();
    check(`${name}: two server processes at once file one score`, results.every(([s, t]) => s.join() === "200,200" && t.scores === 1 && t.runs === 1 && t.receipts === 1), results);
  }

  // ---- both checks on from here ----
  clock = EVENING;
  await boot(SECRET);
  const retryKey = () => crypto.randomUUID();

  // ---- a new score keeps every check ----
  {
    const p = await pilot();
    const before = receipts();
    const good = await fly(p);
    const [data, sig] = good.runToken.split(".");
    const edited = `${Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(data, "base64url")), t: 1 })).toString("base64url")}.${sig}`;
    const forged = await send(p, { ...good, runToken: edited, retryKey: retryKey() });
    const over = await send(p, { ...good, runToken: undefined, retryKey: retryKey(), score: 260_000, kills: 400, timeSurvived: 300 });
    const impossible = await send(p, { ...good, score: 90_000_000 });
    const device = await send(p, { ...good, deviceId: crypto.randomUUID() });
    check("an edited token, the tokenless ceiling, the score ceiling and the device still refuse", [forged, over, impossible, device].every((r) => r.status === 422 && !r.body.code) && scores(p) === 0, [forged, over, impossible, device]);
    check("a refused submit leaves no receipt", receipts() === before);
    check("and the honest one still files", (await send(p, good)).status === 200 && receipts() === before + 1);
  }
  {
    const p = await pilot();
    const before = receipts();
    const run = await fly(p);
    const classic = await send(p, { ...run, daily: undefined, runToken: undefined, retryKey: retryKey() });
    const practice = await server.call("POST", "/api/runs", { ...run, ranked: false, retryKey: retryKey() });
    check("a non-Daily score and a practice run keep no receipt", classic.status === 200 && practice.status === 200 && receipts() === before, [classic, practice]);
    for (const bad of ["x", 7, null, {}, "00000000-0000-1000-8000-000000000000", `${retryKey()}0`]) await send(await pilot(), { ...run, runToken: undefined, retryKey: bad });
    check("a malformed id is ignored, never stored", receipts() === before);
  }
  {
    // an older app: token or not, none of the new fields
    const p = await pilot();
    const { runToken, ...rest } = await fly(p, { dailyDate: undefined, liveLaunch: undefined, fairnessAware: undefined });
    const first = await send(p, { ...rest, runToken });
    const again = await send(p, { ...rest, runToken });
    check("an older app with a token gets the same protection", first.status === 200 && again.status === 200 && scores(p) === 1, again);
    const q = await pilot();
    const before = receipts();
    const bare = { ...rest, deviceId: q.deviceId, retryKey: undefined };
    const twice = [await send(q, bare), await send(q, bare)];
    check("an older app with neither works as before", twice.every((r) => r.status === 200) && scores(q) === 2 && receipts() === before, twice);
  }
  {
    // the receipt and the score stand or fall together
    const p = await pilot();
    const run = await fly(p);
    const before = trace(p);
    sql(`CREATE TRIGGER no_receipt BEFORE INSERT ON score_receipts BEGIN SELECT RAISE(ABORT, 'test'); END`);
    const broken = await send(p, run);
    sql(`DROP TRIGGER no_receipt`);
    check("a receipt that cannot be written rolls the whole score back", broken.status >= 400 && trace(p) === before, [broken, trace(p), before]);
    check("and the retry files it", (await send(p, run)).status === 200 && scores(p) === 1);
  }
  {
    // off at once, for a flight already filed
    const p = await pilot();
    const run = await fly(p);
    await send(p, run);
    await safe(false);
    const off = await send(p, run);
    check("switched off: the old answer at once", off.status === 422 && off.body.code === undefined, off);
    await safe(true);
    check("switched on again: the receipt still answers", (await send(p, run)).status === 200 && scores(p) === 1);
    const config = (await server.call("GET", "/api/config")).body;
    check("the client is told about the switch", JSON.stringify(config).includes(`"scores.safeRetry"`));
  }

  // ---- the protected route: linked to its flight, or refused with nothing written ----
  for (const tokenless of [false, true]) {
    const tag = `protected, ${tokenless ? "random id" : "token"}`;
    const launch = (p) => fly(p, tokenless ? { runToken: undefined, retryKey: retryKey() } : {});
    await at(clock + 61_000);
    const p = await pilot();
    const run = await launch(p);
    const clean = trace(p);
    const spent = nonces();
    await safe(false);
    const off = [];
    for (let i = 0; i < 8; i++) off.push(await sendProtected(p, run));
    check(`${tag}: off, it is refused and nothing is written`, off.every(refusedUnfiled) && trace(p) === clean && nonces() === spent, off);
    check(`${tag}: off, the refusals leave the rate limit to the plain save`, (await send(p, run)).status === 200 && scores(p) === 1);

    await safe(true);
    const q = await pilot();
    const kept = await launch(q);
    const first = await sendProtected(q, kept);
    const filed = trace(q);
    await safe(false);
    const between = await sendProtected(q, kept);
    await safe(true);
    const again = await sendProtected(q, kept);
    check(`${tag}: on, off, on: one score, refused while off, then its rank`, first.status === 200 && refusedUnfiled(between) && again.status === 200 && again.body.dailyRank === first.body.dailyRank && JSON.parse(filed).scores === 1 && trace(q) === filed, [first, between, again]);
    const twin = await sendProtected(q, await launch(q));
    const third = await sendProtected(q, await launch(q));
    const full = trace(q);
    await at(clock + 61_000);
    const fourth = await sendProtected(q, await launch(q));
    check(`${tag}: identical flights count and the cap is the same`, twin.status === 200 && third.status === 200 && scores(q) === 3 && fourth.status === 429 && fourth.body.code === "DAILY_LIMIT" && trace(q) === full, [twin, third, fourth]);
  }
  {
    const p = await pilot();
    const run = await fly(p);
    const clean = trace(p);
    const unnamed = [];
    for (const over of [{ runToken: undefined }, { runToken: undefined, retryKey: "x" }, { daily: undefined }]) unnamed.push(await sendProtected(p, { ...run, ...over }));
    check("protected: a run the server can't recognise again is refused, not filed", unnamed.every(refusedUnfiled) && trace(p) === clean, unnamed);
    const signedOut = await server.call("POST", "/api/scores/protected", run);
    check("protected: signed out is 401", signedOut.status === 401, signedOut);
    await boot("");
    const noSecret = await sendProtected(p, run);
    await boot(SECRET);
    check("protected: a token the server can't check is refused, not filed", refusedUnfiled(noSecret) && trace(p) === clean, noSecret);
  }

  // ---- account deletion ----
  for (const tokenless of [false, true]) {
    const tag = tokenless ? "random id" : "token";
    const p = await pilot();
    const run = await fly(p, tokenless ? { runToken: undefined, retryKey: retryKey() } : {});
    await send(p, run);
    const before = receipts();
    const spent = nonces();
    await server.call("DELETE", "/api/me", undefined, p.token);
    check(`${tag}: deleting the account deletes its receipt, not the spent nonce`, receipts() === before - 1 && nonces() === spent);
    const back = await server.call("POST", "/api/auth/guest", { callsign: p.callsign, country: "CA" });
    const reborn = { ...p, token: back.body.token };
    if (!tokenless) {
      const reuse = await send(reborn, run);
      check("token: a deleted run's token stays spent", refusedGenerically(reuse) && scores(reborn) === 0, reuse);
    }
  }

  // ---- midnight, and the end of a receipt ----
  for (const late of [false, true]) {
    for (const tokenless of [false, true]) {
      const tag = `lateFinish ${late ? "on" : "off"}, ${tokenless ? "random id" : "token"}`;
      clock = MIDNIGHT - 120_000;
      await at(clock);
      await server.setFlag("daily.lateFinish", late, D);
      const p = await pilot();
      const run = await fly(p, tokenless ? { runToken: undefined, retryKey: retryKey() } : {});
      const first = await send(p, run);
      const filed = trace(p);
      await at(MIDNIGHT + 30_000);
      const after = await send(p, run);
      const undated = await send(p, { ...run, dailyDate: undefined });
      check(`${tag}: filed before midnight, retried after: same patrol, one score`, first.status === 200 && after.status === 200 && after.body.dailyRank >= 1 && undated.status === 200 && trace(p) === filed, [after, undated]);
      await at(MIDNIGHT + 2 * DAY);
      const old = await send(p, run);
      check(`${tag}: still answered two patrols later`, old.status === 200 && trace(p) === filed, old);
      await at(MIDNIGHT + 3 * DAY);
      const gone = await send(p, run);
      check(`${tag}: an expired receipt answers nothing and the normal rules refuse`, gone.status === (tokenless ? 403 : 422) && gone.body.code !== "RUN_ALREADY_FILED" && scores(p) === 1, gone);
    }
  }
  {
    // launched before midnight, first filed after it
    await at(MIDNIGHT - 70_000);
    const p = await pilot();
    const run = await fly(p);
    await at(MIDNIGHT + 20_000);
    const first = await send(p, run);
    await at(MIDNIGHT + 3600_000);
    const again = await send(p, run);
    check("a late finish is retried long after its own window", first.status === 200 && again.status === 200 && scores(p) === 1, [first, again]);
  }
  {
    const kept = count("scores");
    clock = MIDNIGHT + 4 * DAY;
    await boot(SECRET); // the sweep runs at boot and once a day
    check("the daily sweep removes expired receipts with the nonces and keeps the scores", receipts() === 0 && nonces() === 0 && count("scores") === kept);
  }
} catch (e) {
  check("run completed", false, e?.stack ?? String(e));
} finally {
  await lab.close();
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll safe-retry server checks passed.");
