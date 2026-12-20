/**
 * App Store web shell (iOS 1.2 WS-A2): the pure on/off decision, URL params, bridge shapes and
 * the source wiring. Pure node test, no DOM. Run: npx tsx scripts/test-app-shell.ts
 */
import { readFileSync } from "node:fs";
import {
  SHELL_CACHE_KEY,
  SHELL_CACHE_MAX_AGE_MS,
  loadCachedShellDecision,
  parseSessionEvent,
  parseShellAppVersion,
  parseShellSessions,
  parseTierEvent,
  resolveShellDecisionWithCache,
  saveCachedShellDecision,
  shellDecision,
  shellForceAllowed,
  shellForceRequested,
  type ShellDecisionInput,
  type ShellStorageLike,
} from "../src/appShell";
import { appFlags, clientFlagsSnapshot, flagsLoaded, resetFlagsForTest, setRemoteFeatures } from "../src/flags";

let failures = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` - ${detail}` : ""}`);
  if (!ok) failures++;
}

const LOBBY = { tabBar: true, briefing: true, pilotTab: true };
const base: ShellDecisionInput = {
  shellVersion: 1,
  flagsLoaded: true,
  appShell: { minShell: 1, briefing: true, pilotTab: true, stories: true },
  lobby: LOBBY,
};
const d = (over: Partial<ShellDecisionInput>) => shellDecision({ ...base, ...over });

// --- decision truth table ---
check("not a shell page: off, not-shell", (() => { const r = d({ shellVersion: null }); return !r.on && r.reason === "not-shell"; })());
check("offline with no cache (flags not loaded): fallback, no-flags", (() => { const r = d({ flagsLoaded: false }); return !r.on && r.reason === "no-flags"; })());
check("no app.shell row (switch off): fallback, switch-off", (() => { const r = d({ appShell: null }); return !r.on && r.reason === "switch-off"; })());
check("app.shell on but ui.lobby off: fallback to SwiftUI, never the old web lobby", (() => { const r = d({ lobby: null }); return !r.on && r.reason === "lobby-off" && r.lobby === null; })());
check("build older than minShell: fallback, old-build", (() => { const r = d({ shellVersion: 1, appShell: { minShell: 2 } }); return !r.on && r.reason === "old-build"; })());
check("build at minShell: on", d({ shellVersion: 2, appShell: { minShell: 2 } }).on);
check("build above minShell: on", d({ shellVersion: 3, appShell: { minShell: 2 } }).on);
check("minShell absent defaults to 1", d({ shellVersion: 1, appShell: {} }).on);
check("on: reason on, lobby params carried, stories allowed", (() => { const r = d({}); return r.on && r.reason === "on" && r.lobby?.tabBar === true && r.stories; })());
check("off decisions carry no lobby and no stories", (() => { const r = d({ appShell: null }); return r.lobby === null && !r.stories; })());
check("app.shell.briefing=false turns the briefing off, ui.lobby alone cannot turn it back on", d({ appShell: { briefing: false } }).lobby?.briefing === false);
check("ui.lobby.briefing=false wins over app.shell.briefing=true", d({ lobby: { ...LOBBY, briefing: false } }).lobby?.briefing === false);
check("app.shell.pilotTab=false turns the dossier off (web profile screen)", d({ appShell: { pilotTab: false } }).lobby?.pilotTab === false);
check("ui.lobby.pilotTab=false wins over app.shell.pilotTab=true", d({ lobby: { ...LOBBY, pilotTab: false } }).lobby?.pilotTab === false);
check("tab bar follows ui.lobby only", d({ lobby: { ...LOBBY, tabBar: false } }).lobby?.tabBar === false);
check("app.shell.stories=false narrows stories", d({ appShell: { stories: false } }).stories === false);
check("params absent read as no extra narrowing", (() => { const r = d({ appShell: {} }); return r.lobby?.briefing === true && r.lobby?.pilotTab === true && r.stories; })());
check("decision does not mutate its inputs", (() => { const l = { ...LOBBY }; d({ lobby: l }); return JSON.stringify(l) === JSON.stringify(LOBBY); })());

// --- URL params ---
check("shellForce: absent, 0 and junk are not requests", !shellForceRequested("") && !shellForceRequested("?shellForce=0") && !shellForceRequested("?shellForce=yes"));
check("shellForce=1 is a request", shellForceRequested("?shell=1&shellForce=1"));
check("force counts only for a server-confirmed crew session", (() => {
  const s = "?shell=1&shellForce=1";
  return (
    shellForceAllowed(s, { clipInbox: true, tier: "free" }) &&
    shellForceAllowed(s, { clipInbox: false, tier: "admin" }) &&
    !shellForceAllowed(s, { clipInbox: false, tier: "free" }) &&
    !shellForceAllowed(s, { clipInbox: false, tier: "premium" })
  );
})());
check("force is never allowed without the param, even for crew", !shellForceAllowed("?shell=1", { clipInbox: true, tier: "admin" }));
check("sessions: number, absent, junk", parseShellSessions("?sessions=7") === 7 && parseShellSessions("") === 0 && parseShellSessions("?sessions=-3") === 0 && parseShellSessions("?sessions=abc") === 0);
check("appv: plain, absent, hostile", parseShellAppVersion("?appv=1.2") === "1.2" && parseShellAppVersion("") === null && parseShellAppVersion("?appv=<script>") === null && parseShellAppVersion("?appv=" + "9".repeat(40)) === null);

// --- native events ---
const ev = (detail: unknown): Event => ({ detail }) as unknown as Event;
check("tier event: booleans only", parseTierEvent(ev({ gold: true })) === true && parseTierEvent(ev({ gold: false })) === false && parseTierEvent(ev({ gold: "true" })) === null && parseTierEvent(ev(null)) === null && parseTierEvent(ev({})) === null);
check("session event: booleans only", parseSessionEvent(ev({ signedIn: true })) === true && parseSessionEvent(ev({ signedIn: false })) === false && parseSessionEvent(ev({ signedIn: 1 })) === null && parseSessionEvent(ev(undefined)) === null);

// --- wiring through the real registry rows ---
const row = (id: number, from: string, enabled: boolean, params: object) => ({ id, from, enabled, params, hash: "h" + id });
const payload = (flags: Record<string, ReturnType<typeof row>[]>) => ({
  schema: 1,
  flags: Object.fromEntries(Object.entries(flags).map(([k, v]) => [k, { versions: v }])),
});
const FROM = "2020-01-01";
const live = (flags: Record<string, ReturnType<typeof row>[]>) => {
  resetFlagsForTest();
  setRemoteFeatures(payload(flags));
  return shellDecision({ shellVersion: 1, flagsLoaded: flagsLoaded(), appShell: appFlags().appShell, lobby: clientFlagsSnapshot().lobby });
};
resetFlagsForTest();
check("no rows and no cache: flagsLoaded false, both app keys off, ClientFlags never carries them", !flagsLoaded() && appFlags().appShell === null && appFlags().appReview === null && !("appShell" in clientFlagsSnapshot()));
check("no app.shell row but ui.lobby on: still fallback (the app never follows ui.lobby alone)", live({ "ui.lobby": [row(1, FROM, true, LOBBY)] }).reason === "switch-off");
check("both rows on: shell on", live({ "ui.lobby": [row(1, FROM, true, LOBBY)], "app.shell": [row(2, FROM, true, { minShell: 1 })] }).on);
check("ui.lobby row switched off: fallback lobby-off", live({ "ui.lobby": [row(1, FROM, false, LOBBY)], "app.shell": [row(2, FROM, true, { minShell: 1 })] }).reason === "lobby-off");
check("app.shell emergency off (later row, disabled): fallback", live({ "ui.lobby": [row(1, FROM, true, LOBBY)], "app.shell": [row(2, FROM, true, {}), row(3, FROM, false, {})] }).reason === "switch-off");
check("old production rows (no app keys at all): fallback, as 1.1", (() => {
  const r = live({ "ui.lobby": [row(1, FROM, true, LOBBY)], overdrive: [row(9, FROM, true, {})] });
  return !r.on;
})());
check("a creator-style force: preview flags give the registry defaults", (() => {
  resetFlagsForTest();
  const p = { "ui.lobby": true, "app.shell": true };
  const r = shellDecision({ shellVersion: 1, flagsLoaded: true, appShell: appFlags(p).appShell, lobby: clientFlagsSnapshot(p).lobby });
  return r.on && r.lobby?.briefing === true;
})());
resetFlagsForTest();

// --- cached shell flag fallback (cold launch resilience) ---
{
  const makeStore = (): ShellStorageLike & { data: Record<string, string> } => {
    const data: Record<string, string> = {};
    return {
      data,
      getItem: (k) => (k in data ? data[k]! : null),
      setItem: (k, v) => {
        data[k] = v;
      },
    };
  };
  const T0 = 1_800_000_000_000;
  const s = makeStore();

  // Brand-new offline launch with no cache falls back to SwiftUI (no-flags).
  const firstOffline = resolveShellDecisionWithCache({ ...base, flagsLoaded: false }, s, { now: T0 });
  check("cache: brand-new offline launch falls back with no-flags", !firstOffline.on && firstOffline.reason === "no-flags");

  // Live ON decision populates cache.
  const liveOn = resolveShellDecisionWithCache(base, s, { now: T0 });
  check("cache: live ON decision saves to storage", liveOn.on && typeof s.data[SHELL_CACHE_KEY] === "string");

  // Subsequent slow launch (!flagsLoaded) uses cached ON instead of flashing SwiftUI Home.
  const cachedOn = resolveShellDecisionWithCache({ ...base, flagsLoaded: false, appShell: null, lobby: null }, s, { now: T0 + 60_000 });
  check("cache: slow launch uses cached ON decision", cachedOn.on && cachedOn.reason === "on" && cachedOn.lobby?.tabBar === true && cachedOn.stories);

  // Version mismatch (protocol bumped) ignores stale cache.
  const wrongVer = resolveShellDecisionWithCache({ ...base, shellVersion: 2, flagsLoaded: false }, s, { now: T0 + 60_000 });
  check("cache: shellVersion mismatch ignores cached decision", !wrongVer.on && wrongVer.reason === "no-flags");

  // Expired cache (> 7 days) is ignored.
  const expired = loadCachedShellDecision(s, 1, T0 + SHELL_CACHE_MAX_AGE_MS + 1);
  check("cache: expired cache returns null", expired === null);

  // Far-future timestamp is rejected.
  const future = loadCachedShellDecision(s, 1, T0 - 120_000);
  check("cache: far-future savedAt rejected", future === null);

  // Live emergency OFF overrides cache immediately AND clears cached ON for future offline launches.
  const emergencyOff = resolveShellDecisionWithCache({ ...base, flagsLoaded: true, appShell: null }, s, { now: T0 + 120_000 });
  const afterEmergencyOffline = resolveShellDecisionWithCache({ ...base, flagsLoaded: false }, s, { now: T0 + 180_000 });
  check("cache: live app.shell emergency OFF wins immediately and clears cached ON", !emergencyOff.on && emergencyOff.reason === "switch-off" && !afterEmergencyOffline.on && afterEmergencyOffline.reason === "no-flags");

  // Late live emergency OFF saved via saveCachedShellDecision also clears cached ON.
  saveCachedShellDecision(s, 1, liveOn, T0 + 200_000);
  check("cache: re-seeded ON cache loads", loadCachedShellDecision(s, 1, T0 + 201_000)?.on === true);
  saveCachedShellDecision(s, 1, shellDecision({ ...base, appShell: null }), T0 + 202_000);
  check("cache: late emergency OFF overwrite clears cached ON", loadCachedShellDecision(s, 1, T0 + 203_000) === null);

  // Forced crew preview never pollutes persistent cache.
  const sForced = makeStore();
  const forcedRes = resolveShellDecisionWithCache(base, sForced, { forced: true, now: T0 });
  check("cache: shellForce=1 never writes cache", forcedRes.on && !(SHELL_CACHE_KEY in sForced.data));

  // Corrupted cache JSON fails safely.
  const sBad = makeStore();
  sBad.setItem(SHELL_CACHE_KEY, "{not-json");
  check("cache: corrupted JSON ignored safely", loadCachedShellDecision(sBad, 1, T0) === null);
}

// --- source wiring (no DOM test env) ---
const src = (f: string): string => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const main = src("src/main.ts");
const native = src("src/native.ts");
const ui = src("src/ui.ts");
const orionAppSwift = src("ios/App/App/OrionApp.swift");
const webPlaySwift = src("ios/App/App/WebPlay.swift");
const appModelSwift = src("ios/App/App/AppModel.swift");

const waitMatch = main.match(/const SHELL_FLAGS_WAIT_MS = (\d+);/);
const swiftTimeoutMatch = orionAppSwift.match(/Task\.sleep\(nanoseconds:\s*([0-9_]+)\)/);
const jsWaitMs = waitMatch ? Number(waitMatch[1]) : 0;
const swiftTimeoutMs = swiftTimeoutMatch ? Number(swiftTimeoutMatch[1]!.replace(/_/g, "")) / 1_000_000 : 0;

check("main: shell boots after flagsReady(2500) and posts shellReady or shellFallback", /flagsReady\(SHELL_FLAGS_WAIT_MS\)/.test(main) && jsWaitMs === 2500 && /type: "shellReady"/.test(main) && /type: "shellFallback", reason/.test(main));
check("budget: JS SHELL_FLAGS_WAIT_MS is strictly shorter than Swift splash timeout", jsWaitMs > 0 && swiftTimeoutMs >= 5000 && jsWaitMs < swiftTimeoutMs, `js=${jsWaitMs}ms swift=${swiftTimeoutMs}ms`);
check("main: shell boot uses cached fallback and updates cache on late flags", /resolveShellDecisionWithCache\(/.test(main) && /saveCachedShellDecision\(/.test(main) && /shellState = decideShell\(true\)/.test(main));
check("main: shell skips the tap-to-enter gate", /else if \(isShellHost\(\)\) void bootShellHost\(\);[\s\S]{0,180}ui\.showIntroGate/.test(main));
check("main: lobby allowed = website or shell on, params from the AND-combined decision", /isShellHost\(\) \? shellState\.on : !isAppBinary\(\)/.test(main) && /isShellHost\(\) \? shellState\.lobby : clientFlagsSnapshot\(PREVIEW_FLAGS\)\.lobby/.test(main));
check("main: briefing context reads the host lobby params", /params: hostLobbyParams\(\),\s*allowed: lobbyHostAllowed\(\)/.test(main));
check("main: stories narrowed by app.shell.stories", /shellState\.stories/.test(main));
check("main: a shell that is off stays blank (Swift owns the screen)", /IS_NATIVE_PLAY \|\| \(isAppBinary\(\) && !\(isShellHost\(\) && shellState\.on\)\)/.test(main));
check("main: shellForce needs the server-confirmed session", /shellForceAllowed\(location\.search, api\)/.test(main));
check("main: native tier and session events are handled", /"orion-native-tier"/.test(main) && /"orion-native-session"/.test(main) && /adoptStoredSession/.test(main) && /setNativeGold\(gold\)/.test(main));
check("main: signedOut is posted on a rejected token, once", /onSessionRejected = \(\) =>/.test(main) && /shellSignedOutPosted/.test(main));
check("main: shellSignedOutPosted latch resets when orion-native-session restores signed-in session", /if \(signedIn\) shellSignedOutPosted = false;/.test(main));
check("main: pendingNativeAuth clears on shellSettingsClosed and startRun (no racy pointerdown wipe)", /"shellSettingsClosed"/.test(main) && /pendingNativeAuth = null;/.test(main) && !/if \(pendingNativeAuth\) pendingNativeAuth = null;/.test(main));
check("swift: Settings onDismiss dispatches pushSession and notifySettingsClosed (shellSettingsClosed)", /channel\.pushSession\(\)/.test(orionAppSwift) && /channel\.notifySettingsClosed\(\)/.test(orionAppSwift) && /shellSettingsClosed/.test(webPlaySwift));
check("swift: PremiumContext maps web paywall sources safely with generic fallback", /static func fromBridge/.test(appModelSwift) && /PremiumContext\.fromBridge\(/.test(webPlaySwift));
check("ui: showCustomScreen passes this.lobbyParams into tabBar", /showCustomScreen[\s\S]{0,300}tabBar\(opts\.tab, this\.tabCallbacks\(\), this\.lobbyParams\)/.test(ui));
check("main: the app never logs a web visit", /if \(!isAppBinary\(\)\) api\.logVisit/.test(main));
check("main: community sign in / profile route to native Settings in the shell", /community\.nativeAccountRoute = /.test(main) && /type: "openSettings", section/.test(main));
check("main: session export after runs, a confirmed save, a run refused for the cap, guest signup, recovered sign-in and auth change (shell only)", (main.match(/if \(isShellHost\(\)\) exportNativeSession\(\)/g) ?? []).length === 6);
check("native: chrome{playing} goes to the bridge in the shell", /isShellHost\(\)\) \{[^}]*type: "chrome", playing/.test(native));
check("native: shell-only messages are no-ops elsewhere", /export function postShell\(msg: ShellMessage\): void \{\s*if \(!isShellHost\(\)\) return;/.test(native));
{
  const comm = src("src/community.ts");
  const profile = comm.slice(comm.indexOf("showProfile(): void {"), comm.indexOf("showPilot(callsign"));
  check("community: sign in routes to native Settings in the shell", /showAuth\(onDone: \(\) => void, onBack\?: \(\) => void\): void \{\s*if \(this\.nativeAccountRoute\?\.\("pilot", onDone\)\) return;/.test(comm));
  check("community: the web profile stays in the shell (no early native route)", !/showProfile\(\): void \{\s*if \(this\.nativeAccountRoute/.test(comm));
  check("community: in the shell the profile swaps sign out and delete for one native Account button", /const route = this\.nativeAccountRoute;\s*if \(route\) \{[\s\S]*?Account \(sign out, delete\)[\s\S]*?\} else \{[\s\S]*?this\.api\.logout\(\)/.test(profile) && /if \(!route\) danger\.appendChild\(/.test(profile) && /if \(!route\) body\.appendChild\(danger\)/.test(profile));
}
check("api: session adoption and rejection hooks exist", /adoptStoredSession\(\)/.test(src("src/api.ts")) && /onSessionRejected/.test(src("src/api.ts")));

// the one new network-free guard: no module added for the shell touches Stripe
check("appShell.ts and reviewPrompt.ts mention no Stripe, checkout or price", !/stripe|checkout|price/i.test(src("src/appShell.ts") + src("src/reviewPrompt.ts")));

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nall app shell checks passed");
