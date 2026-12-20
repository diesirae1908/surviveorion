// First guest save, end to end in the real client: a finished flight, the name form on its
// result, the signup, the score, and everything that can land late or go wrong in between.
// Runs in both result layouts against a small in-memory server, then once against the real
// server on loopback so the reply shapes here cannot drift from it.
//
// No layout here: the width of the Save button still needs a browser.
//
//   npx tsx scripts/test-guest-save.ts [part of a case name]

import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FakeStorage, Page, settle, type FakeElement } from "./lib/fake-page";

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

const DAY = "2026-12-19";
const NOON = Date.parse(`${DAY}T20:00:00Z`); // noon Pacific
const NEXT = "2026-12-20";
const LATE = Date.parse(`${NEXT}T07:59:20Z`); // 40 s before midnight Pacific
/** Patrol 1 flew on July 14, 2026. */
const number = (day: string): number => (Date.parse(day) - Date.parse("2026-07-14")) / 86_400_000 + 1;
const TAKEN = "that callsign is taken, pick another name";

type Reply = { status?: number; body?: unknown; lost?: boolean; cut?: boolean };
type Call = { path: string; body: any; pilot: string | null; limit: string | null };
type Handler = (call: Call) => Reply | Promise<Reply>;

/** The server's rules that matter to a save, in memory. */
class Server {
  calls: Call[] = [];
  sessions = new Map<string, string>();
  guests = new Map<string, string>();
  pilots = new Map<string, string>([["OrbitQA", "password1"], ["VegaQA", "password2"]]);
  filed: { pilot: string; score: number; token: unknown }[] = [];
  /** Next replies for a path, used up in order before the normal rules apply. */
  private next = new Map<string, Handler[]>();
  fairness = false;
  /** Challenge links on, with RivalQA's live run of 600 behind ?c=1234567. */
  rival = false;
  constructor(private layout: "current" | "original") {}

  on(path: string, ...h: Handler[]): void {
    this.next.set(path, [...(this.next.get(path) ?? []), ...h]);
  }
  /** Hold the next call to a path. The server has handled it; only its reply waits. */
  hold(path: string, then?: Handler): () => Promise<void> {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    this.on(path, async (c) => {
      const r = await (then ?? ((x) => this.rules(x)))(c);
      await gate;
      return r;
    });
    return async () => {
      open();
      await settle();
    };
  }
  to(path: string): Call[] {
    return this.calls.filter((c) => c.path === path);
  }
  session(pilot: string): string {
    const t = `t-${pilot}-${this.sessions.size}`;
    this.sessions.set(t, pilot);
    return t;
  }
  fetch = async (url: string, init: any = {}): Promise<Response> => {
    const u = new URL(url, "http://orion.test");
    const token = /^Bearer (.+)$/.exec(init.headers?.Authorization ?? "")?.[1];
    const call: Call = {
      path: u.pathname,
      body: init.body ? JSON.parse(init.body) : {},
      pilot: token ? (this.sessions.get(token) ?? null) : null,
      limit: u.searchParams.get("limit"),
    };
    this.calls.push(call);
    const r = await (this.next.get(call.path)?.shift() ?? ((c: Call) => this.rules(c)))(call);
    if (r.lost) throw new TypeError("network");
    return new Response(r.cut ? '{"tok' : JSON.stringify(r.body ?? {}), { status: r.status ?? 200 });
  };

  me(pilot: string) {
    const best = Math.max(0, ...this.filed.filter((f) => f.pilot === pilot).map((f) => f.score));
    const used = this.filed.filter((f) => f.pilot === pilot).length;
    return {
      user: { callsign: pilot, country: "CA" },
      guest: !this.pilots.has(pilot),
      hasPassword: this.pilots.has(pilot),
      joinedAt: 1,
      dailyToday: { date: DAY, used, filed: used, best },
    };
  }
  rules({ path, body, pilot }: Call): Reply {
    const flag = (params: object) => ({ kind: "client", versions: [{ id: 1, from: "2026-01-01", hash: "t", enabled: true, params }] });
    switch (path) {
      case "/api/config":
        return {
          body: {
            googleClientId: "test",
            features: {
              today: DAY,
              schema: 1,
              flags: {
                "ui.result": flag({ deathMoment: true, resultV2: this.layout === "current", freezeMs: 120, shareV2: true, stories: true }),
                "ui.hud": flag({ paceChip: true }), // reads the board in flight
                "ui.funnel": flag({ skipIntroGate: true, skipControlModalAfterFirst: true, skippableFirstFlight: true }),
                ...(this.fairness ? { "daily.fairness": flag({ rankedAttempts: 3, unrankedAfterCap: true, enforceForGold: true }) } : {}),
                ...(this.rival ? { "ui.challenge": flag({ mint: true, lobbyBanner: true, paceTarget: true, resultLine: true, challengeBack: true, ogMeta: true }) } : {}),
              },
            },
          },
        };
      case "/api/challenge/1234567":
        return { body: { active: true, status: "live", callsign: "RivalQA", score: 600, patrolDate: DAY, patrolNumber: number(DAY) } };
      case "/api/auth/guest": {
        const name = String(body.callsign);
        if (this.pilots.has(name)) return { status: 409, body: { error: "that callsign belongs to a registered pilot" } };
        const key = this.guests.get(name);
        if (key && key !== body.guestSecret) return { status: 409, body: { error: TAKEN } };
        const guestSecret = key ?? `key-${name}`;
        this.guests.set(name, guestSecret);
        const user = { callsign: name, country: "CA" };
        return { body: { token: this.session(name), user, existing: !!key, ...(key ? {} : { guestSecret }) } };
      }
      case "/api/auth/login":
        if (this.pilots.get(body.callsign) !== body.password) return { status: 401, body: { error: "wrong callsign or password" } };
        return { body: { token: this.session(body.callsign), user: { callsign: body.callsign, country: "CA" } } };
      case "/api/auth/google":
        this.pilots.set("GoogleQA", "");
        return { body: { token: this.session("GoogleQA"), user: { callsign: "GoogleQA", country: "CA" }, isNew: body.idToken === "new" } };
      case "/api/me":
        return pilot ? { body: this.me(pilot) } : { status: 401, body: { error: "not signed in" } };
      case "/api/leaderboard/daily":
        return { body: { date: DAY, entries: [{ callsign: "Ace", best: 9_000_000 }, { callsign: "Low", best: 1 }], me: null } };
      case "/api/scores":
        if (!pilot) return { status: 401, body: { error: "not signed in" } };
        if (body.timeSurvived < 3) return { status: 422, body: { error: "run too short" } };
        this.filed.push({ pilot, score: body.score, token: body.runToken });
        return { body: { best: body.score, filed: 1, dailyRank: 7, worldRank: 45, countryRank: null, newBadges: [] } };
      case "/api/run-token":
        return { body: { token: `run-${this.to("/api/run-token").length}` } };
      default:
        return { body: {} };
    }
  }
}

const NAME = ".guest-save-row input";
const LOBBY = ".daily-lobby, .lobby-v3";
const read = (f: FakeStorage, k: string) => f.getItem(`orion.${k}`);

/** One tab, with the steps a pilot takes. */
class Pilot {
  constructor(readonly page: Page, readonly server: Server) {}

  static async open(server: Server, storage = new FakeStorage(), now = NOON, at: { host?: string; search?: string } = {}): Promise<Pilot> {
    for (const [k, v] of Object.entries({
      "briefing.v1": DAY,
      firstFlightDone: "1",
      runCount: storage.getItem("orion.runCount") ?? "5",
      controls: JSON.stringify({ mode: "stick", tiltNeutral: null, tiltPromptSeen: true }),
    })) storage.setItem(`orion.${k}`, v);
    const page = await Page.open({ now, fetch: server.fetch, storage, ...at });
    await page.run(300);
    return new Pilot(page, server);
  }

  get hook(): any {
    return this.page.window.__orion;
  }
  get name(): FakeElement | null {
    return this.page.$(NAME);
  }
  get slot(): string {
    return this.page.text("#rank-line");
  }
  /** What the challenge button says, "" when there is none to see. */
  get challenge(): string {
    const b = this.page.$("#challenge-back-btn");
    return b && !b.hidden ? b.textContent : "";
  }
  /** Press Share on the result and return the text it copied. */
  async share(): Promise<string> {
    let text = "";
    this.page.window.navigator.clipboard = { writeText: async (t: string) => void (text = t) };
    this.page.$(".gameover-actions .share-btn")!.click();
    await settle();
    return text;
  }
  get flights(): number {
    return this.server.to("/api/run-token").length;
  }
  get day(): any {
    return JSON.parse(read(this.page.storage, "dailyAttempts") ?? "{}");
  }
  get onResult(): boolean {
    return this.hook.state === "gameover" && !!this.page.$(".gameover-screen");
  }

  async launch(): Promise<void> {
    if (this.onResult) this.page.tap(/^Fly again/i, ".gameover-actions");
    else this.page.$(".launch")!.click();
    await this.airborne();
  }
  async airborne(): Promise<void> {
    for (let i = 0; i < 60 && this.hook.state !== "playing"; i++) await this.page.run(100);
    if (this.hook.state !== "playing") throw new Error(`never took off: ${this.hook.state} ${this.page.text()}`);
  }
  /** End the flight in progress with these exact numbers, and wait for its result. */
  async crash(score: number, time = 42): Promise<void> {
    Object.assign(this.hook.world, { score, time, phase: "dead" });
    this.hook.step(0);
    if (this.hook.state === "playing") await this.page.run(100);
    for (let i = 0; i < 60 && !this.onResult; i++) await this.page.run(100);
    if (!this.onResult) throw new Error(`no result: ${this.hook.state}`);
  }
  async fly(score: number, time = 42): Promise<void> {
    await this.launch();
    await this.crash(score, time);
  }
  async saveAs(name: string): Promise<void> {
    this.page.type(this.name!, name);
    this.page.key("Enter");
    await settle();
  }
  async openSignIn(): Promise<void> {
    this.page.tap(/Already a pilot/, "#rank-line");
    await settle();
  }
  /** Send the login form without waiting for its reply. */
  submitLogin(callsign: string, password: string): void {
    const p = this.page;
    if (p.document.querySelectorAll("#ui input").length < 2) p.tap(/already|log ?in|sign in/i);
    const [c, w] = p.document.querySelectorAll("#ui input").filter((i) => i.type !== "checkbox");
    p.type(c!, callsign);
    p.type(w!, password);
    const go = p.document.querySelectorAll("#ui button").filter((b) => /^(log ?in|sign in|enter|launch)/i.test(b.textContent.trim())).at(-1);
    if (!go) throw new Error(`no login button in: ${p.text()}`);
    go.click();
  }
  back(): void {
    this.page.$("#ui [aria-label=Back]")!.click();
  }
  /** Google's own button, and the credential its callback brings. */
  google(): (idToken: string) => void {
    let reply!: (r: { credential: string }) => void;
    this.page.window.google = { accounts: { id: { initialize: (o: any) => (reply = o.callback), renderButton() {} } } };
    return (credential) => reply({ credential });
  }
  base(): void {
    this.page.tap(/base|main menu/i, ".gameover-actions");
  }
  get live(): boolean {
    const save = this.page.$(".guest-save-row button");
    return !!this.name && !this.name.readOnly && !save?.hasAttribute("aria-disabled") && this.page.button(/Already a pilot/, "#rank-line")?.disabled === false;
  }
}

type Open = (storage?: FakeStorage, now?: number, at?: { host?: string; search?: string }) => Promise<Pilot>;
type Case = (s: Server, open: Open) => Promise<void>;
const cases: Record<string, Case> = {
  // --- 1. the form and its requests ---
  async "save once, focus kept, numbers frozen"(s, open) {
    const p = await open();
    await p.fly(1234, 42.5);
    check("form is up", p.live, p.slot);
    check("nothing filed before a name", s.to("/api/scores").length === 0);
    check("anonymous log sent once", s.to("/api/runs").length === 1);
    const field = p.name!;
    const signup = s.hold("/api/auth/guest");
    const score = s.hold("/api/scores");
    p.page.type(field, "NovaTest");
    p.page.key("Enter", 3);
    p.page.key("Enter");
    p.page.$(".guest-save-row button")!.click();
    await settle();
    check("one signup for repeated Enter and clicks", s.to("/api/auth/guest").length === 1);
    check("focus stays in the same field", p.page.document.activeElement === field && field.isConnected);
    check("name readable but fixed", field.value === "NovaTest" && field.readOnly && !field.disabled);
    await signup();
    check("same field through the second request", p.page.document.activeElement === field && field.readOnly);
    check("still one score request", s.to("/api/scores").length === 1);
    await score();
    const sent = s.to("/api/scores")[0]!;
    check("filed by the new pilot", sent.pilot === "NovaTest");
    check("with this flight's numbers", sent.body.score === 1234 && sent.body.timeSurvived === 42.5 && sent.body.runToken === "run-1" && sent.body.dailyDate === DAY && sent.body.runIndex === 5, sent.body);
    check("rank painted", /NovaTest/i.test(p.slot) && /7/.test(p.slot), p.slot);
    check("rank on the local day", p.day.best?.rank === 7 && p.day.best?.score === 1234, p.day);
    check("focus lands on the rank", p.page.document.activeElement.id === "rank-line");
    check("no second log", s.to("/api/runs").length === 1);
  },
  async "taken name gives the form back"(s, open) {
    s.guests.set("Nova", "someone-else");
    const p = await open();
    await p.fly(500);
    await p.saveAs("Nova");
    check("reason shown", p.slot.includes(TAKEN), p.slot);
    check("form and sign-in usable again", p.live);
    check("focus still in the field", p.page.document.activeElement === p.name);
    check("no session, no key, no score", !read(p.page.storage, "session") && !read(p.page.storage, "guestSecret") && !s.to("/api/scores").length);
    p.page.keydown("Enter", true);
    await settle();
    check("a key still held does not resubmit it", s.to("/api/auth/guest").length === 1);
    await p.saveAs("NovaTwo");
    check("another name saves", s.filed[0]?.pilot === "NovaTwo" && s.filed.length === 1);
  },
  async "form does not wait for the board"(s, open) {
    const board = [1, 2, 3, 4, 5].map(() => s.hold("/api/leaderboard/daily"));
    const p = await open();
    await p.fly(500);
    check("form up while the board is out", p.live);
    check("no projected place yet", !p.page.$(".rank-provisional"));
    const field = p.name!;
    p.page.type(field, "Nov");
    for (const b of board) await b();
    check("late board adds the place", /#2 of 3/.test(p.page.text(".rank-provisional")), p.slot);
    check("same field, same text, same focus", p.name === field && field.value === "Nov" && p.page.document.activeElement === field);
  },
  async "failed or wrong board"(s, open) {
    const lost: Handler = () => ({ lost: true });
    const lobby = s.hold("/api/leaderboard/daily");
    const p = await open();
    await p.launch(); // an offline lobby does not launch, so the board is lost from here on
    s.on("/api/leaderboard/daily", lost, lost, lost, lost);
    await p.crash(500);
    check("form up after a lost board", p.live, p.slot);
    await p.saveAs("NovaTest");
    check("and it saves", s.filed.length === 1 && /NovaTest/i.test(p.slot), p.slot);
    await lobby();
  },
  async "late board leaves another result alone"(s, open) {
    const p = await open();
    const board = [1, 2, 3, 4, 5].map(() => s.hold("/api/leaderboard/daily"));
    await p.fly(500);
    const signup = s.hold("/api/auth/guest");
    await p.saveAs("NovaTest");
    await signup();
    const before = p.slot;
    for (const b of board) await b();
    check("no projected place over a rank", p.slot === before && !p.page.$(".rank-provisional"), p.slot);
  },
  async "three seconds is compared exactly"(s, open) {
    const p = await open();
    await p.launch();
    let t = 0;
    for (let i = 0; i < 180; i++) t += 1 / 60;
    check("180 ticks stay under three", t < 3, t);
    await p.crash(90, t);
    check("no name asked for a flight the server refuses", !p.name && p.slot === "", p.slot);
    await p.launch();
    await p.crash(90, 3);
    check("three exactly may be saved", p.live, p.slot);
    await p.saveAs("NovaTest");
    check("and the server takes it", s.filed.length === 1);
  },
  async "preview and practice stay out"(s, open) {
    const p = await open(undefined, NOON, { host: "localhost", search: "?flags=overdrive:on" });
    await p.fly(500);
    check("preview: no form, no score, no log", !p.name && !s.to("/api/scores").length && !s.to("/api/runs").length, p.slot);

    s.fairness = true;
    const storage = new FakeStorage();
    storage.setItem("orion.dailyAttempts", JSON.stringify({ date: DAY, used: 3, best: null }));
    const q = await open(storage);
    q.page.tap(/unranked/i);
    await q.airborne();
    await q.crash(500);
    check("practice: no form and no score, logged as unranked", !q.name && !s.to("/api/scores").length && s.to("/api/runs").length === 1 && s.to("/api/runs")[0]!.body.ranked === false, q.slot);
  },

  // --- 2. keys ---
  async "keys on Save never launch"(s, open) {
    for (const code of ["Enter", "Space"] as const) {
      const p = await open(new FakeStorage());
      await p.fly(500);
      const flights = p.flights;
      const used = p.day.used;
      const signup = s.hold("/api/auth/guest");
      const score = s.hold("/api/scores");
      p.page.type(p.name!, `Key${code}`);
      const save = p.page.$(".guest-save-row button")!;
      save.focus();
      p.page.key(code, 5);
      await p.page.run(400);
      check(`${code}: saving, focus still on Save`, /Saving/.test(save.textContent) && p.page.document.activeElement === save);
      p.page.key(code, 5);
      await signup();
      p.page.key(code, 5);
      await score();
      p.page.key(code, 5);
      await p.page.run(2000);
      check(`${code}: rank up, no flight, no attempt spent`, p.onResult && p.flights === flights && p.day.used === used, p.hook.state);
      check(`${code}: one signup, one score`, s.to("/api/auth/guest").filter((c) => c.body.callsign === `Key${code}`).length === 1 && s.filed.filter((f) => f.pilot === `Key${code}`).length === 1);
      p.page.document.activeElement.blur();
      p.page.key("Space");
      await p.airborne();
      check(`${code}: Space still flies again once focus leaves`, p.flights === flights + 1);
    }
  },
  async "keys on the sign-in screen never launch"(s, open) {
    const p = await open();
    await p.fly(500);
    await p.openSignIn();
    p.page.document.activeElement.blur();
    p.page.key("Space", 2);
    p.page.key("Enter", 2);
    await p.page.run(1500);
    check("still on the result", p.hook.state === "gameover" && p.flights === 1, p.hook.state);
  },

  async "keys on other buttons only press them"(s, open) {
    const p = await open();
    await p.fly(500);
    p.page.button(/Send feedback/)!.focus();
    p.page.key("Enter");
    await p.page.run(1500);
    check("Enter opens feedback, no flight", p.flights === 1 && p.hook.state === "gameover" && !!p.page.$("#ui textarea"), p.page.text());
  },

  // --- 3. several flights ---
  async "fly again during signup"(s, open) {
    const p = await open();
    await p.fly(1000, 40);
    const signup = s.hold("/api/auth/guest");
    const score = s.hold("/api/scores");
    await p.saveAs("NovaTest");
    await p.launch();
    await p.crash(3000, 50);
    check("second result shows the claim, held", p.name?.value === "NovaTest" && !p.live, p.slot);
    p.page.$(".guest-save-row button")!.click();
    p.page.$(".guest-save-row button")!.click();
    p.page.button(/Already a pilot/)!.click();
    await settle();
    check("no second signup or sign-in meanwhile", s.to("/api/auth/guest").length === 1 && p.onResult && !!p.name);
    await signup();
    check("first flight goes out for its pilot", s.to("/api/scores")[0]?.body.score === 1000);
    check("second asks before saving", /Save this score as NovaTest\?/.test(p.slot), p.slot);
    await score();
    check("first rank does not paint the second result", /Save this score as NovaTest\?/.test(p.slot), p.slot);
    check("nor rank the better local flight", p.day.best.score === 3000 && p.day.best.rank == null, p.day);
    const save = p.page.button(/Save score/, "#rank-line")!;
    save.click();
    save.click();
    await settle();
    check("second saved once, with its own numbers", s.filed.length === 2 && s.filed[1]!.score === 3000 && s.filed[1]!.token === "run-2", s.filed);
    check("and ranked", p.day.best.rank === 7 && /NovaTest/i.test(p.slot), p.slot);
    await p.fly(200, 10);
    check("a flight started signed in files itself", s.filed.length === 3 && s.filed[2]!.score === 200);
  },
  async "refused signup under a later result"(s, open) {
    const p = await open();
    await p.fly(1000);
    const signup = s.hold("/api/auth/guest", () => ({ status: 409, body: { error: TAKEN } }));
    await p.saveAs("NovaTest");
    await p.launch();
    await p.crash(2000);
    await signup();
    check("form back on the result that is up", p.live, p.slot);
    await p.saveAs("NovaTwo");
    check("it saves its own flight", s.filed.length === 1 && s.filed[0]!.score === 2000);
  },
  async "reply lands mid-flight"(s, open) {
    const p = await open();
    await p.fly(1000);
    const score = s.hold("/api/scores");
    await p.saveAs("NovaTest");
    await p.launch();
    await p.page.run(800);
    await score();
    check("flight goes on", p.hook.state === "playing" && !p.page.$("#rank-line"));
    check("the saved flight got its rank", p.day.best.rank === 7);
  },
  async "day turns over before the name"(s, open) {
    const p = await open(undefined, Date.parse("2026-12-20T07:58:00Z"));
    await p.fly(1000);
    await p.page.run(150_000);
    await p.saveAs("NovaTest");
    check("says the patrol closed", /Dec 19 patrol has closed/.test(p.slot), p.slot);
    check("no account and no score for it", !s.to("/api/auth/guest").length && !s.to("/api/scores").length);
  },
  async "day turns over during signup"(s, open) {
    const p = await open(undefined, Date.parse("2026-12-20T07:58:00Z"));
    await p.fly(1000);
    const signup = s.hold("/api/auth/guest");
    s.on("/api/scores", () => ({ status: 403, body: { error: "past patrols need Gold Patrol", code: "PREMIUM_REQUIRED" } }));
    await p.saveAs("NovaTest");
    await p.page.run(150_000);
    await signup();
    check("sent for the day it was flown", s.to("/api/scores")[0]?.body.dailyDate === DAY);
    check("and reported closed", /Dec 19 patrol has closed/.test(p.slot), p.slot);
    check("new day untouched", p.day.date !== "2026-12-20" || !p.day.best);
  },
  async "another tab signs in before retry"(s, open) {
    for (const owner of ["orbitqa", undefined]) {
      s.filed = [];
      s.guests.clear();
      const storage = new FakeStorage();
      const a = await open(storage);
      await a.fly(1000);
      s.on("/api/scores", () => ({ status: 429, body: { error: "too many submissions" } }));
      await a.saveAs("NovaTest");
      check("retry offered", !!a.page.button(/^Retry$/, "#rank-line"), a.slot);
      const day = { date: DAY, used: 2, best: { score: 50, time: 9, maxMultiplier: 1, rank: 3, attempt: 1 }, owner };
      storage.setItem("orion.session", s.session("OrbitQA"));
      storage.setItem("orion.dailyAttempts", JSON.stringify(day));
      a.page.tap(/^Retry$/, "#rank-line");
      await settle();
      check("score goes to the pilot who flew it", s.filed.length === 1 && s.filed[0]!.pilot === "NovaTest");
      check("the other pilot's day is untouched", JSON.stringify(a.day) === JSON.stringify(day), a.day);
    }
  },

  // --- 4. signup replies ---
  async "unreadable signup replies"(s, open) {
    const user = { callsign: "NovaTest", country: "CA" };
    const bad: [string, Reply][] = [
      ["cut", { cut: true }],
      ["null", { body: null }],
      ["no token", { body: { user, existing: false, guestSecret: "k" } }],
      ["no pilot", { body: { token: "t", existing: false, guestSecret: "k" } }],
      ["new without a key", { body: { token: "t", user, existing: false } }],
      ["lost", { lost: true }],
      ["500", { status: 500, body: {} }],
    ];
    for (const [label, reply] of bad) {
      const p = await open(new FakeStorage());
      await p.fly(1000);
      s.on("/api/auth/guest", () => (reply.body === null ? { body: "null" as unknown } : reply));
      await p.saveAs("NovaTest");
      check(`${label}: form back with a reason`, p.live && !!p.page.text("#rank-line .form-error"), p.slot);
      check(`${label}: no score sent, storage clean`, !s.to("/api/scores").length && !read(p.page.storage, "session") && !read(p.page.storage, "guestSecret"));
    }
  },
  async "returning guest keeps its key"(s, open) {
    const storage = new FakeStorage();
    s.guests.set("NovaTest", "old-key");
    storage.setItem("orion.guestSecret", "old-key");
    const p = await open(storage);
    await p.fly(1000);
    await p.saveAs("NovaTest");
    check("saved without a new key", s.filed.length === 1 && read(storage, "guestSecret") === "old-key");
    check("welcome note", /Welcome back/.test(p.slot), p.slot);
  },
  async "base during signup"(s, open) {
    const p = await open();
    await p.fly(1000);
    const signup = s.hold("/api/auth/guest");
    await p.saveAs("NovaTest");
    p.base();
    await p.page.run(500);
    await signup();
    await p.page.run(500);
    check("late pilot not adopted, nothing sent", !read(p.page.storage, "session") && !s.to("/api/scores").length);
    check("the only key to the name is kept", read(p.page.storage, "guestSecret") === "key-NovaTest");
    check("still at base", p.hook.state === "menu" && !p.page.$("#rank-line"));
    await p.fly(2000);
    check("the next result has a live form", p.live, p.slot);
    await p.saveAs("NovaTest");
    check("and that name still works", s.filed.length === 1 && s.filed[0]!.score === 2000);
  },
  async "device changes hands during signup"(s, open) {
    const storage = new FakeStorage();
    const p = await open(storage);
    await p.fly(1000);
    const signup = s.hold("/api/auth/guest");
    await p.saveAs("NovaTest");
    storage.setItem("orion.session", "other-tab");
    storage.setItem("orion.guestSecret", "newer-key");
    await signup();
    check("other session and key untouched", read(storage, "session") === "other-tab" && read(storage, "guestSecret") === "newer-key");
    check("no score under anyone", !s.to("/api/scores").length);
    check("form usable", p.live, p.slot);
  },

  // --- 5. sign-in from the result ---
  async "sign in files once"(s, open) {
    const p = await open();
    await p.fly(1000);
    await p.openSignIn();
    p.submitLogin("OrbitQA", "password1");
    await settle();
    check("filed once for that pilot", s.filed.length === 1 && s.filed[0]!.pilot === "OrbitQA" && s.filed[0]!.score === 1000, s.filed);
    check("result back with its rank", p.onResult && /OrbitQA/i.test(p.slot), p.slot);
    check("logged once", s.to("/api/runs").length === 1);
  },
  async "back keeps the unsaved result"(s, open) {
    const p = await open();
    await p.fly(1000);
    const day = JSON.stringify(p.day);
    const runs = read(p.page.storage, "runCount");
    p.page.type(p.name!, "Nova");
    await p.openSignIn();
    const login = s.hold("/api/auth/login");
    p.submitLogin("OrbitQA", "password1");
    p.back();
    await p.page.run(300);
    check("result and typed name restored", p.onResult && p.name?.value === "Nova", p.page.text());
    check("nothing replayed", s.to("/api/runs").length === 1 && JSON.stringify(p.day) === day && read(p.page.storage, "runCount") === runs);
    await login();
    check("late login waits for an explicit save", !s.to("/api/scores").length && /Save this score as OrbitQA\?/.test(p.slot), p.slot);
    p.page.tap(/Save score/, "#rank-line");
    await settle();
    check("then files once", s.filed.length === 1 && s.filed[0]!.pilot === "OrbitQA");
  },
  async "late login during the next flight"(s, open) {
    const p = await open();
    await p.fly(1000);
    await p.openSignIn();
    const login = s.hold("/api/auth/login");
    p.submitLogin("OrbitQA", "password1");
    p.back();
    await p.page.run(300);
    await p.launch();
    await p.page.run(3500);
    if (p.hook.state !== "playing") throw new Error("crashed before the reply");
    const before = p.page.text();
    await login();
    check("more than three seconds in, flight and screen untouched", p.hook.state === "playing" && p.page.text() === before, p.page.text());
    check("nothing sent", !s.to("/api/scores").length);
    await p.crash(2000);
    check("that flight began as a guest: it asks", /Save this score as OrbitQA\?/.test(p.slot), p.slot);
  },

  async "google and its country step"(s, open) {
    const p = await open(new FakeStorage());
    const sign = p.google();
    await p.fly(1000);
    await p.openSignIn();
    sign("new");
    await settle();
    check("new pilot is asked for a country first", /WHERE DO YOU FLY FROM/.test(p.page.text()) && !s.filed.length, p.page.text());
    const country = s.hold("/api/me");
    p.page.tap(/^Confirm$/);
    p.page.tap(/^Skip$/);
    await settle();
    const slot = p.slot;
    check("filed once on the way back", s.filed.length === 1 && s.filed[0]!.pilot === "GoogleQA", slot);
    await country();
    check("late country reply changes nothing", s.filed.length === 1 && p.slot === slot && p.onResult, p.slot);

    for (const kind of ["new", "old"]) {
      const filed = s.filed.length;
      const q = await open(new FakeStorage());
      const late = q.google();
      await q.fly(1000);
      await q.openSignIn();
      const reply = s.hold("/api/auth/google");
      late(kind);
      q.back();
      await q.page.run(300);
      await q.launch();
      await q.page.run(3500);
      if (q.hook.state !== "playing") throw new Error("crashed before the reply");
      await reply();
      check(`${kind}: late Google reply leaves the flight alone`, q.hook.state === "playing" && !/WHERE DO YOU/.test(q.page.text()) && s.filed.length === filed, q.page.text());
    }
  },

  // --- 6. score failures ---
  async "only the minute limit is retried"(s, open) {
    const busy: Handler = () => ({ status: 429, body: { error: "too many submissions" } });
    const p = await open();
    await p.fly(1000);
    s.on("/api/scores", busy, busy);
    await p.saveAs("NovaTest");
    check("says it is not saved", /not saved yet/i.test(p.slot), p.slot);
    const flights = p.flights;
    const retry = p.page.button(/^Retry$/, "#rank-line")!;
    retry.focus();
    p.page.key("Enter", 4);
    retry.click();
    await settle();
    check("double retry is one request, no signup, no flight", s.to("/api/scores").length === 2 && s.to("/api/auth/guest").length === 1 && p.flights === flights);
    p.page.tap(/^Retry$/, "#rank-line");
    await settle();
    check("then saved once", s.filed.length === 1 && /NovaTest/i.test(p.slot));
  },
  async "final and uncertain failures"(s, open) {
    const table: [string, Reply, RegExp][] = [
      ["daily cap", { status: 429, body: { error: "daily attempt limit reached, next patrol at midnight Pacific" } }, /Score not saved\. Daily attempt limit/],
      ["used token", { status: 422, body: { error: "run token already used" } }, /couldn't confirm/],
      ["500", { status: 500, body: { error: "boom" } }, /couldn't confirm/],
      ["bare 429", { status: 429, body: {} }, /couldn't confirm/],
      ["cut success", { cut: true }, /couldn't confirm/],
      ["lost", { lost: true }, /couldn't confirm/],
    ];
    for (const [label, reply, text] of table) {
      s.calls = [];
      const p = await open(new FakeStorage());
      await p.fly(1000);
      s.on("/api/scores", () => reply);
      await p.saveAs(`Pilot ${label}`.slice(0, 20));
      check(`${label}: honest message, no retry, no form`, text.test(p.slot) && !p.page.button(/Retry|Save/, "#rank-line") && !p.name, p.slot);
      check(`${label}: one request, no rank`, s.to("/api/scores").length === 1 && p.day.best.rank == null);
    }
  },
  async "offline before sending can be retried"(s, open) {
    const p = await open();
    await p.fly(1000);
    const signup = s.hold("/api/auth/guest");
    await p.saveAs("NovaTest");
    p.page.window.navigator.onLine = false;
    await signup();
    check("nothing left the device", !s.to("/api/scores").length && !!p.page.button(/^Retry$/, "#rank-line"), p.slot);
    p.page.window.navigator.onLine = true;
    p.page.tap(/^Retry$/, "#rank-line");
    await settle();
    check("saved on retry", s.filed.length === 1);
  },
  async "retry refuses another pilot"(s, open) {
    const p = await open();
    await p.fly(1000);
    // a login sent before Back lands after the guest's score was turned away
    await p.openSignIn();
    const login = s.hold("/api/auth/login");
    p.submitLogin("OrbitQA", "password1");
    p.back();
    await p.page.run(300);
    s.on("/api/scores", () => ({ status: 429, body: { error: "too many submissions" } }));
    await p.saveAs("NovaTest");
    await login();
    p.page.tap(/^Retry$/, "#rank-line");
    await settle();
    check("not sent under the other pilot", s.to("/api/scores").length === 1 && /signed-in pilot changed/.test(p.slot), p.slot);
    check("and no new signup", s.to("/api/auth/guest").length === 1);
  },
  async "lost board does not stop automatic filing"(s, open) {
    const storage = new FakeStorage();
    storage.setItem("orion.session", s.session("OrbitQA"));
    const p = await open(storage);
    s.on("/api/leaderboard/daily", () => ({ lost: true }));
    await p.launch();
    const reads = s.to("/api/leaderboard/daily").length;
    await p.crash(1000);
    check("a board was read in flight", reads === 2, reads);
    check("flight filed", s.filed.length === 1, p.slot);
  },
  async "signed-in flight keeps automatic filing"(s, open) {
    const storage = new FakeStorage();
    storage.setItem("orion.session", s.session("OrbitQA"));
    const p = await open(storage);
    s.on("/api/scores", () => ({ status: 500, body: {} }));
    await p.fly(1000);
    check("failure offers retry as before", /Couldn't reach the leaderboard/.test(p.slot) && !!p.page.button(/^Retry$/, "#rank-line"), p.slot);
    const retry = p.page.button(/^Retry$/, "#rank-line")!;
    retry.click();
    retry.click();
    await settle();
    check("retry files it once", s.filed.length === 1 && /OrbitQA/i.test(p.slot), p.slot);
    check("never logged as a guest", !s.to("/api/runs").length);
  },

  // --- 7. midnight Pacific ---
  async "signed-in retry after midnight"(s, open) {
    const storage = new FakeStorage();
    storage.setItem("orion.session", s.session("OrbitQA"));
    const p = await open(storage, LATE);
    s.on("/api/scores", () => ({ status: 500, body: {} }));
    await p.fly(1000);
    check("first send failed on the launch day", p.day.date === DAY && !!p.page.button(/^Retry$/, "#rank-line"), p.slot);
    p.page.now += 60_000;
    p.page.tap(/^Retry$/, "#rank-line");
    await settle();
    check("request unchanged, still undated", s.filed.length === 1 && !("dailyDate" in s.to("/api/scores")[1]!.body));
    check("ranked as today's", /#7/.test(p.slot) && !/Dec 19/.test(p.slot), p.slot);
    check("on the new day's record", p.day.date === NEXT && p.day.best?.score === 1000 && p.day.best?.rank === 7, p.day);
    const text = await p.share();
    check("shared as the new patrol, with its rank", text.includes(`Patrol #${number(NEXT)}\n`) && text.includes("#7 today"), text);
  },
  async "reply after midnight to an earlier send"(s, open) {
    s.rival = true;
    const storage = new FakeStorage();
    storage.setItem("orion.session", s.session("OrbitQA"));
    const p = await open(storage, LATE, { search: "?c=1234567" });
    const score = s.hold("/api/scores");
    await p.fly(1000);
    check("send-back offered", /Challenge RivalQA back/.test(p.challenge), p.challenge);
    p.page.now += 60_000;
    await score();
    check("ranked on the day it was sent", /Dec 19 board/.test(p.slot), p.slot);
    check("new day's record untouched", p.day.date !== NEXT || !p.day.best, p.day);
    check("no send-back for a closed patrol", !p.challenge, p.challenge);
    const text = await p.share();
    check("shared as the patrol it is on, without a rank for today", text.includes(`Patrol #${number(DAY)}\n`) && !/today/.test(text), text);
  },
  async "guest flight that ends after its patrol"(s, open) {
    const p = await open(undefined, LATE);
    await p.launch();
    p.page.now += 60_000;
    await p.crash(3000);
    check("reported closed", /Dec 19 patrol has closed/.test(p.slot) && !p.name, p.slot);
    check("not on the new day's record", p.day.date !== NEXT || !p.day.best, p.day);
    const text = await p.share();
    check("shared as the patrol it flew", text.includes(`Patrol #${number(DAY)}\n`) && text.includes("attempt 1/"), text);
    await p.fly(1000);
    await p.saveAs("NovaTest");
    check("the next flight gets its own record and rank", p.day.best?.score === 1000 && p.day.best?.rank === 7 && s.to("/api/scores")[0]?.body.dailyDate === NEXT, p.day);
  },

  // --- 8. the challenge button ---
  async "challenge button follows the form"(s, open) {
    s.rival = true;
    s.guests.set("Nova", "someone-else");
    const p = await open(undefined, NOON, { search: "?c=1234567" });
    await p.fly(1000);
    const ask = (): FakeElement => p.page.button(/Name your callsign/, ".gameover-actions")!;
    ask().click();
    check("opens the name field", p.page.document.activeElement === p.name);
    const signup = s.hold("/api/auth/guest");
    await p.saveAs("Nova");
    check("held while the name is out", ask().disabled);
    await signup();
    check("offered again with the form", p.live && !ask().disabled, p.challenge);
    const score = s.hold("/api/scores");
    await p.saveAs("NovaTwo");
    check("held while the score is out", ask().disabled);
    await score();
    await p.page.run(100);
    check("send-back once saved", /Challenge RivalQA back/.test(p.challenge) && !p.page.$("#challenge-back-btn")!.disabled, p.challenge);
  },
  async "no name asked without a form"(s, open) {
    s.rival = true;
    const p = await open(undefined, NOON, { search: "?c=1234567" });
    await p.fly(1000);
    await p.openSignIn();
    const login = s.hold("/api/auth/login");
    p.submitLogin("OrbitQA", "password1");
    p.back();
    await p.page.run(300);
    check("back with the form: offered", /Name your callsign/.test(p.challenge), p.challenge);
    const button = p.page.$("#challenge-back-btn")!;
    button.focus();
    await login();
    check("asking to save as a pilot: hidden", /Save this score as OrbitQA\?/.test(p.slot) && !p.challenge, p.challenge);
    const flights = p.flights;
    p.page.key("Space");
    await p.page.run(1500);
    p.page.key("Space");
    await p.page.run(1500);
    check("keys that were on it do not fly over the unsaved score", p.onResult && p.flights === flights, p.hook.state);
    s.on("/api/scores", () => ({ status: 429, body: { error: "too many submissions" } }));
    p.page.tap(/Save score/, "#rank-line");
    await settle();
    check("not saved yet: hidden", /not saved yet/.test(p.slot) && !p.challenge, p.challenge);
    p.page.tap(/^Retry$/, "#rank-line");
    await settle();
    await p.page.run(100);
    check("send-back once saved", s.filed.length === 1 && /Challenge RivalQA back/.test(p.challenge), p.challenge);
  },

  // --- 9. flying again from the keyboard ---
  async "space flies from a settled rank, nothing sooner"(s, open) {
    const p = await open();
    await p.fly(1000);
    const flights = p.flights;
    s.on("/api/scores", () => ({ status: 429, body: { error: "too many submissions" } }));
    await p.saveAs("NovaTest");
    await p.page.run(1500);
    check("focus is on the rank slot, Retry is up", p.page.document.activeElement.id === "rank-line" && !!p.page.button(/^Retry$/));
    p.page.key("Space");
    await p.page.run(1500);
    check("Space does not leave a score that can still be saved", p.onResult && p.flights === flights, p.hook.state);
    p.page.button(/^Retry$/, "#rank-line")!.focus();
    p.page.key("Enter");
    await settle();
    p.page.key("Space");
    p.page.keydown("Space", true);
    await p.page.run(1500);
    p.page.keydown("Space", true);
    p.page.key("Enter");
    await p.page.run(1500);
    check("nor a key right behind the rank, a held one, or Enter", s.filed.length === 1 && p.onResult && p.flights === flights, p.hook.state);
    check("focus still on the rank", p.page.document.activeElement.id === "rank-line");
    p.page.key("Space");
    await p.airborne();
    check("a new Space flies, once", p.flights === flights + 1 && p.day.used === 2, p.day);
  },
  async "direct login shows the save, and its keys do not fly"(s, open) {
    s.rival = true;
    const p = await open(undefined, NOON, { search: "?c=1234567" });
    await p.fly(1000);
    const flights = p.flights;
    await p.openSignIn();
    const score = s.hold("/api/scores");
    p.submitLogin("OrbitQA", "password1");
    await settle();
    check("scoring, nothing to press", p.slot === "Scoring…" && !p.page.$("#rank-line button"), p.slot);
    check("send-back waits", p.page.$("#challenge-back-btn")!.disabled);
    p.page.key("Enter");
    p.page.key("Space");
    await p.page.run(1500);
    check("a second Enter from the login stays on the result", p.onResult && p.flights === flights, p.hook.state);
    await score();
    await p.page.run(100);
    check("ranked, sent once", s.to("/api/scores").length === 1 && /OrbitQA/i.test(p.slot), p.slot);
    check("send-back ready", /Challenge RivalQA back/.test(p.challenge) && !p.page.$("#challenge-back-btn")!.disabled, p.challenge);
  },

  // --- 10. an older guest without a key ---
  async "first key of an older guest"(s, open) {
    for (const held of [null, "other-key"]) {
      const storage = new FakeStorage();
      storage.setItem("orion.session", s.session("PriorQA"));
      const repair = s.hold("/api/auth/guest", () => ({
        body: { existing: true, user: { callsign: "PriorQA", country: "CA" }, token: s.session("PriorQA"), guestSecret: "first-key" },
      }));
      await open(storage);
      storage.setItem("orion.session", "other-tab");
      if (held) storage.setItem("orion.guestSecret", held);
      await repair();
      check(`${held ?? "empty slot"}: newer session kept`, read(storage, "session") === "other-tab");
      check(`${held ?? "empty slot"}: key only into an empty slot`, read(storage, "guestSecret") === (held ?? "first-key"), read(storage, "guestSecret"));
    }
  },
};

async function run(label: string, fn: () => Promise<void>): Promise<void> {
  where = label;
  const before = failures;
  try {
    await fn();
  } catch (e) {
    check("ran to the end", false, e instanceof Error ? (e.stack ?? e.message).split("\n").slice(0, 6).join("\n") : String(e));
  }
  console.log(`${failures === before ? "ok  " : "FAIL"}  ${label}`);
}

for (const layout of ["current", "original"] as const) {
  for (const [label, body] of Object.entries(cases)) {
    if (only && !label.includes(only)) continue;
    const server = new Server(layout);
    await run(`${layout}: ${label}`, () => body(server, (...a) => Pilot.open(server, ...a)));
  }
}

/** The same first save against server/index.mjs, so the replies above match what it really sends. */
async function realServer(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "orion-guest-save-"));
  const port = await new Promise<number>((res, rej) => {
    const probe = createServer().once("error", rej);
    probe.listen(0, "127.0.0.1", () => {
      const { port: free } = probe.address() as { port: number };
      probe.close(() => res(free));
    });
  });
  const child = spawn(process.execPath, [fileURLToPath(new URL("../server/index.mjs", import.meta.url))], {
    env: { PATH: process.env.PATH, ORION_DB: join(dir, "orion.db"), PORT: String(port), ORION_SERVE_DIST: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    await new Promise<void>((res, rej) => {
      let out = "";
      const stop = setTimeout(() => rej(new Error(`server did not start: ${out}`)), 10_000);
      const on = (c: Buffer): void => {
        out += c;
        if (out.includes("Orion server on")) (clearTimeout(stop), res());
      };
      child.stdout.on("data", on);
      child.stderr.on("data", on);
    });
    const server = new Server("current");
    const status: string[] = [];
    let waiting = 0;
    const real = ["/api/auth/guest", "/api/scores", "/api/me", "/api/leaderboard/daily"];
    const local = server.fetch;
    server.fetch = async (url, init) => {
      const path = new URL(url, "http://orion.test").pathname;
      if (!real.includes(path)) return local(url, init);
      waiting++;
      try {
        const r = await fetch(`http://127.0.0.1:${port}${url}`, init);
        const body = await r.text();
        if (path !== "/api/leaderboard/daily") status.push(`${path} ${r.status}`);
        return new Response(body, { status: r.status });
      } finally {
        waiting--;
      }
    };
    const quiet = async (): Promise<void> => {
      for (let i = 0; i < 400; i++) {
        await settle();
        if (!waiting) {
          await settle();
          if (!waiting) return;
        }
        await new Promise((r) => setTimeout(r, 5));
      }
      throw new Error("real server never went quiet");
    };
    const storage = new FakeStorage();
    const p = await Pilot.open(server, storage, Date.now());
    await quiet();
    await p.fly(400, 42);
    await quiet();
    check("form up", p.live, p.slot);
    await p.saveAs("LoopbackQA");
    await quiet();
    check("new guest accepted with a key", !!read(storage, "guestSecret") && !!read(storage, "session"), status);
    check("score accepted and ranked", status.includes("/api/scores 200") && /LoopbackQA/i.test(p.slot), [status, p.slot]);

    const key = read(storage, "guestSecret")!;
    const back = new FakeStorage();
    back.setItem("orion.guestSecret", key);
    const again = await Pilot.open(server, back, Date.now());
    await again.fly(500, 42);
    await quiet();
    await again.saveAs("LoopbackQA");
    await quiet();
    check("returning guest accepted, key unchanged", /Welcome back/.test(again.slot) && read(back, "guestSecret") === key, again.slot);

    const other = await Pilot.open(server, new FakeStorage(), Date.now());
    await other.fly(500, 42);
    await quiet();
    await other.saveAs("LoopbackQA");
    await quiet();
    check("someone else's name refused, form back", other.live && other.slot.includes(TAKEN), other.slot);
  } finally {
    const gone = new Promise((r) => child.once("exit", r));
    child.kill();
    await gone;
    rmSync(dir, { recursive: true, force: true });
  }
}
if (!only || "real server".includes(only)) await run("real server", realServer);

// The one rule a fake page cannot show: the result's full-width buttons must not squeeze the name.
where = "style";
const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
check("Save is sized to its label in the guest row", /\.gameover-actions \.guest-save-row button\s*\{\s*width:\s*auto;/.test(css));

console.log(`\n${passed} checks passed${failures ? `, ${failures} FAILED` : ""}`);
process.exit(failures ? 1 : 0);
