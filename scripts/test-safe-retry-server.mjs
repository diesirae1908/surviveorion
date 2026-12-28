/**
 * `scores.safeRetry`: the reply to a saved Daily is lost and the client sends the run again.
 * On: one score, and the pilot's standing back. Off: exactly what the server did before, on the
 * plain route. The conditional route files one copy of a send whatever the switch says.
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
const sendIf = (p, run, filedBefore, to = server) => to.call("POST", "/api/scores/conditional", { ...run, ...(filedBefore === undefined ? {} : { filedBefore }) }, p.token);
/** Refused with nothing written: the pilot has `filed` scores on the patrol, not what the request says. */
const movedTo = (r, filed) => r.status === 409 && r.body.code === "DAILY_COUNT_CHANGED" && r.body.filed === filed;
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

  // ---- the conditional route: filed while the pilot still has that many scores, or nothing written ----
  for (const on of [false, true]) {
    for (const tokenless of [false, true]) {
      const tag = `conditional, switch ${on ? "on" : "off"}, ${tokenless ? "random id" : "token"}`;
      const launch = (p) => fly(p, tokenless ? { runToken: undefined, retryKey: retryKey() } : {});
      const next = () => at(clock + 61_000);
      await safe(on);
      await next();
      const p = await pilot();
      const run = await launch(p);
      const first = await sendIf(p, run, 0);
      const kept = trace(p);
      const [spent, stored] = [nonces(), receipts()];
      check(`${tag}: filed, with its count and ${on ? "its" : "no"} receipt`, first.status === 200 && first.body.filed === 1 && JSON.parse(kept).scores === 1 && JSON.parse(kept).receipts === (on ? 1 : 0), [first, kept]);
      const again = await sendIf(p, run, 0);
      check(`${tag}: a second copy is never stored`, (on ? again.status === 200 && again.body.dailyRank === first.body.dailyRank && again.body.filed === 1 : movedTo(again, 1)) && trace(p) === kept && nonces() === spent && receipts() === stored, again);
      await safe(!on);
      const flipped = await sendIf(p, run, 0);
      await safe(on);
      check(`${tag}: nor once the switch has changed`, movedTo(flipped, 1) && trace(p) === kept && receipts() === stored, flipped);

      // the same numbers, flown again; then the cap
      const twin = await launch(p);
      const wrong = [await sendIf(p, twin, 0), await sendIf(p, twin, 2)];
      check(`${tag}: a wrong count, low or high, writes nothing and says the real one`, wrong.every((r) => movedTo(r, 1)) && trace(p) === kept && nonces() === spent, wrong);
      await next();
      const second = await sendIf(p, twin, 1);
      const third = await sendIf(p, await launch(p), 2);
      const full = trace(p);
      const fourth = await sendIf(p, await launch(p), 3);
      check(`${tag}: identical flights count and the cap is the same`, second.body.filed === 2 && third.body.filed === 3 && scores(p) === 3 && fourth.status === 429 && fourth.body.code === "DAILY_LIMIT" && trace(p) === full, [second, third, fourth]);

      // two copies at once, in one process and across two
      const other = await lab.start({ now: clock, secret: SECRET });
      const races = [];
      for (let i = 0; i < 8; i++) {
        const q = await pilot();
        const r = await launch(q);
        await other.at(clock);
        const pair = await Promise.all([sendIf(q, r, 0), sendIf(q, r, 0, i % 2 ? other : server)]);
        races.push([pair.map((x) => x.status).sort().join(), JSON.parse(trace(q))]);
      }
      await other.stop();
      check(`${tag}: two copies at once file one score`, races.every(([st, t]) => st === (on ? "200,200" : "200,409") && t.scores === 1 && t.runs === 1 && t.ledger.join() === `${D}:1`), races);

      // an older page files in between
      const mixed = await pilot();
      const held = await launch(mixed);
      await send(mixed, await launch(mixed));
      const passed = await sendIf(mixed, held, 0);
      check(`${tag}: a plain save in between takes the place`, movedTo(passed, 1) && scores(mixed) === 1, passed);
    }
  }
  // ---- a mismatch says when the run cannot have been stored: another run holds the place it names ----
  for (const on of [false, true]) {
    const tag = `unfiled, switch ${on ? "on" : "off"}`;
    const unfiled = (r, filed, value) => movedTo(r, filed) && r.body.unfiled === value;
    await safe(on);
    await at(clock + 61_000);
    const launch = (p, over) => fly(p, { runToken: undefined, retryKey: retryKey(), ...over });
    const p = await pilot();
    const run = await launch(p);
    const stranger = await pilot();
    await send(stranger, await launch(stranger));
    await sendIf(p, await launch(p, { score: 8000 }), 0);
    await sendIf(p, run, 1);
    await sendIf(p, await launch(p, { score: 8500 }), 2);
    await at(clock + 61_000);
    const kept = [trace(p), receipts(), nonces()].join();
    const again = { ...run, retryKey: retryKey() }; // no receipt of its own
    const asked = [];
    for (const b of [0, 1, 2, 3, Number.MAX_SAFE_INTEGER]) asked.push(await sendIf(p, again, b));
    check(`${tag}: only the place named counts, not the last one; its own numbers there prove nothing`, unfiled(asked[0], 3, true) && unfiled(asked[1], 3, false) && unfiled(asked[2], 3, true), asked);
    check(`${tag}: at the cap the real count is refused as the cap, and one no patrol reaches proves nothing`, asked[3].body.code === "DAILY_LIMIT" && unfiled(asked[4], 3, false), asked);
    await at(clock + 61_000);
    const facts = [];
    for (const over of [{ score: 9001 }, { timeSurvived: 28.26 }, { kills: 41 }, { maxMultiplier: 3.6 }, { mode: "touch" }]) facts.push(await sendIf(p, { ...again, ...over }, 1));
    check(`${tag}: any one number apart is another run`, facts.every((r) => unfiled(r, 3, true)), facts);
    check(`${tag}: none of it wrote anything`, [trace(p), receipts(), nonces()].join() === kept, [trace(p), kept]);

    // two devices with different runs, every request sent twice, over two processes: each run once
    const other = await lab.start({ now: clock, secret: SECRET });
    const results = [];
    for (let i = 0; i < 10; i++) {
      const q = await pilot();
      await other.at(clock);
      const runs = [8000, 9000].map((score) => ({ ...run, score, deviceId: q.deviceId, retryKey: retryKey() }));
      const store = async (r, to) => {
        const first = await Promise.all([sendIf(q, r, 0, to), sendIf(q, r, 0, to === server ? other : server)]);
        if (first.some((x) => x.status === 200)) return "first";
        // one refusal that proves it is enough, whatever happened to the other copy
        if (!first.some((x) => x.body.unfiled)) return "unproven";
        return (await sendIf(q, r, 1, to)).status === 200 ? "corrected" : "failed";
      };
      const how = await Promise.all([store(runs[0], server), store(runs[1], other)]);
      const rows = sql(`SELECT s.score FROM scores s JOIN users u ON u.id = s.user_id WHERE u.callsign = ? ORDER BY s.score`, q.callsign);
      results.push([how.sort().join(), rows.map((r) => r.score).join()]);
    }
    await other.stop();
    check(`${tag}: two competing runs, each sent twice, are both stored once`, results.every(([how, rows]) => how === "corrected,first" && rows === "8000,9000"), results);
  }
  {
    // an archived patrol has its own places
    await safe(false);
    await at(clock + 61_000);
    const p = await pilot();
    sql(`UPDATE users SET premium_until = ? WHERE callsign = ?`, clock + DAY, p.callsign);
    const past = (over) => fly(p, { runToken: undefined, liveLaunch: undefined, dailyDate: "2026-12-16", ...over });
    await sendIf(p, await fly(p, { score: 8000 }), 0);
    const run = await past();
    const first = await sendIf(p, run, 0);
    const same = await sendIf(p, run, 0);
    const differs = await sendIf(p, { ...run, score: 9001 }, 0);
    check("unfiled: an archived patrol is judged on its own runs", first.body.filed === 1 && movedTo(same, 1) && same.body.unfiled === false && movedTo(differs, 1) && differs.body.unfiled === true && scores(p) === 2, [first, same, differs]);
  }
  {
    await safe(false);
    await at(clock + 61_000);
    const p = await pilot();
    const run = await fly(p);
    const clean = trace(p);
    const bad = [];
    for (const over of [{ filedBefore: undefined }, { filedBefore: -1 }, { filedBefore: 0.5 }, { filedBefore: "0" }]) bad.push(await sendIf(p, { ...run, ...over }));
    await at(clock + 61_000);
    for (const over of [{ dailyDate: undefined }, { dailyDate: "2026-02-31" }, { daily: undefined }]) bad.push(await sendIf(p, { ...run, ...over }, 0));
    check("conditional: no count, no patrol or no Daily is refused, not filed", bad.every((r) => r.status === 422) && trace(p) === clean, bad);
    const signedOut = await server.call("POST", "/api/scores/conditional", { ...run, filedBefore: 0 });
    check("conditional: signed out is 401", signedOut.status === 401, signedOut);
  }
  {
    // the callsign ledger outlives an account and expires; the count compared is the account's own
    const p = await pilot();
    await sendIf(p, await fly(p), 0);
    await server.call("DELETE", "/api/me", undefined, p.token);
    const back = await server.call("POST", "/api/auth/guest", { callsign: p.callsign, country: "CA" });
    const reborn = { ...p, token: back.body.token };
    const me = (await server.call("GET", "/api/me", undefined, reborn.token)).body.dailyToday;
    check("conditional: /api/me tells the stored scores apart from the ledger", me.used === 1 && me.filed === 0, me);
    const run = await fly(reborn);
    const byLedger = await sendIf(reborn, run, 1);
    const byScores = await sendIf(reborn, run, 0);
    check("conditional: the ledger is not the count compared", movedTo(byLedger, 0) && byScores.status === 200 && JSON.parse(trace(reborn)).ledger.join() === `${D}:2`, [byLedger, byScores]);
    const capped = await sendIf(reborn, await fly(reborn), 1);
    const over = await sendIf(reborn, await fly(reborn), 2);
    check("conditional: the ledger still caps the day", capped.status === 200 && over.status === 429 && scores(reborn) === 2, [capped, over]);
    sql(`UPDATE daily_attempt_ledger SET expires_at = 0 WHERE callsign_hash = ?`, ledgerHash(p));
    await at(clock + 61_000);
    const aged = await sendIf(reborn, await fly(reborn), 0);
    check("conditional: nor does an expired ledger forget what is stored", movedTo(aged, 2), aged);
  }
  await safe(true);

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

  // ---- a conditional save around midnight, with no receipt to lean on ----
  for (const late of [false, true]) {
    for (const arrived of [false, true]) {
      clock = MIDNIGHT - 120_000;
      await at(clock);
      await server.setFlag("daily.lateFinish", late, D);
      await safe(false);
      const p = await pilot();
      const run = await fly(p);
      if (arrived) await sendIf(p, run, 0);
      const before = scores(p);
      await at(MIDNIGHT + 30_000);
      const after = [await sendIf(p, run, 0), await sendIf(p, run, 0)];
      const dates = sql(`SELECT daily_date AS d FROM scores s JOIN users u ON u.id = s.user_id WHERE u.callsign = ?`, p.callsign).map((r) => r.d);
      check(`conditional, lateFinish ${late ? "on" : "off"}, ${arrived ? "saved" : "never arrived"} before midnight: at most one score, on its own patrol`,
        before === (arrived ? 1 : 0) && dates.join() === (arrived || late ? D : "") && after.every((r, i) => (late ? (i || arrived ? movedTo(r, 1) : r.status === 200) : r.status === 403)), [before, dates, after]);
      if (late) continue;
      // closed: the pilot's own stored runs say whether a copy got in
      check(`conditional, refused at midnight, ${arrived ? "saved" : "never arrived"} before: ${arrived ? "its numbers are there, so it proves nothing" : "proven not stored"}`,
        after.every((r) => r.body.code === "PATROL_EXPIRED" && r.body.filed === before && r.body.unfiled === !arrived), after);
      const other = await sendIf(p, { ...run, score: 9001 }, 0);
      const plain = await send(p, run);
      check("conditional, refused at midnight: another run's copy is told apart, and the plain route answers as before",
        other.body.unfiled === true && plain.status === 403 && Object.keys(plain.body).sort().join() === "code,error,status" && scores(p) === before, [other, plain]);
    }
  }
  {
    // a token older than the last two patrols is refused before the date is looked at
    clock = EVENING;
    await at(clock);
    await safe(false);
    const launched = [];
    for (const arrived of [false, true]) {
      const p = await pilot();
      const run = await fly(p);
      if (arrived) await sendIf(p, run, 0);
      launched.push([p, run]);
    }
    await at(MIDNIGHT + 2 * DAY);
    const answers = [];
    for (const [p, run] of launched) answers.push(await sendIf(p, run, 0));
    check("conditional, launch token expired: says whether a copy was stored", answers.every((r, i) => r.status === 422 && r.body.code === "RUN_TOKEN_EXPIRED" && r.body.unfiled === !i), answers);
  }
  await at(EVENING); // the switch can only be set from the day it is
  await safe(true);

  // ---- ui.lobby creatorNote: the reply to a ranked save says when the note from Lucas is due ----
  {
    const lobby = (enabled, params = {}) => server.setFlag("ui.lobby", enabled, D, params);
    /** A pilot with `days` earlier patrol days, two runs on each. */
    const regular = async (days) => {
      const p = await pilot();
      const { id } = sql(`SELECT id FROM users WHERE callsign = ?`, p.callsign)[0];
      for (let d = 1; d <= days; d++) {
        const day = new Date(Date.parse(D) - d * DAY).toISOString().slice(0, 10);
        for (const later of [0, 3600_000]) {
          sql(
            `INSERT INTO scores (user_id, score, time_survived, kills, max_multiplier, mode, game_mode, daily_date, created_at) VALUES (?, 500, 40, 5, 1, 'desktop', 'classic', ?, ?)`,
            id, day, Date.parse(`${day}T20:00:00Z`) + later,
          );
        }
      }
      return p;
    };
    const saved = async (p, over) => send(p, await fly(p, over));
    const plain = await saved(await regular(9));
    check("note: no switch row, no word of it", plain.status === 200 && !("creatorNote" in plain.body), plain.body);
    await lobby(true, { creatorContact: true });
    const old = await saved(await regular(9));
    check("note: lobby on, note off: the same reply", old.status === 200 && JSON.stringify(Object.keys(old.body)) === JSON.stringify(Object.keys(plain.body)), old.body);
    await lobby(false, { creatorNote: true });
    check("note: lobby off: off", !("creatorNote" in (await saved(await regular(9))).body));
    await lobby(true, { creatorNote: true });
    const six = await regular(5);
    const sixth = [await saved(six), await saved(six)];
    check("note: the sixth day, flown twice: not yet", sixth.every((r) => r.status === 200 && !("creatorNote" in r.body)), sixth);
    const seven = await regular(6);
    const seventh = await saved(seven);
    check("note: the seventh day: due", seventh.status === 200 && seventh.body.creatorNote === true, seventh.body);
    const classic = await saved(seven, { daily: false, dailyDate: undefined });
    check("note: never with a run that is no Daily", classic.status === 200 && !("creatorNote" in classic.body), classic);
    const me = await server.call("GET", "/api/me", undefined, seven.token);
    const seen = await server.call("GET", `/api/players/${seven.callsign}`, undefined, six.token);
    check("note: nothing in the pilot's own profile or in what others see", me.status === 200 && seen.status === 200 && !/creatorNote|daysFlown/i.test(JSON.stringify([me.body, seen.body])), [me, seen]);
    await lobby(true, { creatorNote: true, creatorNoteDays: 2 });
    check("note: the days are the switch's", !("creatorNote" in (await saved(await regular(0))).body) && (await saved(await regular(1))).body.creatorNote === true);
    await lobby(false);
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
