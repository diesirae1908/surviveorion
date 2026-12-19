/**
 * The iPhone patrol calendar: only the newest request fills it, and a session change clears it.
 * An expired session signs out the calendar and the web shell, once and only when confirmed.
 *
 * Lifts the real loading code out of CalendarView.swift, the real session code out of
 * AppModel.swift and the real shell bridge out of WebPlay.swift, compiles them with scripts/test-native-calendar.swift and runs them offline.
 * Without swiftc the Swift half is skipped and says so.
 * Run: npx tsx scripts/test-native-calendar.ts
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(new URL(".", import.meta.url).pathname, "..");
const app = (f: string): string => path.join(ROOT, "ios/App/App", `${f}.swift`);
const read = (f: string): string => fs.readFileSync(f, "utf8");
const calendar = read(app("CalendarView"));
const model = read(app("AppModel"));
const web = read(app("WebPlay"));
const root = read(app("OrionApp"));

let failures = 0;
function check(name: string, ok: boolean, detail: unknown = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `: ${String(detail)}`}`);
  if (!ok) failures++;
}
/** The source from `start` up to `end`, with `private` dropped so the checks can reach it. */
function lift(src: string, start: string, end: string): string {
  const a = src.indexOf(start);
  const b = src.indexOf(end, a);
  if (a < 0 || b < 0) throw new Error(`cannot lift "${start}" to "${end}"`);
  return src.slice(a, b).replace(/\b(?:file)?private /g, "");
}

// --- wiring that needs the iOS SDK to run ---
check("the calendar load belongs to its request", calendar.includes(".task(id: request) { await loadMonth() }"));
check("nothing else starts a calendar load", calendar.split("loadMonth()").length === 3);
check("views hear about a session change", model.includes("@Published private(set) var sessionEpoch = 0"));
check("the calendar never reads the token", !calendar.includes("KeychainStore"));
check("the shell hears about an expired session", root.includes(".onReceive(model.sessionExpired) { channel.expireSession($0) }"));
check("only the confirmed refusal reports an expiry", model.split("sessionExpired.send(").length === 2);
check("the shell holds an expiry back while Settings is up",
  /channel\.settingsOpen = true\s*showSettings = true/.test(root) && root.split("showSettings = true").length === 2 &&
  /\$showSettings, onDismiss: \{\s*channel\.settingsOpen = false\s*channel\.pushSession\(\)\s*channel\.notifySettingsClosed\(\)/.test(root));
check("returning to the app refreshes the account", /willEnterForegroundNotification\)\) \{ _ in\s*Task \{[^}]*await model\.refresh\(\)/.test(root));

// --- the real code, offline ---
if (spawnSync("swiftc", ["--version"]).status !== 0) {
  console.log("SKIP  swift calendar: no swiftc on this machine");
} else {
  const parts: Record<string, string> = {
    api: ["enum APIError:", "struct UserInfo:"].map((s, i) => lift(read(app("APIClient")), s, i ? "actor APIClient {" : "struct UserInfo:")).join(""),
    launch: lift(model, "struct PlayLaunch:", "@MainActor") + lift(model, "enum PlayMode:", "\n}\n") + "\n}",
    "calendar-models": lift(calendar, "enum CalendarDayKind", "/// Weekly list of past patrols"),
    "calendar-state": lift(calendar, "@State private var year", "@State private var premium"),
    "calendar-request": lift(calendar, "private var request:", "var body: some View"),
    "calendar-month": lift(calendar, "private func shift(", "private func tap("),
    "calendar-load": lift(calendar, "private func loadMonth()", "\n}\n\nstruct DayDetailSheet"),
    bridge: lift(web, "func pushTier(", "private func requestLandscape()"),
    channel: lift(web, "final class ShellChannel", "/// The web lobby (`?shell=`)"),
    session: lift(model, "private func clearPilotBoard()", "var appVersion:") + lift(model, "func applyBridgeSession(", "func showPremiumToast()"),
  };
  const fixture = read(path.join(ROOT, "scripts/test-native-calendar.swift")).replace(/^ *\/\/ LIFT (\S+)$/gm, (_m, key: string) => {
    if (!parts[key]) throw new Error(`no source for LIFT ${key}`);
    return parts[key];
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orion-calendar-"));
  try {
    const main = path.join(dir, "Calendar.swift");
    const bin = path.join(dir, "t");
    fs.writeFileSync(main, fixture);
    const built = spawnSync("swiftc", ["-swift-version", "5", "-parse-as-library", "-module-cache-path", path.join(dir, "cache"), "-o", bin,
      ...["DailyFairness", "MutatorCatalog", "PatrolDate", "PreferencesStore"].map(app), main], { encoding: "utf8" });
    check("the real calendar and session code compile", built.status === 0, built.stderr);
    if (built.status === 0) {
      const run = spawnSync(bin, { encoding: "utf8", timeout: 60_000 });
      process.stdout.write(run.stdout ?? "");
      check("swift calendar checks", run.status === 0, run.stderr || run.signal);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll native-calendar checks passed.");
