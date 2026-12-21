/**
 * Challenge links when pilots share one browser: a pilot only ever shares their own link, and a
 * failed challenge request never blocks the next launch.
 *
 * Offline. Lifts the real challenge, launch and rank functions out of main.ts (it boots the game
 * on import, see test-result-board.ts) and runs them over the real Api, save.ts, challenge.ts and
 * share.ts. Only fetch, the screens and the clock are stand-ins.
 * Run: npx tsx scripts/test-challenge-pilots.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { transformWithOxc } from "vite";

const g = globalThis as any;
const kv = (): any => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
  };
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
const TOMORROW = "2026-12-19";

// --- fake service: answers by bearer token, like the real one. The token names the account, whose callsign can change ---
const PLAIN = "surviveorion.com";
const CODES: Record<string, string> = {
  [`Alpha ${TODAY}`]: "AAAAAAA", [`Bravo ${TODAY}`]: "BBBBBBB",
  [`Alpha ${TOMORROW}`]: "AAAAAA2", [`Bravo ${TOMORROW}`]: "BBBBBB2",
};
const link = (pilot: string, date = TODAY): string => `https://surviveorion.com/c/${CODES[`${pilot} ${date}`]}`;
/** Current callsign -> account, for names that moved. Any other callsign is its own account. */
let owners: Record<string, string> = {};
const callsignOf = (account: string): string => Object.keys(owners).find((c) => owners[c] === account) ?? account;
interface Mint { pilot: string; answer: (over?: object) => Promise<void>; fail: () => Promise<void> }
let mints: Mint[] = [];
/** Hold mint answers until the test gives them. */
let holdMints = false;
/** Requests to these paths fail in transport. */
let down: RegExp | null = null;
const flush = async (): Promise<void> => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};
g.fetch = (url: string, init: any) =>
  new Promise((res, rej) => {
    const ok = (data: unknown): void => res({ ok: true, status: 200, json: async () => data });
    const pilot = (init.headers.Authorization ?? "").replace("Bearer token-", "");
    const body = init.body ? JSON.parse(init.body) : {};
    if (url === "/api/challenge") {
      const r = { active: true, url: link(pilot, patrolDateStr()), patrolDate: patrolDateStr() };
      const m: Mint = {
        pilot,
        answer: (over = {}) => (ok({ ...r, ...over }), flush()),
        fail: () => (rej(new TypeError("offline")), flush()),
      };
      mints.push(m);
      if (down?.test(url)) void m.fail();
      else if (!holdMints) void m.answer();
    } else if (down?.test(url)) rej(new TypeError("offline"));
    else if (url === "/api/auth/login")
      ok({ token: `token-${owners[body.callsign] ?? body.callsign}`, user: { callsign: body.callsign, country: "CA" } });
    else if (url === "/api/me" && init.method === "PATCH") {
      owners[body.callsign] = pilot;
      ok({ user: { callsign: body.callsign, country: "CA" } });
    } else if (url === "/api/me") ok({ user: { callsign: callsignOf(pilot), country: "CA" }, joinedAt: pilot.length + pilot.charCodeAt(0), dailyToday: { date: patrolDateStr(), used: 1, best: 100 } });
    else if (/^\/api\/challenge\/\w{7}$/.test(url))
      ok({ active: true, status: "live", self: false, callsign: "Ace", score: 900, patrolDate: patrolDateStr(), patrolNumber: 1 });
    else ok({});
  });

g.localStorage = kv();
g.sessionStorage = kv();
const save = await import("../src/save");
const challenge = await import("../src/challenge");
const { patrolDateStr } = await import("../src/patrolDate");
const { shareLastLine } = await import("../src/share");
const { Api } = await import("../src/api");

const main = (await transformWithOxc(fs.readFileSync(new URL("../src/main.ts", import.meta.url), "utf8"), "main.ts")).code;
const fns = (main.match(/^(?:async )?function \w+\([\s\S]*?^}/gm) ?? []).filter((f) =>
  /^(?:async )?function (?:\w*[cC]hallenge\w*|beginLaunch|pilotStillOn|renderRankResult|currentPilot|knownPilot|pilotOwner|fitsPilot|holdsDay|pilotDay|rankedAttemptsLeft|earlyFlights|catchUpDays|budgetUnchecked|holdLaunch|checkBudget|launchPilot|scoreGoesFirst)\(/.test(f),
);
const names = fns.map((f) => /function (\w+)/.exec(f)![1]);
for (const n of ["prefetchChallengeMint", "challengeShareExtras", "loadChallengeTarget", "beginLaunch", "renderRankResult"])
  assert.ok(names.includes(n), `main.ts no longer has ${n}()`);
const state = main.match(/^(?:let (?:challenge|runChallenge|mint)\w+|const MINT_\w+) = .*;$/gm)!.join("\n");

type Call = Record<string, (...a: any[]) => any>;
/** A page load. Storage survives it unless `fresh`. */
function load(fresh = true): { env: any; call: Call } {
  if (fresh) {
    g.localStorage = kv();
    g.sessionStorage = kv();
    clock = NOON;
  }
  mints = [];
  owners = {};
  holdMints = false;
  down = null;
  const noop = (): void => {};
  const env: any = {
    ...save, ...challenge, patrolDateStr, api: new Api(),
    DAILY_ONLY: true, IS_NATIVE_PLAY: false, NATIVE_ARCHIVE: false, NATIVE_AUTO: null, webArchiveDate: null,
    PREVIEW_ACTIVE: false, PREVIEW_FLAGS: {}, arrivalChallengeCode: null,
    isAppBinary: () => false, isArchiveRun: () => false, isTouchDevice: () => false,
    TiltControl: { supported: () => false }, controls: {}, shouldShowControlModal: () => false,
    shouldSkipFirstFlightForChallenge: () => false, shouldStartFirstFlight: () => false, dailyLaunchBlocked: () => false,
    clientFlagsSnapshot: () => ({
      funnel: null,
      challenge: { mint: true, lobbyBanner: true, paceTarget: true, resultLine: true, challengeBack: true, ogMeta: true },
    }),
    state: "menu", finishedRun: null, latestDailyResult: null, pageDay: null, activeFlight: {}, launchCheck: null, unlimitedDailyRuns: () => false,
    ensureSessionRecording: noop, showMenu: noop, launches: 0, toasts: 0,
    // merged launch state: no briefing up, no preview chosen
    briefingOpen: false, pendingPreview: false, refreshPreviewActive: noop, briefingHoldsBudget: () => false,
    previewChoiceOver: () => env.pendingPreview && !env.PREVIEW_ACTIVE, // as main.ts
    doLaunch: () => void env.launches++, ui: { toast: () => void env.toasts++ },
  };
  const scope = new Proxy(env, {
    has: (_t, k) => typeof k === "string" && !(k in globalThis && !(k in env)),
    get: (t, k) => {
      if (typeof k === "symbol") return undefined;
      if (!(k in t)) throw new Error(`test needs a stand-in for "${k}" (new dependency in main.ts)`);
      return t[k];
    },
  });
  return { env, call: new Function("scope", `with (scope) { ${state}\n${fns.join("\n")}\nreturn { ${names.join(", ")} }; }`)(scope) };
}
type Page = ReturnType<typeof load>;

/** A ranked score of the signed-in pilot reaches the board: the real forced mint path. */
async function saveScore(t: Page, score = 500): Promise<void> {
  save.recordDailyResult({ score, time: 30, maxMultiplier: 1, rank: null, attempt: 1 });
  t.call.renderRankResult({ dailyRank: 1 }, { day: patrolDateStr(), countsToday: true, score, share: null }, t.env.activeFlight);
  await flush();
}
const lobby = async (t: Page): Promise<void> => {
  void t.call.prefetchChallengeMint();
  await flush();
};
const shared = (t: Page): string => shareLastLine({ ...t.call.challengeShareExtras(null) } as any);
const sharesOwn = (t: Page, pilot: string, date = TODAY): void => assert.equal(shared(t), `Beat it: ${link(pilot, date)}`);
const sharesPlain = (t: Page): void => assert.ok(!shared(t).includes("/c/") && shared(t).includes(PLAIN), shared(t));
const pilots = (): string => mints.map((m) => m.pilot).join(" ");

async function test(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    console.log(`PASS  ${name}`);
  } catch (e) {
    process.exitCode = 1;
    console.log(`FAIL  ${name}: ${e instanceof Error ? e.message : e}`);
  }
}

await test("signed out after a mint: the share is plain", async () => {
  const t = load();
  await t.env.api.login("Alpha", "x");
  await saveScore(t);
  sharesOwn(t, "Alpha");
  await t.env.api.logout();
  sharesPlain(t);
  await lobby(t);
  assert.equal(pilots(), "Alpha", "no mint while signed out");
});

await test("second pilot on the same patrol mints and shares their own link", async () => {
  const t = load();
  await t.env.api.login("Alpha", "x");
  await saveScore(t);
  await t.env.api.logout();
  await t.env.api.login("Bravo", "x");
  sharesPlain(t);
  await saveScore(t);
  assert.equal(pilots(), "Alpha Bravo");
  sharesOwn(t, "Bravo");
});

await test("late answer for the first pilot never blocks or replaces the second pilot's link", async () => {
  for (const alphaFirst of [true, false]) {
    const t = load();
    holdMints = true;
    await t.env.api.login("Alpha", "x");
    await saveScore(t);
    await t.env.api.logout();
    await t.env.api.login("Bravo", "x");
    await saveScore(t);
    assert.equal(pilots(), "Alpha Bravo", "the open request of Alpha does not hold Bravo back");
    if (alphaFirst) {
      await mints[0].answer();
      sharesPlain(t);
      await saveScore(t);
      assert.equal(pilots(), "Alpha Bravo", "Bravo's own request is still the one in flight");
      await mints[1].answer();
    } else {
      await mints[1].answer();
      await mints[0].answer();
    }
    sharesOwn(t, "Bravo");
  }
});

/** On another device Alpha takes the name Comet, then Bravo's account takes the name Alpha. */
const moveName = (): void => void (owners = { Comet: "Alpha", Alpha: "Bravo" });

await test("another account with the same callsign mints and shares its own link", async () => {
  const t = load();
  await t.env.api.login("Alpha", "x");
  await saveScore(t);
  sharesOwn(t, "Alpha");
  await t.env.api.logout();
  moveName();
  await t.env.api.login("Alpha", "x");
  sharesPlain(t);
  await saveScore(t, 900);
  assert.equal(pilots(), "Alpha Bravo");
  sharesOwn(t, "Bravo");
});

await test("late answer for an account never reaches another account with the same callsign", async () => {
  for (const oldFirst of [true, false]) {
    const t = load();
    holdMints = true;
    await t.env.api.login("Alpha", "x");
    await saveScore(t);
    await t.env.api.logout();
    moveName();
    await t.env.api.login("Alpha", "x");
    if (oldFirst) {
      await mints[0].answer();
      sharesPlain(t);
    }
    await saveScore(t, 900);
    await saveScore(t, 950);
    assert.equal(pilots(), "Alpha Bravo", "one request for the new account");
    sharesPlain(t);
    await mints[1].answer();
    if (!oldFirst) await mints[0].answer();
    sharesOwn(t, "Bravo");
  }
});

await test("the app shell adopts another account with the same callsign: its own link", async () => {
  const t = load();
  await t.env.api.login("Alpha", "x");
  await saveScore(t);
  moveName();
  g.localStorage.setItem("orion.session", "token-Alpha");
  await t.env.api.adoptStoredSession();
  sharesOwn(t, "Alpha");
  g.localStorage.setItem("orion.session", "token-Bravo");
  await t.env.api.adoptStoredSession();
  assert.equal(t.env.api.user.callsign, "Alpha");
  sharesPlain(t);
  await saveScore(t, 900);
  sharesOwn(t, "Bravo");
});

await test("a pilot who renames keeps the link, with no new request", async () => {
  const t = load();
  await t.env.api.login("Alpha", "x");
  await saveScore(t);
  await t.env.api.updateProfile({ callsign: "Comet" });
  sharesOwn(t, "Alpha");
  await t.env.api.refreshAccount();
  await lobby(t);
  sharesOwn(t, "Alpha");
  assert.equal(mints.length, 1);
});

await test("the one lobby try belongs to one pilot", async () => {
  const t = load();
  await t.env.api.login("Alpha", "x");
  down = /challenge$/;
  await lobby(t);
  await lobby(t);
  assert.equal(pilots(), "Alpha", "no second lobby try for the same pilot");
  await t.env.api.logout();
  await t.env.api.login("Bravo", "x");
  down = null;
  await lobby(t);
  assert.equal(pilots(), "Alpha Bravo");
  sharesOwn(t, "Bravo");
});

await test("same pilot: one request per sign-in, asked again after a reload or a new sign-in", async () => {
  let t = load();
  holdMints = true;
  await t.env.api.login("Alpha", "x");
  await lobby(t);
  await saveScore(t);
  assert.equal(mints.length, 1, "the open request is reused");
  await mints[0].answer();
  await saveScore(t, 600);
  assert.equal(mints.length, 1, "the cached link is reused");
  t = load(false);
  await t.env.api.init();
  sharesPlain(t);
  await lobby(t);
  await lobby(t);
  sharesOwn(t, "Alpha");
  assert.equal(mints.length, 1, "the reloaded page asks once");
  await t.env.api.logout();
  await t.env.api.login("Alpha", "x");
  sharesPlain(t);
  await saveScore(t);
  await lobby(t);
  sharesOwn(t, "Alpha");
  assert.equal(mints.length, 2, "the new sign-in asks once");
});

await test("same pilot: a saved score retries after a failed lobby try", async () => {
  const t = load();
  await t.env.api.login("Alpha", "x");
  down = /challenge$/;
  await lobby(t);
  down = null;
  sharesPlain(t);
  await saveScore(t);
  assert.equal(mints.length, 2);
  sharesOwn(t, "Alpha");
});

await test("reset: yesterday's link and open request are left behind", async () => {
  const t = load();
  await t.env.api.login("Alpha", "x");
  await saveScore(t);
  clock += 86_400_000;
  sharesPlain(t);
  await saveScore(t);
  sharesOwn(t, "Alpha", TOMORROW);

  const u = load();
  holdMints = true;
  await u.env.api.login("Alpha", "x");
  await saveScore(u);
  clock += 86_400_000;
  await saveScore(u);
  assert.equal(mints.length, 2, "a request from before the reset does not hold the new patrol back");
  await mints[0].answer();
  sharesPlain(u);
  await mints[1].answer({ patrolDate: TODAY });
  sharesPlain(u);
});

await test("a link stored by an older bundle is never shared, and none is stored now", async () => {
  for (const old of [link("Alpha"), JSON.stringify({ pilot: "bravo", url: link("Alpha") })]) {
    const t = load();
    const key = `orion.challenge.mint.${TODAY}`;
    g.sessionStorage.setItem(key, old);
    await t.env.api.login("Bravo", "x");
    sharesPlain(t);
    await lobby(t);
    sharesOwn(t, "Bravo");
    assert.equal(g.sessionStorage.getItem(key), old);
  }
});

await test("a failed challenge request leaves the Daily open", async () => {
  const cases: [string, (t: Page) => unknown][] = [
    ["resolve", (t) => (challenge.storeChallengeContext(g.sessionStorage, "9P4RTVW"), t.call.loadChallengeTarget())],
    ["mint", (t) => lobby(t)],
    ["event", (t) => t.call.fireChallengeEvent("9P4RTVW", "shared")],
  ];
  for (const [name, run] of cases) {
    const t = load();
    await t.env.api.login("Alpha", "x");
    let tried = 0;
    down = { test: (u: string) => u.startsWith("/api/challenge") && ++tried > 0 } as unknown as RegExp;
    await run(t);
    await flush();
    assert.ok(tried > 0, `${name}: request went out`);
    assert.equal(t.env.api.online, true, `${name}: still online`);
    t.call.beginLaunch(true);
    assert.deepEqual([t.env.launches, t.env.toasts], [1, 0], `${name}: the Daily launches`);
  }
});

await test("an ordinary failed request still closes the Daily until the service answers", async () => {
  const t = load();
  down = /./;
  await t.env.api.dailyLeaderboardCombined().catch(() => {});
  assert.equal(t.env.api.online, false);
  t.call.beginLaunch(true);
  assert.deepEqual([t.env.launches, t.env.toasts], [0, 1]);
  await assert.rejects(t.env.api.resolveChallenge("9P4RTVW"));
  assert.equal(t.env.api.online, false, "a failed optional request does not reopen it");
  down = null;
  await t.env.api.dailyLeaderboardCombined();
  t.call.beginLaunch(true);
  assert.equal(t.env.launches, 1);
});

if (!process.exitCode) console.log("\nAll challenge pilot checks passed.");
