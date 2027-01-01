/**
 * The iPhone app reopens a guest whose session has ended, as the website does: the same pilot, once, and only the
 * guest this phone knows. A sign-in, a sign-out or a deletion stands, and the page inside the app follows.
 *
 * Lifts the real session code out of AppModel.swift, the real Keychain accessors and the real shell bridge, compiles
 * them with the real APIClient.swift and scripts/test-native-guest.swift, and runs them against a server in memory.
 * The Swift half needs swiftc and macOS frameworks. Without them it is skipped and says so.
 * The page's half runs in scripts/test-guest-save.ts ("ended: the app reopens").
 * Run: npx tsx scripts/test-native-guest.ts
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(new URL(".", import.meta.url).pathname, "..");
const app = (f: string): string => path.join(ROOT, "ios/App/App", `${f}.swift`);
const read = (f: string): string => fs.readFileSync(f, "utf8");
const model = read(app("AppModel"));
const keychain = read(app("KeychainStore"));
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
check("the shell hears about a reopened session", root.includes(".onReceive(model.sessionReopened) { channel.resumeSession(after: $0) }"));
check("the page's own sign-out report refreshes the app", root.includes("onSignedOut: { Task { await model.refresh() } }"));
check("the page leaves reopening at startup to the app", /private lapsedGuest\(\)[^{]*\{\s*try \{\s*if \(isAppBinary\(\)/.test(read(path.join(ROOT, "src/api.ts"))));

// --- the real code, offline ---
if (process.platform !== "darwin" || spawnSync("swiftc", ["--version"]).status !== 0) {
  console.log("SKIP  swift guest: needs swiftc on macOS");
} else {
  const parts: Record<string, string> = {
    "guest-pilot": lift(keychain, "struct GuestPilot:", "enum KeychainStore"),
    keychain: lift(keychain, "static var token:", "\n}\n"),
    bridge: lift(web, "func pushTier(", "private func requestLandscape()"),
    channel: lift(web, "final class ShellChannel", "/// The web lobby (`?shell=`)"),
    session: lift(model, "private func clearPilotBoard()", "var appVersion:") + lift(model, "func applyBridgeSession(", "/// The web shell saved one more quit"),
  };
  const fixture = read(path.join(ROOT, "scripts/test-native-guest.swift")).replace(/^ *\/\/ LIFT (\S+)$/gm, (_m, key: string) => {
    if (!parts[key]) throw new Error(`no source for LIFT ${key}`);
    return parts[key];
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orion-guest-"));
  try {
    const main = path.join(dir, "Guest.swift");
    const bin = path.join(dir, "t");
    fs.writeFileSync(main, fixture);
    const built = spawnSync("swiftc", ["-swift-version", "5", "-parse-as-library", "-module-cache-path", path.join(dir, "cache"), "-o", bin,
      ...["APIClient", "DailyFairness", "MutatorCatalog", "PatrolDate", "PreferencesStore"].map(app), main], { encoding: "utf8" });
    check("the real session code and client compile", built.status === 0, built.stderr);
    if (built.status === 0) {
      const run = spawnSync(bin, { encoding: "utf8", timeout: 60_000 });
      process.stdout.write(run.stdout ?? "");
      check("swift guest checks", run.status === 0, run.stderr || run.signal);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll native-guest checks passed.");
