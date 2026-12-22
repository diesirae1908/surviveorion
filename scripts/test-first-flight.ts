/**
 * First Flight gate: fresh devices only, never native WebPlay, never spends
 * a daily attempt. Pure + a source tripwire on main.ts, then the real client on
 * the fake page: it says TUTORIAL from the warp to its end, and its skip flies
 * the real patrol. Nothing here has a layout: what fits needs a browser.
 * Run: npx tsx scripts/test-first-flight.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  FIRST_FLIGHT_HINT_ORB_AT,
  FIRST_FLIGHT_HINT_PATROL_AT,
  FIRST_FLIGHT_PATROL_LINE,
  FIRST_FLIGHT_PATROL_STRIP,
  FIRST_FLIGHT_SECONDS,
  firstFlightHint,
  shouldStartFirstFlight,
} from "../src/save.ts";
import { FakeStorage, Page } from "./lib/fake-page";

assert.equal(FIRST_FLIGHT_SECONDS, 25);
assert.equal(FIRST_FLIGHT_HINT_ORB_AT, 8);
assert.equal(FIRST_FLIGHT_HINT_PATROL_AT, 18);

assert.equal(shouldStartFirstFlight(0, false, false), true, "fresh web profile flies First Flight");
assert.equal(shouldStartFirstFlight(0, true, false), false, "already done");
assert.equal(shouldStartFirstFlight(1, false, false), false, "returning device skips");
assert.equal(
  shouldStartFirstFlight(0, false, true),
  false,
  "native ?nativePlay=daily skips First Flight",
);

assert.equal(firstFlightHint(0, true), "Drag anywhere to fly");
assert.equal(firstFlightHint(0, false), "WASD or arrows");
assert.equal(firstFlightHint(8, true), "Grab the glowing orb, it fires itself");
assert.equal(firstFlightHint(8, true, false), firstFlightHint(8, true), "overdrive off: hint unchanged");
assert.notEqual(firstFlightHint(8, true, true), firstFlightHint(8, true), "overdrive on: orb hint changes");
assert.equal(firstFlightHint(18, false), FIRST_FLIGHT_PATROL_STRIP);
assert.equal(FIRST_FLIGHT_PATROL_STRIP, "Same patrol for everyone. 3 attempts.");
assert.ok(
  FIRST_FLIGHT_PATROL_LINE.startsWith("Everyone flies this same patrol today."),
  "end screen keeps the full patrol sentence",
);

const ROOT = path.resolve(new URL(".", import.meta.url).pathname, "..");
const main = fs.readFileSync(path.join(ROOT, "src/main.ts"), "utf8");

assert.match(main, /shouldStartFirstFlight\(/);
assert.match(main, /runIsFirstFlight/);
assert.match(main, /markFirstFlightDone/);
assert.match(
  main,
  /runIsDaily = pendingDaily && !pendingTraining/,
  "First Flight is training, so runIsDaily is false",
);
assert.match(
  main,
  /if \(DAILY_ONLY && runIsDaily && !PREVIEW_ACTIVE && !isArchiveRun\(\) && !runIsUnranked\) \{(?:(?!\n  \}\n)[\s\S])*const held = holdsDay\(loadDailyDay\(runPatrolDate\)\);(?:(?!\n  \}\n)[\s\S])*activeFlight\.early\.used \+= 1;(?:(?!\n  \}\n)[\s\S])*held \? useDailyAttempt\(runPatrolDate, pilotOwner\(\)\)/,
  "useDailyAttempt stays behind runIsDaily, !runIsUnranked and the day's owner (First Flight and unranked practice never spend an attempt)",
);
assert.equal(main.match(/useDailyAttempt\(|early\.used \+= /g)?.length, 2, "and nothing else in main.ts spends one");
assert.doesNotMatch(
  main,
  /if \(runIsFirstFlight\)[\s\S]{0,120}useDailyAttempt/,
  "First Flight must never call useDailyAttempt",
);
assert.match(
  main,
  /if \(runIsTraining\) \{[\s\S]*?return;\s*\}/,
  "training / First Flight returns before submitRun",
);
assert.match(
  main,
  /shouldStartFirstFlight\(\s*loadRunCount\(\),\s*loadFirstFlightDone\(\),\s*IS_NATIVE_PLAY\s*\)/,
  "native daily skips the First Flight insertion",
);

assert.match(main, /ui\.showGuestWingmates/);
assert.match(
  main,
  /if \(!isAppBinary\(\) && !api\.signedIn\)/,
  "native play still uses community.showFriends (login) for Wingmates",
);
assert.match(
  main,
  /function openWebGoldPatrolPaywall\(source: PaywallSource = paywallSource\): void \{[\s\S]*?ui\.showGoldPatrolPaywall\(webGoldPatrolPrices\(\), runCheckout, onDismiss\);\n\}/,
  "guest ACTIVATE opens the paywall immediately",
);
assert.match(
  main,
  /function openWebGoldPatrolPaywall\(source: PaywallSource = paywallSource\): void \{[\s\S]*?if \(!api\.signedIn\) \{[\s\S]*?community\.showAuth/,
  "unsigned plan tap still uses the paywall's sign-in step",
);

// ---------------------------------------------------------------- on the page
const DAY = "2026-12-22";
const SKIP = /^Skip tutorial Fly the real patrol$/;
const flag = (params: object) => ({ kind: "client", versions: [{ id: 1, from: "2026-01-01", hash: "t", enabled: true, params }] });

/** A visitor on the daily site. `skippable`: the ui.funnel switch, null = no ui.funnel at all. */
class Visitor {
  tokens = 0;
  /** Words painted on the canvas since the last look. */
  painted: string[] = [];
  constructor(readonly page: Page) {}
  static async open(skippable: boolean | null, stored: Record<string, string> = {}): Promise<Visitor> {
    const storage = new FakeStorage();
    for (const [k, v] of Object.entries(stored)) storage.setItem(`orion.${k}`, v);
    let me: Visitor | undefined;
    const fetch = async (url: string): Promise<Response> => {
      const at = new URL(url, "http://orion.test").pathname;
      if (at === "/api/run-token" && me) me.tokens++;
      const flags = skippable === null ? {} : { "ui.funnel": flag({ skipIntroGate: true, skipControlModalAfterFirst: true, skippableFirstFlight: skippable }) };
      const body =
        at === "/api/config"
          ? { features: { today: DAY, schema: 1, flags } }
          : at === "/api/leaderboard/daily"
            ? { date: DAY, entries: [], me: null }
            : at === "/api/run-token"
              ? { token: "run" }
              : {};
      return new Response(JSON.stringify(body), { status: at === "/api/me" ? 401 : 200 });
    };
    const page = await Page.open({ now: Date.parse(`${DAY}T20:00:00Z`), fetch, storage });
    me = new Visitor(page);
    page.$("#game")!.getContext().fillText = (t: string) => void me!.painted.push(t);
    await page.run(400);
    if (!page.$(".launch")) {
      page.window.dispatchEvent(new page.window.KeyboardEvent("keydown", { code: "Enter", key: "Enter" })); // the tap-to-enter gate
      for (let i = 0; i < 100 && !page.$(".launch"); i++) await page.run(100);
    }
    return me;
  }
  get hook(): any {
    return this.page.window.__orion;
  }
  get used(): number {
    return JSON.parse(this.page.storage.getItem("orion.dailyAttempts") ?? "{}").used ?? 0;
  }
  get done(): boolean {
    return this.page.storage.getItem("orion.firstFlightDone") === "1";
  }
  get tag(): string {
    return this.page.text(".first-flight-tag");
  }
  /** Run until the flight is up. Returns how long the warp took, ms. */
  async airborne(): Promise<number> {
    const from = this.page.now;
    for (let i = 0; i < 120 && this.hook.state !== "playing"; i++) await this.page.run(50);
    assert.equal(this.hook.state, "playing", `took off: ${this.page.text()}`);
    return this.page.now - from;
  }
  async launch(): Promise<number> {
    this.page.$(".launch")!.click();
    return this.airborne();
  }
  escape(): void {
    this.page.window.dispatchEvent(new this.page.window.KeyboardEvent("keydown", { code: "Escape", key: "Escape" }));
  }
  onTutorial(when: string): void {
    assert.ok(this.hook.world.training, `${when}: a training world`);
    assert.equal(this.tag, "TUTORIAL Costs no attempt", `${when}: named, with what it costs`);
    assert.ok(this.page.button(SKIP), `${when}: a skip that says where it goes`);
    assert.deepEqual([this.used, this.tokens], [0, 0], `${when}: no attempt, no run token`);
  }
  onPatrol(when: string): void {
    assert.ok(this.hook.world.daily && !this.hook.world.training, `${when}: the real patrol`);
    assert.equal(this.used, 1, `${when}: one attempt`);
    assert.ok(this.done, `${when}: the tutorial never comes back on its own`);
    assert.ok(!this.page.$(".first-flight-tag") && !this.page.$(".tutorial-skip") && !this.page.$(".tutorial-hint"), `${when}: nothing of the tutorial is left on the patrol`);
  }
}

const warps: number[] = [];
for (const skippable of [true, false, null]) {
  const on = `skippableFirstFlight ${skippable}`;
  const v = await Visitor.open(skippable);
  v.painted = [];
  await v.launch();
  assert.ok(v.painted.includes("T U T O R I A L") && v.painted.includes("a short practice flight, costs no attempt"), `${on}: the warp already names it`);
  assert.ok(!v.painted.some((t) => /D A I L Y/.test(t)), `${on}: and never calls it the Daily Patrol`);
  v.onTutorial(on);
  assert.equal(v.page.text("#tutorial-hint"), "WASD or arrows", `${on}: the controls hint stays`);
  await v.page.run(9000);
  if (v.hook.state === "playing" && v.hook.world.training) {
    v.onTutorial(`${on}, 9 s in`);
    assert.equal(v.page.text("#tutorial-hint"), "Grab the glowing orb, it fires itself");
  }
  v.escape();
  assert.equal(v.hook.state, "paused", `${on}: it pauses`);
  assert.ok(!v.page.$(".first-flight-tag"), `${on}: Pause has the screen to itself`);
  v.page.tap(/^Resume$/);
  v.onTutorial(`${on}, after Pause`);
  // by keyboard: the skip is a real button, and one press is enough
  const skip = v.page.button(SKIP)!;
  skip.focus();
  assert.equal(v.page.document.activeElement, skip, `${on}: takes the focus`);
  v.painted = [];
  v.page.key("Enter");
  assert.ok(v.done, `${on}: the skip marks it done at once`);
  warps.push(await v.airborne());
  assert.ok(!v.painted.some((t) => /T U T O R I A L|costs no attempt/.test(t)), `${on}: the patrol's warp is the patrol's`);
  v.onPatrol(`${on}, skipped`);
}
assert.ok(warps[0] < warps[1] / 2 && warps[1] === warps[2], `the switch still makes the skip's launch quick: ${warps}`);

for (const end of ["complete", "death"]) {
  const v = await Visitor.open(true);
  await v.launch();
  if (end === "complete") v.hook.world.time = FIRST_FLIGHT_SECONDS;
  else {
    v.hook.world.phase = "dead";
    v.hook.step(0);
  }
  for (let i = 0; i < 60 && !v.page.button(/^Fly today's patrol$/); i++) await v.page.run(100);
  assert.ok(v.done && v.used === 0 && !v.tokens, `${end}: done, free`);
  assert.ok(!v.page.$(".first-flight-tag") && !v.page.button(SKIP), `${end}: the tag and the skip leave with the flight`);
  v.page.tap(/^Fly today's patrol$/);
  await v.airborne();
  v.onPatrol(end);
}

{
  const v = await Visitor.open(true, { runCount: "3", firstFlightDone: "1" });
  await v.launch();
  v.onPatrol("a pilot who has flown");
}

{
  const css = fs.readFileSync(path.join(ROOT, "src/style.css"), "utf8");
  const rule = (selector: string): string => css.split(`\n${selector} {`)[1]?.split("}")[0] ?? "";
  const skip = rule("button.first-flight-skip");
  assert.ok(Number(/min-height: (\d+)px/.exec(skip)?.[1]) >= 44, "44 px to press");
  assert.match(skip, /color: #1a1208;[\s\S]*background: var\(--orion-gold\);/, "dark words on solid gold");
  assert.match(rule("button.first-flight-skip:hover,\nbutton.first-flight-skip:active"), /color: #1a1208;/, "still dark under the pointer");
  assert.match(rule(".first-flight-skip:focus-visible"), /outline: 2px solid #1a1208;\s*outline-offset: -\d+px;/, "a focus ring the chamfer cannot clip");
  assert.match(rule(".first-flight-tag"), /pointer-events: none;/, "the tag never takes a touch meant for the ship");
}

console.log("PASS  first-flight gate (web only, no attempt, no submit), and the tutorial says so on the page");
