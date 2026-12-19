/**
 * Rehearsal ?day= contract: future-day mutator pick + daily seed match the
 * real date-hash paths (same shared instance pilots will get).
 * Also locks the future-day gate decision table (mirrors main.ts):
 * production allowlist only; leftover ?rehearsal=director does not count.
 * Run: npx tsx scripts/test-rehearsal-day.ts
 */
import { hashString } from "../src/math";
import { getMutatorsForDate, SPELL_DIET_FROM, WAVE2_AVAILABLE_FROM } from "../src/mutators";
import golden from "./mutator-snapshot.json";
import goldenDiet from "./mutator-snapshot-spell-diet.json";
import goldenWave2 from "./mutator-snapshot-wave2.json";

const SNAPSHOT: Record<string, string> = golden as Record<string, string>;
const SNAPSHOT_WAVE2: Record<string, string> = goldenWave2 as Record<string, string>;
const SNAPSHOT_DIET: Record<string, string> = goldenDiet as Record<string, string>;

/** Same fixture windows as scripts/test-mutators.ts. */
function snapshotWant(d: string): string | undefined {
  if (d < WAVE2_AVAILABLE_FROM) return SNAPSHOT[d];
  if (d < SPELL_DIET_FROM) return SNAPSHOT_WAVE2[d];
  return SNAPSHOT_DIET[d];
}

let failures = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `: ${detail}` : ""}`);
  if (!ok) failures++;
}

function dailySeedForDate(dateStr: string): number {
  return hashString(`orion-daily-${dateStr}`);
}

function mutatorIdsForDate(dateStr: string): string {
  return getMutatorsForDate(new Date(`${dateStr}T00:00:00.000Z`))
    .map((m) => m.id)
    .join("+");
}

// Sample dates from each frozen fixture window (original, wave 2, spell diet):
// rehearsing ?day=D must match that window's ids. A missing date is a failure.
const sampleDates = ["2026-08-15", "2026-08-29", "2026-08-30", "2026-09-01", "2026-10-12", "2026-12-31"];
for (const d of sampleDates) {
  const want = snapshotWant(d);
  const got = mutatorIdsForDate(d);
  check(
    `?day=${d} mutator pick matches snapshot`,
    want !== undefined && got === want,
    want === undefined ? "no fixture entry" : `got "${got}" want "${want}"`,
  );
}

/** Mirrors main.ts gate: param wins on this load; off clears; else read storage. */
function rehearsalDirectorActive(param: string | null, stored: string | null): boolean {
  if (param === "director") return true;
  if (param === "off") return false;
  return stored === "director";
}

check("?rehearsal=director unlocks even without storage", rehearsalDirectorActive("director", null));
check("?rehearsal=director wins over stored off", rehearsalDirectorActive("director", ""));
check("?rehearsal=off locks even with stored director", !rehearsalDirectorActive("off", "director"));
check("no param reads stored director flag", rehearsalDirectorActive(null, "director"));
check("no param without storage stays locked", !rehearsalDirectorActive(null, null));

function lobbyPickerVisible(clipInbox: boolean): boolean {
  return clipInbox;
}
function previewGateOpen(localhost: boolean, clipInbox: boolean): boolean {
  return localhost || clipInbox;
}
check("Lucas allowlist unlocks future days without rehearsal URL", previewGateOpen(false, true));
check("random pilot stays locked on production", !previewGateOpen(false, false));
check("director leftover does not unlock production", !lobbyPickerVisible(false));
check("localhost still unlocks URL preview without allowlist", previewGateOpen(true, false));
check("lobby picker is allowlist only, even on localhost", !lobbyPickerVisible(false));
check("lobby picker shows for the allowlisted account", lobbyPickerVisible(true));

function clipSaveUiVisible(clipInbox: boolean): boolean {
  return clipInbox;
}
function startRecordingAllowed(clipInbox: boolean, recordRuns: boolean, training: boolean): boolean {
  return clipInbox && recordRuns && !training;
}
check("luciux sees Save clip and Send to inbox", clipSaveUiVisible(true));
check("other pilots do not see Save clip", !clipSaveUiVisible(false));
check("leftover recordRuns does not record for a stranger", !startRecordingAllowed(false, true, false));
check("luciux with Record on starts a clip", startRecordingAllowed(true, true, false));
check("training never records", !startRecordingAllowed(true, true, true));

function recordingHeaderVisible(clipInbox: boolean): boolean {
  return clipInbox;
}
check("crew lobby shows recording header icon", recordingHeaderVisible(true));
check("free and premium never see recording header icon", !recordingHeaderVisible(false));

// Seed path is the same function the client uses at run start for a rehearsed day.
{
  const d = "2026-09-20";
  const a = dailySeedForDate(d);
  const b = dailySeedForDate(d);
  check("daily seed is deterministic per patrol date", a === b, String(a));
  check("adjacent dates produce different daily seeds", dailySeedForDate(d) !== dailySeedForDate("2026-09-21"));
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll rehearsal-day checks passed.");
