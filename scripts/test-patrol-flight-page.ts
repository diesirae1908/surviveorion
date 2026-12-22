/**
 * The Daily Patrol flight on the real page: src/main.ts and all it imports, on the
 * fake page (scripts/lib/fake-page.ts), from the Launch button on. Two ranked
 * launches and the unranked practice of one day, flown with the same steering,
 * give the same flight while the page's own effects draw what they like; a
 * hidden tab pauses the sim, FOCUS and the music, and Resume puts them back;
 * the reporting stamp names the course each run really flew; and a flight left in
 * FOCUS does not hush the tutorial after it.
 *
 * Synthetic only: no network, no browser, no real data.
 *   node --import "$NODE_PATH/tsx/dist/loader.mjs" scripts/test-patrol-flight-page.ts
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FakeStorage, Page, settle } from "./lib/fake-page";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const REGISTRY = JSON.parse(readFileSync(join(ROOT, "server/flags-registry.json"), "utf8"));
const DAY = "2026-12-22";
const NOON = Date.parse(`${DAY}T20:00:00Z`); // noon Pacific
const DT = 1 / 60;

let failures = 0;
let passes = 0;
function check(name: string, ok: unknown, detail: unknown = ""): void {
  if (ok) passes++;
  else failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || detail === "" ? "" : `  (${typeof detail === "string" ? detail : JSON.stringify(detail)})`}`);
}

const flag = (params: object, kind = "client", from = "2026-01-01", id = 1) => ({ kind, versions: [{ id, from, hash: `h${id}`, enabled: true, params }] });

interface Setup {
  /** overdrive.dailyFlight on the day's row; null = no overdrive row at all. */
  flight: boolean | null;
  search?: string;
  native?: (m: any) => void;
}

/** One signed-in pilot on a fresh page, with a small in-memory server. */
class Pilot {
  readonly calls: { path: string; body: any }[] = [];
  page!: Page;
  static async open(s: Setup): Promise<Pilot> {
    const p = new Pilot();
    const storage = new FakeStorage();
    for (const [k, v] of Object.entries({
      "orion.briefing.v1": DAY,
      "orion.firstFlightDone": "1",
      "orion.runCount": "5",
      "orion.controls": JSON.stringify({ mode: "stick", tiltNeutral: null, tiltPromptSeen: true }),
      "orion.lastSeenUpdateId": "2026-12-06-patrol-readiness",
      "orion.session": "tok-ace",
    })) storage.setItem(k, v);
    const filed: number[] = [];
    const daily = () => ({ date: DAY, used: filed.length, best: Math.max(0, ...filed), filed: filed.length });
    const answer = (path: string, body: any): unknown => {
      if (path === "/api/config") {
        return {
          googleClientId: "test",
          features: {
            today: DAY,
            schema: 1,
            flags: {
              "ui.lobby": flag({ tabBar: true, briefing: false, pilotTab: true }),
              "app.shell": flag({ briefing: false, pilotTab: true, stories: true, minShell: 1 }),
              "ui.result": flag({ deathMoment: true, resultV2: true, freezeMs: 120, shareV2: false, stories: false }),
              "ui.funnel": flag({ skipIntroGate: true, skipControlModalAfterFirst: true, skippableFirstFlight: true }),
              "daily.fairness": flag({ rankedAttempts: 3, unrankedAfterCap: true, enforceForGold: true }, "gameplay"),
              ...(s.flight === null ? {} : { overdrive: flag({ ...REGISTRY.flags.overdrive.default.params, dailyFlight: s.flight }, "gameplay", DAY, 7) }),
            },
          },
        };
      }
      if (path === "/api/me") return { user: { callsign: "Ace", country: "CA" }, guest: false, hasPassword: true, joinedAt: Date.parse("2026-01-01T00:00:00Z"), dailyToday: daily() };
      if (path === "/api/me/daily-history") return { entries: [] };
      if (path === "/api/leaderboard/daily") return { date: DAY, entries: [], me: null };
      if (path === "/api/run-token") return { token: `run-${p.sent(path).length}` };
      if (path === "/api/scores/conditional") {
        filed.push(body.score);
        return { best: Math.max(...filed), filed: filed.length, dailyRank: 14, worldRank: null, countryRank: null, newBadges: [], daily: daily() };
      }
      return {};
    };
    p.page = await Page.open({
      now: NOON,
      storage,
      search: s.search,
      native: s.native,
      fetch: async (url, init: any = {}) => {
        const path = new URL(url, "http://orion.test").pathname;
        const body = init.body ? JSON.parse(init.body) : {};
        p.calls.push({ path, body });
        return new Response(JSON.stringify(answer(path, body)), { status: 200 });
      },
    });
    await p.page.run(400);
    return p;
  }
  sent(path: string): any[] {
    return this.calls.filter((c) => c.path === path).map((c) => c.body);
  }
  get hook(): any {
    return this.page.window.__orion;
  }
  async launch(): Promise<void> {
    if (this.hook.state === "gameover") this.page.tap(/^(Fly again|Fly unranked)/i, ".gameover-actions");
    else this.page.$(".launch")?.click(); // the app's play page takes off by itself
    for (let i = 0; i < 80 && this.hook.state !== "playing"; i++) await this.page.run(100);
    if (this.hook.state !== "playing") throw new Error(`never took off: ${this.hook.state} ${this.page.text()}`);
  }
  /**
   * Fly this flight to `seconds` on a steering that depends on the clock alone,
   * through the page's own step (engine events, effects and all), and return
   * one digest of the sim per second.
   */
  fly(seconds: number): string[] {
    const trace: string[] = [];
    const w = this.hook.world;
    for (let i = Math.round(w.time / DT); i < Math.round(seconds / DT) && w.phase === "playing"; i++) {
      w.ship.shieldIFrames = 1e9; // fly the whole span
      const t = i * DT;
      // the first second is idle: the page may have flown part of it already
      this.hook.step(DT, t < 1 ? { turn: 0, thrust: 0 } : { turn: Math.sin(t * 0.9), thrust: 0.4 + 0.4 * Math.sin(t * 0.31) });
      if (i % 60 !== 59) continue;
      let sum = 0;
      for (const d of w.drones) sum += d.x * 3 + d.y * 7 + d.jitterSeed;
      for (const p of w.pickups) sum += p.x * 11 + p.y * 13;
      trace.push([w.time.toFixed(3), w.score, w.kills, w.grazes, w.ship.x, w.ship.y, w.drones.length, this.hook.patrolFlight.focusCount(), sum].join("|"));
    }
    return trace;
  }
  async crash(): Promise<void> {
    this.hook.world.phase = "dead";
    this.hook.step(0);
    for (let i = 0; i < 60 && !(this.hook.state === "gameover" && this.page.$(".gameover-screen")); i++) await this.page.run(100);
    await settle();
  }
}

async function test(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    check(name, false, String((e as Error).stack ?? e));
  }
}

const firstDiff = (a: string[], b: string[]): string => {
  const i = a.findIndex((v, k) => v !== b[k]);
  return i < 0 ? `${a.length} / ${b.length} s` : `second ${i + 1}: ${a[i]} / ${b[i]}`;
};

await test("repeat on the real page", async () => {
  const p = await Pilot.open({ flight: true });
  const flights: string[][] = [];
  for (let k = 0; k < 4; k++) {
    await p.launch();
    check(`page: launch ${k + 1} flies the patrol flight`, p.hook.patrolFlight.on && p.hook.world.flightCourse === true);
    flights.push(p.fly(75));
    await p.crash();
    // the day's three ranked flights are spent: the fourth is the unranked practice
  }
  const practice = p.sent("/api/runs").length;
  check("page: three ranked flights were filed, the fourth was the unranked practice", p.sent("/api/scores/conditional").length === 3 && practice >= 1, [p.sent("/api/scores/conditional").length, practice]);
  const stamps = [...p.sent("/api/scores/conditional"), ...p.sent("/api/runs")].map((b) => b.ruleset);
  check("page: ranked and practice flights carry the row's own stamp, unmarked", stamps.length >= 4 && stamps.every((s) => s === "overdrive@7#h7+g4"), stamps);
  check("page: the flight ran its 75 s", flights.every((f) => f.length === 75), flights.map((f) => f.length));
  check("page: ranked launch 2 repeats launch 1 on the same steering", flights[0].join() === flights[1].join(), firstDiff(flights[0], flights[1]));
  check("page: ranked launch 3 repeats launch 1", flights[0].join() === flights[2].join(), firstDiff(flights[0], flights[2]));
  check("page: the unranked practice repeats it too", flights[0].join() === flights[3].join(), firstDiff(flights[0], flights[3]));
  check("page: no page errors", p.page.errors.length === 0, String(p.page.errors[0] ?? ""));
});

// ---------------------------------------------------------------- the reporting stamp
// The server's own functions, lifted from their source: the validator, and the
// day report's counter over a stand-in for its one query.
const bodyRuleset = new Function(`${/function bodyRuleset\([\s\S]*?\n}/.exec(readFileSync(join(ROOT, "server/index.mjs"), "utf8"))![0]}; return bodyRuleset;`)() as (b: object) => string | null;
const { parseStamp } = (await import(join(ROOT, "server/rulesetStamp.mjs"))) as { parseStamp: (s: string | null) => { base: string; gen: number } | null };
const healthSource = /function rulesetHealthForDay\([\s\S]*?\n}/.exec(readFileSync(join(ROOT, "server/db.mjs"), "utf8"))![0];
const health = (stamp: string | null, expected: string): { mismatch: number; stale: number; legacy: number } =>
  new Function("db", "parseStamp", `${healthSource}; return rulesetHealthForDay;`)({ prepare: () => ({ all: () => [{ ruleset: stamp, n: 1 }] }) }, parseStamp)(DAY, expected, 4);

await test("reporting stamp", async () => {
  const cases: [string, Setup, string][] = [
    ["the website on a flight row", { flight: true }, "overdrive@7#h7+g4"],
    ["the website on a row without it", { flight: false }, "overdrive@7#h7+g4"],
    ["the website with no row", { flight: null }, "base"],
    ["the app shell on a flight row", { flight: true, search: "?shell=1&appv=1.2&sessions=1", native: () => {} }, "overdrive@7#h7:standard+g4"],
    ["the app's play page on a flight row", { flight: true, search: "?nativePlay=daily&nativeAuto=stick", native: () => {} }, "overdrive@7#h7:standard+g4"],
    ["the app shell on a row without it", { flight: false, search: "?shell=1&appv=1.2&sessions=1", native: () => {} }, "overdrive@7#h7+g4"],
  ];
  for (const [name, setup, want] of cases) {
    const p = await Pilot.open(setup);
    await p.launch();
    const flew = p.hook.patrolFlight.on;
    p.fly(20);
    await p.crash();
    const got = p.sent("/api/scores/conditional").map((b) => b.ruleset);
    check(`stamp: ${name} files ${want}`, got.length === 1 && got[0] === want && flew === (name === "the website on a flight row"), [got, flew]);
    check(`stamp: ${name} is accepted by the server as sent`, bodyRuleset({ ruleset: got[0] }) === want, got[0]);
  }
  const row = "overdrive@7#h7";
  const [flown, standard, old] = [`${row}+g4`, `${row}:standard+g4`, `${row}+g3`].map((s) => health(s, row));
  check("day report: a flight counts clean", flown.mismatch === 0 && flown.stale === 0, flown);
  check("day report: a standard run on a flight day counts as a mismatch, not as an old bundle", standard.mismatch === 1 && standard.stale === 0 && parseStamp(`${row}:standard+g4`)?.gen === 4, standard);
  check("day report: an old bundle still counts as stale, not as a mismatch", old.mismatch === 0 && old.stale === 1, old);
  const longest = `overdrive@${Number.MAX_SAFE_INTEGER}#ffffffff:standard+g999`;
  check("stamp: the longest one fits the server's 120 characters", bodyRuleset({ ruleset: longest }) === longest, longest.length);
});

await test("hidden tab", async () => {
  const p = await Pilot.open({ flight: true });
  await p.launch();
  p.fly(20);
  const { hook, page } = p;
  const frames = page as unknown as { frames: ((t: number) => void)[] };
  const focus = hook.patrolFlight.current.focus;
  const hold = (): void => {
    hook.world.ship.shieldIFrames = 1e9;
  };
  hold();
  focus.phase = "active";
  focus.elapsed = 0.2;
  focus.activations += 1;
  await page.run(100);
  check("hidden tab: FOCUS ducks the music while it plays", hook.state === "playing" && focus.phase === "active" && hook.audio.musicDuckLevel === 0.6, [hook.state, focus.phase, hook.audio.musicDuckLevel]);

  // what the page plays and pauses, from here on
  const music: string[] = [];
  for (const k of ["pauseMusic", "resumeMusic"] as const) {
    const real = hook.audio[k].bind(hook.audio);
    hook.audio[k] = () => (music.push(k), real());
  }
  const sim = (): string => JSON.stringify([hook.world.time, hook.world.score, focus.phase, focus.elapsed, hook.world.ship.x, hook.world.drones.map((d: any) => [d.x, d.y])]);
  const before = sim();

  // the tab goes away: the browser fires the event and stops the frame loop
  const doc = page.document as any;
  doc.hidden = true;
  doc.visibilityState = "hidden";
  doc.dispatchEvent(new page.window.Event("visibilitychange"));
  const held = frames.frames.splice(0);
  check("hidden tab: the flight pauses at once and the music stops", hook.state === "paused" && music.includes("pauseMusic") && !music.includes("resumeMusic"), [hook.state, music]);
  await page.run(8_000);
  check("hidden tab: 8 s away, the sim clock, FOCUS and every drone stay put", sim() === before);

  // back: the pause screen, still frozen while frames run, music at full level
  doc.hidden = false;
  doc.visibilityState = "visible";
  doc.dispatchEvent(new page.window.Event("visibilitychange"));
  frames.frames.push(...held);
  await page.run(3_000);
  check("back on the tab: still paused, with frames running, nothing moved", hook.state === "paused" && sim() === before);
  check("back on the tab: the music plays again, at full level behind the pause screen", music.at(-1) === "resumeMusic" && hook.audio.musicDuckLevel === 1, [music, hook.audio.musicDuckLevel]);

  const at = hook.world.time;
  const elapsed = focus.elapsed;
  hold();
  page.tap(/^Resume/i, "#ui");
  await page.run(500);
  const flown = hook.world.time - at;
  check("Resume: the sim goes on from where it stopped, with no catch-up burst", hook.state === "playing" && flown > 0.2 && flown < 0.75, flown);
  check("Resume: the same FOCUS carries on, and ducks the music again", focus.phase === "active" && Math.abs(focus.elapsed - elapsed - flown) < 1e-6 && hook.audio.musicDuckLevel === 0.6, [focus.phase, focus.elapsed - elapsed, hook.audio.musicDuckLevel]);
  focus.elapsed = 3.9;
  hold();
  await page.run(1_500);
  check("FOCUS over: the music is back at full level", focus.phase !== "active" && hook.audio.musicDuckLevel === 1, [focus.phase, hook.audio.musicDuckLevel]);
});

// ---------------------------------------------------------------- a flight left in FOCUS, then How to play
await test("tutorial after an abandoned flight", async () => {
  const p = await Pilot.open({ flight: true });
  await p.launch();
  p.fly(20);
  const { hook, page } = p;
  const shown: string[] = [];
  page.$("#game").getContext("2d").fillText = (t: string) => void shown.push(String(t));
  /** One close pass of the world on screen, as the engine reports it, and the points that floated up. */
  const pass = async (): Promise<string[]> => {
    await page.run(400); // past the popup spacing of an earlier pass
    shown.length = 0;
    const w = hook.world;
    w.ship.shieldIFrames = 1e9;
    w.events.push({ type: "graze", x: w.ship.x, y: w.ship.y, points: 4321 });
    await page.run(100);
    return shown.filter((t) => t === "+4321");
  };
  const flight = hook.world;
  const focus = hook.patrolFlight.current.focus;
  Object.assign(focus, { phase: "active", elapsed: 0.1 });
  const during = await pass();
  check("flight: under the FOCUS label a close pass floats no points over the pilot", hook.state === "playing" && focus.phase === "active" && during.length === 0, [hook.state, focus.phase, during]);

  page.$("#pause-btn").click();
  await page.run(100);
  check("tutorial: the flight was left paused in FOCUS", hook.state === "paused" && focus.phase === "active", [hook.state, focus.phase]);
  page.tap(/^Main menu/i);
  await page.run(600);
  page.tap(/^How to play/i);
  await page.run(200);
  page.$(".tutorial-catcher").dispatchEvent(new page.window.Event("pointerdown"));
  await page.run(200);
  const after = await pass();
  check("tutorial: its close passes show their points, whatever the old flight was doing", hook.state === "tutorial" && hook.world !== flight && focus.phase === "active" && after.length > 0, [hook.state, focus.phase, after.length]);
  check("tutorial: no page errors", page.errors.length === 0, String(page.errors[0] ?? ""));
});

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures > 0 ? 1 : 0);
