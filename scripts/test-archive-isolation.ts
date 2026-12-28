/**
 * A past (Gold Patrol archive) run must never change today's attempt count, best,
 * rank, medal or share, and a late score answer only touches the run it belongs to.
 *
 * main.ts boots the whole game on import, so this lifts the real functions out of it
 * (launch, death, result, submit, rank) and runs them over the real save.ts, medals,
 * goal line and share text. Only drawing, audio and the network are stand-ins; a name
 * main.ts starts using that is not listed below throws instead of passing silently.
 * Run: npx tsx scripts/test-archive-isolation.ts
 */
import fs from "node:fs";
import path from "node:path";
import { transformWithOxc } from "vite";

const store = new Map<string, string>();
(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
};

// Noon Pacific on a fixed day; `clock` moves it (midnight rollover case).
const RealDate = Date;
let clock = RealDate.parse("2026-12-18T20:00:00Z");
globalThis.Date = class extends RealDate {
  constructor(...a: unknown[]) {
    super(...((a.length ? a : [clock]) as [number]));
  }
  static now(): number {
    return clock;
  }
} as DateConstructor;
const TODAY = "2026-12-18";
const PAST = "2026-12-10";

const save = await import("../src/save");
const medals = await import("../src/medals");
const goal = await import("../src/gameOverGoal");
const { patrolDateStr } = await import("../src/patrolDate");
const { buildShareText, dailyNumber } = await import("../src/share");
const { shouldRecordLocalBest, shouldSubmit } = await import("../src/flags");
const { deriveGameOverRank, Ui } = await import("../src/ui");
const { ApiError, COUNT_UNKNOWN } = await import("../src/api");
const { hashString } = await import("../src/math");
const { getMutatorsForDateStr } = await import("../src/mutators");
const { flightApplies } = await import("../src/patrolFlight");

const ROOT = path.resolve(new URL(".", import.meta.url).pathname, "..");
const main = await transformWithOxc(fs.readFileSync(path.join(ROOT, "src/main.ts"), "utf8"), "main.ts");
const LIFTED = [
  "playArchiveDay", "beginLaunch", "archivePatrolDate", "isArchiveRun", "currentPatrolDateStr", "unrankedDailyUnlocked", "dailyLaunchBlocked",
  "todaysMutators", "dailySeed", "startRun", "noteQuit", "quitToMenu", "onGameOver", "showGameOverUi", "currentPilot", "launchPilot", "flightPilot", "ownsDay", "pilotStillOn", "renderRankResult", "submitRun", "shareCurrent",
  "datedBoard", "rivalsOn", "readCombinedDaily", "comparesWithToday", "refreshResultBoard",
  "knownPilot", "pilotOwner", "fitsPilot", "holdsDay", "pilotDay", "rankedAttemptsLeft", "flightDay", "keepPageDay", "earlyFlights", "catchUpDays",
  "budgetUnchecked", "holdLaunch", "launchWithFlags", "checkBudget", "clearedToLaunch", "refreshLobby", "dropCappedRun", "moveGuestLaunches",
  "doLaunch", "doLaunchAfterBriefing", "scoreGoesFirst",
  "pause", "resume", "restartOffer", "restartPaused", "backToPause", "skipFirstFlight",
  // the merged archive, briefing and preview steps behind them (real code, over the state in boot())
  "setWebArchive", "webArchiveAllowed", "briefingOutdated", "previewChoiceOver", "settleBriefed", "briefingHoldsBudget", "mutatorIds",
];
/** What main.ts gives the Pause screen, its pause key, and what a resize does to the world. */
const PAUSE_CALLBACKS = ["onResume", "onRestartPaused", "restartOffer", "onQuitToMenu"].map((name) => {
  const line = main.code.match(new RegExp(`^\\t${name}: (.*?),?$`, "m"));
  if (!line) throw new Error(`main.ts no longer has ${name}`);
  return `${name}: ${line[1]}`;
}).join(", ");
const pauseKey = main.code.match(/^input\.onPause = (\(\) => \{[\s\S]*?^\});/m)?.[1];
const resize = main.code.match(/^const handleResize = (\(\) => \{[\s\S]*?^\});/m)?.[1];
if (!pauseKey || !resize) throw new Error("main.ts no longer has the pause key or handleResize");
/** The frame that ends the launch warp, as one function. */
const warpEnd = main.code.match(/else if \((state === "launching" && fx\?\.kind === "warp")\) (\{[\s\S]*?^\t\})/m);
if (!warpEnd) throw new Error("main.ts no longer ends the launch warp in frame()");
const constant = (name: string): string => {
  const line = main.code.match(new RegExp(`^const ${name} = [\\s\\S]*?;$`, "m"));
  if (!line) throw new Error(`main.ts no longer has ${name}`);
  return line[0];
};
const js = constant("PATROL_CLOSED_CODES") + "\n" + LIFTED.map((name) => {
  const fn = main.code.match(new RegExp(`^(?:async )?function ${name}\\([\\s\\S]*?^}`, "m"));
  if (!fn) throw new Error(`main.ts no longer has ${name}()`);
  return fn[0];
}).join("\n");

type Fn = (...a: any[]) => any;
type Env = Record<string, any>;
interface Pending {
  run: any;
  ok: (r: any) => void;
  fail: (e?: unknown) => void;
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};
const noop = (): void => {};
const quiet = (): any => new Proxy({}, { get: () => noop });

/** A fresh tab over the current localStorage. */
function boot(over: Env = {}): { env: Env; pending: Pending[]; ui: Record<string, any[][]>; call: Record<string, Fn> } {
  const pending: Pending[] = [];
  const calls: Record<string, any[][]> = {};
  const newWorld = (): any => ({
    score: 0, time: 0, maxMultiplier: 1, kills: 0, grazes: 0, phase: "playing", overdrive: { hotCount: 0, fires: 0 },
    rules: { preview: false, overdrive: null }, shipTrack: [], clipArena: { w: 1, h: 1 }, deathCause: null,
  });
  const env: Env = {
    ...save, ...medals, ...goal, patrolDateStr, dailyNumber, shouldRecordLocalBest, shouldSubmit, deriveGameOverRank,
    ApiError, COUNT_UNKNOWN, hashString, getMutatorsForDateStr, dailyLateFinishOn: () => env.lateOn, lateOn: false, PREVIEW_MUTATORS: [], PREVIEW_DAY: null,
    runPatrolDate: patrolDateStr(), seeds: [] as any[], flown: [] as any[], mints: [] as any[], started: [] as any[],
    // run mode: the website's daily-only page
    DAILY_ONLY: true, IS_NATIVE_PLAY: false, NATIVE_ARCHIVE: false, NATIVE_PATROL_DATE: null,
    PREVIEW_ACTIVE: false, PREVIEW_REHEARSAL_DATE: null, PREVIEW_FLAGS: undefined, webArchiveDate: null,
    MINT_HOLD_MAX_MS: 0, MIN_FILED_SECONDS: 3, guestClaim: null,
    // state main.ts keeps at module level
    state: "menu", world: newWorld(), fx: null, tutorial: null, gameOverUiShown: false, accumulator: 0,
    pendingDaily: false, pendingTraining: false, pendingFirstFlight: false, pendingUnranked: false,
    pendingGameMode: "classic", pendingNativeAuth: null, runIsDaily: false, runIsTraining: false,
    runIsFirstFlight: false, runIsUnranked: false, runRefunded: false, runGameMode: "classic", runMode: "desktop",
    bestScore: 0, bestTime: 0, prevBestScore: 0, prevBestTime: 0, lastRunWasBest: false, lastRunWasBestTime: false,
    recordBeaten: false, reviewCandidate: null, lastRunShare: null, finishedRun: null, latestDailyResult: null,
    // the launch, up to the flight: no switch rows to wait for and no briefing unless a case asks
    briefingOpen: false, briefing: { shouldShow: () => false }, buildBriefingContext: noop, refreshPreviewActive: noop, previewOn: () => env.PREVIEW_ACTIVE, flagsNeedWait: () => false,
    // merged state: the briefing shown, the preview chosen and flown, the past patrol's pilot, the menu in front
    briefed: null, pendingPreview: false, runIsPreview: false, menuFront: false,
    archiveGold: () => env.gold, // the proven Gold profile is `gold` here, as isGoldPatrol
    warpSeconds: 0, WARP_SECONDS: 2.1, RETRY_WARP_SECONDS: 0.5, leaves: 0, postNativeLeave: () => void env.leaves++,
    activeRunToken: null, activeRunTokenSeq: 0, activeFlight: {}, pageDay: null, launchCheck: null, pageFlights: [], safeRetryOn: () => false, activeRecording: null, sessionRecording: null, lastClipBlob: null,
    lastClipReady: null, lastClipCapped: false, lastClipSidecar: null, lastClipBasename: null, clipPowerLog: [],
    currentViewScale: 1, runChallengeTarget: null, lastFirstFlightHint: "", SHARE_TRACE_BOX: { w: 1, h: 1 },
    // entitlements and switches (defaults: free cap of 3, fairness off)
    gold: true, fair: false,
    isGoldPatrol: () => env.gold,
    unlimitedDailyRuns: () => env.gold && !env.fair,
    todayFairness: () => (env.fair ? { unrankedAfterCap: true, enforceForGold: true } : null),
    rankedDailyCap: () => 3, token: null,
    clientFlagsSnapshot: () => ({ result: null, funnel: null }),
    challengeAllowed: () => false, challengeParams: () => null, challengeResultFor: () => null,
    activeChallengeTarget: () => null, paceTargetFor: () => null, prefetchChallengeMint: async () => {},
    challengeShareExtras: () => ({}), noteChallengeShared: noop, challengeSendBackCode: () => null,
    refreshChallengeTarget: noop, recheckChallengeViewer: async () => {},
    // the real schedule picks the day's mutators; `flown` keeps what each run was given
    getActiveMutators: () => env.flown.at(-1)?.mutators ?? [],
    medalThresholdsFor: () => ({ copper: 100, silver: 500, gold: 1000 }),
    cachedCombinedDaily: null, boardReadSeq: 0, cachedBoardSeq: 0, sanitizeCallsignForDisplay: (s: string) => s,
    resolveRunRules: () => ({ preview: false, overdrive: null }), rulesetStamp: () => "base", ordersParamsFor: () => null,
    // the Daily Patrol flight: records each launch and answers with the real gate
    isAppBinary: () => false, flightLaunches: [] as any[],
    patrolFlight: { launch: (_w: unknown, l: any) => (env.flightLaunches.push(l), flightApplies(l)), focusCount: () => null },
    // ui.lobby day report off here: no measurements are kept (scripts/test-day-report*.ts cover it on)
    dayFeatures: () => ({ dayReport: false, creatorContact: false, updatesDot: false, creatorNote: false }), reportFlight: null,
    createWorld: newWorld, mutatorViewScale: () => 1, clamp01: (n: number) => n,
    // drawing, sound, recording
    renderer: { viewW: 1, viewH: 1, resize: noop }, canvas: { clientWidth: 1, clientHeight: 1 },
    input: { tiltActive: false }, settings: {}, audio: quiet(), particles: quiet(), popups: quiet(), pace: quiet(),
    orders: { onRunStart: (ctx: any) => void env.started.push(ctx), runStats: () => null },
    ui: new Proxy({}, { get: (_t, k: string) => (...a: any[]) => void (calls[k] ??= []).push(a) }),
    isTouchDevice: () => false, isShellHost: () => false, setPlayChrome: async () => {}, setRunSeed: (n: any) => void env.seeds.push(n),
    setActiveMutators: (mutators: any[], date: string) => void env.flown.push({ mutators, date }), clearActiveMutators: noop, effectiveEffects: () => "lite", closestCallLabel: () => null,
    startRecording: () => null, clipAudioStream: () => null, isIosWebKit: () => false, snapshotClipSidecar: noop,
    traceToPath: () => null, appendDeathPoint: () => null, causeText: () => "", showMenu: noop,
    goldOfferAvailable: () => false, shouldShowGoldPatrolOnResult: () => false, recordReviewCandidate: noop,
    badgeInfo: () => null, shared: [] as any[],
    sharePatrol: async (s: any) => (env.shared.push(s), "copied"),
    api: {
      online: true, signedIn: true, isGuest: false, clipInbox: false, user: { callsign: "Pilot", country: "CA" },
      requestRunToken: async (_d: unknown, live?: string) => (env.mints.push(live), env.token ?? null), logRun: async () => ({ ok: true }), dailyLeaderboardCombined: async () => ({}),
      filedOn: () => 0,
      submitScore: (run: any) =>
        new Promise((ok, no) => pending.push({ run, ok, fail: (e: unknown = new Error("offline")) => no(e) })),
    },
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
  // startRun reads import.meta.env.DEV (dev console handle): off here
  const body = js.replaceAll("import.meta.env.DEV", "false");
  const warpFrame = `function warpFrame(dt) { if (${warpEnd![1]}) ${warpEnd![2]} }`;
  const call = new Function("scope", `with (scope) { ${body}\n${warpFrame}\nreturn { ${LIFTED.join(", ")}, warpFrame, pauseKey: ${pauseKey}, handleResize: ${resize}, pauseScreen: () => ({ ${PAUSE_CALLBACKS} }) }; }`)(scope);
  // what a briefing shows: the patrol as it is at the press (the merged launch compares it at takeoff)
  if (!over.buildBriefingContext) env.buildBriefingContext = () => ({ preview: env.PREVIEW_ACTIVE, patrolDate: call.currentPatrolDateStr(), mutators: call.todaysMutators() });
  return { env, pending, ui: calls, call };
}
type Tab = ReturnType<typeof boot>;

function launch(t: Tab, kind: "daily" | "archive" | "unranked"): void {
  if (kind === "archive") t.env.webArchiveDate = PAST;
  t.env.pendingDaily = true;
  t.env.pendingUnranked = kind === "unranked";
  t.call.startRun();
}
function die(t: Tab, time: number, score: number): void {
  Object.assign(t.env.world, { time, score, maxMultiplier: 2 });
  t.call.onGameOver();
  t.call.showGameOverUi();
}
/** Today: 2 attempts used, best 300 at rank 2. */
const SEED = { date: TODAY, used: 2, best: { score: 300, time: 40, maxMultiplier: 3, rank: 2, attempt: 1 } };
function seed(v: unknown = SEED): void {
  store.clear();
  clock = RealDate.parse("2026-12-18T20:00:00Z");
  if (v) store.set("orion.dailyAttempts", JSON.stringify(v));
}
const today = (): any => JSON.parse(store.get("orion.dailyAttempts") ?? "null");
const last = (t: Tab, k: string): any => t.ui[k]?.at(-1)?.[0];
const answer = (dailyRank: number | null): any => ({ best: 1, worldRank: null, countryRank: null, dailyRank });

let failures = 0;
function check(name: string, ok: boolean, detail: unknown = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `: ${JSON.stringify(detail)}`}`);
  if (!ok) failures++;
}
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
async function scenario(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    check(name, false, String(e));
  }
}

for (const time of [14.99, 15]) {
  await scenario(`archive ${time}s`, async () => {
    seed();
    const t = boot();
    launch(t, "archive");
    check(`archive ${time}s: launch spends nothing`, same(today(), SEED), today());
    die(t, time, 800);
    check(`archive ${time}s: today's count, best and rank unchanged at the result`, same(today(), SEED), today());
    const sent = t.pending[0]?.run;
    check(
      `archive ${time}s: submission keeps its date and the 15s rule`,
      sent?.dailyDate === PAST && sent.liveLaunch === undefined && sent.daily === (time >= 15 ? true : undefined) && sent.score === 800,
      sent,
    );
    t.pending[0].ok(answer(time >= 15 ? 7 : null));
    await flush();
    check(`archive ${time}s: still unchanged after the server answer`, same(today(), SEED), today());
    check(`archive ${time}s: the rank slot names the past patrol`, /board$/.test(last(t, "setGameOverRank")?.boardCaption ?? ""), last(t, "setGameOverRank"));
    check(`archive ${time}s: free wipeout flag as before`, last(t, "showGameOver").refunded === time < 15);
  });
}

await scenario("scores.safeRetry: one id per launch", async () => {
  seed({ ...SEED, used: 0 });
  const t = boot({ safeRetryOn: () => true });
  const id = (i: number): string => JSON.stringify([t.pending[i].run.runToken, t.pending[i].run.retryKey]);
  launch(t, "daily");
  await flush();
  die(t, 60, 800);
  t.pending[0].fail();
  await flush();
  t.env.activeRunToken = "late"; // the token answer lands after the first submit
  last(t, "showGameOverSubmitError")();
  t.call.showGameOverUi();
  check("a redraw waits for the Retry already out", t.pending.length === 2, t.pending.length);
  t.pending[1].fail();
  await flush();
  t.call.showGameOverUi();
  check("Retry and a redraw keep the id of the first submit", /^[0-9a-f-]{36}$/.test(t.pending[0].run.retryKey) && id(1) === id(0) && id(2) === id(0), t.pending.map((p) => p.run));
  t.pending[2].ok(answer(7));
  await flush();
  t.call.showGameOverUi();
  await flush();
  check("a redraw of a saved run shows its rank and sends nothing", t.pending.length === 3 && t.ui.setGameOverRank?.length === 2, t.ui.setGameOverRank?.length);
  launch(t, "daily");
  await flush();
  die(t, 60, 800);
  check("the next launch, with the same numbers, gets its own", /^[0-9a-f-]{36}$/.test(t.pending[3].run.retryKey) && id(3) !== id(0), t.pending[3].run);
  t.env.token = "tok";
  launch(t, "daily");
  await flush();
  die(t, 60, 800);
  check("a launch with a run token sends that and no id", t.pending[4].run.runToken === "tok" && !t.pending[4].run.retryKey, t.pending[4].run);
  launch(t, "daily");
  await flush();
  die(t, 10, 80);
  check("a refunded run is not a Daily and sends no id", !("retryKey" in t.pending[5].run) && !t.pending[5].run.daily, t.pending[5].run);

  // a guest save still open when the next flight launches must not lend it its name
  seed({ ...SEED, used: 0 });
  const g = boot({ safeRetryOn: () => true });
  g.env.api.signedIn = false;
  g.env.api.user = null;
  let signup: () => void = noop;
  g.env.api.guestSignup = () => new Promise<boolean>((ok) => (signup = () => {
    g.env.api.signedIn = true;
    g.env.api.user = { callsign: "Pilot", country: "CA" };
    ok(false);
  }));
  g.env.guessCountry = () => "CA";
  launch(g, "daily");
  await flush();
  die(g, 60, 800);
  void last(g, "showGameOverGuestPrompt").onSave("Pilot");
  launch(g, "daily");
  signup();
  await flush();
  die(g, 60, 900);
  const [older, newer] = g.pending.map((p) => p.run);
  check("a save that outlives its result keeps its own id", older.score === 800 && newer.score === 900 && !!older.retryKey && !!newer.retryKey && older.retryKey !== newer.retryKey, [older, newer]);
});

await scenario("archive result", async () => {
  seed({ ...SEED, used: 3, best: { ...SEED.best, score: 2000 } });
  const t = boot({ fair: true });
  launch(t, "archive");
  die(t, 60, 120);
  const shown = last(t, "showGameOver");
  check("archive medal is this run's, not today's best", shown.dailyMedal.tier === "copper", shown.dailyMedal);
  check("archive retry is not capped by today's attempts", shown.attemptsLeft === undefined, shown.attemptsLeft);
  t.pending[0].ok(answer(7));
  await flush();
  await t.call.shareCurrent("square");
  const text = buildShareText(t.env.shared[0]);
  check(
    "archive share names its own patrol, with no attempt or rank of today",
    text.includes(`ORION Patrol #${dailyNumber() - 8}\n`) && !/attempt|today/.test(text) && text.includes("120 pts"),
    text,
  );
  t.call.quitToMenu();
  await t.call.shareCurrent("square");
  check("back in the lobby, share is today's best", t.env.shared[1].score === 2000 && t.env.shared[1].rank === 2, t.env.shared[1]);

  seed();
  const low = boot();
  launch(low, "archive");
  die(low, 20, 10);
  await flush();
  const hint = last(low, "showGameOver").dailyMedal.hint;
  check("archive goal line never says today", hint === "90 pts to COPPER" && !low.ui.setGameOverGoalLine, hint);
});

await scenario("archive with no daily flown", async () => {
  seed(null);
  const t = boot();
  launch(t, "archive");
  die(t, 60, 800);
  t.pending[0].ok(answer(7));
  await flush();
  check("archive before any daily creates no entry for today", today() === null, today());
});

await scenario("late archive answers", async () => {
  seed();
  const t = boot();
  launch(t, "archive");
  die(t, 60, 800);
  t.call.quitToMenu();
  t.pending[0].ok(answer(9));
  await flush();
  check("late archive answer in the lobby leaves today alone", same(today(), SEED), today());

  seed();
  const u = boot();
  launch(u, "archive");
  die(u, 60, 800);
  u.call.quitToMenu();
  launch(u, "daily");
  die(u, 60, 400);
  const before = today();
  u.pending[0].ok(answer(9));
  await flush();
  check("late archive answer on a daily result changes nothing", same(today(), before) && u.env.lastRunShare.rank === null, today());
  check("late archive answer never paints the daily result", !u.ui.setGameOverRank, u.ui.setGameOverRank);
  u.pending[1].ok(answer(4));
  await flush();
  check("the daily's own answer still lands", today().best.rank === 4 && u.env.lastRunShare.rank === 4 && last(u, "setGameOverRank")?.primaryRank === 4, today());
});

await scenario("daily", async () => {
  seed();
  const t = boot();
  launch(t, "daily");
  check("daily launch spends an attempt", today().used === 3, today());
  die(t, 14.99, 800);
  // the launch put the pilot's name on the record, and `adopted` the two attempts that had none
  check("daily 14.99s is refunded and not recorded", same(today(), { ...SEED, owner: "pilot", adopted: 2 }), today());

  seed();
  const u = boot({ gold: false });
  launch(u, "daily");
  die(u, 15, 800);
  check("daily 15s counts and becomes today's best", today().used === 3 && today().best.score === 800 && today().best.attempt === 3, today());
  check("daily result shows today's attempts left", last(u, "showGameOver").attemptsLeft === 0);
  check("daily submits its own date as a live launch", u.pending[0].run.daily === true && u.pending[0].run.dailyDate === TODAY && u.pending[0].run.liveLaunch === true, u.pending[0].run);
  u.pending[0].ok(answer(1));
  await flush();
  check("daily rank reaches today and the share", today().best.rank === 1 && u.env.lastRunShare.rank === 1, today());
  await u.call.shareCurrent("square");
  check("daily share keeps number, rank and attempt", new RegExp(`#${dailyNumber()}\\n[\\s\\S]*#1 today[\\s\\S]*attempt 3/3`).test(buildShareText(u.env.shared[0])), buildShareText(u.env.shared[0]));

  seed();
  const w = boot();
  launch(w, "daily");
  die(w, 30, 200);
  w.pending[0].ok(answer(5));
  await flush();
  check("a worse daily keeps the best and refreshes its rank", today().best.score === 300 && today().best.rank === 5 && today().best.attempt === 1, today());
});

await scenario("rejected archive launch", async () => {
  seed();
  const t = boot({
    calendarMonth: null, ensureSessionRecording: noop, loadChallengeContext: () => null,
    sessionStorage: {}, arrivalChallengeCode: null, shouldSkipFirstFlightForChallenge: () => false,
    shouldStartFirstFlight: () => false, loadFirstFlightDone: () => true, loadRunCount: () => 2,
    TiltControl: { supported: () => false }, controls: {}, shouldShowControlModal: () => false, doLaunch: noop,
  });
  t.env.api.online = false;
  t.call.playArchiveDay(PAST);
  check("offline archive refused", t.ui.toast?.length === 1 && !t.env.pendingDaily);
  t.env.api.online = true;
  t.call.beginLaunch(true);
  check("Daily after reconnect uses today's patrol", t.env.pendingDaily && t.call.currentPatrolDateStr() === TODAY, t.call.currentPatrolDateStr());
});

await scenario("late answers with unchanged best", async () => {
  for (const score of [800, 500]) {
    seed(null);
    const t = boot();
    launch(t, "daily");
    die(t, 60, 800);
    launch(t, "daily");
    die(t, 50, score);
    t.pending[1].ok(answer(3));
    await flush();
    const latest = today();
    t.pending[0].ok(answer(2));
    await flush();
    check("older rank cannot overwrite newer rank after " + (score === 800 ? "tie" : "lower score"), latest.best.rank === 3 && same(today(), latest), today());
  }
});

await scenario("guest save after syncing a pilot", async () => {
  for (const best of [0, 900]) {
    seed({ ...SEED, owner: "previous" });
    const t = boot({ guessCountry: () => "CA" });
    t.env.api.signedIn = false;
    t.env.api.user = null;
    t.env.api.guestSignup = async (callsign: string) => {
      Object.assign(t.env.api, { signedIn: true, user: { callsign, country: "CA" }, isGuest: true });
      save.syncDailyAttemptsFromServer({ date: TODAY, used: best ? 1 : 0, best }, callsign);
      return best > 0;
    };
    launch(t, "daily");
    die(t, 30, 500);
    await flush();
    const saving = last(t, "showGameOverGuestPrompt").onSave("NewPilot");
    await flush();
    t.pending[0].ok(answer(4));
    await saving;
    const saved = today();
    check("guest save after sync with best " + best, saved.owner === "newpilot" &&
      saved.best?.score === Math.max(500, best) && saved.best.rank === 4, saved);
  }
});

await scenario("late rank after pilot change", async () => {
  seed({ ...SEED, owner: "pilot" });
  const t = boot();
  launch(t, "daily");
  die(t, 30, 500);
  t.call.quitToMenu();
  save.syncDailyAttemptsFromServer({ date: TODAY, used: 1, best: 500 }, "Other");
  const other = today();
  t.pending[0].ok(answer(2));
  await flush();
  check("equal score on another pilot never inherits the late rank", same(today(), other), today());
});

await scenario("sharing a result after switching accounts", async () => {
  seed();
  const t = boot({ challengeShareExtras: () => ({ challengeUrl: "wrong-link" }) });
  Object.assign(t.env.api, { signIn: {}, joinedAt: 1 });
  launch(t, "daily");
  die(t, 30, 500);
  t.pending[0].ok(answer(2));
  await flush();
  Object.assign(t.env.api, { signIn: {}, joinedAt: 2, user: { callsign: "Other", country: "CA" } });
  await t.call.shareCurrent("square");
  const card = t.env.shared.at(-1);
  check("result keeps the original name and rank without the new pilot's link",
    card.callsign === "Pilot" && card.rank === 2 && !card.challengeUrl, card);
});

await scenario("late rank when a callsign moves", async () => {
  const cases: [string, object, string, number, number | null][] = [
    ["another account with the same callsign never inherits it", { owner: "pilot", ownerSince: 1 }, "Pilot", 2, null],
    ["the same account keeps it after a rename", { owner: "pilot", ownerSince: 1 }, "Comet", 1, 2],
    ["a record from an older bundle keeps it by callsign", { owner: "pilot" }, "Pilot", 1, 2],
  ];
  for (const [name, owner, callsign, since, rank] of cases) {
    seed({ ...SEED, ...owner });
    const t = boot();
    launch(t, "daily");
    die(t, 30, 500);
    t.call.quitToMenu();
    save.syncDailyAttemptsFromServer({ date: TODAY, used: 1, best: 500 }, callsign, since);
    t.pending[0].ok(answer(2));
    await flush();
    check(`late rank: ${name}`, today().best.score === 500 && today().best.rank === rank, today());
  }
});

await scenario("late daily answers", async () => {
  seed();
  const t = boot();
  launch(t, "daily");
  die(t, 60, 800);
  launch(t, "daily");
  Object.assign(t.env.world, { score: 5000, time: 9 });
  t.pending[0].ok(answer(1));
  await flush();
  check("late daily rank lands on its own score, not the live run's", today().best.score === 800 && today().best.rank === 1 && today().best.attempt === 3 && today().used === 4, today());
  check("late daily answer paints nothing mid-run", !t.ui.setGameOverRank);

  seed();
  const u = boot();
  launch(u, "daily");
  die(u, 60, 800);
  launch(u, "daily");
  die(u, 60, 900);
  u.pending[1].ok(answer(1));
  await flush();
  u.pending[0].ok(answer(6));
  await flush();
  check("out-of-order answers: the better run keeps its rank", today().best.score === 900 && today().best.rank === 1, today());

  seed();
  const f = boot();
  launch(f, "daily");
  die(f, 60, 800);
  launch(f, "daily");
  die(f, 60, 900);
  f.pending[0].fail();
  await flush();
  check("a late failure does not paint on the next result", !f.ui.showGameOverSubmitError);
  f.pending[1].fail();
  await flush();
  check("its own failure still offers a retry", f.ui.showGameOverSubmitError?.length === 1);

  seed();
  const m = boot();
  launch(m, "daily");
  die(m, 60, 800);
  clock += 86_400_000;
  m.pending[0].ok(answer(1));
  await flush();
  check("an answer after midnight does not seed the new day", save.loadDailyAttempts().best === null, save.loadDailyAttempts());
});

await scenario("native archive", async () => {
  seed();
  const t = boot({ IS_NATIVE_PLAY: true, NATIVE_ARCHIVE: true, NATIVE_PATROL_DATE: PAST, emitNativePlayGameOver: async () => {}, postNativeLeave: noop });
  launch(t, "daily");
  die(t, 14.99, 800);
  t.pending[0].ok(answer(null));
  launch(t, "daily");
  die(t, 15, 800);
  t.pending[1].ok(answer(7));
  await flush();
  check("archive opened by ?date= leaves today alone on both sides of 15s", same(today(), SEED), today());
});

// --- Midnight Pacific: a run launched on D and finished on D+1 stays on D. ---
const NEXT = "2026-12-19";
const MIDNIGHT = RealDate.parse("2026-12-19T08:00:00Z");
const history = (date: string): any =>
  JSON.parse(store.get("orion.dailyHistory") ?? "[]").find((d: any) => d.date === date) ?? null;
/** Launch `before` seconds ahead of midnight, then land `after` seconds past it. */
function overMidnight(t: Tab, kind: "daily" | "archive" | "unranked", time: number, score: number, before = 15, after = 15): void {
  clock = MIDNIGHT - before * 1000;
  launch(t, kind);
  clock = MIDNIGHT + after * 1000;
  die(t, time, score);
}
/** The server found no copy of the run, unless `unfiled` is false. */
const closedError = (code: string, unfiled = true): unknown => new ApiError("closed", 403, code, 0, unfiled);

for (const gold of [false, true]) {
  const tier = gold ? "gold" : "free";
  await scenario(`rollover ${tier}`, async () => {
    seed({ ...SEED, used: 1 });
    const t = boot({ gold, token: "tok", challengeAllowed: () => true, prefetchChallengeMint: async () => void t.env.minted++, minted: 0 });
    overMidnight(t, "daily", 30, 500);
    const sent = t.pending[0].run;
    check(`${tier}: the submit names the launch day`, sent.daily === true && sent.dailyDate === TODAY && sent.liveLaunch === true, sent);
    check(`${tier}: seed, mutators, orders and token claim are the launch day's`,
      t.env.seeds[0] === hashString(`orion-daily-${TODAY}`) && t.env.flown[0].date === TODAY &&
        sent.mutator === getMutatorsForDateStr(TODAY).map((m: any) => m.id).join(",") &&
        t.env.started[0].patrolDate === TODAY && t.env.mints[0] === TODAY, [t.env.seeds, t.env.flown, t.env.mints]);
    check(`${tier}: the new day starts untouched`, same(save.loadDailyAttempts(), { date: NEXT, used: 0, best: null }), save.loadDailyAttempts());
    check(`${tier}: attempt and best are on the launch day`, history(TODAY)?.attemptsUsed === 2 && history(TODAY)?.best?.score === 500 && history(TODAY)?.best?.attempt === 2, history(TODAY));
    const shown = last(t, "showGameOver");
    check(`${tier}: the result is tagged with the closed patrol and its mutators`, shown.patrolDate === TODAY && same(shown.mutatorNames, getMutatorsForDateStr(TODAY).map((m: any) => m.name)), shown);
    check(`${tier}: the next launch has a full budget`, shown.attemptsLeft === (gold ? undefined : 3), shown.attemptsLeft);
    t.pending[0].ok(answer(4));
    await flush();
    check(`${tier}: the rank lands on the launch day only`, history(TODAY)?.best?.rank === 4 && save.loadDailyAttempts().best === null, history(TODAY));
    check(`${tier}: the rank slot names the closed patrol`, last(t, "setGameOverRank")?.primaryLabel === "Dec 18 Patrol", last(t, "setGameOverRank"));
    check(`${tier}: no challenge link is minted for the new day`, t.env.minted === 0, t.env.minted);
    await t.call.shareCurrent("square");
    const text = buildShareText(t.env.shared[0]);
    check(`${tier}: the share keeps the patrol number and claims no rank today`, text.includes(`#${dailyNumber() - 1}\n`) && !/today/.test(text), text);

    t.env.pendingUnranked = false;
    t.call.startRun();
    check(`${tier}: the next launch flies and spends the new patrol`, t.call.currentPatrolDateStr() === NEXT && t.env.runPatrolDate === NEXT &&
      t.env.seeds[1] === hashString(`orion-daily-${NEXT}`) && today().date === NEXT && today().used === 1 && today().best === null, today());
    check(`${tier}: the launch day record survives it`, history(TODAY)?.attemptsUsed === 2 && history(TODAY)?.best?.rank === 4, history(TODAY));
  });
}

for (const time of [14.99, 15]) {
  await scenario(`rollover ${time}s`, async () => {
    seed({ ...SEED, used: 1 });
    const t = boot({ gold: false });
    clock = MIDNIGHT - 5000;
    launch(t, "daily");
    clock = MIDNIGHT + 10_000;
    // another tab already flew the new patrol, and moved the launch day to history with its owner
    store.set("orion.dailyHistory", JSON.stringify([{ date: TODAY, attemptsUsed: 2, best: SEED.best, owner: today().owner }]));
    store.set("orion.dailyAttempts", JSON.stringify({ date: NEXT, used: 1, best: { ...SEED.best, score: 50 } }));
    const fresh = today();
    die(t, time, 900);
    const free = time < 15;
    check(`rollover ${time}s: the new day is neither refunded nor overwritten`, same(today(), fresh), today());
    check(`rollover ${time}s: the launch day gets ${free ? "its attempt back" : "the result"}`,
      history(TODAY).attemptsUsed === (free ? 1 : 2) && history(TODAY).best.score === (free ? 300 : 900), history(TODAY));
    check(`rollover ${time}s: ${free ? "not filed as a daily" : "filed as a daily"}`,
      t.pending[0].run.daily === (free ? undefined : true) && t.pending[0].run.liveLaunch === (free ? undefined : true), t.pending[0].run);
  });
}

await scenario("rollover refusals", async () => {
  for (const code of ["PATROL_EXPIRED", "PREMIUM_REQUIRED", "RUN_TOKEN_EXPIRED"]) {
    seed();
    const t = boot({ gold: false });
    overMidnight(t, "daily", 30, 500);
    t.pending[0].fail(new ApiError("slow down", 429));
    await flush();
    last(t, "showGameOverSubmitError")();
    check(`${code}: a retry sends the same run to the same board`, t.pending[1].run === t.pending[0].run && t.pending[1].run.dailyDate === TODAY);
    t.pending[1].fail(closedError(code));
    await flush();
    check(`${code}: told the patrol closed, no further retry`, last(t, "showGameOverPatrolClosed") === TODAY && t.ui.showGameOverSubmitError.length === 1 && !t.ui.setGameOverRank && t.pending.length === 2, t.ui);
    check(`${code}: the new day stays clean`, save.loadDailyAttempts().used === 0 && save.loadDailyAttempts().best === null);
  }
  seed();
  const a = boot();
  launch(a, "archive");
  die(a, 60, 800);
  a.pending[0].fail(closedError("PREMIUM_REQUIRED"));
  await flush();
  check("an archive refusal is not worded as a closed live patrol", !a.ui.showGameOverPatrolClosed && a.ui.showGameOverSubmitError?.length === 1);
});

await scenario("rollover after a lost reply", async () => {
  seed();
  const t = boot({ gold: false });
  overMidnight(t, "daily", 30, 500);
  t.pending[0].fail();
  await flush();
  check("a lost reply offers the same run again", last(t, "showGameOverSubmitError") && t.ui.showGameOverSubmitError[0][1] === true);
  last(t, "showGameOverSubmitError")();
  t.pending[1].fail(closedError("PATROL_EXPIRED", false));
  await flush();
  check("a closed patrol alone does not prove the lost one was not saved", t.pending[1].run === t.pending[0].run && !t.ui.showGameOverPatrolClosed && /not confirmed/.test(last(t, "showGameOverSignIn")), t.ui);
  t.call.showGameOverUi();
  check("and nothing sends it again", t.pending.length === 2, t.pending.length);
});

await scenario("rollover with the result already up", async () => {
  seed({ ...SEED, used: 0, best: null });
  const t = boot({ gold: false });
  clock = MIDNIGHT - 60_000;
  launch(t, "daily");
  clock = MIDNIGHT - 2000;
  die(t, 50, 700);
  clock = MIDNIGHT + 2000;
  t.pending[0].ok(answer(3));
  await flush();
  check("a delayed answer ranks the launch day, not the new one", t.pending[0].run.dailyDate === TODAY && history(TODAY)?.best?.rank === 3 && save.loadDailyAttempts().best === null, history(TODAY));
});

await scenario("delayed rank with a stored owner", async () => {
  for (const switched of [false, true]) {
    seed({ ...SEED, owner: "pilot", used: 1 });
    const t = boot({ gold: false });
    clock = MIDNIGHT - 61_000;
    launch(t, "daily");
    clock = MIDNIGHT - 1000;
    die(t, 60, 750);
    if (switched) save.syncDailyAttemptsFromServer({ date: TODAY, used: 1, best: 750 }, "Other");
    clock = MIDNIGHT + 2000;
    save.useDailyAttempt();
    const next = today();
    t.pending[0].ok(answer(7));
    await flush();
    check("rank follows the same pilot across reset, switched=" + switched,
      history(TODAY)?.best?.rank === (switched ? null : 7) && same(today(), next), history(TODAY));
    clock += 86_400_000;
    save.loadDailyAttempts();
    check("older calendar days keep no owner", !history(TODAY)?.owner);
  }
});

await scenario("device ahead of server", async () => {
  seed();
  const t = boot({ gold: false });
  launch(t, "daily");
  die(t, 30, 500);
  t.pending[0].fail(closedError("CREW_REQUIRED"));
  await flush();
  check("a future patrol has a date warning without a network retry",
    last(t, "showGameOverPatrolClosed") === TODAY && t.ui.showGameOverPatrolClosed[0][1] === true && !t.ui.showGameOverSubmitError);
});

await scenario("guest types a name across reset", async () => {
  seed(null);
  const t = boot({ gold: false, guessCountry: () => "CA" });
  let signups = 0;
  Object.assign(t.env.api, { signedIn: false, user: null, guestSignup: async () => { signups++; return false; } });
  clock = MIDNIGHT - 31_000;
  launch(t, "daily");
  clock = MIDNIGHT - 1000;
  die(t, 30, 500);
  await flush();
  clock = MIDNIGHT + 1000;
  const saving = last(t, "showGameOverGuestPrompt").onSave("New");
  await flush();
  check("a stale form cannot create a guest for an ineligible result",
    !signups && !t.pending.length && last(t, "showGameOverPatrolClosed") === TODAY);
  if (!t.pending.length) await saving;
});

await scenario("rollover guest", async () => {
  for (const [token, lateOn] of [[null, true], ["tok", false], ["tok", true]] as const) {
    seed(null);
    const t = boot({ gold: false, token, lateOn, guessCountry: () => "CA" });
    Object.assign(t.env.api, { signedIn: false, user: null, guestSignup: async () => (Object.assign(t.env.api, { signedIn: true, user: { callsign: "New", country: "CA" } }), false) });
    clock = MIDNIGHT - 15_000;
    launch(t, "daily");
    await flush();
    clock = MIDNIGHT + 15_000;
    die(t, 30, 500);
    await flush();
    const can = token !== null && lateOn;
    check(`guest token=${token} switch=${lateOn}: ${can ? "asked for a name" : "told it closed, no signup"}`, !!t.ui.showGameOverGuestPrompt === can && !!t.ui.showGameOverPatrolClosed === !can, t.ui);
    if (!can) continue;
    check("guest over midnight sees no provisional rank", last(t, "showGameOverGuestPrompt").awaitingRank === false && !t.ui.setGameOverGuestRank);
    const saving = last(t, "showGameOverGuestPrompt").onSave("New");
    await flush();
    t.pending[0].fail(closedError("PATROL_EXPIRED"));
    await saving;
    check("guest refused as expired is told so", last(t, "showGameOverPatrolClosed") === TODAY);
  }
});

await scenario("rollover archive, native and practice", async () => {
  seed();
  const a = boot();
  overMidnight(a, "archive", 60, 800);
  check("an archive run over midnight is still that archive, never a live launch", a.pending[0].run.dailyDate === PAST && a.pending[0].run.liveLaunch === undefined && a.env.mints[0] === undefined);
  check("and touches neither day", history(TODAY)?.attemptsUsed === 2 && history(TODAY)?.best?.score === 300 && save.loadDailyAttempts().used === 0, history(TODAY));

  seed({ ...SEED, used: 0, best: null });
  const n = boot({ gold: false, IS_NATIVE_PLAY: true, NATIVE_PATROL_DATE: TODAY, NATIVE_ARCHIVE: false, emitNativePlayGameOver: async () => {}, postNativeLeave: noop });
  overMidnight(n, "daily", 30, 500);
  check("native live launch stays live over midnight", n.pending[0].run.dailyDate === TODAY && n.pending[0].run.liveLaunch === true && history(TODAY)?.best?.score === 500, n.pending[0].run);
  launch(n, "daily");
  check("native relaunch flies the new patrol", n.env.runPatrolDate === NEXT && today().date === NEXT && today().used === 1, n.env.runPatrolDate);

  const full = { ...SEED, used: 3 };
  seed(full);
  const u = boot({ gold: false, fair: true });
  overMidnight(u, "unranked", 60, 900);
  check("practice over midnight changes neither day and submits nothing", u.pending.length === 0 && history(TODAY)?.best?.score === 300 && save.loadDailyAttempts().used === 0, history(TODAY));

  seed(full);
  const w = boot({ gold: false, fair: true });
  clock = MIDNIGHT + 500;
  launch(w, "unranked");
  check("practice picked before midnight but started after it goes back to the lobby", w.env.state === "menu" && w.env.seeds.length === 0 && save.loadDailyAttempts().used === 0, w.env.state);

  seed();
  const p = boot({ PREVIEW_ACTIVE: true });
  overMidnight(p, "daily", 60, 900);
  check("a preview over midnight records and submits nothing", p.pending.length === 0 && history(TODAY)?.best?.score === 300 && save.loadDailyAttempts().best === null, history(TODAY));
});

await scenario("a guest's stale tab at the reset", async () => {
  for (const time of [10, 60]) {
    // another tab's pilot adopted this guest's first attempt; the second launch crosses midnight
    seed({ date: TODAY, used: 1, best: null, owner: "bravo", adopted: 1 });
    const t = boot({ gold: false });
    Object.assign(t.env.api, { signIn: {}, user: null, signedIn: false, holdsSession: false, sessionReplaced: true });
    overMidnight(t, "daily", time, 500);
    check(`guest over midnight ${time}s: the closed day of the other pilot is as it was`, history(TODAY)?.attemptsUsed === 1 && !history(TODAY)?.best, history(TODAY));
    check(`guest over midnight ${time}s: nothing is refunded or spent on the new day`, save.loadDailyAttempts().used === 0 && t.call.rankedAttemptsLeft() === 3, save.loadDailyAttempts());
    launch(t, "daily");
    check(`guest over midnight ${time}s: the next launch counts on the new day, on this page`, t.call.rankedAttemptsLeft() === 2 && save.loadDailyAttempts().used === 0, t.env.api.signIn);
    die(t, 10, 80);
    check(`guest over midnight ${time}s: and is handed back there`, t.call.rankedAttemptsLeft() === 3 && history(TODAY)?.attemptsUsed === 1, t.env.api.signIn);
  }
});

await scenario("sandboxed runs", async () => {
  const full = { ...SEED, used: 3 };
  for (const time of [14.99, 15]) {
    seed(full);
    const t = boot({ gold: false, fair: true });
    launch(t, "unranked");
    die(t, time, 800);
    check(`unranked ${time}s: today unchanged, nothing submitted`, same(today(), full) && t.pending.length === 0 && last(t, "showGameOver").unranked === true, today());

    seed();
    const p = boot({ PREVIEW_ACTIVE: true });
    launch(p, "daily");
    die(p, time, 800);
    check(`preview ${time}s: today unchanged, nothing submitted`, same(today(), SEED) && p.pending.length === 0, today());
  }
});

// --- from the press to the flight: the briefing and the warp belong to the pilot who pressed ---

/** A new sign-in on the page (null: signed out). The same callsign is the same account. */
function as(t: Tab, callsign: string | null): void {
  Object.assign(t.env.api, {
    signIn: {}, user: callsign ? { callsign, country: "CA" } : null, joinedAt: callsign ? callsign.length : null,
    holdsSession: !!callsign, signedIn: !!callsign, accountPending: false, sessionReplaced: false,
  });
}
/** A session whose account is not known yet, and then /api/me refusing it: the page is a guest's. */
function unnamed(t: Tab): void {
  Object.assign(t.env.api, { signIn: {}, user: null, joinedAt: null, holdsSession: true, signedIn: false, accountPending: true });
}
function refuse(t: Tab): void {
  t.env.api.signIn.refused = true;
  Object.assign(t.env.api, { signIn: { refused: true }, holdsSession: false, accountPending: false });
}
type Wait = "briefing" | "warp" | "retry warp";
/** Patrol dates main.ts marked as briefed, in order. */
const briefedSeen: string[] = [];
/** Press, stop in the briefing or the warp, let `change` happen, then let the launch finish. */
async function pressed(when: Wait, t: Tab, change: () => void, go = true): Promise<void> {
  let answer: (go: boolean) => void = noop;
  // recordSeen: main.ts marks the briefed day itself once its launch is over (merged briefing.ts writes nothing)
  const recordSeen = (c: { patrolDate: string }) => void briefedSeen.push(c.patrolDate);
  t.env.briefing = { shouldShow: () => when === "briefing", maybeShowBriefing: () => new Promise<boolean>((r) => (answer = r)), recordSeen };
  t.call.doLaunch(when === "retry warp");
  if (t.env.started.length || (when === "briefing" ? !t.env.briefingOpen : t.env.state !== "launching")) throw new Error("not waiting");
  change();
  answer(go);
  await flush();
  t.env.briefing = { shouldShow: () => false, recordSeen };
  for (let i = 0; i < 4; i++) t.call.warpFrame(1.1);
  await flush();
}
const flights = (t: Tab): number => t.env.started.length;
const atRest = (t: Tab): boolean => t.env.state === "menu" && t.env.fx === null && t.env.launchCheck === null && !t.env.briefingOpen;
const setUsed = (used: number): void => void store.set("orion.dailyAttempts", JSON.stringify({ ...today(), used }));

for (const when of ["briefing", "warp", "retry warp"] as const) {
  const ready = (who: string | null, used = 1, over: Env = {}): Tab => {
    seed({ ...SEED, used });
    const t = boot({ gold: false, pendingDaily: true, state: when === "retry warp" ? "gameover" : "menu", ...over });
    as(t, who);
    return t;
  };

  for (const [name, who, change] of [
    ["a guest", null, noop],
    ["a pilot", "First", noop],
    ["a pilot renamed meanwhile", "First", (t) => (t.env.api.user = { callsign: "Renamed", country: "CA" })],
    ["a pilot whose profile is read again", "First", (t) => (t.env.api.user = { ...t.env.api.user })],
    ["the same pilot signed in again", "First", (t) => as(t, "First")],
    ["a pilot who flew once elsewhere, with one left", "First", () => setUsed(2)],
  ] as [string, string | null, (t: Tab) => unknown][]) {
    await scenario(`${when}: ${name} flies once`, async () => {
      const t = ready(who);
      let before = 1;
      await pressed(when, t, () => {
        change(t);
        before = today().used;
      });
      check(`${when}: ${name} flies once`, flights(t) === 1 && t.env.state === "playing" && t.env.launchCheck === null && today().used === before + 1, [flights(t), t.env.state, today()]);
    });
  }

  for (const [name, who, change, spent] of [
    ["a guest, then a pilot signs in", null, (t) => as(t, "Second"), false],
    ["a pilot, then another", "First", (t) => as(t, "Second"), false],
    ["a pilot who signs out", "First", (t) => as(t, null), false],
    ["the last attempt flown elsewhere", "First", () => setUsed(3), true],
    ["a guest's last attempt flown in another tab", null, () => setUsed(3), true],
  ] as [string, string | null, (t: Tab) => unknown, boolean][]) {
    await scenario(`${when}: ${name}`, async () => {
      const t = ready(who, 2);
      await pressed(when, t, () => change(t));
      check(`${when}: ${name}: back in the lobby with no flight, attempt or token`, flights(t) === 0 && atRest(t) && t.env.mints.length === 0 && t.env.pageFlights.length === 0 && today().used === (spent ? 3 : 2), [t.env.state, t.env.fx, today()]);
      t.env.pendingDaily = true;
      await pressed("warp", t, noop).catch(noop);
      check(`${when}: ${name}: the next press ${spent ? "is refused" : "flies"}`, flights(t) === (spent ? 0 : 1) && today().used === 3, [flights(t), today()]);
    });
  }

  await scenario(`${when}: what spends no attempt`, async () => {
    for (const [name, over, flies] of [
      ["training", { pendingDaily: false, pendingTraining: true }, "runIsTraining"],
      ["First Flight", { pendingTraining: true, pendingFirstFlight: true }, "runIsFirstFlight"],
      ["archive", { webArchiveDate: PAST }, "runIsDaily"],
      ["classic", { DAILY_ONLY: false, pendingDaily: false }, "started"],
    ] as [string, Env, string][]) {
      const t = ready("First", 2, over);
      await pressed(when, t, () => setUsed(3));
      check(`${when}: ${name} still flies when the last attempt goes meanwhile`, flights(t) === 1 && !!t.env[flies] && today().used === 3, [t.env.state, today()]);
      if (name === "archive") check(`${when}: archive keeps its date`, t.env.runPatrolDate === PAST, t.env.runPatrolDate);
    }
    const practice = ready("First", 3, { fair: true, pendingUnranked: true });
    await pressed(when, practice, noop);
    check(`${when}: practice flies and spends nothing`, flights(practice) === 1 && practice.env.runIsUnranked && today().used === 3, today());
    const classic = ready("First", 1, { DAILY_ONLY: false, pendingDaily: false });
    await pressed(when, classic, () => as(classic, "Second"));
    check(`${when}: a classic flight is not handed to another pilot either`, flights(classic) === 0 && atRest(classic), classic.env.state);
    // an archive day can launch before the account is known, but not once the server has refused that session
    for (const [next, want, refused] of [["loading", 1, false], [null, 0, true], ["Second", 0, true]] as const) {
      const t = ready(null, 1, { webArchiveDate: PAST });
      unnamed(t);
      await pressed(when, t, () => {
        if (!refused) return;
        refuse(t);
        if (next) as(t, next);
      });
      const what = !refused ? "still loading flies its archive day" : next ? "does not pass its launch to the next pilot" : "flies no archive day as a guest";
      check(`${when}: a session ${refused ? "refused meanwhile " : ""}${what}`, flights(t) === want, [flights(t), t.env.state]);
      if (refused && !next) {
        check(`${when}: the refused archive launch spends, mints and hands over nothing`,
          atRest(t) && t.env.mints.length === 0 && t.env.pageFlights.length === 0 && today().used === 1, [t.env.state, t.env.mints, today()]);
      }
    }
  });

  await scenario(`${when}: midnight`, async () => {
    const daily = ready("First", 2);
    const closed = today();
    briefedSeen.length = 0;
    await pressed(when, daily, () => (clock += 86_400_000));
    if (when === "briefing") {
      // The briefing up showed the patrol that has just closed: its launch stops, with no attempt, token or
      // briefed mark for the new patrol. The next press briefs the patrol now live, and flies it.
      check(`${when}: a Daily briefed before midnight does not fly the new patrol`,
        flights(daily) === 0 && atRest(daily) && daily.env.mints.length === 0 && same(today(), closed) &&
          save.loadDailyAttempts().used === 0 && !briefedSeen.length,
        [flights(daily), daily.env.state, daily.env.mints, today(), briefedSeen]);
      await pressed(when, daily, noop);
      check(`${when}: the next press briefs and flies the new patrol`,
        flights(daily) === 1 && daily.env.runPatrolDate === "2026-12-19" && today().used === 1 && same(briefedSeen, ["2026-12-19"]),
        [daily.env.runPatrolDate, today(), briefedSeen]);
    } else {
      check(`${when}: a Daily pressed before midnight flies the new patrol`, flights(daily) === 1 && daily.env.runPatrolDate === "2026-12-19" && today().used === 1, [daily.env.runPatrolDate, today()]);
    }
    const practice = ready("First", 3, { fair: true, pendingUnranked: true });
    await pressed(when, practice, () => (clock += 86_400_000));
    check(`${when}: practice pressed before midnight goes back to the lobby`, flights(practice) === 0 && atRest(practice) && save.loadDailyAttempts().used === 0, practice.env.state);
  });

  if (when !== "briefing") {
    await scenario(`${when}: app`, async () => {
      const t = ready("First", 2, { IS_NATIVE_PLAY: true, state: when === "warp" ? "gate" : "gameover" });
      await pressed(when, t, () => as(t, "Second"));
      check(`${when}: the app goes back to Home once, and later frames start nothing`, t.env.leaves === 1 && flights(t) === 0 && atRest(t) && today().used === 2, [t.env.leaves, flights(t), t.env.state]);
    });
  }
}

await scenario("briefing: Back", async () => {
  seed({ ...SEED, used: 1 });
  const t = boot({ gold: false, pendingDaily: true });
  as(t, "First");
  await pressed("briefing", t, noop, false);
  check("briefing: Back spends nothing and holds nothing", flights(t) === 0 && atRest(t) && today().used === 1, [t.env.state, today()]);
  as(t, "Second");
  await pressed("warp", t, noop);
  check("briefing: after Back, the next pilot's own press flies", flights(t) === 1 && today().used === 2, [flights(t), today()]);
});

// --- Restart on Pause: the paused flight is kept until the new one really starts ---
// The real Pause screen and its callbacks, launch, warp, day record and result. The DOM, rows and account are stand-ins.

class El {
  className = "";
  textContent = "";
  innerHTML = "";
  disabled = false;
  style = {};
  dataset = {};
  children: El[] = [];
  clicks: (() => void)[] = [];
  classList = { add: (c: string) => void (this.className += ` ${c}`), contains: (c: string) => this.className.split(" ").includes(c) };
  get lastElementChild(): El | null {
    return this.children.at(-1) ?? null;
  }
  appendChild(c: El): void {
    this.children.push(c);
  }
  addEventListener(type: string, f: () => void): void {
    if (type === "click") this.clicks.push(f);
  }
  focus(): void {
    page.activeElement = this;
  }
}
const page: Env = { activeElement: null, createElement: () => new El() };
Object.assign(globalThis, {
  document: page, location: { search: "", hostname: "x" },
  window: { innerWidth: 900, matchMedia: () => ({ matches: false }), addEventListener: noop, location: { search: "", hostname: "x" } },
});

type Kind = "daily" | "archive" | "unranked" | "training" | "first flight" | "classic";
const COST = "Restart (uses 1 attempt)";
/** A flight by Alpha (null: a guest) `used` attempts into the day counting its own, 11 seconds in with 111 points, on Pause. `guest`: Alpha is a named guest account. */
async function pausedFlight(kind: Kind, used: number, over: Env = {}, who: string | null = "Alpha", guest = false) {
  seed({ ...SEED, used: kind === "daily" && !over.PREVIEW_ACTIVE && over.DAILY_ONLY !== false ? used - 1 : used });
  const t = boot({ gold: kind === "archive", fair: true, token: "first token", ...over });
  const { env, call } = t;
  as(t, who);
  if (guest) env.api.isGuest = true;
  env.api.confirmAccount = () => new Promise<boolean>((r) => (env.account = r));
  env.flagsReady = () => new Promise<void>((r) => (env.rows = r));
  const root = new El();
  const ui: any = Object.create(Ui.prototype);
  Object.assign(ui, {
    root, pauseBtn: new El(), clear: () => (root.children = []), toggleRow: () => new El(), senseButton: () => new El(),
    cb: { ...call.pauseScreen(), getControls: () => env.controls ?? { mode: "stick", tiltSupported: false }, onControlModeChange: async () => (env.controls = { mode: "stick", tiltSupported: false }) },
  });
  const recorded = env.ui;
  env.ui = new Proxy({}, { get: (_t, k: string) => (["showPause", "hideAll", "frontScreen", "lobbyInFront", "fadeOutScreens"].includes(k) ? ui[k].bind(ui) : recorded[k]) });
  Object.assign(env, { showMenu: () => void (root.children = [new El()]), emitNativePlayGameOver: async () => {}, resizeWorld: (_w: any, w: number) => void (env.resized = w), markFirstFlightDone: noop, firstFlightHint: () => "" });
  if (kind === "archive") env.webArchiveDate = PAST;
  Object.assign(env, { pendingDaily: !["training", "classic"].includes(kind), pendingTraining: kind === "training" || kind === "first flight", pendingFirstFlight: kind === "first flight", pendingUnranked: kind === "unranked" });
  call.startRun();
  await flush();
  Object.assign(env.world, { score: 111, time: 11 });
  env.token = "second token";
  call.pause();
  const world = env.world;
  const flight = env.activeFlight;
  const day = today();
  const list = (): El[] => root.children[0]?.children.filter((c) => c.clicks.length) ?? [];
  const named = (label: string): El | undefined => list().find((b) => b.textContent.startsWith(label));
  const p = {
    t, env, call, ui, list, named, day,
    restart: (): El => named("Restart")!,
    press: async (label: string): Promise<void> => {
      const b = named(label);
      if (!b) throw new Error(`no "${label}" on Pause`);
      b.focus();
      if (!b.disabled) b.clicks.forEach((f) => f());
      await flush();
    },
    warp: async (): Promise<void> => {
      for (let i = 0; i < 4; i++) call.warpFrame(1.1);
      await flush();
    },
    starts: (): number => env.started.length - 1,
    /** On Pause over the very flight that was paused, with nothing launched, asked for or left since. */
    kept: (): boolean => env.state === "paused" && env.fx === null && env.launchCheck === null && env.world === world && world.score === 111 && world.time === 11 &&
      env.activeFlight === flight && env.started.length === 1 && env.activeRunToken === (kind === "daily" && !over.PREVIEW_ACTIVE ? "first token" : env.activeRunToken) && env.leaves === 0 && !!named("Resume"),
    /** A new flight of the same kind, and one only. */
    flew: (): boolean => env.state === "playing" && env.started.length === 2 && env.world !== world && env.activeFlight !== flight && env.launchCheck === null && env.leaves === 0 &&
      env.runIsUnranked === (kind === "unranked") && env.runIsFirstFlight === (kind === "first flight") && env.runIsTraining === (kind === "training" || kind === "first flight") && env.runPatrolDate === (kind === "archive" ? PAST : TODAY),
  };
  return p;
}
type Paused = Awaited<ReturnType<typeof pausedFlight>>;
const say = (p: Paused): unknown => [p.env.state, p.starts(), p.env.leaves, p.named("Restart")?.textContent, p.named("Restart")?.disabled, today()];
const UNLIMITED = { gold: true, fair: false };
const APP = { IS_NATIVE_PLAY: true };

for (const [name, kind, used, label, over, who] of [
  ["first of three", "daily", 1, COST, {}],
  ["second of three", "daily", 2, COST, {}],
  ["a guest", "daily", 2, COST, {}, null],
  ["capped Gold", "daily", 2, COST, { gold: true }],
  ["the app", "daily", 2, COST, APP],
  ["unlimited Gold", "daily", 3, "Restart", UNLIMITED],
  ["practice", "unranked", 3, "Restart", {}],
  ["practice in the app", "unranked", 3, "Restart", APP],
  ["archive", "archive", 3, "Restart", {}],
  ["training", "training", 3, "Restart", {}],
  ["First Flight", "first flight", 0, "Restart", {}],
  ["preview", "daily", 3, "Restart", { PREVIEW_ACTIVE: true }],
  ["full game classic", "classic", 3, "Restart", { DAILY_ONLY: false }],
  ["full game Daily", "daily", 3, "Restart", { DAILY_ONLY: false }],
] as [string, Kind, number, string, Env, (string | null)?][]) {
  await scenario(`Pause, ${name}`, async () => {
    const p = await pausedFlight(kind, used, over, who);
    check(`Pause, ${name}: says "${label}"`, p.restart().textContent === label && !p.restart().disabled, say(p));
    await p.press("Restart");
    await p.press("Restart"); // a double tap: the first is already on its way
    check(`Pause, ${name}: nothing is spent before the warp ends`, p.starts() === 0 && same(today(), p.day), say(p));
    await p.warp();
    const spends = kind === "daily" && !over.PREVIEW_ACTIVE && over.DAILY_ONLY !== false;
    check(`Pause, ${name}: Restart flies once, the same kind, and spends ${spends ? "one attempt with no refund" : "nothing"}`,
      p.flew() && today().used === used + (spends ? 1 : 0), say(p));
    const tokens = kind === "daily" && !over.PREVIEW_ACTIVE || kind === "archive" || kind === "classic" ? 2 : 0;
    check(`Pause, ${name}: ${tokens ? "one new run token" : "no run token"}`, p.env.mints.length === tokens, p.env.mints);
  });
}

/** Resume the kept flight and land it: it is still the run it was launched as. */
async function landsAsLaunched(name: string, p: Paused, ranked = true): Promise<void> {
  await p.press("Resume");
  const { env } = p;
  check(`${name}: Resume goes on with the same flight`, env.state === "playing" && env.started.length === 1 && env.world.score === 111 && env.world.time === 11, say(p));
  for (let i = 0; i < 4; i++) p.call.warpFrame(1.1);
  await p.ui.cb.onRestartPaused("attempt"); // a press that was still on its way
  await flush();
  check(`${name}: and nothing takes off later`, env.state === "playing" && env.started.length === 1, say(p));
  if (!ranked) return;
  die(p.t, 60, 800);
  check(`${name}: and files it on its own patrol with its own token`, p.t.pending.length === 1 && p.t.pending[0].run.runToken === "first token" && p.t.pending[0].run.dailyDate === TODAY && p.t.pending[0].run.score === 800, p.t.pending.map((x) => x.run));
}

for (const [name, over] of [["", {}], [", capped Gold", { gold: true }], [", in the app", APP]] as [string, Env][]) {
  await scenario(`last attempt${name}`, async () => {
    const p = await pausedFlight("daily", 3, over);
    const slot = p.list().indexOf(p.restart());
    check(`last attempt${name}: Restart is off, in its usual place`, p.restart().disabled && p.restart().textContent === "Restart" && slot === 1 && p.list()[2].textContent === "Main menu", say(p));
    for (const shown of ["attempt", "free", null]) {
      p.ui.cb.onRestartPaused(shown);
      await p.warp();
    }
    check(`last attempt${name}: a stale press changes nothing`, p.kept() && p.env.mints.length === 1 && same(today(), p.day), say(p));
    await landsAsLaunched(`last attempt${name}`, p);

    const free = await pausedFlight("daily", 3, over);
    free.ui.cb.onRestartPaused("attempt");
    await free.press("Resume");
    die(free.t, 14, 200);
    check(`last attempt${name}: a death inside 15 s after Resume still gives the attempt back`, free.env.runRefunded && today().used === 2, today());

    const exit = await pausedFlight("daily", 3, over);
    await exit.press("Main menu");
    check(`last attempt${name}: Main menu leaves, with the attempt spent`, (over.IS_NATIVE_PLAY ? exit.env.leaves === 1 : exit.env.state === "menu") && exit.starts() === 0 && today().used === 3, say(exit));
  });
}

await scenario("Pause: keys and settings", async () => {
  for (const [used, label, off] of [[2, COST, false], [3, "Restart", true]] as const) {
    const p = await pausedFlight("daily", used);
    p.env.controls = { mode: "tilt", tiltSupported: true };
    (globalThis as any).window.matchMedia = () => ({ matches: true });
    p.ui.showPause();
    await p.press("Switch to touch");
    (globalThis as any).window.matchMedia = () => ({ matches: false });
    check(`Pause drawn again after a settings choice keeps Restart ${off ? "off" : "and its cost"}`, p.restart().textContent === label && p.restart().disabled === off && p.kept(), say(p));
    p.call.pauseKey();
    check("the pause key resumes", p.env.state === "playing" && p.starts() === 0, say(p));
    p.call.pauseKey();
    check("and pauses the same flight again", p.kept() && p.restart().disabled === off, say(p));
  }
});

// What can happen between drawing Pause and the flight. `left`: what the day's record then says of the attempts used.
const tomorrow = (): void => void (clock += 86_400_000);
const CHANGES: [string, Kind, number, (p: Paused) => unknown, Env?, (string | null)?][] = [
  ["the last attempt is flown elsewhere", "daily", 2, () => setUsed(3)],
  ["another pilot signs in", "daily", 2, (p) => (as(p.t, "BravoQA"), save.syncDailyAttemptsFromServer({ date: TODAY, used: 0, best: 0 }, "BravoQA", 7))],
  ["the pilot signs out", "daily", 2, (p) => as(p.t, null)],
  ["a pilot signs in over a guest's flight", "daily", 1, (p) => as(p.t, "BravoQA"), {}, null],
  ["the patrol changes", "daily", 2, tomorrow],
  ["the patrol changes for unlimited Gold", "daily", 2, tomorrow, UNLIMITED],
  ["the patrol changes in the app", "daily", 2, tomorrow, APP],
  ["the patrol changes under practice", "unranked", 3, tomorrow],
  ["practice is locked again", "unranked", 3, () => setUsed(2)],
  ["another pilot signs in under practice", "unranked", 3, (p) => as(p.t, "BravoQA")],
  ["another pilot signs in in the app", "daily", 2, (p) => as(p.t, "BravoQA"), APP],
  ["another pilot signs in under an archive day", "archive", 3, (p) => as(p.t, "BravoQA")],
  ["the preview ends", "daily", 1, (p) => (p.env.previewOn = () => false), { PREVIEW_ACTIVE: true }],
  ["a free Restart starts to cost an attempt", "daily", 2, (p) => (p.env.fair = true), UNLIMITED],
];
for (const [name, kind, used, change, over, who] of CHANGES) {
  for (const when of ["before the press", "while the rows load", "in the warp"]) {
    await scenario(`${name} ${when}`, async () => {
      const p = await pausedFlight(kind, used, over, who);
      if (p.restart().disabled) throw new Error("Restart should be on");
      let after: unknown;
      const vary = (): void => {
        change(p);
        after = save.loadDailyAttempts();
      };
      if (when === "before the press") vary();
      if (when === "while the rows load") p.env.flagsNeedWait = () => true;
      await p.press("Restart");
      if (when === "while the rows load") {
        if (p.env.state !== "paused" || p.starts()) throw new Error("not waiting");
        vary();
        p.env.rows();
        await flush();
      }
      if (when === "in the warp") {
        if (p.env.state !== "launching") throw new Error("not launching");
        vary();
      }
      await p.warp();
      check(`${name} ${when}: back on Pause with the same flight, and nothing spent`, p.kept() && p.env.mints.length <= 1 && same(save.loadDailyAttempts(), after), say(p));
      const costs = name.startsWith("a free Restart");
      const heading = p.ui.root.children[0].children.find((c: El) => c.innerHTML === "PAUSED");
      check(`${name} ${when}: Restart is ${costs ? "on with its cost" : "off"}, and the keyboard is on the new PAUSED heading, not on a button`,
        p.restart().disabled === !costs && p.restart().textContent === (costs ? COST : "Restart") && !!heading && page.activeElement === heading && page.activeElement.tabIndex === -1, say(p));
      if (name === "the preview ends") check(`${name} ${when}: the paused flight is still a preview`, p.env.PREVIEW_ACTIVE === true);
      await landsAsLaunched(`${name} ${when}`, p, kind === "daily" && !over?.PREVIEW_ACTIVE && who !== null && !/signs|Gold|Restart/.test(name));
    });
  }
}

await scenario("a restart the pilot has left", async () => {
  for (const [kind, over] of [["daily", {}], ["daily", APP], ["archive", {}]] as [Kind, Env][]) {
    const name = `${kind}${over.IS_NATIVE_PLAY ? " in the app" : ""}`;
    const back = await pausedFlight(kind, 2, over);
    back.env.flagsNeedWait = () => true;
    await back.press("Restart");
    await back.press("Resume");
    back.env.rows();
    await back.warp();
    check(`${name}: Resume while the rows load drops the restart, and the flight keeps its patrol`, back.env.state === "playing" && back.starts() === 0 && back.env.launchCheck === null &&
      back.call.isArchiveRun() === (kind === "archive") && same(today(), back.day), say(back));
    back.call.pause();
    check(`${name}: and Pause still offers it`, back.kept() && !back.restart().disabled, say(back));

    const gone = await pausedFlight(kind, 2, over);
    gone.env.flagsNeedWait = () => true;
    await gone.press("Restart");
    await gone.press("Main menu");
    gone.env.rows();
    await gone.warp();
    // the app's page stays up for a moment
    if (over.IS_NATIVE_PLAY) {
      gone.env.flagsNeedWait = () => false;
      await gone.press("Restart");
      await gone.warp();
    }
    check(`${name}: nor after Main menu`, gone.starts() === 0 && gone.env.launchCheck === null && gone.env.leaves === (over.IS_NATIVE_PLAY ? 1 : 0) && same(today(), kind === "daily" ? { ...gone.day, quits: 1 } : gone.day), say(gone));

    const late = await pausedFlight(kind, 2, over);
    await late.press("Restart");
    await late.press("Main menu"); // the keyboard still reaches the fading screen
    await late.warp();
    check(`${name}: nor after Main menu in the warp`, late.starts() === 0 && late.env.launchCheck === null && same(today(), kind === "daily" ? { ...late.day, quits: 1 } : late.day), say(late));
  }
});

await scenario("a press that waits", async () => {
  const p = await pausedFlight("daily", 2);
  p.env.flagsNeedWait = () => true;
  await p.press("Restart");
  const first = p.env.rows;
  await p.press("Restart");
  first();
  p.env.rows();
  await flush();
  await p.warp();
  check("two presses while the rows load fly once, for one attempt", p.flew() && today().used === 3, say(p));

  for (const [answer, who] of [[true, "Alpha"], [true, "BravoQA"], [false, "Alpha"]] as const) {
    const q = await pausedFlight("daily", 2);
    unnamed(q.t); // a new session on the page, its account still loading
    await q.press("Restart");
    check("an account still loading is asked for first", q.kept() === false && q.env.state === "paused" && q.starts() === 0 && last(q.t, "toast") === "Checking your attempts…", say(q));
    if (answer) as(q.t, who);
    q.env.account(answer);
    await flush();
    await q.warp();
    if (!answer) check("no answer: still on Pause, told to try again", q.kept() && q.env.leaves === 0 && /Try again/.test(last(q.t, "toast")) && same(today(), q.day), say(q));
    else if (who === "Alpha") check("the same pilot: one flight", q.flew() && today().used === 3, say(q));
    else check("another pilot: back on Pause, with nothing spent", q.kept() && q.restart().disabled && same(today(), q.day), say(q));
  }
});

await scenario("what the paused flight is, not what was asked since", async () => {
  const p = await pausedFlight("first flight", 0);
  p.call.resume();
  p.env.flagsNeedWait = () => true;
  p.call.skipFirstFlight(); // waits for the rows, with the Daily asked for
  const skip = p.env.rows;
  p.call.pause();
  skip();
  await flush();
  p.env.flagsNeedWait = () => false;
  await p.press("Restart");
  await p.warp();
  check("a First Flight with a dropped skip restarts as a First Flight, for nothing", p.flew() && today().used === 0, say(p));

  const pit = await pausedFlight("daily", 2, { mutatorViewScale: () => 0.5 });
  await pit.press("Restart");
  pit.call.handleResize();
  check("a resize in the warp keeps the paused flight's arena", pit.env.resized === 0.5, pit.env.resized);
});

// The app shell's Home hears of a Main menu quit at once, with the saved day's counts and nothing else.
await scenario("shell: Main menu on Pause reports the saved quit", async () => {
  const shell = (sent: any[]): Env => ({ isShellHost: () => true, postShell: (m: any) => void sent.push(m) });
  const sent: any[] = [];
  const p = await pausedFlight("daily", 1, shell(sent));
  await p.press("Main menu");
  const day = today();
  check("shell: Main menu sends one dailyQuit with the saved day's date, ownerSince, used and quits", p.env.state === "menu" && sent.length === 1 &&
    same(sent[0], { type: "dailyQuit", date: TODAY, ownerSince: 5, used: 1, quits: 1 }) &&
    same([day.date, day.ownerSince, day.used, day.quits], [TODAY, 5, 1, 1]), [sent, day]);
  const heard: any[] = [];
  const g = await pausedFlight("daily", 1, shell(heard), "Alpha", true);
  await g.press("Main menu");
  const saved = today();
  check("shell: a verified named guest's Main menu sends the same one dailyQuit", g.env.state === "menu" && g.env.api.isGuest === true && heard.length === 1 &&
    same(heard[0], { type: "dailyQuit", date: saved.date, ownerSince: saved.ownerSince, used: saved.used, quits: saved.quits }) &&
    same([saved.date, saved.ownerSince, saved.used, saved.quits], [TODAY, 5, 1, 1]), [heard, saved]);
  const flown: any[] = [];
  const r = await pausedFlight("daily", 1, shell(flown));
  await r.press("Restart");
  await r.warp();
  check("shell: a Restart that takes off sends the abandoned flight's one dailyQuit before its next spend", r.flew() && today().quits === 1 && today().used === 2 && flown.length === 1 &&
    same(flown[0], { type: "dailyQuit", date: TODAY, ownerSince: 5, used: 1, quits: 1 }), [flown, today()]);
});

// The Daily Patrol flight (overdrive.dailyFlight): on for today's Daily and its
// unranked practice, never for an archive day, whatever the pinned rules say.
await scenario("patrol flight: today and practice fly it, an archive day never does", async () => {
  const flightRules = () => ({ preview: false, overdrive: { dailyFlight: true } });
  const gate: Record<string, boolean> = {};
  for (const kind of ["daily", "unranked", "archive"] as const) {
    seed(kind === "unranked" ? { ...SEED, used: 3 } : SEED); // practice opens once the ranked attempts are spent
    const t = boot({ gold: false, fair: true, resolveRunRules: flightRules });
    launch(t, kind);
    const l = t.env.flightLaunches.at(-1);
    gate[kind] = !!l && flightApplies(l);
    if (kind === "archive") check("patrol flight: the archive launch is told it is an archive day", l?.archive === true && l?.patrolDate === PAST, l);
  }
  check("patrol flight: today's Daily on, practice on, archive off", same(gate, { daily: true, unranked: true, archive: false }), gate);
  seed();
  const off = boot();
  launch(off, "daily");
  check("patrol flight: no flight row means no flight", off.env.flightLaunches.length === 1 && !flightApplies(off.env.flightLaunches[0]), off.env.flightLaunches);
});

// The reporting stamp reads the course pinned on the run's own world, so a switch
// that changes mid-flight, a redraw or a Retry can never rename a finished run.
await scenario("patrol flight: the stamp names the course flown, through retries and a switch change", async () => {
  const { rulesetStamp } = await import("../src/flags");
  const row = (dailyFlight: boolean, id: number) => ({ rulesetId: `overdrive@${id}#fff000aa`, preview: false, overdrive: { dailyFlight } });
  for (const [kind, app, want] of [
    ["daily", false, "overdrive@100#fff000aa+g4"],
    ["daily", true, "overdrive@100#fff000aa+g4"], // the app flies the website's course and says so
    ["archive", false, "overdrive@100#fff000aa:standard+g4"],
    ["archive", true, "overdrive@100#fff000aa:standard+g4"],
  ] as const) {
    const name = `${kind}${app ? " in the app" : ""}`;
    seed({ ...SEED, used: 0 });
    const t = boot({ resolveRunRules: () => row(true, 100), rulesetStamp, isAppBinary: () => app });
    // startRun gives the world its rules through createWorld; the launch pins the course on it
    t.env.createWorld = (...a: any[]) => ({ score: 0, time: 0, maxMultiplier: 1, kills: 0, grazes: 0, phase: "playing", overdrive: { hotCount: 0, fires: 0 }, shipTrack: [], clipArena: { w: 1, h: 1 }, deathCause: null, rules: a[7] });
    t.env.patrolFlight = { launch: (w: any, l: any) => (w.flightCourse = flightApplies(l) || undefined, !!w.flightCourse), focusCount: () => null };
    launch(t, kind);
    t.env.resolveRunRules = () => row(false, 101); // the row is replaced while the pilot flies
    t.env.isAppBinary = () => !app;
    die(t, 60, 800);
    t.pending[0].fail();
    await flush();
    last(t, "showGameOverSubmitError")();
    await flush();
    const sent = t.pending.map((p) => p.run.ruleset);
    check(`patrol flight stamp: ${name} files ${want}, and the Retry sends the same`, sent.length === 2 && sent.every((s) => s === want), sent);
  }
});

if (failures > 0) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll archive-isolation checks passed.");
