/**
 * The iPhone Home fourth attempt: unranked practice after the ranked cap.
 *
 * Runs the real launch, start and native result functions lifted from main.ts over the
 * real save.ts, flags.ts and native.ts, then checks that the Swift rules behind Home
 * (DailyFairness.swift) give the same answer as main.ts for every switch state.
 * Without swiftc the Swift half is skipped and says so. Keep the compile Foundation-only.
 * Run: npx tsx scripts/test-native-practice.ts
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { transformWithOxc } from "vite";

const store = new Map<string, string>();
(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
};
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

const save = await import("../src/save");
const flags = await import("../src/flags");
const { patrolDateStr } = await import("../src/patrolDate");
const { parseNativeUnranked } = await import("../src/native");

let failures = 0;
function check(name: string, ok: boolean, detail: unknown = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `: ${JSON.stringify(detail)}`}`);
  if (!ok) failures++;
}

const ROOT = path.resolve(new URL(".", import.meta.url).pathname, "..");
const read = (f: string): string => fs.readFileSync(path.join(ROOT, f), "utf8");
const mainSrc = read("src/main.ts");
const main = await transformWithOxc(mainSrc, "main.ts");
const LIFTED = [
  "todayFairness", "rankedDailyCap", "unlimitedDailyRuns", "unrankedDailyUnlocked", "dailyLaunchBlocked",
  "isArchiveRun", "archivePatrolDate", "currentPatrolDateStr", "beginLaunch", "doLaunch", "startRun", "emitNativePlayGameOver",
  "currentPilot", "launchPilot", "knownPilot", "flightPilot", "pilotOwner", "fitsPilot", "holdsDay", "pilotDay", "rankedAttemptsLeft", "earlyFlights", "catchUpDays",
  "budgetUnchecked", "holdLaunch", "checkBudget", "clearedToLaunch", "pilotStillOn", "scoreGoesFirst",
  // the merged archive, briefing and preview steps behind them (real code, over the state in page())
  "setWebArchive", "webArchiveAllowed", "briefingOutdated", "previewChoiceOver", "settleBriefed", "briefingHoldsBudget", "mutatorIds",
];
const js = LIFTED.map((name) => {
  const fn = main.code.match(new RegExp(`^(?:async )?function ${name}\\([\\s\\S]*?^}`, "m"));
  if (!fn) throw new Error(`main.ts no longer has ${name}()`);
  return fn[0];
}).join("\n").replaceAll("import.meta.env.DEV", "false");

type Env = Record<string, any>;
/** Drawing, audio and network stand-in: callable, and every property is another one. */
const quiet: any = new Proxy(function () {}, {
  get: (_t, k) => (k === Symbol.toPrimitive ? () => 0 : k === "then" ? undefined : quiet),
  apply: () => quiet,
});

/** A play page opened by native Home. `left` counts returns to Home, `results` the native results. */
function page(over: Env = {}): { env: Env; left: () => number; results: any[]; call: Record<string, (...a: any[]) => any> } {
  let left = 0;
  const results: any[] = [];
  const env: Env = {
    ...save, ...flags, patrolDateStr,
    DAILY_ONLY: true, IS_NATIVE_PLAY: true, NATIVE_AUTO: null, NATIVE_ARCHIVE: false, NATIVE_PATROL_DATE: null,
    PREVIEW_ACTIVE: false, PREVIEW_FLAGS: {}, PREVIEW_REHEARSAL_DATE: null, webArchiveDate: null,
    state: "gate", briefingOpen: false, pendingDaily: false, pendingTraining: false, pendingFirstFlight: false, pendingUnranked: false,
    runIsDaily: false, runIsUnranked: false, runIsTraining: false, runRefunded: false, lastRunShare: null, pageDay: null, launchCheck: null,
    lastClipReady: null, lastClipBlob: null, lastClipBasename: null, lastClipSidecar: null, arrivalChallengeCode: null,
    world: { score: 900, time: 60, kills: 4 }, api: { online: true, signedIn: true, user: { callsign: "Ace" }, requestRunToken: async () => null },
    gold: false,
    isGoldPatrol: () => env.gold,
    isTouchDevice: () => false, TiltControl: { supported: () => false }, input: { tiltActive: false },
    activeChallengeTarget: () => null, loadChallengeContext: () => null, sessionStorage: {},
    shouldSkipFirstFlightForChallenge: () => false, shouldShowControlModal: () => false,
    briefing: { shouldShow: () => false, recordSeen: () => {} }, settings: {},
    // merged state: the briefing shown, the preview chosen and flown (unknown names here stand in as truthy)
    briefed: null, pendingPreview: false, runIsPreview: false, menuFront: false,
    doLaunchAfterBriefing: () => void (env.launched = true), launched: false,
    quitToMenu: () => void left++,
    createWorld: () => ({ score: 900, time: 60, kills: 4, rules: { overdrive: null, preview: false } }),
    buildShareText: () => "RANKED SHARE", renderShareCardPng: async () => null,
    postNativeGameOver: (p: any) => void results.push(p),
    ...over,
  };
  const scope = new Proxy(env, {
    has: (_t, k) => typeof k === "string" && (k in env || !(k in globalThis)),
    get: (t, k) => (typeof k === "symbol" ? undefined : k in t ? t[k] : quiet),
  });
  const call = new Function("scope", `with (scope) { ${js}\nreturn { ${LIFTED.join(", ")} }; }`)(scope);
  return { env, left: () => left, results, call };
}

const row = (id: number, from: string, enabled: boolean, params: object): any => ({ id, from, enabled, params, hash: `h${id}` });
const ON = { rankedAttempts: 3, unrankedAfterCap: true, enforceForGold: true };
function setup(rows: any[], used: number): void {
  store.clear();
  clock = RealDate.parse("2026-12-18T20:00:00Z");
  flags.setRemoteFeatures({ schema: 1, today: TODAY, flags: { "daily.fairness": { kind: "gameplay", versions: rows } } });
  store.set("orion.dailyAttempts", JSON.stringify({ date: TODAY, used, best: null, owner: "ace" }));
}
const used = (): number => save.loadDailyAttempts().used;
/** Boot like main.ts: parse the URL native Home built, then launch. */
function open(p: ReturnType<typeof page>, search: string): void {
  p.call.beginLaunch(true, "classic", false, parseNativeUnranked(search));
}
const PRACTICE = "?nativePlay=daily&unranked=1";

// --- request parsing ---
check("only a daily native page can ask for practice",
  parseNativeUnranked(PRACTICE) && !parseNativeUnranked("?unranked=1") && !parseNativeUnranked("?nativePlay=training&unranked=1") &&
  !parseNativeUnranked("?nativePlay=daily") && !parseNativeUnranked("?nativePlay=daily&unranked=0"));
check("a practice request with a stray date stays a practice request", parseNativeUnranked(`${PRACTICE}&date=2026-12-01`));
check("main.ts passes the request to beginLaunch", /beginLaunch\(!training, "classic", training, parseNativeUnranked\(location\.search\)\)/.test(mainSrc));

// --- the fourth attempt ---
for (const gold of [false, true]) {
  const who = gold ? "Gold" : "Free";
  setup([row(1, "2026-12-01", true, ON)], 3);
  const p = page({ gold });
  open(p, PRACTICE);
  p.call.startRun();
  check(`${who}: practice flies today's patrol and spends nothing`, p.env.launched && p.env.runIsUnranked && p.call.currentPatrolDateStr() === TODAY && used() === 3, used());

  const r = page({ gold });
  open(r, "?nativePlay=daily");
  check(`${who}: a fourth ranked request still goes back to Home`, !r.env.launched && r.left() === 1 && used() === 3);

  setup([row(1, "2026-12-01", true, ON)], 2);
  const early = page({ gold });
  open(early, PRACTICE);
  check(`${who}: practice before the cap is refused, never flown ranked`, !early.env.launched && early.left() === 1 && used() === 2);
  const third = page({ gold });
  open(third, "?nativePlay=daily");
  third.call.startRun();
  check(`${who}: the third ranked run still counts`, third.env.launched && !third.env.runIsUnranked && used() === 3, used());
}

// --- stale intent ---
setup([row(1, "2026-12-01", true, ON)], 3);
clock += 86_400_000;
let p = page();
open(p, PRACTICE);
check("stale practice tap after midnight: back to Home, fresh attempts intact", !p.env.launched && p.left() === 1 && used() === 0);
setup([row(1, "2026-12-01", true, ON)], 3);
p = page();
open(p, PRACTICE);
clock += 86_400_000;
p.call.startRun();
check("midnight during the launch warp: return Home before creating a world", p.left() === 1 && !p.env.runIsUnranked && !p.env.runIsDaily && used() === 0, used());
// A practice flight already in progress at reset can finish, but cannot retry on the new patrol.
setup([row(1, "2026-12-01", true, ON)], 3);
p = page();
open(p, PRACTICE);
p.call.startRun();
check("practice started before reset stays unranked", p.env.runIsUnranked && p.left() === 0 && used() === 3);
clock += 86_400_000;
flags.setRemoteFeatures({ schema: 1, today: TODAY, flags: { "daily.fairness": { kind: "gameplay", versions: [row(1, "2026-12-01", true, ON)] } } });
p.call.doLaunch(true);
check("fly again after midnight: back to Home", p.left() === 1 && used() === 0);

// --- the page's account is not confirmed yet ---
for (const [answer, name] of [[null, "flies nothing while the check is out"], [false, "goes back to Home if the check fails"], [true, "flies once the check confirms it"]] as const) {
  setup([row(1, "2026-12-01", true, ON)], 1);
  let asked = 0;
  const api: any = {
    online: true, signedIn: true, signIn: {}, joinedAt: 1, user: { callsign: "Ace" }, accountPending: true, requestRunToken: async () => null,
    confirmAccount: () => (asked++, answer === null ? new Promise(() => {}) : Promise.resolve(answer).then((ok) => ((api.accountPending = !ok), ok))),
  };
  p = page({ api });
  open(p, "?nativePlay=daily");
  const atOnce = p.env.launched;
  for (let i = 0; i < 10; i++) await Promise.resolve();
  check(`a play page whose account is unknown ${name}`, !atOnce && asked === 1 && p.env.launched === (answer === true) && p.left() === (answer === false ? 1 : 0), [atOnce, asked, p.env.launched, p.left()]);
}

// --- switch off, archive ---
for (const rows of [[], [row(1, "2026-12-01", true, ON), row(2, "2026-12-18", false, ON)]]) {
  setup(rows, 3);
  const free = page();
  open(free, PRACTICE);
  const gold = page({ gold: true });
  open(gold, PRACTICE);
  const ranked = page({ gold: true });
  open(ranked, "?nativePlay=daily");
  check(`switch ${rows.length ? "turned off today" : "never on"}: no practice, Gold still flies ranked`, !free.env.launched && !gold.env.launched && ranked.env.launched);
}
setup([row(1, "2026-12-01", true, ON)], 3);
p = page({ NATIVE_ARCHIVE: true, NATIVE_PATROL_DATE: "2026-12-01", gold: true });
open(p, `${PRACTICE}&date=2026-12-01`);
check("practice never opens a past patrol", !p.env.launched && p.left() === 1);

// --- a date named by the app: a past patrol or a crew rehearsal, never today's ranked patrol ---
const gate = mainSrc.match(/^  if \(IS_NATIVE_PLAY\) \{\n    const training[\s\S]*?^  \}/m)?.[0];
const archiveRule = mainSrc.match(/^const NATIVE_ARCHIVE = (.*);$/m)?.[1];
if (!gate || !archiveRule) throw new Error("main.ts no longer has the native launch gate");
/** `opened`: the patrol day when the page was read. `day`: when its start-up is over. */
function dated(date: string | null, opened: string, day = opened, crew = false): string {
  let did = "nothing";
  new Function("NATIVE_PATROL_DATE", "opened", "day", "api", "postNativeLeave", "beginLaunch",
    `const IS_NATIVE_PLAY = true, NATIVE_PLAY = "daily", location = { search: "" }, parseNativeUnranked = () => false;
     let patrolDateStr = () => opened; const NATIVE_ARCHIVE = ${archiveRule}; patrolDateStr = () => day;
     (() => { ${gate} })();`)(date, opened, day, { clipInbox: crew }, () => (did = "home"), () => (did = "launch"));
  return did;
}
const NEXT = "2026-12-19";
check("a rehearsal that became today before its page opened goes back to Home", dated(NEXT, NEXT, NEXT, true) === "home" && dated(NEXT, NEXT) === "home");
check("a rehearsal, a past patrol and today's own launch still open",
  dated(NEXT, TODAY, TODAY, true) === "launch" && dated(NEXT, TODAY, NEXT, true) === "launch" && dated("2026-12-01", TODAY) === "launch" &&
  dated("2026-12-01", TODAY, NEXT) === "launch" && dated(null, TODAY) === "launch");
check("a future patrol stays crew only", dated(NEXT, TODAY) === "home");

// --- native result ---
setup([row(1, "2026-12-01", true, ON)], 3);
const share = { dayNumber: 1, score: 5000, time: 90, maxMultiplier: 2, rank: 1, attempt: 3 };
p = page({ runIsDaily: true, runIsUnranked: false, lastRunShare: share });
await p.call.emitNativePlayGameOver("gold");
check("a ranked native result carries its share", p.results[0]?.shareText === "RANKED SHARE" && p.results[0].unranked === false, p.results);
p = page({ runIsDaily: true, runIsUnranked: true, lastRunShare: share });
await p.call.emitNativePlayGameOver(null);
check("practice after a ranked run never carries that run's share", p.results[0]?.shareText === null && p.results[0].sharePngBase64 === null && p.results[0].unranked === true, p.results);
const named: any[] = [];
p = page({ pendingDaily: true, lastRunShare: share, buildShareText: (s: any) => (named.push(s.callsign), "RANKED SHARE") });
Object.assign(p.env.api, { signIn: {}, joinedAt: 1 });
p.call.startRun();
p.env.lastRunShare = share;
Object.assign(p.env.api, { signIn: {}, joinedAt: 2, user: { callsign: "Next" } });
await p.call.emitNativePlayGameOver("gold");
check("a native result and its share name the pilot who launched, not the one signed in since", p.results[0]?.callsign === "Ace" && named[0] === "Ace", [p.results, named]);

// --- Swift source wiring (no iOS SDK here: these pin the parts that cannot run) ---
const home = read("ios/App/App/HomeView.swift");
const web = read("ios/App/App/WebPlay.swift");
check("swift: Home re-reads the offer at the tap", /model\.syncAttempts\(\)\s*guard dailyOffer == shown else/.test(home));
check("swift: the play page gets the practice request", /if unranked \{ q \+= "&unranked=1" \}/.test(web) && /vc\.unranked = launch\.unranked/.test(web));
check("swift: a practice result never becomes the native result", /case "gameOver":[^}]*body\["unranked"\] as\? Bool == true \{ return/.test(web));
const model = read("ios/App/App/AppModel.swift");
check("swift: Home checks the owner with the creation time of the same answer",
  /serverDaily = me\.dailyToday\s*serverDailySince = me\.joinedAt/.test(model) &&
  /ownerSince: local\.ownerSince,\s*server: serverDaily, callsign: callsign, accountSince: serverDailySince/.test(model));
check("swift: a new session drops the count of the last one before Home recounts",
  /if KeychainStore\.token != previous \{ clearPilotBoard\(\) \}\s*syncAttempts\(\)/.test(model) &&
  /private func clearPilotBoard\(\) \{\s*board\?\.me = nil\s*serverDaily = nil\s*serverDailySince = nil/.test(model) &&
  /private func applyLogin[^\{]+\{\s*clearPilotBoard\(\)/.test(model));
check("swift: Home checks the same session for the board, account and account refusal",
  ["let nextBoard = try await APIClient.shared.dailyBoard()", "let me = try await APIClient.shared.me()", "catch APIError.unauthorized {"]
    .every((start) => model.split(start)[1]?.trimStart().startsWith("guard KeychainStore.token == session else { return }")));
// Midnight on Home: the button for the closed patrol locks at once and opens a moment later.
check("swift: Home offers nothing while the patrol it shows is not today's",
  /model\.online && patrolDay == PatrolDate\.dateString\(\) \? model\.dailyOffer : \.locked/.test(home) &&
  /private func followPatrolDay\(\) \{[\s\S]*?model\.syncAttempts\(\)[\s\S]*?Task\.sleep[\s\S]*?patrolDay = PatrolDate\.dateString\(\)[\s\S]*?await model\.refresh\(\)/.test(home));
check("swift: Home follows the patrol day from its clock and when it appears", home.split("followPatrolDay()").length === 4, home.split("followPatrolDay()").length);
check("swift: a launch button is a new button for each patrol and offer", home.includes('.id("\\(patrolDay)-\\(offer.rawValue)")'));
check("swift: practice from the PATROL COMPLETE card is for that same patrol, through the checked launch",
  /private func flyPractice\(of date: String\) \{\s*patrolComplete = nil\s*guard date == PatrolDate\.dateString\(\) else \{ return \}\s*launchDaily\(\.practice\)/.test(home));
check("swift: unranked is only ever launched on the practice offer", home.split("unranked: true").length === 2 && /case \.practice: startPlay\(\.daily, unranked: true\)/.test(home));
check("swift: the card counts again first, waits for the flight, and another session closes it",
  /guard !showGameOver, playLaunch == nil else \{ return \}[\s\S]*?model\.syncAttempts\(\)\s*guard PreferencesStore\.consumePatrolCompletePopup/.test(home) &&
  /onChange\(of: model\.sessionEpoch\) \{ _, _ in patrolComplete = nil \}/.test(home));
const calendar = read("ios/App/App/CalendarView.swift");
check("swift: a calendar tile flies only the day and offer it was drawn with",
  /guard day\.stands\(on: today\) else \{ return redraw\(\) \}[\s\S]*?guard model\.dailyOffer == shown else \{ return redraw\(\) \}\s*guard openTile == TodayTile\(date: day\.date, offer: shown\) else \{ return \}\s*switch shown \{/.test(calendar));
check("swift: the board Home shows is today's or nothing", /var todaysBoard: DailyBoard\? \{ board\?\.date == PatrolDate\.dateString\(\) \? board : nil \}/.test(model));
const sheet = read("ios/App/App/PatrolCompleteSheet.swift");
check("swift: the card offers practice only while it is open", /if practiceOpen && !closed \{\s*Button\("Fly Unranked"/.test(sheet));
check("swift: VoiceOver gets the whole card as one modal group, and nothing of Home behind it",
  /\.accessibilityElement\(children: \.contain\)\s*\.accessibilityAddTraits\(\.isModal\)/.test(sheet) && sheet.split(".isModal").length === 2 &&
  /\.accessibilityHidden\(patrolComplete != nil\)[\s\S]*?\.overlay \{\s*if let shown = patrolComplete/.test(home));
const bar = home.slice(home.indexOf("private var topBar"), home.indexOf("private var pitch"));
check("swift: Home's top bar never breaks a word: every label is one line that shrinks, at the default type size at most",
  /func topBarLabel\(\) -> some View \{\s*lineLimit\(1\)\s*\.minimumScaleFactor\(0\.5\)\s*\.dynamicTypeSize\(\.\.\.DynamicTypeSize\.large\)/.test(home) &&
  /Text\("ORION"\)[^}]*?\.topBarLabel\(\)/.test(bar) && /ActivatePremiumChip[\s\S]*?TierBadge\(tier: model\.tier\)[\s}]*\.topBarLabel\(\)/.test(bar) &&
  /Text\("SETTINGS"\)[^}]*?\.topBarLabel\(\)/.test(bar) && bar.split("Text(").length === 3, bar.split("Text(").length);
check("swift: the patrol names and PATROL COMPLETE never break inside a word at the largest text sizes",
  /func wholeWordTitle\(\) -> some View \{ dynamicTypeSize\(\.\.\.DynamicTypeSize\.xxxLarge\) \}/.test(read("ios/App/App/Theme.swift")) &&
  [home, sheet].every((s) => (s.match(/\.font\(OrionFont\.display\(32\)\)/g) ?? []).length === (s.match(/display\(32\)\)\s*\.wholeWordTitle\(\)/g) ?? []).length) &&
  home.split(".wholeWordTitle()").length === 3 && sheet.split(".wholeWordTitle()").length === 2);
check("swift: Talk to the creator opens the private form from Home, the card, the result and Settings",
  /static let contactLabel = "Talk to the creator"/.test(read("ios/App/App/FeedbackView.swift")) &&
  [home, sheet, read("ios/App/App/GameOverView.swift"), read("ios/App/App/SettingsView.swift")].every((s) => s.includes("FeedbackView.contactLabel")));
check("swift: DailyFairness.swift is in the app target", (read("ios/App/App.xcodeproj/project.pbxproj").match(/DailyFairness\.swift/g) ?? []).length === 6);

// --- Swift rules = main.ts rules ---
const cases: any[] = [];
const expected: string[] = [];
const params = [3, 4.9, 1, 99].flatMap((rankedAttempts) =>
  [true, false].flatMap((unrankedAfterCap) => [true, false].map((enforceForGold) => ({ rankedAttempts, unrankedAfterCap, enforceForGold }))));
const variants: any[][] = [[], ...params.map((v) => [row(1, "2026-12-01", true, v)]),
  [row(1, "2026-12-01", true, ON), row(2, "2026-12-18", false, ON)],
  [row(3, "2026-12-18", true, ON), row(2, "2026-12-18", false, ON)],
  [row(9, "2026-12-01", false, ON), row(2, "2026-12-10", true, ON)],
  [row(1, "2026-12-19", true, ON)],
  [row(1, "2026-12-01", true, {})]];
for (const rows of variants) {
  for (const gold of [false, true]) {
    for (const n of [0, 2, 3, 4, 10]) {
      setup(rows, n);
      const c = page({ gold }).call;
      cases.push({ rows, date: TODAY, gold, used: n });
      expected.push(c.unrankedDailyUnlocked() ? "practice" : c.dailyLaunchBlocked() ? "locked" : "ranked");
    }
  }
}
// --- whose attempts these are: Swift `used` = syncDailyAttemptsFromServer ---
const days: any[] = [];
const dayUsed: string[] = [];
for (const owner of [undefined, "ace", "other"]) {
  for (const ownerSince of owner ? [undefined, 1, 2] : [undefined]) {
    for (const callsign of [undefined, "Ace"]) {
      for (const accountSince of [undefined, 1, 2]) {
        for (const [local, filed] of [[3, 1], [1, 3]]) {
          setup([], 0);
          store.set("orion.dailyAttempts", JSON.stringify({ date: TODAY, used: local, best: null, owner, ownerSince }));
          days.push({ rows: [], date: TODAY, gold: false, used: local, day: { owner, ownerSince, callsign, accountSince, filed } });
          dayUsed.push(String(save.syncDailyAttemptsFromServer({ date: TODAY, used: filed, best: 0 }, callsign, accountSince).used));
        }
      }
    }
  }
}
// A quit here the server never heard of, on top of two real filings by the same verified pilot.
// `filed` stays the server's `used` (the harness's old name); `filings` is the server's own `filed`.
setup([], 0);
store.set("orion.dailyAttempts", JSON.stringify({ date: TODAY, used: 2, best: null, owner: "ace", ownerSince: 1, quits: 1 }));
days.push({ rows: [], date: TODAY, gold: false, used: 2, day: { owner: "ace", ownerSince: 1, callsign: "Ace", accountSince: 1, filed: 2, quits: 1, filings: 2 } });
dayUsed.push(String(save.syncDailyAttemptsFromServer({ date: TODAY, used: 2, best: 0, filed: 2 }, "Ace", 1).used));
check("the game counts a quit here on top of two filings", dayUsed.at(-1) === "3", dayUsed.at(-1));
if (spawnSync("swiftc", ["--version"]).status !== 0) {
  console.log("SKIP  swift rules: no swiftc on this machine");
} else {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orion-fairness-"));
  try {
    const bin = path.join(dir, "t");
    const app = (f: string): string => path.join(ROOT, "ios/App/App", f);
    const built = spawnSync("swiftc", ["-swift-version", "5", "-parse-as-library", "-o", bin,
      ...["DailyFairness", "MutatorCatalog", "PatrolDate", "PreferencesStore"].map((f) => app(`${f}.swift`)),
      path.join(ROOT, "scripts/test-daily-fairness.swift")], { encoding: "utf8" });
    check("swift rules compile", built.status === 0, built.stderr);
    const run = spawnSync(bin, { input: JSON.stringify([...cases, ...days]), encoding: "utf8" });
    process.stdout.write(run.stderr ?? "");
    check("swift offline checks", run.status === 0, run.status);
    const out = (run.stdout ?? "").trim().split("\n");
    const got = out.slice(0, cases.length);
    const gotUsed = out.slice(cases.length);
    const dayDiff = dayUsed.map((e, i) => (e === gotUsed[i] ? null : { ...days[i], web: e, swift: gotUsed[i] })).filter(Boolean);
    check(`Home and the game agree on all ${days.length} owner states`, gotUsed.length === days.length && dayDiff.length === 0, dayDiff.slice(0, 3));
    const diff = expected.map((e, i) => (e === got[i] ? null : { ...cases[i], web: e, swift: got[i] })).filter(Boolean);
    check(`Home and the game agree on all ${cases.length} switch, tier and attempt states`, got.length === cases.length && diff.length === 0, diff.slice(0, 3));
    check("the matrix covers every offer", new Set(expected).size === 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll native-practice checks passed.");
