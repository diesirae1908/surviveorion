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
const CAPPED = "daily attempt limit reached, next patrol at midnight Pacific";
const CARD = "#patrol-complete-catcher";
const NOTE = "#creator-note-catcher";
const NOTE_KEY = `creatorNoteShown:${JOINED}`;
const LINK = "https://surviveorion.com/c/abc1234";
/** The day's ranked flights on this device (DAILY_ATTEMPTS_KEY in src/save.ts). */
const DAY_KEY = "orion.dailyAttempts";
const NEWS = "#field-update-catcher";
const FORM = ".feedback-screen";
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
  /** What /updates.json serves; the repo's own file when not set. */
  feed?: object;
  /** ui.lobby updatesDot alone, with or without `ui`. */
  dot?: boolean;
  /** ui.lobby creatorNote. The server says it is due unless `notDue`. */
  note?: boolean;
  notDue?: boolean;
  /** ui.lobby creatorContact alone. */
  contact?: boolean;
  /** ui.challenge, with the pilot's own link. */
  challenge?: boolean;
  /** This many of the first Daily saves fail. */
  savesDown?: number;
  /** The page's query, inside the app. */
  app?: string;
  /** Extra GET /api/me fields. */
  me?: object;
  /** GET /api/me fails: the sign-in is held, its pilot unknown. */
  meDown?: boolean;
  /** Yesterday's row in the account's history. */
  yesterday?: object;
  /** The day's board, best first (empty when not set). */
  board?: (day: string) => Array<[callsign: string, best: number]>;
  /** The server's clock against the device's, in ms (negative: the device runs fast). */
  skew?: number;
  /** A save or profile read waits here before its answer. */
  wait?: (call: Call) => Promise<unknown> | undefined;
}

const flag = (params: object, kind = "client", from = "2026-01-01", id = 1) => ({ kind, versions: [{ id, from, hash: `h${id}`, enabled: true, params }] });

class Server {
  calls: Call[] = [];
  filed: Array<{ pilot: string; day: string; score: number }> = [];
  constructor(readonly s: Setup, readonly clock: () => number) {}
  get today(): string {
    return new Date(this.clock() + (this.s.skew ?? 0) - 8 * 3600_000).toISOString().slice(0, 10); // Pacific standard time in December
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
      return this.s.updatesDown ? new Response("down", { status: 503 }) : new Response(this.s.feed ? JSON.stringify(this.s.feed) : UPDATES, { status: 200 });
    }
    await this.s.wait?.(call);
    const r = await this.rules(call);
    return new Response(JSON.stringify(r.body ?? {}), { status: r.status ?? 200 });
  };
  async rules(call: Call): Promise<Reply> {
    const { s } = this;
    switch (call.path) {
      case "/api/config": {
        const lobby = { tabBar: true, briefing: false, pilotTab: true, ...(s.ui ? { dayReport: true, creatorContact: true, updatesDot: true } : {}), ...(s.dot ? { updatesDot: true } : {}), ...(s.contact ? { creatorContact: true } : {}), ...(s.note ? { creatorNote: true, creatorNoteDays: 7 } : {}) };
        return {
          body: {
            googleClientId: "test",
            features: {
              today: this.today,
              schema: 1,
              flags: {
                "ui.lobby": flag(lobby),
                ...(s.app ? { "app.shell": flag({ ...REGISTRY.flags["app.shell"].default.params }) } : {}),
                ...(s.challenge ? { "ui.challenge": flag({ mint: true, lobbyBanner: true, paceTarget: true, resultLine: true, challengeBack: true, ogMeta: true }) } : {}),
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
        if (s.meDown) return { status: 503, body: { error: "down" } };
        return {
          body: {
            user: { callsign: "Ace", country: "CA" },
            guest: false,
            hasPassword: true,
            joinedAt: JOINED,
            dailyToday: this.daily("Ace", this.today),
            ...s.me,
          },
        };
      case "/api/me/daily-history":
        if (!call.pilot) return { status: 401, body: { error: "not signed in" } };
        return { body: { entries: [{ date: YESTERDAY, best: 9_703, bestTime: 120, runs: 3, rank: 20, ...s.yesterday }] } };
      case "/api/leaderboard/daily":
        return {
          body: {
            date: this.today,
            entries: (s.board?.(this.today) ?? []).map(([callsign, best]) => ({ userId: callsign.length, callsign, country: "", best, runs: 1, bestTime: 60, mode: "desktop" })),
            me: null,
          },
        };
      case "/api/run-token":
        return { body: { token: `run-${this.to("/api/run-token").length}` } };
      case "/api/challenge":
        return { body: { active: true, patrolDate: this.today, code: "abc1234", url: LINK } };
      case "/api/feedback":
        return s.feedback ? s.feedback(call) : { body: { ok: true, newBadges: [] } };
      case DAILY: {
        if (!call.pilot) return { status: 401, body: { error: "not signed in" } };
        if (this.to(DAILY).length <= (s.savesDown ?? 0)) return { status: 503, body: { error: "down" } };
        const day = call.body.dailyDate;
        const mine = this.scores(call.pilot, day);
        if (day < this.today && !s.lateFinish) {
          return { status: 403, body: { error: "That patrol has closed. This run is not ranked.", code: "PATROL_EXPIRED", filed: mine.length, unfiled: true } };
        }
        if (mine.length >= 3) return { status: 429, body: { error: CAPPED, code: "DAILY_LIMIT", daily: this.daily(call.pilot, day) } };
        if (mine.length !== call.body.filedBefore) {
          return { status: 409, body: { error: "another score was filed", code: "DAILY_COUNT_CHANGED", filed: mine.length, unfiled: true } };
        }
        this.filed.push({ pilot: call.pilot, day, score: call.body.score });
        return {
          body: { best: Math.max(...this.scores(call.pilot, day)), filed: mine.length + 1, dailyRank: 14, worldRank: null, countryRank: null, newBadges: [], daily: this.daily(call.pilot, day), ...(s.notDue ? {} : { creatorNote: true }) },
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
    page = await Page.open({ now, fetch: server.fetch, storage, ...(s.app ? { search: s.app, native: () => {} } : {}) });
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
  get focused(): FakeElement {
    return this.page.document.activeElement;
  }
  /** The focused control's words, or the class of anything else. */
  get at(): string {
    const f = this.focused;
    return /^(button|a)$/.test(f.localName) ? f.textContent.trim() : f.id || f.className || f.localName;
  }
  /** Everything Tab reaches from here, in order, until it comes round again. */
  tour(back = false): string[] {
    const out: string[] = [];
    for (let i = 0; i < 40; i++) {
      this.page.press("Tab", { shiftKey: back });
      if (out.length > 0 && out[0] === this.at) return out;
      out.push(this.at);
    }
    return out;
  }
  /** Copies land here instead of a clipboard. */
  clipboard(): string[] {
    const copied: string[] = [];
    this.page.window.navigator.clipboard = { writeText: async (s: string) => void copied.push(s) };
    return copied;
  }
  /** Nothing in #ui is left out of reach once nothing covers it. */
  get inert(): number {
    return this.page.$("#ui")!.children.filter((c) => c.hasAttribute("inert")).length;
  }
}

/** A promise and the hand that lets it go. */
function gate(): { held: Promise<void>; release: () => void } {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  return { held, release };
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
    check("rank labelled at the last filing: runs 2 and 3 were filed after the best", t.includes("#14 on the board at last filing"), t);
    check("longest flight from another run", t.includes("Longest flight 2:41"), t);
    check("no Focus line with the flight off", !/Focus/.test(t), t);
    check("Share best and Fly unranked", !!p.page.button(/^Share best$/, "#patrol-complete-catcher") && !!p.page.button(/^Fly unranked$/, "#patrol-complete-catcher"));
    check("dismiss stays", !!p.page.button(/^See You Tomorrow$/, "#patrol-complete-catcher"));
    check("the next patrol clock", /Next patrol in 1[12]h \d+m/.test(t), t);
    check("focus lands on the card, never on an action", p.focused.classList.contains("patrol-complete-modal"), p.at);
    check("opening the card sends nothing", p.server.calls.slice(saves).every((c) => ![DAILY, "/api/scores", "/api/run-token"].includes(c.path)));
    check("the shown marker is today's", p.page.storage.getItem(`patrolCompleteShown:${DAY}`) === "1");
    // the controls say it: no paragraph on practice or Gold beside them
    check("no paragraph repeats the buttons", !p.page.$(`${CARD} .patrol-complete-body`) && !/Unranked practice is open|Gold Patrol unlocks/i.test(t), t);
    const order = ["BEST OF THE DAY", "10,603", "Next patrol in", "Share best", "Fly unranked", "See You Tomorrow", "Get ORION on iPhone"].map((s) => t.indexOf(s));
    check("best, clock, actions, then the small links", order.every((n, i) => n >= 0 && (i === 0 || n > order[i - 1])), order);
    // keyboard: Space on the card itself never launches; Escape closes
    const flights = p.flights;
    const copied = p.clipboard();
    p.page.key("Space");
    p.page.key("Enter", 3);
    await settle();
    check("Space and Enter on the card do nothing", p.flights === flights && p.hook.state === "menu" && !!p.card && copied.length === 0);
    p.page.press("Tab");
    check("the first Tab reaches the first action", p.at === "Share best", p.at);
    p.page.press("Tab", { shiftKey: true });
    check("Shift+Tab from it goes round to the last", p.at === "Get ORION on iPhone", p.at);
    const stops = p.tour();
    check("Tab stays on the card", stops.every((s) => ["Share best", "Fly unranked", "See You Tomorrow", "Unlock Gold Patrol", "Get ORION on iPhone"].includes(s)), stops);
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
    check("the old paragraphs", !!p.page.$(`${CARD} .patrol-complete-body`) && t.includes("Unranked practice is open now."), t);
    check("the old order: the main button, then the App Store", t.indexOf("See You Tomorrow") < t.indexOf("Get ORION on iPhone"), t);
    p.escape();
    await settle();
    check("no lobby talk row", !p.page.$(".lobby-talk-row"));
    check("no What's new label", !p.page.$(".lobby-whats-new"));
  });

  for (const ui of [true, false]) {
    await test(`${layout}: UI ${ui ? "on" : "off"}: Enter held from the result's Base does nothing on the card`, async () => {
      const p = await Pilot.open({ ui, v2 });
      await flyDay(p, false);
      const copied = p.clipboard();
      const flights = p.flights;
      const base = p.page.button(/^(base|main menu|back to base)$/i, ".gameover-actions")!;
      base.focus();
      p.page.key("Enter", 1);
      await settle();
      check("the card is up and stays up", !!p.card, p.text());
      check("focus is on the card, on no action", p.focused.classList.contains("patrol-complete-modal"), p.at);
      p.page.key("Enter", 4);
      p.page.key("Space", 4);
      await settle();
      check("still up after more keys on the card", !!p.card);
      check("nothing shared, copied or flown", copied.length === 0 && p.flights === flights && p.hook.state === "menu");
      check("the lobby under it is out of reach", !!p.page.$(".daily-lobby")!.closest("[inert]"));
      p.page.press("Tab");
      check("first Tab: the first action", p.at === (ui ? "Share best" : "See You Tomorrow"), p.at);
      p.page.press("Escape");
      await settle();
      check("Escape closes it", !p.card);
      check("the lobby is back in reach", p.inert === 0 && !!p.page.$(".launch"));
      check("focus is on no launch", !/launch|unranked/i.test(p.at), p.at);
      // an action pressed with the key held: once
      p.page.key("Enter", 3);
      await settle();
      check("and nothing flew after it", p.flights === flights && p.hook.state === "menu");
    });

    await test(`${layout}: UI ${ui ? "on" : "off"}: first Shift+Tab reaches the last action`, async () => {
      const p = await Pilot.open({ ui, v2 });
      await flyDay(p, false);
      await p.base();
      p.page.press("Tab", { shiftKey: true });
      check("the last one", p.at === "Get ORION on iPhone", p.at);
    });
  }
}

await test("signed out: the day reads from this device, no account lines", async () => {
  const p = await Pilot.open({ ui: true, v2: true, signedIn: false });
  check("Talk to the creator on the lobby, signed out", !!p.page.button(/^Talk to the creator$/, ".lobby-talk-row"));
  await flyDay(p, false);
  await p.base();
  const t = p.text("#patrol-complete-catcher");
  check("card with the best", t.includes("10,603"), t);
  check("no comparison, no rank for a guest", !t.includes("previous patrol") && !/ on the board at /.test(t), t);
  check("and says whose best it is", t.includes("On this device"), t);
});

await test("the clock rolls while the card is open: the old day stays named, only the way back is left", async () => {
  const p = await Pilot.open({ ui: true, v2: true });
  await flyDay(p, false);
  await p.base();
  check("card open", !!p.card);
  const copied = p.clipboard();
  p.page.button(/^Share best$/, CARD)!.focus();
  p.page.now = Date.parse(`${NEXT}T08:00:30Z`);
  await p.page.run(16_000);
  const t = p.text(CARD);
  check("closed note", t.includes("This patrol has closed"), t);
  check("the old day's label and best", t.includes("BEST OF DEC 22") && t.includes("10,603") && !t.includes("BEST OF THE DAY"), t);
  check("no share, fly or clock left", !p.page.button(/^Share best$/, CARD) && !p.page.button(/^Fly unranked$/, CARD) && !t.includes("Next patrol in"), t);
  check("the button says where it goes", !!p.page.button(/^Back to lobby$/, CARD) && !p.page.button(/^See You Tomorrow$/, CARD), t);
  check("focus lost with Share stays on the card, on no action", p.focused.classList.contains("patrol-complete-modal"), p.at);
  check("no new marker taken", p.page.storage.getItem(`patrolCompleteShown:${NEXT}`) === null);
  p.page.tap(/^Back to lobby$/, CARD);
  await p.page.run(300);
  check("back in the lobby, on the new patrol", !p.card && !!p.page.$(".daily-lobby") && !p.page.$(".lobby-result") && !!p.page.$(".launch"), p.text());
  check("nothing shared, no new marker", copied.length === 0 && p.page.storage.getItem(`patrolCompleteShown:${NEXT}`) === null);
});

await test("the clock rolls and Share best is pressed before the card noticed: nothing leaves", async () => {
  const p = await Pilot.open({ ui: true, v2: true });
  await flyDay(p, false);
  await p.base();
  const copied = p.clipboard();
  p.page.now = Date.parse(`${NEXT}T08:00:30Z`);
  p.page.tap(/^Share best$/, CARD);
  await settle();
  check("nothing shared", copied.length === 0);
  check("the closed card instead", p.text(CARD).includes("This patrol has closed") && !!p.page.button(/^Back to lobby$/, CARD), p.text(CARD));
});

// midnight passes and the card is dismissed inside the 15 s before its next look at the clock
for (const way of ["See You Tomorrow", "Escape"]) {
  await test(`the clock rolls and ${way} comes before the card noticed: the new patrol's lobby`, async () => {
    const p = await Pilot.open({ ui: true, v2: true });
    await flyDay(p, false);
    await p.base();
    const under = p.page.$(".daily-lobby");
    check("the closed day's lobby under the card, its flights used", !!under && !!p.page.$(".lobby-result") && /TUE DEC 22/i.test(p.text(".daily-lobby")), p.text());
    const flights = p.flights;
    const day = p.page.storage.getItem(DAY_KEY);
    check("the day's record is there", !!day && day.includes(DAY), day);
    p.page.now = Date.parse(`${NEXT}T08:00:05Z`);
    if (way === "Escape") p.escape();
    else p.page.tap(/^See You Tomorrow$/, CARD);
    check("card gone, lobby painted again at once", !p.card && !!p.page.$(".daily-lobby") && p.page.$(".daily-lobby") !== under, p.text());
    const lobby = p.text(".daily-lobby");
    check("on the new patrol, ready to launch", /WED DEC 23/i.test(lobby) && !/DEC 22|FLY UNRANKED/i.test(lobby) && !p.page.$(".lobby-result") && !!p.page.$(".launch"), lobby);
    check("no flight started or spent by it", p.flights === flights && p.page.storage.getItem(DAY_KEY) === day, p.page.storage.getItem(DAY_KEY));
    check("no marker for the new day", p.page.storage.getItem(`patrolCompleteShown:${NEXT}`) === null);
    check("the lobby is in reach", p.inert === 0);
  });
}

// the same way out by keyboard: the focus stays with the lobby painted in its place, and the key held down presses nothing there
for (const way of ["See You Tomorrow", "Escape", "Back to lobby"]) {
  await test(`the clock rolls and ${way} is pressed on a keyboard: focus on the new lobby, nothing pressed by the held key`, async () => {
    const p = await Pilot.open({ ui: true, v2: true });
    await flyDay(p, false);
    await p.base();
    const copied = p.clipboard();
    const flights = p.flights;
    p.page.now = Date.parse(`${NEXT}T08:00:05Z`);
    if (way === "Back to lobby") await p.page.run(16_000); // the card notices first
    if (way !== "Escape") p.page.button(new RegExp(`^${way}$`), CARD)!.focus();
    const hit = (repeat: boolean): unknown => (way === "Escape" ? p.page.press("Escape", { repeat }) : p.page.keydown("Enter", repeat));
    hit(false);
    const lobby = p.page.$(".daily-lobby");
    check("card gone, on the new lobby", !p.card && !!lobby && /WED DEC 23/i.test(p.text(".daily-lobby")), p.text());
    check("the focus is on that lobby, not lost and on no button", p.focused === lobby, p.at);
    for (let i = 0; i < 5; i++) hit(true);
    await p.page.run(1_000);
    check("held down, it launches, shares and opens nothing", p.flights === flights && copied.length === 0 && p.hook.state === "menu" && p.page.$(".daily-lobby") === lobby && p.focused === lobby, [p.hook.state, p.at]);
    check("the lobby is in reach", p.inert === 0);
  });
}

await test("the same day, or another pilot after midnight: the way out repaints nothing", async () => {
  for (const other of [false, true]) {
    const p = await Pilot.open({ ui: true, v2: true });
    await flyDay(p, false);
    await p.base();
    const under = p.page.$(".daily-lobby");
    if (other) {
      p.page.now = Date.parse(`${NEXT}T08:00:05Z`);
      p.page.window.__orionApi.signIn = {}; // before anything on the page hears of it
    }
    p.page.tap(/^See You Tomorrow$/, CARD);
    check(`${other ? "another pilot" : "same day"}: card gone, same lobby`, !p.card && !!under && p.page.$(".daily-lobby") === under, p.text());
  }
});

// ---------------------------------------------------------------- the lobby itself, left open over midnight

const BOARD = "/api/leaderboard/daily";
const WEEK = "/api/me/daily-history";
const MIDNIGHT = Date.parse(`${NEXT}T08:00:00Z`);
/** Another pilot leads each day, so the rows say whose day they are. */
const boardOf = (day: string): Array<[string, number]> => (day === DAY ? [["Oldlead", 50_000]] : [["Newlead", 1_200]]);

/** The day flown, its card dismissed, one practice flight, back in the lobby at two minutes to midnight. */
async function lateLobby(over: Partial<Setup> = {}): Promise<Pilot> {
  const p = await Pilot.open({ ui: true, v2: true, board: boardOf, ...over });
  await flyDay(p, false);
  await p.base();
  p.page.tap(/^See You Tomorrow$/, CARD);
  p.page.now = LATE - 60_000;
  await p.launch();
  await p.crash(20_000, 180);
  await p.base();
  await p.page.run(LATE - p.page.now);
  const lobby = p.text(".daily-lobby");
  if (p.card || !/TUE DEC 22/i.test(lobby) || !/FLY UNRANKED/.test(lobby) || !lobby.includes("Oldlead")) throw new Error(`not the closed day's lobby: ${p.text()}`);
  return p;
}
/** The new patrol, its three attempts and its own board, with nothing of the old day. */
function turned(p: Pilot, label: string): void {
  const t = p.text(".daily-lobby");
  check(`${label}: the new patrol`, /WED DEC 23/i.test(t) && !/DEC 22/i.test(t) && !p.page.$(".lobby-result"), t);
  check(`${label}: ranked, three attempts`, /LAUNCH PATROL/.test(p.text(".launch")) && /3 attempts left/.test(p.text(".launch")) && !/FLY UNRANKED/.test(t), t);
  check(`${label}: its own board`, t.includes("Newlead") && !t.includes("Oldlead"), t);
}
/** The tab goes away (no frames there) or comes back. */
function hide(p: Pilot, frames: any[] | null): any[] {
  const page = p.page as any;
  const doc = page.document;
  doc.hidden = frames === null;
  doc.visibilityState = doc.hidden ? "hidden" : "visible";
  doc.dispatchEvent(new p.page.window.Event("visibilitychange"));
  if (frames === null) return page.frames.splice(0);
  page.frames.push(...frames);
  return [];
}

for (const gold of [false, true]) {
  await test(`the lobby left open after practice turns at midnight, ${gold ? "Gold" : "Free"}`, async () => {
    const p = await lateLobby(gold ? { me: { tier: "premium", premiumActive: true } } : {});
    const old = p.page.$(".daily-lobby");
    const flights = p.flights;
    const day = p.page.storage.getItem(DAY_KEY);
    await p.page.run(MIDNIGHT - 1_000 - p.page.now);
    check("a second before: untouched", p.page.$(".daily-lobby") === old && /FLY UNRANKED/.test(p.text(".daily-lobby")));
    const calls = p.server.calls.length;
    await p.page.run(4_000);
    turned(p, "seconds after midnight, no press");
    const lobby = p.page.$(".daily-lobby");
    const sent = p.server.calls.slice(calls).map((c) => c.path);
    check("one read of the board and one of the week", sent.filter((s) => s === BOARD).length === 1 && sent.filter((s) => s === WEEK).length === 1 && !sent.includes("/api/me") && !sent.includes("/api/config"), sent);
    const after = p.server.calls.length;
    await p.page.run(10 * 60_000);
    check("then nothing more: same lobby, no request", p.page.$(".daily-lobby") === lobby && p.server.calls.length === after, p.server.calls.slice(after).map((c) => c.path));
    check("no flight, no card, no marker, the record as it was", p.flights === flights && p.hook.state === "menu" && !p.card && p.page.storage.getItem(DAY_KEY) === day && p.page.storage.getItem(`patrolCompleteShown:${NEXT}`) === null);
    check("focus that was nowhere stays nowhere", p.focused === p.page.document.body || !p.focused.isConnected, p.at);
    await p.launch();
    await p.crash(3_200, 91);
    check("the next flight is the new patrol's first", p.server.scores("Ace", NEXT).join() === "3200" && p.server.scores("Ace", DAY).length === 3 && p.server.to(DAILY).at(-1)!.body.filedBefore === 0, p.server.filed);
  });
}

await test("a press or a held key meant for Fly unranked launches nothing as the lobby turns", async () => {
  const p = await lateLobby();
  const flights = p.flights;
  p.page.button(/^FLY UNRANKED$/, ".daily-lobby")!.focus();
  const old = p.page.$(".daily-lobby");
  while (p.page.$(".daily-lobby") === old && p.page.now < MIDNIGHT + 10_000) await p.page.run(50);
  const lobby = p.page.$(".daily-lobby");
  check("focus parked on the new lobby, on no button", lobby !== old && p.focused === lobby, p.at);
  for (let i = 0; i < 5; i++) p.page.keydown("Enter", true);
  p.page.$(".launch")!.click();
  await p.page.run(300);
  p.page.$(".launch")!.click();
  await p.page.run(1_000);
  check("nothing launched", p.hook.state === "menu" && p.flights === flights && p.page.$(".daily-lobby") === lobby, p.hook.state);
  await p.launch();
  check("a press after that launches", p.hook.state === "playing");
});

await test("a tab asleep over midnight turns when it is looked at again", async () => {
  const p = await lateLobby();
  const frames = hide(p, null);
  const calls = p.server.calls.length;
  await p.page.run(MIDNIGHT + 60_000 - p.page.now);
  check("hidden: nothing asked for", p.server.calls.length === calls, p.server.calls.slice(calls).map((c) => c.path));
  p.page.now = MIDNIGHT + 9 * 3600_000;
  hide(p, frames);
  check("turned at once, before a frame runs", /WED DEC 23/i.test(p.text(".daily-lobby")), p.text(".daily-lobby"));
  await p.page.run(1_000);
  turned(p, "back on the tab");
  check("the board read once", p.server.calls.slice(calls).filter((c) => c.path === BOARD).length === 1);
  check("nothing launched", p.hook.state === "menu" && !p.card);
});

await test("a device that wakes without its network: still the new patrol, and not offline", async () => {
  let down = false;
  const p = await lateLobby({ wait: () => (down ? Promise.reject(new Error("no network")) : undefined) });
  const frames = hide(p, null);
  p.page.now = MIDNIGHT + 9 * 3600_000;
  down = true;
  hide(p, frames);
  await p.page.run(1_000);
  const t = p.text(".daily-lobby");
  check("three attempts, none of the old rows", /WED DEC 23/i.test(t) && /3 attempts left/.test(t) && !t.includes("Oldlead") && !/patrol command/.test(t), t);
  down = false;
  await p.launch();
  check("and it launches once the network is back", p.hook.state === "playing");
});

/** The network returns, as the browser tells the page. */
const online = (p: Pilot): void => void p.page.window.dispatchEvent(new p.page.window.Event("online"));
const boardShown = (p: Pilot): boolean => {
  const card = p.page.$("#daily-lobby-board-wrap");
  return !!card && card.style.display !== "none";
};

for (const signedIn of [true, false]) {
  await test(`a device clock running fast, ${signedIn ? "signed in" : "signed out"}: the closed day's board is never shown under the new patrol`, async () => {
    const p = await lateLobby({ signedIn, skew: -10_000 });
    const calls = p.server.calls.length;
    await p.page.run(MIDNIGHT + 5_000 - p.page.now);
    const t = p.text(".daily-lobby");
    check("the new patrol, none of the old rows", /WED DEC 23/i.test(t) && /3 attempts left/.test(t) && !t.includes("Oldlead"), t);
    check("no empty board either", !boardShown(p));
    const reads = (): number => p.server.calls.slice(calls).filter((c) => c.path === BOARD).length;
    await p.page.run(60_000);
    check("asked once, no polling", reads() === 1, reads());
    p.page.tap(/^CALENDAR/, ".daily-lobby");
    p.escape();
    await p.page.run(1_000);
    turned(p, "the next lobby paint");
    check("its board card is back", boardShown(p) && reads() === 2, reads());
    p.server.s.skew = -10 * 60_000; // the day before's board again, over the rows already up
    p.page.tap(/^PATROL$/, ".daily-lobby");
    await p.page.run(1_000);
    check("asked again", reads() === 3, reads());
    turned(p, "after an older board's answer");
    check("the newer board stays up", boardShown(p));
  });
}

for (const signedIn of [true, false]) {
  await test(`the network back after a wake without it, ${signedIn ? "signed in" : "signed out"}: one read brings the board`, async () => {
    let down = false;
    const p = await Pilot.open({ ui: true, v2: true, signedIn, board: boardOf, wait: () => (down ? Promise.reject(new Error("no network")) : undefined) }, new FakeStorage(), LATE);
    check("the old day's lobby", p.text(".daily-lobby").includes("Oldlead"), p.text());
    online(p);
    const frames = hide(p, null);
    p.page.now = MIDNIGHT + 9 * 3600_000;
    down = true;
    const calls = p.server.calls.length;
    const flights = p.flights;
    const reads = (): number => p.server.calls.slice(calls).filter((c) => c.path === BOARD).length;
    hide(p, frames);
    await p.page.run(1_000);
    check("turned, no board", /WED DEC 23/i.test(p.text(".daily-lobby")) && !boardShown(p) && reads() === 1, reads());
    await p.page.run(60_000);
    check("no polling while it is away", reads() === 1, reads());
    online(p); // said too soon: the read is lost too
    await p.page.run(5_000);
    check("one read for it, lost quietly", reads() === 2 && !boardShown(p) && !/patrol command/.test(p.text(".daily-lobby")), reads());
    down = false;
    const lobby = p.page.$(".daily-lobby");
    const launch = p.page.$(".launch")!;
    launch.focus();
    const sent = p.server.calls.length;
    online(p);
    online(p);
    await p.page.run(1_000);
    turned(p, "back online");
    check("one board read and nothing else", p.server.calls.slice(sent).map((c) => c.path).join() === BOARD, p.server.calls.slice(sent).map((c) => c.path));
    check("the board card is up", boardShown(p));
    check("same lobby, same button, focus where it was", p.page.$(".daily-lobby") === lobby && p.page.$(".launch") === launch && p.focused === launch, p.at);
    online(p);
    await p.page.run(5_000);
    check("a later drop asks for nothing: the board is there", reads() === 3, reads());
    check("nothing launched", p.hook.state === "menu" && p.flights === flights && !p.card);
  });
}

await test("the network back under a card: the read waits for the lobby", async () => {
  let down = false;
  const p = await lateLobby({ wait: () => (down ? Promise.reject(new Error("no network")) : undefined) });
  down = true;
  await p.page.run(MIDNIGHT + 5_000 - p.page.now);
  check("turned, no board", /WED DEC 23/i.test(p.text(".daily-lobby")) && !boardShown(p));
  down = false;
  p.page.tap(/^What's new/, ".lobby-talk-row");
  await settle();
  const card = p.page.$(NEWS);
  const focused = p.focused;
  const calls = p.server.calls.length;
  online(p);
  await p.page.run(5_000);
  check("same card, same focus, nothing asked for", !!card && p.page.$(NEWS) === card && p.focused === focused && p.server.calls.length === calls, p.at);
  p.escape();
  await p.page.run(1_000);
  turned(p, "after the card");
  check("the board read once", boardShown(p) && p.server.calls.slice(calls).filter((c) => c.path === BOARD).length === 1);
});

await test("the network back while the turned lobby's read is still out: no second one beside it", async () => {
  for (const lost of [true, false]) {
    const slow = gate();
    let hold = false;
    const p = await lateLobby({
      wait: (c) => (hold && c.path === BOARD ? slow.held.then(() => { if (lost) throw new Error("no network"); }) : undefined),
    });
    hold = true;
    const calls = p.server.calls.length;
    const reads = (): number => p.server.calls.slice(calls).filter((c) => c.path === BOARD).length;
    await p.page.run(MIDNIGHT + 5_000 - p.page.now);
    online(p);
    await p.page.run(5_000);
    check("one read out", reads() === 1, reads());
    hold = false;
    slow.release();
    await p.page.run(1_000);
    turned(p, lost ? "that read lost" : "that read answered");
    check(lost ? "then one more" : "and it was enough", reads() === (lost ? 2 : 1) && boardShown(p), reads());
  }
});

await test("the network back after a launch or in a flight: nothing is read there", async () => {
  let down = false;
  const p = await lateLobby({ wait: () => (down ? Promise.reject(new Error("no network")) : undefined) });
  down = true;
  await p.page.run(MIDNIGHT + 5_000 - p.page.now);
  down = false;
  await p.launch();
  const reads = p.server.to(BOARD).length;
  online(p);
  await p.page.run(1_000);
  check("still flying, no board read", p.hook.state === "playing" && p.server.to(BOARD).length === reads, p.hook.state);
});

await test("a card over the lobby at midnight stays as it is; the lobby turns once it is closed", async () => {
  const p = await lateLobby();
  p.page.tap(/^What's new/, ".lobby-talk-row");
  await settle();
  const card = p.page.$(NEWS);
  const focused = p.focused;
  const calls = p.server.calls.length;
  await p.page.run(MIDNIGHT + 30_000 - p.page.now);
  check("same card, same focus, nothing asked for", !!card && p.page.$(NEWS) === card && p.focused === focused && p.server.calls.length === calls, p.at);
  p.escape();
  await p.page.run(1_000);
  check("card gone", !p.page.$(NEWS) && p.inert === 0);
  turned(p, "after the card");
});

await test("a page opened from the lobby before midnight goes back to the new patrol", async () => {
  const p = await lateLobby();
  p.page.tap(/^FULL BOARD/, ".daily-lobby");
  const page = p.page.$(".full-board");
  await p.page.run(MIDNIGHT + 30_000 - p.page.now);
  check("the page stays", !!page && p.page.$(".full-board") === page);
  p.escape();
  await p.page.run(1_000);
  turned(p, "back from the board");
});

await test("the old day's board, answered after the lobby turned, is dropped", async () => {
  const late = gate();
  let hold = false;
  let answering = false;
  const p = await lateLobby({ board: (day) => boardOf(answering ? DAY : day), wait: (c) => (hold && c.path === BOARD ? late.held : undefined) });
  p.page.now = MIDNIGHT - 5_000;
  hold = true;
  const reads = p.server.to(BOARD).length;
  p.page.tap(/^CALENDAR/, ".daily-lobby");
  p.escape();
  await p.page.run(100);
  hold = false;
  check("a read is out", p.server.to(BOARD).length === reads + 1 && !!p.page.$(".daily-lobby"), p.text());
  await p.page.run(10_000);
  turned(p, "before the late answer");
  answering = true;
  late.release();
  await settle();
  await p.page.run(200);
  turned(p, "after the late answer");
});

await test("a result left after midnight paints the new lobby once", async () => {
  const p = await Pilot.open({ ui: true, v2: true, board: boardOf }, new FakeStorage(), LATE);
  await p.launch();
  await p.crash(4_000, 60);
  p.page.now = MIDNIGHT + 30_000;
  const calls = p.server.calls.length;
  await p.base();
  await p.page.run(5_000);
  turned(p, "from the result");
  check("one read of the board", p.server.calls.slice(calls).filter((c) => c.path === BOARD).length === 1);
});

for (const press of [true, false]) {
  await test(`another sign-in under the open card, ${press ? "found at the press" : "found by itself"}: the card goes`, async () => {
    const p = await Pilot.open({ ui: true, v2: true });
    await flyDay(p, false);
    await p.base();
    const copied = p.clipboard();
    const share = p.page.button(/^Share best$/, CARD)!;
    p.page.window.__orionApi.signIn = {}; // as a sign-in elsewhere replaces it
    if (press) share.click();
    else await p.page.run(200);
    await settle();
    check("nothing shared", copied.length === 0);
    check("no card, so no old score and no word of a closed patrol", !p.card && !p.text().includes("This patrol has closed"), p.text(CARD));
    check("the lobby is in reach", p.inert === 0);
  });
}

await test("another tab signs out or in under the open card: the card goes", async () => {
  for (const other of [null, "tok-bee"]) {
    const p = await Pilot.open({ ui: true, v2: true });
    await flyDay(p, false);
    await p.base();
    check("card open", !!p.card);
    if (other) p.page.storage.setItem("orion.session", other);
    else p.page.storage.removeItem("orion.session");
    p.page.window.dispatchEvent(Object.assign(new p.page.window.Event("storage"), { key: "orion.session" }));
    await settle();
    check(`gone (${other ?? "signed out"})`, !p.card, p.text(CARD));
    check("nothing left out of reach", p.inert === 0);
  }
});

for (const v2 of [true, false]) {
  await test(`the last flight is refused for the cap after the way back (${v2 ? "result v2" : "result v1"})`, async () => {
    const save = gate();
    const profile = gate();
    let hold = false;
    const p = await Pilot.open({
      ui: true,
      v2,
      wait: (c) => (!hold ? undefined : c.path === DAILY ? save.held : c.path === "/api/me" ? profile.held : undefined),
    });
    for (const [score, time] of RUNS.slice(0, 2)) {
      await p.launch();
      await p.crash(score, time);
    }
    p.server.filed.push({ pilot: "Ace", day: DAY, score: 7_000 }); // the third attempt went on another device
    hold = true;
    await p.launch();
    await p.crash(12_000, 170);
    await p.base();
    const t = p.text(CARD);
    check("the card shows the flight still out, and says it is not on the board", t.includes("12,000") && t.includes("On this device, not confirmed on the board"), t);
    check("no comparison for a best nothing confirmed", !t.includes("previous patrol"), t);
    const copied = p.clipboard();
    const count = (path: string): number => p.server.to(path).length;
    const before = [DAILY, "/api/run-token", "/api/leaderboard/daily", "/api/feedback"].map(count);
    save.release();
    await settle();
    await p.page.run(100);
    check("the refused best is off the screen, with the profile still out", !p.card && !p.text().includes("12,000"), p.text());
    check("the lobby shows the real best", p.text(".lobby-score") === "10,603", p.text(".lobby-score"));
    check("nothing shared, nothing sent again", copied.length === 0 && [DAILY, "/api/run-token", "/api/leaderboard/daily", "/api/feedback"].every((path, i) => count(path) === before[i]));
    check("the lobby is in reach", p.inert === 0);
    check("the refused flight's measurements are gone", p.page.storage.getItem("orion.dayMeasures") === null);
    profile.release();
    await settle();
    await p.page.run(200);
    check("the same after the profile", !p.card && p.text(".lobby-score") === "10,603", p.text());
    check("no page errors", p.page.errors.length === 0, String(p.page.errors[0] ?? ""));
  });
}

await test("a refusal of an older flight leaves another patrol's card alone", async () => {
  const save = gate();
  let hold = false;
  const p = await Pilot.open({ ui: true, v2: true, lateFinish: true, wait: (c) => (hold && c.path === DAILY && c.body.score === 12_000 ? save.held : undefined) });
  for (const [score, time] of RUNS.slice(0, 2)) {
    await p.launch();
    await p.crash(score, time);
  }
  p.server.filed.push({ pilot: "Ace", day: DAY, score: 7_000 });
  hold = true;
  await p.launch();
  await p.crash(12_000, 170);
  await p.base();
  p.page.now = Date.parse(`${NEXT}T20:00:00Z`);
  await p.page.run(16_000);
  p.page.tap(/^Back to lobby$/, CARD);
  await p.page.run(300);
  await flyDay(p, false);
  await p.base();
  check("the next patrol's card", p.text(CARD).includes("10,603"), p.text());
  save.release();
  await settle();
  await p.page.run(100);
  check("still up, still its own day's", p.text(CARD).includes("10,603") && !!p.page.button(/^Share best$/, CARD), p.text(CARD));
});

await test("the best changed under the card: Share best shows the new one first, then shares that", async () => {
  const p = await Pilot.open({ ui: true, v2: true });
  await flyDay(p, false);
  await p.base();
  const copied = p.clipboard();
  const day = JSON.parse(p.page.storage.getItem("orion.dailyAttempts")!);
  p.page.storage.setItem("orion.dailyAttempts", JSON.stringify({ ...day, best: { ...day.best, score: 12_345, attempt: 3 } }));
  p.page.tap(/^Share best$/, CARD);
  await settle();
  check("the first press shares nothing: that score is no longer the best", copied.length === 0, copied);
  check("the card shows the best now", p.text(CARD).includes("12,345") && !p.text(CARD).includes("10,603"), p.text(CARD));
  check("without the old day's measurements", !p.text(CARD).includes("Longest flight"), p.text(CARD));
  p.page.tap(/^Share best$/, CARD);
  await settle();
  check("the second press shares what is on screen", copied.length === 1 && copied[0].replace(/\D/g, "").includes("12345"), copied);
});

await test("Share best from the keyboard keeps its place", async () => {
  const p = await Pilot.open({ ui: true, v2: true });
  await flyDay(p, false);
  await p.base();
  const copied = p.clipboard();
  p.page.press("Tab");
  p.page.key("Enter", 3);
  await settle();
  check("one press held, one share", copied.length === 1 && copied[0].replace(/\D/g, "").includes("10603"), copied);
  check("focus stays on Share", p.focused.classList.contains("patrol-report-share"), p.at);
});

await test("Gold, crew or an unknown count of flights yesterday: no comparison", async () => {
  const cases: Array<[string, Partial<Setup>, boolean]> = [
    ["free, three ranked flights", {}, true],
    ["Gold can replay the day before", { me: { tier: "premium", premiumActive: true } }, false],
    ["crew", { me: { tier: "admin", clipInbox: true } }, false],
    ["a customer who may have had Gold yesterday", { me: { stripeCustomer: true } }, false],
    ["more flights than the ranked cap", { yesterday: { runs: 4 } }, false],
    ["flights not told", { yesterday: { runs: undefined } }, false],
  ];
  for (const [name, setup, shown] of cases) {
    const p = await Pilot.open({ ui: true, v2: true, ...setup });
    await flyDay(p, false);
    await p.base();
    const t = p.text(CARD);
    // a Gold pilot in the fairness day still has three ranked flights, so the card itself still shows
    check(name, t.includes("10,603") && t.includes("vs previous patrol") === shown, t);
  }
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
      check("the old patrol's card", t.includes("BEST OF DEC 22") && t.includes("10,603") && t.includes("This patrol has closed"), t);
      check("nothing to share or fly from it", !p.page.button(/^Share best$/, "#patrol-complete-catcher") && !p.page.button(/^Fly unranked$/, "#patrol-complete-catcher") && !!p.page.button(/^Back to lobby$/, CARD));
      check("the old day's marker, not the new day's", p.page.storage.getItem(`patrolCompleteShown:${DAY}`) === "1" && p.page.storage.getItem(`patrolCompleteShown:${NEXT}`) === null);
      p.page.window.__orionApi.signIn = {}; // another pilot: a closed card is no more theirs than an open one
      await p.page.run(200);
      check("another sign-in takes the closed card away too", !p.card, p.text(CARD));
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
  check("focus on Back, inside the form", p.at === "Back" && !!p.focused.closest(".feedback-overlay"), p.at);
  p.page.key("Enter", 3);
  await settle();
  check("Back once with the key held: the result, not another flight or another form", p.onResult && !p.page.$(FORM) && p.flights === flights);
  check("focus back on the link, nothing out of reach", p.at === "Talk to the creator" && p.inert === 0, p.at);
});

for (const v2 of [true, false]) {
  for (const ui of [true, false]) {
    await test(`the form over the result (${v2 ? "v2" : "v1"}, UI ${ui ? "on" : "off"}): Tab and Escape`, async () => {
      const p = await Pilot.open({ ui, v2 });
      await p.launch();
      await p.crash(4_000, 60);
      const flights = p.flights;
      const link = p.page.button(ui ? /^Talk to the creator$/ : /^Found a bug\? Send feedback$/, ".gameover-actions")!;
      const label = link.textContent;
      link.focus();
      p.page.key("Enter", 2);
      await settle();
      check("one form, focus inside it", p.page.document.querySelectorAll(FORM).length === 1 && !!p.focused.closest(FORM), p.at);
      const box = p.page.$(`${FORM} textarea`)! as any;
      check("the held Enter typed nothing", (box.value ?? "") === "", box.value);
      check("the result is out of reach", !!p.page.$(".gameover-screen")!.closest("[inert]"));
      const all = (back: boolean): string[] => p.tour(back);
      const forward = all(false);
      const backward = all(true);
      check("forward and backward reach the same controls", [...forward].sort().join() === [...backward].sort().join(), [forward, backward]);
      check("and none of the result's", !forward.some((s) => /fly again|base|main menu|share|details/i.test(s)) && forward.length >= 5, forward);
      box.focus();
      p.page.key("Enter", 2);
      check("Enter types lines in the message", box.value === "\n\n\n", JSON.stringify(box.value));
      p.page.press("Escape", { isComposing: true });
      check("Escape that ends a composition leaves the form", !!p.page.$(FORM));
      p.page.press("Escape", { keyCode: 229 });
      check("the older composition signal too", !!p.page.$(FORM));
      for (const sel of ["textarea", "input"]) {
        if (!p.page.$(FORM)) link.click();
        await settle();
        p.page.$(`${FORM} ${sel}`)!.focus();
        p.page.press("Escape");
        await settle();
        check(`Escape in the ${sel}: the form closes, the result stays`, !p.page.$(FORM) && p.onResult && p.hook.state === "gameover");
        check("focus is back on its link", p.focused.textContent === label && p.inert === 0, p.at);
      }
      check("no flight was spent", p.flights === flights);
    });
  }
}

await test("the form over the result: a refusal keeps the draft and the keyboard, a repaint under it too", async () => {
  const save = gate();
  const p = await Pilot.open({
    ui: true,
    v2: true,
    feedback: () => ({ status: 429, body: { error: "too much feedback at once" } }),
    wait: (c) => (c.path === DAILY ? save.held : undefined),
  });
  for (const score of [10_603, 8_755, 7_000]) p.server.filed.push({ pilot: "Ace", day: DAY, score }); // all flown on another device since
  await p.launch();
  await p.crash(4_000, 60);
  const flights = p.flights;
  p.page.tap(/^Talk to the creator$/, ".gameover-actions");
  const box = p.page.$(`${FORM} textarea`)! as any;
  p.page.type(box, "Chargers, chargers");
  p.page.button(/^Send message$/, FORM)!.focus();
  p.page.key("Enter", 4);
  await settle();
  check("sent once with the key held", p.server.to("/api/feedback").length === 1);
  check("refused: the words stay, focus on Send again", box.value === "Chargers, chargers" && p.at === "Send message", p.at);
  check("the reason is shown", p.text(FORM).includes("too much feedback at once"));
  // its score is refused for the cap: the result is drawn again under the form
  box.focus();
  const result = p.page.$(".gameover-screen");
  save.release();
  await settle();
  await p.page.run(100);
  check("the result was drawn again", !!p.page.$(".gameover-screen") && p.page.$(".gameover-screen") !== result);
  const again = p.page.$(`${FORM} textarea`) as any;
  check("the form is still over the new result, words and focus kept", again?.value === "Chargers, chargers" && p.focused === again && !!p.page.$(".gameover-screen"), p.at);
  check("the new result is out of reach", !!p.page.$(".gameover-screen")?.closest("[inert]"));
  p.page.press("Escape");
  await settle();
  check("Escape: the result, in reach, nothing flown", p.onResult && !p.page.$(FORM) && p.inert === 0 && p.flights === flights);
  check("focus on the new result's own link", p.at === "Talk to the creator", p.at);
});

await test("Talk to the creator from the lobby: Escape in a field goes back to the lobby, Tab stays in", async () => {
  const p = await Pilot.open({ ui: true, v2: true });
  const flights = p.flights;
  p.page.button(/^Talk to the creator$/, ".lobby-talk-row")!.focus();
  p.page.key("Enter", 3);
  await settle();
  const stops = p.tour();
  check("only the form's controls", stops.length >= 5 && !stops.some((s) => /fly|launch|training/i.test(s)), stops);
  p.page.$("#creator-contact-email")!.focus();
  p.page.press("Escape");
  await settle();
  check("the lobby again", !!p.page.$(".daily-lobby") && !p.page.$(FORM) && p.inert === 0);
  check("focus on the link it came from", p.at === "Talk to the creator", p.at);
  p.page.button(/^Talk to the creator$/, ".lobby-talk-row")!.click();
  await settle();
  p.page.button(/^Back$/, FORM)!.focus();
  p.page.key("Enter", 4);
  await settle();
  check("Back with the key held: no flight, no second form", p.flights === flights && p.hook.state === "menu" && !p.page.$(FORM) && p.at === "Talk to the creator", p.at);
});

await test("the privacy line with a sign-in held and no profile read: the callsign may still travel", async () => {
  const p = await Pilot.open({ ui: true, v2: true, meDown: true });
  check("a session is held, no pilot is known", p.page.window.__orionApi.holdsSession === true && p.page.window.__orionApi.signedIn === false);
  p.page.tap(/^Talk to the creator$/, ".lobby-talk-row");
  await settle();
  const t = p.text(FORM);
  check("said without naming anyone", t.includes("your callsign if signed in") && t.includes("browser and screen size") && !t.includes("callsign Ace"), t);
  check("the rest of the notice stays", t.includes("Never shown on the board") && !!p.page.button(/^Privacy$/, FORM), t);
  p.page.type(p.page.$("#creator-contact-message")!, "Which name do you see?");
  p.page.tap(/^Send message$/, FORM);
  await settle();
  check("and the server does see the pilot", p.server.to("/api/feedback")[0]?.pilot === "Ace");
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
  check(
    "signed-out privacy line: device, callsign if there is one, never the board",
    p.text().includes("Sent with your browser and screen size") && p.text().includes("your callsign if signed in") && p.text().includes("Never shown on the board"),
    p.text(),
  );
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
  p.page.button(/^What's new/, ".lobby-talk-row")!.focus();
  p.page.key("Enter", 3);
  await settle();
  const t = p.text("#field-update-catcher");
  check("the gated article", t.includes("Your best flight gets the last word"), t);
  check("no gameplay lines while the flight is off", !t.includes("Sidestep"), t);
  check("focus on the article, the lobby out of reach", p.focused.classList.contains("field-update-modal") && !!p.page.$(".daily-lobby")!.closest("[inert]"), p.at);
  check("Tab stays on it", p.tour().join() === "GOT IT", p.tour());
  const flights = p.flights;
  p.page.key("Enter", 3);
  await settle();
  check("read", p.page.storage.getItem("orion.lastSeenUpdateId") === "2026-12-22-last-word");
  check("dot cleared", !!p.page.$(".lobby-whats-new .whats-new-dot")?.hidden);
  check("closed once, focus back on its label", !p.page.$(NEWS) && p.at.startsWith("What's new") && p.inert === 0, p.at);
  p.page.tap(/^What's new/, ".lobby-talk-row");
  await settle();
  p.page.press("Escape");
  await settle();
  check("Escape closes it", !p.page.$(NEWS) && p.inert === 0 && p.flights === flights && p.hook.state === "menu");
});

await test("What's new over an unread ordinary release: a dot with the switch, the old popup without", async () => {
  const feed = {
    updates: [
      { id: "2026-12-23-later-release", date: "2026-12-23", title: "A later release", body: ["One line."], link: null },
      ...JSON.parse(UPDATES).updates,
    ],
    upcoming: JSON.parse(UPDATES).upcoming,
  };
  for (const [name, setup, popup] of [
    ["all of the layer", { ui: true }, false],
    ["the dot alone", { ui: false, dot: true }, false],
    ["the layer off", { ui: false }, true],
  ] as Array<[string, { ui: boolean; dot?: boolean }, boolean]>) {
    const p = await Pilot.open({ v2: true, feed, ...setup });
    await p.page.run(500);
    check(`${name}: ${popup ? "popup" : "no popup"}`, !!p.page.$(NEWS) === popup, p.text());
    if (popup) {
      check("the old popup keeps the keyboard too", p.focused.classList.contains("field-update-modal"), p.at);
      p.page.press("Escape");
      await settle();
      check("closed and read", !p.page.$(NEWS) && p.page.storage.getItem("orion.lastSeenUpdateId") === "2026-12-23-later-release");
      continue;
    }
    check(`${name}: unread, with a dot`, p.page.$(".lobby-whats-new .whats-new-dot")?.hidden === false && p.page.storage.getItem("orion.lastSeenUpdateId") === "2026-12-06-patrol-readiness");
    p.page.tap(/^What's new/, ".lobby-talk-row");
    await settle();
    check(`${name}: the later ordinary entry wins`, p.text(NEWS).includes("A later release"), p.text(NEWS));
  }
});

await test("What's new with everything on: one article for the flight and the recap", async () => {
  const p = await Pilot.open({ ui: true, flight: true, v2: true });
  p.page.tap(/^What's new/, ".lobby-talk-row");
  await settle();
  const t = p.text(NEWS);
  check("both halves", t.includes("Sidestep") && t.includes("share your best score of the day") && t.includes("Talk to the creator"), t);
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
  p.page.press("Escape");
  await settle();
  check("Escape closes it", !p.page.$(NEWS) && p.inert === 0);
  check("nothing marked read", p.page.storage.getItem("orion.lastSeenUpdateId") === "2026-12-06-patrol-readiness");
});

// ---------------------------------------------------------------- the note from Lucas (ui.lobby creatorNote)

const HELLO = "Hey pilot, Lucas here. I make Orion, and I noticed you keep coming back. Thank you!";
const SHARE = "And if you know someone who'd like it, send them a challenge link.";
/** The note's words, a space between its paragraphs. */
const noteText = (p: Pilot): string => (p.page.$(`${NOTE} .creator-note-body`)?.children ?? []).map((c) => c.textContent).join(" ");
/** One ranked flight and back in the lobby, long enough for a card to open by itself. */
async function flyHome(p: Pilot, score = 900): Promise<void> {
  await p.launch();
  await p.crash(score, 60);
  await p.base();
  await p.page.run(1_000);
}

for (const v2 of [true, false]) {
  await test(`note, ${v2 ? "result v2" : "result v1"}: once, back in the lobby after a saved run, and final`, async () => {
    const p = await Pilot.open({ ui: false, contact: true, note: true, v2 });
    check("not on arrival", !p.page.$(NOTE));
    await p.launch();
    await p.crash(900, 60);
    await p.page.run(3_000);
    check("never over the result", !p.page.$(NOTE) && p.onResult);
    const under = p.page.button(/^(base|main menu|back to base)$/i, ".gameover-actions")!;
    under.click();
    await p.page.run(300);
    check("the lobby comes first", !p.page.$(NOTE) && !!p.page.$(".daily-lobby"));
    await p.page.run(700);
    check("Lucas's words", noteText(p) === `${HELLO} What would make it better? Write to me at praetorslab@gmail.com, or tap Talk to the creator. ${SHARE}`, noteText(p));
    const card = p.page.$(`${NOTE} .creator-note`)!;
    check("a named dialog that reads its words", card.getAttribute("role") === "dialog" && card.getAttribute("aria-modal") === "true" && !!card.getAttribute("aria-label") && !!p.page.$(`#${card.getAttribute("aria-describedby")}`));
    check("the address is a mail link", p.page.$(`${NOTE} a`)!.getAttribute("href") === "mailto:praetorslab@gmail.com");
    check("focus on the card, on no action", p.focused === card, p.at);
    const flights = p.flights;
    p.page.key("Space");
    p.page.key("Enter", 3);
    await settle();
    check("Space and Enter do nothing there", !!p.page.$(NOTE) && p.flights === flights && p.hook.state === "menu");
    check("Tab stays on it", p.tour().join() === "praetorslab@gmail.com,Talk to the creator,Close", p.tour());
    check("the lobby under it is out of reach", !!p.page.$(".daily-lobby")!.closest("[inert]"));
    const calls = p.server.calls.length;
    p.escape();
    await settle();
    check("Escape closes it, the lobby is back", !p.page.$(NOTE) && p.inert === 0 && !!p.page.$(".launch"));
    check("nothing is sent about it", p.server.calls.length === calls);
    await flyHome(p);
    check("not after the next run", !p.page.$(NOTE));
    const again = await Pilot.open({ ui: false, contact: true, note: true, v2 }, p.page.storage, p.page.now);
    await again.page.run(2_000);
    check("not on a reload", !again.page.$(NOTE));
    await flyHome(again);
    check("nor after a run there", !again.page.$(NOTE));
  });
}

await test("note: marked as shown the moment it opens, so a reload under it does not bring it back", async () => {
  const p = await Pilot.open({ ui: false, note: true, v2: true });
  await flyHome(p);
  check("open, and marked", !!p.page.$(NOTE) && p.page.storage.getItem(NOTE_KEY) === "1");
  const again = await Pilot.open({ ui: false, note: true, v2: true }, p.page.storage, p.page.now);
  await flyHome(again);
  check("not again", !again.page.$(NOTE));
});

await test("note: switch off, or not enough days: never", async () => {
  for (const s of [{ note: false }, { note: true, notDue: true }]) {
    const p = await Pilot.open({ ui: true, v2: true, ...s });
    await flyHome(p);
    check(`${JSON.stringify(s)}: nothing`, !p.page.$(NOTE) && p.page.storage.getItem(NOTE_KEY) === null);
  }
});

await test("note: contact form off: no button for it, and the words without it", async () => {
  const p = await Pilot.open({ ui: false, note: true, v2: true });
  await flyHome(p);
  check("the words", noteText(p) === `${HELLO} What would make it better? Write to me at praetorslab@gmail.com. ${SHARE}`, noteText(p));
  check("the address and Close only", p.tour().join() === "praetorslab@gmail.com,Close", p.tour());
  p.page.tap(/^Close$/, NOTE);
  check("Close closes it", !p.page.$(NOTE) && p.inert === 0);
});

await test("note: Talk to the creator opens the existing form over the lobby", async () => {
  const p = await Pilot.open({ ui: false, contact: true, note: true, v2: true });
  await flyHome(p);
  p.page.tap(/^Talk to the creator$/, NOTE);
  await settle();
  check("the form, without the note", !p.page.$(NOTE) && p.text(FORM).includes("TALK TO THE CREATOR"), p.text());
  p.page.type(p.page.$("#creator-contact-message")!, "More patrols please");
  p.page.tap(/^Send message$/, FORM);
  await settle();
  check("sent once", p.server.to("/api/feedback").length === 1 && p.server.to("/api/feedback")[0]!.body.message === "More patrols please");
  p.page.tap(/^Back$/, FORM);
  await p.page.run(300);
  check("back in the lobby", !p.page.$(FORM) && !!p.page.$(".daily-lobby") && p.inert === 0);
});

await test("note: the challenge link goes out through the lobby's own share", async () => {
  const p = await Pilot.open({ ui: false, note: true, challenge: true, v2: true });
  await flyHome(p);
  const copied = p.clipboard();
  p.page.tap(/^Send a challenge link$/, NOTE);
  check("the focus stays on the card meanwhile", p.focused.classList.contains("creator-note"), p.at);
  await p.page.run(300);
  check("the pilot's own link, once", copied.length === 1 && copied[0]!.includes(LINK), copied);
  check("the note is still up", !!p.page.$(NOTE));
});

await test("note: not after a failed save, but after a later run that is saved", async () => {
  const p = await Pilot.open({ ui: false, note: true, v2: true, savesDown: 1 });
  await flyHome(p);
  check("not saved: nothing, and not used up", p.server.filed.length === 0 && !p.page.$(NOTE) && p.page.storage.getItem(NOTE_KEY) === null, p.text());
  await flyHome(p);
  check("saved: there", p.server.filed.length === 1 && !!p.page.$(NOTE), p.server.filed);
  // one run saved, the next one not: the first one's word is not used
  const q = await Pilot.open({ ui: false, note: true, v2: true });
  await q.launch();
  await q.crash(900, 60);
  (q.server.s as Setup).savesDown = 99;
  await q.launch();
  await q.crash(950, 60);
  await q.base();
  await q.page.run(1_000);
  check("the last run is not saved: nothing", q.server.filed.length === 1 && !q.page.$(NOTE));
});

for (const ui of [true, false]) {
  await test(`note, day report ${ui ? "on" : "off"}: never over PATROL COMPLETE, but once that is put away`, async () => {
    const p = await Pilot.open({ ui, note: true, v2: true });
    await flyDay(p, false);
    await p.base();
    await p.page.run(2_000);
    check("PATROL COMPLETE alone", !!p.card && !p.page.$(NOTE));
    p.escape();
    await p.page.run(1_000);
    check("then the note", !p.card && !!p.page.$(NOTE));
  });
}

await test("note: whatever has the screen first keeps it, and a later run brings the note", async () => {
  const p = await Pilot.open({ ui: true, note: true, v2: true });
  const home = async (then: () => void): Promise<void> => {
    await p.launch();
    await p.crash(900, 60);
    await p.base();
    then();
    await p.page.run(1_000);
  };
  await home(() => p.page.tap(/^What's new/, ".lobby-talk-row"));
  check("another card", !!p.page.$(NEWS) && !p.page.$(NOTE) && p.page.storage.getItem(NOTE_KEY) === null);
  p.escape();
  await p.page.run(1_000);
  check("nor right after it", !p.page.$(NOTE));
  await home(() => p.page.$(".launch")!.click());
  check("a launch pressed at once", !p.page.$(NOTE) && p.hook.state !== "menu", p.hook.state);
  for (let i = 0; i < 60 && p.hook.state !== "playing"; i++) await p.page.run(100);
  await p.page.run(1_000);
  check("nor in flight", p.hook.state === "playing" && !p.page.$(NOTE));
  await p.crash(900, 60);
  await p.base();
  p.escape(); // PATROL COMPLETE
  await p.page.run(1_000);
  check("the third run brings it", !!p.page.$(NOTE), p.text());
});

await test("note: a community screen opened first keeps the screen", async () => {
  const p = await Pilot.open({ ui: false, note: true, v2: true });
  await p.launch();
  await p.crash(900, 60);
  await p.base();
  p.page.$(".v3-id")!.click();
  await p.page.run(1_000);
  check("the profile, without the note", !p.page.$(".daily-lobby") && !p.page.$(NOTE) && p.page.storage.getItem(NOTE_KEY) === null, p.text());
});

await test("note: a crew preview that arrives by then: nothing", async () => {
  const p = await Pilot.open({ ui: false, note: true, v2: true });
  await p.launch();
  await p.crash(900, 60);
  await p.base();
  // the preview says the note is on too: only its being a preview keeps the note away
  const lobby = { enabled: true, params: { tabBar: true, briefing: false, pilotTab: true, creatorNote: true, creatorNoteDays: 7 } };
  (p.server.s as Setup).me = { clipInbox: true, creatorPreview: { flags: { "ui.lobby": lobby }, expiresAt: p.page.now + 3600_000 } };
  await p.page.window.__orionApi.refreshAccount();
  await p.page.run(1_000);
  check("the lobby, without the note", !!p.page.$(".daily-lobby") && !p.page.$(NOTE) && p.page.storage.getItem(NOTE_KEY) === null, p.text());
});

await test("note: another pilot on the page by then, or a session another tab replaced: nothing", async () => {
  for (const how of ["signed out", "another tab"]) {
    const p = await Pilot.open({ ui: false, note: true, v2: true });
    await p.launch();
    await p.crash(900, 60);
    await p.base();
    if (how === "signed out") p.page.window.__orionApi.signIn = {};
    else p.page.storage.setItem("orion.session", "tok-other");
    await p.page.run(1_000);
    check(`${how}: nothing`, !p.page.$(NOTE) && p.page.storage.getItem(NOTE_KEY) === null);
  }
});

await test("note: a device that cannot remember it never shows it", async () => {
  const p = await Pilot.open({ ui: false, note: true, v2: true });
  const set = p.page.storage.setItem.bind(p.page.storage);
  p.page.storage.setItem = (k: string, v: string) => {
    if (k === NOTE_KEY) throw new Error("full");
    set(k, v);
  };
  await flyHome(p);
  check("nothing", !p.page.$(NOTE) && !!p.page.$(".daily-lobby"));
});

await test("note: never in the app, on its play page or its web lobby", async () => {
  const play = await Pilot.open({ ui: false, note: true, v2: true, app: "?nativePlay=daily&nativeAuto=stick" });
  for (let i = 0; i < 60 && play.hook.state !== "playing"; i++) await play.page.run(100);
  await play.crash(900, 60);
  await play.page.run(3_000);
  check("play page: saved, no note", play.server.filed.length === 1 && !play.page.$(NOTE), play.server.filed);
  const shell = await Pilot.open({ ui: false, note: true, v2: true, app: "?shell=1&appv=1.2&sessions=1" });
  check("web lobby in the app", !!shell.page.$(".daily-lobby"), shell.text());
  await flyHome(shell);
  check("web lobby: saved, no note", shell.server.filed.length === 1 && !!shell.page.$(".daily-lobby") && !shell.page.$(NOTE), shell.text());
});

{
  where = "source";
  const css = readFileSync(join(ROOT, "src/style.css"), "utf8");
  check("reduced motion stops the card's pop", /prefers-reduced-motion: reduce\)\s*\{\s*\.patrol-complete-modal\s*\{\s*animation: none/.test(css));
  check("short landscape scrolls inside the card", /max-height: 520px\) and \(orientation: landscape\)/.test(css) && /\.patrol-complete-modal\s*\{\s*max-height: calc\(100dvh - 24px\);\s*overflow-y: auto/.test(css));
  // source checks only: this page has no layout. What fits is measured in a browser, by whoever runs the size probe.
  const short = css.match(/@media \(max-height: 520px\) and \(orientation: landscape\) \{\s*\.patrol-complete-catcher[\s\S]*?\n\}/)?.[0] ?? "";
  check("short landscape puts the day beside its actions", /\.patrol-complete-modal\.has-report \{[^}]*display: grid;[^}]*grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\)/.test(short));
  check("  with the title and the links across both columns", /\.heading,\s*\.patrol-complete-modal\.has-report \.patrol-report-links \{\s*grid-column: 1 \/ -1/.test(short));
  check("  and only for the card with a day report", !/\.patrol-complete-modal \{/.test(short));
  const contactCss = [...css.matchAll(/^\s*([^\n{}]*feedback-screen[^\n{}]*)\{/gm)].map((m) => m[1]!);
  check("the contact layout never reaches the old debrief form", contactCss.length > 0 && contactCss.every((s) => s.includes(".feedback-screen.creator-contact")), contactCss.join(" | "));
  check("contact fields fill the screen's own padding, to a readable width", /\.creator-contact > :is\([^)]*\) \{\s*width: 100%;\s*max-width: 480px;/.test(css));
  check("the news card scrolls inside a short screen", /\.field-update-modal \{\s*max-height: calc\(100dvh - 24px\);\s*overflow-y: auto/.test(css));
  check("reduced motion stops the note's pop", /prefers-reduced-motion: reduce\)\s*\{\s*\.creator-note\s*\{\s*animation: none/.test(css));
  check("the talk row is not hidden on phones", !/\.lobby-talk-row\s*\{[^}]*display:\s*none/.test(css));
}

console.log(failures ? `FAILED ${failures}, passed ${passed}` : `PASS  day report page: ${passed} checks`);
if (failures) process.exit(1);
