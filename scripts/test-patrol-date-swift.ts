/**
 * iOS patrol-day boundaries: compiles the real ios/App/App/PatrolDate.swift and
 * checks it against fixed instants and the client + server helpers.
 * macOS only: needs swiftc (command line tools, no Xcode), no network.
 * Run: npx tsx scripts/test-patrol-date-swift.ts
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { nextPatrolMidnight, patrolDateStr, patrolDayStartMs } from "../src/patrolDate";
import {
  nextPatrolMidnight as nextPatrolMidnightServer,
  patrolDateStr as patrolDateStrServer,
  patrolDayStartMs as patrolDayStartMsServer,
} from "../server/patrolDate.mjs";

let failures = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `: ${detail}` : ""}`);
  if (!ok) failures++;
}

// Reads "day <YYYY-MM-DD>" or "next <epoch ms>", one per line.
const DRIVER = `import Foundation
func ms(_ d: Date) -> Int { Int((d.timeIntervalSince1970 * 1000).rounded()) }
while let line = readLine() {
    let p = line.split(separator: " ").map(String.init)
    if p[0] == "day" {
        print(ms(PatrolDate.dayStart(p[1])))
    } else {
        let now = Date(timeIntervalSince1970: Double(p[1])! / 1000)
        print(PatrolDate.dateString(from: now), ms(PatrolDate.nextMidnight(after: now)))
    }
}
`;

const DAY_STARTS: Array<[string, string]> = [
  ["2027-03-13", "2027-03-13T08:00:00.000Z"],
  ["2027-03-14", "2027-03-14T08:00:00.000Z"], // spring forward
  ["2027-03-15", "2027-03-15T07:00:00.000Z"],
  ["2027-07-01", "2027-07-01T07:00:00.000Z"],
  ["2027-11-06", "2027-11-06T07:00:00.000Z"],
  ["2027-11-07", "2027-11-07T07:00:00.000Z"], // fall back
  ["2027-11-08", "2027-11-08T08:00:00.000Z"],
  ["2026-12-31", "2026-12-31T08:00:00.000Z"],
  ["2027-01-01", "2027-01-01T08:00:00.000Z"],
  ["2028-02-29", "2028-02-29T08:00:00.000Z"],
];
const NEXTS: Array<[string, string]> = [
  ["2027-03-13T23:30:00-08:00", "2027-03-14T08:00:00.000Z"],
  ["2027-03-14T00:00:00-08:00", "2027-03-15T07:00:00.000Z"],
  ["2027-03-14T03:00:00-07:00", "2027-03-15T07:00:00.000Z"],
  ["2027-07-01T12:00:00-07:00", "2027-07-02T07:00:00.000Z"],
  ["2027-11-06T23:30:00-07:00", "2027-11-07T07:00:00.000Z"],
  ["2027-11-07T01:30:00-07:00", "2027-11-08T08:00:00.000Z"],
  ["2027-11-07T01:30:00-08:00", "2027-11-08T08:00:00.000Z"], // repeated hour
  ["2026-12-31T23:59:59-08:00", "2027-01-01T08:00:00.000Z"],
  ["2027-01-01T00:00:00-08:00", "2027-01-02T08:00:00.000Z"],
];

// Parity sweep: every civil date, and an instant every 6 hours (UTC), 2026 to 2030.
const sweepDays: string[] = [];
const sweepInstants: number[] = [];
const HOUR = 3_600_000;
for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2031, 0, 1); t += 24 * HOUR) {
  sweepDays.push(new Date(t).toISOString().slice(0, 10));
  for (let h = 0; h < 24; h += 6) sweepInstants.push(t + h * HOUR);
}

const days = [...DAY_STARTS.map(([d]) => d), ...sweepDays];
const instants = [...NEXTS.map(([from]) => Date.parse(from)), ...sweepInstants];
const queries = [...days.map((d) => `day ${d}`), ...instants.map((t) => `next ${t}`)];

if (process.platform !== "darwin") {
  console.error("This test needs macOS and swiftc. Nothing was checked.");
  process.exit(1);
}

const swiftSource = fileURLToPath(new URL("../ios/App/App/PatrolDate.swift", import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "orion-patrol-date-"));
try {
  const main = join(tmp, "main.swift");
  const bin = join(tmp, "patrol-date");
  writeFileSync(main, DRIVER);
  execFileSync("swiftc", ["-module-cache-path", join(tmp, "cache"), swiftSource, main, "-o", bin], {
    stdio: "inherit",
  });

  // The phone's own time zone must not matter.
  for (const TZ of ["America/Los_Angeles", "Pacific/Auckland"]) {
    const out = execFileSync(bin, { input: `${queries.join("\n")}\n`, encoding: "utf8", env: { ...process.env, TZ } })
      .trim()
      .split("\n");
    check(`[${TZ}] one answer per query`, out.length === queries.length, `${out.length}/${queries.length}`);
    const starts = out.slice(0, days.length).map(Number);
    const nexts = out.slice(days.length);

    DAY_STARTS.forEach(([d, want], i) => {
      const off = (starts[i] - Date.parse(want)) / 1000;
      check(`[${TZ}] dayStart ${d} = ${want}`, off === 0, off === 0 ? "" : `off by ${off}s`);
    });
    NEXTS.forEach(([from, want], i) => {
      const off = (Number(nexts[i]?.split(" ")[1]) - Date.parse(want)) / 1000;
      check(`[${TZ}] nextMidnight from ${from} = ${want}`, off === 0, off === 0 ? "" : `off by ${off}s`);
    });

    const badDays = days.filter(
      (d, i) => starts[i] !== patrolDayStartMs(d) || starts[i] !== patrolDayStartMsServer(d),
    );
    check(
      `[${TZ}] dayStart agrees with client and server`,
      badDays.length === 0,
      badDays.length ? `${badDays.length} differ, e.g. ${badDays.slice(0, 5).join(", ")}` : `${days.length} dates`,
    );
    const badInstants = instants.filter((t, i) => {
      const now = new Date(t);
      return (
        nexts[i] !== `${patrolDateStr(now)} ${nextPatrolMidnight(now).getTime()}` ||
        nexts[i] !== `${patrolDateStrServer(now)} ${nextPatrolMidnightServer(now).getTime()}`
      );
    });
    check(
      `[${TZ}] dateString and nextMidnight agree with client and server`,
      badInstants.length === 0,
      badInstants.length
        ? `${badInstants.length} differ, e.g. ${badInstants.slice(0, 5).map((t) => new Date(t).toISOString()).join(", ")}`
        : `${instants.length} instants`,
    );
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
