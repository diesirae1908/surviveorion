// PATROL COMPLETE's day report, Talk to the creator and What's new, in the real client on the fake
// page (scripts/lib/fake-page.ts): three flights, the result, the way back to the lobby, the card and
// its actions, in both result layouts, with ui.lobby's new params on or off and the Daily flight on
// or off. Synthetic pilots and a small in-memory server: no network, no browser, no real data.
//
// No layout here: phone widths, short landscape and reduced motion are CSS (checked in source below).
//
//   npx tsx scripts/test-day-report-page.ts [part of a case name]

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FakeStorage, Page, settle, type FakeElement } from "./lib/fake-page";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const only = process.argv[2];
let failures = 0;
let passed = 0;
let where = "";
function check(label: string, ok: unknown, detail: unknown = ""): void {
  if (ok) {
    passed++;
    return;
  }
  failures++;
  console.error(`FAIL  [${where}] ${label}${detail === "" ? "" : `: ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
}

const DAY = "2026-12-22";
const YESTERDAY = "2026-12-21";
const NEXT = "2026-12-23";
const NOON = Date.parse(`${DAY}T20:00:00Z`); // noon Pacific
const LATE = Date.parse(`${NEXT}T07:58:00Z`); // two minutes before midnight Pacific
const JOINED = Date.parse("2026-01-01T00:00:00Z");
const REGISTRY = JSON.parse(readFileSync(join(ROOT, "server/flags-registry.json"), "utf8"));
const UPDATES = readFileSync(join(ROOT, "public/updates.json"), "utf8");
const DAILY = "/api/scores/conditional";
/** Lucas's example day. */
const RUNS: Array<[number, number, number]> = [
  [10_603, 132.4, 1],
  [8_755, 161.7, 2],
  [9_140, 140, 1],
];

type Reply = { status?: number; body?: unknown };
type Call = { path: string; body: any; pilot: string | null };

interface Setup {
  /** ui.lobby dayReport + creatorContact + updatesDot. */
  ui: boolean;
  /** overdrive.dailyFlight, on a row that starts today (a rules change: no comparison). */
  flight?: boolean;
  /** ui.result resultV2. */
  v2: boolean;
  signedIn?: boolean;
  /** The server files a Daily launched before midnight and finished after it. */
  lateFinish?: boolean;
  feedback?: (call: Call) => Reply | Promise<Reply>;
  updatesDown?: boolean;
}

const flag = (params: object, kind = "client", from = "2026-01-01", id = 1) => ({ kind, versions: [{ id, from, hash: `h${id}`, enabled: true, params }] });

class Server {
  calls: Call[] = [];
  filed: Array<{ pilot: string; day: string; score: number }> = [];
  constructor(readonly s: Setup, readonly clock: () => number) {}
  get today(): string {
    return new Date(this.clock() - 8 * 3600_000).toISOString().slice(0, 10); // Pacific standard time in December
  }
  scores(pilot: string, day: string): number[] {
    return this.filed.filter((f) => f.pilot === pilot && f.day === day).map((f) => f.score);
  }
  daily(pilot: string, day: string) {
    const mine = this.scores(pilot, day);
    return { date: day, used: mine.length, best: Math.max(0, ...mine), filed: mine.length };
  }
  to(p: string): Call[] {
    return this.calls.filter((c) => c.path === p);
  }
  fetch = async (url: string, init: any = {}): Promise<Response> => {
    const u = new URL(url, "http://orion.test");
    const token = /^Bearer (.+)$/.exec(init.headers?.Authorization ?? "")?.[1];
    const call: Call = { path: u.pathname, body: init.body ? JSON.parse(init.body) : {}, pilot: token === "tok-ace" ? "Ace" : null };
    this.calls.push(call);
    if (call.path === "/updates.json") {
      return this.s.updatesDown ? new Response("down", { status: 503 }) : new Response(UPDATES, { status: 200 });
    }
    const r = await this.rules(call);
    return new Response(JSON.stringify(r.body ?? {}), { status: r.status ?? 200 });
  };
  async rules(call: Call): Promise<Reply> {
    const { s } = this;
    switch (call.path) {
      case "/api/config": {
        const lobby = { tabBar: true, briefing: false, pilotTab: true, ...(s.ui ? { dayReport: true, creatorContact: true, updatesDot: true } : {}) };
        return {
          body: {
            googleClientId: "test",
            features: {
              today: this.today,
              schema: 1,
              flags: {
                "ui.lobby": flag(lobby),
                "ui.result": flag({ deathMoment: true, resultV2: s.v2, freezeMs: 120, shareV2: false, stories: false }),
                "ui.funnel": flag({ skipIntroGate: true, skipControlModalAfterFirst: true, skippableFirstFlight: true }),
                "daily.fairness": flag({ rankedAttempts: 3, unrankedAfterCap: true, enforceForGold: true }, "gameplay"),
                ...(s.flight
                  ? { overdrive: flag({ ...REGISTRY.flags.overdrive.default.params, dailyFlight: true }, "gameplay", DAY, 7) }
                  : {}),
              },
            },
          },
        };
      }
      case "/api/me":
        if (!call.pilot) return { status: 401, body: { error: "not signed in" } };
        return {
          body: {
            user: { callsign: "Ace", country: "CA" },
            guest: false,
            hasPassword: true,
            joinedAt: JOINED,
            dailyToday: this.daily("Ace", this.today),
          },
        };
      case "/api/me/daily-history":
        if (!call.pilot) return { status: 401, body: { error: "not signed in" } };
        return { body: { entries: [{ date: YESTERDAY, best: 9_703, bestTime: 120, runs: 3, rank: 20 }] } };
      case "/api/leaderboard/daily":
        return { body: { date: this.today, entries: [], me: null } };
      case "/api/run-token":
        return { body: { token: `run-${this.to("/api/run-token").length}` } };
      case "/api/feedback":
        return s.feedback ? s.feedback(call) : { body: { ok: true, newBadges: [] } };
      case DAILY: {
        if (!call.pilot) return { status: 401, body: { error: "not signed in" } };
        const day = call.body.dailyDate;
        const mine = this.scores(call.pilot, day);
        if (day < this.today && !s.lateFinish) {
          return { status: 403, body: { error: "That patrol has closed. This run is not ranked.", code: "PATROL_EXPIRED", filed: mine.length, unfiled: true } };
        }
        if (mine.length !== call.body.filedBefore) {
          return { status: 409, body: { error: "another score was filed", code: "DAILY_COUNT_CHANGED", filed: mine.length, unfiled: true } };
        }
        this.filed.push({ pilot: call.pilot, day, score: call.body.score });
        return {
          body: { best: Math.max(...this.scores(call.pilot, day)), filed: mine.length + 1, dailyRank: 14, worldRank: null, countryRank: null, newBadges: [], daily: this.daily(call.pilot, day) },
        };
      }
      default:
        return { body: {} };
    }
  }
}

class Pilot {
  constructor(readonly page: Page, readonly server: Server) {}
  static async open(s: Setup, storage = new FakeStorage(), now = NOON): Promise<Pilot> {
    for (const [k, v] of Object.entries({
      "orion.briefing.v1": DAY,
      "orion.firstFlightDone": "1",
      "orion.runCount": "5",
      "orion.controls": JSON.stringify({ mode: "stick", tiltNeutral: null, tiltPromptSeen: true }),
      "orion.lastSeenUpdateId": "2026-12-06-patrol-readiness",
      ...(s.signedIn !== false ? { "orion.session": "tok-ace" } : {}),
    })) if (storage.getItem(k) === null) storage.setItem(k, v);
    let page!: Page;
    const server = new Server(s, () => page?.now ?? now);
    page = await Page.open({ now, fetch: server.fetch, storage });
    await page.run(400);
    return new Pilot(page, server);
  }
  get hook(): any {
    return this.page.window.__orion;
  }
  get onResult(): boolean {
    return this.hook.state === "gameover" && !!this.page.$(".gameover-screen");
  }
  get card(): FakeElement | null {
    return this.page.$("#patrol-complete-catcher");
  }
  text(sel = "#ui"): string {
    return this.page.text(sel);
  }
  async launch(): Promise<void> {
    if (this.onResult) this.page.tap(/^Fly again/i, ".gameover-actions");
    else this.page.$(".launch")!.click();
    for (let i = 0; i < 60 && this.hook.state !== "playing"; i++) await this.page.run(100);
    if (this.hook.state !== "playing") throw new Error(`never took off: ${this.hook.state} ${this.text()}`);
  }
  async crash(score: number, time: number, focus?: number): Promise<void> {
    const layer = this.hook.patrolFlight.layer;
    if (focus !== undefined && layer) layer.focus.activations = focus;
    Object.assign(this.hook.world, { score, time, phase: "dead" });
    this.hook.step(0);
    for (let i = 0; i < 60 && !this.onResult; i++) await this.page.run(100);
    if (!this.onResult) throw new Error(`no result: ${this.hook.state}`);
    await settle();
  }
  async base(): Promise<void> {
    this.page.tap(/^(base|main menu|back to base)$/i, ".gameover-actions");
    await this.page.run(300);
  }
  escape(): void {
    const K = this.page.window.KeyboardEvent;
    this.page.window.dispatchEvent(new K("keydown", { code: "Escape", key: "Escape" }));
  }
  get flights(): number {
    return this.server.to("/api/run-token").length;
  }
}

async function test(name: string, fn: () => Promise<void>): Promise<void> {
  if (only && !name.includes(only)) return;
  where = name;
  try {
    await fn();
  } catch (e) {
    failures++;
    console.error(`FAIL  [${name}] threw: ${(e as Error).stack ?? e}`);
  }
}

/** Three ranked flights of the example day, ending on run 3's result. */
async function flyDay(p: Pilot, focus: boolean): Promise<void> {
  for (const [score, time, f] of RUNS) {
    await p.launch();
    await p.crash(score, time, focus ? f : undefined);
  }
}

for (const v2 of [true, false]) {
  const layout = v2 ? "result v2" : "result v1";

  await test(`${layout}: UI on, flight off: the day's best, measured, never over the result`, async () => {
    const p = await Pilot.open({ ui: true, v2 });
    await flyDay(p, false);
    check("run 3's own result says 9,140", /9,?140/.test(p.text(".gameover-screen")), p.text(".gameover-screen"));
    check("no card over the result", !p.card);
    check("three Daily saves, nothing more", p.server.to(DAILY).length === 3, p.server.to(DAILY).length);
    const saves = p.server.calls.length;
    await p.base();
    const card = p.card;
    check("the card opens on the way back", !!card, p.text());
    const t = p.text("#patrol-complete-catcher");
    check("best at the center", t.includes("10,603"), t);
    check("run label", t.includes("Run 1"), t);
    check("vs previous patrol", t.includes("+900 vs previous patrol"), t);
    check("rank labelled at filing", t.includes("#14 on the board at filing"), t);
    check("longest flight from another run", t.includes("Longest flight 2:41"), t);
    check("no Focus line with the flight off", !/Focus/.test(t), t);
    check("Share best and Fly unranked", !!p.page.button(/^Share best$/, "#patrol-complete-catcher") && !!p.page.button(/^Fly unranked$/, "#patrol-complete-catcher"));
    check("dismiss stays", !!p.page.button(/^See You Tomorrow$/, "#patrol-complete-catcher"));
    check("the next patrol clock", /Next patrol in 1[12]h \d+m/.test(t), t);
    check("focus lands on Share best", p.page.document.activeElement?.textContent === "Share best");
    check("opening the card sends nothing", p.server.calls.slice(saves).every((c) => ![DAILY, "/api/scores", "/api/run-token"].includes(c.path)));
    check("the shown marker is today's", p.page.storage.getItem(`patrolCompleteShown:${DAY}`) === "1");
    // keyboard: Space on the focused Share best never launches; Escape closes
    const flights = p.flights;
    p.page.key("Space");
    await settle();
    check("Space did not fly", p.flights === flights && p.hook.state === "menu");
    p.escape();
    await settle();
    check("Escape closes it", !p.card);
    const again = await Pilot.open({ ui: true, v2 }, p.page.storage, p.page.now);
    check("no second card that day, after a reload", !again.card && !!again.page.$(".daily-lobby"));
  });

  await test(`${layout}: UI on, flight on: Focus counted, no comparison on the rules change`, async () => {
    const p = await Pilot.open({ ui: true, flight: true, v2 });
    check("the flight flies", (await (async () => { await p.launch(); return !!p.hook.patrolFlight.layer; })()));
    await p.crash(RUNS[0][0], RUNS[0][1], RUNS[0][2]);
    for (const [score, time, f] of RUNS.slice(1)) {
      await p.launch();
      await p.crash(score, time, f);
    }
    await p.base();
    const t = p.text("#patrol-complete-catcher");
    check("Focus ×4", t.includes("Focus ×4"), t);
    check("longest flight", t.includes("Longest flight 2:41"), t);
    check("no comparison across a rules change", !t.includes("vs previous patrol"), t);
  });

  await test(`${layout}: UI off: the card and the words as before`, async () => {
    const p = await Pilot.open({ ui: false, v2 });
    await flyDay(p, false);
    check("old result link", !!p.page.button(/^Found a bug\? Send feedback$/, ".gameover-actions"));
    check("no talk link on the result", !p.page.button(/Talk to the creator/, ".gameover-actions"));
    await p.base();
    const t = p.text("#patrol-complete-catcher");
    check("old card", t.includes("PATROL COMPLETE") && t.includes("See You Tomorrow"), t);
    check("no report", !t.includes("BEST OF THE DAY") && !t.includes("Share best"), t);
    p.escape();
    await settle();
    check("no lobby talk row", !p.page.$(".lobby-talk-row"));
    check("no What's new label", !p.page.$(".lobby-whats-new"));
  });
}

await test("signed out: the day reads from this device, no account lines", async () => {
  const p = await Pilot.open({ ui: true, v2: true, signedIn: false });
  check("Talk to the creator on the lobby, signed out", !!p.page.button(/^Talk to the creator$/, ".lobby-talk-row"));
  await flyDay(p, false);
  await p.base();
  const t = p.text("#patrol-complete-catcher");
  check("card with the best", t.includes("10,603"), t);
  check("no comparison, no rank for a guest", !t.includes("previous patrol") && !t.includes("at filing"), t);
});

await test("the clock rolls while the card is open: actions go, the closed state shows", async () => {
  const p = await Pilot.open({ ui: true, v2: true });
  await flyDay(p, false);
  await p.base();
  check("card open", !!p.card);
  p.page.now = Date.parse(`${NEXT}T08:00:30Z`);
  await p.page.run(16_000);
  const t = p.text("#patrol-complete-catcher");
  check("closed note", t.includes("This patrol has closed"), t);
  check("no share or fly left", !p.page.button(/^Share best$/, "#patrol-complete-catcher") && !p.page.button(/^Fly unranked$/, "#patrol-complete-catcher"));
  check("no new marker taken", p.page.storage.getItem(`patrolCompleteShown:${NEXT}`) === null);
});

await test("another sign-in under the open card: pressing Share best shares nothing", async () => {
  const p = await Pilot.open({ ui: true, v2: true });
  await flyDay(p, false);
  await p.base();
  p.page.window.__orionApi.signIn = {}; // as a sign-in elsewhere replaces it
  let copied = "";
  p.page.window.navigator.clipboard = { writeText: async (s: string) => void (copied = s) };
  p.page.tap(/^Share best$/, "#patrol-complete-catcher");
  await settle();
  check("nothing shared", copied === "");
  check("closed state instead", p.text("#patrol-complete-catcher").includes("This patrol has closed"));
});

for (const late of [true, false]) {
  await test(`late finish ${late ? "filed" : "refused"}: the closed patrol's card ${late ? "once" : "never"}`, async () => {
    const p = await Pilot.open({ ui: true, v2: true, lateFinish: late }, new FakeStorage(), NOON);
    for (const [score, time] of RUNS.slice(0, 2)) {
      await p.launch();
      await p.crash(score, time);
    }
    p.page.now = LATE;
    await p.launch();
    p.page.now = Date.parse(`${NEXT}T08:01:00Z`);
    await p.crash(RUNS[2][0], RUNS[2][1]);
    await p.page.run(500);
    await p.base();
    const t = p.text("#patrol-complete-catcher");
    if (late) {
      check("the old patrol's card", t.includes("10,603") && t.includes("This patrol has closed"), t);
      check("nothing to share or fly from it", !p.page.button(/^Share best$/, "#patrol-complete-catcher") && !p.page.button(/^Fly unranked$/, "#patrol-complete-catcher"));
      check("the old day's marker, not the new day's", p.page.storage.getItem(`patrolCompleteShown:${DAY}`) === "1" && p.page.storage.getItem(`patrolCompleteShown:${NEXT}`) === null);
    } else {
      check("no card for a refused flight", !p.card, t);
    }
  });
}

await test("storage refuses the marker: shown once on this page, no crash", async () => {
  class Denying extends FakeStorage {
    override getItem(k: string): string | null {
      if (k.startsWith("patrolCompleteShown:")) throw new Error("SecurityError");
      return super.getItem(k);
    }
    override setItem(k: string, v: string): void {
      if (k.startsWith("patrolCompleteShown:") || k === "orion.dayMeasures") throw new Error("QuotaExceededError");
      super.setItem(k, v);
    }
  }
  const p = await Pilot.open({ ui: true, v2: true }, new Denying());
  await flyDay(p, false);
  await p.base();
  check("card shows", !!p.card, p.page.errors);
  check("measurements from page memory", p.text("#patrol-complete-catcher").includes("Longest flight 2:41"));
  p.escape();
  await settle();
  p.page.tap(/^Training Ground$/, "#ui");
  await p.page.run(300);
  check("no page errors", p.page.errors.length === 0, String(p.page.errors[0] ?? ""));
});

await test("Talk to the creator over the result: keys stay in the form, the result survives", async () => {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  let hold = false;
  const p = await Pilot.open({
    ui: true,
    v2: true,
    feedback: async () => {
      if (hold) await held;
      return { body: { ok: true, newBadges: [] } };
    },
  });
  await p.launch();
  await p.crash(4_000, 60);
  p.page.tap(/^Talk to the creator$/, ".gameover-actions");
  await settle();
  check("form over the result", !!p.page.$(".feedback-overlay") && !!p.page.$(".gameover-screen"));
  check("the creator's words", p.text(".feedback-overlay").includes("Hey, I’m Lucas. I’m building Orion."));
  check("privacy line names the callsign", p.text(".feedback-overlay").includes("Sent with your callsign Ace"));
  const flights = p.flights;
  p.page.button(/^Send message$/, ".feedback-overlay")!.focus();
  p.page.key("Space");
  p.page.key("Enter");
  await settle();
  check("Space and Enter never flew", p.flights === flights && p.hook.state === "gameover");
  check("empty message asks for more", p.text(".feedback-overlay").includes("Tell us a little more first."));
  const box = p.page.$(".feedback-overlay textarea")!;
  p.page.type(box, "How does FOCUS work?");
  hold = true;
  p.page.tap(/^Send message$/, ".feedback-overlay");
  p.page.tap(/^Sending/, ".feedback-overlay");
  await settle();
  check("one press, one message", p.server.to("/api/feedback").length === 1, p.server.to("/api/feedback").length);
  p.page.tap(/^Back$/, ".feedback-overlay");
  await settle();
  release();
  await settle();
  check("the late answer takes nothing over", !p.text().includes("MESSAGE SENT") && !p.page.$(".feedback-overlay"));
  check("the result is still up", p.onResult);
  p.page.tap(/^Talk to the creator$/, ".gameover-actions");
  await settle();
  p.page.type(p.page.$(".feedback-overlay textarea")!, "Love the chargers");
  hold = false;
  p.page.tap(/^Send message$/, ".feedback-overlay");
  await settle();
  check("plain confirmation after the server said yes", p.text(".feedback-overlay").includes("Thanks, pilot. Your message is in the inbox."));
  check("no reward or reply promise", !/reward|we'll reach|reply soon/i.test(p.text(".feedback-overlay")));
});

await test("Talk to the creator from the lobby: a refusal keeps the draft", async () => {
  const p = await Pilot.open({
    ui: true,
    v2: true,
    signedIn: false,
    feedback: () => ({ status: 429, body: { error: "too much feedback at once, try again in a minute" } }),
  });
  p.page.tap(/^Talk to the creator$/, ".lobby-talk-row");
  await settle();
  check("labels", p.text().includes("Your message") && p.text().includes("Email for a reply (optional)"));
  check("signed-out privacy line", p.text().includes("Sent with your browser and screen size"));
  const box = p.page.$("#creator-contact-message")!;
  p.page.type(box, "Is there a tilt option?");
  p.page.type(p.page.$("#creator-contact-email")!, "pilot@example.test");
  p.page.tap(/^Send message$/);
  await settle();
  check("the server's refusal is shown", p.text().includes("too much feedback at once"));
  check("the draft stays", (p.page.$("#creator-contact-message") as any)?.value === "Is there a tilt option?");
  check("sent once with the optional email", p.server.to("/api/feedback")[0]?.body.email === "pilot@example.test");
  check("no extra fields", Object.keys(p.server.to("/api/feedback")[0]?.body ?? {}).sort().join() === "context,email,message");
});

await test("What's new: a quiet dot for the gated entry, the article on a press, never a popup", async () => {
  const p = await Pilot.open({ ui: true, v2: true });
  await p.page.run(300);
  check("no popup", !p.page.$("#field-update-catcher"));
  const dot = p.page.$(".lobby-whats-new .whats-new-dot");
  check("label with an unread dot", !!dot && !dot.hidden);
  p.page.tap(/^What's new/, ".lobby-talk-row");
  await settle();
  const t = p.text("#field-update-catcher");
  check("the gated article", t.includes("Your best flight gets the last word"), t);
  check("no gameplay lines while the flight is off", !t.includes("Sidestep"), t);
  p.page.tap(/^GOT IT$/, "#field-update-catcher");
  await settle();
  check("read", p.page.storage.getItem("orion.lastSeenUpdateId") === "2026-12-22-last-word");
  check("dot cleared", !!p.page.$(".lobby-whats-new .whats-new-dot")?.hidden);
});

await test("What's new with the UI off: the old feed, the old popup rule", async () => {
  const storage = new FakeStorage();
  storage.setItem("orion.lastSeenUpdateId", "2026-12-06-patrol-readiness");
  const p = await Pilot.open({ ui: false, v2: true }, storage);
  await p.page.run(300);
  check("no popup: nothing new for this page", !p.page.$("#field-update-catcher"));
  check("no label", !p.page.$(".lobby-whats-new"));
});

await test("What's new when the feed is down: a card, never a blank press", async () => {
  const p = await Pilot.open({ ui: true, v2: true, updatesDown: true });
  p.page.tap(/^What's new/, ".lobby-talk-row");
  await settle();
  check("could not load", p.text("#field-update-catcher").includes("could not load"));
  check("nothing marked read", p.page.storage.getItem("orion.lastSeenUpdateId") === "2026-12-06-patrol-readiness");
});

{
  where = "source";
  const css = readFileSync(join(ROOT, "src/style.css"), "utf8");
  check("reduced motion stops the card's pop", /prefers-reduced-motion: reduce\)\s*\{\s*\.patrol-complete-modal\s*\{\s*animation: none/.test(css));
  check("short landscape scrolls inside the card", /max-height: 520px\) and \(orientation: landscape\)/.test(css) && /\.patrol-complete-modal\s*\{\s*max-height: calc\(100dvh - 24px\);\s*overflow-y: auto/.test(css));
  check("the talk row is not hidden on phones", !/\.lobby-talk-row\s*\{[^}]*display:\s*none/.test(css));
}

console.log(failures ? `FAILED ${failures}, passed ${passed}` : `PASS  day report page: ${passed} checks`);
if (failures) process.exit(1);
