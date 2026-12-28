/**
 * Result screen vs the optional board read: the guest save form never waits for it, one
 * fresh read feeds the goal line and the guest rank, and a late, failed or out-of-date
 * answer changes nothing else.
 *
 * Offline. Lifts the real result functions out of main.ts (it boots the game on import, see
 * test-archive-isolation.ts) and runs them over the real Ui, Api and save.ts. Only fetch,
 * the DOM and what surrounds the result are stand-ins. The `scores.safeRetry` cases pass the
 * client's requests to the real server, on this machine with a temporary SQLite file.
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
const YESTERDAY = "2026-12-17";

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
  replaceChildren(...c: El[]): void {
    this.innerHTML = "";
    this.append(...c);
  }
  replaceWith(...c: El[]): void {
    const at = this.parent;
    if (!at) return;
    at.children.splice(at.children.indexOf(this), 1, ...c);
    for (const x of c) x.parent = at;
    this.parent = null;
    this.blurred();
  }
  remove(): void {
    this.replaceWith();
  }
  /** As a browser: an element taken out of the page loses the focus. */
  private blurred(): void {
    if (doc.activeElement && [this, ...this.all()].includes(doc.activeElement)) doc.activeElement = null;
  }
  insertAdjacentElement(): void {}
  setAttribute(): void {}
  removeAttribute(): void {}
  getContext(): null {
    return null;
  }
  addEventListener(t: string, f: (e: any) => void): void {
    (this.on[t] ??= []).push(f);
  }
  focus(): void {
    doc.activeElement = this;
  }
  contains(e: El): boolean {
    return this.all().includes(e);
  }
  get lastElementChild(): El | null {
    return this.children.at(-1) ?? null;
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
  method: string;
  headers: Record<string, string>;
  body: any;
  ok: (data: unknown, status?: number) => void;
  fail: () => void;
  /** A 200 whose body never finished. */
  cut: () => void;
}
let reqs: Req[] = [];
g.fetch = (url: string, init: any) =>
  new Promise((res, rej) =>
    reqs.push({
      url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined,
      ok: (data, status = 200) => res({ ok: status < 400, status, json: async () => data }),
      fail: () => rej(new TypeError("offline")),
      cut: () => res({ ok: true, status: 200, json: async () => { throw new SyntaxError("Unexpected end of JSON input"); } }),
    }),
  );
const boards = (): Req[] => reqs.filter((r) => r.url.includes("/api/leaderboard/daily"));
const scores = (): Req[] => reqs.filter((r) => /\/api\/scores(\/conditional)?$/.test(r.url));
const flush = async (): Promise<void> => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};

const save = await import("../src/save");
const medals = await import("../src/medals");
const goal = await import("../src/gameOverGoal");
const { patrolDateStr } = await import("../src/patrolDate");
const { dailyNumber } = await import("../src/share");
const { safeRetryOn, setRemoteFeatures, shouldRecordLocalBest, shouldSubmit } = await import("../src/flags");
const { sanitizeCallsignForDisplay } = await import("../src/nickname");
const { Api, ApiError, COUNT_UNKNOWN, sameSignIn } = await import("../src/api");
const { Ui, deriveGameOverRank } = await import("../src/ui");
const { lobbyPhase } = await import("../src/lobbyState");
const { CommunityUi } = await import("../src/community");
const { scoreLab } = await import("./fixtures/score-server.mjs");
const { parseSessionEvent, parseTierEvent, shellForceRequested } = await import("../src/appShell");

const ROOT = path.resolve(new URL(".", import.meta.url).pathname, "..");
const main = await transformWithOxc(fs.readFileSync(path.join(ROOT, "src/main.ts"), "utf8"), "main.ts");
const LIFTED = [
  "archivePatrolDate", "isArchiveRun", "currentPatrolDateStr", "datedBoard", "rivalsOn", "readCombinedDaily",
  "fillDailyBoard", "fillLobbyWeek",
  "renderPatrolCalendar", "monthKeyStr", "bootShellHost", "shellRepaint",
  "comparesWithToday", "refreshResultBoard", "showGameOverUi", "currentPilot", "launchPilot", "flightPilot", "ownsDay", "pilotStillOn", "renderRankResult", "submitRun", "fillDailyBoard",
  "startRun", "noteQuit", "dailySeed", "onGameOver", "shareCurrent", "dailyLobbyInfo",
  "knownPilot", "pilotOwner", "fitsPilot", "holdsDay", "pilotDay", "rankedAttemptsLeft", "flightDay", "keepPageDay", "earlyFlights", "catchUpDays",
  "budgetUnchecked", "holdLaunch", "checkBudget", "refreshLobby", "dropCappedRun", "keepLaunchOrder", "moveGuestLaunches",
  "scoreGoesFirst", "answerReplaced", "settleNativeAuth",
  // the merged calendar, briefing and preview helpers these call (real code, over the state in boot())
  "readCalendarMonth", "calendarFor", "calendarAccount", "calendarInFront", "profileUnproven", "archiveGold",
  "briefingOutdated", "previewChoiceOver", "settleBriefed", "setWebArchive", "webArchiveAllowed",
];
/** The launch path and its gates. Only the cases that press the lobby's buttons lift them; the others keep stand-ins. */
const GATES = ["beginLaunch", "clearedToLaunch", "doLaunch", "dailyLaunchBlocked", "unrankedDailyUnlocked", "quitToMenu", "showMenu",
  "openMenu", "syncLobbyPilot", "readLobby"]; // the merged menu steps behind them
const lift = (names: string[]): string => names.map((name) => {
  const fn = main.code.match(new RegExp(`^(?:async )?function ${name}\\([\\s\\S]*?^}`, "m"));
  if (!fn) throw new Error(`main.ts no longer has ${name}()`);
  return fn[0];
}).join("\n").replaceAll("import.meta.env.DEV", "false");

const noop = (): void => {};
type Env = Record<string, any>;

type Calls = Record<string, (...a: any[]) => any>;

/** `also`: the same functions with more of main.ts over the same state. */
function boot(over: Env = {}, v2 = false, gates = false): { env: Env; call: Calls; also: (names: string[]) => Calls } {
  body.innerHTML = "";
  reqs = [];
  store.clear();
  clock = NOON;
  const ui: any = Object.create(Ui.prototype);
  // overlays: the constructor's own (no form or card is open here)
  Object.assign(ui, { root: body, cb: {}, pauseBtn: new El("button"), overlays: [], clear: () => (body.innerHTML = "") });
  const env: Env = {
    ...save, ...medals, ...goal, patrolDateStr, dailyNumber, shouldSubmit, deriveGameOverRank, sanitizeCallsignForDisplay, ApiError, COUNT_UNKNOWN, sameSignIn,
    ui, api: new Api(), pendingNativeAuth: null, shellSignedOutPosted: false,
    DAILY_ONLY: true, IS_NATIVE_PLAY: false, NATIVE_ARCHIVE: false, NATIVE_PATROL_DATE: null, webArchiveDate: null,
    PREVIEW_ACTIVE: false, PREVIEW_REHEARSAL_DATE: null, PREVIEW_FLAGS: {},
    state: "gameover", gameOverUiShown: false, finishedRun: null, guestClaim: null, MIN_FILED_SECONDS: 3, latestDailyResult: null, lastRunShare: null,
    cachedCombinedDaily: null, boardReadSeq: 0, cachedBoardSeq: 0,
    turnedBoardDue: null, networkBack: false, boardReadsOut: 0, // no lobby here turned at midnight (scripts/test-day-report-page.ts covers it)
    DAILY_HISTORY_MAX_SPAN_DAYS: 30, DAILY_EPOCH_DATE: "2026-08-01",
    calendarMonth: { year: 2026, month: 11 }, calendarFocusDate: null, calendarFetchToken: 0,
    calendarViewer: null, calendarServerCache: new Map(), calendarFetchedMonths: new Set(),
    // merged state: the calendar's failed and in-flight months and its last drawing, the briefing and the preview choice
    calendarFailedMonths: new Set(), calendarReading: null, calendarDrawn: null, nativeGold: () => false,
    briefingOpen: false, briefed: null, pendingPreview: false, runIsPreview: false,
    menuFront: false, lobbyPilot: null, lobbyReadFor: null,
    briefingHoldsBudget: () => false, // no briefing in this harness: every launch asks for the account first
    calendarHandlers: noop, daysInMonth: (_y: number, m: number) => m === 10 ? 30 : 31,
    utcDateStr: (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10),
    runIsTraining: false, runIsFirstFlight: false, runIsDaily: true, runIsUnranked: false, runRefunded: false,
    patrolFlight: { launch: () => false, focusCount: () => null }, isAppBinary: () => false, // the Daily Patrol flight: off here (scripts/test-patrol-flight.ts covers it)
    // ui.lobby day report off here: nothing is measured (scripts/test-day-report*.ts cover it on)
    dayFeatures: () => ({ dayReport: false, creatorContact: false, updatesDot: false, creatorNote: false }), reportFlight: null, dropDayMeasures: noop,
    runGameMode: "classic", runMode: "desktop", activeRunToken: null, runPatrolDate: TODAY,
    PATROL_CLOSED_CODES: new Set(), dailyLateFinishOn: () => true, activeFlight: {}, pageDay: null, launchCheck: null, pageFlights: [], safeRetryOn: () => false,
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
    creatorAccess: false, webStripeBillingAvailable: () => false, manageGoldRow: () => false,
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
  const also = (more: string[]): Calls => {
    const names = [...LIFTED, ...more];
    return new Function("scope", `with (scope) { ${lift(names)}\nreturn { ${names.join(", ")} }; }`)(scope);
  };
  return { env, call: also(gates ? GATES : []), also };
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
  store.set("orion.session", "t"); // as a sign-in does: a page whose token is not the stored one has been replaced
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
/** The real sign-in screen. Back runs the popstate the browser would send. */
function pilotLogin(env: Env): any {
  const listen = g.window.addEventListener;
  let pop = noop;
  g.window.addEventListener = (type: string, f: () => void) => type === "popstate" && (pop = f);
  const ui = new CommunityUi(body as any, env.api, () => env.showMenu(), noop);
  g.window.addEventListener = listen;
  g.history = { pushState: noop, back: () => pop() };
  return ui;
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
    parseSessionEvent, parseTierEvent, shellForceRequested, location: g.window.location, community: pilotLogin(env), menus: 0,
    postShell: (m: any) => posts.push(m), flagsReady: async () => {}, decideShell: () => ({ on: true }), SHELL_FLAGS_WAIT_MS: 1,
    syncLobbyFlags: noop, applyCreatorAccess: noop, setNativeGold: noop, showMenu: () => env.menus++,
    shellSignedOutPosted: false, pendingNativeAuth: null, shellState: { on: false },
    buildCalendarMonth: () => env.calendarServerCache.get(TODAY)?.best ?? null,
  });
  env.ui.showPatrolCalendar = (best: number | null) => painted.push(best);
  store.set("orion.session", "a");
  const adopted = env.api.adoptStoredSession();
  reqs.at(-1)!.ok({ user: { callsign: "Alpha", country: "CA" }, joinedAt: 1, dailyToday: { date: TODAY, used: 1, best: 0 } });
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
  return { env, call, also: t.also, posts, painted, send, api: env.api };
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
    // a new guest's reply carries its first key, as the server's does
    reqs.find((r) => r.url.endsWith("/api/auth/guest"))!.ok({ token: "t", user: { callsign: "Nova", country: "CA" }, guestSecret: "key-Nova" });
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
    ["preview", { PREVIEW_ACTIVE: true, runIsPreview: true }], // a run flown as a preview (startRun keeps it in runIsPreview)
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

// --- a refused score waits for the pilot who flew it ---

const line = (): string => (body.querySelector("#rank-line")?.text() ?? "").replaceAll("&#39;", "'");
const tap = async (label: string): Promise<void> => {
  const b = button(label);
  assert.ok(b, `no "${label}" button in: ${body.text()}`);
  b.on.click[0]({});
  await flush();
};
const accounts = (): Req[] => reqs.filter((r) => r.url.endsWith("/api/me"));
const SAVED = { best: 500, worldRank: null, countryRank: null, dailyRank: 3 };
const DAY = { dailyToday: { date: TODAY, used: 1, best: 0 } };
const ALPHA = { user: { callsign: "Alpha", country: "CA" }, joinedAt: 1, ...DAY };
const BRAVO = { user: { callsign: "Bravo", country: "FR" }, joinedAt: 2, ...DAY };
/** Counts what a second pass through the result must not repeat. */
function watch(env: Env): { paints: number; reviews: number; mints: number } {
  const seen = { paints: 0, reviews: 0, mints: 0 };
  const paint = env.ui.showGameOver.bind(env.ui);
  env.ui.showGameOver = (stats: any) => (seen.paints++, paint(stats));
  env.recordReviewCandidate = () => seen.reviews++;
  env.challengeAllowed = () => true;
  env.MINT_HOLD_MAX_MS = 0;
  env.prefetchChallengeMint = async () => seen.mints++;
  return seen;
}
/** Alpha's result in the app shell, with the score sent and not answered. */
async function shellResult(v2: boolean, guest = false) {
  const t = await shellCalendar();
  t.api.isGuest = guest;
  Object.assign(t.env, {
    state: "gameover", isShellHost: () => true, exports: 0, exportNativeSession: () => t.env.exports++,
    clientFlagsSnapshot: () => ({ result: { resultV2: v2 }, funnel: null }),
  });
  const seen = watch(t.env);
  t.call.showGameOverUi();
  await flush();
  assert.equal(scores().length, 1);
  /** Settings closes with this session in the Keychain. `me` null: /api/me cannot be reached. */
  const settings = async (token: string, me: object | null) => {
    await t.send("pushSession", token, null);
    g.window.dispatchEvent(new Event("shellSettingsClosed"));
    const check = accounts().at(-1)!;
    if (me) check.ok(me);
    else check.fail();
    await flush();
  };
  const refuse = async () => {
    scores().at(-1)!.ok({ error: "not signed in" }, 401);
    await flush();
  };
  return { ...t, seen, settings, refuse };
}
/** Alpha's result on the website, refused. Login goes through the real PILOT LOGIN screen. */
async function webResult(v2: boolean) {
  const t = boot({}, v2);
  const { env, call } = t;
  env.community = pilotLogin(env);
  const entry = env.api.login("Alpha", "x");
  reqs.at(-1)!.ok({ token: "a", user: ALPHA.user });
  await flush();
  accounts().at(-1)!.ok(ALPHA);
  await entry;
  const seen = watch(env);
  call.showGameOverUi();
  scores()[0].ok({ error: "not signed in" }, 401);
  await flush();
  const login = async (token: string, me: any, reachable = true) => {
    const [name, password] = body.all().filter((e) => e.tag === "input");
    name.value = me.user.callsign;
    password.value = "x";
    body.all().filter((e) => e.text() === "Sign in" && e.on.click).at(-1)!.on.click[0]({});
    await flush();
    reqs.at(-1)!.ok({ token, user: me.user });
    await flush();
    if (reachable) accounts().at(-1)!.ok(me);
    else accounts().at(-1)!.fail();
    await flush();
  };
  return { ...t, seen, login };
}

for (const v2 of [false, true]) {
  const tag = v2 ? "result v2" : "old layout";

  await test(`${tag}: shell, a refused score is filed once after the same pilot signs back in`, async () => {
    const { env, seen, posts, send, settings, refuse } = await shellResult(v2);
    const used = save.loadDailyAttempts().used;
    await refuse();
    assert.match(line(), /Score not saved.*Sign back in as Alpha/);
    assert.ok(!button("Retry") && posts.filter((p) => p.type === "signedOut").length === 1);
    const prompt = button("Sign back in");
    await send("expireSession", "a");
    assert.ok(button("Sign back in") === prompt && env.menus === 0, "the confirmed expiry redraws nothing");
    await tap("Sign back in");
    assert.equal(posts.at(-1).type, "openSettings");
    assert.equal(scores().length, 1, "nothing is sent without a session");
    await settings("b", ALPHA);
    assert.equal(scores().length, 2);
    assert.equal(scores()[1].headers.Authorization, "Bearer b");
    assert.deepEqual(scores()[1].body, scores()[0].body, "the same frozen run");
    assert.ok(/Scoring/.test(line()) && !button("Sign back in"));
    scores()[1].ok(SAVED);
    await flush();
    assert.match(line(), /#3.*Alpha/);
    assert.equal(save.loadDailyAttempts().best?.rank, 3);
    assert.equal(save.loadDailyAttempts().used, used);
    await settings("b", ALPHA);
    await settings("c", ALPHA);
    assert.equal(scores().length, 2, "later handovers send nothing");
    assert.deepEqual(seen, { paints: 1, reviews: 1, mints: 1 });
    assert.equal(reqs.filter((r) => r.url.endsWith("/api/runs")).length, 0);
  });

  for (const [who, me, says] of [
    ["another pilot", BRAVO, /Score not saved\. Alpha flew this run and you are signed in as Bravo/],
    ["another account reusing the callsign", { ...ALPHA, joinedAt: 2 }, /Score not saved\. You are signed in to a different Alpha account/],
  ] as const) {
    await test(`${tag}: shell, ${who} cannot file the score; switching back can`, async () => {
      const { env, send, settings, refuse } = await shellResult(v2);
      await refuse();
      await send("expireSession", "a");
      await tap("Sign back in");
      await settings("b", me);
      assert.equal(scores().length, 1);
      assert.match(line(), says);
      assert.equal(env.lastRunShare.rank, null);
      await tap("Switch pilot");
      await settings("c", ALPHA);
      assert.equal(scores().length, 2);
      assert.equal(scores()[1].headers.Authorization, "Bearer c");
    });
  }

  await test(`${tag}: cancelling native sign-in leaves the same guest able to save`, async () => {
    const { call, send, env, posts } = await shellCalendar();
    await send("pushSession", null, null);
    Object.assign(env, {
      state: "gameover", isShellHost: () => true, exportNativeSession: noop,
      clientFlagsSnapshot: () => ({ result: { resultV2: v2 }, funnel: null }),
    });
    call.showGameOverUi();
    await tap("Already a pilot? Sign in");
    assert.equal(posts.at(-1).type, "openSettings");
    await send("pushSession", null, null);
    g.window.dispatchEvent(new Event("shellSettingsClosed"));
    input()!.value = "Alpha";
    await tap("Save score");
    const signups = reqs.filter((r) => r.url.endsWith("/api/auth/guest"));
    assert.equal(signups.length, 1);
    signups[0].ok({ token: "guest", user: ALPHA.user, guestSecret: "s" });
    await flush();
    accounts().at(-1)!.ok({ ...ALPHA, guest: true });
    await flush();
    assert.equal(scores().length, 1);
    scores()[0].ok(SAVED);
    await flush();
    assert.match(line(), /#3.*Alpha/);
  });

  await test(`${tag}: switching while the guest profile loads cannot hand Save to the next pilot`, async () => {
    const { env, call } = boot({}, v2);
    call.showGameOverUi();
    input()!.value = "Alpha";
    await tap("Save score");
    reqs.at(-1)!.ok({ token: "a", user: ALPHA.user, guestSecret: "s" });
    await flush();
    const old = accounts().at(-1)!;
    store.set("orion.session", "b");
    const adopted = env.api.adoptStoredSession();
    accounts().at(-1)!.ok(BRAVO);
    await adopted;
    old.ok({ ...ALPHA, guest: true });
    await flush();
    if (button("Save score")) await tap("Save score");
    assert.equal(scores().length, 0);
    assert.equal(env.api.user.callsign, "Bravo");
    assert.match(line(), /pilot changed/i);
  });

  await test(`${tag}: a direct retry after returning restores the spent attempt before native export`, async () => {
    const { env, settings } = await shellResult(v2);
    scores()[0].fail();
    await flush();
    const noScores = { date: TODAY, used: 0, best: 0 };
    await settings("b", { ...BRAVO, dailyToday: noScores });
    await settings("c", { ...ALPHA, dailyToday: noScores });
    let exported = -1;
    env.exportNativeSession = () => { exported = save.loadDailyAttempts().used; };
    await tap("Retry");
    assert.equal(scores().length, 2);
    assert.equal(save.loadDailyAttempts().used, 1);
    assert.equal(exported, 1);
  });

  await test(`${tag}: a spent ranked budget stops Retry but a temporary rate limit does not`, async () => {
    const { env } = await shellResult(v2);
    scores()[0].ok({ error: "slow down" }, 429);
    await flush();
    await tap("Retry");
    scores()[1].ok({ error: "daily attempt limit reached", code: "DAILY_LIMIT" }, 429);
    await flush();
    assert.ok(!button("Retry") && /ranked attempts/.test(line()));
    assert.equal(env.api.user.callsign, "Alpha");
  });

  await test(`${tag}: a guest's first failed score stays with the name already claimed`, async () => {
    for (const expired of [false, true]) {
      const { env, call } = boot({}, v2);
      call.showGameOverUi();
      input()!.value = "Alpha";
      await tap("Save score");
      assert.ok(button("Already a pilot? Sign in")?.disabled);
      reqs.at(-1)!.ok({ token: "a", user: ALPHA.user, guestSecret: "s" });
      await flush();
      accounts().at(-1)!.ok({ ...ALPHA, guest: true });
      await flush();
      assert.ok(input(), "the name field still receives Enter during submission");
      if (expired) scores()[0].ok({}, 401);
      else scores()[0].fail();
      await flush();
      assert.ok(!button("Save score") && !button("Already a pilot? Sign in"));
      store.set("orion.session", "b");
      const adopted = env.api.adoptStoredSession();
      accounts().at(-1)!.ok(BRAVO);
      await adopted;
      if (expired) assert.ok(button("Sign back in"));
      else {
        await tap("Retry");
        assert.match(line(), /Alpha flew this run/);
      }
      assert.equal(scores().length, 1);
    }
  });

  await test(`${tag}: switching back to recover a score keeps the spent attempt`, async () => {
    for (const serverUsed of [0, 3]) {
      const { send, settings, refuse } = await shellResult(v2);
      const spent = save.loadDailyAttempts().used;
      assert.equal(spent, 1);
      await refuse();
      await send("expireSession", "a");
      await tap("Sign back in");
      const noScores = { date: TODAY, used: 0, best: 0 };
      await settings("b", { ...BRAVO, dailyToday: noScores });
      assert.equal(save.loadDailyAttempts().used, 0, "Bravo owes no attempt");
      await tap("Switch pilot");
      await settings("c", { ...ALPHA, dailyToday: { ...noScores, used: serverUsed } });
      assert.equal(scores().length, 2);
      scores()[1].ok(SAVED);
      await flush();
      const local = save.loadDailyAttempts();
      assert.equal(local.used, Math.max(spent, serverUsed), "keep a higher count from another device");
      assert.equal(local.best?.attempt, spent);
    }
  });

  await test(`${tag}: a rank that lands after a change of pilot stays with the first one`, async () => {
    for (const me of [BRAVO, { ...ALPHA, joinedAt: 2 }]) {
      const { env, seen, settings } = await shellResult(v2);
      await settings("b", me);
      scores()[0].ok({ ...SAVED, newBadges: ["x"] });
      await flush();
      assert.match(line(), /#3.*Alpha.*Saved for the pilot who flew this run/);
      assert.doesNotMatch(line(), /Bravo/);
      assert.ok(env.lastRunShare.rank === null && seen.mints === 0, "no share rank and no link for the new pilot");
      assert.notEqual(save.loadDailyAttempts().best?.rank, 3);
    }
  });

  await test(`${tag}: a late refusal answers to whoever is signed in by then`, async () => {
    const other = await shellResult(v2);
    await other.settings("b", BRAVO);
    await other.refuse();
    assert.equal(scores().length, 1);
    assert.match(line(), /Alpha flew this run/);
    const same = await shellResult(v2);
    await same.settings("b", ALPHA);
    await same.refuse();
    assert.equal(scores().length, 2, "already back: filed without asking");
    await same.refuse();
    assert.equal(scores().length, 2, "a refusal of the current session asks, it never loops");
    assert.match(line(), /Sign back in as Alpha/);
  });

  await test(`${tag}: a late expiry notice does not cancel a sign-in still open`, async () => {
    const { send, settings, refuse } = await shellResult(v2);
    await refuse();
    await tap("Sign back in");
    await send("expireSession", "a");
    await settings("b", ALPHA);
    assert.equal(scores().length, 2);
  });

  await test(`${tag}: closing Settings without signing in keeps the prompt and sends nothing`, async () => {
    const { send, refuse, env } = await shellResult(v2);
    await refuse();
    await send("expireSession", "a");
    await tap("Sign back in");
    await send("pushSession", null, null);
    g.window.dispatchEvent(new Event("shellSettingsClosed"));
    assert.ok(button("Sign back in") && env.pendingNativeAuth === null);
    assert.equal(scores().length, 1);
  });

  for (const lost of [false, true]) {
    await test(`${tag}: Retry after a ${lost ? "lost connection" : "temporary refusal"} resends for the same pilot only`, async () => {
      const { settings } = await shellResult(v2);
      const miss = async () => {
        if (lost) scores().at(-1)!.fail();
        else scores().at(-1)!.ok({}, 429);
        await flush();
      };
      await miss();
      const retry = button("Retry")!;
      retry.on.click[0]({});
      retry.on.click[0]({});
      assert.equal(scores().length, 2, "a double tap sends one request");
      await miss();
      await settings("b", BRAVO);
      await tap("Retry");
      assert.equal(scores().length, 2);
      assert.match(line(), /Alpha flew this run and you are signed in as Bravo/);
    });
  }

  await test(`${tag}: an account check that fails can be tried again`, async () => {
    const { send, settings, refuse } = await shellResult(v2);
    await refuse();
    await send("expireSession", "a");
    await tap("Sign back in");
    await settings("b", null);
    accounts().at(-1)!.fail();
    await flush();
    assert.equal(scores().length, 1);
    assert.match(line(), /Couldn't check which pilot is signed in/);
    await tap("Try again");
    accounts().at(-1)!.ok(ALPHA);
    await flush();
    assert.equal(scores().length, 2);
  });

  await test(`${tag}: a sign-in that ends after the result is gone changes nothing`, async () => {
    for (const next of ["lobby", "newer result"]) {
      const { env, call, send, settings, refuse } = await shellResult(v2);
      await refuse();
      await send("expireSession", "a");
      await tap("Sign back in");
      env.finishedRun = null;
      if (next === "lobby") body.innerHTML = "";
      else (env.activeFlight = {}), call.showGameOverUi(); // a new flight, signed out, so a guest form
      const [shown, sent] = [body.children.slice(), scores().length];
      await settings("b", ALPHA);
      assert.deepEqual(body.children, shown);
      assert.equal(scores().length, sent, next);
      if (next === "newer result") assert.ok(input());
    }
  });

  await test(`${tag}: a guest pilot is reopened with this device's secret, then filed`, async () => {
    const { api, send, refuse } = await shellResult(v2, true);
    store.set("orion.guestSecret", "s");
    await refuse();
    await send("expireSession", "a");
    const signups = () => reqs.filter((r) => r.url.endsWith("/api/auth/guest"));
    await tap("Sign back in");
    await tap("Sign back in");
    assert.equal(signups().length, 1);
    assert.deepEqual([signups()[0].body.reopenCallsign, signups()[0].body.guestSecret], ["Alpha", "s"]);
    assert.ok(!("callsign" in signups()[0].body), "older servers must reject a reopen instead of creating the name");
    signups()[0].fail();
    await flush();
    assert.match(line(), /Couldn't reach the leaderboard/);
    await tap("Try again");
    signups()[1].ok({ token: "g", user: ALPHA.user, existing: true });
    await flush();
    accounts().at(-1)!.ok({ ...ALPHA, guest: true });
    await flush();
    assert.equal(scores().length, 2);
    assert.equal(scores()[1].headers.Authorization, "Bearer g");
    await send("expireSession", "a");
    assert.ok(api.signedIn, "the old token's expiry leaves the new session alone");
  });

  await test(`${tag}: a reopened guest reaches the shell when the result closes or the profile fails`, async () => {
    for (const leave of [true, false]) {
      const { env, send, refuse } = await shellResult(v2, true);
      store.set("orion.guestSecret", "s");
      await refuse();
      await send("expireSession", "a");
      await tap("Sign back in");
      const before = env.exports;
      reqs.at(-1)!.ok({ token: "g", user: ALPHA.user, existing: true });
      await flush();
      if (leave) env.finishedRun = null;
      accounts().at(-1)!.fail();
      await flush();
      if (!leave) {
        accounts().at(-1)!.fail();
        await flush();
      }
      assert.equal(env.exports, before + 1);
      assert.equal(scores().length, 1);
    }
  });

  await test(`${tag}: a guest name that now needs a login goes to the sign-in screen`, async () => {
    const { posts, refuse } = await shellResult(v2, true);
    await refuse();
    await tap("Sign back in");
    reqs.at(-1)!.ok({ error: "that callsign belongs to a registered pilot" }, 409);
    await flush();
    assert.equal(posts.at(-1).type, "openSettings");
  });

  await test(`${tag}: that answer opens no sign-in once the next flight is on its way`, async () => {
    for (const flying of [{ state: "launching" }, { launchCheck: {} }]) {
      const { env, posts, refuse } = await shellResult(v2, true);
      await refuse();
      await tap("Sign back in");
      const before = posts.length;
      Object.assign(env, flying);
      reqs.at(-1)!.ok({ error: "that callsign belongs to a registered pilot" }, 409);
      await flush();
      assert.equal(posts.length, before);
      assert.ok(button("Sign back in"), "still offered if that launch is dropped");
    }
  });

  for (const [who, me] of [["the same pilot", ALPHA], ["another pilot", BRAVO]] as const) {
    await test(`${tag}: web, ${who} signs in after Back: the result stays, and its button uses that sign-in`, async () => {
      const { seen } = await webResult(v2);
      await tap("Sign back in");
      const [name, password] = body.all().filter((e) => e.tag === "input");
      name.value = me.user.callsign;
      password.value = "x";
      body.all().filter((e) => e.text() === "Sign in" && e.on.click).at(-1)!.on.click[0]({});
      await flush();
      const reply = reqs.at(-1)!;
      await tap("Back");
      const [result, paints] = [body.children[0], seen.paints];
      reply.ok({ token: "b", user: me.user });
      await flush();
      accounts().at(-1)!.ok(me);
      await flush();
      assert.ok(body.children[0] === result && seen.paints === paints, "nothing is painted over it");
      assert.equal(scores().length, 1, "and nothing is sent by itself");
      await tap("Sign back in");
      assert.equal(body.children[0], result, "no second login");
      if (me === ALPHA) {
        assert.deepEqual([scores().length, scores()[1].headers.Authorization], [2, "Bearer b"]);
        scores()[1].ok(SAVED);
        await flush();
        assert.match(line(), /#3.*Alpha/);
      } else {
        assert.equal(scores().length, 1);
        assert.match(line(), /Alpha flew this run and you are signed in as Bravo/);
        await tap("Switch pilot");
        assert.match(body.text(), /PILOT LOGIN/);
      }
    });
  }

  // release-save-decisions A: Back from the result's login restores the result, and a late sign-in there asks
  // before it files (it was "Back to the lobby, the lobby stays")
  await test(`${tag}: web, a guest who signs in from the result files it, but not after Back to the result`, async () => {
    for (const left of [false, true]) {
      const { env, call } = boot({}, v2);
      env.community = pilotLogin(env);
      env.showMenu = () => {
        body.innerHTML = "";
        body.appendChild(Object.assign(new El(), { className: "daily-lobby" }));
      };
      call.showGameOverUi();
      await tap("Already a pilot? Sign in");
      const [name, password] = body.all().filter((e) => e.tag === "input");
      name.value = "Alpha";
      password.value = "x";
      body.all().filter((e) => e.text() === "Sign in" && e.on.click).at(-1)!.on.click[0]({});
      await flush();
      const reply = reqs.at(-1)!;
      if (left) {
        await tap("Back");
        assert.ok(body.querySelector("#rank-line") && !/PILOT LOGIN/.test(body.text()), "Back restores the result");
      }
      reply.ok({ token: "a", user: ALPHA.user });
      await flush();
      accounts().at(-1)!.ok(ALPHA);
      await flush();
      assert.ok(env.api.signedIn);
      assert.equal(scores().length, left ? 0 : 1);
      // the Save question comes from main's auth handler, not wired here (onAuthChange is a noop); guest-save checks it
      assert.ok(body.querySelector("#rank-line") && !env.ui.lobbyInFront(), "the result is in front");
    }
  });

  await test(`${tag}: web, PILOT LOGIN returns to the same result and files it once`, async () => {
    const { env, seen, login } = await webResult(v2);
    await tap("Sign back in");
    assert.ok(!body.querySelector("#rank-line") && /PILOT LOGIN/.test(body.text()));
    await login("b", ALPHA);
    assert.ok(body.querySelector("#rank-line"), "the result is back");
    assert.equal(scores().length, 2);
    assert.deepEqual(scores()[1].body, scores()[0].body);
    scores()[1].ok(SAVED);
    await flush();
    assert.match(line(), /#3.*Alpha/);
    assert.equal(env.lastRunShare.rank, 3);
    assert.deepEqual(seen, { paints: 2, reviews: 1, mints: 1 }, "one repaint, nothing recorded twice");
    assert.equal(reqs.filter((r) => r.url.endsWith("/api/runs")).length, 0);
  });

  await test(`${tag}: web, another pilot or an unconfirmed one files nothing`, async () => {
    const other = await webResult(v2);
    await tap("Sign back in");
    await other.login("b", BRAVO);
    assert.equal(scores().length, 1);
    assert.match(line(), /Alpha flew this run and you are signed in as Bravo/);
    const unknown = await webResult(v2);
    await tap("Sign back in");
    await unknown.login("b", { ...ALPHA, joinedAt: 2 }, false);
    accounts().at(-1)!.fail();
    await flush();
    assert.equal(unknown.env.api.joinedAt, null, "the first account's creation time is not kept");
    assert.equal(scores().length, 1);
    assert.match(line(), /Couldn't check which pilot is signed in/);
  });

  await test(`${tag}: web, Back from PILOT LOGIN returns to the unsaved result, or to the lobby once it is gone`, async () => {
    const { env } = await webResult(v2);
    await tap("Sign back in");
    await tap("Back");
    assert.match(line(), /Sign back in as Alpha/);
    await tap("Sign back in");
    env.finishedRun = null;
    let menus = 0;
    env.showMenu = () => menus++;
    await tap("Back");
    assert.equal(menus, 1);
    assert.equal(scores().length, 1);
  });
}

await test("a patrol that closed before the sign-in says so instead of asking again", async () => {
  const { env, send, settings, refuse } = await shellResult(false);
  env.PATROL_CLOSED_CODES.add("PATROL_EXPIRED");
  await refuse();
  await send("expireSession", "a");
  await tap("Sign back in");
  await settings("b", ALPHA);
  scores()[1].ok({ error: "closed", code: "PATROL_EXPIRED", filed: 0, unfiled: true }, 403);
  await flush();
  assert.match(line(), /patrol has closed/);
  assert.ok(!button("Retry") && !button("Sign back in"));
});

await test("a renamed pilot is still the same pilot; an account never confirmed is not", async () => {
  const renamed = await shellResult(false);
  await renamed.refuse();
  await tap("Sign back in");
  await renamed.settings("b", { ...ALPHA, user: { callsign: "Apex", country: "CA" } });
  assert.equal(scores().length, 2);
  const unknown = await shellResult(false);
  unknown.env.finishedRun.pilot.joinedAt = null;
  await unknown.refuse();
  assert.match(line(), /couldn't confirm which account/);
  assert.ok(!button("Sign back in") && !button("Retry"));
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

// --- scores.safeRetry: the real client against the real server, with the reply lost on the way ---

const LAYOUTS = [
  { name: "no run secret", secret: "", strict: false, signed: false },
  { name: "token not checked", secret: "s".repeat(32), strict: false, signed: true },
  { name: "fairness + anticheat, token", secret: "s".repeat(32), strict: true, signed: true },
  { name: "fairness + anticheat, no token", secret: "s".repeat(32), strict: true, signed: false },
];
const lab = scoreLab();
let pilots = 0;
let hour = NOON - 8 * 3600_000; // each flight gets its own ten minutes, so no rate limit is shared
const relay = async (server: any, r: Req, reply: "ok" | "lost" | "cut" = "ok"): Promise<any> => {
  const answer = await server.call(r.method, r.url, r.body, r.headers.Authorization?.slice(7));
  if (reply === "lost") r.fail();
  else if (reply === "cut") r.cut();
  else r.ok(answer.body, answer.status);
  await flush();
  return answer;
};
const filed = (name: string): number =>
  Number(lab.sql("SELECT COUNT(*) AS c FROM scores s JOIN users u ON u.id = s.user_id WHERE u.callsign = ?", name)[0].c);
/** A guest flies a minute, dies, saves a name; the score request is out and unanswered. */
async function savedByGuest(server: any, v2: boolean, signed: boolean) {
  const t = boot({ safeRetryOn }, v2);
  const { env, call } = t;
  clock = hour += 600_000;
  await server.at(clock);
  const minted = env.api.requestRunToken(undefined, TODAY);
  await relay(server, reqs.at(-1)!);
  const token = await minted;
  if (signed) env.activeRunToken = token;
  await server.at((clock += 60_000));
  call.showGameOverUi();
  const name = `Pilot${++pilots}`;
  input()!.value = name;
  await tap("Save score");
  await relay(server, reqs.at(-1)!);
  await relay(server, accounts().at(-1)!);
  assert.equal(scores().length, 1);
  return { env, call, name, token };
}
/** The result says it does not know, offers nothing that files the run, and a redraw agrees. */
function assertUnconfirmed(t: { call: Env }): void {
  const sent = scores().length;
  for (const redraw of [false, true]) {
    if (redraw) t.call.showGameOverUi();
    assert.match(line(), /Score not confirmed. It may already be saved/);
    assert.doesNotMatch(line(), /#\d|not saved/);
    assert.ok(!button("Retry") && !button("Save score") && scores().length === sent);
  }
}
const named = (r: Req): string => JSON.stringify([r.body.runToken, r.body.retryKey]);
const sentCount = (r: Req) => r.body.filedBefore;

/** What the page loaded, the server at the first send and the server at the retry: every mix, both layouts. */
async function switchMatrix(): Promise<void> {
  let server: any;
  /** Back to the morning, so no group of flights runs past midnight. */
  const morning = async (): Promise<void> => {
    await server?.stop();
    clock = hour = NOON - 8 * 3600_000;
    server = await lab.start({ now: hour, secret: "s".repeat(32) });
    for (const key of ["anticheat", "daily.fairness"]) await server.setFlag(key, false, TODAY);
  };
  const flip = (on: boolean) => server.setFlag("scores.safeRetry", on, TODAY);
  const onOff = (on: boolean): string => (on ? "ON" : "OFF");
  const mixes = [false, true].flatMap((page) => [false, true].flatMap((first) => [false, true].map((then) => ({ page, first, then }))));
  /** A guest's flight, launched with the page's switch at `page` and the server's at `first`. */
  const launch = async (v2: boolean, signed: boolean, page: boolean, first: boolean) => {
    await flip(page);
    setRemoteFeatures((await server.call("GET", "/api/config")).body.features);
    await flip(first);
    const t = await savedByGuest(server, v2, signed);
    const r = scores()[0];
    assert.ok(r.url.endsWith("/api/scores/conditional") && sentCount(r) === 0);
    assert.deepEqual([!!r.body.runToken, !!r.body.retryKey], [signed, page && !signed], "a new id only while the page has it on");
    return t;
  };
  type Flight = Awaited<ReturnType<typeof launch>>;
  /** The same pilot flies another run with the same numbers on the same page. */
  const flyAgain = async (t: Flight): Promise<void> => {
    await server.at((clock += 61_000));
    t.env.activeFlight = {};
    reqs = [];
    t.call.showGameOverUi();
    await flush();
  };
  /** The same account files from another device, through the route an older app uses. */
  const elsewhere = async (r: Req, score = 400): Promise<void> => {
    const { filedBefore: _, runToken: __, retryKey: ___, ...body } = r.body;
    assert.equal((await server.call("POST", "/api/scores", { ...body, score }, r.headers.Authorization.slice(7))).status, 200);
  };
  const deliver = (r: Req) => server.call(r.method, r.url, r.body, r.headers.Authorization.slice(7));
  const receipts = (name: string): number =>
    Number(lab.sql("SELECT COUNT(*) AS c FROM score_receipts r JOIN scores s ON s.id = r.score_id JOIN users u ON u.id = s.user_id WHERE u.callsign = ?", name)[0].c);
  const showsRank = (answer: any): void => {
    assert.equal(answer.status, 200);
    assert.match(line(), new RegExp(`#${answer.body.dailyRank}\\b`));
    assert.ok(!button("Retry"));
  };

  for (const v2 of [false, true]) {
    for (const signed of [false, true]) {
      await morning();
      const tag = `${v2 ? "result v2" : "old layout"}, ${signed ? "token not checked" : "no token"}`;
      for (const { page, first, then } of mixes) {
        const mix = `page ${onOff(page)}, server ${onOff(first)} then ${onOff(then)}`;
        const kept = first && (signed || page); // the server stored a receipt with the score
        await test(`${tag}, ${mix}: a saved score whose reply is lost is filed once`, async () => {
          for (const reply of ["lost", "cut"] as const) {
            const t = await launch(v2, signed, page, first);
            assert.equal((await relay(server, scores()[0], reply)).status, 200);
            await flip(then);
            assert.match(line(), /Score not confirmed/);
            await tap("Retry");
            const again = await relay(server, scores()[1]);
            if (kept && then) showsRank(again);
            else {
              assert.deepEqual([again.status, again.body.code, again.body.filed], [409, "DAILY_COUNT_CHANGED", 1]);
              assertUnconfirmed(t);
            }
            assert.deepEqual(scores()[1].body, scores()[0].body, "the same frozen request");
            assert.ok(scores().length === 2 && filed(t.name) === 1);
            assert.equal(receipts(t.name), kept ? 1 : 0, "no receipt while off");
          }
        });
        await test(`${tag}, ${mix}: a score that never arrived is filed by Retry, and its late first copy is not`, async () => {
          const t = await launch(v2, signed, page, first);
          for (let i = 0; i < 2; i++) {
            scores().at(-1)!.fail();
            await flush();
            await tap("Retry");
          }
          await flip(then);
          showsRank(await relay(server, scores()[2]));
          const late = await deliver(scores()[0]);
          assert.equal(late.status, then && (signed || page) ? 200 : 409);
          assert.equal(filed(t.name), 1);
          assert.equal(receipts(t.name), then && (signed || page) ? 1 : 0, "no receipt while off");
        });
        await test(`${tag}, ${mix}: the first copy and Retry land together`, async () => {
          const t = await launch(v2, signed, page, first);
          scores()[0].fail();
          await flush();
          await flip(then);
          await tap("Retry");
          const [, again] = await Promise.all([deliver(scores()[0]), relay(server, scores()[1])]);
          if (again.status === 200) showsRank(again);
          else assertUnconfirmed(t);
          assert.equal(filed(t.name), 1);
        });
      }
    }
    await morning();
    const tag = v2 ? "result v2" : "old layout";
    await test(`${tag}: refused sends are resent under every switch, then filed once`, async () => {
      for (const { page, first, then } of mixes) {
        const t = await launch(v2, false, page, first);
        scores()[0].ok({ error: "slow down" }, 429);
        await flush();
        assert.match(line(), /Score not saved/);
        await flip(then);
        await tap("Retry");
        showsRank(await relay(server, scores()[1]));
        assert.equal(filed(t.name), 1);
      }
    });
    await test(`${tag}: an answer that proves nothing is never taken for a refusal`, async () => {
      for (const status of [400, 408, 500, 502, 504]) {
        for (const page of [false, true]) {
          const t = await launch(v2, false, page, page);
          await deliver(scores()[0]);
          scores()[0].ok({ error: "x" }, status);
          await flush();
          assert.match(line(), /Score not confirmed/);
          await tap("Retry");
          const again = await relay(server, scores()[1]);
          if (page) showsRank(again);
          else assertUnconfirmed(t);
          assert.ok(scores().length === 2 && filed(t.name) === 1, `${status}`);
        }
      }
    });
    await morning();
    await test(`${tag}: two flights with the same numbers both count, one request each`, async () => {
      for (const on of [false, true]) {
        const t = await launch(v2, false, on, on);
        showsRank(await relay(server, scores()[0]));
        for (const before of [1, 2]) {
          await flyAgain(t);
          assert.deepEqual(scores().map(sentCount), [before], "the confirmed count is remembered");
          showsRank(await relay(server, scores()[0]));
        }
        assert.ok(scores().length === 1 && filed(t.name) === 3);
      }
    });
    await test(`${tag}: a flight after an unconfirmed one counts, and the first one's late copy does not`, async () => {
      for (const arrived of [false, true]) {
        const t = await launch(v2, false, false, false);
        const first = scores()[0];
        if (arrived) await deliver(first);
        first.fail();
        await flush();
        await flyAgain(t);
        // the count is in doubt, so it is asked for: the same numbers stored once already are no copy
        assert.equal((await relay(server, scores()[0])).status, 409);
        assert.deepEqual(scores().map(sentCount), [COUNT_UNKNOWN, arrived ? 1 : 0]);
        showsRank(await relay(server, scores()[1]));
        assert.equal((await deliver(first)).status, 409);
        assert.equal(filed(t.name), arrived ? 2 : 1);
      }
    });
    await test(`${tag}: the third attempt lost on the way is never a fourth, nor told it is out of attempts`, async () => {
      for (const arrived of [false, true]) {
        const t = await launch(v2, false, false, false);
        await relay(server, scores()[0]);
        await flyAgain(t);
        await relay(server, scores()[0]);
        await flyAgain(t);
        if (arrived) await deliver(scores()[0]);
        scores()[0].fail();
        await flush();
        await tap("Retry");
        const again = await relay(server, scores()[1]);
        if (arrived) assertUnconfirmed(t);
        else showsRank(again);
        assert.equal(filed(t.name), 3);
        await flyAgain(t);
        // the answer to Retry gave the real count, also when it confirmed nothing
        assert.equal(sentCount(scores()[0]), 3);
        assert.equal((await relay(server, scores()[0])).body.code, "DAILY_LIMIT");
        assert.match(line(), /ranked attempts/);
        assert.ok(!button("Retry") && scores().length === 1 && filed(t.name) === 3);
      }
    });
    await morning();
    await test(`${tag}: a count gone stale is corrected once, before any reply is lost`, async () => {
      for (const on of [false, true]) {
        const t = await launch(v2, false, on, on);
        await elsewhere(scores()[0]);
        assert.equal((await relay(server, scores()[0])).status, 409);
        assert.deepEqual(scores().map(sentCount), [0, 1]);
        assert.deepEqual({ ...scores()[1].body, filedBefore: 0 }, scores()[0].body, "only the count changes");
        // the corrected one is frozen in turn
        scores()[1].fail();
        await flush();
        await tap("Retry");
        assert.equal(sentCount(scores()[2]), 1);
        showsRank(await relay(server, scores()[2]));
        assert.ok(scores().length === 3 && filed(t.name) === 2);
      }
    });
    await test(`${tag}: overtaken again after the correction, it says the score is not saved and stops`, async () => {
      const t = await launch(v2, false, false, false);
      await elsewhere(scores()[0]);
      await relay(server, scores()[0]);
      await elsewhere(scores()[0]);
      assert.equal((await relay(server, scores()[1])).body.filed, 2);
      for (const redraw of [false, true]) {
        if (redraw) t.call.showGameOverUi();
        await flush();
        assert.match(line(), /Score not saved. Another score from this account/);
        assert.ok(!button("Retry") && scores().length === 2 && filed(t.name) === 2);
      }
    });
    await test(`${tag}: after a lost reply, another run in its place proves it was not saved, and it is filed once`, async () => {
      for (const on of [false, true]) {
        const t = await launch(v2, false, on, on);
        scores()[0].fail();
        await flush();
        await elsewhere(scores()[0]);
        await tap("Retry");
        assert.equal((await relay(server, scores()[1])).body.unfiled, true);
        assert.deepEqual(scores().map(sentCount), [0, 0, 1]);
        // the corrected one is lost too: the proof was for the old count, so this is open again
        await relay(server, scores()[2], "lost");
        assert.match(line(), /Score not confirmed/);
        await tap("Retry");
        assert.equal(sentCount(scores()[3]), 1);
        const again = await relay(server, scores()[3]);
        if (on) showsRank(again);
        else assertUnconfirmed(t);
        await server.at((clock += 61_000));
        for (const r of scores().slice()) assert.equal((await deliver(r)).status, on ? 200 : 409, "no late copy files");
        assert.equal(filed(t.name), 2);
      }
    });
    await morning();
    await test(`${tag}: proven not saved with its correction spent, it says not saved and stops`, async () => {
      const t = await launch(v2, false, false, false);
      scores()[0].fail();
      await flush();
      for (const at of [0, 1]) {
        await elsewhere(scores()[0], 400 + at);
        if (at === 0) await tap("Retry");
        assert.equal((await relay(server, scores()[1 + at])).body.unfiled, true);
      }
      assert.match(line(), /Score not saved. Another score from this account/);
      assert.ok(!button("Retry") && scores().length === 3 && filed(t.name) === 2);
    });
    await test(`${tag}: a save the network repeats is never filed twice, with or without another device's between`, async () => {
      for (const on of [false, true]) {
        for (const between of [false, true]) {
          const t = await launch(v2, false, on, on);
          await deliver(scores()[0]);
          if (between) await elsewhere(scores()[0]);
          const second = await relay(server, scores()[0]); // the page only sees this answer
          if (on) showsRank(second);
          else {
            assert.deepEqual([second.status, second.body.unfiled, second.body.filed], [409, false, between ? 2 : 1]);
            assertUnconfirmed(t);
          }
          assert.ok(scores().length === 1 && filed(t.name) === (between ? 2 : 1));
          // the next launch, same numbers, goes straight in on the count just learned
          await flyAgain(t);
          assert.equal(sentCount(scores()[0]), between ? 2 : 1);
          showsRank(await relay(server, scores()[0]));
          assert.ok(scores().length === 1 && filed(t.name) === (between ? 3 : 2));
        }
      }
    });
    await test(`${tag}: saved, then another device files: Retry confirms nothing and files nothing`, async () => {
      for (const first of ["arrived", "late"] as const) {
        const t = await launch(v2, false, false, false);
        if (first === "arrived") await deliver(scores()[0]);
        scores()[0].fail();
        await flush();
        if (first === "late") await deliver(scores()[0]);
        await elsewhere(scores()[0]);
        await tap("Retry");
        assert.equal((await relay(server, scores()[1])).body.unfiled, false);
        assertUnconfirmed(t);
        assert.equal(filed(t.name), 2);
      }
    });
    await test(`${tag}: another device's run with the same numbers is told from a copy only by a current count`, async () => {
      for (const known of [true, false]) {
        const t = await launch(v2, false, false, false);
        await relay(server, scores()[0]);
        await elsewhere(scores()[0], 500);
        if (!known) t.env.api.filed = null; // no profile, or another patrol's count
        await flyAgain(t);
        const answer = await relay(server, scores()[0]);
        assert.equal(answer.status, 409);
        if (known) {
          // a believed count that was out of date: nothing can tell, so it is not filed
          assertUnconfirmed(t);
          assert.equal(filed(t.name), 2);
          await flyAgain(t);
          assert.equal(sentCount(scores()[0]), 2);
          showsRank(await relay(server, scores()[0]));
        } else {
          assert.deepEqual(scores().map(sentCount), [COUNT_UNKNOWN, 2]);
          showsRank(await relay(server, scores()[1]));
        }
        assert.equal(filed(t.name), 3);
      }
    });
    await morning();
    await test(`${tag}: asking for the count files nothing, so losing that answer leaves the run not saved`, async () => {
      for (const arrived of [false, true]) {
        const t = await launch(v2, false, false, false);
        await relay(server, scores()[0]);
        t.env.api.filed = null;
        await flyAgain(t);
        if (arrived) await deliver(scores()[0]);
        scores()[0].fail();
        await flush();
        assert.match(line(), /Score not saved. Couldn't reach/);
        await tap("Retry");
        await relay(server, scores()[1]);
        assert.deepEqual(scores().map(sentCount), [COUNT_UNKNOWN, COUNT_UNKNOWN, 1]);
        // asking does not use up the one correction
        await elsewhere(scores()[0]);
        assert.equal((await relay(server, scores()[2])).body.unfiled, true);
        showsRank(await relay(server, scores()[3]));
        assert.equal((await deliver(scores()[0])).status, 409, "nor does a late copy of the question");
        assert.equal(filed(t.name), 3);
      }
    });
    await test(`${tag}: a count above the server's, as after a restored database, is never corrected down`, async () => {
      for (const lost of [false, true]) {
        const t = await launch(v2, false, false, false);
        await relay(server, scores()[0]);
        t.env.api.filed.count = 2;
        await flyAgain(t);
        if (lost) {
          scores()[0].fail();
          await flush();
          await tap("Retry");
        }
        const answer = await relay(server, scores().at(-1)!);
        assert.deepEqual([answer.status, answer.body.unfiled, answer.body.filed], [409, false, 1]);
        // a copy may still be on its way, and could file once two scores are stored
        assertUnconfirmed(t);
        const stray = scores()[0];
        assert.ok(scores().every((r) => sentCount(r) === 2) && filed(t.name) === 1);
        // the next launch goes out on the count just learned, and the stray adds its own run at most once
        await flyAgain(t);
        assert.equal(sentCount(scores()[0]), 1);
        showsRank(await relay(server, scores()[0]));
        assert.ok(scores().length === 1 && filed(t.name) === 2);
        assert.deepEqual([(await deliver(stray)).status, (await deliver(stray)).status], [200, 409]);
        assert.equal(filed(t.name), 3);
      }
    });
    await test(`${tag}: an archived patrol asks for its own count and files identical flights`, async () => {
      const t = await launch(v2, false, false, false);
      await relay(server, scores()[0]);
      lab.sql("UPDATE users SET premium_until = ? WHERE callsign = ?", clock + 86_400_000, t.name);
      t.env.webArchiveDate = t.env.runPatrolDate = YESTERDAY;
      for (const before of [0, 1]) {
        if (before) t.env.api.filed = null; // as after a reload
        await flyAgain(t);
        assert.equal((await relay(server, scores()[0])).body.filed, before);
        assert.deepEqual(scores().map((r) => [r.body.dailyDate, sentCount(r)]), [[YESTERDAY, COUNT_UNKNOWN], [YESTERDAY, before]]);
        await relay(server, scores()[1]);
      }
      assert.equal(filed(t.name), 3);
    });
    await test(`${tag}: the proof reaches a session already replaced: only the pilot who flew can file`, async () => {
      const t = await launch(v2, false, false, false);
      scores()[0].fail();
      await flush();
      await elsewhere(scores()[0]);
      await tap("Retry");
      store.set("orion.session", "b");
      const adopted = t.env.api.adoptStoredSession();
      accounts().at(-1)!.ok(BRAVO);
      await adopted;
      await relay(server, scores()[1]);
      assert.equal(scores().length, 2);
      await tap("Retry");
      assert.match(line(), /Score not saved.*flew this run and you are signed in as Bravo/);
      await tap("Switch pilot");
      await relay(server, reqs.at(-1)!);
      await relay(server, accounts().at(-1)!);
      assert.equal(sentCount(scores()[2]), 1);
      showsRank(await relay(server, scores()[2]));
      assert.equal(filed(t.name), 2);
    });
    await test(`${tag}: Retry, its late first copy and another device all at once file two runs`, async () => {
      for (let i = 0; i < 6; i++) {
        const t = await launch(v2, i % 2 === 1, false, false);
        const [first] = scores();
        first.fail();
        await flush();
        await tap("Retry");
        const sends = [() => deliver(first), () => elsewhere(first), () => relay(server, scores()[1])];
        await Promise.all([0, 1, 2].map((k) => sends[(k + i) % 3]()));
        if (scores()[2]) showsRank(await relay(server, scores()[2]));
        const rows = lab.sql("SELECT s.score FROM scores s JOIN users u ON u.id = s.user_id WHERE u.callsign = ? ORDER BY s.score", t.name);
        assert.deepEqual(rows.map((r: any) => Number(r.score)), [400, 500]);
      }
    });
    await test(`${tag}: signing back in with a fresh count does not change a lost flight's`, async () => {
      for (const arrived of [false, true]) {
        const t = await launch(v2, false, false, false);
        if (arrived) await deliver(scores()[0]);
        scores()[0].fail();
        await flush();
        const out = t.env.api.logout();
        await flush();
        await relay(server, reqs.at(-1)!);
        await out;
        await tap("Retry");
        assert.equal(scores().length, 1, "signed out, nothing is sent");
        await tap("Sign back in");
        await relay(server, reqs.at(-1)!);
        await relay(server, accounts().at(-1)!);
        assert.equal(t.env.api.filedOn(TODAY), arrived ? 1 : 0);
        assert.deepEqual(scores().map(sentCount), [0, 0]);
        const again = await relay(server, scores()[1]);
        if (arrived) assertUnconfirmed(t);
        else showsRank(again);
        assert.equal(filed(t.name), 1);
      }
    });
    await test(`${tag}: a correction is for the pilot who flew only`, async () => {
      const t = await launch(v2, false, false, false);
      await elsewhere(scores()[0]);
      store.set("orion.session", "b");
      const adopted = t.env.api.adoptStoredSession();
      accounts().at(-1)!.ok(BRAVO);
      await adopted;
      await relay(server, scores()[0]);
      assert.equal(scores().length, 1);
      await tap("Retry");
      assert.equal(scores().length, 1);
      assert.match(line(), /Score not saved.*flew this run and you are signed in as Bravo/);
    });
    await test(`${tag}: a count with no profile behind it, and a result already left, still file once`, async () => {
      const t = await launch(v2, false, false, false);
      await relay(server, scores()[0]);
      const refreshed = t.env.api.adoptStoredSession();
      accounts().at(-1)!.fail();
      await refreshed;
      t.env.api.filed = null; // as after a sign-in whose /api/me never answered
      await flyAgain(t);
      t.env.finishedRun = null;
      assert.equal((await relay(server, scores()[0])).status, 409);
      await relay(server, scores()[1]);
      assert.ok(scores().length === 2 && filed(t.name) === 2);
    });
    await morning();
    await test(`${tag}: an older server without the route never gets the run plain: Retry files it once the new one is back`, async () => {
      for (const page of [false, true]) {
        // `arrived`: the new server stored a copy before the one that reached the old server
        for (const arrived of [false, true]) {
          const t = await launch(v2, false, page, page);
          if (arrived) await deliver(scores()[0]);
          for (const tries of [1, 2]) {
            scores().at(-1)!.ok({ error: "not found" }, 404);
            await flush();
            assert.match(line(), /Score not confirmed. It may already be saved. Retry to check/);
            assert.equal(scores().length, tries, "nothing goes out until the player asks");
            await tap("Retry");
          }
          assert.ok(scores().every((r) => r.url.endsWith("/api/scores/conditional")));
          assert.deepEqual(scores()[2].body, scores()[0].body, "the same frozen request");
          const again = await relay(server, scores()[2]);
          if (arrived && !page) assertUnconfirmed(t);
          else showsRank(again);
          for (const r of scores().slice()) await deliver(r);
          assert.equal(filed(t.name), 1);
          // the next launch, same numbers, still counts
          await server.at((clock += 61_000));
          await flyAgain(t);
          showsRank(await relay(server, scores()[0]));
          assert.equal(filed(t.name), 2);
        }
      }
    });
    await test(`${tag}: an older server asked for the count stored nothing, and says so`, async () => {
      const t = await launch(v2, false, false, false);
      await relay(server, scores()[0]);
      t.env.api.filed = null;
      await flyAgain(t);
      scores()[0].ok({ error: "not found" }, 404);
      await flush();
      assert.match(line(), /Score not saved. Couldn't reach/);
      await tap("Retry");
      await relay(server, scores()[1]);
      assert.deepEqual(scores().map(sentCount), [COUNT_UNKNOWN, COUNT_UNKNOWN, 1]);
      showsRank(await relay(server, scores()[2]));
      assert.equal(filed(t.name), 2);
    });
    await test(`${tag}: a 404 whose copy was stored leaves the next launch's count in doubt, so it asks`, async () => {
      const t = await launch(v2, false, false, false);
      await deliver(scores()[0]);
      scores()[0].ok({ error: "not found" }, 404);
      await flush();
      await flyAgain(t);
      await relay(server, scores()[0]);
      assert.deepEqual(scores().map(sentCount), [COUNT_UNKNOWN, 1]);
      showsRank(await relay(server, scores()[1]));
      assert.equal(filed(t.name), 2);
    });
    await test(`${tag}: after a lost reply a missing route never leads to the plain one`, async () => {
      const t = await launch(v2, false, false, false);
      await relay(server, scores()[0], "lost");
      await tap("Retry");
      scores()[1].ok({ error: "not found" }, 404);
      await flush();
      assert.match(line(), /Score not confirmed/);
      assert.equal(scores().length, 2);
      await tap("Retry");
      assert.ok(scores()[2].url.endsWith("/conditional"));
      await relay(server, scores()[2]);
      assertUnconfirmed(t);
      assert.equal(filed(t.name), 1);
    });
    await test(`${tag}: a redraw shares the request already out and its answer`, async () => {
      for (const page of [false, true]) {
        const t = await launch(v2, false, page, page);
        t.call.showGameOverUi();
        await flush();
        assert.equal(scores().length, 1);
        const saved = await relay(server, scores()[0]);
        t.call.showGameOverUi();
        await flush();
        assert.match(line(), new RegExp(`#${saved.body.dailyRank}\\b`));
        assert.ok(scores().length === 1 && filed(t.name) === 1);
      }
    });
    await test(`${tag}: a redraw after a lost reply checks once with the same request`, async () => {
      for (const page of [false, true]) {
        for (const arrived of [false, true]) {
          const t = await launch(v2, false, page, page);
          if (arrived) await deliver(scores()[0]);
          scores()[0].fail();
          await flush();
          t.call.showGameOverUi();
          t.call.showGameOverUi();
          await flush();
          assert.equal(scores().length, 2);
          assert.deepEqual(scores()[1].body, scores()[0].body);
          const again = await relay(server, scores()[1]);
          if (arrived && !page) assertUnconfirmed(t);
          else showsRank(again);
          assert.equal(filed(t.name), 1);
        }
      }
    });
    await morning();
    await test(`${tag}: a redraw never hands the run to another pilot or a new guest`, async () => {
      for (const page of [false, true]) {
        for (const next of ["Bravo", "nobody"]) {
          const t = await launch(v2, false, page, page);
          await relay(server, scores()[0], "lost");
          const out = t.env.api.logout();
          await flush();
          reqs.at(-1)!.ok({});
          await out;
          if (next === "Bravo") {
            store.set("orion.session", "b");
            const adopted = t.env.api.adoptStoredSession();
            accounts().at(-1)!.ok(BRAVO);
            await adopted;
          }
          t.call.showGameOverUi();
          await flush();
          assert.ok(!input() && scores().length === 1, "no name form and no send");
          assert.match(line(), /Score not confirmed/);
          assert.ok(button(next === "Bravo" ? "Switch pilot" : "Sign back in"));
          assert.equal(filed(t.name), 1);
        }
      }
    });
    await morning();
    await test(`${tag}: refused at midnight, it is "not ranked" only if the server holds no copy`, async () => {
      for (const copy of ["none", "repeated", "lost, then Retry", "another run in its place", "asking"] as const) {
        const t = await launch(v2, false, false, false);
        t.env.PATROL_CLOSED_CODES.add("PATROL_EXPIRED");
        const before = clock;
        if (copy === "asking") {
          await relay(server, scores()[0]);
          t.env.api.filed = null;
          await flyAgain(t);
        } else if (copy === "another run in its place") await elsewhere(scores()[0]);
        else if (copy !== "none") await deliver(scores()[0]);
        const stored = filed(t.name);
        if (copy === "lost, then Retry") {
          scores()[0].fail();
          await flush();
          await tap("Retry");
        }
        await server.at(Date.parse(`${TODAY}T08:00:00Z`) + 86_400_000 + 1000); // past the next reset
        const answer = await relay(server, scores().at(-1)!);
        await server.at((clock = before));
        assert.equal(answer.body.code, "PATROL_EXPIRED");
        if (copy === "repeated" || copy === "lost, then Retry") {
          assert.equal(answer.body.unfiled, false);
          assertUnconfirmed(t);
        } else {
          assert.equal(answer.body.unfiled, true);
          assert.match(line(), /patrol has closed. This run is not ranked/);
          assert.ok(!button("Retry"));
        }
        assert.equal(filed(t.name), stored);
      }
    });
    await test(`${tag}: a closed patrol from a server that does not say is not called unranked`, async () => {
      const t = await launch(v2, false, false, false);
      t.env.PATROL_CLOSED_CODES.add("PATROL_EXPIRED");
      scores()[0].ok({ error: "closed", code: "PATROL_EXPIRED" }, 403);
      await flush();
      assertUnconfirmed(t);
    });
    await test(`${tag}: retried after its receipt and its patrol are gone, still filed once and not called unranked`, async () => {
      const t = await launch(v2, false, true, true);
      t.env.PATROL_CLOSED_CODES.add("PATROL_EXPIRED");
      await relay(server, scores()[0], "lost");
      await server.at((clock += 4 * 86_400_000));
      await tap("Retry");
      assert.equal((await relay(server, scores()[1])).body.code, "PATROL_EXPIRED");
      assertUnconfirmed(t);
      assert.equal(filed(t.name), 1);
    });
  }
  await server.stop();
}

/**
 * A flight belongs to the pilot who launched it. Real launch, death, result, sign-back-in and
 * server, with First flying and Next signing in somewhere along the way.
 */
async function flightOwners(): Promise<void> {
  const MORNING = NOON - 12 * 3600_000 + 60_000;
  let at = MORNING;
  let server = await lab.start({ now: at });
  const tick = async (ms: number): Promise<void> => void (await server.at((clock = at += ms)));
  const served = new WeakSet<Req>();
  /** Answer everything the page asked, except what `hold` keeps waiting. */
  const serve = async (hold: (r: Req) => boolean = () => false): Promise<void> => {
    for (;;) {
      await flush();
      const open = reqs.filter((r) => !served.has(r) && !hold(r));
      if (!open.length) return;
      for (const r of open) {
        served.add(r);
        await relay(server, r);
      }
    }
  };
  const profile = (r: Req): boolean => r.url.endsWith("/api/me");
  const score = (r: Req): boolean => /\/api\/scores/.test(r.url);
  const post = async (url: string, data: object, token?: string): Promise<any> => {
    const r = await server.call("POST", url, data, token);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body;
  };
  /** A new guest account, as another device or tab would make it. */
  const join = async (callsign: string): Promise<{ name: string; token: string; secret: string }> => {
    await tick(2000);
    const r = await post("/api/auth/guest", { callsign, country: "CA" });
    return { name: callsign, token: r.token, secret: r.guestSecret };
  };
  type Pilot = Awaited<ReturnType<typeof join>>;
  /** The session changes under the page, as native does it. `null` is an expiry. */
  const adopt = async (api: any, token: string | null, hold?: (r: Req) => boolean): Promise<void> => {
    if (token) store.set("orion.session", token);
    else store.delete("orion.session");
    const done = api.adoptStoredSession();
    await serve(hold);
    if (!hold) await done;
  };
  /** What the server holds for a pilot: [score, patrol date or null]. */
  const runs = (name: string): [number, string | null][] =>
    lab.sql("SELECT s.score AS score, s.daily_date AS day FROM scores s JOIN users u ON u.id = s.user_id WHERE u.callsign = ? ORDER BY s.id", name)
      .map((r: any) => [r.score, r.day]);
  const record = (): any => JSON.parse(store.get("orion.dailyAttempts") ?? "null");
  const today = (): any[] => [record().owner, record().used, record().best?.score ?? 0];
  const quiet = (): any => new Proxy({}, { get: () => noop });
  const newWorld = (): any => ({
    score: 0, scoreKills: 0, scoreSurvival: 0, scoreBonuses: 0, time: 0, kills: 0, grazes: 0, maxMultiplier: 1,
    overdrive: { hotCount: 0, fires: 0 }, rules: { preview: false, overdrive: null }, shipTrack: [], clipArena: { w: 1, h: 1 }, deathCause: null,
  });

  /** A page with First signed in (or a guest's). Next already has 300 on today's board. */
  const page = async (v2: boolean, over: Env = {}, guest = false, gates = false) => {
    await tick(600_000);
    const n = ++pilots;
    const [first, next] = [await join(`First${n}`), await join(`Next${n}`)];
    await post("/api/scores", {
      score: 300, timeSurvived: 30, kills: 0, maxMultiplier: 1, mode: "desktop", gameMode: "classic", platform: "desktop",
      daily: true, dailyDate: TODAY, liveLaunch: true, fairnessAware: true,
    }, next.token);
    const t = boot({
      state: "menu", world: newWorld(), createWorld: newWorld, bestScore: 0, bestTime: 0, fx: null, accumulator: 0, recordBeaten: false, reviewCandidate: null,
      pendingDaily: true, pendingTraining: false, pendingFirstFlight: false, pendingUnranked: false, pendingGameMode: "classic", pendingNativeAuth: null,
      activeRunTokenSeq: 0, activeRecording: null, lastClipReady: null, lastClipSidecar: null, lastClipBasename: null, clipPowerLog: [],
      currentViewScale: 1, lastFirstFlightHint: "", hashString: () => 1, shouldRecordLocalBest, PREVIEW_DAY: null, unrankedDailyUnlocked: () => true,
      audio: quiet(), particles: quiet(), popups: quiet(), pace: quiet(), orders: { onRunStart: noop, runStats: () => null }, input: {},
      renderer: { viewW: 1, viewH: 1 }, canvas: { clientWidth: 1, clientHeight: 1 }, resolveRunRules: () => ({ preview: false, overdrive: null }),
      mutatorViewScale: () => 1, clamp01: (x: number) => x, setRunSeed: noop, setActiveMutators: noop, clearActiveMutators: noop, setPlayChrome: async () => {},
      ordersParamsFor: () => null, activeChallengeTarget: () => null, paceTargetFor: () => null, challengeParams: () => null,
      challengeShareExtras: () => ({}), challengeSendBackCode: () => null, noteChallengeShared: noop, shellSignedOutPosted: false,
      shared: [] as any[], sharePatrol: async (s: any) => (t.env.shared.push(s), "copied"), ...over,
    }, v2, gates);
    clock = at; // boot() resets it
    const { env, call } = t;
    env.ui.hideAll = () => (body.innerHTML = "");
    if (!guest) {
      store.set("orion.guestSecret", first.secret);
      await adopt(env.api, first.token);
      assert.equal(env.api.user.callsign, first.name);
    }
    const fly = async (seconds: number): Promise<void> => {
      call.startRun();
      await serve();
      await tick(seconds * 1000);
    };
    const die = (seconds: number, points = 500): void => {
      Object.assign(env.world, { time: seconds, score: points });
      call.onGameOver();
    };
    const share = async (): Promise<any> => (await call.shareCurrent("square"), env.shared.at(-1));
    const otherTab = async (p: Pilot): Promise<any> => {
      const api = new Api();
      await adopt(api, p.token);
      return api;
    };
    /** Back in the lobby: the name, attempts left and best it shows, and what its share would send. */
    const lobby = async (): Promise<any[]> => {
      env.state = "menu";
      env.shared.length = 0;
      const info = call.dailyLobbyInfo();
      const card = await share();
      return [info.callsign, info.attemptsLeft, info.best?.score ?? 0, card ? [card.callsign, card.score] : null];
    };
    return { env, call, api: env.api, first, next, fly, die, share, lobby, otherTab };
  };
  /** A page opened on a stored token whose /api/me is still out. No guest secret, as before that was kept. */
  const startup = async (v2: boolean, token?: "expired") => {
    const t = await page(v2, {}, true);
    store.set("orion.session", token ?? t.first.token);
    const api = (t.env.api = new Api());
    const init = api.init();
    await serve(profile);
    assert.ok(api.holdsSession && !api.user);
    return { t, init };
  };
  /** A fresh load of the page on the same device, holding `token`. Answers all but what `hold` keeps. */
  const reload = async (t: Awaited<ReturnType<typeof page>>, token: string, hold?: (r: Req) => boolean): Promise<void> => {
    store.set("orion.session", token);
    body.innerHTML = "";
    const api = new Api();
    Object.assign(t.env, { api, state: "menu", pageDay: null, activeFlight: {}, finishedRun: null, latestDailyResult: null, lastRunShare: null, launchCheck: null, pageFlights: [] });
    void api.init();
    await serve(hold);
  };
  /** First flew 500 here. Then a fresh page holds another token, Next's by default, and its profile is still out. */
  const arrive = async (v2: boolean, token?: string) => {
    const t = await page(v2);
    await t.fly(30);
    t.die(30);
    t.call.showGameOverUi();
    await serve();
    await tick(61_000);
    assert.deepEqual(today(), [t.first.name.toLowerCase(), 1, 500]);
    await reload(t, token ?? t.next.token, profile);
    assert.ok(t.env.api.holdsSession && !t.env.api.user);
    return { t, theirs: store.get("orion.dailyAttempts") };
  };
  /** The page's own answer to a day record another tab wrote. */
  const hearStorage = (t: Awaited<ReturnType<typeof page>>): void => {
    const code = main.code.match(/^window\.addEventListener\("storage", [\s\S]*?^}\);/m)?.[0];
    assert.ok(code, "main.ts listens to other tabs");
    let hear: (e: object) => void = noop;
    new Function("window", "DAILY_ATTEMPTS_KEY", "pilotDay", code)({ addEventListener: (_: string, f: typeof hear) => (hear = f) }, save.DAILY_ATTEMPTS_KEY, t.call.pilotDay);
    hear({ key: "orion.dailyAttempts" });
  };
  /** Another tab signs Next in, then First again: First's record is rebuilt from filed scores. */
  const roundTrip = async (t: Awaited<ReturnType<typeof page>>, after: () => void = noop): Promise<Pilot> => {
    const again = { ...t.first, ...(await post("/api/auth/guest", { reopenCallsign: t.first.name, country: "CA", guestSecret: t.first.secret })) };
    for (const p of [t.next, again]) {
      await t.otherTab(p);
      after();
    }
    return again;
  };
  /** Nothing filed and no name form, and a redraw agrees. */
  const held = async (t: Awaited<ReturnType<typeof page>>, says: RegExp): Promise<void> => {
    for (const redraw of [false, true]) {
      if (redraw) t.call.showGameOverUi();
      await serve();
      assert.match(line(), says);
      assert.ok(!input(), "no name form");
      assert.deepEqual([runs(t.first.name), runs(t.next.name)], [[], [[300, TODAY]]]);
    }
  };

  for (const v2 of [false, true]) {
    const tag = v2 ? "result v2" : "old layout";
    if (v2) {
      // back to the morning, so the second layout's flights do not run past midnight
      await server.stop();
      server = await lab.start({ now: (clock = at = MORNING) });
    }
    for (const seconds of [14, 30]) {
      const short = seconds < 15;
      const own: [number, string | null] = [500, short ? null : TODAY];

      await test(`owner, ${tag}, ${seconds}s: the same pilot files as before`, async () => {
        const t = await page(v2);
        await t.fly(seconds);
        assert.deepEqual(today(), [t.first.name.toLowerCase(), 1, 0]);
        t.die(seconds);
        t.call.showGameOverUi();
        await serve();
        assert.deepEqual(runs(t.first.name), [own]);
        assert.deepEqual(today(), [t.first.name.toLowerCase(), short ? 0 : 1, short ? 0 : 500]);
      });

      for (const when of ["before death", "between death and the result"]) {
        await test(`owner, ${tag}, ${seconds}s: another pilot signed in ${when} gets nothing; switching back files it`, async () => {
          const t = await page(v2);
          await t.fly(seconds);
          if (when !== "before death") t.die(seconds);
          await adopt(t.api, t.next.token);
          const theirs = store.get("orion.dailyAttempts");
          assert.deepEqual(today(), [t.next.name.toLowerCase(), 1, 300]);
          if (when === "before death") t.die(seconds);
          t.call.showGameOverUi();
          await held(t, new RegExp(`${t.first.name} flew this run and you are signed in as ${t.next.name}`));
          assert.equal(store.get("orion.dailyAttempts"), theirs, "Next's attempts and best are untouched");
          if (!short) {
            const card = await t.share();
            assert.deepEqual([card.callsign, card.rank, card.attempt, card.score], [t.first.name, null, 1, 500]);
          }
          await tap("Switch pilot");
          await serve();
          assert.deepEqual([runs(t.first.name), runs(t.next.name)], [[own], [[300, TODAY]]]);
          if (!short) assert.deepEqual(today(), [t.first.name.toLowerCase(), 1, 500], "the spent attempt and the best are First's again");
        });

        await test(`owner, ${tag}, ${seconds}s: a session lost ${when} never becomes a new guest; signing back in files it`, async () => {
          const t = await page(v2);
          await t.fly(seconds);
          if (when !== "before death") t.die(seconds);
          await adopt(t.api, null);
          if (when === "before death") t.die(seconds);
          t.call.showGameOverUi();
          await held(t, new RegExp(`Your session ended. Sign back in as ${t.first.name}`));
          assert.deepEqual(today(), [t.first.name.toLowerCase(), short ? 0 : 1, short ? 0 : 500], "First's own record still counts it");
          if (!short) assert.equal((await t.share()).callsign, t.first.name);
          await tap("Sign back in");
          await serve();
          assert.deepEqual(runs(t.first.name), [own]);
        });
      }

      await test(`owner, ${tag}, ${seconds}s: the same pilot signed in again mid-flight just files`, async () => {
        const t = await page(v2);
        await t.fly(seconds);
        await adopt(t.api, null);
        const again = await post("/api/auth/guest", { reopenCallsign: t.first.name, country: "CA", guestSecret: t.first.secret });
        await adopt(t.api, again.token);
        t.die(seconds);
        t.call.showGameOverUi();
        await serve();
        assert.deepEqual(runs(t.first.name), [own]);
        assert.ok(!input() && !button("Sign back in"));
      });

      await test(`owner, ${tag}, ${seconds}s: another pilot in a second tab keeps their day; this tab still files for its own`, async () => {
        const t = await page(v2);
        await t.fly(seconds);
        await t.otherTab(t.next);
        const theirs = store.get("orion.dailyAttempts");
        t.die(seconds);
        t.call.showGameOverUi();
        await serve(score);
        assert.equal(store.get("orion.dailyAttempts"), theirs, "no refund and no best from this tab");
        await serve();
        assert.equal(store.get("orion.dailyAttempts"), theirs, "nor a late rank");
        assert.deepEqual([runs(t.first.name), runs(t.next.name)], [[own], [[300, TODAY]]]);
        if (!short) {
          const card = await t.share();
          assert.deepEqual([card.callsign, card.attempt, card.score], [t.first.name, 1, 500]);
          assert.ok(card.rank > 0);
        }
      });

      await test(`owner, ${tag}, ${seconds}s: a launch after the second tab's sign-in spends nothing of theirs`, async () => {
        const t = await page(v2);
        await t.otherTab(t.next);
        const theirs = store.get("orion.dailyAttempts");
        await t.fly(seconds);
        t.die(seconds);
        t.call.showGameOverUi();
        await serve();
        assert.equal(store.get("orion.dailyAttempts"), theirs);
        assert.deepEqual(runs(t.first.name), [own]);
        // /api/me named First's count before Next signed in, so this one is known to be the first
        if (!short) assert.equal((await t.share()).attempt, 1);
      });

      await test(`owner, ${tag}, ${seconds}s: lobby, share and Fly again stay First's after Next signs in on another tab`, async () => {
        const t = await page(v2);
        const left: unknown[] = [];
        const paint = t.env.ui.showGameOver.bind(t.env.ui);
        t.env.ui.showGameOver = (stats: any) => (left.push(stats.attemptsLeft), paint(stats));
        await t.fly(seconds);
        const other = await t.otherTab(t.next);
        const theirs = store.get("orion.dailyAttempts");
        assert.deepEqual(await t.lobby(), [t.first.name, 2, 0, null], "before the flight ends: Next's 300 is nowhere");
        t.env.state = "playing";
        t.die(seconds);
        t.call.showGameOverUi();
        await serve();
        const kept = short ? 0 : 1;
        const best = short ? 0 : 500;
        assert.deepEqual(left, [3 - kept], "Fly again counts First's attempts");
        assert.deepEqual(await t.lobby(), [t.first.name, 3 - kept, best, short ? null : [t.first.name, 500]]);
        // a second flight in this tab, then a fresh answer from the server
        await tick(61_000);
        await t.fly(30);
        t.die(30, 700);
        t.call.showGameOverUi();
        await serve();
        assert.equal((await t.share()).attempt, kept + 1);
        for (const refreshed of [false, true]) {
          if (refreshed) {
            const done = t.api.refreshAccount();
            await serve();
            await done;
          }
          assert.deepEqual(await t.lobby(), [t.first.name, 2 - kept, 700, [t.first.name, 700]]);
          assert.equal(store.get("orion.dailyAttempts"), theirs, "Next's record is byte for byte the same");
        }
        assert.deepEqual([other.dailyToday.used, other.dailyToday.best], [1, 300]);
      });

      await test(`owner, ${tag}, ${seconds}s: a free flight of the same pilot in a second tab stays refunded`, async () => {
        const t = await page(v2);
        const earlier = save.useDailyAttempt(TODAY, record());
        await t.fly(seconds);
        assert.equal(today()[1], 2);
        save.refundDailyAttempt(earlier); // the second tab's flight ended inside 15 seconds
        t.die(seconds);
        t.call.showGameOverUi();
        await serve();
        assert.deepEqual(today(), [t.first.name.toLowerCase(), short ? 0 : 1, short ? 0 : 500]);
      });

      for (const where of ["on this page", "on another tab"]) {
        await test(`owner, ${tag}, ${seconds}s: First to Next to First ${where} before death gives the launch count back once`, async () => {
          const t = await page(v2);
          await t.fly(20); // quit: spent, and unknown to the server
          await t.fly(seconds);
          assert.deepEqual(today(), [t.first.name.toLowerCase(), 2, 0]);
          const again = { ...t.first, ...(await post("/api/auth/guest", { reopenCallsign: t.first.name, country: "CA", guestSecret: t.first.secret })) };
          for (const p of [t.next, again]) await (where === "on this page" ? adopt(t.api, p.token) : t.otherTab(p));
          assert.deepEqual(today(), [t.first.name.toLowerCase(), 0, 0], "rebuilt from filed scores alone");
          t.die(seconds);
          for (const redraw of [false, true]) {
            t.call.showGameOverUi();
            await serve();
            assert.deepEqual(today(), [t.first.name.toLowerCase(), short ? 1 : 2, short ? 0 : 500], redraw ? "redraw" : "result");
          }
          assert.deepEqual(runs(t.first.name), [own]);
          assert.deepEqual((await t.lobby()).slice(0, 3), [t.first.name, short ? 2 : 1, short ? 0 : 500]);
        });
      }

      await test(`owner, ${tag}, ${seconds}s: a guest's attempt adopted on another tab is handed back only if it was free`, async () => {
        for (const filed of [false, true]) {
          const t = await page(v2, {}, true);
          const by = filed ? t.next : t.first; // Next has one score filed, which covers the one attempt
          await t.fly(seconds);
          await t.otherTab(by);
          const theirs = today();
          assert.deepEqual(theirs, [by.name.toLowerCase(), 1, filed ? 300 : 0]);
          t.die(seconds);
          t.call.showGameOverUi();
          await serve();
          t.call.showGameOverUi();
          await serve();
          assert.deepEqual(today(), short && !filed ? [by.name.toLowerCase(), 0, 0] : theirs);
          assert.ok(input(), "still a guest's flight");
        }
      });

      await test(`owner, ${tag}, ${seconds}s: a new patrol launched with a known profile names its pilot`, async () => {
        const t = await page(v2);
        store.delete("orion.dailyAttempts"); // a tab left open over the reset
        await t.fly(seconds);
        assert.deepEqual(today(), [t.first.name.toLowerCase(), 1, 0]);
        await t.otherTab(t.next);
        const theirs = store.get("orion.dailyAttempts");
        t.die(seconds);
        t.call.showGameOverUi();
        await serve();
        assert.deepEqual(today(), [t.next.name.toLowerCase(), 1, 300]);
        assert.equal(store.get("orion.dailyAttempts"), theirs);
      });

      await test(`owner, ${tag}, ${seconds}s: a guest launched on a session the server then refuses can save or sign in`, async () => {
        for (const how of ["name", "sign in"]) {
          for (const late of [false, true]) {
            const { t, init } = await startup(v2, "expired");
            t.call.startRun();
            await serve(late ? profile : undefined);
            await tick(seconds * 1000);
            t.die(seconds);
            t.call.showGameOverUi();
            if (late) {
              await serve((r) => profile(r) || score(r));
              assert.ok(!input(), "no name form while the session is still being checked");
            }
            await serve();
            await init;
            assert.ok(input() && !t.env.api.holdsSession && !store.has("orion.session"), `${how}, late=${late}: ${line()}`);
            if (how === "sign in") {
              t.env.community = { showAuth: (done: () => void) => (t.env.authDone = done) };
              await tap("Already a pilot? Sign in");
              await adopt(t.env.api, t.first.token);
              t.env.authDone();
            } else {
              input()!.value = `New${pilots}`;
              await tap("Save score");
            }
            await serve();
            assert.deepEqual(runs(how === "name" ? `New${pilots}` : t.first.name), [own], `${how}, late=${late}`);
            assert.deepEqual(today().slice(1), [short ? 0 : 1, short ? 0 : 500]);
          }
        }
      });

      for (const when of ["in flight", "at the result", "after the save"]) {
        await test(`owner, ${tag}, ${seconds}s: First's day stays hidden and unspent until Next's profile loads ${when}`, async () => {
          const { t, theirs } = await arrive(v2);
          const next = t.next.name.toLowerCase();
          const used = short ? 1 : 2;
          const best = short ? 300 : 500;
          assert.deepEqual(await t.lobby(), [undefined, null, 0, null]);
          t.call.startRun();
          await serve(profile);
          assert.equal(store.get("orion.dailyAttempts"), theirs, "the launch spends nothing of First's");
          if (when === "in flight") {
            await serve();
            assert.deepEqual(today(), [next, 2, 300], "counted as soon as the pilot is known");
            assert.deepEqual((await t.lobby()).slice(0, 3), [t.next.name, 1, 300]);
          }
          await tick(seconds * 1000);
          t.die(seconds);
          t.call.showGameOverUi();
          await serve(when === "after the save" ? profile : (r) => profile(r) || score(r));
          if (when !== "in flight") {
            assert.equal(store.get("orion.dailyAttempts"), theirs);
            assert.equal((await t.share())?.attempt ?? null, null, "no attempt number it does not know");
            await serve(score);
          }
          assert.deepEqual(today(), [next, used, best], "before the score is filed, and not twice after");
          await serve();
          assert.deepEqual([runs(t.first.name), runs(t.next.name)], [[[500, TODAY]], [[300, TODAY], own]]);
          if (!short) {
            const card = await t.share();
            assert.deepEqual([card.callsign, card.attempt, card.score], [t.next.name, 2, 500]);
            assert.ok(card.rank > 0 && record().best.rank > 0);
          }
          for (const refreshed of [false, true]) {
            if (refreshed) await reload(t, t.next.token);
            assert.deepEqual(await t.lobby(), [t.next.name, 3 - used, best, [t.next.name, best]]);
            assert.deepEqual(today(), [next, used, best]);
          }
        });
      }

      for (const how of ["offline", "error", "refused"]) {
        await test(`owner, ${tag}, ${seconds}s: a profile that fails (${how}) shows nothing of First's, and the flight still saves`, async () => {
          const { t, theirs } = await arrive(v2, how === "refused" ? "expired" : undefined);
          const me = reqs.find((r) => profile(r) && !served.has(r))!;
          if (how !== "refused") {
            served.add(me);
            if (how === "offline") me.fail();
            else me.ok({ error: "busy" }, 500);
          }
          await serve();
          t.env.api.online = true; // whatever comes next gets through
          assert.deepEqual(await t.lobby(), [undefined, null, 0, null]);
          await t.fly(seconds);
          t.die(seconds);
          t.call.showGameOverUi();
          await serve();
          assert.equal(store.get("orion.dailyAttempts"), theirs);
          assert.deepEqual(await t.lobby(), [undefined, null, 0, null]);
          if (how === "refused") {
            const name = `New${pilots}`;
            input()!.value = name;
            await tap("Save score");
            await serve();
            assert.deepEqual([runs(name), today()], [[own], [name.toLowerCase(), short ? 0 : 1, short ? 0 : 500]]);
          } else {
            assert.deepEqual(runs(t.next.name), [[300, TODAY], own]);
            await reload(t, t.first.token);
            assert.deepEqual([today(), await t.lobby()], [[t.first.name.toLowerCase(), 1, 500], [t.first.name, 2, 500, [t.first.name, 500]]]);
          }
          assert.deepEqual(runs(t.first.name), [[500, TODAY]]);
        });
      }

      await test(`owner, ${tag}, ${seconds}s: an attempt of a session that ends or is replaced before its profile is charged to nobody`, async () => {
        for (const then of ["ends", "First"]) {
          const { t } = await arrive(v2);
          t.call.startRun();
          await serve(profile);
          served.add(reqs.filter(profile).at(-1)!); // never answered
          await adopt(t.env.api, then === "ends" ? null : t.first.token);
          await tick(seconds * 1000);
          t.die(seconds);
          t.call.showGameOverUi();
          await serve();
          assert.match(line(), /couldn't confirm which account flew this run/, then);
          assert.deepEqual([runs(t.first.name), runs(t.next.name)], [[[500, TODAY]], [[300, TODAY]]], then);
          assert.deepEqual(today(), [t.first.name.toLowerCase(), 1, 500], then);
          if (then === "First") assert.deepEqual(await t.lobby(), [t.first.name, 2, 500, [t.first.name, 500]]);
        }
      });

      await test(`owner, ${tag}, ${seconds}s: two launches before the profile, one quit, both reach the right pilot`, async () => {
        const { t } = await arrive(v2);
        t.call.startRun();
        await serve(profile);
        await tick(20_000);
        t.call.startRun();
        await serve(profile);
        await tick(seconds * 1000);
        t.die(seconds);
        t.call.showGameOverUi();
        await serve(profile);
        await serve();
        assert.deepEqual(today(), [t.next.name.toLowerCase(), short ? 2 : 3, short ? 300 : 500]);
        if (!short) assert.equal((await t.share()).attempt, 3);
      });

      await test(`owner, ${tag}, ${seconds}s: a profile that loads after another tab took the day back leaves that day alone`, async () => {
        const { t, theirs } = await arrive(v2);
        const waiting = reqs.filter(profile).at(-1)!;
        t.call.startRun();
        await serve(profile);
        await adopt(new Api(), t.first.token, (r) => r === waiting);
        await serve(); // Next's, on the first page
        assert.deepEqual(await t.lobby(), [t.next.name, 1, 300, [t.next.name, 300]]);
        t.env.state = "playing";
        await tick(seconds * 1000);
        t.die(seconds);
        t.call.showGameOverUi();
        await serve();
        assert.deepEqual((await t.lobby()).slice(0, 3), [t.next.name, short ? 2 : 1, short ? 300 : 500]);
        assert.equal(store.get("orion.dailyAttempts"), theirs);
        assert.deepEqual([runs(t.first.name), runs(t.next.name)], [[[500, TODAY]], [[300, TODAY], own]]);
        await reload(t, t.next.token);
        assert.deepEqual(today(), [t.next.name.toLowerCase(), short ? 1 : 2, short ? 300 : 500]);
      });

      await test(`owner, ${tag}, ${seconds}s: on a fresh day, a launch before the profile is not adopted by another tab's pilot`, async () => {
        const t = await page(v2, {}, true);
        await adopt(t.api, t.next.token, profile);
        const waiting = reqs.filter(profile).at(-1)!;
        assert.deepEqual((await t.lobby()).slice(1), [3, 0, null]);
        t.call.startRun();
        await serve(profile);
        await adopt(new Api(), t.first.token, (r) => r === waiting);
        const theirs = store.get("orion.dailyAttempts");
        assert.deepEqual(today(), [t.first.name.toLowerCase(), 0, 0], "First has flown nothing");
        await serve();
        await tick(seconds * 1000);
        t.die(seconds);
        t.call.showGameOverUi();
        await serve();
        assert.deepEqual((await t.lobby()).slice(0, 3), [t.next.name, short ? 2 : 1, short ? 300 : 500]);
        assert.equal(store.get("orion.dailyAttempts"), theirs);
        assert.deepEqual(runs(t.next.name), [[300, TODAY], own]);
      });

      for (const seen of ["in the lobby", "from the other tab's write"]) {
        await test(`owner, ${tag}, ${seconds}s: a quit attempt survives First to Next to First between flights, seen ${seen}`, async () => {
          const t = await page(v2);
          const first = t.first.name.toLowerCase();
          await t.fly(20); // quit: spent, and unknown to the server
          const again = await roundTrip(t, seen === "in the lobby" ? noop : () => hearStorage(t));
          if (seen === "in the lobby") {
            assert.deepEqual(today(), [first, 0, 0], "rebuilt from filed scores alone");
            assert.deepEqual(await t.lobby(), [t.first.name, 2, 0, null]);
          } else {
            await reload(t, again.token); // without a look at the lobby first
          }
          assert.deepEqual(today(), [first, 1, 0]);
          await t.fly(seconds);
          assert.deepEqual(today(), [first, 2, 0], "a second launch is the second attempt");
          t.die(seconds);
          t.call.showGameOverUi();
          await serve();
          await reload(t, again.token);
          assert.deepEqual(today(), [first, short ? 1 : 2, short ? 0 : 500]);
          assert.deepEqual((await t.lobby()).slice(0, 3), [t.first.name, short ? 2 : 1, short ? 0 : 500]);
          assert.deepEqual(runs(t.first.name), [own]);
        });
      }

      await test(`owner, ${tag}, ${seconds}s: two tabs of First each hand back their own free flight, also after the day was rebuilt`, async () => {
        for (const rebuilt of [false, true]) {
          const t = await page(v2);
          const other = save.useDailyAttempt(TODAY, record()); // the second tab's flight
          await t.fly(seconds);
          if (rebuilt) await roundTrip(t, () => hearStorage(t));
          assert.equal(today()[1], 2);
          save.refundDailyAttempt(other);
          hearStorage(t);
          assert.deepEqual((await t.lobby()).slice(1, 3), [2, 0], "the refund is not undone");
          t.die(seconds);
          for (const redraw of [false, true]) {
            t.call.showGameOverUi();
            await serve();
            assert.deepEqual(today(), [t.first.name.toLowerCase(), short ? 0 : 1, short ? 0 : 500], `rebuilt=${rebuilt}, redraw=${redraw}`);
          }
        }
      });

      await test(`owner, ${tag}, ${seconds}s: a guest's second launch never touches the day that adopted the first`, async () => {
        const t = await page(v2, {}, true);
        await t.fly(20);
        await t.otherTab(t.first);
        const theirs = store.get("orion.dailyAttempts");
        assert.deepEqual(today(), [t.first.name.toLowerCase(), 1, 0]);
        await t.fly(seconds);
        assert.equal(store.get("orion.dailyAttempts"), theirs);
        assert.equal((await t.lobby())[1], 1);
        t.die(seconds);
        for (const redraw of [false, true]) {
          t.call.showGameOverUi();
          await serve();
          assert.equal(store.get("orion.dailyAttempts"), theirs, `redraw=${redraw}`);
          if (!short) assert.equal((await t.share()).attempt, 2);
        }
        assert.deepEqual((await t.lobby()).slice(1, 3), [short ? 2 : 1, short ? 0 : 500]);
        input()!.value = `New${pilots}`;
        await tap("Save score");
        await serve();
        assert.deepEqual([runs(`New${pilots}`), today()], [[own], [`new${pilots}`, short ? 0 : 1, short ? 0 : 500]]);
      });

      await test(`owner, ${tag}, ${seconds}s: a guest saves a name, signs in from the result or mid-flight`, async () => {
        for (const how of ["name", "result", "mid-flight"]) {
          const t = await page(v2, {}, true);
          await t.fly(seconds);
          assert.equal(today()[1], 1);
          if (how === "mid-flight") await adopt(t.api, t.first.token);
          t.die(seconds);
          t.call.showGameOverUi();
          await serve();
          if (how !== "mid-flight") assert.ok(input(), "a guest still gets the form");
          if (how === "result") {
            t.env.community = { showAuth: (done: () => void) => (t.env.authDone = done) };
            await tap("Already a pilot? Sign in");
            await adopt(t.api, t.first.token);
            t.env.authDone();
          }
          const name = how === "name" ? `New${pilots}` : t.first.name;
          if (how === "name") {
            input()!.value = name;
            await tap("Save score");
          }
          await serve();
          assert.deepEqual(runs(name), [own], how);
          assert.deepEqual(today().slice(1), [short ? 0 : 1, short ? 0 : 500], how);
        }
      });
    }

    await test(`owner, ${tag}: a session whose profile is still loading at the result is checked, not guessed`, async () => {
      for (const same of [true, false]) {
        const t = await page(v2);
        await t.fly(30);
        const token = same
          ? (await post("/api/auth/guest", { reopenCallsign: t.first.name, country: "CA", guestSecret: t.first.secret })).token
          : t.next.token;
        await adopt(t.api, token, profile);
        t.die(30);
        t.call.showGameOverUi();
        await serve(profile);
        assert.ok(!input() && !runs(t.first.name).length, "nothing is sent or asked yet");
        await serve();
        assert.deepEqual([runs(t.first.name), runs(t.next.name)], [same ? [[500, TODAY]] : [], [[300, TODAY]]]);
        if (!same) assert.match(line(), /flew this run and you are signed in as/);
      }
    });

    await test(`owner, ${tag}: a launch before the profile loaded is that session's, and nobody else's`, async () => {
      for (const then of ["loads", "Next", "expires"]) {
        const t = await page(v2, {}, true);
        await adopt(t.api, t.first.token, profile);
        t.call.startRun();
        await serve(profile);
        await tick(30_000);
        if (then === "loads") await serve();
        else await adopt(t.api, then === "Next" ? t.next.token : null);
        t.die(30);
        t.call.showGameOverUi();
        await serve();
        assert.ok(!input(), then);
        assert.deepEqual([runs(t.first.name), runs(t.next.name)], [then === "loads" ? [[500, TODAY]] : [], [[300, TODAY]]], then);
        if (then !== "loads") assert.match(line(), /couldn't confirm which account flew this run/);
        if (then === "Next") assert.deepEqual(today().slice(0, 1).concat(today()[2]), [t.next.name.toLowerCase(), 300]);
      }
    });

    await test(`owner, ${tag}: a refused startup session another tab replaced or ended still blocks`, async () => {
      for (const then of ["Next", "signed out"]) {
        const { t, init } = await startup(v2, "expired");
        t.call.startRun();
        await serve(profile);
        if (then === "Next") store.set("orion.session", t.next.token);
        else store.delete("orion.session");
        await serve();
        await init;
        assert.equal(store.get("orion.session"), then === "Next" ? t.next.token : undefined, "the newer session is left alone");
        await tick(30_000);
        t.die(30);
        t.call.showGameOverUi();
        await held(t, /couldn't confirm which account flew this run/);
      }
    });

    await test(`owner, ${tag}: a startup session whose profile loads mid-flight files for its pilot, without a guest secret`, async () => {
      const { t, init } = await startup(v2);
      t.call.startRun();
      await serve();
      await init;
      await tick(30_000);
      t.die(30);
      t.call.showGameOverUi();
      await serve();
      assert.ok(!store.has("orion.guestSecret"));
      assert.deepEqual([runs(t.first.name), today()], [[[500, TODAY]], [t.first.name.toLowerCase(), 1, 500]]);
    });

    await test(`owner, ${tag}: a profile that loads after a failed send names the pilot for whoever signs in next`, async () => {
      const t = await page(v2, {}, true);
      await adopt(t.api, t.first.token, profile);
      t.call.startRun();
      await serve(profile);
      await tick(30_000);
      t.die(30);
      t.call.showGameOverUi();
      await serve((r) => profile(r) || score(r));
      assert.equal(scores().length, 1);
      served.add(scores()[0]);
      scores()[0].fail();
      await serve(); // the profile lands now
      assert.equal(t.api.user.callsign, t.first.name);
      await adopt(t.api, t.next.token);
      await tap("Retry");
      await serve();
      assert.match(line(), new RegExp(`${t.first.name} flew this run and you are signed in as ${t.next.name}`));
      assert.deepEqual([runs(t.first.name), runs(t.next.name)], [[], [[300, TODAY]]]);
      await adopt(t.api, t.first.token);
      t.call.showGameOverUi();
      await serve();
      assert.deepEqual([runs(t.first.name), runs(t.next.name)], [[[500, TODAY]], [[300, TODAY]]]);
    });

    await test(`owner, ${tag}: a guest who signs in mid-flight keeps that session while its profile loads at the result`, async () => {
      for (const good of [true, false]) {
        const t = await page(v2, {}, true);
        await t.fly(30);
        const token = good ? t.first.token : "expired";
        await adopt(t.api, token, profile);
        t.die(30);
        t.call.showGameOverUi();
        await serve(profile);
        assert.ok(!input() && store.get("orion.session") === token && !scores().length, "no form that would replace the session");
        await serve();
        if (good) assert.deepEqual([runs(t.first.name), today()], [[[500, TODAY]], [t.first.name.toLowerCase(), 1, 500]]);
        else {
          assert.ok(input(), "nobody's session: a guest again");
          input()!.value = `New${pilots}`;
          await tap("Save score");
          await serve();
          assert.deepEqual(runs(`New${pilots}`), [[500, TODAY]]);
        }
      }
    });

    await test(`owner, ${tag}: a save that failed before the profile loaded counts once after Retry`, async () => {
      const { t } = await arrive(v2);
      t.call.startRun();
      await serve(profile);
      await tick(30_000);
      t.die(30);
      t.call.showGameOverUi();
      await serve((r) => profile(r) || score(r));
      const sent = scores().at(-1)!;
      served.add(sent);
      sent.fail();
      await serve();
      const day = [t.next.name.toLowerCase(), 2, 500];
      assert.deepEqual([today(), runs(t.next.name)], [day, [[300, TODAY]]]);
      await tap("Retry");
      await serve();
      assert.deepEqual([today(), runs(t.next.name)], [day, [[300, TODAY], [500, TODAY]]]);
      assert.ok(record().best.rank > 0);
    });

    await test(`owner, ${tag}: with no count of its own the lobby says so and shares nothing, until the server tells`, async () => {
      const t = await page(v2, {}, true);
      await adopt(t.api, t.first.token, profile);
      await t.otherTab(t.next); // answers Next's profile and, with it, First's
      t.api.dailyToday = t.api.user = t.api.joinedAt = null; // as if First's had never landed
      const theirs = store.get("orion.dailyAttempts");
      assert.deepEqual(await t.lobby(), [undefined, null, 0, null]);
      const info = t.call.dailyLobbyInfo();
      const hero = t.env.ui.heroActions(info, lobbyPhase(info, 3));
      assert.match(hero.text(), /^LAUNCH PATROL Attempt count unavailable/);
      assert.doesNotMatch(hero.text(), /share|left|null/i);
      assert.doesNotMatch(t.env.ui.patrolLine(info, "pre").text(), /NEW TODAY/);
      assert.ok(!t.env.ui.weekCells(info).some((c: any) => JSON.stringify(c).includes("300")), "nor Next's day in the flight log");
      await t.fly(30);
      const loading = t.api.refreshAccount();
      await serve();
      await loading;
      t.die(30);
      t.call.showGameOverUi();
      await serve();
      assert.equal((await (t.env.state = "gameover", t.share())).attempt, 1, "the flight counts once its pilot is known");
      assert.deepEqual(await t.lobby(), [t.first.name, 2, 500, [t.first.name, 500]]);
      assert.equal(store.get("orion.dailyAttempts"), theirs);
    });

    await test(`owner, ${tag}: shell, a profile that loads mid-flight still names the pilot after the session expires`, async () => {
      const on: Record<string, (e: Event) => void> = {};
      g.window.addEventListener = (type: string, f: (e: Event) => void) => (on[type] = f);
      g.window.dispatchEvent = (e: Event) => on[e.type]?.(e);
      const t = await page(v2, {
        parseSessionEvent, parseTierEvent, shellForceRequested, location: g.window.location, community: {}, postShell: noop,
        flagsReady: async () => {}, decideShell: () => ({ on: true }), SHELL_FLAGS_WAIT_MS: 1, syncLobbyFlags: noop, applyCreatorAccess: noop,
        setNativeGold: noop, showMenu: noop, shellState: { on: false }, isShellHost: () => true, exportNativeSession: noop,
      }, true);
      await t.call.bootShellHost();
      store.set("orion.guestSecret", t.first.secret);
      await adopt(t.api, t.first.token, profile);
      t.call.startRun();
      await serve();
      await tick(30_000);
      (0, eval)(swiftScript("expireSession", [t.first.token]));
      await serve();
      assert.ok(!t.api.signedIn);
      t.die(30);
      t.call.showGameOverUi();
      await held(t, new RegExp(`Sign back in as ${t.first.name}`));
      await tap("Sign back in");
      await serve();
      assert.deepEqual(runs(t.first.name), [[500, TODAY]]);
    });

    await test(`owner, ${tag}: Retry leaves the day of a pilot who signed in on another tab meanwhile`, async () => {
      const t = await page(v2);
      await t.fly(30);
      t.die(30);
      t.call.showGameOverUi();
      served.add(scores()[0]);
      scores()[0].fail();
      await serve();
      await adopt(t.api, t.next.token);
      const again = await post("/api/auth/guest", { reopenCallsign: t.first.name, country: "CA", guestSecret: t.first.secret });
      await adopt(t.api, again.token);
      await t.otherTab(t.next);
      const theirs = store.get("orion.dailyAttempts");
      await tap("Retry");
      await serve();
      assert.deepEqual(runs(t.first.name), [[500, TODAY]]);
      assert.equal(store.get("orion.dailyAttempts"), theirs);
    });

    await test(`owner, ${tag}: a rename mid-flight is still the same pilot`, async () => {
      const t = await page(v2);
      await t.fly(30);
      const name = `Apex${pilots}`;
      const r = await server.call("PATCH", "/api/me", { callsign: name }, t.first.token);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const refreshed = t.api.refreshAccount();
      await serve();
      await refreshed;
      t.die(30);
      t.call.showGameOverUi();
      await serve();
      assert.deepEqual(runs(name), [[500, TODAY]]);
      assert.deepEqual(today(), [name.toLowerCase(), 1, 500]);
    });

    await test(`owner, ${tag}: practice, archive and Classic runs never reach the next pilot`, async () => {
      for (const [kind, over] of [
        ["practice", { pendingUnranked: true }], ["archive", { webArchiveDate: "2026-12-10" }], ["classic", { pendingDaily: false }],
      ] as const) {
        const t = await page(v2, over);
        await t.fly(30);
        await adopt(t.api, t.next.token);
        const theirs = store.get("orion.dailyAttempts");
        t.die(30);
        t.call.showGameOverUi();
        await serve();
        assert.deepEqual([runs(t.first.name), runs(t.next.name)], [[], [[300, TODAY]]], kind);
        assert.equal(store.get("orion.dailyAttempts"), theirs, kind);
        assert.equal(!!button("Switch pilot"), kind !== "practice", kind);
      }
    });
  }

  // --- the ranked budget: launches pressed through the real gates, and a score refused for the cap ---

  /** First, who already filed `before` today, on a page where launches go through the real gates. `guest`: not signed in there. */
  const budget = async (v2: boolean, before: number[], guest = false) => {
    const t = await page(v2, {
      ensureSessionRecording: noop, loadChallengeContext: () => null, sessionStorage: {}, arrivalChallengeCode: null, NATIVE_AUTO: null,
      shouldSkipFirstFlightForChallenge: () => false, shouldStartFirstFlight: () => false, shouldShowControlModal: () => false,
      TiltControl: { supported: () => false }, controls: {}, briefingOpen: false, buildBriefingContext: () => ({}), briefing: { shouldShow: () => false },
      refreshPreviewActive: noop, flagsNeedWait: () => false, tutorial: null, PHONE_LANDING: false, isAppBinary: () => false, shellState: { on: false },
      challengeRecheck: null, currentChallengeBanner: () => null, prefetchChallengeMint: noop, maybeShowPatrolComplete: noop, maybeAskForReview: noop, maybeShowCreatorNote: noop,
      exportNativeSession: noop, applyCreatorAccess: noop, medalThresholdsFor: () => ({ copper: 100, silver: 400, gold: 550 }),
      todayFairness: () => ({ unrankedAfterCap: true, enforceForGold: true }),
      flights: 0, doLaunchAfterBriefing: () => (t.env.flights++, t.call.startRun()), toasts: [] as string[], painted: null, stats: null,
    }, guest, true);
    const { env, call } = t;
    const result = env.ui.showGameOver.bind(env.ui);
    Object.assign(env.ui, {
      toast: (s: string) => env.toasts.push(s), hideToast: noop, setChallengeBanner: noop, setDailyBoard: noop, setLobbyWeekServer: noop,
      showDailyLobby: (info: any) => {
        body.innerHTML = "";
        body.appendChild(Object.assign(new El(), { className: "daily-lobby" }));
        env.painted = info;
      },
      // as the real one: the lobby's last info is mended where it stands (a cap reply under the lobby, Web 2173)
      refreshDailyLobby: (next: any) => void (env.painted && Object.assign(env.painted, next)),
      showGameOver: (stats: any) => ((env.stats = stats), result(stats)),
    });
    const elsewhere = async (points: number, token = t.first.token): Promise<void> => {
      await tick(61_000);
      await post("/api/scores", {
        score: points, timeSurvived: 30, kills: 0, maxMultiplier: 1, mode: "desktop", gameMode: "classic", platform: "desktop",
        daily: true, dailyDate: TODAY, liveLaunch: true, fairnessAware: true,
      }, token);
    };
    for (const points of before) await elsewhere(points);
    await tick(61_000);
    /** The same device opens the page again; `startup` is what becomes of its profile request. */
    const open = async (startup: "answers" | "waits" | "500" | "offline"): Promise<void> => {
      await reload(t, t.first.token, startup === "answers" ? undefined : profile);
      if (startup === "500" || startup === "offline") await lose(startup);
      Object.assign(env, { flights: 0, toasts: [], painted: null });
      call.showMenu();
      await serve(profile);
      reqs = reqs.filter((r) => !served.has(r));
    };
    const lose = async (how: "500" | "offline"): Promise<void> => {
      const me = reqs.filter((r) => profile(r) && !served.has(r));
      assert.equal(me.length, 1, "one profile request is out");
      served.add(me[0]);
      if (how === "500") me[0].ok({ error: "busy" }, 500);
      else me[0].fail();
      await flush();
    };
    const press = (practice = false): void => call.beginLaunch(true, "classic", false, practice);
    /** Dies with `points`. The score request and any profile request stay out. */
    const finish = async (points: number, seconds = 30): Promise<void> => {
      await tick(seconds * 1000);
      t.die(seconds, points);
      call.showGameOverUi();
      await serve((r) => score(r) || profile(r));
    };
    /** Attempts used and best score in the stored record, and whose it is. */
    const mine = (used: number, best: number): void => assert.deepEqual(today(), [t.first.name.toLowerCase(), used, best]);
    return { ...t, elsewhere, open, lose, press, finish, mine };
  };
  type Budget = Awaited<ReturnType<typeof budget>>;
  const SPENT = [260, 420, 350];
  const filedScores = (t: Budget): number[] => runs(t.first.name).map(([points]) => points);
  /** Nothing flown, the real count on the lobby, and practice opens and stays practice. */
  const spentOpensPractice = async (t: Budget): Promise<void> => {
    assert.equal(t.env.flights, 0, "no ranked flight");
    assert.deepEqual([t.env.painted.attemptsLeft, t.env.painted.best.score, t.env.painted.canFlyUnranked], [0, 420, true]);
    t.press(true);
    assert.deepEqual([t.env.flights, t.env.runIsUnranked, t.env.state], [1, true, "playing"]);
    t.mine(3, 420);
    await t.finish(600);
    await serve();
    assert.deepEqual(filedScores(t), SPENT);
    assert.deepEqual(await t.lobby(), [t.first.name, 0, 420, [t.first.name, 420]]);
  };

  for (const v2 of [false, true]) {
    const tag = v2 ? "result v2" : "old layout";
    await server.stop();
    server = await lab.start({ now: (clock = at = MORNING) });

    for (const startup of ["waits", "500", "offline"] as const) {
      await test(`budget, ${tag}: profile ${startup}, 3 spent: the press asks once, flies nothing, then practice opens`, async () => {
        const t = await budget(v2, SPENT);
        await t.open(startup);
        assert.ok(t.call.dailyLaunchBlocked() && !t.call.unrankedDailyUnlocked());
        assert.deepEqual([t.env.painted.attemptsLeft, t.env.painted.best], [null, null], "the stored record stays hidden");
        for (let i = 0; i < 3; i++) t.press();
        await serve(profile);
        assert.equal(accounts().length, 1, "three presses, one request");
        assert.deepEqual([t.env.flights, t.env.state, t.env.toasts.at(-1)], [0, "menu", "Checking your attempts…"]);
        await serve();
        await spentOpensPractice(t);
      });

      await test(`budget, ${tag}: profile ${startup}, below the cap: the press flies one ranked run once the count is known`, async () => {
        const t = await budget(v2, [260]);
        await t.open(startup);
        t.press();
        t.press();
        await flush();
        t.call.showMenu(); // a late answer repaints the lobby: that is not leaving it
        await serve();
        assert.deepEqual([t.env.flights, t.env.runIsUnranked, t.env.state], [1, false, "playing"]);
        t.mine(2, 260);
        await t.finish(600);
        await serve();
        assert.deepEqual(filedScores(t), [260, 600]);
        assert.deepEqual(await t.lobby(), [t.first.name, 1, 600, [t.first.name, 600]]);
      });
    }

    await test(`budget, ${tag}: after one failed startup profile the page asks once more by itself, and practice opens without a press`, async () => {
      const code = main.code.match(/^\s+if \(DAILY_ONLY && api\.accountPending\)[\s\S]*?\n\t\}/m)?.[0];
      assert.ok(code, "main.ts asks again after startup");
      const t = await budget(v2, SPENT);
      await t.open("500");
      const { env, call } = t;
      new Function("DAILY_ONLY", "api", "applyCreatorAccess", "refreshLobby", code)(true, env.api, noop, call.refreshLobby);
      await serve();
      assert.equal(accounts().length, 1);
      await spentOpensPractice(t);
    });

    await test(`budget, ${tag}: a check that fails flies nothing and says so; the next press asks again`, async () => {
      for (const how of ["500", "offline"] as const) {
        const t = await budget(v2, [260]);
        await t.open("500");
        t.press();
        await flush();
        await t.lose(how);
        assert.deepEqual([t.env.flights, t.env.state], [0, "menu"]);
        assert.match(t.env.toasts.at(-1), how === "500" ? /^Couldn't check your attempts/ : /^Can't reach patrol command/);
        t.press();
        await serve();
        assert.equal(t.env.flights, 1);
      }
    });

    await test(`budget, ${tag}: after a lost profile edit, a sign-out that gets its reply lets the guest fly a Daily, a lost one does not`, async () => {
      for (const reply of [true, false]) {
        const t = await budget(v2, []);
        await t.open("answers");
        const { api } = t.env;
        const edit = assert.rejects(api.updateProfile({ country: "FR" }), /can't reach/);
        await t.lose("offline");
        await edit;
        const out = api.logout();
        assert.deepEqual([api.online, api.holdsSession], [false, false]);
        const sent = reqs.filter((r) => !served.has(r));
        assert.deepEqual(sent.map((r) => [r.url.endsWith("/api/auth/logout"), r.headers.Authorization]), [[true, `Bearer ${t.first.token}`]]);
        if (!reply) {
          served.add(sent[0]);
          sent[0].fail();
        }
        await serve();
        await out;
        t.call.showMenu();
        await serve();
        assert.deepEqual([t.env.painted.online, t.env.flights], [reply, 0], "the lobby shows the connection, nothing flies by itself");
        t.press();
        await serve();
        assert.deepEqual([t.env.flights, t.env.state], reply ? [1, "playing"] : [0, "menu"]);
        if (reply) assert.deepEqual([t.env.runIsDaily, t.env.runIsUnranked], [true, false]);
      }
    });

    await test(`budget, ${tag}: a profile that never answers stops holding the press, and the next one asks afresh`, async () => {
      const t = await budget(v2, [260]);
      await t.open("waits");
      const real = g.setTimeout;
      const timers: (() => void)[] = [];
      g.setTimeout = (f: () => void, ms: number) => (ms === 8000 ? timers.push(f) : real(f, ms));
      try {
        t.press();
        timers[0]();
        await flush();
        assert.deepEqual([t.env.flights, t.env.toasts.at(-1)], [0, "Couldn't check your attempts. Try again."]);
        const stuck = reqs.find((r) => profile(r) && !served.has(r))!;
        t.press();
        await serve((r) => r === stuck);
        assert.equal(t.env.flights, 1, "the fresh request decides");
        await serve();
        assert.deepEqual([t.env.flights, t.env.state], [1, "playing"]);
        t.mine(2, 260);
      } finally {
        g.setTimeout = real;
      }
    });

    await test(`budget, ${tag}: a press left behind never launches`, async () => {
      for (const left of ["another screen", "training", "another pilot"]) {
        const t = await budget(v2, [260]);
        await t.open("waits");
        t.press();
        if (left === "another screen") body.appendChild(new El());
        else if (left === "training") t.env.state = "playing";
        else await adopt(t.env.api, t.next.token, profile);
        await serve();
        assert.equal(t.env.flights, 0, left);
        assert.deepEqual(filedScores(t), [260]);
      }
    });

    await test(`budget, ${tag}: a known pilot and a guest launch at once; an expired session launches as a guest`, async () => {
      for (const who of ["known", "guest", "expired"]) {
        const t = await budget(v2, [260]);
        if (who === "known") await t.open("answers");
        else if (who === "guest") await adopt(t.env.api, null);
        else await reload(t, "expired", profile);
        t.env.state = "menu";
        reqs = reqs.filter((r) => !served.has(r));
        t.press();
        if (who === "expired") {
          assert.equal(t.env.flights, 0);
          await serve();
          assert.ok(!t.env.api.holdsSession);
        } else assert.equal(accounts().length, 0, `${who}: nothing to ask`);
        assert.deepEqual([t.env.flights, t.env.state], [1, "playing"], who);
        await t.finish(600);
        assert.equal(!!input(), who !== "known", who);
      }
    });

    await test(`budget, ${tag}: Fly again asks too while the account is unknown`, async () => {
      for (const before of [[260], SPENT]) {
        const t = await budget(v2, before);
        await t.open("500");
        Object.assign(t.env, { state: "gameover", pendingDaily: true });
        t.call.doLaunch(true);
        assert.equal(t.env.flights, 0);
        await serve();
        assert.equal(t.env.flights, before === SPENT ? 0 : 1);
        if (before === SPENT) assert.deepEqual([t.env.state, t.env.painted.attemptsLeft], ["menu", 0]);
      }
    });

    for (const gone of [false, true]) {
      await test(`budget, ${tag}: another device uses the last attempt: the refused ${gone ? "run, its result already left," : "run"} is claimed nowhere`, async () => {
        const t = await budget(v2, [260, 350]);
        await t.open("answers");
        assert.deepEqual(await t.lobby(), [t.first.name, 1, 350, [t.first.name, 350]]);
        t.press();
        assert.equal(t.env.flights, 1);
        await t.elsewhere(420);
        await t.finish(600);
        t.mine(3, 600);
        assert.deepEqual([t.env.stats.dailyMedal.tier, t.env.stats.showShare], ["gold", true], "claimed until the server answers");
        if (gone) t.call.quitToMenu();
        await serve(profile);
        // before any fresh profile: back to the best this page could vouch for
        t.mine(3, 350);
        assert.deepEqual(filedScores(t), [260, 350, 420]);
        if (!gone) {
          for (const redraw of [false, true]) {
            if (redraw) t.call.showGameOverUi();
            await serve(profile);
            assert.match(line(), /All ranked attempts used for this patrol/);
            const { dailyMedal, showShare, attemptsLeft, canFlyUnranked, challenge } = t.env.stats;
            assert.deepEqual([dailyMedal, showShare, attemptsLeft, canFlyUnranked, challenge], [undefined, false, 0, true, null]);
            assert.ok(!button("Retry"));
          }
          assert.equal((await t.share())?.score, 350, "the result has no share of its own left");
          t.mine(3, 350);
        }
        assert.deepEqual(await t.lobby(), [t.first.name, 0, 350, [t.first.name, 350]]);
        await serve();
        t.mine(3, 420);
        assert.deepEqual(await t.lobby(), [t.first.name, 0, 420, [t.first.name, 420]]);
        if (gone) assert.deepEqual([t.env.painted.attemptsLeft, t.env.painted.best.score], [0, 420], "the lobby on show is repainted");
        const daily = [...store].filter(([k]) => /daily|history/i.test(k)).map(([, v]) => v).join(" ");
        assert.ok(!/\b600\b/.test(daily), daily);
        for (const again of ["refresh", "reload"]) {
          if (again === "reload") await t.open("answers");
          else {
            void t.env.api.refreshAccount();
            await serve();
          }
          t.mine(3, 420);
          assert.deepEqual(await t.lobby(), [t.first.name, 0, 420, [t.first.name, 420]], again);
        }
      });
    }

    await test(`budget, ${tag}: two refused runs, answered in either order, give back the best from before both`, async () => {
      for (const newestFirst of [false, true]) {
        const t = await budget(v2, [260]);
        await t.open("answers");
        t.press();
        await t.finish(600);
        const first = scores().at(-1)!;
        t.press();
        await t.finish(700);
        const second = scores().at(-1)!;
        assert.ok(first !== second && t.env.flights === 2);
        t.mine(3, 700);
        await t.elsewhere(250);
        await t.elsewhere(240);
        const order = newestFirst ? [second, first] : [first, second];
        for (const i of [0, 1]) {
          await serve((x) => profile(x) || order.slice(i + 1).includes(x));
          if (i === 0) t.mine(3, newestFirst ? 600 : 700);
        }
        t.mine(3, 260);
        assert.deepEqual(filedScores(t), [260, 250, 240]);
        await serve();
        assert.deepEqual(await t.lobby(), [t.first.name, 0, 260, [t.first.name, 260]]);
      }
    });

    await test(`budget, ${tag}: a refusal that lands during the next flight leaves that flight and its attempt alone`, async () => {
      const t = await budget(v2, [260]);
      await t.open("answers");
      t.press();
      await t.finish(600);
      t.press();
      const flight = t.env.activeFlight;
      await t.elsewhere(250);
      await t.elsewhere(240);
      await serve(profile);
      assert.deepEqual([t.env.state, t.env.activeFlight === flight, !!flight.capped, t.env.finishedRun], ["playing", true, false, null]);
      assert.deepEqual([flight.day.used, flight.day.best.score], [3, 260]);
      t.mine(3, 260);
    });

    await test(`budget, ${tag}: a refusal that lands after another pilot signed in changes nothing of theirs`, async () => {
      const t = await budget(v2, [260, 350]);
      await t.open("answers");
      t.press();
      await t.elsewhere(420);
      await t.finish(600);
      served.add(scores().at(-1)!);
      await relay(server, scores().at(-1)!); // the count has moved, so it goes out again with the new one
      const sent = scores().at(-1)!;
      assert.equal(sentCount(sent), 3);
      await adopt(t.env.api, t.next.token, (r) => r === sent);
      await serve((r) => r === sent);
      const theirs = store.get("orion.dailyAttempts");
      const shown = await t.lobby();
      assert.deepEqual(shown, [t.next.name, 2, 300, [t.next.name, 300]]);
      await serve();
      assert.equal(store.get("orion.dailyAttempts"), theirs);
      assert.deepEqual(await t.lobby(), shown);
      await adopt(t.env.api, t.first.token);
      assert.deepEqual(await t.lobby(), [t.first.name, 0, 420, [t.first.name, 420]]);
    });

    // --- two flights can have the same score, time and multiplier ---

    /** The device's all-time score and time. 520 and 15 s before any flight in these cases. */
    const records = (): number[] => [save.loadBestScore(), save.loadBestTime()];
    const withRecords = async (before: number[]): Promise<Budget> => {
      const t = await budget(v2, before);
      save.saveBestScore(520);
      save.saveBestTime(15);
      await t.open("answers");
      return t;
    };
    const file = async (p: Pilot, points: number): Promise<void> => {
      await tick(61_000);
      await post("/api/scores", {
        score: points, timeSurvived: 30, kills: 0, maxMultiplier: 1, mode: "desktop", gameMode: "classic", platform: "desktop",
        daily: true, dailyDate: TODAY, liveLaunch: true, fairnessAware: true,
      }, p.token);
    };
    /** The result on screen claims no all-time record. */
    const claimsNone = (t: Budget, best = 520): void => {
      const { isNewBest, isNewBestTime, best: shown } = t.env.stats;
      assert.deepEqual([isNewBest, isNewBestTime, shown], [false, false, best]);
    };

    for (const second of [600, 610]) {
      await test(`budget, ${tag}: two pilots refused in one tab on ${second === 600 ? "identical" : "different"} flights each keep their own best, and the device its records`, async () => {
        const t = await withRecords([200, 480]);
        const flown = save.loadRunCount();
        t.press();
        await t.elsewhere(210);
        await t.finish(600);
        assert.deepEqual([records(), t.env.stats.isNewBest, t.env.stats.isNewBestTime], [[600, 30], true, true], "claimed until the server answers");
        await serve(profile);
        t.mine(3, 480);
        assert.deepEqual(records(), [520, 15]);
        for (const redraw of [false, true]) {
          if (redraw) t.call.showGameOverUi();
          claimsNone(t);
        }
        await serve();

        await file(t.next, 270);
        await adopt(t.env.api, t.next.token);
        t.call.quitToMenu();
        t.press();
        await file(t.next, 210);
        await t.finish(second);
        await serve(profile);
        assert.deepEqual(today(), [t.next.name.toLowerCase(), 3, 300]);
        assert.deepEqual(await t.lobby(), [t.next.name, 0, 300, [t.next.name, 300]], "before any fresh profile");
        assert.deepEqual(records(), [520, 15]);
        claimsNone(t);
        await serve();
        assert.deepEqual(await t.lobby(), [t.next.name, 0, 300, [t.next.name, 300]]);

        await adopt(t.env.api, t.first.token);
        assert.deepEqual(await t.lobby(), [t.first.name, 0, 480, [t.first.name, 480]]);
        assert.deepEqual([records(), save.loadRunCount()], [[520, 15], flown + 2], "both flights still count for the pilot grace");
      });
    }

    await test(`budget, ${tag}: a late refusal leaves another pilot's identical accepted flight, its rank and the record it holds`, async () => {
      const t = await withRecords([260, 350]);
      t.press();
      await t.elsewhere(420);
      await t.finish(600);
      served.add(scores().at(-1)!);
      await relay(server, scores().at(-1)!);
      const late = scores().at(-1)!; // sent again with the new count, and still out
      await adopt(t.env.api, t.next.token, (r) => r === late);
      t.call.quitToMenu();
      t.press();
      await tick(30_000);
      t.die(30, 600);
      t.call.showGameOverUi();
      await serve((r) => r === late);
      assert.deepEqual(runs(t.next.name).map(([points]) => points), [300, 600]);
      const theirs = store.get("orion.dailyAttempts");
      assert.ok(record().best.rank, "ranked by the server");
      await serve();
      assert.deepEqual(filedScores(t), [260, 350, 420]);
      assert.equal(store.get("orion.dailyAttempts"), theirs);
      assert.deepEqual(records(), [600, 30], "theirs in its own right");
      assert.deepEqual(await t.lobby(), [t.next.name, 1, 600, [t.next.name, 600]]);
      await adopt(t.env.api, t.first.token);
      assert.deepEqual(await t.lobby(), [t.first.name, 0, 420, [t.first.name, 420]]);
    });

    await test(`budget, ${tag}: a refused flight equal to the pilot's accepted best gives it back, rank and record included`, async () => {
      const t = await withRecords([260]);
      t.press();
      await t.finish(600);
      await serve();
      const { best } = record();
      assert.ok(best.rank);
      t.press();
      await t.elsewhere(250);
      await t.finish(600);
      claimsNone(t, 600);
      assert.equal(record().best.rank, null);
      await serve(profile);
      assert.deepEqual(record().best, best);
      assert.deepEqual(records(), [600, 30]);
      await serve();
      assert.deepEqual(await t.lobby(), [t.first.name, 0, 600, [t.first.name, 600]]);
    });

    await test(`budget, ${tag}: two identical flights, refused in either order after the pilot signed in again`, async () => {
      for (const newestFirst of [false, true]) {
        const t = await withRecords([260]);
        t.press();
        await t.finish(600);
        t.press();
        await t.finish(600);
        await t.elsewhere(250);
        await t.elsewhere(240);
        // the count has moved, so each goes out again with the new one
        const resent: Req[] = [];
        for (const r of scores().slice(-2)) {
          served.add(r);
          await relay(server, r);
          resent.push(scores().at(-1)!);
        }
        const [first, second] = resent;
        assert.deepEqual([first !== second, sentCount(first), sentCount(second)], [true, 3, 3]);
        const before = t.env.api.signIn;
        const again = await post("/api/auth/guest", { reopenCallsign: t.first.name, country: "CA", guestSecret: t.first.secret });
        await adopt(t.env.api, again.token, (r) => resent.includes(r));
        assert.ok(t.env.api.signIn !== before && t.env.api.joinedAt);
        t.mine(3, 600);
        const order = newestFirst ? [second, first] : [first, second];
        for (const i of [0, 1]) {
          await serve((r) => profile(r) || order.slice(i + 1).includes(r));
          assert.equal(record().best.score, i === 0 ? 600 : 260);
          assert.deepEqual(records(), i === 0 ? [600, 30] : [520, 15]);
        }
        assert.deepEqual(filedScores(t), [260, 250, 240]);
        await serve();
        assert.deepEqual(await t.lobby(), [t.first.name, 0, 260, [t.first.name, 260]]);
        assert.deepEqual(records(), [520, 15]);
      }
    });

    await test(`budget, ${tag}: a refusal that lands after a lower accepted flight gives that one the day's best and the records`, async () => {
      const t = await withRecords([260]);
      t.press();
      await t.finish(600);
      const late = scores().at(-1)!;
      t.press();
      await tick(20_000);
      t.die(20, 550);
      t.call.showGameOverUi();
      await serve((r) => r === late || profile(r));
      claimsNone(t, 600);
      assert.deepEqual(filedScores(t), [260, 550]);
      await t.elsewhere(250);
      await serve(profile);
      assert.deepEqual([record().best.score, records()], [550, [550, 20]]);
      t.call.showGameOverUi(); // drawn again, it shows what it beat
      const { isNewBest, isNewBestTime, best, prevBest } = t.env.stats;
      assert.deepEqual([isNewBest, isNewBestTime, best, prevBest], [true, true, 550, 520]);
    });

    await test(`budget, ${tag}: a refusal that lands during the next flight gives that one the real records to beat`, async () => {
      const t = await withRecords([260]);
      t.press();
      await t.finish(600);
      t.press();
      assert.equal(t.env.bestScore, 600);
      await t.elsewhere(250);
      await t.elsewhere(240);
      await serve(profile);
      assert.deepEqual([t.env.state, t.env.bestScore, t.env.bestTime], ["playing", 520, 15]);
      assert.deepEqual(records(), [520, 15]);
      await tick(20_000);
      t.die(20, 550);
      assert.deepEqual([records(), t.env.lastRunWasBest, t.env.lastRunWasBestTime], [[550, 20], true, true]);
      t.call.showGameOverUi();
      await serve(profile); // the cap refuses this one too
      assert.deepEqual([record().best.score, records()], [260, [520, 15]]);
      claimsNone(t);
    });

    await test(`budget, ${tag}: a record another tab saved before or after the refused flight stays`, async () => {
      for (const when of ["during the flight", "before the refusal"]) {
        const t = await withRecords([260, 350]);
        const otherTab = (): void => (save.saveBestScore(900), save.saveBestTime(90));
        t.press();
        await t.elsewhere(420);
        if (when === "during the flight") otherTab();
        await t.finish(600);
        if (when === "before the refusal") otherTab();
        assert.deepEqual(records(), [900, 90], `${when}: never lowered`);
        await serve(profile);
        assert.deepEqual(records(), [900, 90], when);
        claimsNone(t, 900);
      }
    });

    await test(`budget, ${tag}: a guest's flight saved under a pilot with no attempts left leaves no best and no record`, async () => {
      const t = await withRecords(SPENT);
      store.delete("orion.dailyAttempts"); // the device has not seen that pilot today
      await adopt(t.env.api, null);
      t.env.pageDay = null;
      t.press();
      await t.finish(600);
      assert.deepEqual([today(), records()], [[undefined, 1, 600], [600, 30]]);
      input()!.value = t.first.name;
      input()!.on.keydown[0]({ key: "Enter" });
      await serve();
      assert.equal(t.env.api.user?.callsign, t.first.name);
      assert.deepEqual([filedScores(t), records()], [SPENT, [520, 15]]);
      claimsNone(t);
      assert.deepEqual(await t.lobby(), [t.first.name, 0, 420, [t.first.name, 420]]);
    });

    for (const theirs of [500, 350, 420]) {
      await test(`budget, ${tag}: a guest's flight after another pilot's ${theirs}, refused for the pilot who signs in, gives back that pilot's own best`, async () => {
        const t = await budget(v2, [260, 350, 420], true);
        const exports: any[] = [];
        let done = noop;
        Object.assign(t.env, {
          clientFlagsSnapshot: () => ({ result: { resultV2: v2 }, funnel: null }),
          isShellHost: () => true, exportNativeSession: () => exports.push(record()), community: { showAuth: (f: () => void) => (done = f) },
        });
        await adopt(t.api, t.next.token);
        t.press();
        await t.finish(theirs);
        await serve();
        assert.deepEqual(today(), [t.next.name.toLowerCase(), 2, theirs]);
        t.call.quitToMenu();
        await adopt(t.api, null);
        t.press();
        await t.finish(600);
        assert.ok(input(), "signed out: a guest's result on the other pilot's day");
        assert.deepEqual(today(), [t.next.name.toLowerCase(), 3, 600]);
        await tap("Already a pilot? Sign in");
        await adopt(t.api, t.first.token, score);
        t.mine(3, 420);
        const { best } = record();
        // the profile names 420 by its points alone: no attempt is known for it (release-save-decisions, D2: 0 =
        // unknown, left out of the share). QA numbered it with the count, 3.
        assert.deepEqual([best.attempt, best.time], [0, 0]);
        done();
        await serve(score);
        t.mine(3, 600); // claimed until the server answers
        exports.length = 0;
        await serve(profile);
        assert.ok(t.env.activeFlight.capped);
        t.mine(3, 420);
        assert.deepEqual(record().best, best, "before any fresh profile");
        assert.deepEqual(exports.at(-1), record(), "the app gets the same day");
        await serve();
        t.mine(3, 420);
        assert.deepEqual(record().best, best, "and after it");
        assert.deepEqual(await t.lobby(), [t.first.name, 0, 420, [t.first.name, 420]]);
        assert.deepEqual([filedScores(t), runs(t.next.name).map(([points]) => points)], [[260, 350, 420], [300, theirs]]);
      });
    }

    await test(`budget, ${tag}: a guest's flight on a day without a name, refused for the pilot whose name is typed, leaves that pilot's filed best, also when the next profile is lost`, async () => {
      const t = await budget(v2, [260, 350, 420], true);
      const exports: any[] = [];
      Object.assign(t.env, { isShellHost: () => true, exportNativeSession: () => exports.push(record()) });
      t.press();
      await t.finish(600);
      assert.deepEqual(today(), [undefined, 1, 600]);
      store.set("orion.guestSecret", t.first.secret); // this device's existing guest
      input()!.value = t.first.name;
      input()!.on.keydown[0]({ key: "Enter" });
      await serve(score);
      assert.equal(t.api.dailyToday.best, 420, "the profile came before the refusal");
      t.mine(3, 600); // claimed until the server answers
      exports.length = 0;
      await serve(profile);
      assert.ok(t.env.activeFlight.capped);
      t.mine(3, 420);
      const refused = record();
      // 420 is known by its points alone: no attempt (D2, 0 = unknown); QA numbered it with the count, 3
      assert.deepEqual([refused.best.attempt, refused.best.time], [0, 0]);
      assert.deepEqual(exports.at(-1), refused, "the app gets the same day");
      await t.lose("offline");
      await serve();
      assert.deepEqual([record(), exports.at(-1)], [refused, refused], "and without a fresh profile");
      assert.deepEqual(await t.lobby(), [t.first.name, 0, 420, [t.first.name, 420]]);
      assert.deepEqual([filedScores(t), runs(t.next.name).map(([points]) => points)], [[260, 350, 420], [300]]);
    });

    await test(`budget, ${tag}: an answer that is not the cap leaves the day as it was`, async () => {
      for (const how of ["429", "500", "offline"]) {
        const t = await withRecords([260]);
        t.press();
        await t.finish(600);
        const r = scores().at(-1)!;
        served.add(r);
        if (how === "offline") r.fail();
        else r.ok({ error: "x" }, Number(how));
        await serve(profile);
        t.mine(2, 600);
        assert.deepEqual([records(), t.env.stats.isNewBest, t.env.stats.isNewBestTime], [[600, 30], true, true], how);
        assert.ok(button("Retry") && t.env.stats.dailyMedal.tier === "gold" && t.env.stats.showShare, how);
        assert.equal((await t.share()).score, 600, how);
      }
    });

    await test(`budget, ${tag}: a free death after a quit and a score filed elsewhere leaves a stale page only the third launch`, async () => {
      assert.equal(safeRetryOn(), false);
      const c = await budget(v2, [], true);
      const a = await budget(v2, []);
      await a.open("answers");
      await reload(c, a.first.token); // the stale second page, same account, opened before the quit
      c.env.flights = 0;
      a.press();
      await serve();
      assert.equal(a.env.state, "playing");
      a.call.quitToMenu();
      await serve();
      a.mine(1, 0);
      const started = clock;
      a.press();
      await serve();
      assert.equal(a.env.state, "playing");
      await post("/api/scores", {
        score: 310, timeSurvived: 30, kills: 0, maxMultiplier: 1, mode: "desktop", gameMode: "classic", platform: "desktop",
        daily: true, dailyDate: TODAY, liveLaunch: true, fairnessAware: true,
      }, a.first.token);
      const read = a.env.api.refreshAccount();
      await serve();
      await read;
      assert.equal(a.env.api.dailyToday.filed, 1);
      await tick(3000);
      assert.ok(clock - started < 15_000, "still inside the free window");
      a.die(3, 10);
      assert.ok(a.env.activeFlight.refunded);
      assert.equal(record().used, 2, "the quit and the score filed elsewhere");
      assert.equal(record().owner, a.first.name.toLowerCase());
      assert.deepEqual(runs(a.first.name), [[310, TODAY]]);
      assert.equal(c.env.api.dailyToday.filed, 0, "the second page never saw the filing");
      assert.equal((await c.lobby())[1], 1);
      c.press();
      await serve();
      assert.deepEqual([c.env.state, c.env.flights], ["playing", 1], "the third launch flies");
      c.call.quitToMenu();
      await serve();
      assert.equal(record().used, 3);
      c.press();
      await serve();
      assert.deepEqual([c.env.state === "playing", c.env.flights], [false, 1], "a fourth ranked press is refused");
      assert.deepEqual(runs(a.first.name), [[310, TODAY]]);
    });

    // --- the reply to a save is the first to say which attempt it was ---

    /** A guest flies 500 in the app, then signs in from the result as First, who filed `before` elsewhere. The score is out. */
    const returning = async (before: number[], over: Env = {}) => {
      const t = await budget(v2, before, true);
      const { env } = t;
      const exports: any[] = [];
      let done = noop;
      Object.assign(env, {
        clientFlagsSnapshot: () => ({ result: { resultV2: v2 }, funnel: null }),
        isShellHost: () => true, exportNativeSession: () => exports.push(record()), community: { showAuth: (f: () => void) => (done = f) }, ...over,
      });
      Object.assign(env.ui.cb, { onRestart: () => t.press(), onLaunchUnranked: () => t.press(true) });
      t.press();
      await t.finish(500);
      await tap("Already a pilot? Sign in");
      await adopt(t.api, t.first.token, score);
      done();
      await serve(score);
      assert.equal(scores().length, 1);
      const seen = watch(env); // from here on: nothing is drawn, counted or reviewed again
      exports.length = 0;
      return { ...t, exports, seen };
    };
    /** The one control that flies next, or none. */
    const next = (): El | undefined => {
      const found = body.all().filter((e) => e.tag === "button" && e.on.click && /^fly (again|unranked)/i.test(e.text()));
      assert.ok(found.length <= 1);
      return found[0];
    };
    const left = (n: number): RegExp => new RegExp(`^fly again\\W+${n} (attempts? )?left`, "i");

    await test(`budget, ${tag}: after a corrected 500 is lost, the third ranked flight files and the fourth is practice`, async () => {
      assert.equal(safeRetryOn(), false);
      const t = await budget(v2, []);
      const { env } = t;
      env.rankedDailyCap = () => 3;
      env.todayFairness = () => ({ rankedAttempts: 3, unrankedAfterCap: true, enforceForGold: true });
      Object.assign(env.ui.cb, { onRestart: () => t.call.doLaunch(true), onLaunchUnranked: () => t.press(true) });
      await t.open("answers");
      await t.elsewhere(310); // another device, after this page read the profile
      t.press();
      await serve();
      assert.equal(env.state, "playing");
      await t.finish(500);
      const first = scores().at(-1)!;
      served.add(first);
      assert.equal(first.body.filedBefore, 0);
      const changed = await relay(server, first);
      assert.deepEqual([changed.status, changed.body.code, changed.body.unfiled, changed.body.filed], [409, "DAILY_COUNT_CHANGED", true, 1]);
      const corrected = scores().at(-1)!;
      assert.deepEqual([corrected.body.score, corrected.body.filedBefore], [500, 1]);
      served.add(corrected);
      corrected.fail(); // lost before it reached the server
      await serve();
      assert.ok(button("Retry"), "the lost 500 can still be sent");
      const third = next()!;
      assert.match(third.text(), /^fly again/i);
      third.on.click[0]({});
      await serve(score);
      assert.ok(env.state === "playing" && !env.runIsUnranked, "the third ranked flight takes off");
      await t.finish(375);
      await serve();
      assert.deepEqual(filedScores(t), [310, 375]);
      assert.equal(t.call.rankedAttemptsLeft(), 0, "the unfiled 500 still spent its attempt");
      assert.match(next()?.text() ?? "", /^fly unranked/i, "practice is offered");
      const sent = scores().length;
      const old = env.activeFlight;
      const flown = env.flights;
      t.press(); // a fourth ranked press, through the real gate
      await serve();
      assert.ok(!(env.activeFlight !== old && env.state === "playing"), "no fourth ranked flight");
      assert.equal(env.flights, flown);
      assert.equal(scores().length, sent);
      assert.deepEqual(filedScores(t), [310, 375]);
    });

    await test(`budget, ${tag}: a 500 and a 375 both sent naming zero, each corrected to one filed, charge one attempt each`, async () => {
      assert.equal(safeRetryOn(), false);
      const t = await budget(v2, []);
      const { env } = t;
      env.rankedDailyCap = () => 3;
      env.todayFairness = () => ({ rankedAttempts: 3, unrankedAfterCap: true, enforceForGold: true });
      Object.assign(env.ui.cb, { onRestart: () => t.call.doLaunch(true), onLaunchUnranked: () => t.press(true) });
      await t.open("answers");
      await t.elsewhere(310); // another device, after this page read the profile
      t.press();
      await serve();
      assert.equal(env.state, "playing");
      await t.finish(500);
      const first = scores().at(-1)!;
      served.add(first); // the 500 request waits
      assert.equal(first.body.filedBefore, 0);
      const again = next()!;
      assert.match(again.text(), /^fly again/i);
      again.on.click[0]({});
      await serve(score);
      assert.ok(env.state === "playing" && !env.runIsUnranked, "the 375 takes off while the 500 waits");
      await t.finish(375);
      const second = scores().at(-1)!;
      served.add(second);
      assert.deepEqual([second.body.score, second.body.filedBefore], [375, 0]);
      const correction = async (r: Req): Promise<Req> => {
        const res = await relay(server, r);
        assert.deepEqual([res.status, res.body.code, res.body.unfiled, res.body.filed], [409, "DAILY_COUNT_CHANGED", true, 1]);
        const resend = scores().at(-1)!;
        assert.deepEqual([resend.body.score, resend.body.filedBefore], [r.body.score, 1]);
        served.add(resend);
        return resend;
      };
      const resent375 = await correction(second);
      const resent500 = await correction(first);
      assert.match(next()?.text() ?? "", /^fly unranked/i, "the 375 on screen offers practice once the older 500 is corrected");
      resent500.fail(); // lost before it reached the server
      await flush();
      assert.equal((await relay(server, resent375)).status, 200);
      await serve();
      assert.deepEqual(filedScores(t), [310, 375]);
      assert.equal(t.call.rankedAttemptsLeft(), 0, "the 500 and the 375 each spent one attempt above the one filed");
      assert.match(next()?.text() ?? "", /^fly unranked/i, "practice is offered");
      const sent = scores().length;
      const old = env.activeFlight;
      const flown = env.flights;
      t.press(); // a fourth ranked press, through the real gate
      await serve();
      assert.ok(!(env.activeFlight !== old && env.state === "playing"), "no fourth ranked flight");
      assert.equal(env.flights, flown);
      assert.equal(scores().length, sent);
      assert.deepEqual(filedScores(t), [310, 375]);
    });

    for (const before of [[], [260], [260, 420], [260, 700]]) {
      await test(`number, ${tag}: a guest's 500 saved for a pilot with ${before.join(" and ") || "nothing"} filed is the one the server counted`, async () => {
        const t = await returning(before);
        const n = before.length + 1;
        const best = Math.max(500, ...before);
        const ranked = next()!;
        doc.activeElement = ranked;
        await serve();
        t.mine(n, best);
        // a better best from the profile (700) is points alone: its number is not known (D2, 0); QA took the count, 2
        assert.equal(record().best.attempt, best === 500 ? n : 0, "the best keeps its own number");
        assert.deepEqual(t.exports, [record()], "the app gets the corrected day, once");
        assert.equal((await t.share()).attempt, n, "the share is about this flight");
        assert.deepEqual(filedScores(t), [...before, 500]);
        assert.deepEqual([t.seen.paints, t.seen.reviews, t.seen.mints], [0, 0, 1]);
        assert.match(line(), /#\d/);
        assert.equal(doc.activeElement, next(), "focus stays on what flies next");
        if (n < 3) {
          assert.ok(next() === ranked && left(3 - n).test(ranked.text()), ranked.text());
        } else {
          assert.match(next()!.text(), /^fly unranked/i);
          assert.match(body.text(), /All patrols complete/);
          assert.ok(!body.querySelector(".gameover-space-hint"));
        }
        next()!.on.click[0]({});
        assert.deepEqual([t.env.flights, t.env.runIsUnranked], [2, n === 3]);
        t.mine(Math.min(n + 1, 3), best);
      });
    }

    await test(`number, ${tag}: the third save offers no flight with practice off, and changes nothing for unlimited Gold`, async () => {
      const off = await returning([260, 420], { todayFairness: () => null });
      const hadFocus = (doc.activeElement = button(v2 ? "Base" : "Back to base"));
      await serve();
      assert.ok(!next() && /All patrols complete/.test(body.text()) && doc.activeElement === hadFocus);
      off.mine(3, 500);
      const gold = await returning([260, 420], { unlimitedDailyRuns: () => true, todayFairness: () => null });
      const ranked = next()!;
      const says = ranked.text();
      await serve();
      assert.ok(next() === ranked && ranked.text() === says && /daily patrol/i.test(says), says);
      gold.mine(3, 500);
    });

    for (const then of ["flies", "quits", "dies at once"]) {
      await test(`number, ${tag}: a reply that lands after the pilot ${then} again corrects the day and leaves the new flight alone`, async () => {
        const t = await returning([260]);
        next()!.on.click[0]({});
        await serve(score);
        assert.deepEqual([t.env.flights, t.env.state], [2, "playing"]);
        if (then !== "flies") await tick(5000);
        if (then === "quits") t.call.quitToMenu();
        if (then === "dies at once") t.die(5, 10);
        const flight = t.env.activeFlight;
        body.innerHTML = "";
        await serve();
        const spent = then === "dies at once" ? 2 : 3;
        t.mine(spent, 500);
        assert.equal(record().best.attempt, 2);
        assert.deepEqual(t.exports.at(-1), record());
        assert.ok(body.children.length === 0 && t.env.activeFlight === flight && !flight.pilot, "nothing painted, nothing sent for it");
        if (then !== "flies") return;
        await t.finish(600);
        assert.match(next()!.text(), /^fly unranked/i);
        await serve();
        t.mine(3, 600);
        assert.equal(record().best.attempt, 3);
        assert.deepEqual(filedScores(t), [260, 500, 600]);
      });
    }

    /** The server saves `r` now. Its reply reaches the page only when the returned function is called. */
    const hold = async (r: Req) => {
      served.add(r);
      const answer = await server.call(r.method, r.url, r.body, r.headers.Authorization.slice(7));
      assert.equal(answer.status, 200);
      return async (out?: (r: Req) => boolean): Promise<void> => {
        r.ok(answer.body, answer.status);
        await serve(out);
      };
    };

    for (const [since, used] of [[["free"], 2], [["free", "free"], 2], [["quit"], 3], [["free", "quit"], 3]] as const) {
      await test(`number, ${tag}: offline, then ${since.join(", ")} and a new launch before the first reply: ${used} used`, async () => {
        const t = await returning([]);
        t.env.ui.cb.onRestart = () => t.call.doLaunch(true); // as main.ts: it also flies offline
        const reply = await hold(scores()[0]);
        const board = t.api.dailyLeaderboardCombined().catch(() => null);
        const read = reqs.at(-1)!;
        served.add(read);
        next()!.on.click[0]({});
        await serve();
        read.fail(); // so a free loss sends nothing, and only the page knows of it
        await board;
        assert.equal(t.api.online, false);
        for (const [i, how] of since.entries()) {
          if (i > 0) t.call.doLaunch(true);
          await tick(5000);
          if (how === "free") {
            t.die(5, 10);
            t.call.showGameOverUi();
          } else t.call.quitToMenu();
          await serve();
        }
        t.call.doLaunch(true);
        await serve();
        assert.equal(t.env.state, "playing");
        assert.equal(scores().length, 1, "nothing else was sent");
        t.mine(used, 500);
        await reply();
        t.mine(used, 500);
        assert.deepEqual([t.exports.at(-1), t.call.pilotDay().used], [record(), used]);
        await t.finish(600);
        await serve();
        t.mine(used, 600);
        assert.deepEqual(filedScores(t), [500, 600]);
        assert.match(next()!.text(), used === 2 ? left(1) : /^fly unranked/i);
      });
    }

    for (const how of ["a better flight", "a longer one with the same score", "an earlier better one"]) {
      await test(`number, ${tag}: when ${how} is refused for the cap, the confirmed best comes back as the attempt it was`, async () => {
        const earlier = how === "an earlier better one";
        const t = await returning(earlier ? [260] : [260, 420]);
        const first = scores()[0];
        const reply = earlier ? null : await hold(first);
        served.add(first);
        next()!.on.click[0]({});
        await serve();
        const points = earlier ? 450 : how === "a better flight" ? 600 : 500;
        await t.finish(points, points === 500 ? 40 : 30);
        const last = t.env.activeFlight;
        if (reply) {
          await reply(score);
          t.mine(3, points);
          assert.equal(record().best.attempt, 3, "the newer flight keeps its own");
        } else {
          await t.elsewhere(420); // so 450 is the third, here still counted as the second
          await serve();
          t.mine(3, 500);
          await relay(server, first);
        }
        await serve();
        const best = earlier ? 450 : 500;
        assert.equal(!!last.capped, !earlier);
        assert.deepEqual(filedScores(t), [260, 420, best]);
        t.mine(3, best);
        assert.deepEqual([record().best.attempt, record().best.time], [3, 30]);
        assert.deepEqual([t.exports.at(-1), t.call.pilotDay().best.attempt], [record(), 3]);
        assert.match(next()!.text(), /^fly unranked/i);
      });
    }

    await test(`number, ${tag}: another pilot's flight with the same numbers keeps its own when the late reply lands`, async () => {
      const t = await returning([260, 420]);
      const reply = await hold(scores()[0]);
      await adopt(t.api, t.next.token);
      t.press();
      await t.finish(500);
      await serve();
      t.press();
      await t.finish(600);
      await t.elsewhere(310, t.next.token);
      await reply(score); // First's 500 was their third, Next's is their second
      await serve();
      assert.deepEqual(runs(t.next.name).map(([n]) => n), [300, 500, 310]);
      assert.deepEqual([today(), record().best.attempt], [[t.next.name.toLowerCase(), 3, 500], 2]);
      assert.deepEqual(filedScores(t), [260, 420, 500]);
    });

    await test(`number, ${tag}: a better flight since keeps the best, and the older one's late reply keeps its own number`, async () => {
      const t = await returning([]);
      next()!.on.click[0]({});
      await t.finish(600);
      const [first, second] = scores();
      const share = t.env.lastRunShare;
      served.add(first);
      await relay(server, first);
      assert.deepEqual([record().used, record().best.score, record().best.attempt, share.attempt], [2, 600, 2, 2]);
      assert.match(next()!.text(), left(1));
      await serve();
      assert.equal(second.body.score, 600);
      assert.deepEqual([record().used, record().best.attempt, share.attempt], [2, 2, 2]);
    });

    await test(`number, ${tag}: a reply after the result was left paints nothing, and one after a change of pilot is not theirs`, async () => {
      const gone = await returning([260]);
      gone.call.quitToMenu();
      const lobby = body.text();
      await serve();
      assert.ok(body.text() === lobby && gone.env.state === "menu");
      gone.mine(2, 500);
      assert.equal(gone.env.lastRunShare.attempt, 2);
      const t = await returning([260, 420]);
      await adopt(t.api, t.next.token, score);
      const [theirs, ranked] = [store.get("orion.dailyAttempts"), next()!];
      const says = ranked.text();
      await serve();
      assert.equal(store.get("orion.dailyAttempts"), theirs);
      const day = t.call.pilotDay();
      assert.deepEqual([day.owner, day.used, day.best.score], [t.next.name.toLowerCase(), 1, 300]);
      assert.ok(next() === ranked && ranked.text() === says && t.exports.length === 0);
      assert.match(line(), /Saved for the pilot who flew this run/);
      assert.deepEqual(filedScores(t), [260, 420, 500]);
    });

    await test(`number, ${tag}: a pilot's quit the server never saw stays counted`, async () => {
      const t = await budget(v2, []);
      t.env.clientFlagsSnapshot = () => ({ result: { resultV2: v2 }, funnel: null });
      t.press();
      await serve();
      t.call.quitToMenu();
      t.press();
      await t.finish(500);
      await serve();
      t.mine(2, 500);
      assert.deepEqual([record().best.attempt, t.env.lastRunShare.attempt, filedScores(t)], [2, 2, [500]]);
      assert.match(next()!.text(), left(1));
    });

    await test(`number, ${tag}: a save whose reply was lost keeps its own number when two more are filed before Retry`, async () => {
      const safeRetry = async (on: boolean): Promise<void> => {
        await server.setFlag("scores.safeRetry", on, TODAY);
        setRemoteFeatures((await server.call("GET", "/api/config")).body.features);
      };
      await safeRetry(true);
      try {
        const t = await returning([], { safeRetryOn });
        const first = scores()[0];
        served.add(first);
        assert.equal((await relay(server, first, "lost")).body.filed, 1);
        for (const points of [310, 375]) await t.elsewhere(points);
        await tap("Retry");
        const retry = scores()[1];
        assert.deepEqual([named(retry), sentCount(retry)], [named(first), 0]);
        served.add(retry);
        assert.equal((await relay(server, retry)).body.filed, 3, "the receipt tells today's total");
        await serve();
        for (const drawn of ["once", "again"]) {
          if (drawn === "again") t.call.showGameOverUi(); // the day now holds the total
          await serve();
          t.mine(3, 500);
          assert.match(next()!.text(), /^fly unranked/i);
          assert.deepEqual([record().best.attempt, t.exports.at(-1).best.attempt, (await t.share()).attempt], [1, 1, 1], `drawn ${drawn}`);
          assert.deepEqual(t.exports.at(-1), record());
        }
        assert.equal(scores().length, 2);
        assert.deepEqual(filedScores(t), [500, 310, 375]);
      } finally {
        await safeRetry(false);
      }
    });

    await test(`number, ${tag}: a quit here, then a 500 flown on an ended session: found again by Retry it is still the second attempt`, async () => {
      const safeRetry = async (on: boolean): Promise<void> => {
        await server.setFlag("scores.safeRetry", on, TODAY);
        setRemoteFeatures((await server.call("GET", "/api/config")).body.features);
      };
      await safeRetry(true);
      try {
        const t = await budget(v2, []);
        const { env } = t;
        await t.open("answers");
        t.press();
        await serve();
        t.call.quitToMenu();
        await serve();
        t.mine(1, 0);
        assert.deepEqual(filedScores(t), [], "the server never saw the quit");
        await reload(t, "expired");
        assert.ok(!env.api.holdsSession);
        reqs = reqs.filter((r) => !served.has(r));
        const exports: any[] = [];
        let done = noop;
        Object.assign(env, { safeRetryOn, isShellHost: () => true, exportNativeSession: () => exports.push(record()), community: { showAuth: (f: () => void) => (done = f) } });
        t.press();
        await serve();
        assert.ok(env.state === "playing" && env.activeFlight.early, "launched under no name");
        await t.finish(500);
        await tap("Already a pilot? Sign in");
        await adopt(env.api, t.first.token, score);
        done();
        await serve(score);
        const first = scores().at(-1)!;
        assert.equal(sentCount(first), 0);
        served.add(first);
        assert.equal((await relay(server, first, "lost")).body.filed, 1);
        await t.elsewhere(310);
        await tap("Retry");
        const retry = scores().at(-1)!;
        assert.ok(retry !== first && named(retry) === named(first));
        served.add(retry);
        assert.equal((await relay(server, retry)).body.filed, 2, "the receipt tells today's total");
        await serve();
        t.mine(3, 500);
        assert.deepEqual([record().best.attempt, exports.at(-1).best.attempt, (await t.share()).attempt], [2, 2, 2]);
        assert.deepEqual(exports.at(-1), record(), "the app gets the day as stored, and nothing else");
        assert.deepEqual(filedScores(t), [500, 310]);
      } finally {
        await safeRetry(false);
      }
    });

    await test(`number, ${tag}: a quit here, then a 500 flown on an ended session and saved by typing the name: still the second attempt`, async () => {
      assert.equal(safeRetryOn(), false, "an ordinary save, no receipts");
      const t = await budget(v2, []);
      const { env } = t;
      await t.open("answers");
      t.press();
      await serve();
      t.call.quitToMenu();
      await serve();
      t.mine(1, 0);
      assert.deepEqual(filedScores(t), [], "the server never saw the quit");
      await reload(t, "expired");
      assert.ok(!env.api.holdsSession);
      reqs = reqs.filter((r) => !served.has(r));
      const exports: any[] = [];
      Object.assign(env, { safeRetryOn, isShellHost: () => true, exportNativeSession: () => exports.push(record()) });
      t.press();
      await serve();
      assert.ok(env.state === "playing" && env.activeFlight.early, "launched under no name");
      await t.finish(500);
      store.set("orion.guestSecret", t.first.secret); // this device's existing guest
      input()!.value = t.first.name;
      input()!.on.keydown[0]({ key: "Enter" });
      await serve();
      assert.equal(env.api.user?.callsign, t.first.name);
      assert.equal(sentCount(scores().at(-1)!), 0);
      assert.deepEqual(filedScores(t), [500], "filed once");
      t.mine(2, 500);
      assert.deepEqual([record().best.attempt, exports.at(-1).best.attempt, (await t.share()).attempt], [2, 2, 2]);
      assert.deepEqual(exports.at(-1), record(), "the app gets the day as stored, and nothing else");
    });

    await test(`number, ${tag}: two flights end before the profile and the first reply lands last: the best is still the first attempt`, async () => {
      assert.equal(safeRetryOn(), false, "ordinary saves, no receipts");
      const t = await budget(v2, []);
      const { env } = t;
      const exports: any[] = [];
      Object.assign(env, {
        safeRetryOn, unlimitedDailyRuns: () => true, isGoldPatrol: () => true, todayFairness: () => null,
        isShellHost: () => true, exportNativeSession: () => exports.push(record()),
      });
      env.ui.cb.onRestart = () => t.call.doLaunch(true); // as main.ts
      await t.open("waits");
      t.press();
      await serve(profile);
      assert.ok(env.state === "playing" && env.activeFlight.early, "launched under no name");
      await t.finish(500);
      await serve((r) => profile(r) || sentCount(r) === 0); // the count is asked for first
      const first = scores().at(-1)!;
      assert.equal(sentCount(first), 0);
      const reply = await hold(first);
      await t.elsewhere(310);
      next()!.on.click[0]({});
      await serve(profile);
      assert.ok(env.state === "playing" && env.activeFlight.early, "and so is the second");
      await t.finish(300);
      await serve(profile);
      assert.equal(sentCount(scores().at(-1)!), 2);
      assert.deepEqual(filedScores(t), [500, 310, 300]);
      assert.ok(env.api.accountPending, "both ended before the profile");
      await serve();
      assert.equal(env.api.user?.callsign, t.first.name);
      t.mine(3, 500);
      assert.equal(record().best.attempt, 1, "once the profile is in");
      exports.length = 0;
      await reply();
      t.mine(3, 500);
      assert.deepEqual([record().best.attempt, exports.at(-1).best.attempt, (await t.share()).attempt], [1, 1, 3]);
      assert.deepEqual(exports.at(-1), record(), "the app gets the day as stored, and nothing else");
    });

    await test(`number, ${tag}: a 500 saved by typing the name, whose profile read then fails, counts once and leaves the third flight`, async () => {
      assert.equal(safeRetryOn(), false, "an ordinary save, no receipts");
      const t = await budget(v2, [260]);
      const { env } = t;
      env.ui.cb.onRestart = () => t.call.doLaunch(true); // as main.ts
      await t.open("answers");
      t.mine(1, 260);
      await reload(t, "expired");
      assert.ok(!env.api.holdsSession);
      reqs = reqs.filter((r) => !served.has(r));
      t.press();
      await serve();
      assert.ok(env.state === "playing" && env.activeFlight.early, "launched under no name");
      await t.finish(500);
      store.set("orion.guestSecret", t.first.secret); // this device's existing guest
      input()!.value = t.first.name;
      input()!.on.keydown[0]({ key: "Enter" });
      await serve(profile);
      await t.lose("500");
      await serve();
      assert.ok(env.api.accountPending, "nothing has confirmed the account");
      assert.equal(sentCount(scores().at(-1)!), 1);
      assert.deepEqual(filedScores(t), [260, 500], "filed once");
      assert.match(next()?.text() ?? "no Fly Again", left(1));
      t.mine(1, 260); // the stored day waits for the profile
      const flights = env.flights;
      next()!.on.click[0]({});
      await serve(); // the launch asks for the profile again
      assert.ok(!env.api.accountPending);
      assert.deepEqual([env.flights - flights, env.state, env.runIsUnranked], [1, "playing", false]);
      t.mine(3, 500);
      assert.equal(record().best.attempt, 2);
      await t.finish(300);
      await serve();
      assert.deepEqual(filedScores(t), [260, 500, 300]);
      t.mine(3, 500);
      assert.equal(record().best.attempt, 2);
      assert.equal(t.call.rankedAttemptsLeft(), 0, "that was the last one");
    });

    await test(`number, ${tag}: a 500 saved by password, whose profile read then fails, leaves the same 500 of the callsign's earlier pilot alone`, async () => {
      assert.equal(safeRetryOn(), false, "an ordinary save, no receipts");
      const t = await budget(v2, []);
      const { env } = t;
      await t.open("answers");
      const since = record().ownerSince;
      assert.ok(since);
      const best = { score: 500, time: 35, maxMultiplier: 2, rank: 99, attempt: 2 };
      store.set("orion.dailyAttempts", JSON.stringify({ ...record(), ownerSince: since - 60_000, used: 2, best }));
      const earlier = record();
      await reload(t, "expired");
      assert.ok(!env.api.holdsSession);
      reqs = reqs.filter((r) => !served.has(r));
      t.press();
      await serve();
      assert.ok(env.state === "playing" && env.activeFlight.early, "launched under no name");
      await t.finish(500);
      let done: () => void = noop;
      env.community = { showAuth: (f: () => void) => (done = f) };
      await tap("Already a pilot? Sign in");
      const login = env.api.login(t.first.name, "x");
      await flush();
      const auth = reqs.at(-1)!;
      assert.ok(auth.url.endsWith("/api/auth/login"));
      served.add(auth); // answered here: the server never sees a password
      auth.ok({ token: t.first.token, user: { callsign: t.first.name, country: "CA" } });
      await serve(profile);
      await t.lose("500");
      await login;
      done();
      await serve();
      assert.ok(env.api.accountPending, "nothing has confirmed the account");
      assert.deepEqual(filedScores(t), [500], "filed once");
      const { rank } = env.lastRunShare;
      assert.ok(rank, "the share has its rank");
      assert.deepEqual(record(), earlier, "the earlier pilot's details and rank");
      const refresh = env.api.refreshAccount();
      await serve();
      await refresh;
      t.mine(1, 500);
      assert.equal(record().ownerSince, since, "now it is this pilot's day");
      assert.deepEqual([record().best.time, record().best.attempt, record().best.rank], [30, 1, rank], "with the rank that waited");
    });

    await test(`number, ${tag}: the same, with the profile in before the reply: the rank is on this pilot's best and lobby share`, async () => {
      assert.equal(safeRetryOn(), false, "an ordinary save, no receipts");
      const t = await budget(v2, []);
      const { env } = t;
      await t.open("answers");
      const since = record().ownerSince;
      assert.ok(since);
      const best = { score: 500, time: 35, maxMultiplier: 2, rank: 99, attempt: 2 };
      store.set("orion.dailyAttempts", JSON.stringify({ ...record(), ownerSince: since - 60_000, used: 2, best }));
      const earlier = record();
      await reload(t, "expired");
      assert.ok(!env.api.holdsSession);
      reqs = reqs.filter((r) => !served.has(r));
      t.press();
      await serve();
      assert.ok(env.state === "playing" && env.activeFlight.early, "launched under no name");
      await t.finish(500);
      let done: () => void = noop;
      env.community = { showAuth: (f: () => void) => (done = f) };
      await tap("Already a pilot? Sign in");
      const login = env.api.login(t.first.name, "x");
      await flush();
      const auth = reqs.at(-1)!;
      assert.ok(auth.url.endsWith("/api/auth/login"));
      served.add(auth); // answered here: the server never sees a password
      auth.ok({ token: t.first.token, user: { callsign: t.first.name, country: "CA" } });
      await serve(profile);
      await t.lose("500");
      await login;
      done();
      await serve((r) => score(r) && sentCount(r) === 0); // the count is asked for first
      const send = scores().at(-1)!;
      assert.equal(sentCount(send), 0);
      const reply = await hold(send);
      assert.deepEqual(filedScores(t), [500], "filed once");
      assert.deepEqual(record(), earlier, "the result was drawn on the earlier pilot's day");
      const refresh = env.api.refreshAccount();
      await serve();
      await refresh;
      t.mine(1, 500);
      assert.deepEqual([record().ownerSince, record().best.rank], [since, null], "this pilot's day, before the reply");
      await reply();
      const { rank } = env.lastRunShare;
      assert.ok(rank && rank !== 99, "the share has its rank");
      t.mine(1, 500);
      assert.equal(record().ownerSince, since);
      assert.deepEqual([record().best.time, record().best.attempt, record().best.rank], [30, 1, rank], "and so has the stored best");
      await t.lobby();
      assert.deepEqual([env.shared.at(-1).score, env.shared.at(-1).rank], [500, rank], "and the lobby share");
    });

    await test(`number, ${tag}: on a fresh device, a 500 filed after another device's 260 whose reply is lost is shared as the second attempt`, async () => {
      assert.equal(safeRetryOn(), false, "an ordinary save, no receipts");
      const t = await budget(v2, [260]);
      const { env } = t;
      Object.assign(env, { unlimitedDailyRuns: () => true, isGoldPatrol: () => true, todayFairness: () => null });
      store.delete("orion.dailyAttempts"); // nothing flown here yet
      await t.open("waits");
      t.press();
      await serve(profile);
      assert.ok(env.state === "playing" && env.activeFlight.early, "launched under no name");
      await t.finish(500);
      assert.equal(env.lastRunShare.attempt, 1, "this device's first");
      await serve((r) => profile(r) || sentCount(r) === 1); // the count is asked for first
      const send = scores().at(-1)!;
      assert.equal(sentCount(send), 1);
      served.add(send);
      assert.equal((await relay(server, send, "lost")).status, 200);
      assert.ok(env.api.accountPending, "the profile comes last");
      await serve();
      assert.deepEqual(filedScores(t), [260, 500], "filed once");
      t.mine(2, 500);
      assert.equal(record().best.attempt, 2);
      const stored = record();
      const card = await t.share();
      assert.deepEqual([card.score, card.attempt], [500, 2], "the result's share says the same");
      assert.deepEqual(record(), stored, "sharing changes nothing stored");
    });

    for (const quit of [false, true]) {
      const what = quit ? "a quit there and a score filed elsewhere since both stay spent" : "it counts once";
      await test(`number, ${tag}: a 500 saved by typing the name, already counted by another tab's profile: ${what}`, async () => {
        assert.equal(safeRetryOn(), false, "an ordinary save, no receipts");
        const before = quit ? [] : [260];
        const t = await budget(v2, before);
        const { env } = t;
        await t.open("answers");
        t.mine(before.length, before[0] ?? 0);
        await reload(t, "expired");
        assert.ok(!env.api.holdsSession);
        reqs = reqs.filter((r) => !served.has(r));
        t.press();
        await serve();
        assert.ok(env.state === "playing" && env.activeFlight.early, "launched under no name");
        await t.finish(500);
        store.set("orion.guestSecret", t.first.secret); // this device's existing guest
        input()!.value = t.first.name;
        input()!.on.keydown[0]({ key: "Enter" });
        await serve(profile);
        await t.lose("500");
        await serve();
        assert.ok(env.api.accountPending, "this tab can't tell whose day it is yet");
        // the other tab is the same pilot's and reads the profile first
        await t.otherTab({ ...t.first, token: store.get("orion.session")! });
        t.mine(before.length + 1, 500);
        if (quit) {
          save.useDailyAttempt(TODAY, record());
          await t.elsewhere(310);
        }
        const refresh = env.api.refreshAccount();
        await serve();
        await refresh;
        assert.ok(!env.api.accountPending);
        assert.deepEqual(filedScores(t), quit ? [500, 310] : [260, 500]);
        t.mine(quit ? 3 : 2, 500);
        if (!quit) assert.deepEqual([record().best.attempt, (await t.share()).attempt], [2, 2]);
        const [, left] = await t.lobby();
        assert.equal(left, quit ? 0 : 1);
        if (!quit) assert.equal(env.shared.at(-1).attempt, 2);
        const flights = env.flights;
        t.press();
        await serve();
        assert.equal(env.flights - flights, quit ? 0 : 1, "a third ranked launch, never a fourth");
        t.mine(3, 500);
      });
    }

    await test(`number, ${tag}: a 500 filed here, a quit, a 310 filed elsewhere, then a reload: all three stay spent`, async () => {
      assert.equal(safeRetryOn(), false, "an ordinary save, no receipts");
      const t = await budget(v2, []);
      const { env } = t;
      await t.open("answers");
      t.press();
      await serve();
      await t.finish(500);
      await serve();
      await t.lobby();
      t.press();
      await serve();
      assert.equal(env.state, "playing");
      t.call.quitToMenu();
      await serve();
      t.mine(2, 500);
      await t.elsewhere(310);
      assert.deepEqual(filedScores(t), [500, 310], "the server never saw the quit");
      await reload(t, t.first.token);
      t.mine(3, 500);
      const [, left] = await t.lobby();
      assert.equal(left, 0);
      const flights = env.flights;
      t.press();
      await serve();
      assert.equal(env.flights, flights, "never a fourth ranked launch");
      t.mine(3, 500);
    });

    await test(`number, ${tag}: a quit here, a 310 filed elsewhere, then a 500 here with no new profile: its reply spends all three`, async () => {
      assert.equal(safeRetryOn(), false, "an ordinary save, no receipts");
      const t = await budget(v2, []);
      const { env } = t;
      await t.open("answers");
      t.press();
      await serve();
      assert.equal(env.state, "playing");
      t.call.quitToMenu();
      await serve();
      t.mine(1, 0);
      await t.elsewhere(310);
      t.press();
      await serve();
      assert.equal(env.state, "playing");
      const profiles = accounts().length;
      await t.finish(500);
      await serve();
      assert.equal(accounts().length, profiles, "no profile read in between");
      assert.deepEqual(filedScores(t), [310, 500], "the server never saw the quit");
      t.mine(3, 500);
      const [, left] = await t.lobby();
      assert.equal(left, 0);
      const flights = env.flights;
      t.press();
      await serve();
      assert.equal(env.flights, flights, "never a fourth ranked launch");
      t.mine(3, 500);
    });

    await test(`number, ${tag}: that reply lands while the next flight is on, which is then a free death: the three stay spent`, async () => {
      assert.equal(safeRetryOn(), false, "an ordinary save, no receipts");
      const t = await budget(v2, []);
      const { env } = t;
      await t.open("answers");
      t.press();
      await serve();
      assert.equal(env.state, "playing");
      t.call.quitToMenu();
      await serve();
      t.mine(1, 0);
      await t.elsewhere(310);
      const profiles = accounts().length;
      t.press();
      await serve();
      assert.equal(env.state, "playing");
      await t.finish(500);
      let save = scores().at(-1)!;
      served.add(save);
      // Fly Again before any answer: this page knows of no filing yet, so it takes this for the third flight.
      // Counting the other device's filing it is the fourth. Once the corrected count is in, all three are
      // spent and the old button flies nothing (the next case).
      env.ui.cb.onRestart = () => t.call.doLaunch(true);
      next()!.on.click[0]({});
      await serve();
      assert.equal(env.state, "playing");
      const flying = env.activeFlight;
      if (save.body.filedBefore !== 1) {
        assert.equal((await relay(server, save)).body.code, "DAILY_COUNT_CHANGED");
        save = scores().at(-1)!;
        served.add(save);
      }
      assert.equal(save.body.filedBefore, 1);
      const saved = await server.call(save.method, save.url, save.body, save.headers.Authorization.slice(7));
      assert.deepEqual([saved.status, saved.body.filed], [200, 2], "filed, and its reply is still out");
      save.ok(saved.body, saved.status);
      await serve();
      assert.ok(env.state === "playing" && env.activeFlight === flying, "it lands in play");
      await tick(3000);
      t.die(3, 10);
      assert.ok(flying.refunded, "a free death");
      assert.equal(accounts().length, profiles, "no profile read in between");
      assert.deepEqual(filedScores(t), [310, 500], "the server never saw the quit");
      t.mine(3, 500);
      const [, left] = await t.lobby();
      assert.equal(left, 0);
      const flights = env.flights;
      t.press();
      await serve();
      assert.equal(env.flights, flights, "never a fourth ranked launch");
      t.mine(3, 500);
    });

    await test(`number, ${tag}: a quit, a 310 filed elsewhere, then a 500 whose corrected resend is held: practice only, the old Fly Again flies nothing`, async () => {
      assert.equal(safeRetryOn(), false, "an ordinary save, no receipts");
      const t = await budget(v2, []);
      const { env } = t;
      await t.open("answers");
      Object.assign(env.ui.cb, { onRestart: () => t.call.doLaunch(true), onLaunchUnranked: () => t.press(true) });
      t.press();
      await serve();
      assert.equal(env.state, "playing");
      t.call.quitToMenu();
      await serve();
      t.mine(1, 0);
      await t.elsewhere(310);
      const profiles = accounts().length;
      t.press();
      await serve();
      assert.equal(env.state, "playing");
      await t.finish(500);
      let save = scores().at(-1)!;
      served.add(save);
      assert.equal(save.body.filedBefore, 0, "this page knows of no filing");
      const ranked = next()!;
      assert.match(ranked.text(), left(1));
      const rank = doc.getElementById("rank-line");
      assert.ok(rank, "the rank line waits for the save");
      const changed = await relay(server, save);
      assert.deepEqual([changed.status, changed.body.code, changed.body.unfiled, changed.body.filed], [409, "DAILY_COUNT_CHANGED", true, 1]);
      save = scores().at(-1)!;
      served.add(save);
      assert.equal(save.body.filedBefore, 1, "sent again with the corrected count");
      const saved = await server.call(save.method, save.url, save.body, save.headers.Authorization.slice(7));
      assert.deepEqual([saved.status, saved.body.filed], [200, 2], "filed, and its reply is still out");
      assert.equal(doc.getElementById("rank-line"), rank, "the pending rank line stays");
      assert.match(next()!.text(), /^fly unranked/i, "practice is offered");
      assert.equal(t.call.rankedAttemptsLeft(), 0);
      const flights = env.flights;
      const flight = env.activeFlight;
      ranked.on.click[0]({});
      await serve();
      assert.equal(env.flights, flights, "the stale ranked button can't take off");
      assert.ok(env.state !== "playing" && env.activeFlight === flight);
      save.ok(saved.body, saved.status);
      await serve();
      assert.equal(accounts().length, profiles, "no profile read in between");
      assert.deepEqual(filedScores(t), [310, 500], "the server never saw the quit");
      t.mine(3, 500);
      const [, remaining] = await t.lobby();
      assert.equal(remaining, 0);
      t.press();
      await serve();
      assert.equal(env.flights, flights, "never a fourth ranked launch");
      t.mine(3, 500);
    });

    // last: it leaves the server's clock on the next day
    await test(`number, ${tag}: a reply that lands after midnight corrects the day it was flown, and offers the new one`, async () => {
      const t = await returning([260, 420]);
      const r = scores()[0];
      served.add(r);
      const answer = await server.call(r.method, r.url, r.body, r.headers.Authorization.slice(7));
      await tick(RealDate.parse(`${TOMORROW}T08:00:30Z`) - at);
      r.ok(answer.body, answer.status);
      await serve();
      const flown = save.loadDailyDay(TODAY);
      assert.deepEqual([flown.used, flown.best?.score, flown.best?.attempt], [3, 500, 3]);
      assert.deepEqual([save.loadDailyAttempts().date, save.loadDailyAttempts().used], [TOMORROW, 0]);
      assert.match(next()!.text(), left(3));
    });
  }
  await server.stop();
}

/**
 * Who the result offers to chase. The reply's `best` is the pilot's all-time one, short refunded
 * flights included, while a Daily's opponents come from its own date's board (every device). Only
 * the run and that board may decide, and a refunded flight has no place on any Daily.
 */
async function dailyRivals(): Promise<void> {
  type Rival = { name: string; score: number; day?: string; mode?: string };
  /** A fresh server holding only these pilots, and a guest's page. */
  const open = async (v2: boolean, mode: string, rivals: Rival[], over: Env = {}) => {
    const own = scoreLab();
    try {
      let at = NOON;
      const server = await own.start({ now: at });
      await server.setFlag("board.realOnly", true, TODAY);
      await server.setFlag("scores.safeRetry", true, TODAY);
      const post = async (url: string, data: object, token?: string): Promise<any> => {
        const r = await server.call("POST", url, data, token);
        assert.equal(r.status, 200, JSON.stringify(r.body));
        return r.body;
      };
      const gold = (name: string) => own.sql("UPDATE users SET premium_until = ? WHERE callsign = ?", NOON + 86_400_000, name);
      const tokens = new Map<string, string>();
      /** Another pilot files a run: on a patrol's board, or without `day` on the all-time one only. */
      const file = async ({ name, score, day, mode: device = mode }: Rival): Promise<void> => {
        if (!tokens.has(name)) tokens.set(name, (await post("/api/auth/guest", { callsign: name, country: "CA" })).token);
        if (day && day !== TODAY) gold(name);
        await post("/api/scores", {
          score, timeSurvived: 31, kills: 1, maxMultiplier: 2, mode: device, gameMode: "classic", fairnessAware: true,
          ...(day ? { daily: true, dailyDate: day, liveLaunch: day === TODAY || undefined } : {}),
        }, tokens.get(name));
      };
      for (const r of rivals) await file(r);
      const t = boot({
        runMode: mode, isTouchDevice: () => mode === "touch", shouldRecordLocalBest, safeRetryOn, fx: null, setPlayChrome: async () => {},
        audio: { setThrustLevel: noop, playTrack: noop }, activeRecording: null, ...over,
      }, v2);
      const { env, call } = t;
      env.api.online = true;
      const served = new WeakSet<Req>();
      const serve = async (): Promise<void> => {
        for (;;) {
          await flush();
          const waiting = reqs.filter((r) => !served.has(r));
          if (!waiting.length) return;
          for (const r of waiting) {
            served.add(r);
            await relay(server, r);
          }
        }
      };
      /** Real death and result. A guest saves the run as NewPilot. `lose` drops the first reply to the score. */
      const fly = async (seconds: number, points: number, lose = false): Promise<void> => {
        await server.at((clock = at += 61_000));
        env.activeFlight = {};
        Object.assign(env.world, { time: seconds, score: points });
        call.onGameOver();
        call.showGameOverUi();
        if (lose) {
          const out = scores().at(-1)!;
          served.add(out);
          assert.equal((await relay(server, out, "lost")).status, 200);
        }
        await serve();
        if (input()) {
          input()!.value = "NewPilot";
          await tap("Save score");
          await serve();
        }
      };
      const befriend = async (name: string): Promise<void> => {
        await post("/api/friends/request", { callsign: name }, store.get("orion.session"));
        await post("/api/friends/accept", { callsign: "NewPilot" }, tokens.get(name));
      };
      /** The sentence, if any, then the rows: the pilot to chase above this run. */
      const shows = (gap: string | null, ...rows: string[]): void => {
        const slot = body.querySelector("#rank-line")!;
        assert.equal(slot.querySelector(".rank-gap")?.text() ?? null, gap);
        const cells = (e: El): string => e.innerHTML.replace(/<[^>]+>/g, " ").replace(/[^\w#–\s]/gu, "").replace(/\s+/g, " ").trim(); // no flags
        assert.deepEqual(slot.all().filter((e) => e.classList.contains("board-row")).map(cells), rows);
      };
      const tagged = (text: string): void => {
        if (v2) assert.equal(body.querySelector("#result-rank-tag")?.textContent, text);
      };
      setRemoteFeatures((await server.call("GET", "/api/config")).body.features);
      return { env, call, server, file, fly, serve, befriend, shows, tagged, gold, close: own.close };
    } catch (e) {
      await own.close();
      throw e;
    }
  };
  type Page = Awaited<ReturnType<typeof open>>;
  const OLDER = { name: "Older", score: 410 };
  const ACE = { name: "Today", score: 500, day: TODAY };

  for (const v2 of [false, true]) {
    for (const mode of ["desktop", "touch"]) {
      const other = mode === "touch" ? "desktop" : "touch";
      const rivals = (name: string, pilots: Rival[], run: (t: Page) => Promise<void>, over: Env = {}): Promise<void> =>
        test(`rivals, ${v2 ? "result v2" : "old layout"}, ${mode}: ${name}`, async () => {
          const t = await open(v2, mode, pilots, over);
          try {
            await run(t);
          } finally {
            await t.close();
          }
        });

      for (const short of [400, 500, 600]) {
        await rivals(`a refunded ${short} chases nobody, then a full Daily of 300 chases today's next pilot`, [OLDER, ACE], async (t) => {
          await t.fly(14.99, short);
          assert.equal(scores().length, 1);
          t.shows(null, `– NewPilot ${short}`);
          t.tagged("");
          await t.fly(15, 300);
          t.shows("201 points to pass Today", "– Today 500", "#2 NewPilot 300");
          t.tagged("#2 TODAY");
        });
      }

      await rivals("a first Daily saved under a new name chases today's next pilot, from any device", [OLDER, { ...ACE, mode: other }], async (t) => {
        await t.fly(15, 300);
        t.shows("201 points to pass Today", "– Today 500", "#2 NewPilot 300");
      });

      await rivals("a wingmate comes first on the Daily, and not at all on a refund", [
        ACE, { name: "Buddy", score: 700 }, { name: "Buddy", score: 550, day: TODAY, mode: other },
      ], async (t) => {
        await t.fly(14.99, 600);
        await t.befriend("Buddy");
        await t.fly(14.99, 650);
        t.shows(null, "– NewPilot 650");
        await t.fly(15, 300);
        t.shows("251 points to pass your wingmate Buddy", "– Buddy 550", "#3 NewPilot 300");
      });

      await rivals("a lower run chases whoever is above today's best; a tie or the lead leaves nobody", [ACE, { name: "Top", score: 650, day: TODAY }], async (t) => {
        await t.fly(14.99, 700);
        await t.fly(15, 500);
        t.shows("151 points to pass Top", "– Top 650", "#3 NewPilot 500");
        await t.fly(15, 300);
        t.shows("351 points to pass Top", "– Top 650", "#3 NewPilot 300");
        await t.fly(15, 650);
        t.shows(null, "#2 NewPilot 650");
      });

      await rivals("Retry after a lost reply chases the pilot who is next by then", [ACE], async (t) => {
        await t.fly(14.99, 600);
        await t.fly(15, 300, true);
        assert.match(line(), /Score not confirmed/);
        await t.file({ name: "Mid", score: 350, day: TODAY, mode: other });
        await tap("Retry");
        await t.serve();
        t.shows("51 points to pass Mid", "– Mid 350", "#3 NewPilot 300");
      });

      await rivals("an archive run chases its own date's pilots, a refunded one nobody", [
        { name: "Older", score: 900 }, { name: "Today", score: 320, day: TODAY }, { name: "Past", score: 500, day: YESTERDAY, mode: other },
      ], async (t) => {
        await t.fly(14.99, 600);
        t.gold("NewPilot");
        t.env.webArchiveDate = t.env.runPatrolDate = YESTERDAY;
        await t.fly(14.99, 650);
        t.shows(null, "– NewPilot 650");
        await t.fly(15, 300);
        assert.match(line(), /^Dec 17 board/);
        assert.equal(body.querySelector("#rank-line .rank-gap")?.text(), "201 points to pass Past");
        t.tagged("");
      });

      await rivals("a Classic run keeps the all-time comparison", [ACE, { name: "Older", score: 650 }], async (t) => {
        await t.fly(14.99, 600);
        t.env.runIsDaily = false;
        await t.fly(30, 300);
        t.shows("351 points to pass Older", "– Older 650", "#2 NewPilot 300");
      });
    }
  }
}

try {
  await dailyRivals();
  await flightOwners();
  for (const { name, secret, strict, signed } of LAYOUTS) {
    const server = await lab.start({ now: hour, secret });
    await server.setFlag("anticheat", strict, TODAY);
    await server.setFlag("daily.fairness", strict, TODAY);
    for (const on of [false, true]) {
      await server.setFlag("scores.safeRetry", on, TODAY);
      setRemoteFeatures((await server.call("GET", "/api/config")).body.features);
      for (const v2 of [false, true]) {
        const tag = `${v2 ? "result v2" : "old layout"}, ${name}`;
        if (!on) {
          for (const reply of ["lost", "cut"] as const) {
            await test(`${tag}: switch off, reply ${reply}: no id is sent and Retry never files it again`, async () => {
              const t = await savedByGuest(server, v2, signed);
              assert.ok(!("retryKey" in scores()[0].body));
              await relay(server, scores()[0], reply);
              await tap("Retry");
              assert.equal((await relay(server, scores()[1])).body.code, "DAILY_COUNT_CHANGED");
              assertUnconfirmed(t);
              assert.equal(filed(t.name), 1);
            });
          }
          continue;
        }
        for (const reply of ["lost", "cut"] as const) {
          await test(`${tag}: reply ${reply}, Retry shows the rank of the one saved score`, async () => {
            const t = await savedByGuest(server, v2, signed);
            const first = scores()[0];
            assert.ok(signed ? first.body.runToken === t.token && !("retryKey" in first.body) : /^[0-9a-f-]{36}$/.test(first.body.retryKey));
            assert.ok(reqs.filter((r) => r.url.endsWith("/api/runs")).every((r) => !("retryKey" in r.body)), "no id in telemetry");
            const landed = await relay(server, first, reply);
            assert.equal(landed.status, 200);
            t.env.activeRunToken = t.token; // a token that lands late never renames the flight
            await tap("Retry");
            await relay(server, scores()[1], reply);
            await tap("Retry");
            const again = await relay(server, scores()[2]);
            assert.equal(again.status, 200);
            assert.match(line(), new RegExp(`#${again.body.dailyRank}\\b`));
            assert.ok(!button("Retry") && again.body.newBadges.length === 0);
            // back from PILOT LOGIN the result is drawn once more
            t.call.showGameOverUi();
            await flush();
            assert.match(line(), new RegExp(`#${again.body.dailyRank}\\b`));
            assert.equal(scores().length, 3, "a redraw of a saved run sends nothing");
            assert.deepEqual([...new Set(scores().map(named))], [named(first)]);
            assert.ok(![...store.values()].some((v) => first.body.retryKey && v.includes(first.body.retryKey)), "never stored on the device");
            assert.equal(filed(t.name), 1);
          });
        }
        await test(`${tag}: a run that can never be saved again says so, without Retry`, async () => {
          const t = await savedByGuest(server, v2, signed);
          await relay(server, scores()[0], "lost");
          lab.sql("UPDATE scores SET score = score + 1 WHERE id = (SELECT MAX(id) FROM scores)");
          await tap("Retry");
          const refused = await relay(server, scores()[1]);
          assert.equal(refused.status, 422);
          assert.match(line(), /This run was already filed/);
          assert.ok(!button("Retry") && filed(t.name) === 1);
        });
      }
    }
    await server.stop();
  }
  for (const v2 of [false, true]) {
    for (const signed of [false, true]) {
      await test(`${v2 ? "result v2" : "old layout"}: lost before midnight, retried after (${signed ? "token" : "random id"})`, async () => {
        hour = NOON + 12 * 3600_000 - 720_000; // midnight Pacific comes two minutes after the launch
        const server = await lab.start({ now: hour, secret: "s".repeat(32) });
        const t = await savedByGuest(server, v2, signed);
        await relay(server, scores()[0], "lost");
        clock += 120_000;
        await server.at(clock);
        assert.equal(patrolDateStr(), TOMORROW);
        await tap("Retry");
        const again = await relay(server, scores()[1]);
        await server.stop();
        assert.equal(again.status, 200);
        assert.match(line(), new RegExp(`#${again.body.dailyRank}\\b`));
        assert.equal(filed(t.name), 1);
      });
    }
  }
  await switchMatrix();
} finally {
  await lab.close();
}

await test("Enter and Space activate focused controls and never fly from PILOT LOGIN", async () => {
  const { isTypingTarget } = await import("../src/input");
  const handler = main.code.match(/window\.addEventListener\("keydown", [\s\S]*?^}\);/m)?.[0];
  assert.ok(handler);
  const { env } = boot();
  const community = pilotLogin(env);
  let key: (e: any) => void = noop;
  let flights = 0;
  const scope = {
    window: { addEventListener: (_: string, fn: typeof key) => { key = fn; } },
    isTypingTarget, armLazyWebAudio: noop, state: "gameover", gameOverUiShown: true,
    ui: { hasPatrolComplete: () => false, modalOpen: () => false }, community, doLaunch: () => flights++,
    flyAgain: () => flights++, // the merged key handler flies again through flyAgain (doLaunch(true) and the preview choice)
    // the merged result's own key rule is covered by test-guest-save; here only who may take the key
    resultTakesKey: () => true,
  };
  new Function("scope", `with (scope) { ${handler} }`)(scope);
  g.HTMLElement = El;
  g.HTMLInputElement = g.HTMLTextAreaElement = g.HTMLSelectElement = class extends El {};
  for (const code of ["Enter", "Space"]) {
    body.innerHTML = "";
    flights = 0;
    for (const tag of ["button", "a"]) {
      const target = Object.assign(new El(tag), { closest: (s: string) => s.includes(tag === "a" ? "a[href]" : "button") });
      key({ code, target });
    }
    assert.equal(flights, 0);
    key({ code, target: null });
    assert.equal(flights, 1, "shortcut stays available on the result");
    community.showAuth(noop);
    key({ code, target: null });
    assert.equal(flights, 1, "no new launch behind a login");
  }
});

// --- two account choices waiting at once: the latest one made on the page wins ---

const SECRET = "orion.guestSecret";
const HELD = "orion.session";
type How = "password" | "register" | "google";
type Outcome = "ok" | "refused" | "offline";
const PILOTS: Record<string, any> = { Alpha: ALPHA, Bravo: BRAVO, Nova: { user: { callsign: "Nova", country: "CA" }, joinedAt: 3, guest: true, ...DAY } };
const guests = (): Req[] => reqs.filter((r) => r.url.endsWith("/api/auth/guest"));
const bearer = (r: Req): string | undefined => r.headers.Authorization?.slice(7);

/** The result of a guest's flight with the real login screens. A pilot's token is their callsign. */
function twoChoices(v2 = false) {
  const t = boot({}, v2);
  const { env, call } = t;
  const ui = (env.community = pilotLogin(env));
  env.showMenu = () => void (body.innerHTML = "");
  env.api.googleClientId = "id";
  /** Who was signed in at each onAuthChange. */
  const changed: (string | undefined)[] = [];
  ui.onAuthChange = () => changed.push(env.api.user?.callsign);
  /** One per login form that mounted the Google button, oldest first. */
  const popups: ((r: { credential: string }) => void)[] = [];
  ui.loadGoogle = async () => ({ accounts: { id: { initialize: (c: any) => popups.push(c.callback), renderButton: noop } } });
  const choose = async (how: How, name: string): Promise<Req> => {
    if (how === "google") popups.at(-1)!({ credential: name });
    else {
      await tap(how === "register" ? "New pilot" : "Sign in");
      const [callsign, password] = body.all().filter((e) => e.tag === "input");
      callsign.value = name;
      password.value = "x";
      body.querySelector("button.primary")!.on.click[0]({});
    }
    await flush();
    const r = reqs.at(-1)!;
    assert.ok(r.url.endsWith({ password: "/login", register: "/register", google: "/google" }[how]), r.url);
    return r;
  };
  const answer = async (r: Req, name: string, outcome: Outcome = "ok", isNew = false): Promise<void> => {
    if (outcome === "ok") r.ok({ token: name, user: PILOTS[name].user, isNew });
    else if (outcome === "refused") r.ok({ error: `${name} refused` }, 401);
    else r.fail();
    await flush();
  };
  const profile = async (name: string): Promise<void> => {
    accounts().filter((r) => bearer(r) === name).at(-1)!.ok(PILOTS[name]);
    await flush();
  };
  const error = (): string | undefined => body.querySelector(".form-error")?.textContent;
  const active = (): unknown[] => [env.api.user?.callsign, store.get(HELD)];
  const toLogin = async (): Promise<void> => {
    call.showGameOverUi();
    await tap("Already a pilot? Sign in");
  };
  const saveAs = async (name: string): Promise<Req> => {
    input()!.value = name;
    button("Save score")!.on.click[0]({});
    await flush();
    return guests().at(-1)!;
  };
  return { env, call, also: t.also, ui, api: env.api, changed, popups, choose, answer, profile, error, active, toLogin, saveAs };
}

for (const v2 of [false, true]) {
  const tag = v2 ? "result v2" : "old layout";
  const HOW: How[] = ["password", "register", "google"];

  await test(`${tag}: the guest score goes once to the latest sign-in, for every pair of ways and order of replies`, async () => {
    for (const first of HOW) for (const second of HOW)
      for (const older of ["adopted", "ok", "refused", "offline"] as const)
        for (const last of [false, true])
          for (const newer of ["ok", "refused", "offline"] as const) {
            const name = [first, second, older, last ? "older last" : "older first", newer].join(", ");
            const t = twoChoices(v2);
            await t.toLogin();
            const front = body.children[0];
            const waiting = (why: string): void => {
              assert.deepEqual([t.ui.isOpen, body.children[0] === front, scores().length], [true, true, 0], `${name}: ${why}`);
            };
            const alpha = await t.choose(first, "Alpha");
            if (older === "adopted") {
              await t.answer(alpha, "Alpha");
              assert.deepEqual([t.api.user.callsign, t.api.joinedAt], ["Alpha", null]);
            }
            const bravo = await t.choose(second, "Bravo");
            const finishOlder = () => (older === "adopted" ? t.profile("Alpha") : t.answer(alpha, "Alpha", older));
            const before = older === "adopted" ? ["Alpha", "Alpha"] : [undefined, undefined];
            if (!last) {
              await finishOlder();
              waiting("the older reply goes nowhere");
              assert.deepEqual([t.error(), t.active(), t.changed], ["", before, older === "adopted" ? ["Alpha"] : []], name);
              if (older === "adopted") assert.equal(t.api.joinedAt, 1, "its profile is kept");
            }
            await t.answer(bravo, "Bravo", newer);
            if (newer === "ok") await t.profile("Bravo");
            if (last) await finishOlder();
            if (newer !== "ok") {
              waiting("the failure stays on the form");
              assert.match(t.error()!, newer === "refused" ? /^Bravo refused$/ : /can't reach/, name);
              assert.deepEqual([t.active(), t.changed], [before, older === "adopted" ? ["Alpha"] : []], name);
              await t.answer(await t.choose(second, "Bravo"), "Bravo");
              assert.equal(t.error(), "", "cleared by the retry");
              await t.profile("Bravo");
            }
            assert.deepEqual(scores().map(bearer), ["Bravo"], name);
            assert.deepEqual(t.active(), ["Bravo", "Bravo"], name);
            assert.equal(t.api.signIn.account.callsign, "Bravo");
            assert.deepEqual(t.changed, older === "adopted" && (!last || newer !== "ok") ? ["Alpha", "Bravo"] : ["Bravo"], name);
          }
  });

  await test(`${tag}: a guest save and a login, the later one gets the score and a new guest keeps the only secret`, async () => {
    for (const refused of [false, true]) {
      // saved first, then signed in, and the guest's reply comes while the login waits
      const t = twoChoices(v2);
      t.call.showGameOverUi();
      const save = await t.saveAs("Nova");
      await tap("Already a pilot? Sign in");
      const bravo = await t.choose("password", "Bravo");
      save.ok({ token: "Nova", user: PILOTS.Nova.user, guestSecret: "only" });
      await flush();
      await t.profile("Nova");
      assert.deepEqual([t.active(), store.get(SECRET), t.api.isGuest], [["Nova", "Nova"], "only", true]);
      assert.deepEqual([scores().length, t.ui.isOpen, t.error()], [0, true, ""]);
      await t.answer(bravo, "Bravo", refused ? "refused" : "ok");
      if (refused) {
        assert.deepEqual([t.active(), t.error(), scores().length], [["Nova", "Nova"], "Bravo refused", 0]);
        await t.answer(await t.choose("password", "Bravo"), "Bravo");
      }
      await t.profile("Bravo");
      assert.deepEqual([scores().map(bearer), t.active(), store.get(SECRET)], [["Bravo"], ["Bravo", "Bravo"], "only"]);
    }

    // the guest's reply comes after the login was adopted: the existing guard drops it
    const late = twoChoices(v2);
    late.call.showGameOverUi();
    const save = await late.saveAs("Nova");
    await tap("Already a pilot? Sign in");
    await late.answer(await late.choose("password", "Bravo"), "Bravo");
    save.ok({ token: "Nova", user: PILOTS.Nova.user, guestSecret: "only" });
    await flush();
    await late.profile("Bravo");
    assert.deepEqual([scores().map(bearer), late.active()], [["Bravo"], ["Bravo", "Bravo"]]);

    // signed in first, left with Back, then saved as a guest
    for (const order of ["login first", "login last", "save fails"]) {
      const u = twoChoices(v2);
      u.ui.showAuth(u.env.showMenu);
      const alpha = await u.choose("password", "Alpha");
      await tap("Back");
      u.call.showGameOverUi();
      const save = await u.saveAs("Nova");
      if (order === "login first") await u.answer(alpha, "Alpha");
      if (order === "save fails") {
        save.ok({ error: "that callsign is taken, pick another name" }, 409);
        await flush();
        await u.answer(alpha, "Alpha");
        assert.deepEqual([u.active(), scores().length, !!input()], [[undefined, undefined], 0, true], "the older login is not revived");
        assert.match(line(), /taken, pick another name/);
        continue;
      }
      save.ok({ token: "Nova", user: PILOTS.Nova.user, guestSecret: "only" });
      await flush();
      await u.profile("Nova");
      if (order === "login last") await u.answer(alpha, "Alpha");
      assert.deepEqual([scores().map(bearer), u.active(), store.get(SECRET), u.changed], [["Nova"], ["Nova", "Nova"], "only", []], order);
    }
  });

  await test(`${tag}: a guest reopened while a newer login waits neither files nor covers it`, async () => {
    for (const reply of ["reopened", "refused", "offline"]) {
      const t = twoChoices(v2);
      store.set(SECRET, "s");
      const nova = t.api.guestSignup("Nova", "CA");
      reqs.at(-1)!.ok({ token: "old", user: PILOTS.Nova.user, existing: true });
      await flush();
      accounts().at(-1)!.ok(PILOTS.Nova);
      await nova;
      t.call.showGameOverUi();
      scores()[0].ok({ error: "not signed in" }, 401);
      await flush();
      await tap("Sign back in");
      const reopen = guests().at(-1)!;
      assert.equal(reopen.body.reopenCallsign, "Nova");
      t.ui.showAuth(noop); // from a pilot's record, opened over the result
      const front = body.children[0];
      const bravo = await t.choose("password", "Bravo");
      if (reply === "reopened") {
        reopen.ok({ token: "Nova", user: PILOTS.Nova.user, existing: true });
        await flush();
        await t.profile("Nova");
      } else if (reply === "refused") reopen.ok({ error: "registered" }, 409);
      else reopen.fail();
      await flush();
      assert.deepEqual([body.children[0] === front, scores().length, t.error()], [true, 1, ""], reply);
      await t.answer(bravo, "Bravo");
      await t.profile("Bravo");
      assert.deepEqual([t.active(), scores().length], [["Bravo", "Bravo"], 1], "Nova's run is never Bravo's");
    }
  });
}

await test("two sign-ins: the Gold follow-up runs once, for the latest, also from a form opened again", async () => {
  for (const again of [false, true]) for (const last of [false, true]) {
    const t = twoChoices();
    const checkouts: string[] = [];
    const open = () => t.ui.showAuth(() => checkouts.push(t.api.user.callsign));
    open();
    const alpha = await t.choose("password", "Alpha");
    if (again) {
      await tap("Back");
      open();
    }
    const bravo = await t.choose("password", "Bravo");
    if (!last) await t.answer(alpha, "Alpha");
    await t.answer(bravo, "Bravo");
    assert.deepEqual(checkouts, []);
    await t.profile("Bravo");
    if (last) await t.answer(alpha, "Alpha");
    assert.deepEqual([checkouts, t.changed, t.active()], [["Bravo"], ["Bravo"], ["Bravo", "Bravo"]]);
  }
});

await test("secure your account: no checkout for a pilot whose older sign-in arrives while the password is saved", async () => {
  for (const arrives of [false, true]) {
    const t = twoChoices();
    const nova = t.api.guestSignup("Nova", "CA");
    // a new guest's reply carries its first key, as the server's does
    reqs.at(-1)!.ok({ token: "Nova", user: PILOTS.Nova.user, guestSecret: "key-Nova" });
    await flush();
    await t.profile("Nova");
    await nova;
    t.ui.showAuth(noop);
    const bravo = await t.choose("password", "Bravo");
    await tap("Back");
    let checkouts = 0;
    t.ui.showRecoverableUpgrade(() => checkouts++, noop);
    await tap("Save password & continue");
    const patch = reqs.at(-1)!;
    if (arrives) {
      await t.answer(bravo, "Bravo");
      await t.profile("Bravo");
    }
    patch.ok({ user: PILOTS.Nova.user });
    await flush();
    assert.equal(checkouts, arrives ? 0 : 1);
  }
});

await test("two sign-ins: a choice made between the Api's answer and the form's own check still counts", async () => {
  for (const gap of ["sign in", "fail", "sign out"]) {
    const t = twoChoices();
    let went = 0;
    t.ui.showAuth(() => went++);
    const login = t.api.login.bind(t.api);
    let bravo: Req | undefined;
    const meanwhile = (): void => {
      if (gap === "sign out") return void t.api.logout();
      t.api.login = login;
      body.querySelector("button.primary")!.on.click[0]({});
      bravo = reqs.at(-1);
    };
    t.api.login = (name: string, password: string) => {
      const p = login(name, password);
      p.then(meanwhile, meanwhile); // runs before the form's own continuation
      return p;
    };
    const alpha = await t.choose("password", "Alpha");
    await t.answer(alpha, "Alpha", gap === "fail" ? "refused" : "ok");
    if (gap !== "fail") await t.profile("Alpha");
    assert.deepEqual([went, t.error(), t.changed], [0, "", gap === "sign in" ? ["Alpha"] : []], gap);
    if (gap === "sign out") continue;
    assert.ok(bravo && bravo !== alpha);
    await t.answer(bravo, "Bravo");
    await t.profile("Bravo");
    assert.deepEqual([went, t.api.user.callsign], [1, "Bravo"]);
  }
});

await test("Google: a popup from a closed form signs in after Back, but never over a choice made elsewhere since", async () => {
  const t = twoChoices();
  let went = 0;
  const open = async (): Promise<void> => {
    t.ui.showAuth(() => went++);
    await flush();
  };
  await open();
  await tap("Back");
  t.popups[0]({ credential: "Alpha" });
  await flush();
  await t.answer(reqs.at(-1)!, "Alpha");
  await t.profile("Alpha");
  assert.deepEqual([went, t.active(), t.changed], [0, ["Alpha", "Alpha"], ["Alpha"]], "Back alone");

  const u = twoChoices();
  u.ui.showAuth(noop);
  await flush();
  await u.answer(await u.choose("password", "Alpha"), "Alpha", "refused");
  await tap("Back");
  u.popups[0]({ credential: "Alpha" });
  await flush();
  assert.ok(reqs.at(-1)!.url.endsWith("/google"), "a try on its own form is not another form's");

  for (const newer of ["sign in", "failed", "guest save", "sign out"]) {
    const w = twoChoices();
    w.ui.showAuth(noop);
    await flush();
    await tap("Back");
    if (newer === "guest save") {
      w.call.showGameOverUi();
      await w.saveAs("Nova");
    } else if (newer === "sign out") {
      const out = w.api.logout();
      reqs.at(-1)!.ok({});
      await out;
    } else {
      w.ui.showAuth(noop);
      const bravo = await w.choose("password", "Bravo");
      if (newer === "failed") await w.answer(bravo, "Bravo", "refused");
    }
    const [asked, shown] = [reqs.length, w.error()];
    w.popups[0]({ credential: "Alpha" });
    await flush();
    assert.deepEqual([reqs.length, w.error()], [asked, shown], newer);
  }
});

await test("Google: the country step of a new pilot stays when an older reply comes", async () => {
  for (const older of ["ok", "refused"] as const) {
    const t = twoChoices();
    await t.toLogin();
    const alpha = await t.choose("password", "Alpha");
    const bravo = await t.choose("google", "Bravo");
    await t.answer(bravo, "Bravo", "ok", true);
    await t.profile("Bravo");
    const front = body.children[0];
    assert.match(front.text(), /WHERE DO YOU FLY FROM/);
    await t.answer(alpha, "Alpha", older);
    assert.deepEqual([body.children[0] === front, t.error(), scores().length, t.active()], [true, "", 0, ["Bravo", "Bravo"]]);
    await tap("Skip");
    assert.deepEqual(scores().map(bearer), ["Bravo"]);
  }
  // and an older new pilot never gets one over the form
  const t = twoChoices();
  await t.toLogin();
  const alpha = await t.choose("google", "Alpha");
  await t.answer(alpha, "Alpha", "ok", true);
  const bravo = await t.choose("password", "Bravo");
  await t.profile("Alpha");
  assert.ok(!/WHERE DO YOU FLY FROM/.test(body.text()));
  await t.answer(bravo, "Bravo");
  await t.profile("Bravo");
  assert.deepEqual(scores().map(bearer), ["Bravo"]);
});

await test("startup: a refused token or the guest repair does not hold up a sign-in already sent", async () => {
  for (const startup of ["refused", "repaired", "repaired late", "repair starts later"]) {
    boot();
    store.set(HELD, "Nova");
    const api = new Api();
    const started = api.init();
    reqs.at(-1)!.ok({ googleClientId: "" });
    await flush();
    const me = reqs.at(-1)!;
    assert.ok(me.url.endsWith("/api/me"));
    const startRepair = async (): Promise<void> => {
      me.ok(PILOTS.Nova);
      await flush();
      assert.equal(guests().length, 1);
    };
    if (startup === "repaired" || startup === "repaired late") await startRepair();
    const login = api.login("Bravo", "x");
    const bravo = reqs.at(-1)!;
    if (startup === "repair starts later") await startRepair();
    const repair = async (): Promise<void> => {
      guests()[0].ok({ token: "repaired", user: PILOTS.Nova.user, existing: true, guestSecret: "only" });
      await flush();
    };
    if (startup === "refused") me.ok({}, 401);
    if (startup === "repaired" || startup === "repair starts later") await repair();
    await flush();
    if (startup === "repaired" || startup === "repair starts later") assert.deepEqual([store.get(HELD), store.get(SECRET)], ["repaired", "only"]);
    bravo.ok({ token: "Bravo", user: BRAVO.user });
    await flush();
    if (startup === "repaired late") await repair();
    for (const r of accounts()) r.ok(bearer(r) === "Bravo" ? BRAVO : PILOTS.Nova);
    await login;
    await started;
    assert.deepEqual([api.user?.callsign, store.get(HELD), api.joinedAt, api.isGuest], ["Bravo", "Bravo", 2, false], startup);
  }
});

/** An Api signed in as `name`. */
async function signedInApi(name: string) {
  const { env } = boot();
  const { api } = env;
  const enter = async (who: string): Promise<{ reply: (status?: number) => Promise<void>; done: Promise<unknown> }> => {
    const done: Promise<unknown> = api.login(who, "x").catch((e: unknown) => e);
    const r = reqs.at(-1)!;
    const reply = async (status = 200): Promise<void> => {
      const asked = accounts().length;
      r.ok(status === 200 ? { token: who, user: PILOTS[who].user } : { error: "no" }, status);
      await flush();
      accounts()[asked]?.ok(PILOTS[who]);
      await done;
    };
    return { reply, done };
  };
  if (name === "Nova") {
    const p = api.guestSignup("Nova", "CA");
    reqs.at(-1)!.ok({ token: "Nova", user: PILOTS.Nova.user, guestSecret: "nova" });
    await flush();
    accounts().at(-1)!.ok(PILOTS.Nova);
    await p;
  } else await (await enter(name)).reply();
  return { api, enter, held: () => [api.user?.callsign, store.get(HELD)] };
}

await test("sign out: at once, with the old token, and never of the pilot who signs in next", async () => {
  for (const end of ["ok", "refused", "offline"]) {
    const t = await signedInApi("Alpha");
    const out = t.api.logout();
    const sent = reqs.at(-1)!;
    assert.deepEqual([sent.url.endsWith("/logout"), bearer(sent), t.held()], [true, "Alpha", [undefined, undefined]]);
    await (await t.enter("Bravo")).reply();
    if (end === "offline") sent.fail();
    else sent.ok({}, end === "ok" ? 200 : 401);
    await out;
    assert.deepEqual([t.held(), t.api.joinedAt, t.api.online], [["Bravo", "Bravo"], 2, true], end);
  }
  // another tab signed in before the press, as somebody else or as the same pilot again: the device keeps that session
  for (const newer of ["Bravo", "Alpha again"]) for (const end of ["ok", "refused", "offline"]) {
    const t = await signedInApi("Alpha");
    store.set(HELD, newer);
    const out = t.api.logout();
    const sent = reqs.at(-1)!;
    const page = () => [t.api.user, t.api.holdsSession, store.get(HELD)];
    assert.deepEqual([sent.url.endsWith("/logout"), bearer(sent), page()], [true, "Alpha", [null, false, newer]], `${newer}, ${end}: at once`);
    if (end === "offline") sent.fail();
    else sent.ok({}, end === "ok" ? 200 : 401);
    await out;
    assert.deepEqual(page(), [null, false, newer], `${newer}, ${end}: after the reply`);
  }
  const t = await signedInApi("Alpha");
  const bravo = await t.enter("Bravo");
  const out = t.api.logout();
  await bravo.reply();
  assert.equal(((await bravo.done) as any).code, "PILOT_CHANGED");
  reqs.find((r) => r.url.endsWith("/logout"))!.ok({});
  await out;
  assert.deepEqual(t.held(), [undefined, undefined], "a sign-in sent before it stays out");
});

await test("delete: a late answer ends only its own session and guest secret", async () => {
  const remove = (api: any) => {
    const done: Promise<unknown> = api.deleteAccount().catch((e: unknown) => e);
    return { done, r: reqs.at(-1)! };
  };
  const gone = [undefined, undefined];

  const alone = await signedInApi("Nova");
  const a = remove(alone.api);
  assert.deepEqual(alone.held(), ["Nova", "Nova"], "nothing ends before the server has answered");
  a.r.ok({});
  await a.done;
  assert.deepEqual([alone.held(), store.has(SECRET)], [gone, false]);

  const failed = await signedInApi("Nova");
  const older = await failed.enter("Bravo");
  const f = remove(failed.api);
  f.r.fail();
  await f.done;
  await older.reply();
  assert.deepEqual([failed.held(), store.get(SECRET)], [["Nova", "Nova"], "nova"], "a failed one keeps the session and revives no older sign-in");

  // the next pilot is already in: they stay, and the deleted guest's secret goes
  const next = await signedInApi("Nova");
  const n = remove(next.api);
  await (await next.enter("Bravo")).reply();
  n.r.ok({});
  await n.done;
  assert.deepEqual([next.held(), next.api.joinedAt, store.has(SECRET)], [["Bravo", "Bravo"], 2, false]);

  // the next pilot is a new guest: their secret is the only one
  const guest = await signedInApi("Nova");
  const g2 = remove(guest.api);
  const signup = guest.api.guestSignup("Alpha", "CA");
  reqs.at(-1)!.ok({ token: "Alpha", user: ALPHA.user, guestSecret: "new" });
  await flush();
  accounts().at(-1)!.ok({ ...ALPHA, guest: true });
  await signup;
  g2.r.ok({});
  await g2.done;
  assert.deepEqual([guest.held(), store.get(SECRET)], [["Alpha", "Alpha"], "new"]);

  // the next sign-in still waits, then works or fails
  for (const status of [200, 401]) {
    const t = await signedInApi("Alpha");
    const d = remove(t.api);
    const bravo = await t.enter("Bravo");
    d.r.ok({});
    await d.done;
    assert.deepEqual(t.held(), gone);
    await bravo.reply(status);
    assert.deepEqual(t.held(), status === 200 ? ["Bravo", "Bravo"] : gone);
  }

  // another tab signed someone in meanwhile: this page ends its own session, not the device's
  const tab = await signedInApi("Nova");
  const o = remove(tab.api);
  store.set(HELD, "other");
  store.set(SECRET, "others");
  o.r.ok({});
  await o.done;
  assert.deepEqual([tab.held(), store.get(SECRET)], [[undefined, "other"], "others"]);
});

await test("delete: also ends a session the startup repair renewed while it waited", async () => {
  boot();
  store.set(HELD, "Nova");
  const api = new Api();
  const started = api.init();
  reqs.at(-1)!.ok({ googleClientId: "" });
  await flush();
  reqs.at(-1)!.ok(PILOTS.Nova);
  await flush();
  const gone = api.deleteAccount();
  const r = reqs.at(-1)!;
  guests()[0].ok({ token: "repaired", user: PILOTS.Nova.user, existing: true, guestSecret: "only" });
  await flush();
  accounts().at(-1)!.ok(PILOTS.Nova);
  await started;
  r.ok({});
  await gone;
  assert.deepEqual([api.user, store.has(HELD), store.has(SECRET)], [null, false, false]);
});

await test("app: a native sign-in or sign-out overtakes a waiting login, closing Settings empty or on the same session does not", async () => {
  for (const [from, stored, wins] of [
    ["Alpha", "Nova", "Nova"], ["Alpha", null, undefined], ["Alpha", "Alpha", "Bravo"], [null, null, "Bravo"], [null, "Nova", "Nova"],
  ] as const) {
    const t = await signedInApi(from ?? "Alpha");
    if (!from) {
      const out = t.api.logout();
      reqs.at(-1)!.ok({});
      await out;
    }
    const bravo = await t.enter("Bravo");
    if (stored) store.set(HELD, stored);
    else store.delete(HELD);
    const asked = accounts().length;
    const adopted = t.api.adoptStoredSession();
    accounts()[asked]?.ok(PILOTS[stored!]);
    await adopted;
    await bravo.reply();
    assert.deepEqual(t.held(), [wins, wins], `${from} then ${stored}`);
  }
});

await test("a sign-in here still wins over another tab's, which is not a choice made on this page", async () => {
  const t = await signedInApi("Alpha");
  const bravo = await t.enter("Bravo");
  store.set(HELD, "other");
  await bravo.reply();
  assert.deepEqual(t.held(), ["Bravo", "Bravo"]);
});

// --- an account screen belongs to the sign-in it was opened with ---

/** What changes an account. They stop at the stand-in fetch, like every request here. */
const changes = (): Req[] => reqs.filter((r) => r.method === "PATCH" || r.method === "DELETE" || r.url.endsWith("/logout"));
/** Who takes the pilot's place: somebody else, or another account that now has the same callsign. */
const NEXT: Record<string, any> = { Bravo: BRAVO, "same name": { user: { callsign: "Nova", country: "FR" }, joinedAt: 99, ...DAY } };

const SCREEN_ACTIONS: Record<string, { screen: "profile" | "gold" | "country"; sends: string | null; body?: unknown; goesOn: "menu" | "next" | "stays" }> = {
  Save: { screen: "profile", sends: "PATCH", body: { callsign: "Nova", country: "CA" }, goesOn: "menu" },
  "Set password": { screen: "profile", sends: "PATCH", body: { password: "synthetic" }, goesOn: "stays" },
  "Sign out": { screen: "profile", sends: "POST", goesOn: "menu" },
  "Delete account": { screen: "profile", sends: "DELETE", goesOn: "menu" },
  "Save password & continue": { screen: "gold", sends: "PATCH", body: { password: "synthetic" }, goesOn: "next" },
  Confirm: { screen: "country", sends: "PATCH", body: { country: "CA" }, goesOn: "next" },
  Skip: { screen: "country", sends: null, goesOn: "next" },
};

/** Nova, a guest, on one of their account screens. */
async function novaOn(action: string) {
  const t = twoChoices();
  const { screen } = SCREEN_ACTIONS[action];
  const nova = t.api.guestSignup("Nova", "CA");
  reqs.at(-1)!.ok({ token: "Nova", user: PILOTS.Nova.user, guestSecret: "nova" });
  await flush();
  await t.profile("Nova");
  await nova;
  const seen = { next: 0, menu: 0, back: 0, asked: 0, answer: true };
  t.env.showMenu = () => {
    seen.menu++;
    body.innerHTML = "";
  };
  g.window.confirm = () => (seen.asked++, seen.answer);
  const open = async (): Promise<void> => {
    if (screen === "profile") t.ui.showProfile();
    else if (screen === "country") t.ui.showConfirmCountry(() => void seen.next++);
    else t.ui.showRecoverableUpgrade(() => void seen.next++, () => {
      seen.back++;
      body.innerHTML = "";
    });
    await flush();
    for (const e of body.all()) if (e.tag === "input" && /password/i.test((e as any).placeholder)) e.value = "synthetic";
    for (const e of body.all()) if (e.tag === "select") e.value = "CA";
  };
  /** A sign-in sent now, as a form left open or another tab of the same page would. */
  const send = (who: string) => {
    void t.api.login(NEXT[who].user.callsign, "x").catch(noop);
    const r = reqs.at(-1)!;
    return async (): Promise<void> => {
      r.ok({ token: who, user: NEXT[who].user });
      await flush();
      accounts().filter((a) => bearer(a) === who).at(-1)!.ok(NEXT[who]);
      await flush();
    };
  };
  const held = (who: string): void => assert.deepEqual([t.api.user, t.api.joinedAt, store.get(HELD), t.api.hasPassword], [NEXT[who].user, NEXT[who].joinedAt, who, true]);
  return { ...t, seen, open, send, held };
}

for (const [action, a] of Object.entries(SCREEN_ACTIONS)) {
  const left = (seen: any): void => assert.deepEqual([seen.next, seen.menu, seen.back], a.screen === "gold" ? [0, 0, 1] : [0, 1, 0]);

  await test(`${action}: works for the pilot whose screen it is`, async () => {
    const t = await novaOn(action);
    await t.open();
    await tap(action);
    assert.deepEqual(changes().map((r) => [r.method, bearer(r), r.body]), a.sends ? [[a.sends, "Nova", a.body]] : []);
    if (a.sends === "PATCH") changes()[0].ok({ user: { ...PILOTS.Nova.user, callsign: "Nova" } });
    else changes()[0]?.ok({});
    await flush();
    assert.deepEqual([t.seen.next, t.seen.menu, t.seen.back, t.error() ?? ""], [a.goesOn === "next" ? 1 : 0, a.goesOn === "menu" ? 1 : 0, 0, ""]);
    if (action === "Set password") assert.match(body.text(), /PILOT PROFILE.*Password set\./);
    assert.equal(t.api.signedIn, !["Sign out", "Delete account"].includes(action));
  });

  for (const who of Object.keys(NEXT)) {
    await test(`${action}: ${who} signed in behind the screen, the press changes nothing, asks nothing and leaves`, async () => {
      const t = await novaOn(action);
      const arrive = t.send(who); // sent first, answered once the screen is up
      await t.open();
      await arrive();
      assert.ok(t.ui.isOpen, "nothing moves by itself");
      await tap(action);
      assert.deepEqual([changes().length, t.seen.asked, scores().length], [0, 0, 0]);
      left(t.seen);
      t.held(who);
      // and their own screen works at once
      t.ui.showProfile();
      await flush();
      const name = body.all().find((e) => e.tag === "input")!;
      assert.equal(name.value, NEXT[who].user.callsign);
      await tap("Save");
      assert.deepEqual(changes().map(bearer), [who]);
    });

    if (a.sends) await test(`${action}: ${who} signs in while it waits, so it ends there and their account is untouched`, async () => {
      for (const reply of ["ok", "refused", "offline"]) {
        const t = await novaOn(action);
        await t.open();
        await tap(action);
        await t.send(who)();
        t.held(who);
        const sent = changes();
        assert.deepEqual(sent.map(bearer), ["Nova"]);
        if (reply === "ok") sent[0].ok({ user: { callsign: "Renamed", country: "DE" } });
        else if (reply === "refused") sent[0].ok({ error: "refused" }, 409);
        else sent[0].fail();
        await flush();
        t.held(who);
        assert.equal(t.seen.next, 0);
        if (reply !== "ok" && action !== "Sign out") {
          // the pilot who pressed is told, then the next press only leaves
          assert.match(t.error()!, reply === "refused" ? /^refused$/ : /can't reach/);
          await tap(action);
          assert.deepEqual([changes().length, t.seen.asked], [1, action === "Delete account" ? 1 : 0]);
        }
        left(t.seen);
        t.held(who);
        assert.deepEqual(t.changed, [], "nothing is announced for a pilot who is gone");
      }
    });
  }
}

await test("delete: saying no deletes nothing, also if another pilot is in by the time the question closes", async () => {
  const no = await novaOn("Delete account");
  no.seen.answer = false;
  await no.open();
  await tap("Delete account");
  assert.deepEqual([changes().length, no.seen.asked, no.ui.isOpen], [0, 1, true]);

  const t = await novaOn("Delete account");
  await t.open();
  g.window.confirm = () => {
    t.api.setSession("Bravo", BRAVO.user);
    return true;
  };
  await tap("Delete account");
  assert.deepEqual([changes().length, t.seen.menu, store.get(HELD)], [0, 1, "Bravo"]);
});

await test("profile: a press left over after Sign out only leaves, and a wait that ends signed out stops", async () => {
  const t = await novaOn("Save");
  await t.open();
  await tap("Save");
  await tap("Sign out");
  changes()[0].ok({ user: { callsign: "Renamed", country: "DE" } });
  await flush();
  assert.deepEqual([t.api.user, store.has(HELD), t.seen.menu], [null, false, 1]);
  const again = await novaOn("Save");
  await again.open();
  // Sign out leaves the profile at once (the merged release), so the press left over is the old
  // Delete button's own handler, taken before the sign-out and run after it.
  const stale = button("Delete account");
  assert.ok(stale, `no "Delete account" button in: ${body.text()}`);
  await tap("Sign out");
  assert.equal(button("Delete account"), undefined, "the profile is gone at once");
  stale.on.click[0]({});
  await flush();
  assert.deepEqual([changes().map((r) => r.method), again.seen.asked, again.seen.menu], [["POST"], 0, 1]);
});

await test("secure your account: signing in as somebody else from it still goes on, for them", async () => {
  const t = await novaOn("Save password & continue");
  await t.open();
  const other = body.querySelector("button.legacy-auth-link")!;
  other.on.click[0]({});
  await flush();
  await t.answer(await t.choose("password", "Bravo"), "Bravo");
  await t.profile("Bravo");
  assert.deepEqual([t.seen.next, t.api.user.callsign], [1, "Bravo"]);
});

for (const v2 of [false, true]) {
  await test(`${v2 ? "result v2" : "old layout"}: the country step never hands the guest's score to a pilot who came after it`, async () => {
    for (const press of ["Skip", "Confirm"]) for (const when of ["before", "during"]) {
      if (press === "Skip" && when === "during") continue;
      const t = twoChoices(v2);
      await t.toLogin();
      await t.answer(await t.choose("google", "Bravo"), "Bravo", "ok", true);
      await t.profile("Bravo");
      assert.match(body.text(), /WHERE DO YOU FLY FROM/);
      const alpha = async (): Promise<void> => {
        await t.answer(await t.choose("google", "Alpha"), "Alpha"); // a second popup of the same form
        await t.profile("Alpha");
      };
      if (when === "before") await alpha();
      await tap(press);
      if (when === "during") {
        await alpha();
        changes()[0].ok({ user: BRAVO.user });
        await flush();
      }
      assert.deepEqual([changes().length, scores().length, t.ui.isOpen, t.active()], [when === "during" ? 1 : 0, 0, false, ["Alpha", "Alpha"]], `${press}, ${when}`);
    }
  });
}

// --- the same form sent more than once ---

/** Press the form again as it stands. */
const pressAgain = async (): Promise<void> => {
  body.querySelector("button.primary")!.on.click[0]({});
  await flush();
};
const entries = (): Req[] => reqs.filter((r) => /\/auth\/(login|register|google)$/.test(r.url));

for (const v2 of [false, true]) for (const how of ["password", "register", "google"] as How[]) {
  await test(`${v2 ? "result v2" : "old layout"}: ${how} sent again before its reply or its profile is one request and one score`, async () => {
    const t = twoChoices(v2);
    await t.toLogin();
    const again = async (): Promise<void> => {
      if (how === "google") {
        t.popups.at(-1)!({ credential: "Bravo" });
        await flush();
      } else for (let i = 0; i < 2; i++) await pressAgain();
    };
    const first = await t.choose(how, "Bravo");
    await again();
    assert.ok(![...store.values()].includes("x"), "no password is stored");
    await t.answer(first, "Bravo");
    await again();
    assert.deepEqual([entries().length, accounts().length, scores().length, t.error()], [1, 1, 0, ""]);
    await t.profile("Bravo");
    assert.deepEqual([entries().length, scores().map(bearer), t.active(), t.changed], [1, ["Bravo"], ["Bravo", "Bravo"], ["Bravo"]]);
  });

  await test(`${v2 ? "result v2" : "old layout"}: ${how} can be sent again after a failure`, async () => {
    for (const outcome of ["refused", "offline"] as const) {
      const t = twoChoices(v2);
      await t.toLogin();
      await t.answer(await t.choose(how, "Bravo"), "Bravo", outcome);
      assert.notEqual(t.error(), "");
      if (how === "google") t.popups.at(-1)!({ credential: "Bravo" });
      else await pressAgain();
      await flush();
      assert.deepEqual([entries().length, t.error()], [2, ""]);
      await t.answer(entries()[1], "Bravo");
      await t.profile("Bravo");
      assert.deepEqual([scores().map(bearer), t.active()], [["Bravo"], ["Bravo", "Bravo"]]);
    }
  });
}

await test("one form: a changed callsign, password, country or mode is a new choice, also back to the first one", async () => {
  for (const loading of [false, true]) {
    const t = twoChoices();
    let went = 0;
    t.ui.showAuth(() => went++);
    await t.answer(await t.choose("register", "Alpha"), "Alpha", loading ? "ok" : "offline");
    if (!loading) await t.choose("register", "Alpha");
    const n = entries().length;
    const [callsign, password] = body.all().filter((e) => e.tag === "input");
    const country = body.all().find((e) => e.tag === "select")!;
    country.value = "FR";
    await pressAgain();
    assert.deepEqual([entries().length, entries().at(-1)!.body.country], [n + 1, "FR"]);
    password.value = "y";
    await pressAgain();
    callsign.value = "Nova";
    await pressAgain();
    await pressAgain();
    assert.deepEqual(entries().slice(n + 1).map((r) => [r.body.callsign, r.body.password]), [["Alpha", "y"], ["Nova", "y"]]);
    callsign.value = "Alpha";
    await pressAgain(); // Alpha again after Nova is the latest choice, not a second tap
    assert.equal(entries().length, n + 4);
    const last = await t.choose("password", "Alpha");
    assert.equal(entries().length, n + 5);
    for (const r of entries().slice(n, -1)) await t.answer(r, "Nova", "refused");
    assert.deepEqual([t.error(), went], ["", 0]);
    await t.answer(last, "Alpha");
    await t.profile("Alpha");
    assert.deepEqual([went, t.active()], [1, ["Alpha", "Alpha"]]);
  }
});

await test("one form: the same press counts again once another choice was made elsewhere on the page", async () => {
  const t = twoChoices();
  t.ui.showAuth(noop);
  const first = await t.choose("password", "Bravo");
  void t.api.logout();
  await pressAgain();
  assert.equal(entries().length, 2);
  await t.answer(first, "Alpha");
  assert.deepEqual(t.active(), [undefined, undefined]);
  await t.answer(entries()[1], "Bravo");
  await t.profile("Bravo");
  assert.deepEqual(t.active(), ["Bravo", "Bravo"]);
});

// --- an older guest whose secret the startup load asks for ---

/** Nova, a guest from before secrets, at startup with the repair sent. */
async function repairing() {
  const t = twoChoices();
  store.set(HELD, "Nova");
  const api = (t.env.api = t.ui.api = new Api());
  const started = api.init();
  reqs.at(-1)!.ok({ googleClientId: "" });
  await flush();
  reqs.at(-1)!.ok(PILOTS.Nova);
  await flush();
  const repair = guests()[0];
  assert.equal(bearer(repair), "Nova");
  const reply = async (over: object = {}): Promise<void> => {
    repair.ok({ token: "repaired", user: PILOTS.Nova.user, existing: true, guestSecret: "only", ...over });
    await flush();
    accounts().filter((r) => bearer(r) === "repaired").at(-1)?.ok(PILOTS.Nova);
    await started;
  };
  return { ...t, api, reply };
}

await test("guest repair: after sign-out it signs nobody in, but keeps the only way back", async () => {
  const t = await repairing();
  void t.api.logout();
  await t.reply();
  assert.deepEqual([t.api.user, t.api.holdsSession, store.has(HELD), store.get(SECRET)], [null, false, false, "only"]);
  const back = t.api.guestSignup("Nova", "CA");
  assert.equal(reqs.at(-1)!.body.guestSecret, "only");
  reqs.at(-1)!.ok({ token: "back", user: PILOTS.Nova.user, existing: true });
  await flush();
  accounts().at(-1)!.ok(PILOTS.Nova);
  assert.equal(await back, true);
});

await test("guest repair: a late one never replaces a newer guest's secret, nor the pilot signed in since", async () => {
  const t = await repairing();
  void t.api.logout();
  const signup = t.api.guestSignup("Alpha", "CA");
  guests().at(-1)!.ok({ token: "Alpha", user: ALPHA.user, guestSecret: "newer" });
  await flush();
  accounts().at(-1)!.ok({ ...ALPHA, guest: true });
  await signup;
  await t.reply();
  assert.deepEqual([t.api.user.callsign, store.get(HELD), store.get(SECRET)], ["Alpha", "Alpha", "newer"]);

  const u = await repairing();
  const login = u.api.login("Bravo", "x");
  reqs.at(-1)!.ok({ token: "Bravo", user: BRAVO.user });
  await flush();
  accounts().at(-1)!.ok(BRAVO);
  await login;
  await u.reply();
  assert.deepEqual([u.api.user.callsign, store.get(HELD), store.get(SECRET), u.api.isGuest], ["Bravo", "Bravo", "only", false]);
});

await test("guest repair: nothing is kept for a deleted guest, nor for an account it was not asked for", async () => {
  const t = await repairing();
  const gone = t.api.deleteAccount();
  reqs.at(-1)!.ok({});
  await gone;
  await t.reply();
  assert.deepEqual([t.api.user, store.has(HELD), store.has(SECRET)], [null, false, false]);

  for (const out of [false, true]) {
    const u = await repairing();
    if (out) void u.api.logout();
    // the repair only reopens an existing guest, so this reply is unexpected: a new account is never adopted
    await u.reply({ existing: false });
    assert.deepEqual([store.get(HELD), store.has(SECRET)], [out ? undefined : "Nova", false]);
  }
});

await test("guest repair: the profile open meanwhile is still the same pilot's", async () => {
  for (const when of ["before", "during"]) {
    const t = await repairing();
    t.ui.showProfile();
    await flush();
    if (when === "before") await t.reply();
    body.all().find((e) => e.tag === "input")!.value = "Supernova";
    await tap("Save");
    if (when === "during") await t.reply();
    assert.deepEqual(changes().map(bearer), [when === "before" ? "repaired" : "Nova"]);
    changes()[0].ok({ user: { callsign: "Supernova", country: "CA" } });
    await flush();
    assert.deepEqual([t.api.user.callsign, t.ui.isOpen, store.get(SECRET), t.changed], ["Supernova", false, "only", ["Supernova"]]);
  }
});

/** Nova's startup up to the profile reply. `other` is what another tab leaves in the shared session: a pilot, Nova renewed, or none. */
async function repairTab(when: "profile" | "reply", other: string | undefined) {
  boot();
  store.set(HELD, "Nova");
  const api = new Api();
  const started = api.init();
  reqs.at(-1)!.ok({ googleClientId: "" });
  await flush();
  const act = (): unknown => (other ? store.set(HELD, other) : store.delete(HELD));
  if (when === "profile") act();
  reqs.at(-1)!.ok(PILOTS.Nova);
  await flush();
  return { api, started, act };
}

// another tab's choice in shared storage: before the profile reply, and while the repair is waiting
const TABS = [["Bravo", "another pilot"], ["Nova-renewed", "Nova renewed"], [undefined, "signed out"]] as const;

await test("guest repair: another tab's sign-in, renewal or sign-out before the profile reply sends none", async () => {
  for (const [other, what] of TABS) {
    const t = await repairTab("profile", other);
    const sent = guests().length;
    for (const r of guests()) r.ok({ token: "repaired", user: PILOTS.Nova.user, existing: true, guestSecret: "only" }); // none due
    await flush();
    for (const r of accounts().filter((r) => bearer(r) === "repaired")) r.ok(PILOTS.Nova);
    await t.started;
    assert.deepEqual([sent, store.get(HELD), store.has(SECRET)], [0, other, false], what);
  }
});

await test("guest repair: it asks only to reopen Nova, and another tab's choice meanwhile outlives its reply", async () => {
  for (const [other, what] of [...TABS, ["Nova", "nobody"]] as const) {
    const t = await repairTab("reply", other);
    const [repair] = guests();
    assert.deepEqual([guests().length, bearer(repair), repair.body], [1, "Nova", { reopenCallsign: "Nova", country: "CA" }], what);
    t.act();
    repair.ok({ token: "repaired", user: PILOTS.Nova.user, existing: true, guestSecret: "only" });
    await flush();
    accounts().filter((r) => bearer(r) === "repaired").at(-1)?.ok(PILOTS.Nova);
    await t.started;
    // only the first key, into a slot still empty; the session is the newer tab's, or the renewal when nobody acted
    const held = other === "Nova" ? "repaired" : other;
    assert.deepEqual([store.get(HELD), store.get(SECRET), t.api.sessionReplaced], [held, "only", other !== "Nova"], what);
  }
});

// --- a score waiting for its sign-in: Fly again, a session put in its place, and a result already left ---

/** The launch path over a result, up to the warp. `flights` counts the launches that got there. */
function withLaunch(t: { env: Env; also: (names: string[]) => Calls }, v2: boolean) {
  const { env } = t;
  const seen = { flights: 0, toasts: [] as string[] };
  const launch = t.also(["beginLaunch", "doLaunch", "clearedToLaunch", "dailyLaunchBlocked", "launchWithFlags"]);
  Object.assign(env, {
    state: "gameover", clientFlagsSnapshot: () => ({ result: { resultV2: v2 }, funnel: null }),
    pendingDaily: true, pendingTraining: false, pendingFirstFlight: false, pendingUnranked: false, briefingOpen: false,
    briefing: { shouldShow: () => false }, buildBriefingContext: noop, refreshPreviewActive: noop, ensureSessionRecording: noop, flagsNeedWait: () => false,
    doLaunchAfterBriefing: () => (seen.flights++, (env.state = "launching")),
    showMenu: () => {
      body.innerHTML = "";
      body.appendChild(Object.assign(new El(), { className: "daily-lobby" }));
    },
    quitToMenu: () => (Object.assign(env, { finishedRun: null, state: "menu" }), env.showMenu()),
  });
  Object.assign(env.ui, { toast: (m: string) => seen.toasts.push(m), hideToast: noop });
  Object.assign(env.ui.cb, { onRestart: () => launch.doLaunch(true), onQuitToMenu: () => env.quitToMenu() });
  const flyAgain = async (): Promise<void> => {
    const b = body.all().find((e) => e.on.click && /^fly again/i.test(e.text()));
    assert.ok(b && !b.disabled, `no Fly again in: ${body.text()}`);
    b.on.click[0]({});
    await flush();
  };
  return { seen, launch, flyAgain };
}

/** Native Settings closes with this session. Its account is still loading. */
async function settingsWith(t: { send: (name: string, ...l: (string | null)[]) => Promise<void> }, token: string | null): Promise<void> {
  await t.send("pushSession", token, null);
  g.window.dispatchEvent(new Event("shellSettingsClosed"));
  await flush();
}

/** A guest's result in the app, with "Already a pilot? Sign in" pressed. */
async function shellGuest(v2: boolean) {
  const t = await shellCalendar();
  await t.send("pushSession", null, null);
  Object.assign(t.env, { isShellHost: () => true, exports: 0, exportNativeSession: () => t.env.exports++ });
  const l = withLaunch(t, v2);
  t.call.showGameOverUi();
  const asked = accounts().length;
  await tap("Already a pilot? Sign in");
  assert.equal(t.posts.at(-1).type, "openSettings");
  /** The account requests since, not answered yet. */
  const done = new Set<Req>(accounts().slice(0, asked));
  const open = (token?: string): Req[] => accounts().filter((r) => !done.has(r) && (!token || bearer(r) === token));
  /** Answer them, by default all with their own session's pilot. Null: the connection is lost. */
  const account = async (me: any, token?: string, last = false): Promise<void> => {
    const r = last ? open(token).at(-1) : open(token)[0];
    assert.ok(r, "an account was asked for");
    done.add(r);
    if (me) r.ok(me);
    else r.fail();
    await flush();
  };
  return { ...t, ...l, open, account };
}
/** Run `fn` with the 8 s limit of an account check in the test's hands. */
async function withLimit(fn: (expire: () => Promise<void>) => Promise<void>): Promise<void> {
  const real = g.setTimeout;
  const timers: (() => void)[] = [];
  g.setTimeout = (f: () => void, ms: number) => (ms === 8000 ? timers.push(f) : real(f, ms));
  try {
    await fn(async () => {
      timers.splice(0).forEach((f) => f());
      await flush();
    });
  } finally {
    g.setTimeout = real;
  }
}

for (const v2 of [false, true]) {
  const tag = v2 ? "result v2" : "old layout";

  await test(`${tag}: Fly again while the sign-in's account loads files the score once and flies nothing; the next press flies`, async () => {
    for (const late of [false, true]) for (const presses of [1, 3]) {
      const t = await shellGuest(v2);
      const used = save.loadDailyAttempts().used;
      await settingsWith(t, "b");
      for (let i = 0; i < presses; i++) await t.flyAgain();
      t.launch.beginLaunch(true, "classic", false, true); // Fly unranked waits too
      await flush();
      assert.deepEqual([t.open("b").length, t.seen.flights, scores().length, t.env.launchCheck], [2, 0, 0, null], "one check, however often it is pressed");
      assert.ok(input() && button("Already a pilot? Sign in"), "the result keeps its controls");
      await t.account(BRAVO, "b", late);
      assert.deepEqual(scores().map(bearer), ["b"]);
      await t.account(BRAVO, "b");
      assert.deepEqual([scores().length, t.seen.flights, t.env.state], [1, 0, "gameover"], "once, and nothing flies by itself");
      assert.equal(save.loadDailyAttempts().used, used, "no extra attempt");
      scores()[0].ok(SAVED);
      await flush();
      assert.match(line(), /#3.*Bravo/);
      await t.flyAgain();
      assert.deepEqual([t.seen.flights, scores().length], [1, 1]);
    }
  });

  await test(`${tag}: once the score is on its way Fly again does not wait for the reply`, async () => {
    const t = await shellGuest(v2);
    await settingsWith(t, "b");
    await t.account(BRAVO);
    assert.equal(scores().length, 1);
    await t.flyAgain();
    assert.equal(t.seen.flights, 1);
    scores()[0].ok(SAVED);
    await flush();
    assert.equal(scores().length, 1);
  });

  await test(`${tag}: an account that cannot be loaded offers Try again, and Fly again still puts the score first`, async () => {
    for (const how of ["Try again", "Fly again"]) {
      const t = await shellGuest(v2);
      await settingsWith(t, "b");
      await t.flyAgain();
      while (t.open().length) await t.account(null);
      assert.match(line(), /Couldn't check which pilot is signed in/);
      await t.flyAgain(); // the launch gates ask, and still do not know
      assert.deepEqual(t.open().length, 1);
      await t.account(null);
      assert.deepEqual([t.seen.flights, scores().length], [0, 0]);
      assert.match(t.seen.toasts.at(-1)!, /^Can't reach patrol command/);
      if (how === "Try again") await tap(how);
      else await t.flyAgain();
      await t.account(BRAVO);
      assert.deepEqual([scores().map(bearer), t.seen.flights, t.open().length], [["b"], 0, 0], how);
      scores()[0].ok({}, 500);
      await flush();
      assert.ok(button("Retry"), "a failed save keeps its own button");
      await tap("Retry");
      assert.deepEqual(scores()[1].body, scores()[0].body, "the same frozen run");
      await t.flyAgain();
      assert.equal(t.seen.flights, 1);
    }
  });

  await test(`${tag}: a connection that hangs holds nobody: Back works, and the check ends`, async () => {
    await withLimit(async (expire) => {
      const t = await shellGuest(v2);
      await settingsWith(t, "b");
      await t.flyAgain();
      await expire();
      assert.match(line(), /Scoring/);
      await t.flyAgain();
      assert.equal(t.seen.flights, 0);
      await expire();
      assert.match(line(), /Couldn't check which pilot is signed in/);
      // a launch that needs no account is not held any more
      t.env.pendingDaily = false;
      await t.flyAgain();
      assert.equal(t.seen.flights, 1);
      for (const r of t.open()) r.ok(BRAVO);
      await flush();
      assert.equal(scores().length, 0, "late answers send nothing under the next flight");

      const left = await shellGuest(v2);
      await settingsWith(left, "b");
      await left.flyAgain();
      left.env.ui.cb.onQuitToMenu();
      const lobby = body.children[0];
      for (const r of left.open()) r.ok(BRAVO);
      await expire();
      assert.deepEqual([left.env.state, scores().length, left.seen.flights, left.env.api.user.callsign], ["menu", 0, 0, "Bravo"]);
      assert.ok(left.env.ui.lobbyInFront() && lobby, "the lobby stays, with the new sign-in");
      left.launch.doLaunch();
      assert.equal(left.seen.flights, 1, "and flies");
    });
  });

  await test(`${tag}: Fly again while a named pilot's sign-in loads files their own score, and nobody else's`, async () => {
    for (const me of [ALPHA, BRAVO]) {
      const r = await shellResult(v2);
      const l = withLaunch(r, v2);
      await r.refuse();
      await r.send("expireSession", "a");
      await tap("Sign back in");
      await settingsWith(r, "n");
      await l.flyAgain();
      for (const q of accounts().filter((q) => bearer(q) === "n")) {
        q.ok(me);
        await flush();
      }
      assert.equal(l.seen.flights, 0);
      if (me === ALPHA) assert.deepEqual(scores().map(bearer), ["a", "n"]);
      else {
        assert.equal(scores().length, 1);
        assert.match(line(), /Alpha flew this run and you are signed in as Bravo/);
        assert.ok(button("Switch pilot"));
      }
      await l.flyAgain();
      assert.equal(l.seen.flights, 1);
    }
  });

  await test(`${tag}: a session put in place of the one that was to save the score gets nothing until it is asked for`, async () => {
    for (const me of [BRAVO, { ...ALPHA, joinedAt: 2 }, ALPHA]) for (const last of [false, true]) for (const pressed of [false, true]) {
      const t = await shellGuest(v2);
      await settingsWith(t, "a");
      if (pressed) await t.flyAgain();
      await settingsWith(t, "b");
      for (const token of last ? ["b", "a"] : ["a", "b"]) while (t.open(token).length) await t.account(token === "a" ? ALPHA : me, token);
      assert.deepEqual([scores().length, t.seen.flights, t.env.pendingNativeAuth], [0, 0, null]);
      assert.equal(t.env.api.joinedAt, me.joinedAt);
      await tap("Already a pilot? Sign in");
      await settingsWith(t, "b");
      await t.account(me, "b");
      assert.deepEqual(scores().map(bearer), ["b"], "asked for now");
    }
  });

  await test(`${tag}: nor does it while the result asks for the account again, or after that has failed`, async () => {
    for (const when of ["asking", "failed"]) {
      const t = await shellGuest(v2);
      await settingsWith(t, "a");
      await t.account(null);
      assert.match(line(), /Scoring/);
      if (when === "failed") await t.account(null);
      await settingsWith(t, "b");
      await t.account(BRAVO, "b");
      if (when === "failed") await tap("Try again");
      else await t.account(ALPHA, "a");
      assert.equal(scores().length, 0, when);
      assert.match(line(), /Score not saved\. The pilot changed/);
      await tap("Switch pilot");
      await settingsWith(t, "b");
      await t.account(BRAVO, "b");
      assert.deepEqual(scores().map(bearer), ["b"], when);
    }
  });

  await test(`${tag}: the same session sent again still saves once, and so does the same pilot's newer one for their own run`, async () => {
    const t = await shellGuest(v2);
    await settingsWith(t, "b");
    await settingsWith(t, "b");
    while (t.open().length) await t.account(BRAVO);
    assert.deepEqual(scores().map(bearer), ["b"]);

    for (const last of [false, true]) {
      const r = await shellResult(v2);
      await r.refuse();
      await r.send("expireSession", "a");
      await tap("Sign back in");
      await settingsWith(r, "n");
      await settingsWith(r, "m");
      const asked = accounts().slice(-2);
      for (const q of last ? asked.reverse() : asked) {
        q.ok(ALPHA);
        await flush();
      }
      for (const q of accounts().filter((q) => bearer(q) === "m")) q.ok(ALPHA);
      await flush();
      assert.deepEqual(scores().map(bearer), ["a", "m"], String(last));
    }
  });

  await test(`${tag}: a sign-in refused or expired before its account loads leaves a guest who can save or fly`, async () => {
    for (const how of ["refused", "expired"]) for (const then of ["save", "fly"]) {
      const t = await shellGuest(v2);
      await settingsWith(t, "a");
      const request = t.open()[0];
      if (how === "expired") await t.send("expireSession", "a");
      request.ok(how === "refused" ? { error: "not signed in" } : ALPHA, how === "refused" ? 401 : 200);
      await flush();
      assert.ok(input() && scores().length === 0, how);
      if (then === "fly") {
        await t.flyAgain();
        assert.equal(t.seen.flights, 1);
        continue;
      }
      input()!.value = "Nova";
      await tap("Save score");
      guests().at(-1)!.ok({ token: "g", user: PILOTS.Nova.user, guestSecret: "s" });
      await flush();
      accounts().at(-1)!.ok(PILOTS.Nova);
      await flush();
      assert.deepEqual(scores().map(bearer), ["g"], how);
    }
  });

  await test(`${tag}: Settings closed without signing in leaves Fly again alone, and signing in drops a launch still waiting`, async () => {
    const t = await shellGuest(v2);
    await settingsWith(t, null);
    await t.flyAgain();
    assert.equal(t.seen.flights, 1);

    const u = await shellCalendar();
    await u.send("pushSession", null, null);
    u.env.isShellHost = () => true;
    u.env.exportNativeSession = noop;
    const l = withLaunch(u, v2);
    let rows = noop;
    Object.assign(u.env, { flagsNeedWait: () => true, flagsReady: () => new Promise<void>((r) => (rows = r)) });
    u.call.showGameOverUi();
    await l.flyAgain();
    await tap("Already a pilot? Sign in");
    u.env.flagsNeedWait = () => false;
    rows();
    await flush();
    assert.equal(l.seen.flights, 0, "nothing takes off under Settings");
    await settingsWith(u, "b");
    accounts().at(-1)!.ok(BRAVO);
    await flush();
    assert.deepEqual(scores().map(bearer), ["b"]);
  });

  await test(`${tag}: a guest reopened after the result was left changes nothing on screen, whatever the answer`, async () => {
    for (const where of ["lobby", "pilot record", "briefing"]) for (const reply of ["ok", "profile lost", "refused", "offline"])
      for (const when of ["before", "credentials", "Try again"]) {
        const name = [where, reply, when].join(", ");
        const t = twoChoices(v2);
        const l = withLaunch(t, v2);
        const nova = t.api.guestSignup("Nova", "CA");
        reqs.at(-1)!.ok({ token: "old", user: PILOTS.Nova.user, guestSecret: "s" });
        await flush();
        accounts().at(-1)!.ok(PILOTS.Nova);
        await nova;
        t.call.showGameOverUi();
        scores()[0].ok({ error: "not signed in" }, 401);
        await flush();
        await tap("Sign back in");
        if (when === "Try again") {
          guests().at(-1)!.fail();
          await flush();
          await tap("Try again");
        }
        const reopen = guests().at(-1)!;
        const leave = (): void => {
          const held = {};
          if (where === "lobby") t.env.showMenu();
          else if (where === "pilot record") t.ui.showPilot("Ace", noop);
          else {
            t.env.showMenu();
            body.appendChild(Object.assign(new El(), { className: "briefing" }));
            Object.assign(t.env, { briefingOpen: true, launchCheck: held });
          }
        };
        const signsIn = reply === "ok" || reply === "profile lost";
        if (when !== "credentials") leave();
        else if (!signsIn) continue;
        if (signsIn) reopen.ok({ token: "new", user: PILOTS.Nova.user, existing: true });
        else if (reply === "refused") reopen.ok({ error: "registered" }, 409);
        else reopen.fail();
        if (when === "credentials") {
          await flush();
          leave();
        }
        const [front, held] = [body.children.slice(), t.env.launchCheck];
        await flush();
        for (const r of accounts().filter((r) => bearer(r) === "new")) {
          if (reply === "ok") r.ok(PILOTS.Nova);
          else r.fail();
          await flush();
        }
        assert.deepEqual(body.children, front, name);
        assert.ok(t.env.launchCheck === held && t.env.state === "gameover", name);
        assert.deepEqual([scores().length, l.seen.flights, store.get(HELD)], [1, 0, signsIn ? "new" : "old"], name);
      }
  });

  await test(`${tag}: a guest name that now needs a login opens none over a popup, and the button still does`, async () => {
    const t = twoChoices(v2);
    const nova = t.api.guestSignup("Nova", "CA");
    reqs.at(-1)!.ok({ token: "old", user: PILOTS.Nova.user, guestSecret: "s" });
    await flush();
    accounts().at(-1)!.ok(PILOTS.Nova);
    await nova;
    t.call.showGameOverUi();
    scores()[0].ok({}, 401);
    await flush();
    await tap("Sign back in");
    const popup = body.appendChild(new El());
    guests().at(-1)!.ok({ error: "registered" }, 409);
    await flush();
    assert.ok(body.children.at(-1) === popup && !t.ui.isOpen);
    body.children.pop();
    await tap("Sign back in");
    guests().at(-1)!.ok({ error: "registered" }, 409);
    await flush();
    assert.ok(t.ui.isOpen);
    await t.answer(await t.choose("password", "Nova"), "Nova");
    await t.profile("Nova");
    assert.deepEqual(scores().map(bearer), ["old", "Nova"]);
    assert.deepEqual(scores()[1].body, scores()[0].body, "the same frozen run, on the same result");
  });

  await test(`${tag}: the old session's expiry during a reopen does not stop it, a newer sign-in does`, async () => {
    for (const when of ["before", "credentials", "newer"]) {
      const { env, send, refuse } = await shellResult(v2, true);
      store.set(SECRET, "s");
      await refuse();
      await tap("Sign back in");
      const reopen = guests().at(-1)!;
      if (when === "before") await send("expireSession", "a");
      if (when === "newer") {
        await settingsWith({ send }, "b");
        accounts().at(-1)!.ok(BRAVO);
        await flush();
      }
      reopen.ok({ token: "g", user: ALPHA.user, existing: true });
      await flush();
      if (when === "credentials") await send("expireSession", "a");
      if (when !== "newer") accounts().at(-1)!.ok({ ...ALPHA, guest: true });
      await flush();
      assert.deepEqual(scores().map(bearer), when === "newer" ? ["a"] : ["a", "g"], when);
      assert.deepEqual([env.api.user.callsign, store.get(HELD)], when === "newer" ? ["Bravo", "b"] : ["Alpha", "g"], when);
      await send("expireSession", "a");
      assert.equal(store.get(HELD), when === "newer" ? "b" : "g", "a later notice about the old token changes nothing");
    }
  });
}

await test("number: only the confirmed flight's own best takes its number, and no count goes down", async () => {
  const flight = (attempt: number, score = 500) => ({ score, time: 30, maxMultiplier: 1, rank: null, attempt });
  const known = { date: TODAY, used: 2, best: flight(2) };
  const day = (used: number, best: any) => ({ date: TODAY, used, best });
  const after = (d: any, was?: number) => {
    const next = save.withKnownDay(d, known, was);
    return [next.used, next.best?.score, next.best?.attempt];
  };
  assert.deepEqual(after(day(1, flight(1)), 1), [2, 500, 2]);
  assert.deepEqual(after(day(3, flight(3)), 1), [3, 500, 3], "a later flight with the same numbers");
  assert.deepEqual(after(day(3, flight(1, 700)), 1), [3, 700, 1], "a better one");
  assert.deepEqual(after(day(1, flight(1))), [2, 500, 1], "nothing confirmed, nothing renumbered");
});

await test("guest reopen: a sign-out pressed while it waits still wins", async () => {
  const t = await signedInApi("Alpha");
  const reopen = t.api.guestSignup("Alpha", "CA", "reopen").catch((e: any) => e.code);
  const request = reqs.at(-1)!;
  const out = t.api.logout();
  reqs.at(-1)!.ok({});
  await out;
  request.ok({ token: "g", user: ALPHA.user, existing: true });
  assert.equal(await reopen, "PILOT_CHANGED");
  assert.deepEqual(t.held(), [undefined, undefined]);
});

if (!process.exitCode) console.log("\nAll result-board checks passed.");
