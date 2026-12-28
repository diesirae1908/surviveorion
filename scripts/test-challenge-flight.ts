/**
 * A flight keeps the challenge opponent it launched against, and a pilot never plays
 * against their own link.
 *
 * Offline. Lifts the real functions out of main.ts (it boots the game on import, see
 * test-archive-isolation.ts) and runs them over the real challenge.ts, Ui, Api, flags,
 * save.ts and share text. Only fetch, the DOM, drawing and the game loop are stand-ins.
 * Run: npx tsx scripts/test-challenge-flight.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { transformWithOxc } from "vite";

const g = globalThis as any;
const storage = (): any => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k), clear: () => m.clear(),
  };
};
g.localStorage = storage();
g.sessionStorage = storage();

const RealDate = Date;
const NOON = RealDate.parse("2026-12-18T20:00:00Z");
const NEXT_DAY = RealDate.parse("2026-12-19T08:00:05Z"); // 12:00:05 AM Pacific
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

// --- minimal DOM: ids, classes, children ---
class El {
  id = "";
  className = "";
  #text = "";
  #html = "";
  value = "";
  hidden = false;
  disabled = false;
  style: any = { setProperty() {} };
  dataset: any = {};
  children: El[] = [];
  parent: El | null = null;
  on: Record<string, ((e: any) => void)[]> = {};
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
  remove(): void {
    if (this.parent) this.parent.children = this.parent.children.filter((x) => x !== this);
    this.parent = null;
  }
  replaceWith(next: El): void {
    const p = this.parent!;
    p.children = p.children.map((x) => (x === this ? next : x));
    next.parent = p;
    this.parent = null;
  }
  insertAdjacentElement(): void {}
  setAttribute(): void {}
  getContext(): null {
    return null;
  }
  addEventListener(t: string, f: (e: any) => void): void {
    (this.on[t] ??= []).push(f);
  }
  focus(): void {}
  all(): El[] {
    return this.children.flatMap((c) => [c, ...c.all()]);
  }
  /** The last part of the selector is enough for what the result screen asks. */
  matches(sel: string): boolean {
    return (sel.split(" ").at(-1)!.match(/[#.]?[\w-]+/g) ?? []).every((t) =>
      t[0] === "#" ? this.id === t.slice(1) : t[0] === "." ? this.classList.contains(t.slice(1)) : this.tag === t,
    );
  }
  querySelector(sel: string): El | null {
    return this.all().find((e) => e.matches(sel)) ?? null;
  }
  querySelectorAll(sel: string): El[] {
    return this.all().filter((e) => e.matches(sel));
  }
}
const body = new El("body");
g.document = {
  body, activeElement: null, hidden: false, documentElement: new El("html"),
  createElement: (t: string) => new El(t), createElementNS: (_: string, t: string) => new El(t),
  createTextNode: () => new El("text"), addEventListener() {},
  getElementById: (id: string) => body.querySelector(`#${id}`), querySelector: (s: string) => body.querySelector(s),
};
g.window = { innerWidth: 390, innerHeight: 800, addEventListener() {}, matchMedia: () => ({ matches: false }), location: { search: "", hostname: "x" } };
g.requestAnimationFrame = () => 0;
g.cancelAnimationFrame = () => {};

// --- fetch: every request waits until the test answers it ---
interface Req {
  method: string;
  url: string;
  token: string | null;
  body: any;
  ok: (data: unknown, status?: number) => void;
  fail: () => void;
}
let reqs: Req[] = [];
g.fetch = (url: string, init: any) =>
  new Promise((res, rej) =>
    reqs.push({
      method: init.method, url, token: init.headers?.Authorization?.slice(7) ?? null,
      body: init.body ? JSON.parse(init.body) : undefined,
      ok: (data, status = 200) => res({ ok: status < 400, status, json: async () => data }),
      fail: () => rej(new TypeError("offline")),
    }),
  );
const flush = async (): Promise<void> => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};

const save = await import("../src/save");
const medals = await import("../src/medals");
const goal = await import("../src/gameOverGoal");
const challenge = await import("../src/challenge");
const flags = await import("../src/flags");
const { patrolDateStr } = await import("../src/patrolDate");
const { buildShareText, dailyNumber } = await import("../src/share");
const nickname = await import("../src/nickname");
const { Api, ApiError, COUNT_UNKNOWN, sameSignIn } = await import("../src/api");
const { Ui, deriveGameOverRank } = await import("../src/ui");

const ROOT = path.resolve(new URL(".", import.meta.url).pathname, "..");
const main = await transformWithOxc(fs.readFileSync(path.join(ROOT, "src/main.ts"), "utf8"), "main.ts");
const LIFTED = [
  "archivePatrolDate", "isArchiveRun", "currentPatrolDateStr", "datedBoard", "rivalsOn", "readCombinedDaily",
  "comparesWithToday", "refreshResultBoard", "showGameOverUi", "currentPilot", "launchPilot", "flightPilot", "ownsDay", "pilotStillOn", "renderRankResult", "submitRun", "shareCurrent", "startRun", "showMenu",
  "challengeParams", "challengeAllowed", "challengeViewer", "ownsChallenge", "activeChallengeTarget", "runChallengeOpponent",
  "fireChallengeEvent", "readChallenge", "loadChallengeTarget", "repaintChallenge", "refreshChallengeTarget", "recheckChallengeViewer",
  "currentChallengeBanner", "challengeResultFor", "currentChallengeMint", "prefetchChallengeMint", "challengeShareExtras", "challengeSendBackCode", "noteChallengeShared",
  "knownPilot", "pilotOwner", "fitsPilot", "holdsDay", "pilotDay", "rankedAttemptsLeft", "flightDay", "keepPageDay", "earlyFlights", "catchUpDays",
  "refreshLobby", "dropCappedRun", "moveGuestLaunches",
  // the merged menu, briefing and preview steps behind them (real code, over the state in boot())
  "openMenu", "syncLobbyPilot", "readLobby", "readLobbyForNewPilot", "briefingOutdated", "previewChoiceOver", "settleBriefed", "mutatorIds",
];
const lifted = LIFTED.map((name) => {
  const fn = main.code.match(new RegExp(`^(?:async )?function ${name}\\([\\s\\S]*?^}`, "m"));
  if (!fn) throw new Error(`main.ts no longer has ${name}()`);
  return fn[0];
});
const authHook = main.code.match(/new CommunityUi\([^]*?showMenu, (\(\) => \{[^]*?^\})\);/m);
assert.ok(authHook, "main.ts still passes onAuthChange to CommunityUi");
const js = `${lifted.join("\n").replaceAll("import.meta.env.DEV", "false")}\nconst onAuthChange = ${authHook[1]};`;

const noop = (): void => {};
const quiet = (): any => new Proxy({}, { get: () => noop });
type Env = Record<string, any>;
type Tab = { env: Env; call: Record<string, (...a: any[]) => any> };

const CODE = "ALPHA01";
const OWN_URL = "https://surviveorion.com/c/BRAV001";
const PARAMS = { mint: true, lobbyBanner: true, paceTarget: true, resultLine: true, challengeBack: true, ogMeta: true };
function switchRow(enabled: boolean, params = {}): void {
  flags.setRemoteFeatures({
    schema: 1, today: TODAY,
    flags: { "ui.challenge": { kind: "client", versions: [{ id: 1, from: "2026-12-01", enabled, params: { ...PARAMS, ...params }, hash: "h" }] } },
  });
}

/** A fresh tab that arrived on Alpha's link. */
function boot(over: Env = {}, v2 = false): Tab {
  body.innerHTML = "";
  reqs = [];
  g.localStorage.clear();
  g.sessionStorage.clear();
  clock = NOON;
  flags.resetFlagsForTest();
  switchRow(true);
  save.bumpRunCount();
  challenge.storeChallengeContext(g.sessionStorage, CODE);
  const ui: any = Object.create(Ui.prototype);
  Object.assign(ui, { root: body, pauseBtn: new El("button"), overlays: [], challengeBanner: null, clear: () => (body.innerHTML = ""), hideAll: () => (body.innerHTML = "") });
  ui.cb = { onShare: () => call.shareCurrent("square"), onRestart: noop, onQuitToMenu: noop };
  // the lobby around the banner is not under test: the banner element itself is the real one
  ui.showDailyLobby = () => {
    body.innerHTML = "";
    const banner = ui.challengeBannerEl();
    if (banner) body.appendChild(banner);
  };
  const newWorld = (): any => ({
    score: 0, time: 0, kills: 0, grazes: 0, maxMultiplier: 1, scoreKills: 0, scoreSurvival: 0, scoreBonuses: 0,
    overdrive: { hotCount: 0, fires: 0 }, rules: { preview: false, overdrive: null }, shipTrack: [], clipArena: { w: 1, h: 1 }, deathCause: null,
  });
  const api = new Api();
  api.online = true;
  const env: Env = {
    ...save, ...medals, ...goal, ...challenge, patrolDateStr, dailyNumber, deriveGameOverRank, ApiError, COUNT_UNKNOWN, sameSignIn,
    sanitizeCallsignForDisplay: nickname.sanitizeCallsignForDisplay, sanitizePinnedRow: nickname.sanitizePinnedRow,
    clientFlagsSnapshot: () => ({ ...flags.clientFlagsSnapshot({}), result: { resultV2: v2 } }), shouldSubmit: flags.shouldSubmit,
    sessionStorage: g.sessionStorage, localStorage: g.localStorage, ui, api,
    DAILY_ONLY: true, IS_NATIVE_PLAY: false, PHONE_LANDING: false, NATIVE_ARCHIVE: false, NATIVE_PATROL_DATE: null, webArchiveDate: null,
    PREVIEW_ACTIVE: false, PREVIEW_REHEARSAL_DATE: null, PREVIEW_FLAGS: {}, isAppBinary: () => false, isShellHost: () => false, shellState: { on: false },
    // state main.ts keeps at module level
    challengeTarget: null, runChallengeTarget: null, challengeAnswer: { viewer: null, seq: 0 }, challengeReadSeq: 0, challengeRecheck: null,
    mintRecord: null, MINT_HOLD_MAX_MS: 3000, MIN_FILED_SECONDS: 3, guestClaim: null, timers: [] as (() => void)[], setTimeout: (f: () => void, ms: number) => { if (ms === env.MINT_HOLD_MAX_MS) env.timers.push(f); },
    state: "menu", world: newWorld(), gameOverUiShown: false, accumulator: 0, recordBeaten: false, reviewCandidate: null,
    finishedRun: null, latestDailyResult: null, lastRunShare: null, cachedCombinedDaily: null, boardReadSeq: 0, cachedBoardSeq: 0,
    pendingDaily: true, pendingTraining: false, pendingFirstFlight: false, pendingUnranked: false, pendingGameMode: "classic", pendingNativeAuth: null,
    runIsTraining: false, runIsFirstFlight: false, runIsDaily: false, runIsUnranked: false, runRefunded: false, runGameMode: "classic",
    patrolFlight: { launch: () => false, focusCount: () => null }, // the Daily Patrol flight: off here (scripts/test-patrol-flight.ts covers it)
    runMode: "desktop", runPatrolDate: TODAY, activeRunToken: null, activeRunTokenSeq: 0, activeFlight: {}, pageDay: null, launchCheck: null, briefingOpen: false, pageFlights: [], safeRetryOn: () => false, shellSignedOutPosted: false,
    PATROL_CLOSED_CODES: new Set(), dailyLateFinishOn: () => true, bestScore: 0, bestTime: 0, prevBestScore: 0, prevBestTime: 0,
    lastRunWasBest: false, lastRunWasBestTime: false, currentViewScale: 1, lastFirstFlightHint: "", SHARE_TRACE_BOX: { w: 1, h: 1 },
    sessionRecording: null, activeRecording: null, lastClipBlob: null, lastClipReady: null, lastClipCapped: false, lastClipSidecar: null,
    lastClipBasename: null, clipPowerLog: [], settings: {},
    // merged state: the menu in front and its pilot, the briefing shown, the preview chosen and flown
    menuFront: false, lobbyPilot: null, lobbyReadFor: null, briefed: null, pendingPreview: false, runIsPreview: false,
    // surroundings
    paced: [] as any[], pace: { onRunStart: (c: any) => void env.paced.push(c) }, orders: { onRunStart: noop, runStats: () => null },
    audio: quiet(), particles: quiet(), popups: quiet(), renderer: { viewW: 1, viewH: 1 }, canvas: { clientWidth: 1, clientHeight: 1 }, input: {},
    createWorld: newWorld, setPlayChrome: async () => {}, setRunSeed: noop, dailySeed: () => 1, clamp01: (n: number) => n, mutatorViewScale: () => 1,
    setActiveMutators: noop, clearActiveMutators: noop, todaysMutators: () => [], getActiveMutators: () => [], ordersParamsFor: () => null,
    resolveRunRules: () => ({}), rulesetStamp: () => "base", medalThresholdsFor: () => ({ copper: 1, silver: 2, gold: 3 }), toPaceRows: noop,
    isGoldPatrol: () => false, rankedDailyCap: () => 3, unlimitedDailyRuns: () => false, unrankedDailyUnlocked: () => true, todayFairness: () => null,
    goldOfferAvailable: () => false, shouldShowGoldPatrolOnResult: () => false, recordReviewCandidate: noop, isTouchDevice: () => false,
    effectiveEffects: () => "lite", closestCallLabel: () => null, traceToPath: () => null, appendDeathPoint: () => null, causeText: () => "",
    guessCountry: () => "CA", badgeInfo: () => null, community: { showAuth: (done: () => void) => (env.authDone = done) }, authDone: null,
    dailyLobbyInfo: () => ({}), fillDailyBoard: noop, fillLobbyWeek: noop, maybeShowPatrolComplete: noop, maybeAskForReview: noop, maybeShowCreatorNote: noop,
    // ui.lobby day report off here (scripts/test-day-report*.ts cover it on)
    dayFeatures: () => ({ dayReport: false, creatorContact: false, updatesDot: false, creatorNote: false }), reportFlight: null, dropDayMeasures: () => {},
    applyCreatorAccess: noop, firstFlightHint: () => "", skipFirstFlight: noop, launchDailyAfterFirstFlight: noop, exportNativeSession: noop,
    shared: [] as any[], sharePatrol: async (s: any) => (env.shared.push(s), "copied"),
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
  const call: Tab["call"] = new Function("scope", `with (scope) { ${js}\nreturn { onAuthChange, ${LIFTED.join(", ")} }; }`)(scope);
  return { env, call };
}

// --- what the server was asked, and its answers ---
const to = (method: string, end: string): Req[] => reqs.filter((r) => r.method === method && r.url.endsWith(end));
const reads = (): Req[] => to("GET", `/api/challenge/${CODE}`);
const events = (): string[] => reqs.filter((r) => r.url.endsWith("/event")).map((r) => `${r.url.split("/").at(-2)} ${r.body.step}`);
/** Answer like handleResolve: `self` comes from the session that asked, never from the name. */
async function resolve(r: Req, score: number, o: { sender?: string; shown?: string; status?: string } = {}): Promise<void> {
  const sender = o.sender ?? "Alpha";
  r.ok({
    active: true, status: o.status ?? "live", self: r.token === `t-${sender}`, callsign: o.shown ?? sender,
    score, patrolDate: o.status === "expired" ? "2026-12-17" : TODAY, patrolNumber: 158,
  });
  await flush();
}
/** The session the real Api keeps after a sign in, then the hook and follow-up community.ts runs. */
async function signIn(t: Tab, callsign: string, done: () => void = t.call.showMenu): Promise<void> {
  const p = t.env.api.login(callsign, "pw");
  to("POST", "/api/auth/login").at(-1)!.ok({ token: `t-${callsign}`, user: { callsign, country: "CA" } });
  await flush();
  to("GET", "/api/me").at(-1)!.ok({});
  await p;
  t.call.onAuthChange();
  done();
}
async function signOut(t: Tab): Promise<void> {
  const p = t.env.api.logout();
  to("POST", "/api/auth/logout").at(-1)!.ok({});
  await p;
  t.call.onAuthChange();
  t.call.showMenu();
}
async function arrive(t: Tab, score = 12_000, o = {}): Promise<void> {
  t.env.state = "menu";
  void t.call.loadChallengeTarget();
  await resolve(reads()[0], score, o);
}
function fly(t: Tab): void {
  t.call.startRun();
}
function land(t: Tab, score: number): void {
  Object.assign(t.env.world, { score, time: 60 });
  t.env.state = "gameover";
  t.call.showGameOverUi();
}
/** The score lands on the board; `mint` false leaves the link request open. */
async function file(t: Tab, mint = true): Promise<void> {
  to("POST", "/api/scores/conditional").at(-1)!.ok({ best: 1, worldRank: null, countryRank: null, dailyRank: 4 });
  await flush();
  if (mint) await minted();
}
async function minted(): Promise<void> {
  to("POST", "/api/challenge").at(-1)?.ok({ active: true, code: "BRAV001", url: OWN_URL, patrolDate: TODAY });
  await flush();
}
async function saveAs(callsign: string): Promise<void> {
  body.querySelector("input.field")!.value = callsign;
  body.all().find((e) => e.textContent === "Save score" || e.innerHTML === "Save score")!.on.click[0]({});
  await flush();
  to("POST", "/api/auth/guest").at(-1)!.ok({ token: `t-${callsign}`, user: { callsign, country: "CA" }, guestSecret: `key-${callsign}` });
  await flush();
  to("GET", "/api/me").at(-1)!.ok({});
  await flush();
}
const shown = (e: El | null): string | null => (e && e.style.display !== "none" ? (e.innerHTML || e.textContent).replaceAll("&#39;", "'") : null);
const banner = (): string | null => shown(body.querySelector("#challenge-banner"));
const line = (): string | null => shown(body.querySelector(".rv-challenge"));
const button = (): string | null => shown(body.querySelector("#challenge-back-btn"));
async function shareText(t: Tab): Promise<string> {
  await t.call.shareCurrent("square");
  await flush();
  return buildShareText(t.env.shared.at(-1)).split("\n").at(-1)!;
}
const target = (t: Tab): any => t.env.paced.at(-1).target ?? null;
const nothingOfTheLink = (what: string): void => assert.deepEqual([banner(), line(), button()], [null, null, null], what);
const PLAIN = `Beat it: ${OWN_URL}`;

async function test(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    console.log(`PASS  ${name}`);
  } catch (e) {
    process.exitCode = 1;
    console.log(`FAIL  ${name}: ${e instanceof Error ? e.message : e}`);
  }
}

// --- 1. the pilot's own link ---

await test("own link, sign in from the lobby: no banner, opponent, result or versus share", async () => {
  const t = boot();
  await arrive(t);
  assert.equal(banner(), "Alpha flew 12,000 on today's patrol. Beat it.");
  await signIn(t, "Alpha");
  assert.equal(banner(), null, "gone before the server answers");
  assert.equal(reads().length, 2, "one recheck for the hook and the lobby together");
  await resolve(reads()[1], 12_000);
  t.call.showMenu();
  assert.equal(banner(), null);
  assert.equal(reads().length, 2, "a settled answer is not asked again");
  fly(t);
  assert.equal(target(t), null);
  land(t, 24_000);
  await file(t);
  nothingOfTheLink("result");
  assert.equal(await shareText(t), PLAIN);
  assert.deepEqual(events(), [`${CODE} opened`, "BRAV001 shared"]);
});

for (const v2 of [false, true]) {
  const tag = v2 ? "result v2" : "old layout";
  await test(`${tag}: flown signed out, then signed in as the sender from the result`, async () => {
    const t = boot({}, v2);
    await arrive(t);
    fly(t);
    land(t, 24_000);
    assert.equal(line(), "You beat Alpha by 12,000.");
    assert.equal(button(), "Name your callsign to send it");
    await signIn(t, "Alpha", t.call.showGameOverUi);
    nothingOfTheLink("before the answer");
    for (const r of reads().slice(1)) await resolve(r, 24_000);
    await file(t);
    nothingOfTheLink("after it");
    assert.equal(await shareText(t), PLAIN);
    assert.ok(!events().includes(`${CODE} back`));
  });

  await test(`${tag}: a guest save that reclaims the sender's name`, async () => {
    const t = boot({}, v2);
    await arrive(t);
    fly(t);
    land(t, 24_000);
    await saveAs("Alpha");
    nothingOfTheLink("hidden once the name is taken");
    assert.equal(to("POST", "/api/scores/conditional").length, 1, "the score is still sent");
    await file(t, false);
    await minted();
    t.env.timers[0]();
    await flush();
    nothingOfTheLink("own link stays hidden after the three second hold");
    assert.equal(await shareText(t), PLAIN);
    await resolve(reads().at(-1)!, 24_000);
    nothingOfTheLink("after the answer");
    assert.equal(await shareText(t), PLAIN);
  });

  await test(`${tag}: a guest save against another pilot keeps the comparison`, async () => {
    for (const answered of [true, false]) {
      const t = boot({}, v2);
      await arrive(t);
      fly(t);
      land(t, 24_000);
      await saveAs("Bravo");
      assert.equal(line(), "You beat Alpha by 12,000.", "another name stays while the server is asked");
      await file(t);
      if (answered) await resolve(reads().at(-1)!, 12_000);
      else reads().at(-1)!.fail();
      await flush();
      assert.equal(line(), "You beat Alpha by 12,000.");
      assert.equal(button(), "Challenge Alpha back");
      assert.equal(await shareText(t), `Beat Alpha's 12,000. Your move: ${OWN_URL}`);
    }
  });
}

const masked = nickname.BLOCKED_TERMS[0];
const mask = nickname.sanitizeCallsignForDisplay(masked);
await test("masked sender: the pilot's own masked link is recognised", async () => {
  assert.notEqual(mask, masked);
  const t = boot();
  await arrive(t, 12_000, { sender: masked, shown: mask });
  assert.ok(banner()!.startsWith(mask));
  await signIn(t, masked);
  assert.equal(banner(), null);
  await resolve(reads()[1], 12_000, { sender: masked, shown: mask });
  fly(t);
  assert.equal(target(t), null);
});

await test("masked sender whose shown name is this pilot's real name: the server decides, the result returns", async () => {
  const t = boot();
  await arrive(t, 12_000, { sender: masked, shown: mask });
  fly(t);
  land(t, 24_000);
  await saveAs(mask);
  assert.equal(line(), null, "not claimed while unknown");
  await file(t);
  await resolve(reads().at(-1)!, 12_000, { sender: masked, shown: mask });
  assert.equal(line(), `You beat ${mask} by 12,000.`);
  assert.equal(button(), `Challenge ${mask} back`);
});

for (const v2 of [false, true]) {
  const layout = v2 ? "result v2" : "old layout";
  for (const route of ["save", "sign in"]) {
    await test(`${layout}: masked opponent verified after the three second hold on ${route}`, async () => {
      const t = boot({}, v2);
      await arrive(t, 12_000, { sender: masked, shown: mask });
      fly(t);
      land(t, 24_000);
      if (route === "save") await saveAs(mask);
      else await signIn(t, mask, t.call.showGameOverUi);
      await file(t);
      assert.equal(t.env.timers.length, 1);
      t.env.timers[0]();
      await flush();
      nothingOfTheLink("still unverified after the timeout");
      assert.equal(await shareText(t), PLAIN);
      await resolve(reads().at(-1)!, 30_000, { sender: masked, shown: mask });
      assert.equal(line(), `You beat ${mask} by 12,000.`);
      assert.equal(button(), `Challenge ${mask} back`);
      assert.equal(body.querySelector("#challenge-back-btn")?.disabled, false);
      assert.equal(await shareText(t), `Beat ${mask}'s 12,000. Your move: ${OWN_URL}`);
    });
  }

  await test(`${layout}: sending back from an expired arrival counts without a comparison`, async () => {
    const t = boot({}, v2);
    await signIn(t, "Bravo", noop);
    await arrive(t, 12_000, { status: "expired" });
    assert.ok(banner());
    fly(t);
    assert.equal(target(t), null);
    land(t, 24_000);
    await file(t);
    assert.equal(line(), null);
    assert.equal(button(), null);
    assert.equal(await shareText(t), PLAIN);
    assert.deepEqual(events(), [`${CODE} opened`, "BRAV001 shared", `${CODE} back`]);
  });
}

await test("sender renamed since the link was read: the answer removes the banner, and the result", async () => {
  const t = boot();
  await arrive(t);
  await signIn(t, "Zed");
  await resolve(reads()[1], 12_000, { sender: "Zed" });
  assert.equal(banner(), null);

  const u = boot();
  await arrive(u);
  fly(u);
  land(u, 24_000);
  await signIn(u, "Zed", u.call.showGameOverUi);
  for (const r of reads().slice(1)) await resolve(r, 24_000, { sender: "Zed" });
  nothingOfTheLink("result");
});

await test("the sender renames while signed in: still own while the server is asked, also if that fails", async () => {
  const t = boot();
  await arrive(t);
  await signIn(t, "Alpha");
  await resolve(reads()[1], 12_000);
  t.env.api.user = { callsign: "Zed", country: "CA" };
  t.call.onAuthChange();
  t.call.showMenu();
  assert.equal(banner(), null);
  reads()[2].fail();
  await flush();
  assert.equal(banner(), null);
  t.call.showMenu();
  assert.equal(reads().length, 4, "the next lobby asks again");
});

await test("late answers: a signed-out answer never speaks for the pilot who signed in since", async () => {
  const t = boot();
  void t.call.loadChallengeTarget();
  await signIn(t, "Alpha");
  await resolve(reads()[0], 12_000);
  assert.equal(banner(), null);
  assert.deepEqual(events(), [], "own link: not an opening");
  assert.equal(reads().length, 2, "asked again as Alpha");
  await resolve(reads()[1], 12_000);
  t.call.showMenu();
  assert.equal(banner(), null);

  // an older answer lands after a newer one
  const u = boot();
  await arrive(u);
  fly(u);
  land(u, 24_000); // refresh as signed out
  u.env.state = "menu";
  await signIn(u, "Alpha");
  await resolve(reads()[2], 12_000);
  await resolve(reads()[1], 30_000);
  assert.equal(u.env.challengeTarget.self, true);
  assert.equal(banner(), null);
});

await test("sign out, then another pilot signs in: the link is a challenge again", async () => {
  const t = boot();
  await arrive(t);
  await signIn(t, "Alpha");
  await resolve(reads()[1], 12_000);
  await signOut(t);
  await resolve(reads()[2], 12_000);
  await signIn(t, "Bravo");
  await resolve(reads()[3], 15_000);
  assert.equal(banner(), "Alpha flew 15,000 on today's patrol. Beat it.");
  fly(t);
  assert.deepEqual(target(t), { callsign: "Alpha", score: 15_000 });
});

for (const viewer of ["Bravo", "Alpha"]) {
  await test(`switch to ${viewer} while the sign-out lookup is pending restores a verified opponent`, async () => {
    const t = boot();
    await arrive(t);
    await signIn(t, "Alpha");
    await resolve(reads()[1], 12_000);
    await signOut(t);
    await signIn(t, viewer);
    assert.equal(reads().length, 4, "a new account can reuse a callsign");
    const sender = viewer === "Alpha" ? "Original" : "Alpha";
    await resolve(reads()[3], 15_000, { sender });
    await resolve(reads()[2], 12_000, { sender });
    assert.equal(banner(), `${sender} flew 15,000 on today's patrol. Beat it.`);
    fly(t);
    assert.deepEqual(target(t), { callsign: sender, score: 15_000 });
  });
}

// --- 2. the opponent is the one at launch ---

for (const v2 of [false, true]) {
  await test(`${v2 ? "result v2" : "old layout"}: 12,000 at launch, 30,000 by the result: line, button, share and counters agree`, async () => {
    const t = boot({}, v2);
    await signIn(t, "Bravo", noop);
    await arrive(t);
    fly(t);
    assert.deepEqual(target(t), { callsign: "Alpha", score: 12_000 });
    land(t, 24_000);
    assert.equal(line(), "You beat Alpha by 12,000.");
    await resolve(reads()[1], 30_000);
    await file(t);
    assert.equal(line(), "You beat Alpha by 12,000.");
    assert.equal(button(), "Challenge Alpha back");
    assert.equal(await shareText(t), `Beat Alpha's 12,000. Your move: ${OWN_URL}`);
    assert.equal(t.env.shared.at(-1).versus.delta, 12_000);
    assert.deepEqual(events(), [`${CODE} opened`, `${CODE} flew`, `${CODE} beat`, "BRAV001 shared", `${CODE} back`]);
    fly(t);
    assert.deepEqual(target(t), { callsign: "Alpha", score: 30_000 }, "the next flight chases the new score");
  });
}

await test("retry while the refresh is out: it lands mid-flight and waits for the flight after", async () => {
  const t = boot();
  await signIn(t, "Bravo", noop);
  await arrive(t);
  fly(t);
  land(t, 8_000);
  assert.equal(line(), "Alpha holds. 4,000 short.");
  await file(t);
  fly(t);
  const sent = reqs.length;
  await resolve(reads()[1], 30_000);
  t.call.repaintChallenge();
  assert.equal(reqs.length, sent, "nothing is requested during the flight");
  land(t, 20_000);
  assert.equal(line(), "You beat Alpha by 8,000.");
  await file(t);
  assert.equal(button(), "Challenge Alpha back");
  assert.equal(await shareText(t), `Beat Alpha's 12,000. Your move: ${OWN_URL}`);
  fly(t);
  assert.deepEqual(target(t), { callsign: "Alpha", score: 30_000 });
});

await test("link resolved after launch: not a comparison for this run, only for the next", async () => {
  const t = boot();
  await signIn(t, "Bravo", noop);
  void t.call.loadChallengeTarget();
  fly(t);
  await resolve(reads()[0], 12_000);
  land(t, 24_000);
  await file(t);
  nothingOfTheLink("result");
  assert.equal(await shareText(t), PLAIN);
  assert.ok(!events().some((e) => /flew|beat|lost|back/.test(e)), events().join());
  fly(t);
  assert.deepEqual(target(t), { callsign: "Alpha", score: 12_000 });
});

await test("a guest save during the next flight sends no recheck", async () => {
  const t = boot();
  await arrive(t);
  fly(t);
  land(t, 24_000);
  await resolve(reads()[1], 12_000);
  body.querySelector("input.field")!.value = "Alpha";
  body.all().find((e) => e.innerHTML === "Save score" || e.textContent === "Save score")!.on.click[0]({});
  await flush();
  fly(t);
  to("POST", "/api/auth/guest")[0].ok({ token: "t-Alpha", user: { callsign: "Alpha", country: "CA" }, guestSecret: "key-Alpha" });
  await flush();
  to("GET", "/api/me")[0].ok({});
  await flush();
  assert.equal(reads().length, 2);
  land(t, 30_000);
  nothingOfTheLink("the flight's own result knows the new pilot");
});

// --- 3. reset ---

await test("after the reset: held button, retry and a late refresh compare nothing", async () => {
  const t = boot();
  await signIn(t, "Bravo", noop);
  await arrive(t);
  fly(t);
  land(t, 24_000);
  await file(t, false);
  clock = NEXT_DAY;
  await minted();
  assert.equal(button(), null, "the delayed button does not come back for a closed patrol");
  const share = await shareText(t);
  assert.ok(!share.includes("/c/"), share);
  fly(t);
  assert.equal(patrolDateStr(), TOMORROW);
  assert.equal(target(t), null);
  await resolve(reads()[1], 30_000, { status: "expired" });
  land(t, 40_000);
  assert.equal(line(), null);
  assert.ok(!events().some((e) => /lost|back/.test(e)));
});

await test("a flight that crosses the reset has no comparison", async () => {
  const t = boot();
  await arrive(t);
  fly(t);
  clock = NEXT_DAY;
  land(t, 24_000);
  nothingOfTheLink("result");
  assert.equal(reads().length, 1);
  assert.ok(!events().includes(`${CODE} beat`));
});

// --- 4. guards ---

for (const [name, set] of [
  ["switch off", () => switchRow(false)],
  ["native", (t: Tab) => (t.env.isAppBinary = () => true)],
  ["preview", (t: Tab) => (t.env.PREVIEW_ACTIVE = true)],
  ["archive", (t: Tab) => (t.env.webArchiveDate = "2026-12-10")],
  ["unranked practice", (t: Tab) => (t.env.pendingUnranked = true)],
  ["First Flight", (t: Tab) => (t.env.pendingFirstFlight = t.env.pendingTraining = true)],
] as [string, (t: Tab) => void][]) {
  await test(`${name}: no opponent, result, counter or request`, async () => {
    const t = boot();
    await signIn(t, "Bravo", noop);
    await arrive(t);
    set(t);
    t.env.ui.showTrainingEnd = t.env.ui.showFirstFlightHud = t.env.ui.setTutorialHint = noop;
    fly(t);
    assert.equal(target(t), null);
    assert.equal(t.env.runChallengeTarget, null);
    body.innerHTML = "";
    land(t, 24_000);
    nothingOfTheLink("result");
    t.call.onAuthChange();
    assert.equal(reads().length, 1);
    assert.deepEqual(events(), [`${CODE} opened`]);
  });
}

await test("switch turned off during the flight: nothing is compared or asked", async () => {
  const t = boot();
  await arrive(t);
  fly(t);
  switchRow(false);
  land(t, 24_000);
  nothingOfTheLink("result");
  assert.equal(reads().length, 1);
});

await test("refunded run: no comparison and no counter", async () => {
  const t = boot();
  await arrive(t);
  fly(t);
  t.env.runRefunded = true;
  land(t, 24_000);
  nothingOfTheLink("result");
  assert.equal(reads().length, 1);
  assert.ok(!events().includes(`${CODE} beat`));
});

console.log(process.exitCode ? "\nChallenge flight checks FAILED." : "\nAll challenge-flight checks passed.");
