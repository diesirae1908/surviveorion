/**
 * `daily.lateFinish`: a Daily launched live before midnight Pacific and filed after it
 * lands on its own board, or nowhere. Real server process over HTTP, with its clock
 * driven from here (a preload patches Date in the child; the server code is untouched).
 * Run: node scripts/test-late-finish-server.mjs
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "orion-late-"));
const dbPath = path.join(tmp, "orion.db");
const SECRET = crypto.randomBytes(16).toString("hex");
const ADMIN = crypto.randomBytes(16).toString("hex");

const D0 = "2026-12-16"; // two patrols back
const D = "2026-12-17"; // launch patrol (a Thursday, no Sunday double)
const D1 = "2026-12-18"; // the new one
const MIDNIGHT = Date.parse("2026-12-18T08:00:00Z"); // midnight PT between D and D1

const clockFile = path.join(tmp, "clock.mjs");
fs.writeFileSync(
  clockFile,
  `const Real = Date; let now = ${MIDNIGHT - 3 * 3600_000};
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
  env: { ...process.env, ORION_DB: dbPath, PORT: String(port), ORION_ADMIN_KEY: ADMIN, ORION_RUN_SECRET: SECRET, ORION_FLAGS_SAME_DAY: "1", ORION_CF_ORIGIN_SECRET: "" },
  stdio: ["ignore", "pipe", "pipe", "ipc"],
});
let log = "";
child.stderr.on("data", (c) => (log += c));
await new Promise((resolve, reject) => {
  child.stdout.on("data", (c) => String(c).includes("Orion server on") && resolve());
  child.on("exit", (code) => reject(new Error(`server exited ${code}: ${log}`)));
});

const at = (ms) =>
  new Promise((resolve) => {
    child.once("message", resolve);
    child.send({ now: ms });
  });
async function call(method, url, body, bearer) {
  const res = await fetch(`http://127.0.0.1:${port}${url}`, {
    method,
    headers: { "Content-Type": "application/json", ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
const sql = (q, ...a) => {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    return /^\s*select/i.test(q) ? db.prepare(q).all(...a) : db.prepare(q).run(...a);
  } finally {
    db.close();
  }
};

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `: ${JSON.stringify(detail)}`}`);
  if (!ok) failures++;
};

let n = 0;
/** A fresh pilot on its own device (the server's per-pilot submit limit never interferes). */
async function pilot({ gold = false } = {}) {
  const callsign = `Late${++n}`;
  const r = await call("POST", "/api/auth/guest", { callsign, country: "CA" });
  if (r.status !== 200) throw new Error(`signup ${callsign}: ${JSON.stringify(r)}`);
  if (gold) sql(`UPDATE users SET premium_until = ? WHERE callsign = ?`, MIDNIGHT + 30 * 86_400_000, callsign);
  return { callsign, token: r.body.token, deviceId: crypto.randomUUID() };
}
const mint = async (p, liveDaily) => (await call("POST", "/api/run-token", { deviceId: p.deviceId, ...(liveDaily ? { liveDaily } : {}) })).body.token;
/** What the current client sends; `over` bends it. */
const submit = (p, runToken, over = {}) =>
  call("POST", "/api/scores", {
    score: 9000, timeSurvived: 28, kills: 40, maxMultiplier: 3, mode: "desktop", gameMode: "classic", platform: "desktop",
    daily: true, dailyDate: D, liveLaunch: true, fairnessAware: true, deviceId: p.deviceId, runToken, ...over,
  }, p.token);
const rows = (p) => sql(`SELECT s.daily_date AS day, s.verified FROM scores s JOIN users u ON u.id = s.user_id WHERE u.callsign = ? ORDER BY s.id`, p.callsign);
const days = (p) => rows(p).map((r) => r.day).join(",");
const ledger = (p) =>
  sql(`SELECT daily_date AS day, count FROM daily_attempt_ledger WHERE callsign_hash = ? ORDER BY daily_date`, crypto.createHash("sha256").update(p.callsign.toLowerCase()).digest("hex"))
    .map((r) => `${r.day}:${r.count}`).join(",");
const setFlag = async (key, enabled, effectiveFrom, params = {}) => {
  const r = await call("POST", "/api/admin/flags", { key, enabled, effectiveFrom, params, note: "test" }, ADMIN);
  if (r.status !== 200) throw new Error(`${key}: ${JSON.stringify(r)}`);
};
/** Launch `before` s ahead of midnight, submit `after` s past it. */
async function over(p, { before = 15, after = 15, live = D, send = {} } = {}) {
  await at(MIDNIGHT - before * 1000);
  const tok = await mint(p, live);
  await at(MIDNIGHT + after * 1000);
  return { tok, res: await submit(p, tok, send) };
}
const refused = (r, p, code = "PATROL_EXPIRED") => r.status === 403 && r.body.code === code && rows(p).length === 0 && ledger(p) === "";

try {
  // ---- switch off (no row): refused honestly, never redirected ----
  await setFlag("anticheat", true, D);
  {
    const p = await pilot();
    const { res } = await over(p);
    check("no row: free late finish is refused as closed, filed nowhere", refused(res, p), res);
    const g = await pilot({ gold: true });
    const { res: gr } = await over(g);
    check("no row: Gold keeps filing on its own patrol", gr.status === 200 && days(g) === D && ledger(g) === `${D}:1`, [gr, days(g)]);
    const old = await pilot();
    const { res: or } = await over(old, { live: null, send: { liveLaunch: undefined } });
    check("no row: an older app naming the past day gets the same answer as before", refused(or, old, "PREMIUM_REQUIRED"), or);
  }

  // ---- switch on ----
  await at(MIDNIGHT - 3600_000);
  await setFlag("daily.lateFinish", true, D);
  await setFlag("daily.fairness", true, D);
  await setFlag("orders", true, D);

  for (const gold of [false, true]) {
    const tier = gold ? "gold" : "free";
    const p = await pilot({ gold });
    const { tok, res } = await over(p);
    check(`${tier}: launched 15s before, filed 15s after, lands on the launch patrol`, res.status === 200 && days(p) === D && rows(p)[0].verified === 1 && res.body.dailyRank >= 1, [res, days(p)]);
    check(`${tier}: the launch patrol's ledger is charged, the new one is not`, ledger(p) === `${D}:1`, ledger(p));
    check(`${tier}: no Daily Orders are credited`, res.body.orders === undefined && sql(`SELECT COUNT(*) AS c FROM order_completions`)[0].c === 0, res.body.orders);
    const again = await submit(p, tok);
    check(`${tier}: a retry after success cannot file twice`, again.status === 422 && days(p) === D && ledger(p) === `${D}:1`, again);
    const me = await call("GET", "/api/me", undefined, p.token);
    check(`${tier}: the new patrol still has its full budget`, me.body.dailyToday?.date === D1 && me.body.dailyToday.used === 0, me.body.dailyToday);
    const tok1 = await mint(p, D1);
    await at(MIDNIGHT + 60_000);
    const next = await submit(p, tok1, { dailyDate: D1 });
    check(`${tier}: the next run files on the new patrol`, next.status === 200 && days(p) === `${D},${D1}` && ledger(p) === `${D}:1,${D1}:1` && next.body.orders !== undefined, [next, ledger(p)]);
  }

  // ---- the launch patrol's own cap ----
  for (const gold of [false, true]) {
    const tier = gold ? "gold" : "free";
    const p = await pilot({ gold });
    await at(MIDNIGHT - 600_000);
    const toks = [];
    for (let i = 0; i < 5; i++) toks.push(await mint(p, D));
    await at(MIDNIGHT - 300_000);
    for (let i = 0; i < 2; i++) await submit(p, toks[i]);
    await at(MIDNIGHT + 20_000);
    const third = await submit(p, toks[2]);
    const fourth = await submit(p, toks[3]);
    check(`${tier}: late finishes share the launch patrol's 3 ranked attempts`, third.status === 200 && fourth.status === 429 && ledger(p) === `${D}:3`, [third.status, fourth, ledger(p)]);
    // hiding the marker does not lift the cap: the signed claim says the same thing
    const hidden = await submit(p, toks[4], { liveLaunch: undefined });
    check(`${tier}: the cap does not depend on the client's marker`, hidden.status === 429 && rows(p).length === 3, hidden);
    if (gold) {
      await at(MIDNIGHT + 90_000);
      const flight = await mint(p);
      await at(MIDNIGHT + 130_000);
      const archive = await submit(p, flight, { liveLaunch: undefined });
      check("gold: an explicit archive flight of that day stays uncapped", archive.status === 200 && days(p) === [D, D, D, D].join(","), archive);
    }
  }
  {
    // the cap is the launch patrol's, not the new day's: 5 attempts on D, 3 from D1
    const p = await pilot();
    await at(MIDNIGHT - 600_000);
    await setFlag("daily.fairness", true, D, { rankedAttempts: 5 });
    await setFlag("daily.fairness", true, D1, { rankedAttempts: 3 });
    const toks = [];
    for (let i = 0; i < 5; i++) toks.push(await mint(p, D));
    await at(MIDNIGHT - 300_000);
    for (let i = 0; i < 3; i++) await submit(p, toks[i]);
    await at(MIDNIGHT + 20_000);
    const r = await submit(p, toks[3]);
    check("a cap that changes at midnight: the run keeps its own patrol's", r.status === 200 && ledger(p) === `${D}:4`, [r, ledger(p)]);
  }

  // ---- what is not proof ----
  {
    const p = await pilot();
    const { res } = await over(p, { live: null });
    check("a token without the live claim (older client, archive launch) is not proof", refused(res, p), res);
    const q = await pilot();
    const { res: qr } = await over(q, { live: D0 });
    check("a claim for another date is not signed", refused(qr, q), qr);
    const t = await pilot();
    const { res: tr } = await over(t, { send: { runToken: undefined } });
    check("no token, no late finish", refused(tr, t), tr);
    const o = await pilot();
    const { res: or } = await over(o, { send: { deviceId: crypto.randomUUID() } });
    check("another device cannot use it", or.status === 422 && rows(o).length === 0, or);
    const b = await pilot();
    await at(MIDNIGHT - 15_000);
    const bare = (await call("POST", "/api/run-token", { liveDaily: D })).body.token;
    await at(MIDNIGHT + 15_000);
    const br = await submit(b, bare);
    check("a token bound to no device is not proof", refused(br, b), br);
    const f = await pilot();
    const { tok } = await over(f, { send: { timeSurvived: 600 } });
    check("the wall-clock check still applies", rows(f).length === 0, rows(f));
    const [data, sig] = tok.split(".");
    const forged = { ...JSON.parse(Buffer.from(data, "base64url")), t: MIDNIGHT - 900_000 };
    const fr = await submit(f, `${Buffer.from(JSON.stringify(forged)).toString("base64url")}.${sig}`);
    check("an edited claim fails the signature", fr.status === 422 && fr.body.error === "invalid run token", fr);
    const a = await pilot();
    await at(MIDNIGHT + 5000);
    const late = await mint(a, D);
    await at(MIDNIGHT + 40_000);
    const ar = await submit(a, late);
    check("a launch after midnight cannot claim the closed patrol", refused(ar, a), ar);
  }

  // ---- window: 1200s ranked limit + 120s grace from launch, next patrol only ----
  {
    const p = await pilot();
    const { res } = await over(p, { before: 15, after: 1305 });
    check("a delayed submit at the edge of the window still files", res.status === 200 && days(p) === D, res);
    const q = await pilot();
    const { tok, res: qr } = await over(q, { before: 15, after: 1306 });
    check("one second later it is closed", refused(qr, q), qr);
    await at(MIDNIGHT + 86_400_000 + 10_000);
    const two = await submit(q, tok);
    check("two patrols later the token itself is expired, with a code the client knows", two.status === 422 && two.body.code === "RUN_TOKEN_EXPIRED" && rows(q).length === 0, two);
    const e = await pilot();
    const { res: er } = await over(e, { before: 1400, after: 5 });
    check("a token parked since long before midnight is closed at once", refused(er, e), er);

    await at(MIDNIGHT - 60_000);
    await setFlag("anticheat", true, D, { maxRankedSeconds: 300 });
    const s = await pilot();
    const { res: sr } = await over(s, { before: 15, after: 410 });
    check("the window follows anticheat maxRankedSeconds", refused(sr, s), sr);
    const ok = await pilot();
    const { res: okr } = await over(ok, { before: 15, after: 400 });
    check("and is open inside it", okr.status === 200 && days(ok) === D, okr);
    await at(MIDNIGHT - 60_000);
    await setFlag("anticheat", true, D, {});
  }

  // ---- unaffected paths ----
  {
    const p = await pilot();
    await at(MIDNIGHT - 120_000);
    const tok = await mint(p, D);
    await at(MIDNIGHT - 60_000);
    const r = await submit(p, tok);
    check("same-day submit is unchanged", r.status === 200 && days(p) === D && r.body.orders !== undefined, r);
    const l = await pilot();
    const lr = await submit(l, undefined, { dailyDate: undefined, liveLaunch: undefined, fairnessAware: undefined });
    check("legacy dateless, tokenless submit still files on today", lr.status === 200 && days(l) === D && rows(l)[0].verified === 0, lr);
    const past = await pilot();
    const pr = await submit(past, undefined, { dailyDate: D0, liveLaunch: undefined });
    check("free past-day filing still needs Gold", refused(pr, past, "PREMIUM_REQUIRED"), pr);
    const fut = await submit(past, undefined, { dailyDate: D1 });
    check("future patrols still need crew", fut.status === 403 && fut.body.code === "CREW_REQUIRED", fut);
  }

  // ---- off again ----
  await at(MIDNIGHT + 1000);
  await setFlag("daily.lateFinish", false, D1);
  {
    const p = await pilot();
    const { res } = await over(p);
    check("turned off for today: stops at once", refused(res, p), res);
  }
} catch (e) {
  check("run completed", false, `${e?.stack ?? e}\n${log}`);
} finally {
  child.removeAllListeners("exit");
  await new Promise((resolve) => {
    child.once("exit", resolve);
    child.kill();
  });
  fs.rmSync(tmp, { recursive: true, force: true }); // this run's own temp folder
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll late-finish server checks passed.");
