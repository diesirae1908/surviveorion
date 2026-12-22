/**
 * Client/server switch-registry parity (like test-patrol-date.ts): shared
 * fixtures run through src/flags.ts and server/flags.mjs must agree on the
 * resolved flag and the ruleset id. Also pins config.ts OVERDRIVE to the
 * registry defaults and that every flag key referenced in src/ exists.
 * Run: npx tsx scripts/test-flag-parity.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

process.env.ORION_DB = ":memory:"; // server/flags.mjs imports the store

import { OVERDRIVE } from "../src/config";
import { resolveFlagFrom, rulesetIdFrom, type FlagRow } from "../src/flags";

const server = await import("../server/flags.mjs");

let failures = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` - ${detail}` : ""}`);
  if (!ok) failures++;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = JSON.parse(fs.readFileSync(path.join(here, "fixtures", "flags-fixtures.json"), "utf8")) as {
  cases: Array<{
    name: string;
    date: string;
    rows: FlagRow[];
    expect: { overdrive: { versionId: string; enabled: boolean }; rulesetId: string };
  }>;
};

for (const c of fixtures.cases) {
  const cl = resolveFlagFrom("overdrive", c.date, c.rows)!;
  const sv = server.resolveFlag("overdrive", c.date, c.rows)!;
  check(`${c.name}: client resolves as expected`, cl.versionId === c.expect.overdrive.versionId && cl.enabled === c.expect.overdrive.enabled);
  check(`${c.name}: server resolves as expected`, sv.versionId === c.expect.overdrive.versionId && sv.enabled === c.expect.overdrive.enabled);
  check(`${c.name}: client and server params and hash identical`, JSON.stringify(cl.params) === JSON.stringify(sv.params) && cl.hash === sv.hash);
  const clId = rulesetIdFrom(c.date, c.rows);
  const svId = server.rulesetIdFor(c.date, c.rows);
  check(`${c.name}: rulesetId ${c.expect.rulesetId}`, clId === c.expect.rulesetId && svId === c.expect.rulesetId, `${clId} / ${svId}`);
}

// every registry key resolves the same way on both sides with no rows
const registry = server.loadRegistry();
for (const key of Object.keys(registry.flags)) {
  const cl = resolveFlagFrom(key, "2026-11-10", [])!;
  const sv = server.resolveFlag(key, "2026-11-10", [])!;
  check(`${key}: default resolution identical`, cl.versionId === sv.versionId && cl.enabled === sv.enabled && JSON.stringify(cl.params) === JSON.stringify(sv.params));
}

// the default-on id is the same literal on both sides (never ships on by default)
check("default-on ruleset id literal matches", (() => {
  const reg = JSON.parse(JSON.stringify(registry));
  reg.flags.overdrive.default.enabled = true;
  return server.rulesetIdFor("2026-11-10", [], reg) === "overdrive@d#default";
})());

// config.ts OVERDRIVE is the registry default, nothing else
check("config.ts OVERDRIVE equals registry defaults", JSON.stringify(OVERDRIVE) === JSON.stringify(registry.flags.overdrive.default.params));
check("materializing empty params gives the defaults", JSON.stringify(server.materializeParams(registry.flags.overdrive, {})) === JSON.stringify(registry.flags.overdrive.default.params));
const EXPECTED_KEYS = [
  "overdrive",
  "ui.overdriveFx",
  "ui.hud",
  "ui.result",
  "ui.lobby",
  "ui.challenge",
  "orders",
  "app.shell",
  "app.review",
  "mutators.overlay",
  "anticheat",
  "daily.fairness",
  "daily.lateFinish",
  "scores.safeRetry",
  "medals.v2",
  "bots.v2",
  "board.realOnly",
  "ui.audio",
  "ui.funnel",
];
check("all switches default off and the key list is exactly the expected one", Object.values(registry.flags).every((f) => (f as { default: { enabled: boolean } }).default.enabled === false) && JSON.stringify(Object.keys(registry.flags)) === JSON.stringify(EXPECTED_KEYS));

// no rows: ui.challenge is off on both sides, every sub-switch present and true (read with === true)
{
  const cl = resolveFlagFrom("ui.challenge", "2026-11-12", [])!;
  const sv = server.resolveFlag("ui.challenge", "2026-11-12", [])!;
  const params = registry.flags["ui.challenge"].default.params as Record<string, unknown>;
  check("no rows: ui.challenge off on both sides", !cl.enabled && !sv.enabled && cl.versionId === "d" && sv.versionId === "d");
  check("ui.challenge sub-switches are all booleans defaulting true", Object.values(params).length === 6 && Object.values(params).every((v) => v === true));
  check("ui.challenge is client kind (never enters the ruleset)", registry.flags["ui.challenge"].kind === "client" && server.rulesetIdFor("2026-11-12", []) === "base");
}

// old production rows (fixture old-row-930b7b4) resolve identically on both sides and are used as stored
const oldFx = (JSON.parse(fs.readFileSync(path.join(here, "fixtures", "flags-fixtures.json"), "utf8")) as { "old-row-930b7b4": { params: Record<string, unknown> } })["old-row-930b7b4"];
for (const [key, params] of Object.entries(oldFx.params)) {
  const oldRows: FlagRow[] = [{ id: 1, from: "2026-10-31", enabled: true, hash: "0ld00000", params }];
  const cl = resolveFlagFrom(key, "2026-11-01", oldRows)!;
  const sv = server.resolveFlag(key, "2026-11-01", oldRows)!;
  check(`old-row-930b7b4 ${key}: client and server use the stored params as-is`, JSON.stringify(cl.params) === JSON.stringify(params) && JSON.stringify(sv.params) === JSON.stringify(params));
}
check("old-row-930b7b4 overdrive needs generation 1 on the server", server.requiredGenForParams(oldFx.params.overdrive) === 1);

// capsSince: every listed path exists in the registry defaults and is a no-op there
const caps = registry.capsSince?.overdrive ?? {};
const getPath = (o: unknown, dotted: string): unknown => dotted.split(".").reduce((x, k) => (x && typeof x === "object" ? (x as Record<string, unknown>)[k] : undefined), o);
const defOd = registry.flags.overdrive.default.params;
check("every capsSince path exists in the overdrive defaults", Object.keys(caps).every((p) => getPath(defOd, p) !== undefined), Object.keys(caps).filter((p) => getPath(defOd, p) === undefined).join(", "));
check("every capsSince path is a no-op by default (defaults need generation 1)", server.requiredGenForParams(defOd) === 1);
check("overdrive gen-3 booleans: capsSince = 3, false or absent needs gen 1, true needs gen 3", (() => {
  const withoutNew = { ...defOd };
  delete withoutNew.bestClearanceInBand;
  delete withoutNew.smoothHotDecay;
  return (
    caps.bestClearanceInBand === 3 &&
    caps.smoothHotDecay === 3 &&
    defOd.bestClearanceInBand === false &&
    defOd.smoothHotDecay === false &&
    server.requiredGenForParams(withoutNew) === 1 &&
    server.requiredGenForParams({ ...defOd, bestClearanceInBand: true }) === 3 &&
    server.requiredGenForParams({ ...defOd, smoothHotDecay: true }) === 3
  );
})());
check("overdrive gen-4 dailyFlight: capsSince = 4, default false, false or absent needs gen 1, true needs gen 4", (() => {
  const withoutNew = { ...defOd };
  delete withoutNew.dailyFlight;
  return (
    caps.dailyFlight === 4 &&
    defOd.dailyFlight === false &&
    server.requiredGenForParams(withoutNew) === 1 &&
    server.requiredGenForParams({ ...defOd, dailyFlight: false }) === 1 &&
    server.requiredGenForParams({ ...defOd, dailyFlight: true }) === 4 &&
    server.requiredGenForParams({ ...defOd, dailyFlight: true, smoothHotDecay: true }) === 4
  );
})());
check("dailyFlight rows: false or absent keep the ruleset id; a flight row is its own ruleset on client and server", (() => {
  const absentRow: FlagRow[] = [{ id: 12, from: "2026-12-01", enabled: true, hash: "1234abcd", params: oldFx.params.overdrive }];
  const falseRow: FlagRow[] = [{ id: 12, from: "2026-12-01", enabled: true, hash: "1234abcd", params: { ...oldFx.params.overdrive, dailyFlight: false } }];
  const onRows: FlagRow[] = [...absentRow, { id: 13, from: "2026-12-05", enabled: true, hash: "f119a7e4", params: { ...oldFx.params.overdrive, dailyFlight: true } }];
  return (
    server.rulesetIdFor("2026-12-06", falseRow) === "overdrive@12#1234abcd" &&
    rulesetIdFrom("2026-12-06", absentRow) === rulesetIdFrom("2026-12-06", falseRow) &&
    server.rulesetIdFor("2026-12-06", onRows) === "overdrive@13#f119a7e4" &&
    rulesetIdFrom("2026-12-06", onRows) === "overdrive@13#f119a7e4" &&
    server.rulesetIdFor("2026-12-04", onRows) === "overdrive@12#1234abcd"
  );
})());
check("rulesetIdFor stays identical when new overdrive booleans are false or absent", (() => {
  const absentRow: FlagRow[] = [{ id: 12, from: "2026-12-01", enabled: true, hash: "1234abcd", params: oldFx.params.overdrive }];
  const falseRow: FlagRow[] = [{ id: 12, from: "2026-12-01", enabled: true, hash: "1234abcd", params: { ...oldFx.params.overdrive, bestClearanceInBand: false, smoothHotDecay: false } }];
  return (
    server.rulesetIdFor("2026-12-06", absentRow) === "overdrive@12#1234abcd" &&
    server.rulesetIdFor("2026-12-06", falseRow) === "overdrive@12#1234abcd" &&
    rulesetIdFrom("2026-12-06", absentRow) === rulesetIdFrom("2026-12-06", falseRow) &&
    server.rulesetIdFor("2026-12-06", []) === "base"
  );
})());

// growth-readiness switches: kinds, defaults, bounds clamping
{
  const f = registry.flags;
  check(
    "new growth switches have expected kinds and areas",
    f.anticheat.kind === "client" &&
      f.anticheat.area === "ops" &&
      f["daily.fairness"].kind === "gameplay" &&
      f["daily.fairness"].area === "gameplay" &&
      f["medals.v2"].kind === "gameplay" &&
      f["medals.v2"].area === "gameplay" &&
      f["bots.v2"].kind === "gameplay" &&
      f["bots.v2"].area === "gameplay" &&
      f["board.realOnly"].kind === "gameplay" &&
      f["board.realOnly"].area === "gameplay" &&
      f["ui.audio"].kind === "client" &&
      f["ui.audio"].area === "ui.audio" &&
      f["ui.funnel"].kind === "client" &&
      f["ui.funnel"].area === "ui.funnel",
  );
  const fairLow = server.materializeParamsReport(f["daily.fairness"], { rankedAttempts: 1 });
  const fairHigh = server.materializeParamsReport(f["daily.fairness"], { rankedAttempts: 99 });
  check(
    "daily.fairness.rankedAttempts clamps to [3, 10] floor 3",
    fairLow.params.rankedAttempts === 3 &&
      fairHigh.params.rankedAttempts === 10 &&
      fairLow.clamped.some((c: { path: string; stored: number }) => c.path === "rankedAttempts" && c.stored === 3),
  );
  const acClamp = server.materializeParamsReport(f.anticheat, {
    minWallClockRatio: 0.1,
    maxRankedSeconds: 9999,
    tokenlessMaxScore: 1000,
    authPerMinIp: 1,
    authPerHourIp: 5000,
    challengeEventCapPerIpDay: 1,
  });
  check(
    "anticheat bounds clamp all 6 numeric params",
    acClamp.params.minWallClockRatio === 0.5 &&
      acClamp.params.maxRankedSeconds === 3600 &&
      acClamp.params.tokenlessMaxScore === 50000 &&
      acClamp.params.authPerMinIp === 5 &&
      acClamp.params.authPerHourIp === 1000 &&
      acClamp.params.challengeEventCapPerIpDay === 5 &&
      acClamp.clamped.length === 6,
  );
  const medClamp = server.materializeParamsReport(f["medals.v2"], { copper: 1, silver: 999999, gold: 50 });
  check(
    "medals.v2 bounds clamp copper/silver/gold",
    medClamp.params.copper === 10000 && medClamp.params.silver === 200000 && medClamp.params.gold === 120000,
  );
  const botClamp = server.materializeParamsReport(f["bots.v2"], { tiltRatioPct: 90 });
  const audClamp = server.materializeParamsReport(f["ui.audio"], { killVoiceLimit: 0 });
  const funClamp = server.materializeParamsReport(f["ui.funnel"], { briefingMs: 100 });
  check(
    "bots.v2, ui.audio, ui.funnel bounds clamp cleanly",
    botClamp.params.tiltRatioPct === 50 && audClamp.params.killVoiceLimit === 1 && funClamp.params.briefingMs === 600,
  );
}

// every flag key referenced in src/ exists in the registry
const keys = new Set(Object.keys(registry.flags));
const files: string[] = [];
(function walk(d: string): void {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.ts$/.test(e.name)) files.push(p);
  }
})(path.join(here, "..", "src"));
const missing: string[] = [];
for (const f of files) {
  const src = fs.readFileSync(f, "utf8");
  for (const m of src.matchAll(/\b(?:resolveFlag|resolveFlagFrom|effectiveFlag)\(\s*"([^"]+)"/g)) {
    if (!keys.has(m[1])) missing.push(`${path.basename(f)}:${m[1]}`);
  }
  for (const m of src.matchAll(/["'](ui\.[A-Za-z]+)["']/g)) {
    if (!keys.has(m[1])) missing.push(`${path.basename(f)}:${m[1]}`);
  }
}
check("every flag key referenced in src/ exists in the registry", missing.length === 0, missing.join(", "));

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
