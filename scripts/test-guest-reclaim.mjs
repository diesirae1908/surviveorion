/**
 * ORION-SEC-02: pre-lock guest reclaim needs a matching session.
 * A startup repair (`reopenCallsign` with a country and no key) only binds that same guest, never creates one.
 * A guest's session moves on while they play; an expired one, or a registered pilot's, never does.
 * Run: node scripts/test-guest-reclaim.mjs
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "orion-guest-"));
const dbPath = path.join(tmp, "orion.db");
process.env.ORION_DB = dbPath;

const store = await import("../server/db.mjs");

let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` - ${detail}` : ""}`);
  if (!ok) failures++;
}

const legacy = store.createUser({ callsign: "LegacyPilot", country: "CA" });
check("pre-lock guest has null secret", legacy.guest_secret_hash == null);
const sessionToken = crypto.randomBytes(32).toString("hex");
store.createSession(legacy.id, sessionToken);

const other = store.createUser({ callsign: "OtherPilot", country: "US" });
const otherToken = crypto.randomBytes(32).toString("hex");
store.createSession(other.id, otherToken);

const lockedSecret = crypto.randomBytes(32).toString("hex");
const lockedHash = crypto.createHash("sha256").update(lockedSecret).digest("hex");
const locked = store.createUser({
  callsign: "LockedPilot",
  country: "CA",
  guestSecretHash: lockedHash,
});

// Startup repair fixtures: synthetic pilots in this run's own temporary database.
const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
function signedIn(user) {
  const token = crypto.randomBytes(32).toString("hex");
  store.createSession(user.id, token);
  return token;
}
const guest = (callsign) => signedIn(store.createUser({ callsign, country: "CA" }));
const repairToken = guest("RepairPilot");
const waitingToken = guest("WaitingPilot");
const vanishToken = guest("VanishPilot");
const renameToken = guest("RenamePilot");
const reusedToken = guest("ReusedPilot");
const lockedToken = signedIn(locked);
const registeredToken = signedIn(store.createUser({ callsign: "RegisteredPilot", passSalt: "x", passHash: "x" }));
const removed = store.createUser({ callsign: "RemovedPilot", country: "CA" });
const removedToken = signedIn(removed);
store.deleteUser(removed.id); // gone before the server starts

// --- a guest who keeps playing keeps their session ---
const DAY_MS = 24 * 3600 * 1000;
const realNow = Date.now;
const T0 = realNow();
const at = (days) => (Date.now = () => T0 + days * DAY_MS);
const expiry = (token) => store.db.prepare(`SELECT expires_at AS e FROM sessions WHERE token = ?`).get(token)?.e;
const written = () => store.db.prepare(`SELECT total_changes() AS n`).get().n;
const linked = (n, how) => store.createUser({ callsign: `Linked${n}`, country: "CA", ...how });
at(0);
const daily = store.createUser({ callsign: "DailyGuest", country: "CA", guestSecretHash: sha256("daily") });
const dailyToken = signedIn(daily);
const idleToken = guest("IdleGuest");
const registered = [
  linked("Password", { passSalt: "x", passHash: "x" }),
  linked("Google", { googleSub: "g-1" }),
  linked("Apple", { appleSub: "a-1" }),
  linked("Clerk", { clerkSub: "c-1" }),
].map((u) => ({ token: signedIn(u), u }));

at(29);
const user29 = store.getSessionUser(dailyToken);
check("session: a guest on day 29 is signed in", user29?.id === daily.id);
check("session: the user row carries nothing of the session", !!user29 && !("session_expires_at" in user29) && !("expires_at" in user29));
check("session: it now runs 30 days from that use", expiry(dailyToken) === T0 + 59 * DAY_MS, expiry(dailyToken) - T0);
at(45);
check("session: used on day 29, still good on day 45", store.getSessionUser(dailyToken)?.id === daily.id);
check("session: an unused one is over after 30 days", !store.getSessionUser(idleToken) && expiry(idleToken) === T0 + 30 * DAY_MS);

let before = written();
for (let h = 0; h < 24; h++) {
  at(45 + h / 24);
  store.getSessionUser(dailyToken);
}
check("session: a day of requests writes nothing more", written() === before && expiry(dailyToken) === T0 + 75 * DAY_MS, written() - before);
at(46);
for (let i = 0; i < 20; i++) store.getSessionUser(dailyToken);
check("session: the next day writes once", written() === before + 1 && expiry(dailyToken) === T0 + 76 * DAY_MS, written() - before);

at(75.999);
store.db.exec(`CREATE TRIGGER no_extension BEFORE UPDATE ON sessions BEGIN SELECT RAISE(ABORT, 'simulated: disk full'); END`);
const logged = console.error;
let said = 0;
console.error = () => said++;
let survived = null;
try {
  survived = store.getSessionUser(dailyToken);
} catch {
  // reported below
}
console.error = logged;
store.db.exec(`DROP TRIGGER no_extension`);
check("session: an extension that fails is logged and fails no request", survived?.id === daily.id && said === 1 && expiry(dailyToken) === T0 + 76 * DAY_MS);

at(76);
check("session: at its end it is over, and use never revives it", !store.getSessionUser(dailyToken) && !store.getSessionUser(dailyToken) && expiry(dailyToken) === T0 + 76 * DAY_MS);
Date.now = realNow; // the pilots above are still signed in then
store.db.prepare(`UPDATE sessions SET expires_at = ? WHERE token = ?`).run(T0 - 1, dailyToken);
store.purgeExpiredSessions();
check("session: and it is pruned as before", expiry(dailyToken) === undefined && expiry(idleToken) !== undefined);

// a database locked by another process: each try waits for the lock, so after one failure none is made for a minute
{
  const [a, b] = [guest("LockedOne"), guest("LockedTwo")];
  const minute = 1 / 1440;
  at(5);
  const lock = new DatabaseSync(dbPath);
  lock.exec("BEGIN IMMEDIATE");
  store.db.exec("PRAGMA busy_timeout = 20");
  console.error = () => said++;
  said = 0;
  let known = 0;
  for (let i = 0; i < 10; i++) for (const t of [a, b]) known += store.getSessionUser(t) ? 1 : 0;
  check("session: with the database locked every request goes on, and one try is made for all of them", known === 20 && said === 1, [known, said]);
  at(5 + 0.9 * minute);
  store.getSessionUser(b);
  check("session: none before a minute is over", said === 1, said);
  at(5 + 1.1 * minute);
  store.getSessionUser(b);
  store.getSessionUser(a);
  check("session: then one more", said === 2, said);
  lock.exec("ROLLBACK");
  lock.close();
  at(5 + 2.2 * minute);
  store.getSessionUser(a);
  store.getSessionUser(b);
  check("session: and once it is free both are extended", [a, b].every((t) => Math.abs(expiry(t) - (Date.now() + 30 * DAY_MS)) < 1000) && said === 2, said);
  console.error = logged;
  store.db.exec("PRAGMA busy_timeout = 5000");
  Date.now = realNow;
}

for (const { token, u } of registered) {
  at(0);
  store.createSession(u.id, `${token}-new`);
  before = written();
  at(29);
  const known = store.getSessionUser(`${token}-new`)?.id === u.id;
  const kept = written() === before && expiry(`${token}-new`) === T0 + 30 * DAY_MS;
  at(30);
  check(`session: ${u.callsign} keeps the end it was given`, known && kept && !store.getSessionUser(`${token}-new`));
}
Date.now = realNow;
// over HTTP: a session created 29 days ago, used once below, and one that ended yesterday
const oldToken = guest("OldGuest");
const overToken = guest("OverGuest");
store.db.prepare(`UPDATE sessions SET expires_at = ? WHERE token = ?`).run(T0 + DAY_MS, oldToken);
store.db.prepare(`UPDATE sessions SET expires_at = ? WHERE token = ?`).run(T0 - DAY_MS, overToken);

store.db.close();

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const addr = s.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      s.close((err) => (err ? reject(err) : resolve(port)));
    });
    s.on("error", reject);
  });
}

const port = await freePort();
// lets the repair checks below each come from an address of their own: the limit is per address
const edgeSecret = crypto.randomBytes(32).toString("hex");
const child = spawn(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "server", "index.mjs")], {
  env: {
    ...process.env,
    ORION_DB: dbPath,
    PORT: String(port),
    ORION_SERVE_DIST: "",
    ORION_PREMIUM_SANDBOX: "",
    ORION_CF_ORIGIN_SECRET: edgeSecret,
  },
  stdio: ["ignore", "pipe", "pipe"],
});

function waitForListen() {
  return new Promise((resolve, reject) => {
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
      buf += c.toString();
    });
    child.on("exit", (code) => {
      clearTimeout(t);
      reject(new Error(`server exited ${code}: ${buf}`));
    });
  });
}

try {
  await waitForListen();
  const origin = `http://127.0.0.1:${port}`;

  async function postGuest({ callsign, country = "CA", guestSecret, token }) {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${origin}/api/auth/guest`, {
      method: "POST",
      headers,
      body: JSON.stringify({ callsign, country, guestSecret }),
    });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  }

  const noSession = await postGuest({ callsign: "LegacyPilot" });
  check(
    "pre-lock guest without session is 409",
    noSession.status === 409 && noSession.body.error === "that callsign is taken, pick another name",
    `status ${noSession.status}`,
  );

  const { DatabaseSync } = await import("node:sqlite");
  const peek = new DatabaseSync(dbPath, { readOnly: true });
  const afterNoSession = peek.prepare(`SELECT guest_secret_hash AS h FROM users WHERE id = ?`).get(legacy.id);
  check("409 does not bind a secret", afterNoSession.h == null);
  peek.close();

  const wrongSession = await postGuest({ callsign: "LegacyPilot", token: otherToken });
  check(
    "pre-lock guest with another user's session is 409",
    wrongSession.status === 409 && wrongSession.body.error === "that callsign is taken, pick another name",
  );

  const withSession = await postGuest({ callsign: "LegacyPilot", token: sessionToken });
  check(
    "pre-lock guest with matching session binds a secret",
    withSession.status === 200 &&
      typeof withSession.body.guestSecret === "string" &&
      withSession.body.guestSecret.length >= 32 &&
      withSession.body.existing === true,
    `status ${withSession.status}`,
  );

  const peek2 = new DatabaseSync(dbPath, { readOnly: true });
  const afterBind = peek2.prepare(`SELECT guest_secret_hash AS h FROM users WHERE id = ?`).get(legacy.id);
  check("matching session wrote guest_secret_hash", typeof afterBind.h === "string" && afterBind.h.length === 64);
  peek2.close();

  const second = await postGuest({ callsign: "LegacyPilot", token: sessionToken });
  check(
    "second bind without the new secret is 409",
    second.status === 409 && second.body.error === "that callsign is taken, pick another name",
  );

  const reclaim = await postGuest({
    callsign: "LegacyPilot",
    guestSecret: withSession.body.guestSecret,
  });
  check("reclaim with bound secret is 200", reclaim.status === 200 && reclaim.body.existing === true);

  const lockedOk = await postGuest({ callsign: "LockedPilot", guestSecret: lockedSecret });
  check("locked guest with secret is 200", lockedOk.status === 200 && lockedOk.body.existing === true);

  const lockedNo = await postGuest({ callsign: "LockedPilot" });
  check("locked guest without secret is 409", lockedNo.status === 409);

  const fresh = await postGuest({ callsign: "BrandNewPilot" });
  check(
    "new guest still mints a secret",
    fresh.status === 200 && fresh.body.existing === false && typeof fresh.body.guestSecret === "string",
  );

  // --- startup repair: binds the same guest or refuses, never creates ---
  const fixture = new DatabaseSync(dbPath);
  fixture.exec("PRAGMA busy_timeout = 5000");
  const row = (name) => fixture.prepare(`SELECT * FROM users WHERE callsign_lower = ?`).get(name.toLowerCase());
  const pilots = () => fixture.prepare(`SELECT COUNT(*) AS n FROM users`).get().n;
  let address = 0;

  /**
   * One POST with exactly these fields. `during` runs once the server has read the session and is
   * waiting for the body: it answers /api/config only after the handler got that far.
   */
  const send = (fields, { token, during, ip = `203.0.113.${++address}` } = {}) =>
    new Promise((resolve, reject) => {
      const data = JSON.stringify(fields);
      const req = http.request(`${origin}/api/auth/guest`, {
        method: "POST",
        timeout: 8000,
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(data),
          Expect: "100-continue",
          "x-orion-cf-secret": edgeSecret,
          "cf-connecting-ip": ip,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
      req.on("continue", async () => {
        try {
          if (during) {
            await (await fetch(`${origin}/api/config`)).arrayBuffer();
            during();
          }
          req.end(data);
        } catch (e) {
          req.destroy(e);
        }
      });
      req.on("response", (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
      });
      req.on("timeout", () => req.destroy(new Error("repair request timed out")));
      req.on("error", reject);
      req.flushHeaders();
    });
  /** Refused with this status, nothing handed out, no pilot added or removed (`gone`: by `during`). */
  async function refused(name, status, fields, opts = {}, gone = 0) {
    const before = pilots();
    const r = await send(fields, opts);
    check(
      `repair: ${name} is ${status}`,
      r.status === status && !r.body.token && !r.body.guestSecret && pilots() === before + gone,
      `status ${r.status}, pilots ${before} to ${pilots()}`,
    );
  }

  const total = pilots();
  const repaired = await send({ reopenCallsign: "repairpilot", country: "CA" }, { token: repairToken });
  check(
    "repair: the same guest gets a first secret, whatever the case",
    repaired.status === 200 &&
      repaired.body.existing === true &&
      repaired.body.user?.callsign === "RepairPilot" &&
      typeof repaired.body.token === "string" &&
      typeof repaired.body.guestSecret === "string" &&
      row("RepairPilot").guest_secret_hash === sha256(repaired.body.guestSecret) &&
      pilots() === total,
    `status ${repaired.status}`,
  );
  const bound = row("RepairPilot").guest_secret_hash;
  await refused("a second one", 409, { reopenCallsign: "RepairPilot", country: "CA" }, { token: repaired.body.token });
  check("repair: a bound secret is not replaced", !!bound && row("RepairPilot").guest_secret_hash === bound);
  const back = await send({ callsign: "RepairPilot", country: "CA", guestSecret: repaired.body.guestSecret });
  check("repair: its secret reclaims the guest", back.status === 200 && back.body.existing === true && !back.body.guestSecret);

  await refused("an account already removed", 409, { reopenCallsign: "RemovedPilot", country: "CA" }, { token: removedToken });
  check("repair: the removed name is not created again", !row("RemovedPilot"));
  // the session was still good when the request arrived
  await refused("an account removed before the body", 409, { reopenCallsign: "VanishPilot", country: "CA" }, {
    token: vanishToken,
    during: () => fixture.prepare(`DELETE FROM users WHERE callsign_lower = 'vanishpilot'`).run(),
  }, -1);
  check("repair: that name is not created again", !row("VanishPilot"));
  const rename = (from, to) =>
    fixture.prepare(`UPDATE users SET callsign = ?, callsign_lower = ? WHERE callsign_lower = ?`).run(to, to.toLowerCase(), from.toLowerCase());
  await refused("an account renamed before the body", 409, { reopenCallsign: "RenamePilot", country: "CA" }, {
    token: renameToken,
    during: () => rename("RenamePilot", "RenamedPilot"),
  });
  check("repair: the old name is not created, the renamed guest is untouched", !row("RenamePilot") && row("RenamedPilot")?.guest_secret_hash === null);
  await refused("the old name after a rename", 409, { reopenCallsign: "RenamePilot", country: "CA" }, { token: renameToken });
  await refused("a name another guest took before the body", 409, { reopenCallsign: "ReusedPilot", country: "CA" }, {
    token: reusedToken,
    during: () => {
      rename("ReusedPilot", "EarlierPilot");
      fixture.prepare(`INSERT INTO users (callsign, callsign_lower, created_at) VALUES ('ReusedPilot', 'reusedpilot', 1)`).run();
    },
  }, 1);
  check("repair: neither guest got a secret", row("ReusedPilot").guest_secret_hash === null && row("EarlierPilot").guest_secret_hash === null);

  const waiting = { reopenCallsign: "WaitingPilot", country: "CA" };
  await refused("no session", 409, waiting);
  await refused("an unknown session", 409, waiting, { token: "not-a-session" });
  await refused("another pilot's session", 409, waiting, { token: otherToken });
  await refused("a locked guest", 409, { reopenCallsign: "LockedPilot", country: "CA" }, { token: lockedToken });
  await refused("a registered pilot", 409, { reopenCallsign: "RegisteredPilot", country: "CA" }, { token: registeredToken });
  check(
    "repair: neither of those changed",
    row("LockedPilot").guest_secret_hash === lockedHash && row("RegisteredPilot").guest_secret_hash === null,
  );
  for (const value of [null, "", "ab", "bad!name", 5, true, {}, ["WaitingPilot"]]) {
    await refused(`the name ${JSON.stringify(value)}`, 400, { reopenCallsign: value, country: "CA" }, { token: waitingToken });
  }
  // A reopen and a signup are separate requests: a body with both names is refused before either.
  for (const [name, fields] of Object.entries({
    "its own callsign": { ...waiting, callsign: "WaitingPilot" },
    "a new callsign": { ...waiting, callsign: "MixedPilot" },
    "a null repair and a new callsign": { reopenCallsign: null, callsign: "MixedPilot", country: "CA" },
  })) {
    await refused(`mixed with ${name}`, 400, fields, { token: waitingToken });
  }
  // The explicit reopen of a locked guest is the same field with its key: it reopens, hands out nothing new.
  const reopened = await send({ reopenCallsign: "LockedPilot", country: "CA", guestSecret: lockedSecret });
  check(
    "reopen: a locked guest's own key reopens it without a new secret",
    reopened.status === 200 && reopened.body.existing === true && !reopened.body.guestSecret &&
      row("LockedPilot").guest_secret_hash === lockedHash,
    `status ${reopened.status}`,
  );
  await refused("a reopen with another device's secret", 409, { reopenCallsign: "LockedPilot", country: "", guestSecret: "f".repeat(64) });
  await refused("a reopen of a name nobody has", 409, { reopenCallsign: "NobodyPilot", country: "", guestSecret: lockedSecret });
  await refused("a reopen of a registered pilot", 409, { reopenCallsign: "RegisteredPilot", country: "", guestSecret: lockedSecret });
  check("reopen: none of those was created or changed", !row("NobodyPilot") && row("LockedPilot").guest_secret_hash === lockedHash);
  await refused("a secret alone", 400, { guestSecret: lockedSecret });

  const me = async (token) => (await fetch(`${origin}/api/me`, { headers: { Authorization: `Bearer ${token}` } })).status;
  const ends = (token) => fixture.prepare(`SELECT expires_at AS e FROM sessions WHERE token = ?`).get(token)?.e;
  check("session over HTTP: a guest's last day moves on by use", (await me(oldToken)) === 200 && ends(oldToken) > Date.now() + 29.9 * DAY_MS);
  check("session over HTTP: one that ended stays ended", (await me(overToken)) === 401 && !(ends(overToken) > Date.now()));
  check("repair: no mixed name was created", !row("MixedPilot"));

  // refused repairs count toward the same limit as signups
  const ip = "198.51.100.1";
  const statuses = [];
  for (let i = 0; i < 10; i++) statuses.push((await send({ reopenCallsign: null, country: "CA" }, { ip })).status);
  check("repair: ten in a minute are read", statuses.every((st) => st === 400), statuses.join(" "));
  await refused("one past the limit", 429, waiting, { token: waitingToken, ip });

  check("repair: every refusal left the guest without a secret", row("WaitingPilot").guest_secret_hash === null);
  const atLast = await send(waiting, { token: waitingToken });
  check("repair: and their own request still works", atLast.status === 200 && atLast.body.existing === true && !!atLast.body.guestSecret);

  const signup = await send({ callsign: "SecondPilot", country: "CA" }, { token: otherToken });
  check(
    "an explicit signup with a session held still creates a pilot",
    signup.status === 200 && signup.body.existing === false && !!signup.body.guestSecret && !!row("SecondPilot"),
    `status ${signup.status}`,
  );
  fixture.close();
} finally {
  child.kill("SIGTERM");
}

if (failures) {
  console.log(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("PASS  pre-lock guest reclaim requires matching session");
