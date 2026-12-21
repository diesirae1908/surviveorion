/**
 * Today's local attempts and best belong to one account, also when a callsign changes hands.
 *
 * Offline. Runs the real Api over the real save.ts. Only fetch, storage and the clock are stand-ins.
 * Late ranks are in test-archive-isolation.ts, the native rule in test-native-practice.ts.
 * Run: npx tsx scripts/test-day-owner.ts
 */
import assert from "node:assert/strict";

const g = globalThis as any;
let store = new Map<string, string>();
g.localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
};
g.window = { location: { search: "", hostname: "x" } };

const RealDate = Date;
const NOON = RealDate.parse("2026-12-18T20:00:00Z");
let clock = NOON;
g.Date = class extends RealDate {
  constructor(...a: unknown[]) {
    super(...((a.length ? a : [clock]) as [number]));
  }
  static now(): number {
    return clock;
  }
};
const TODAY = "2026-12-18";
const KEY = "orion.dailyAttempts";

// --- fake service: the token names the account, the callsign can move ---
interface Account { callsign: string; joinedAt?: number; used: number; best: number }
let accounts: Record<string, Account> = {};
/** Accounts whose /api/me waits until the test lets it answer. */
let hold = new Set<string>();
let held: (() => void)[] = [];
g.fetch = (url: string, init: any) =>
  new Promise((res) => {
    const id = (init.headers.Authorization ?? "").replace("Bearer token-", "");
    const body = init.body ? JSON.parse(init.body) : {};
    const ok = (data: unknown): void => res({ ok: true, status: 200, json: async () => data });
    const user = (a: Account): object => ({ callsign: a.callsign, country: "CA" });
    if (url === "/api/auth/login" || url === "/api/auth/guest") {
      const [next, a] = Object.entries(accounts).find(([, v]) => v.callsign === body.callsign)!;
      // a new guest's reply carries its first key, as the server's does
      ok({ token: `token-${next}`, user: user(a), ...(url === "/api/auth/guest" ? { guestSecret: `key-${next}` } : {}) });
    } else if (url === "/api/me") {
      const a = { ...accounts[id] };
      const answer = (): void =>
        ok({ user: user(a), joinedAt: a.joinedAt, pendingFriends: id === "a" ? 2 : 0,
          dailyToday: { date: patrolDateStr(), used: a.used, best: a.best } });
      if (hold.has(id)) held.push(answer);
      else answer();
    } else ok({});
  });

const save = await import("../src/save");
const { patrolDateStr } = await import("../src/patrolDate");
const { Api } = await import("../src/api");

const A = 1_766_000_000_001;
const B = 1_766_000_000_002;
const flush = async (): Promise<void> => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};
const record = (): any => JSON.parse(store.get(KEY) ?? "null");
/** What the lobby shows: attempts left and today's best. */
const lobby = (): [number, number] => [save.dailyAttemptsLeft(3), save.dailyBestScoreToday()];
/** A run that starts; with a score it also finishes. Nothing here reaches the server. */
function fly(score?: number): void {
  save.useDailyAttempt();
  if (score !== undefined) save.recordDailyResult({ score, time: 60, maxMultiplier: 2, rank: null });
}
function fresh(): InstanceType<typeof Api> {
  store = new Map();
  clock = NOON;
  hold = new Set();
  held = [];
  accounts = {
    a: { callsign: "Alpha", joinedAt: A, used: 0, best: 0 },
    b: { callsign: "Bravo", joinedAt: B, used: 1, best: 7000 },
  };
  return new Api();
}
/** Account a flies three runs, best 12000, all filed. */
async function alphaDone(api: InstanceType<typeof Api>): Promise<void> {
  await api.login("Alpha", "x");
  fly(12000);
  fly(400);
  fly(300);
  Object.assign(accounts.a, { used: 3, best: 12000 });
  assert.deepEqual(lobby(), [0, 12000]);
}
/** On another device account a becomes Comet, then account b takes the name Alpha. */
function moveName(): void {
  accounts.a.callsign = "Comet";
  accounts.b.callsign = "Alpha";
}

async function test(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    console.log(`PASS  ${name}`);
  } catch (e) {
    process.exitCode = 1;
    console.log(`FAIL  ${name}: ${e instanceof Error ? e.message : e}`);
  }
}

await test("another account with the same callsign sees its own attempts and best", async () => {
  const api = fresh();
  await alphaDone(api);
  await api.logout();
  moveName();
  await api.login("Alpha", "x");
  assert.deepEqual(lobby(), [2, 7000]);
  assert.deepEqual([record().owner, record().ownerSince], ["alpha", B]);
  await api.logout();
  await api.login("Comet", "x");
  assert.deepEqual(lobby(), [0, 12000], "the first account is still done for the day");
});

await test("the app shell adopts another account with the same callsign", async () => {
  const api = fresh();
  await alphaDone(api);
  moveName();
  store.set("orion.session", "token-b");
  await api.adoptStoredSession();
  assert.deepEqual(lobby(), [2, 7000]);
});

await test("a different callsign still gets its own account's day", async () => {
  const api = fresh();
  await alphaDone(api);
  await api.logout();
  await api.login("Bravo", "x");
  assert.deepEqual(lobby(), [2, 7000]);
});

await test("same account: a quit and a failed submit survive a refresh, a reload and a new sign-in", async () => {
  let api = fresh();
  await api.login("Alpha", "x");
  fly();
  fly(900);
  Object.assign(accounts.a, { used: 1, best: 200 });
  await api.refreshAccount();
  assert.deepEqual(lobby(), [1, 900]);
  api = new Api();
  await api.init();
  assert.deepEqual(lobby(), [1, 900]);
  await api.logout();
  assert.deepEqual(lobby(), [1, 900]);
  await api.login("Alpha", "x");
  assert.deepEqual(lobby(), [1, 900]);
});

await test("same account after a rename keeps its local attempts", async () => {
  const api = fresh();
  await api.login("Alpha", "x");
  fly();
  fly(900);
  accounts.a.callsign = "Comet";
  await api.refreshAccount();
  assert.deepEqual(lobby(), [1, 900]);
  assert.deepEqual([record().owner, record().ownerSince], ["comet", A]);
});

await test("same account: runs filed on another device still count", async () => {
  const api = fresh();
  await api.login("Alpha", "x");
  fly(900);
  Object.assign(accounts.a, { used: 3, best: 5000 });
  await api.refreshAccount();
  assert.deepEqual(lobby(), [0, 5000]);
});

await test("a record without a usable creation time never gives attempts back", async () => {
  for (const owner of [{}, { owner: "alpha" }, { owner: "alpha", ownerSince: "x" }, { owner: "alpha", ownerSince: -1 }, { owner: "alpha", ownerSince: null }, { ownerSince: A }]) {
    const api = fresh();
    moveName();
    store.set(KEY, JSON.stringify({ date: TODAY, used: 3, best: null, ...owner }));
    await api.login("Alpha", "x");
    assert.equal(lobby()[0], 0, JSON.stringify(owner));
    assert.deepEqual([record().owner, record().ownerSince], ["alpha", B], "the next answer can tell the accounts apart");
  }
});

await test("an answer without a creation time falls back to the callsign", async () => {
  const api = fresh();
  await alphaDone(api);
  Object.assign(accounts.a, { joinedAt: undefined, used: 0, best: 0 });
  await api.refreshAccount();
  assert.deepEqual(lobby(), [0, 12000]);
  assert.equal(record().ownerSince, A);
  delete accounts.b.joinedAt;
  await api.login("Bravo", "x");
  assert.deepEqual([lobby(), record().ownerSince], [[2, 7000], undefined], "no creation time of the first account stays behind");
});

await test("a guest who saves a name keeps the run that was just flown", async () => {
  const api = fresh();
  fly();
  fly(500);
  await api.guestSignup("Alpha", "CA");
  assert.deepEqual(lobby(), [1, 500]);
  assert.equal(record().ownerSince, A);
});

await test("a launch names an ownerless day, never renames an owned one", async () => {
  fresh();
  const alpha = { owner: "alpha", ownerSince: A };
  assert.deepEqual(save.useDailyAttempt(TODAY, alpha), { date: TODAY, used: 1, best: null, ...alpha });
  save.useDailyAttempt(TODAY, { owner: "bravo", ownerSince: B });
  assert.deepEqual(record(), { date: TODAY, used: 2, best: null, ...alpha });
  store.delete(KEY);
  save.useDailyAttempt();
  assert.equal(record().owner, undefined, "a guest's launch names nobody");
});

await test("a nameless attempt goes back to whoever adopted it, only while the server does not count it, and only once each", async () => {
  for (const [used, left] of [[0, [1, 0, 0]], [1, [1, 1, 1]], [2, [2, 2, 2]]] as const) {
    const api = fresh();
    fly();
    const spent = save.useDailyAttempt();
    accounts.a.used = used;
    await api.login("Alpha", "x");
    assert.equal(record().used, 2);
    for (const count of left) {
      save.refundDailyAttempt(spent);
      assert.equal(record().used, count, `server ${used}`);
    }
  }
});

await test("an owned attempt never comes off another account, nor off a day adopted before this build", async () => {
  const api = fresh();
  await api.login("Alpha", "x");
  const spent = save.useDailyAttempt();
  await api.logout();
  await api.login("Bravo", "x");
  const theirs = store.get(KEY);
  save.refundDailyAttempt(spent);
  save.restoreDailyDay({ ...spent, used: 3 });
  assert.equal(store.get(KEY), theirs);
  store.set(KEY, JSON.stringify({ date: TODAY, used: 2, best: null, owner: "bravo", ownerSince: B }));
  save.refundDailyAttempt({ date: TODAY, used: 1, best: null });
  assert.equal(record().used, 2, "nothing says the nameless attempt is in there");
});

await test("a page another tab has replaced updates only its own account's day", async () => {
  for (const [stored, changes] of [
    [{ owner: "bravo", ownerSince: B }, false], [{}, false], [{ owner: "alpha", ownerSince: A }, true],
  ] as const) {
    const api = fresh();
    await api.login("Alpha", "x");
    store.set("orion.session", "token-b");
    store.set(KEY, JSON.stringify({ date: TODAY, used: 1, best: null, ...stored }));
    const before = store.get(KEY);
    Object.assign(accounts.a, { used: 2, best: 900 });
    await api.refreshAccount();
    if (changes) assert.deepEqual(lobby(), [1, 900]);
    else assert.equal(store.get(KEY), before);
    assert.equal(store.get("orion.session"), "token-b");
  }
});

await test("flights from before the profile are counted once, with what the device and the server know", async () => {
  // local count, server count, early launches, server count before the first of them was sent, total
  for (const [local, server, flown, from, total] of [
    [0, 0, 1, undefined, 1], [2, 1, 1, undefined, 3], [1, 2, 1, undefined, 3],
    [0, 1, 1, 0, 1], [0, 1, 2, 0, 2], [1, 2, 1, 1, 2], [2, 2, 1, 1, 3], [0, 3, 1, 0, 3], [1, 0, 0, undefined, 1],
  ]) {
    for (const owner of [{ owner: "alpha", ownerSince: A }, {}]) {
      fresh();
      store.set("orion.session", "token-a");
      store.set(KEY, JSON.stringify({ date: TODAY, used: local, best: null, ...owner }));
      accounts.a.used = server!;
      const api = new Api();
      const early = (api.signIn.early = { date: TODAY, used: flown!, best: null, from });
      await api.init();
      await api.refreshAccount();
      const at = JSON.stringify([local, server, flown, from, owner]);
      assert.deepEqual([record().used, record().owner], [total, "alpha"], at);
      assert.deepEqual(api.signIn.early, { ...early, day: api.signIn.early?.day }, "and never again");
    }
  }
});

await test("flights from before the profile go to their own sign-in's account and patrol only", async () => {
  const start = (token: string | null): InstanceType<typeof Api> => {
    fresh();
    store.set(KEY, JSON.stringify({ date: TODAY, used: 2, best: null, owner: "alpha", ownerSince: A }));
    if (token) store.set("orion.session", token);
    const api = new Api();
    api.signIn.early = { date: TODAY, used: 1, best: null };
    return api;
  };
  const other = start("token-a");
  store.set("orion.session", "token-b");
  await other.adoptStoredSession();
  assert.deepEqual([record().owner, record().used], ["bravo", 1], "another session's");
  const guest = start(null);
  await guest.login("Bravo", "x");
  assert.deepEqual([record().owner, record().used], ["bravo", 2], "a guest's follow the sign-in on the page");
  const stale = start("token-a");
  clock += 86_400_000;
  accounts.a.used = 0;
  await stale.init();
  assert.deepEqual([record().date === TODAY, save.loadDailyAttempts().used], [false, 0], "yesterday's");
});

await test("a guest's early flights skip a pilot overtaken by a newer sign-in, and only such a pilot", async () => {
  const start = (): InstanceType<typeof Api> => {
    const api = fresh();
    store.set(KEY, JSON.stringify({ date: TODAY, used: 2, best: null, owner: "comet", ownerSince: 5 }));
    api.signIn.early = { date: TODAY, used: 1, best: null };
    return api;
  };
  const day = (): unknown[] => [record().owner, record().used];
  const api = start();
  hold.add("a");
  const alpha = api.login("Alpha", "x");
  await flush();
  assert.equal(api.user?.callsign, "Alpha", "adopted, its profile still loading");
  await api.login("Bravo", "x");
  assert.deepEqual(day(), ["bravo", 2]);
  held[0]();
  await alpha;
  assert.deepEqual([api.user?.callsign, ...day()], ["Bravo", "bravo", 2], "the late profile changes nothing");

  // the page went on with Alpha, so the flight is Alpha's even if the profile never came
  const went = start();
  const answer = g.fetch;
  g.fetch = (url: string, init: any) => (url === "/api/me" ? Promise.reject(new TypeError("offline")) : answer(url, init));
  await went.login("Alpha", "x");
  g.fetch = answer;
  assert.deepEqual([went.user?.callsign, went.joinedAt, ...day()], ["Alpha", null, "comet", 2]);
  await went.login("Bravo", "x");
  assert.deepEqual(day(), ["bravo", 1], "not counted twice");
});

await test("a nameless attempt put back in a rebuilt record can still be handed back once", async () => {
  const api = fresh();
  const spent = save.useDailyAttempt();
  await api.login("Alpha", "x");
  const known = record();
  for (const who of ["Bravo", "Alpha"]) {
    await api.logout();
    await api.login(who, "x");
  }
  assert.equal(record().used, 0);
  assert.equal(save.restoreDailyDay(known).used, 1);
  for (const _ of [1, 2]) {
    save.refundDailyAttempt(spent);
    assert.deepEqual([record().owner, record().used], ["alpha", 0]);
  }
});

await test("a late account answer never replaces the next profile or its day", async () => {
  for (const moved of [false, true]) {
    const api = fresh();
    await alphaDone(api);
    hold.add("a");
    const late = api.refreshAccount();
    await flush();
    if (moved) moveName();
    await api.login(moved ? "Alpha" : "Bravo", "x");
    fly();
    const mine = record();
    const viewer = api.user;
    held[0]();
    await late;
    assert.equal(api.user, viewer);
    assert.deepEqual(record(), mine);
    assert.deepEqual(lobby(), [1, 7000]);
  }
});

for (const method of ["init", "refreshAccount", "refreshClipInbox"] as const) {
  await test(`signing out discards a late account answer from ${method}`, async () => {
    const api = fresh();
    await alphaDone(api);
    hold.add("a");
    const late = api[method]();
    await flush();
    assert.equal(held.length, 1);
    await api.logout();
    held[0]();
    await late;
    assert.equal(api.user, null);
    assert.equal(api.pendingFriends, 0);
    assert.equal(api.dailyToday, null);
  });
}

await test("reset: a new day, and only the newest past day names an owner", async () => {
  const api = fresh();
  await api.login("Alpha", "x");
  for (let day = 0; day < 4; day++) {
    fly(1000 + day);
    clock += 86_400_000;
    assert.deepEqual(lobby(), [3, 0]);
    await api.refreshAccount();
  }
  const history = save.loadDailyHistory();
  assert.equal(history.length, 4);
  assert.deepEqual(history.map((d) => [d.owner, d.ownerSince]), [["alpha", A], [undefined, undefined], [undefined, undefined], [undefined, undefined]]);
  assert.equal(save.loadDailyDay(history[0].date).ownerSince, A);
  assert.ok(![...store].some(([k, v]) => k !== "orion.session" && v.includes("token-")), "no session token in the day records");
});

if (!process.exitCode) console.log("\nAll day owner checks passed.");
