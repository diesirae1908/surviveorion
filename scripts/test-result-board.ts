/**
 * Result screen vs the optional board read: the guest save form never waits for it, one
 * fresh read feeds the goal line and the guest rank, and a late, failed or out-of-date
 * answer changes nothing else.
 *
 * Offline. Lifts the real result functions out of main.ts (it boots the game on import, see
 * test-archive-isolation.ts) and runs them over the real Ui, Api and save.ts. Only fetch,
 * the DOM and what surrounds the result are stand-ins.
 * Run: npx tsx scripts/test-result-board.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { transformWithOxc } from "vite";

const g = globalThis as any;
const store = new Map<string, string>();
g.localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
};
g.sessionStorage = g.localStorage;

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

// --- minimal DOM: ids, classes, children, focus ---
class El {
  id = "";
  className = "";
  #text = "";
  value = "";
  hidden = false;
  disabled = false;
  style: any = { setProperty() {} };
  dataset: any = {};
  children: El[] = [];
  parent: El | null = null;
  on: Record<string, ((e: any) => void)[]> = {};
  #html = "";
  classList = {
    add: (...c: string[]) => void (this.className = [this.className, ...c].join(" ").trim()),
    remove: (...c: string[]) => void (this.className = this.className.split(" ").filter((x) => !c.includes(x)).join(" ")),
    contains: (c: string) => this.className.split(" ").includes(c),
    toggle: () => false,
  };
  constructor(public tag = "div") {}
  get textContent(): string {
    return this.#text;
  }
  set textContent(v: string) {
    this.innerHTML = "";
    this.#text = v;
  }
  get innerHTML(): string {
    return this.#html;
  }
  set innerHTML(v: string) {
    this.#html = v;
    this.#text = "";
    for (const c of this.children) c.parent = null;
    this.children = [];
  }
  appendChild(c: El): El {
    c.parent = this;
    this.children.push(c);
    return c;
  }
  append(...c: El[]): void {
    c.forEach((x) => this.appendChild(x));
  }
  insertAdjacentElement(): void {}
  setAttribute(): void {}
  getContext(): null {
    return null;
  }
  addEventListener(t: string, f: (e: any) => void): void {
    (this.on[t] ??= []).push(f);
  }
  focus(): void {
    doc.activeElement = this;
  }
  all(): El[] {
    return this.children.flatMap((c) => [c, ...c.all()]);
  }
  /** Enough for `#id`, `.a.b`, `tag.a` and descendants. */
  querySelector(sel: string): El | null {
    const fits = (e: El, part: string): boolean =>
      (part.match(/[#.]?[\w-]+/g) ?? []).every((t) =>
        t[0] === "#" ? e.id === t.slice(1) : t[0] === "." ? e.classList.contains(t.slice(1)) : e.tag === t,
      );
    const parts = sel.split(" ");
    return (
      this.all().find((e) => {
        if (!fits(e, parts.at(-1)!)) return false;
        let up = e.parent;
        for (const p of parts.slice(0, -1).reverse()) {
          while (up && !fits(up, p)) up = up.parent;
          if (!up) return false;
          up = up.parent;
        }
        return true;
      }) ?? null
    );
  }
  querySelectorAll(): El[] {
    return [];
  }
  text(): string {
    return [`${this.innerHTML} ${this.textContent}`.replace(/<[^>]*>/g, ""), ...this.children.map((c) => c.text())]
      .join(" ").replace(/\s+/g, " ").trim();
  }
}
const body = new El("body");
const doc: any = {
  body, activeElement: null, hidden: false, documentElement: new El("html"),
  createElement: (t: string) => new El(t),
  createElementNS: (_: string, t: string) => new El(t),
  getElementById: (id: string) => body.querySelector(`#${id}`),
  querySelector: (s: string) => body.querySelector(s),
  addEventListener() {},
};
g.document = doc;
g.window = { innerWidth: 390, innerHeight: 800, addEventListener() {}, matchMedia: () => ({ matches: false }), location: { search: "", hostname: "x" } };
g.requestAnimationFrame = () => 0;
g.cancelAnimationFrame = () => {};

// --- fetch: every request waits until the test answers it ---
interface Req {
  url: string;
  headers: Record<string, string>;
  body: any;
  ok: (data: unknown, status?: number) => void;
  fail: () => void;
}
let reqs: Req[] = [];
g.fetch = (url: string, init: any) =>
  new Promise((res, rej) =>
    reqs.push({
      url, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined,
      ok: (data, status = 200) => res({ ok: status < 400, status, json: async () => data }),
      fail: () => rej(new TypeError("offline")),
    }),
  );
const boards = (): Req[] => reqs.filter((r) => r.url.includes("/api/leaderboard/daily"));
const scores = (): Req[] => reqs.filter((r) => r.url.endsWith("/api/scores"));
const flush = async (): Promise<void> => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};

const save = await import("../src/save");
const medals = await import("../src/medals");
const goal = await import("../src/gameOverGoal");
const { patrolDateStr } = await import("../src/patrolDate");
const { dailyNumber } = await import("../src/share");
const { shouldSubmit } = await import("../src/flags");
const { sanitizeCallsignForDisplay } = await import("../src/nickname");
const { Api, ApiError } = await import("../src/api");
const { Ui, deriveGameOverRank } = await import("../src/ui");
const { parseSessionEvent, parseTierEvent, shellForceRequested } = await import("../src/appShell");

const ROOT = path.resolve(new URL(".", import.meta.url).pathname, "..");
const main = await transformWithOxc(fs.readFileSync(path.join(ROOT, "src/main.ts"), "utf8"), "main.ts");
const LIFTED = [
  "archivePatrolDate", "isArchiveRun", "currentPatrolDateStr", "datedBoard", "rivalsOn", "readCombinedDaily",
  "fillDailyBoard", "fillLobbyWeek",
  "renderPatrolCalendar", "monthKeyStr", "bootShellHost", "shellRepaint",
  "comparesWithToday", "refreshResultBoard", "showGameOverUi", "renderRankResult", "submitRun", "fillDailyBoard",
];
const js = LIFTED.map((name) => {
  const fn = main.code.match(new RegExp(`^(?:async )?function ${name}\\([\\s\\S]*?^}`, "m"));
  if (!fn) throw new Error(`main.ts no longer has ${name}()`);
  return fn[0];
}).join("\n");

const noop = (): void => {};
type Env = Record<string, any>;

function boot(over: Env = {}, v2 = false): { env: Env; call: Record<string, (...a: any[]) => any> } {
  body.innerHTML = "";
  reqs = [];
  store.clear();
  clock = NOON;
  const ui: any = Object.create(Ui.prototype);
  Object.assign(ui, { root: body, cb: {}, pauseBtn: new El("button"), clear: () => (body.innerHTML = "") });
  const env: Env = {
    ...save, ...medals, ...goal, patrolDateStr, dailyNumber, shouldSubmit, deriveGameOverRank, sanitizeCallsignForDisplay, ApiError,
    ui, api: new Api(),
    DAILY_ONLY: true, IS_NATIVE_PLAY: false, NATIVE_ARCHIVE: false, NATIVE_PATROL_DATE: null, webArchiveDate: null,
    PREVIEW_ACTIVE: false, PREVIEW_REHEARSAL_DATE: null, PREVIEW_FLAGS: {},
    state: "gameover", gameOverUiShown: false, finishedRun: null, latestDailyResult: null, lastRunShare: null,
    cachedCombinedDaily: null, boardReadSeq: 0, cachedBoardSeq: 0,
    DAILY_HISTORY_MAX_SPAN_DAYS: 30, DAILY_EPOCH_DATE: "2026-08-01",
    calendarMonth: { year: 2026, month: 11 }, calendarFocusDate: null, calendarFetchToken: 0,
    calendarViewer: null, calendarServerCache: new Map(), calendarFetchedMonths: new Set(),
    calendarHandlers: noop, daysInMonth: (_y: number, m: number) => m === 10 ? 30 : 31,
    utcDateStr: (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10),
    runIsTraining: false, runIsFirstFlight: false, runIsDaily: true, runIsUnranked: false, runRefunded: false,
    runGameMode: "classic", runMode: "desktop", activeRunToken: null, runPatrolDate: TODAY,
    PATROL_CLOSED_CODES: new Set(), dailyLateFinishOn: () => true,
    bestScore: 500, prevBestScore: 0, prevBestTime: 0, lastRunWasBest: false, lastRunWasBestTime: false,
    lastClipBlob: null, sessionRecording: null, lastClipCapped: false, runChallengeTarget: null, SHARE_TRACE_BOX: { w: 1, h: 1 },
    settings: {}, orders: { runStats: () => null },
    world: {
      score: 500, scoreKills: 0, scoreSurvival: 500, scoreBonuses: 0, time: 30, kills: 0, grazes: 0, maxMultiplier: 1,
      overdrive: { hotCount: 0, fires: 0 }, rules: { preview: false }, shipTrack: [], clipArena: { w: 1, h: 1 }, deathCause: null,
    },
    clientFlagsSnapshot: () => ({ result: { resultV2: v2 }, funnel: null }),
    todaysMutators: () => [{ id: "m", name: "Test" }], getActiveMutators: () => [{ id: "m", name: "Test" }],
    medalThresholdsFor: () => ({ copper: 45_000, silver: 100_000, gold: 200_000 }),
    challengeResultFor: () => null, challengeAllowed: () => false, refreshChallengeTarget: noop, recheckChallengeViewer: async () => {}, isGoldPatrol: () => false, rankedDailyCap: () => 3,
    unlimitedDailyRuns: () => false, unrankedDailyUnlocked: () => false, todayFairness: () => null,
    goldOfferAvailable: () => false, shouldShowGoldPatrolOnResult: () => false, recordReviewCandidate: noop,
    isShellHost: () => false, isTouchDevice: () => false, effectiveEffects: () => "lite", closestCallLabel: () => null,
    rulesetStamp: () => "base", traceToPath: () => null, appendDeathPoint: () => null, causeText: () => "",
    guessCountry: () => "CA", badgeInfo: () => null, community: { showAuth: noop }, sanitizePinnedRow: (r: any) => r,
    ...over,
  };
  const scope = new Proxy(env, {
    has: (_t, k) => typeof k === "string" && !(k in globalThis && !(k in env)),
    get: (t, k) => {
      if (typeof k === "symbol") return undefined;
      if (!(k in t)) throw new Error(`test needs a stand-in for "${k}" (new dependency in main.ts)`);
      return t[k];
    },
  });
  const call = new Function("scope", `with (scope) { ${js}\nreturn { ${LIFTED.join(", ")} }; }`)(scope);
  return { env, call };
}

const row = (callsign: string, best: number): any => ({ userId: 1, callsign, country: "", best, runs: 1, bestTime: 1, mode: "desktop" });
const board = (entries: any[], date = TODAY): any => ({ date, entries, me: null });
const LIVE = board([row("Ace", 900), row("Bea", 800)]);
const input = (): El | null => body.querySelector("#rank-line input.field");
const rankText = (): string | undefined => body.querySelector("#rank-line .rank-provisional")?.textContent;
const goalText = (): string | undefined => body.querySelector("#medal-earned")?.text();
const button = (label: string): El | undefined => body.all().find((e) => e.text() === label && e.on.click);
const signIn = (t: { env: Env }, callsign = "Nova"): void => {
  t.env.api.token = "t";
  t.env.api.user = { callsign, country: "CA" };
};

async function test(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    console.log(`PASS  ${name}`);
  } catch (e) {
    process.exitCode = 1;
    console.log(`FAIL  ${name}: ${e instanceof Error ? e.message : e}`);
  }
}

for (const newer of [12000, null]) {
  await test(`calendar keeps the newest December response after a round trip through November (${newer ?? "empty"})`, async () => {
    const t = boot();
    const { env, call } = t;
    signIn(t);
    env.api.online = true;
    const painted: (number | null)[] = [];
    env.buildCalendarMonth = () => env.calendarServerCache.get(TODAY)?.best ?? null;
    env.ui.showPatrolCalendar = (best: number | null) => painted.push(best);
    const open = (month: number) => {
      env.calendarMonth = { year: 2026, month };
      call.renderPatrolCalendar();
    };
    open(11);
    open(10);
    assert.ok(reqs[1].url.includes("from=2026-11-01"));
    reqs[1].ok({ entries: [] });
    await flush();
    open(11);
    reqs[2].ok({ entries: newer === null ? [] : [{ date: TODAY, best: newer }] });
    await flush();
    reqs[0].ok({ entries: [{ date: TODAY, best: 7000 }] });
    await flush();
    assert.equal(painted.at(-1), newer);
    open(10);
    open(11);
    assert.equal(painted.at(-1), newer);
    assert.equal(reqs.length, 3);
  });
}

for (const delayed of [false, true]) {
  await test(`calendar discards a previous pilot's ${delayed ? "delayed" : "cached"} month`, async () => {
    const { env, call } = boot();
    const painted: number[] = [];
    env.buildCalendarMonth = () => env.calendarServerCache.get(TODAY)?.best ?? 0;
    env.ui.showPatrolCalendar = (score: number) => painted.push(score);
    const open = async (key: string) => {
      const login = env.api.login("Nova", "x");
      reqs.at(-1)!.ok({ token: key, user: { callsign: "Nova", country: "CA" } });
      await flush();
      reqs.at(-1)!.ok({});
      await login;
      const count = reqs.length;
      call.renderPatrolCalendar();
      assert.equal(painted.at(-1), 0);
      assert.equal(reqs.length, count + 1);
      return reqs.at(-1)!;
    };
    const first = await open("first");
    const answer = async (r: Req, best: number) => {
      r.ok({ entries: [{ date: TODAY, best }] });
      await flush();
    };
    if (!delayed) await answer(first, 12000);
    const second = await open("second");
    await answer(second, 7000);
    if (delayed) await answer(first, 12000);
    const count = reqs.length;
    call.renderPatrolCalendar();
    assert.equal(painted.at(-1), 7000);
    assert.equal(reqs.length, count, "same pilot reuses the month");
    const logout = env.api.logout();
    reqs.at(-1)!.ok({});
    await logout;
    call.renderPatrolCalendar();
    assert.equal(painted.at(-1), 0);
    assert.equal(env.calendarFetchedMonths.size, 0);
  });
}

/** The script the app really sends to the page, read from WebPlay.swift. */
function swiftScript(name: string, literals: (string | null)[]): string {
  const swift = fs.readFileSync(path.join(ROOT, "ios/App/App/WebPlay.swift"), "utf8");
  const js = swift.split(`func ${name}(`)[1]?.match(/"\""\n([\s\S]*?)"\""/)?.[1];
  if (!js) throw new Error(`WebPlay.swift no longer has ${name}()`);
  return js.replace(/\\\(Self\.jsLiteral\([\w.]+\)\)/g, () => JSON.stringify(literals.shift()));
}
/** The app shell with Alpha signed in and 12,000 cached for today in an open calendar. */
async function shellCalendar() {
  const t = boot();
  const { env, call } = t;
  const on: Record<string, (e: Event) => void> = {};
  const posts: any[] = [];
  const painted: (number | null)[] = [];
  g.window.addEventListener = (type: string, f: (e: Event) => void) => (on[type] = f);
  g.window.dispatchEvent = (e: Event) => on[e.type]?.(e);
  Object.assign(env, {
    parseSessionEvent, parseTierEvent, shellForceRequested, location: g.window.location, community: {}, menus: 0,
    postShell: (m: any) => posts.push(m), flagsReady: async () => {}, decideShell: () => ({ on: true }), SHELL_FLAGS_WAIT_MS: 1,
    syncLobbyFlags: noop, applyCreatorAccess: noop, setNativeGold: noop, showMenu: () => env.menus++,
    shellSignedOutPosted: false, pendingNativeAuth: null, shellState: { on: false },
    buildCalendarMonth: () => env.calendarServerCache.get(TODAY)?.best ?? null,
  });
  env.ui.showPatrolCalendar = (best: number | null) => painted.push(best);
  store.set("orion.session", "a");
  const adopted = env.api.adoptStoredSession();
  reqs.at(-1)!.ok({ user: { callsign: "Alpha", country: "CA" } });
  await adopted;
  await call.bootShellHost();
  call.renderPatrolCalendar();
  reqs.at(-1)!.ok({ entries: [{ date: TODAY, best: 12000 }] });
  await flush();
  assert.equal(painted.at(-1), 12000);
  posts.length = 0;
  env.menus = 0;
  const send = async (name: string, ...literals: (string | null)[]) => {
    (0, eval)(swiftScript(name, literals));
    await flush();
  };
  return { env, call, posts, painted, send, api: env.api };
}

await test("shell: a confirmed expiry drops the old pilot's calendar, once", async () => {
  const { env, call, posts, painted, send, api } = await shellCalendar();
  const refused = [api.refreshAccount(), api.refreshAccount()];
  const late = api.dailyHistory("2026-12-01", TODAY).catch(noop);
  const [a, b, history] = reqs.slice(-3);
  a.ok({}, 401);
  b.ok({}, 401);
  await Promise.all(refused);
  assert.deepEqual(posts, [{ type: "signedOut" }], "two refusals, one report");
  call.renderPatrolCalendar();
  assert.equal(painted.at(-1), 12000, "the page waits for the app to confirm");

  await send("expireSession", "a");
  assert.ok(!api.signedIn && api.user === null && !store.has("orion.session"));
  assert.equal(env.menus, 1, "one repaint");
  const asked = reqs.length;
  history.ok({}, 401);
  await late;
  call.renderPatrolCalendar();
  assert.equal(painted.at(-1), null);
  await send("expireSession", "a");
  assert.equal(env.menus, 1);
  assert.equal(reqs.length, asked, "signed out, so no request follows");
  assert.equal(posts.length, 1);
});

await test("shell: losing the connection never reports or ends the session", async () => {
  const { call, posts, painted, api } = await shellCalendar();
  const refresh = api.refreshAccount();
  reqs.at(-1)!.fail();
  await refresh;
  call.renderPatrolCalendar();
  assert.ok(api.signedIn && !api.online && posts.length === 0);
  assert.equal(painted.at(-1), 12000);
});

await test("shell: an old expiry leaves a newer sign-in and its requests alone", async () => {
  const { env, posts, send, api } = await shellCalendar();
  const old = api.refreshAccount();
  const refusal = reqs.at(-1)!;
  const login = api.login("Bravo", "x");
  reqs.at(-1)!.ok({ token: "b", user: { callsign: "Bravo", country: "CA" } });
  await flush();
  reqs.at(-1)!.ok({});
  await login;
  const asked = reqs.length;
  refusal.ok({}, 401);
  await old;
  await send("expireSession", "a");
  assert.equal(api.user.callsign, "Bravo");
  assert.equal(store.get("orion.session"), "b");
  assert.deepEqual([posts.length, env.menus, reqs.length], [0, 0, asked]);
});

await test("shell: a sign-in asked for by the page continues once, when Settings closes", async () => {
  const { env, send, api } = await shellCalendar();
  await send("expireSession", "a");
  let done = 0;
  env.community.nativeAccountRoute("pilot", () => done++);
  await send("expireSession", "a");
  assert.equal(done, 0);
  await send("pushSession", "b", null);
  reqs.at(-1)!.ok({ user: { callsign: "Bravo", country: "CA" } });
  await flush();
  await send("pushSession", "b", null);
  reqs.at(-1)!.ok({ user: { callsign: "Bravo", country: "CA" } });
  await flush();
  assert.equal(done, 1);
  assert.equal(api.user.callsign, "Bravo");
});

await test("late profile, Orders and tier answers do not change the new lobby", async () => {
  const { env } = boot();
  const { api } = env;
  const login = async (name: string) => {
    const p = api.login(name, "x");
    reqs.at(-1)!.ok({ token: name, user: { callsign: name, country: "CA" } });
    await flush();
    reqs.at(-1)!.ok({ tier: "free", ladder: { tier: 1, merit: 10 }, ordersToday: { date: TODAY, done: [] } });
    await p;
  };
  await login("Alpha");
  const pending = Promise.all([api.updateProfile({ country: "FR" }), api.submitScore({ dailyDate: TODAY }), api.syncStripeBilling()]);
  const [profile, score, tier] = reqs.slice(-3);
  await login("Bravo");
  profile.ok({ user: { callsign: "Alpha", country: "FR" } });
  score.ok({ orders: { tier: 3, merit: 200, done: ["test"] } });
  tier.ok({ tier: "premium", premiumActive: true });
  await pending;
  assert.equal(api.user.callsign, "Bravo");
  assert.equal(api.tier, "free");
  assert.equal(api.premiumActive, false);
  assert.deepEqual(api.me.ladder, { tier: 1, merit: 10 });
  assert.deepEqual(api.me.ordersToday.done, []);
});

for (const stale of ["success", "offline", "unauthorized"]) {
  await test(`switching pilots discards the old board and week on late ${stale}`, async () => {
    const { env, call } = boot();
    const { api, ui } = env;
    ui.showDailyLobbyCurrent = noop;
    let rejected = false;
    api.onSessionRejected = () => { rejected = true; };
    const login = async (key: string) => {
      const p = api.login("Nova", "x");
      reqs.at(-1)!.ok({ token: key, user: { callsign: "Nova", country: "CA" } });
      await flush();
      reqs.at(-1)!.ok({});
      await p;
      ui.showDailyLobby({}, api.signIn);
      call.fillDailyBoard();
      call.fillLobbyWeek();
      return reqs.slice(-2);
    };
    const [boardA, weekA] = await login("a");
    ui.setDailyBoard({ entries: [], pinned: { rank: 11, score: 12000 } });
    ui.setLobbyWeekServer([{ date: TODAY, rank: 11 }]);
    const [boardB, weekB] = await login("b");
    const cleared = !ui.dailyBoardPinned && !ui.lobbyWeekServer.size;
    boardB.ok({ ...board([]), me: { rank: 18, best: 7000 } });
    weekB.ok({ entries: [{ date: TODAY, rank: 18 }] });
    await flush();
    assert.equal(ui.dailyBoardPinned?.rank, 18);
    if (stale === "success") {
      boardA.ok({ ...board([]), me: { rank: 11, best: 12000 } });
      weekA.ok({ entries: [{ date: TODAY, rank: 11 }] });
    } else {
      for (const request of [boardA, weekA]) {
        if (stale === "offline") request.fail();
        else request.ok({}, 401);
      }
    }
    await flush();
    assert.equal(ui.dailyBoardPinned?.score, 7000);
    assert.equal(ui.lobbyWeekServer.get(TODAY)?.rank, 18);
    assert.ok(cleared && api.online && !rejected);
  });
}

for (const v2 of [false, true]) {
  const tag = v2 ? "result v2" : "old layout";

  await test(`${tag}: form is ready at once, the answer fills rank and goal in place`, async () => {
    const t = boot({}, v2);
    // the lobby loaded while the board was empty; two pilots have posted since
    t.env.cachedCombinedDaily = { date: TODAY, entries: [] };
    t.call.showGameOverUi();
    const field = input()!;
    assert.ok(field && button("Save score") && button("Already a pilot? Sign in"), "form present before any answer");
    assert.equal(rankText(), "", "no projection from the old board");
    field.value = "Nov";
    field.focus();
    const nodes = body.querySelector("#rank-line")!.children.slice();
    await flush();
    assert.equal(boards().length, 1, "one board request for rank and goal");
    boards()[0].ok(LIVE);
    await flush();
    assert.equal(rankText(), "Would be #3 of 3 today");
    if (!v2) assert.equal(goalText(), "Next up: Bea, 800");
    assert.ok(input() === field && field.value === "Nov" && doc.activeElement === field, "same field, text and focus");
    assert.deepEqual(body.querySelector("#rank-line")!.children, nodes, "form nodes untouched");
    assert.equal(boards().length, 1);
  });

  await test(`${tag}: saving works while the board read hangs; the late answer leaves the saved rank`, async () => {
    const t = boot({}, v2);
    t.call.showGameOverUi();
    input()!.value = "Nova";
    button("Save score")!.on.click[0]({});
    await flush();
    reqs.find((r) => r.url.endsWith("/api/auth/guest"))!.ok({ token: "t", user: { callsign: "Nova", country: "CA" } });
    await flush();
    reqs.find((r) => r.url.endsWith("/api/me"))!.ok({ user: { callsign: "Nova", country: "CA" } });
    await flush();
    // account exists, score still in flight: the board may already hold this pilot
    const [hung] = boards();
    assert.equal(scores().length, 1, "score sent with the board read still open");
    assert.equal(scores()[0].body.score, 500);
    scores()[0].ok({ best: 500, worldRank: null, countryRank: null, dailyRank: 3 });
    await flush();
    const saved = body.querySelector("#rank-line")!.text();
    assert.match(saved, /#3/);
    hung.ok(board([row("Ace", 900), row("Nova", 500)]));
    await flush();
    assert.equal(body.querySelector("#rank-line")!.text(), saved);
    assert.equal(rankText(), undefined);
  });
}

await test("signup done, score still in flight: the late board adds no projection", async () => {
  const t = boot();
  t.call.showGameOverUi();
  signIn(t);
  boards()[0].ok(board([row("Ace", 900), row("Nova", 500)]));
  await flush();
  assert.equal(rankText(), "");
  assert.equal(goalText(), "Beat your best today: 500");
});

await test("failed read: form, online flag and submission unaffected", async () => {
  const t = boot();
  t.call.showGameOverUi();
  const field = input()!;
  boards()[0].fail();
  await flush();
  assert.equal(t.env.api.online, true, "optional read never marks the server offline");
  assert.ok(input() === field && rankText() === "");
  // the next result still submits
  signIn(t);
  t.call.showGameOverUi();
  assert.equal(scores().length, 1);
  scores()[0].fail();
  await flush();
  assert.ok(button("Retry"), "a failed score still offers Retry");
  boards().at(-1)!.ok(LIVE);
  await flush();
  assert.ok(button("Retry"), "the board answer leaves Retry alone");
  button("Retry")!.on.click[0]({});
  assert.equal(scores().length, 2);
});

await test("server error or a malformed answer is ignored", async () => {
  for (const [data, status] of [[{ error: "x" }, 500], [{}, 200], [board([{ callsign: "Ace" }]), 200],
    [board([{ best: 900 }]), 200], [board([{ callsign: "Ace", best: null }]), 200]] as const) {
    const t = boot();
    t.call.showGameOverUi();
    boards()[0].ok(data, status);
    await flush();
    assert.ok(input() && rankText() === "" && t.env.cachedCombinedDaily === null);
  }
});

await test("Enter during save cannot create a second signup and failure permits retry", async () => {
  const t = boot();
  t.call.showGameOverUi();
  input()!.value = "Nova";
  const signups = () => reqs.filter((r) => r.url.endsWith("/api/auth/guest"));
  button("Save score")!.on.click[0]({});
  input()!.on.keydown[0]({ key: "Enter" });
  await flush();
  assert.equal(signups().length, 1);
  signups()[0].fail();
  await flush();
  input()!.on.keydown[0]({ key: "Enter" });
  assert.equal(signups().length, 2);
});

await test("a failed pace lookup cannot hide guest saving or block a ranked score", async () => {
  const callback = main.code.match(/fetchBoard: (\(\) => api\.dailyLeaderboardCombined\(.*?\)\.then\(toPaceRows\))/);
  assert.ok(callback);
  for (const signed of [false, true]) {
    const t = boot();
    if (signed) signIn(t);
    const read = new Function("api", "toPaceRows", "BOARD_MAX_ROWS", "return " + callback[1])(t.env.api, noop, goal.BOARD_MAX_ROWS)();
    boards()[0].fail();
    await assert.rejects(read);
    assert.equal(t.env.api.online, true);
    t.env.api.online = false; // even if a separate request failed during this run
    t.call.showGameOverUi();
    if (signed) {
      assert.equal(scores().length, 1);
      scores()[0].fail();
      await flush();
      assert.ok(button("Retry"));
    } else assert.ok(input());
  }
});

await test("other reads still mark the server offline", async () => {
  const t = boot();
  t.call.fillDailyBoard();
  boards()[0].fail();
  await flush();
  assert.equal(t.env.api.online, false);
});

await test("signed in: own row is never the rival, no guest line", async () => {
  const t = boot();
  signIn(t);
  t.call.showGameOverUi();
  boards()[0].ok(board([row("Ace", 900), row("Nova", 700)]));
  await flush();
  assert.equal(goalText(), "Next up: Ace, 900");
  assert.equal(rankText(), undefined);
});

await test("signed in with nothing the board could change: no request", async () => {
  const v2 = boot({}, true);
  signIn(v2);
  v2.call.showGameOverUi();
  assert.equal(boards().length, 0, "result v2 has no goal line");
  const medal = boot();
  signIn(medal);
  medal.env.world.score = 30_000;
  medal.call.showGameOverUi();
  assert.equal(boards().length, 0, "the goal is the next medal");
  assert.equal(goalText(), "15,000 pts to COPPER");
});

await test("late answer after leaving or flying again paints nothing on the next screen", async () => {
  const t = boot();
  t.call.showGameOverUi();
  t.env.finishedRun = null; // quitToMenu / startRun
  boards()[0].ok(LIVE);
  await flush();
  assert.ok(rankText() === "" && goalText() === "Beat your best today: 500");

  const u = boot();
  u.call.showGameOverUi();
  u.env.world.score = 850;
  u.call.showGameOverUi();
  assert.equal(boards().length, 2, "each result reads its own board");
  boards()[1].ok(LIVE);
  await flush();
  assert.equal(rankText(), "Would be #2 of 3 today");
  boards()[0].ok(board([]));
  await flush();
  assert.equal(rankText(), "Would be #2 of 3 today");
  assert.equal(u.env.cachedCombinedDaily.entries.length, 2, "an older answer never replaces a newer board");
});

await test("patrol day: an answer for another day, or after midnight, is dropped", async () => {
  const t = boot();
  t.call.showGameOverUi();
  boards()[0].ok(board(LIVE.entries, TOMORROW));
  await flush();
  assert.ok(rankText() === "" && goalText() === "Beat your best today: 500");

  boot().call.showGameOverUi();
  clock += 86_400_000;
  boards()[0].ok(LIVE);
  await flush();
  assert.ok(rankText() === "" && goalText() === "Beat your best today: 500");
});

await test("archive, preview, unranked and refunded runs read no board", async () => {
  const gates: [string, Env][] = [
    ["web archive", { webArchiveDate: "2026-12-10", runPatrolDate: "2026-12-10" }],
    ["native archive", { NATIVE_ARCHIVE: true, NATIVE_PATROL_DATE: "2026-12-10", runPatrolDate: "2026-12-10" }],
    ["launched before midnight", { runPatrolDate: "2026-12-17", activeRunToken: "tok" }],
    ["preview", { PREVIEW_ACTIVE: true }],
    ["unranked", { runIsUnranked: true }],
    ["refunded", { runRefunded: true }],
    ["not a daily", { runIsDaily: false }],
  ];
  for (const [name, over] of gates) {
    for (const signed of [false, true]) {
      const t = boot(over);
      if (signed) signIn(t);
      t.call.showGameOverUi();
      await flush();
      assert.equal(boards().length, 0, name);
      assert.equal(rankText(), undefined, `${name}: no reserved rank line`);
    }
  }
  boot({ runRefunded: true }).call.showGameOverUi();
  assert.ok(input(), "a refunded guest run keeps its form");
});

await test("a full board (100 rows) never claims a total or a place below it", async () => {
  const full = board(Array.from({ length: 100 }, (_, i) => row(`P${i}`, 10_000 - i * 10)));
  for (const [score, line] of [[9_995, "Would be #2 today"], [500, ""]] as const) {
    const t = boot();
    t.env.world.score = score;
    t.call.showGameOverUi();
    boards()[0].ok(full);
    await flush();
    assert.equal(rankText(), line);
    if (score === 500) assert.equal(goalText(), "Beat your best today: 500");
  }
  const signed = boot();
  signIn(signed, "P0");
  signed.call.showGameOverUi();
  boards()[0].ok(full);
  await flush();
  assert.equal(goalText(), "Beat your best today: 500");
});

if (!process.exitCode) console.log("\nAll result-board checks passed.");
