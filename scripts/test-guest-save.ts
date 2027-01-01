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
const CAPPED = "daily attempt limit reached, next patrol at midnight Pacific";
/**
 * What a result says for the cap: QA's approved words (release-save-decisions.md, One sender). The Web parent showed
 * "Score not saved. Daily attempt limit reached, ..." from the server's sentence; expectations of it read this now.
 */
const CAP_LINE = "All ranked attempts used for this patrol. Check the board for your best.";
const capSaid = (slot: string): boolean => slot.includes(CAP_LINE);
/** Where every Daily goes, with the count it expects. Plain /api/scores is only for runs that are no Daily. */
const DAILY = "/api/scores/conditional";
/** The page's COUNT_UNKNOWN: a count no patrol reaches, sent only to learn the real one. Nothing is stored under it. */
const UNKNOWN = Number.MAX_SAFE_INTEGER;
/** A Daily send that only asks for the count. */
const asks = (c: Call): boolean => c.path === DAILY && c.body?.filedBefore === UNKNOWN;
/** Where replies queued for count-only questions wait (see Server.onCount). */
const ASK = `${DAILY}#count`;
/** A best the server named and this device cannot place: nothing made up around the score. */
const bare = (score: number) => ({ score, time: 0, maxMultiplier: 1, rank: null, attempt: 0 });

type Reply = { status?: number; body?: unknown; lost?: boolean; cut?: boolean };
type Call = { path: string; body: any; pilot: string | null; token: string | null; limit: string | null };
type Handler = (call: Call) => Reply | Promise<Reply>;

/** Accounts before the first patrol: the calendar starts at the first patrol for all of them, as before. */
const JOINED = Date.parse("2026-01-01T00:00:00Z");

/**
 * Guest accounts by name. Deleting one ends that account: the same name taken again is a new account,
 * with a new creation time, as a recreated row on the server is.
 */
class Accounts extends Map<string, string> {
  constructor(private readonly ended: (name: string) => void) {
    super();
  }
  override delete(name: string): boolean {
    this.ended(name);
    return super.delete(name);
  }
}

/** The server's rules that matter to a save, in memory. */
class Server {
  calls: Call[] = [];
  sessions = new Map<string, string>();
  /** Tokens handed out: a sign-out takes one off the map, and no token comes twice. */
  private minted = 0;
  /**
   * Each account's creation time (`joinedAt` on /api/me), what tells two accounts of one name apart.
   * Stable for the account's life, distinct across accounts, new when a deleted name is taken again.
   */
  private born = new Map<string, number>();
  private births = 0;
  guests = new Accounts((name) => this.born.delete(name));
  pilots = new Map<string, string>([["OrbitQA", "password1"], ["VegaQA", "password2"]]);
  filed: { pilot: string; score: number; token: unknown; day?: string; time?: number; kills?: number; maxMultiplier?: number; mode?: string; gameMode?: string }[] = [];
  /** Dailies the client sent on the plain route: only older clients may, so every case ends with none. */
  plainDailies = 0;
  /**
   * A current server: it enforces `cap` and its score replies say how the day stands. Off, replies
   * keep the shape older servers send, which is what every case before section 11 runs against.
   */
  facts = false;
  cap = 3;
  /** The server's own patrol date. */
  today = DAY;
  /** Filings under a name by an account since deleted: they count, its scores do not. */
  ledger = new Map<string, number>();
  /** Pilots with Gold. */
  gold = new Set<string>();
  /** The app's switches, for a page opened in its shell. */
  shell = false;
  /** The tabbed lobby, on the website. */
  lobbyV3 = false;
  /**
   * Next replies for a path, used up in order before the normal rules apply. On the Daily route they
   * answer filings only: a count-only question (`COUNT_UNKNOWN`) takes the normal rules unless a reply
   * was queued for it with `onCount`, so a fault meant for a filing reaches that filing.
   */
  private next = new Map<string, Handler[]>();
  fairness = false;
  /** Challenge links on, with RivalQA's live run of 600 behind ?c=1234567. */
  rival = false;
  constructor(readonly layout: "current" | "original") {}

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
  /** The next replies to count-only questions on the Daily route. */
  onCount(...h: Handler[]): void {
    this.on(ASK, ...h);
  }
  /** Every call to a path, in order, whatever it was for. */
  to(path: string): Call[] {
    return this.calls.filter((c) => c.path === path);
  }
  /** Daily sends that could file: every one but the count-only questions, in order. */
  filings(): Call[] {
    return this.to(DAILY).filter((c) => !asks(c));
  }
  /** The Daily route's calls in order, "ask" for a count-only question and "file" for any other. */
  dailySends(): string[] {
    return this.to(DAILY).map((c) => (asks(c) ? "ask" : "file"));
  }
  session(pilot: string): string {
    const t = `t-${pilot}-${this.minted++}`;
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
      token: token ?? null,
      limit: u.searchParams.get("limit"),
    };
    this.calls.push(call);
    const queue = call.path === DAILY && asks(call) ? ASK : call.path;
    const r = await (this.next.get(queue)?.shift() ?? ((c: Call) => this.rules(c)))(call);
    if (r.lost) throw new TypeError("network");
    return new Response(r.cut ? '{"tok' : JSON.stringify(r.body ?? {}), { status: r.status ?? 200 });
  };

  /** Scores this pilot already has on the board, from another device. */
  prior(pilot: string, ...scores: number[]): void {
    for (const score of scores) this.filed.push({ pilot, score, token: null, day: this.today });
  }
  standing(pilot: string): { date: string; used: number; best: number } {
    const mine = this.filed.filter((f) => f.pilot === pilot && (f.day ?? DAY) === this.today).map((f) => f.score);
    return { date: this.today, used: Math.max(mine.length, this.ledger.get(pilot) ?? 0), best: Math.max(0, ...mine) };
  }
  /**
   * Take apart the next score: `commit` is the server handling it, `reply` its answer arriving.
   * That lets two sends be stored in one order and answered in the other.
   */
  split(): { commit: () => Promise<void>; reply: () => Promise<void> } {
    const gate = (): [Promise<void>, () => Promise<void>] => {
      let open!: () => void;
      const shut = new Promise<void>((r) => (open = r));
      return [shut, async () => (open(), await settle())];
    };
    const [stored, commit] = gate();
    const [answered, reply] = gate();
    this.on(DAILY, async (c) => {
      await stored;
      const r = this.rules(c);
      await answered;
      return r;
    });
    return { commit, reply };
  }

  /** The creation time of the account now holding this name. */
  joinedAt(pilot: string): number {
    if (!this.born.has(pilot)) this.born.set(pilot, JOINED + ++this.births * 1000);
    return this.born.get(pilot)!;
  }
  /** The day summary a dated score reply carries: `used` counts the name's ledger too. */
  daily(pilot: string, date: string) {
    const mine = this.scoresOn(pilot, date).map((f) => f.score);
    const used = date === this.today ? this.standing(pilot).used : mine.length;
    return { date, used, best: Math.max(0, ...mine) };
  }
  me(pilot: string) {
    const day = this.standing(pilot);
    return {
      user: { callsign: pilot, country: "CA" },
      guest: !this.pilots.has(pilot),
      hasPassword: this.pilots.has(pilot),
      joinedAt: this.joinedAt(pilot),
      ...(this.gold.has(pilot) ? { tier: "premium", premiumActive: true } : {}),
      // filed: stored scores only, as the server counts them for a conditional save; `used` also counts the ledger
      dailyToday: { ...day, filed: this.scoresOn(pilot, this.today).length },
    };
  }
  /** This pilot's stored scores on a patrol, in the order they were filed. */
  scoresOn(pilot: string, date: string) {
    return this.filed.filter((f) => f.pilot === pilot && (f.day ?? DAY) === date);
  }
  /**
   * As server/index.mjs conditionalPlace: the real stored count, and whether no copy of this run is stored.
   * Only a different run in the place its count names proves that. The same six numbers prove nothing either
   * way. An empty place proves it only once the patrol is `closed` to this pilot.
   */
  place(pilot: string, body: any, closed = false): { filed: number; unfiled: boolean } {
    const mine = this.scoresOn(pilot, body.dailyDate);
    const holder = Number.isSafeInteger(body.filedBefore) ? mine[body.filedBefore] : undefined;
    const same = (h: (typeof mine)[number]) =>
      h.score === body.score && h.time === body.timeSurvived && h.kills === body.kills &&
      h.maxMultiplier === body.maxMultiplier && h.mode === body.mode && h.gameMode === "classic";
    return { filed: mine.length, unfiled: holder ? !same(holder) : closed };
  }
  rules({ path, body, pilot, token }: Call): Reply {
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
                ...(this.shell || this.lobbyV3 ? { "ui.lobby": flag({ tabBar: true, briefing: false, pilotTab: true }) } : {}),
                ...(this.shell
                  ? {
                      "app.shell": flag({ briefing: false, pilotTab: true, stories: true, minShell: 1 }),
                    }
                  : {}),
                ...(this.fairness ? { "daily.fairness": flag({ rankedAttempts: this.cap, unrankedAfterCap: true, enforceForGold: true }) } : {}),
                ...(this.rival ? { "ui.challenge": flag({ mint: true, lobbyBanner: true, paceTarget: true, resultLine: true, challengeBack: true, ogMeta: true }) } : {}),
              },
            },
          },
        };
      case "/api/challenge/1234567":
        return { body: { active: true, status: "live", callsign: "RivalQA", score: 600, patrolDate: DAY, patrolNumber: number(DAY) } };
      case "/api/auth/guest": {
        if (body.reopenCallsign !== undefined) {
          // A startup repair, `{ reopenCallsign, country }`: a first key for the guest this session
          // is signed in as, never a new pilot. The server refuses everything else with a 409.
          if (body.callsign !== undefined) return { status: 400, body: { error: "a reopen takes no signup callsign" } };
          const name = body.reopenCallsign === null ? pilot : String(body.reopenCallsign);
          // An explicit reopen carries the key: that guest again, whoever asks.
          if (body.guestSecret !== undefined && !this.pilots.has(name) && this.guests.get(name) === body.guestSecret) {
            return { body: { token: this.session(name), user: { callsign: name, country: "CA" }, existing: true } };
          }
          if (!pilot || pilot !== name || this.pilots.has(name) || this.guests.has(name)) return { status: 409, body: { error: TAKEN } };
          this.guests.set(name, `key-${name}`);
          return { body: { token: this.session(name), user: { callsign: name, country: "CA" }, existing: true, guestSecret: `key-${name}` } };
        }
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
      case "/api/auth/logout":
        if (token) this.sessions.delete(token);
        return { body: { ok: true } };
      case "/api/me":
        return pilot ? { body: this.me(pilot) } : { status: 401, body: { error: "not signed in" } };
      case "/api/leaderboard/daily":
        return { body: { date: DAY, entries: [{ callsign: "Ace", best: 9_000_000 }, { callsign: "Low", best: 1 }], me: null } };
      case "/api/me/daily-history":
        // the server's shape: the pilot's dated rows, none here unless a case answers with its own
        return pilot ? { body: { entries: [] } } : { status: 401, body: { error: "not signed in" } };
      case DAILY: {
        // The one route a Daily takes: stored only while the pilot still has `filedBefore` scores on
        // its patrol, compared with stored scores, never the ledger. Nothing is written on a refusal.
        if (!pilot) return { status: 401, body: { error: "not signed in" } };
        const date = body.dailyDate;
        if (body.daily !== true || typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isSafeInteger(body.filedBefore) || body.filedBefore < 0) {
          return { status: 422, body: { error: "a conditional save needs a dated daily and its count" } };
        }
        if (body.timeSurvived < 3) return { status: 422, body: { error: "run too short" } };
        // As server/tier.mjs resolveDailySubmit, before the count: a patrol the server has closed (no
        // daily.lateFinish here) or not opened. The refusal says where the run stands, the place empty included.
        if (date < this.today && !this.gold.has(pilot)) {
          const closed = body.liveLaunch === true
            ? { error: "That patrol has closed. This run is not ranked.", code: "PATROL_EXPIRED" }
            : { error: "Gold Patrol required to file a past-day score.", code: "PREMIUM_REQUIRED" };
          return { status: 403, body: { ...closed, ...this.place(pilot, body, true) } };
        }
        if (date > this.today) return { status: 403, body: { error: "Crew rehearsal only", code: "CREW_REQUIRED", ...this.place(pilot, body, true) } };
        const mine = this.scoresOn(pilot, date);
        if (mine.length !== body.filedBefore) {
          return { status: 409, body: { error: "another score was filed on this patrol", code: "DAILY_COUNT_CHANGED", ...this.place(pilot, body) } };
        }
        if (this.facts && date === this.today) {
          const used = this.standing(pilot).used;
          // the server's cap reply names the day as it stands, the ledger included
          if (used >= this.cap && !(this.gold.has(pilot) && !this.fairness)) return { status: 429, body: { error: CAPPED, code: "DAILY_LIMIT", daily: this.daily(pilot, date) } };
          if (this.ledger.has(pilot)) this.ledger.set(pilot, used + 1);
        }
        this.filed.push({
          pilot, score: body.score, token: body.runToken, day: date, time: body.timeSurvived,
          kills: body.kills, maxMultiplier: body.maxMultiplier, mode: body.mode, gameMode: "classic",
        });
        // the stored count after this one, and (current server only) the day as this filing left it
        const filed = mine.length + 1;
        if (this.facts) return { body: { best: 9_999_999, filed, dailyRank: 7, worldRank: null, countryRank: null, newBadges: [], daily: this.daily(pilot, date) } };
        return { body: { best: body.score, filed, dailyRank: 7, worldRank: 45, countryRank: null, newBadges: [] } };
      }
      case "/api/scores":
        // Still served for older clients and for runs that are no Daily (a refunded early end).
        if (!pilot) return { status: 401, body: { error: "not signed in" } };
        if (body.daily === true) this.plainDailies++;
        if (body.timeSurvived < 3) return { status: 422, body: { error: "run too short" } };
        this.filed.push({ pilot, score: body.score, token: body.runToken, time: body.timeSurvived, ...(body.daily === true ? { day: body.dailyDate ?? this.today } : { day: "classic" }) });
        return { body: { best: body.score, filed: 1, dailyRank: 7, worldRank: 45, countryRank: null, newBadges: [] } };
      case "/api/run-token":
        return { body: { token: `run-${this.to("/api/run-token").length}` } };
      default:
        return { body: {} };
    }
  }
}

type At = { host?: string; search?: string; native?: (message: any) => void };
const NAME = ".guest-save-row input";
const LOBBY = ".daily-lobby, .lobby-v3";
/** Pause's Restart, by its two labels: free, or one that spends an attempt (QA's cost label). */
const RESTART = /^Restart( \(uses 1 attempt\))?$/;
const read = (f: FakeStorage, k: string) => f.getItem(`orion.${k}`);

/** One tab, with the steps a pilot takes. */
class Pilot {
  constructor(readonly page: Page, readonly server: Server) {}

  static async open(server: Server, storage = new FakeStorage(), now = NOON, at: At = {}): Promise<Pilot> {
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
  async share(button = ".gameover-actions .share-btn"): Promise<string> {
    let text = "";
    this.page.window.navigator.clipboard = { writeText: async (t: string) => void (text = t) };
    this.page.$(button)!.click();
    await settle();
    return text;
  }
  /** The same from the lobby, which shares the day's best. */
  shareLobby(): Promise<string> {
    return this.share(".share-btn");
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
  /** Leave a flight half way. */
  async quit(): Promise<void> {
    this.page.window.dispatchEvent(new this.page.window.CustomEvent("orion-native-pause"));
    this.page.tap(/base|menu|quit/i);
    await this.page.run(300);
  }
  /** Sign in from the result that is up, which files it. */
  async login(callsign = "OrbitQA", password = "password1"): Promise<void> {
    await this.openSignIn();
    this.submitLogin(callsign, password);
    await settle();
  }
  /** Ranked attempts the screen in front offers; 0 once it says the day is done. */
  get left(): number | null {
    const text = this.page.text(this.onResult ? ".gameover-actions" : LOBBY);
    if (/All patrols complete|of \d+ flown|New mutators in/i.test(text)) return 0;
    if (/last attempt today/i.test(text)) return 1;
    const n = /\((\d+) left\)|(\d+) attempts? left/i.exec(text);
    return n ? Number(n[1] ?? n[2]) : null;
  }
  get retry(): FakeElement | null {
    return this.page.button(/^Retry$/, "#rank-line");
  }
  /** Space on the bare page. */
  async pressSpace(): Promise<void> {
    this.page.document.activeElement.blur();
    this.page.key("Space");
    await this.page.run(1500);
  }
  /** Something the app around the page says. */
  async tell(event: string, detail: object): Promise<void> {
    this.page.window.dispatchEvent(new this.page.window.CustomEvent(event, { detail }));
    await settle();
  }
  get live(): boolean {
    const save = this.page.$(".guest-save-row button");
    return !!this.name && !this.name.readOnly && !save?.hasAttribute("aria-disabled") && this.page.button(/Already a pilot/, "#rank-line")?.disabled === false;
  }
}

type Open = (storage?: FakeStorage, now?: number, at?: At) => Promise<Pilot>;
type Case = (s: Server, open: Open) => Promise<void>;
const cases: Record<string, Case> = {
  // --- 1. the form and its requests ---
  async "save once, focus kept, numbers frozen"(s, open) {
    const p = await open();
    await p.fly(1234, 42.5);
    check("form is up", p.live, p.slot);
    check("nothing filed before a name", s.to(DAILY).length === 0);
    check("anonymous log sent once", s.to("/api/runs").length === 1);
    const field = p.name!;
    const signup = s.hold("/api/auth/guest");
    const score = s.hold(DAILY);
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
    check("still one score request", s.to(DAILY).length === 1);
    await score();
    const sent = s.to(DAILY)[0]!;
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
    check("no session, no key, no score", !read(p.page.storage, "session") && !read(p.page.storage, "guestSecret") && !s.to(DAILY).length);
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
    // QA reserves the place's line, empty, so the form does not move when it lands (it was "no line at all")
    check("no projected place yet", !p.page.text(".rank-provisional"), p.slot);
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
    check("preview: no form, no score, no log", !p.name && !s.to(DAILY).length && !s.to("/api/runs").length, p.slot);

    s.fairness = true;
    const storage = new FakeStorage();
    storage.setItem("orion.dailyAttempts", JSON.stringify({ date: DAY, used: 3, best: null }));
    const q = await open(storage);
    q.page.tap(/unranked/i);
    await q.airborne();
    await q.crash(500);
    check("practice: no form and no score, logged as unranked", !q.name && !s.to(DAILY).length && s.to("/api/runs").length === 1 && s.to("/api/runs")[0]!.body.ranked === false, q.slot);
  },

  // --- 2. keys ---
  async "keys on Save never launch"(s, open) {
    for (const code of ["Enter", "Space"] as const) {
      const p = await open(new FakeStorage());
      await p.fly(500);
      const flights = p.flights;
      const used = p.day.used;
      const signup = s.hold("/api/auth/guest");
      const score = s.hold(DAILY);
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
    const score = s.hold(DAILY);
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
    check("first flight goes out for its pilot", s.to(DAILY)[0]?.body.score === 1000);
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
    const score = s.hold(DAILY);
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
    check("no account and no score for it", !s.to("/api/auth/guest").length && !s.to(DAILY).length);
  },
  async "day turns over during signup"(s, open) {
    const p = await open(undefined, Date.parse("2026-12-20T07:58:00Z"));
    await p.fly(1000);
    const signup = s.hold("/api/auth/guest");
    await p.saveAs("NovaTest");
    await p.page.run(150_000);
    // The server's patrol turned over too. Its refusal on the conditional route carries the place: the patrol is
    // closed and the place empty, so no copy is stored (it was a bare PREMIUM_REQUIRED with no evidence).
    s.today = NEXT;
    await signup();
    check("sent for the day it was flown", s.to(DAILY).length > 0 && s.to(DAILY).every((c) => c.body.dailyDate === DAY) && !s.filed.length, s.dailySends());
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
      s.on(DAILY, () => ({ status: 429, body: { error: "too many submissions" } }));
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
      check(`${label}: no score sent, storage clean`, !s.to(DAILY).length && !read(p.page.storage, "session") && !read(p.page.storage, "guestSecret"));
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
    check("late pilot not adopted, nothing sent", !read(p.page.storage, "session") && !s.to(DAILY).length);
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
    check("no score under anyone", !s.to(DAILY).length);
    // QA's guard: the device's session and key are another tab's now, so a guest form here would send that
    // tab's key under a new name. The result says why and offers a sign-in instead (it was "form usable").
    check("a way on: sign in", /pilot changed/i.test(p.slot) && !!p.page.button(/^Switch pilot$/, "#rank-line"), p.slot);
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
    check("late login waits for an explicit save", !s.to(DAILY).length && /Save this score as OrbitQA\?/.test(p.slot), p.slot);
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
    check("nothing sent", !s.to(DAILY).length);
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
    s.on(DAILY, busy, busy);
    await p.saveAs("NovaTest");
    check("says it is not saved", /not saved yet/i.test(p.slot), p.slot);
    const flights = p.flights;
    const retry = p.page.button(/^Retry$/, "#rank-line")!;
    retry.focus();
    p.page.key("Enter", 4);
    retry.click();
    await settle();
    check("double retry is one request, no signup, no flight", s.to(DAILY).length === 2 && s.to("/api/auth/guest").length === 1 && p.flights === flights);
    p.page.tap(/^Retry$/, "#rank-line");
    await settle();
    check("then saved once", s.filed.length === 1 && /NovaTest/i.test(p.slot));
  },
  async "final and uncertain failures"(s, open) {
    // release-save-decisions.md, One sender: the cap is final in QA's words, the exact legacy cap sentence included. A
    // spent run token leaves the score unconfirmed with no Retry. A lost or cut reply, a 5xx or a bare 429 proves
    // nothing, so the frozen conditional Retry stays (the Web parent closed it): pressed, it files once if no copy
    // was stored, and a copy in the place it names stops it. Two of them are stored before their reply is lost.
    const unsure = /^Score not confirmed\. It may already be saved\. Retry to check\./;
    const stored = (r: Reply): Handler => (c) => (s.rules(c), r);
    const table: [string, Handler, RegExp, "final" | "files" | "stops"][] = [
      ["daily cap", () => ({ status: 429, body: { error: CAPPED } }), /^All ranked attempts used for this patrol\. Check the board for your best\.$/, "final"],
      ["used token", () => ({ status: 422, body: { error: "run token already used" } }), /^Score not confirmed\. It may already be saved\. Check the leaderboard\.$/, "final"],
      ["500", () => ({ status: 500, body: { error: "boom" } }), unsure, "files"],
      ["500 after storing", stored({ status: 500, body: { error: "boom" } }), unsure, "stops"],
      ["bare 429", () => ({ status: 429, body: {} }), unsure, "files"],
      ["cut success", stored({ cut: true }), unsure, "stops"],
      ["lost", () => ({ lost: true }), unsure, "files"],
    ];
    for (const [label, reply, text, then] of table) {
      s.calls = [];
      const p = await open(new FakeStorage());
      await p.fly(1000);
      s.on(DAILY, reply);
      const name = `Pilot ${label}`.slice(0, 20);
      await p.saveAs(name);
      const line = p.page.text("#rank-line .form-error");
      check(`${label}: honest message, ${then === "final" ? "no retry" : "Retry"}, no form`, text.test(line) && !!p.retry === (then !== "final") && !p.page.button(/Save/, "#rank-line") && !p.name, p.slot);
      check(`${label}: one request, no rank`, s.dailySends().join() === "file" && p.day.best?.rank == null, s.dailySends());
      // a full day proves this score is on no board, so it stops being the day's best; the rest prove nothing
      const capped = label === "daily cap";
      check(`${label}: the day keeps only what may count`, capped ? p.day.best === null && p.day.used === 3 : p.day.best?.score === 1000 && p.day.used === 1, p.day);
      if (then === "final") continue;
      p.retry!.click();
      await settle();
      const mine = s.filed.filter((f) => f.pilot === name);
      check(`${label}: Retry sends the same frozen run once`, s.dailySends().join() === "file,file" && s.to(DAILY)[1]!.body.filedBefore === s.to(DAILY)[0]!.body.filedBefore && mine.length === 1, [s.dailySends(), mine.length]);
      if (then === "files") check(`${label}: then ranked`, /#7/.test(p.slot) && !p.retry && p.day.best?.rank === 7, p.slot);
      else check(`${label}: its copy is in the place it names: not confirmed, no Retry, nothing twice`, /^Score not confirmed\. It may already be saved\. Check the leaderboard\.$/.test(p.page.text("#rank-line .form-error")) && !p.retry && p.day.best?.rank == null, p.slot);
    }
  },
  async "offline before sending can be retried"(s, open) {
    const p = await open();
    await p.fly(1000);
    const signup = s.hold("/api/auth/guest");
    await p.saveAs("NovaTest");
    p.page.window.navigator.onLine = false;
    await signup();
    check("nothing left the device", !s.to(DAILY).length && !!p.page.button(/^Retry$/, "#rank-line"), p.slot);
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
    s.on(DAILY, () => ({ status: 429, body: { error: "too many submissions" } }));
    await p.saveAs("NovaTest");
    // the save since is the newer choice: the given-up login's reply replaces nobody
    await login();
    check("the given-up login replaces nobody", s.sessions.get(read(p.page.storage, "session") ?? "") === "NovaTest", p.slot);
    // another pilot's own fresh sign-in on this page, behind the result
    await p.page.window.__orionApi.login("OrbitQA", "password1");
    await settle();
    p.page.tap(/^Retry$/, "#rank-line");
    await settle();
    check("not sent under the other pilot", s.to(DAILY).length === 1 && /NovaTest flew this run and you are signed in as OrbitQA/.test(p.slot), p.slot); // QA's wording (Web: "signed-in pilot changed")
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
    s.on(DAILY, () => ({ status: 500, body: {} }));
    await p.fly(1000);
    // a 5xx proves nothing either way: QA's honest words, with the safe Retry (Web: "Couldn't reach the leaderboard")
    check("failure offers retry as before", /Score not confirmed\. It may already be saved\. Retry to check\./.test(p.slot) && !!p.page.button(/^Retry$/, "#rank-line"), p.slot);
    const retry = p.page.button(/^Retry$/, "#rank-line")!;
    retry.click();
    retry.click();
    await settle();
    check("retry files it once", s.filed.length === 1 && /OrbitQA/i.test(p.slot), p.slot);
    check("never logged as a guest", !s.to("/api/runs").length);
  },
  async "a lobby read lost in flight does not stop automatic filing"(s, open) {
    current(s);
    for (const path of ["/api/leaderboard/daily", "/api/me/daily-history"]) {
      for (const reached of [true, false]) {
        const tag = `${path}, first send ${reached ? "answered" : "lost"}`;
        s.calls = [];
        s.filed = [];
        const lose = s.hold(path, () => ({ lost: true }));
        const p = await filer(s, open, "flown");
        check(`${tag}: the lobby's read is out, signed in`, s.to(path).length === 1 && s.to(path)[0]!.pilot === "OrbitQA", s.to(path).length);
        await p.launch();
        await lose();
        check(`${tag}: lost in flight, nothing sent yet`, p.hook.state === "playing" && !s.to(DAILY).length, p.hook.state);
        if (!reached) s.on(DAILY, () => ({ lost: true }));
        await p.crash(520);
        await settle();
        const sent = s.to(DAILY);
        check(`${tag}: sent once by itself`, sent.length === 1 && sent[0]!.pilot === "OrbitQA" && sent[0]!.body.score === 520, [sent.length, p.slot]);
        if (!reached) {
          // a lost reply proves nothing either way: QA's words for it (Web: "Couldn't reach the leaderboard")
          check(`${tag}: says so and offers Retry`, /Score not confirmed\. It may already be saved\. Retry to check\./.test(p.slot) && !!p.retry && !s.filed.length, p.slot);
          await p.page.run(5000);
          check(`${tag}: not sent again without a press`, s.to(DAILY).length === 1 && !!p.retry, s.to(DAILY).length);
          p.retry?.click();
          await settle();
          check(`${tag}: the press sends it once more`, s.to(DAILY).length === 2, s.to(DAILY).length);
        }
        check(`${tag}: one score, the pilot's who flew it`, s.filed.length === 1 && s.filed[0]!.pilot === "OrbitQA" && s.filed[0]!.score === 520, s.filed);
        check(`${tag}: ranked`, /OrbitQA/i.test(p.slot) && /7/.test(p.slot) && !p.retry, p.slot);
        check(`${tag}: one attempt`, p.day.used === 1 && same(p.day.best, { score: 520, time: 42, maxMultiplier: 1, rank: 7, attempt: 1 }), p.day);
        check(`${tag}: never logged as a guest`, !s.to("/api/runs").length);
      }
    }
  },

  async "signed-in refusal is final, a passing failure is not"(s, open) {
    const no = (status: number, error?: string): Handler => () => ({ status, body: error ? { error } : {} });
    // A 401 on a score is QA's session recovery (release-scores.md step 2): the score waits for its own pilot to sign
    // back in, with no Retry and no send for anyone else, and keys leave it up. The Web parent made "not signed in"
    // a final reason that let Space fly, and a bare 401 a plain Retry.
    const gone = "Score not saved. Your session ended. Sign back in as OrbitQA to save this run.";
    for (const [label, reply, reason, kind] of [
      ["too short", null, "Score not saved. Run too short", "final"],
      ["session gone", no(401, "not signed in"), gone, "signin"],
      ["busy", no(429, "too many submissions"), null, "retry"],
      ["another limit", no(429, "slow down"), null, "retry"],
      ["bare 401", no(401), gone, "signin"],
      ["no reply", () => ({ lost: true }), null, "retry"],
    ] as const) {
      for (const key of ["Space", "Enter"]) {
        const tag = `${label}, ${key}`;
        s.calls = [];
        s.filed = [];
        const p = await filer(s, open, "flown");
        if (reply) s.on(DAILY, reply);
        await p.fly(1000, reply ? 42 : 2);
        await p.page.run(1500);
        const words = p.page.text("#rank-line .form-error");
        if (kind === "final") check(`${tag}: the reason, no Retry`, p.slot === reason && !p.retry, p.slot);
        else if (kind === "signin") check(`${tag}: the reason, its own pilot asked back, no Retry`, words === reason && !!p.page.button(/^Sign back in$/, "#rank-line") && !p.retry, p.slot);
        else check(`${tag}: Retry`, !!p.retry, p.slot);
        check(`${tag}: Space offered only when it flies`, /Space to fly/.test(p.page.text()) === (kind === "final"));
        p.page.document.activeElement.blur();
        p.page.key(key);
        await p.page.run(1500);
        check(`${tag}: the key ${kind === "final" ? "flies" : "leaves the score up"}`, kind === "final" ? p.hook.state === "playing" : p.onResult && (kind === "signin" || !!p.retry), p.hook.state);
        // an end under three seconds is handed back and goes out once as no Daily, on the plain route
        const once = kind === "final" ? s.to("/api/scores").length === 1 && !s.to(DAILY).length : s.dailySends().join() === "file" && s.to(DAILY)[0]!.pilot === "OrbitQA";
        check(`${tag}: sent once`, once, [s.dailySends(), s.to("/api/scores").length]);
        if (kind !== "retry") continue;
        p.retry!.focus();
        p.page.key(key);
        await settle();
        check(`${tag}: pressed on Retry it files`, s.dailySends().join() === "file,file" && !p.retry, p.slot);
      }
    }
    // Retry itself can be told no: the key that pressed it goes no further
    s.filed = [];
    const p = await filer(s, open, "flown");
    s.on(DAILY, no(429, "too many submissions"), no(401, "not signed in"));
    await p.fly(1000);
    const flights = p.flights;
    p.retry!.focus();
    p.page.key("Enter");
    await settle();
    check("Retry refused: focus on the reason", !p.retry && p.page.text("#rank-line .form-error") === gone && p.page.document.activeElement.id === "rank-line", p.slot);
    p.page.key("Space");
    await p.page.run(400);
    check("a key right behind it does nothing", p.onResult && p.flights === flights, p.hook.state);
    await p.page.run(600);
    p.page.key("Space");
    await p.page.run(1500);
    // QA's flow: the score still waits for its pilot to sign back in, so no key leaves it (Web: "a later one flies")
    check("a later one leaves the score that can still be saved", p.onResult && p.flights === flights && !!p.page.button(/^Sign back in$/, "#rank-line"), p.hook.state);
  },

  // --- 7. midnight Pacific ---
  async "signed-in retry after midnight"(s, open) {
    const storage = new FakeStorage();
    storage.setItem("orion.session", s.session("OrbitQA"));
    const p = await open(storage, LATE);
    s.on(DAILY, () => ({ status: 500, body: {} }));
    await p.fly(1000);
    check("first send failed on the launch day", p.day.date === DAY && !!p.page.button(/^Retry$/, "#rank-line"), p.slot);
    p.page.now += 60_000;
    s.today = NEXT; // the Retry reaches a server whose patrol has turned over
    p.page.tap(/^Retry$/, "#rank-line");
    await settle();
    // The sender dates every Daily explicitly (brief: no omitted date): Retry sends the launch day's patrol unchanged.
    // E3 (release-scores.md): a run stays dated to its launch day. The Web parent expected the Retry to file on the new
    // day; the conditional route closes that patrol at the actual filing instead, and the empty place proves no copy
    // was stored, so the run is not ranked, the next day is never charged and nothing files twice.
    check("request unchanged, dated for its patrol", s.dailySends().join() === "file,file" && s.to(DAILY).every((c) => c.body.dailyDate === DAY) && s.to(DAILY)[1]!.body.filedBefore === s.to(DAILY)[0]!.body.filedBefore, s.dailySends());
    check("closed at the filing, not ranked, nothing stored", /Dec 19 patrol has closed/.test(p.slot) && !p.retry && !s.filed.length, p.slot);
    check("the new day's record untouched", p.day.date !== NEXT || (!p.day.best && !p.day.used), p.day);
    const text = await p.share();
    check("shared as the patrol it flew, without a rank for today", text.includes(`Patrol #${number(DAY)}\n`) && !/today/.test(text), text);
  },
  async "reply after midnight to an earlier send"(s, open) {
    s.rival = true;
    const storage = new FakeStorage();
    storage.setItem("orion.session", s.session("OrbitQA"));
    const p = await open(storage, LATE, { search: "?c=1234567" });
    const score = s.hold(DAILY);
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
    s.today = NEXT; // the server's patrol turns over with the clock
    await p.crash(3000);
    check("reported closed", /Dec 19 patrol has closed/.test(p.slot) && !p.name, p.slot);
    check("not on the new day's record", p.day.date !== NEXT || !p.day.best, p.day);
    const text = await p.share();
    check("shared as the patrol it flew", text.includes(`Patrol #${number(DAY)}\n`) && text.includes("attempt 1/"), text);
    await p.fly(1000);
    await p.saveAs("NovaTest");
    check("the next flight gets its own record and rank", p.day.best?.score === 1000 && p.day.best?.rank === 7 && s.to(DAILY)[0]?.body.dailyDate === NEXT, p.day);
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
    const score = s.hold(DAILY);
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
    s.on(DAILY, () => ({ status: 429, body: { error: "too many submissions" } }));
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
    s.on(DAILY, () => ({ status: 429, body: { error: "too many submissions" } }));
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
    const score = s.hold(DAILY);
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
    check("ranked, sent once", s.to(DAILY).length === 1 && /OrbitQA/i.test(p.slot), p.slot);
    check("send-back ready", /Challenge RivalQA back/.test(p.challenge) && !p.page.$("#challenge-back-btn")!.disabled, p.challenge);
  },

  // --- 10. an older guest without a key ---
  async "first key of an older guest"(s, open) {
    for (const held of [null, "other-key"]) {
      const storage = new FakeStorage();
      const asking = s.session("PriorQA");
      storage.setItem("orion.session", asking);
      const repair = s.hold("/api/auth/guest", () => ({
        body: { existing: true, user: { callsign: "PriorQA", country: "CA" }, token: s.session("PriorQA"), guestSecret: "first-key" },
      }));
      const before = s.to("/api/auth/guest").length;
      await open(storage);
      const sent = s.to("/api/auth/guest").slice(before);
      check(
        `${held ?? "empty slot"}: startup asks once, with the guest's sign-in and only the name to repair`,
        sent.length === 1 && sent[0]!.token === asking && JSON.stringify(sent[0]!.body) === '{"reopenCallsign":"PriorQA","country":"CA"}',
        sent.map((c) => c.body),
      );
      storage.setItem("orion.session", "other-tab");
      if (held) storage.setItem("orion.guestSecret", held);
      await repair();
      check(`${held ?? "empty slot"}: newer session kept`, read(storage, "session") === "other-tab");
      check(`${held ?? "empty slot"}: key only into an empty slot`, read(storage, "guestSecret") === (held ?? "first-key"), read(storage, "guestSecret"));
    }
    // another tab signs in or out while the profile is still loading: nothing is asked for the earlier guest
    for (const next of ["other-tab", null]) {
      const storage = new FakeStorage();
      storage.setItem("orion.session", s.session("PriorQA"));
      const profile = s.hold("/api/me");
      const before = s.to("/api/auth/guest").length;
      await open(storage);
      if (next) storage.setItem("orion.session", next);
      else storage.removeItem("orion.session");
      await profile();
      check(`${next ?? "signed out"} during the profile: no repair`, s.to("/api/auth/guest").length === before);
      check(`${next ?? "signed out"} during the profile: kept`, read(storage, "session") === next && !read(storage, "guestSecret"), read(storage, "session"));
    }
  },

  // --- 11. a server that says how the day stands ---
  async "day: every filing charges once"(s, open) {
    current(s);
    for (const path of ["login", "flown"] as const) {
      for (const n of [0, 1, 2, 3]) {
        const tag = `${path}, ${n} prior`;
        const p = await filing(s, open, path, SEEDS.slice(0, n), 1000);
        const used = Math.min(3, n + 1);
        check(`${tag}: the result offers what is left`, p.left === 3 - used, p.page.text(".gameover-actions"));
        if (path === "login") {
          // No profile came back with this sign-in: the stored day is not claimed for the name alone
          // (release-save-decisions, D1), the offer above is right at once. Ownership is checked once it confirms.
          // (the cap path may confirm it on its own: then the claim is allowed)
          const api = p.page.window.__orionApi;
          check(`${tag}: nothing claimed by name before the profile`, !api.accountPending || !p.day.owner, p.day);
          await api.confirmAccount();
          await p.page.run(300);
        }
        check(`${tag}: used ${used}`, p.day.used === used && p.day.owner === "orbitqa", p.day);
        const best = n < 3 ? { score: 1000, time: 42, maxMultiplier: 1, rank: 7, attempt: n + 1 } : bare(30);
        check(`${tag}: best`, same(p.day.best, best), p.day.best);
        // One score stored and charged (E1, exact sends): a page that does not know the count asks for it first
        // (login); one that counted none files, is told of the n stored elsewhere with an unfiled place, and files
        // once more at n. The Web parent sent a single request either way.
        const sends = path === "login" ? "ask,file" : n ? "file,file" : "file";
        const filings = s.filings();
        check(
          `${tag}: one request`,
          s.dailySends().join() === sends && filings.at(-1)!.body.filedBefore === n && s.filed.filter((f) => f.score === 1000).length === (n < 3 ? 1 : 0),
          [s.dailySends(), filings.map((c) => c.body.filedBefore)],
        );
        const sent = s.to(DAILY).length;
        const before = JSON.stringify(p.day);
        if (used < 3) {
          await p.launch();
          check(`${tag}: the next launch is ranked and spends one`, p.day.used === used + 1 && p.flights === 2, p.day);
          continue;
        }
        // no ranked way out of this result: Space goes to base, practice opens
        p.page.tap(/FLY UNRANKED/, ".gameover-actions");
        await p.airborne();
        await p.crash(5_000_000);
        check(`${tag}: practice is logged unranked and sets no best`, JSON.stringify(p.day) === before && s.to(DAILY).length === sent && s.to("/api/runs").at(-1)!.body.ranked === false, p.day);
        p.base();
        await p.page.run(300);
        check(`${tag}: base shows the day done, practice open`, p.left === 0 && !!p.page.button(/FLY UNRANKED/) && !p.page.button(/FLY AGAIN|LAUNCH/), p.page.text(LOBBY));
      }
    }
  },
  async "day: space at the corrected limit does not fly"(s, open) {
    current(s);
    const p = await filing(s, open, "login", SEEDS.slice(0, 2), 1000);
    await p.page.run(1500);
    await p.pressSpace();
    check("back at base, nothing spent", p.hook.state === "menu" && p.flights === 1 && p.day.used === 3, p.hook.state);
  },
  async "day: a refused score leaves nothing behind"(s, open) {
    current(s);
    for (const path of ["login", "flown"] as const) {
      s.filed = [];
      s.calls = [];
      const p = await filer(s, open, path);
      s.prior("OrbitQA", ...SEEDS);
      const score = s.hold(DAILY);
      await p.fly(5_000_000);
      if (path === "login") await p.login();
      const medal = (): boolean => !!p.page.$(".rv-tier.got") || /MEDAL$/.test(p.page.text("#medal-earned"));
      check(`${path}: a medal is shown while the score is out`, medal());
      await score();
      check(`${path}: says why, in the approved words, with no Retry`, p.slot === CAP_LINE && !p.retry, p.slot);
      check(`${path}: filed best back, with nothing borrowed`, same(p.day.best, bare(30)) && p.day.used === 3, p.day);
      check(`${path}: medal gone`, !medal(), p.page.text(".gameover-screen"));
      check(`${path}: practice instead of another ranked flight`, p.left === 0 && !!p.page.button(/FLY UNRANKED/) && !p.page.button(/Fly again/i));
      // QA takes the result's Share away once the cap disproves the run (release-scores step 4: a capped unsaved
      // score keeps no share); the Web parent shared its points without rank. The lobby shares the filed best instead.
      check(`${path}: no Share for the refused run`, !p.page.$(".gameover-actions .share-btn"));
      p.base();
      await p.page.run(300);
      check(`${path}: base shows the filed best`, p.page.text(".lobby-score") === "30" && p.left === 0, p.page.text(LOBBY));
      const text = await p.shareLobby();
      check(`${path}: which is what it shares, with no rank, medal or attempt`, /\n30 pts(\n|  ·)/.test(text) && !/5,000,000|attempt|COPPER|SILVER|GOLD/.test(text), text);
      const again = await open(p.page.storage);
      check(`${path}: and so does a reload`, again.page.text(".lobby-score") === "30" && again.left === 0 && same(again.day.best, bare(30)), again.day);
    }
  },
  async "day: no unsaved or stale score replaces the filed best"(s, open) {
    current(s);
    for (const [label, earlier, last] of [["lower", 20, 10], ["tied", 20, 30], ["unsaved and higher", 50, 10], ["both", 50, 62]] as const) {
      s.filed = [];
      s.prior("OrbitQA", ...SEEDS);
      const p = await open(new FakeStorage());
      await p.fly(earlier);
      await p.fly(last, 33);
      s.on("/api/me", noProfile);
      await p.login();
      check(label, same(p.day.best, bare(30)) && p.day.used === 3, p.day);
    }
    // known from an earlier visit: its own time, rank and attempt come back, the refused flight's do not
    s.filed = [];
    s.prior("OrbitQA", ...SEEDS);
    const storage = new FakeStorage();
    const known = { score: 30, time: 18, maxMultiplier: 2, rank: 4, attempt: 1 };
    storage.setItem("orion.session", s.session("OrbitQA"));
    storage.setItem("orion.dailyAttempts", JSON.stringify({ date: DAY, used: 1, best: known, owner: "orbitqa" }));
    s.on("/api/me", () => ({ body: { ...s.me("OrbitQA"), dailyToday: { date: DAY, used: 1, best: 30 } } }));
    const p = await open(storage);
    await p.fly(30, 99);
    check("genuine details survive a refused tie", capSaid(p.slot) && same(p.day.best, known) && p.day.used === 3, p.day);
  },
  async "day: a name's older filings count, its scores do not"(s, open) {
    current(s);
    s.ledger.set("OrbitQA", 2);
    const p = await filing(s, open, "login", [], 1000);
    // the reply's ledger-inclusive count closes the day at once (D1); the stored day is the name's once the profile
    // confirms the account (release-save-decisions: no claim by callsign alone)
    check("the name's ledger closes the day at once", p.left === 0, p.page.text(".gameover-actions"));
    await confirmed(p);
    check("third attempt of the name", p.day.used === 3 && p.day.best.score === 1000 && p.day.best.attempt === 3 && p.left === 0, p.day);
    s.calls = [];
    const q = await filing(s, open, "login", [], 900);
    check("refused with this account's own best", capSaid(q.slot) && q.day.used === 3 && q.day.best.score === 1000, q.day);
    s.filed = [];
    const r = await filing(s, open, "login", [], 900);
    check("or none", r.day.used === 3 && r.day.best === null, r.day);
  },
  async "day: crossed sends and replies"(s, open) {
    current(s);
    for (const cap of [3, 6]) {
      s.cap = cap;
      for (const stored of ["AB", "BA"]) {
        for (const answered of ["AB", "BA"]) {
          for (const [a, b] of [[1000, 500], [500, 3000]] as const) {
            const tag = `cap ${cap}, stored ${stored}, answered ${answered}, ${a}/${b}`;
            s.filed = [];
            s.prior("OrbitQA", 30);
            const p = await open(new FakeStorage());
            await p.fly(a, 40);
            const sends: Record<string, ReturnType<Server["split"]>> = { A: s.split(), B: s.split() };
            s.on("/api/me", noProfile);
            await p.login();
            await p.launch();
            await p.crash(b, 50);
            check(`${tag}: both out at local 2`, p.day.used === 2, p.day);
            for (const x of stored) await sends[x]!.commit();
            await sends[answered[0]!]!.reply();
            check(`${tag}: never past three`, p.day.used >= 2 && p.day.used <= 3, p.day);
            await sends[answered[1]!]!.reply();
            check(`${tag}: three`, p.day.used === 3 && p.left === cap - 3, p.day);
            const best = a > b ? { score: a, time: 40, attempt: 2 } : { score: b, time: 50, attempt: 3 };
            check(`${tag}: best and its own attempt`, same({ ...best, maxMultiplier: 1, rank: 7 }, p.day.best), p.day.best);
            check(`${tag}: the result up keeps its own flight`, new RegExp(`${b.toLocaleString()}`).test(p.page.text(".gameover-screen")) && (await p.share()).includes(`attempt 3/${cap}`), await p.share());
          }
        }
      }
    }
  },
  async "day: a reply while the next flight quits, is refunded or files"(s, open) {
    current(s);
    for (const [end, used] of [["quits", 3], ["is refunded", 2], ["files", 3]] as const) {
      for (const when of ["in flight", "after it"]) {
        s.filed = [];
        s.prior("OrbitQA", 30);
        const p = await open(new FakeStorage());
        await p.fly(1000);
        const score = s.hold(DAILY);
        s.on("/api/me", noProfile);
        await p.login();
        await p.launch();
        if (when === "in flight") {
          const screen = p.page.text();
          await score();
          check(`${end}, ${when}: the flight goes on`, p.hook.state === "playing" && p.page.text() === screen);
          check(`${end}, ${when}: both charged`, p.day.used === 3, p.day);
        }
        if (end === "quits") await p.quit();
        else await p.crash(500, end === "files" ? 42 : 10);
        if (when === "after it") await score();
        check(`${end}, ${when}: used ${used}`, p.day.used === used && p.left === 3 - used, [p.day, p.page.text()]);
        check(`${end}, ${when}: best is the filed one`, p.day.best.score === 1000 && p.day.best.rank === 7 && p.day.best.attempt === 2, p.day.best);
      }
    }
  },
  async "day: a profile between two replies"(s, open) {
    current(s);
    s.shell = true;
    for (const stored of ["AB", "BA"]) {
      for (const stale of [false, true]) {
        const tag = `stored ${stored}${stale ? ", profile from before" : ""}`;
        s.filed = [];
        const p = await app(s, open);
        s.prior("OrbitQA", 30);
        const sends: Record<string, ReturnType<Server["split"]>> = { A: s.split(), B: s.split() };
        await p.fly(1000, 40);
        await p.launch();
        const old = stale ? s.hold("/api/me") : null;
        if (old) await p.tell("orion-native-tier", { gold: false });
        await p.crash(500, 50);
        for (const x of stored) await sends[x]!.commit();
        await sends.B!.reply();
        if (old) await old();
        else await p.tell("orion-native-tier", { gold: false });
        // a count that may or may not hold the flight still out proves two; a newer one settles it
        check(`${tag}: ${stale ? "two or three" : "three"} so far`, (p.day.used === 3 || (stale && p.day.used === 2)) && p.day.best.score === 1000, p.day);
        await sends.A!.reply();
        check(`${tag}: still three`, p.day.used === 3 && same(p.day.best, { score: 1000, time: 40, maxMultiplier: 1, rank: 7, attempt: 2 }), p.day);
      }
    }
  },
  async "day: a late reply leaves practice alone"(s, open) {
    current(s);
    const storage = new FakeStorage();
    storage.setItem("orion.session", s.session("OrbitQA"));
    s.prior("OrbitQA", 30, 20);
    const p = await open(storage);
    const score = s.hold(DAILY);
    await p.fly(1000);
    check("the third flight is out, day done", p.day.used === 3 && p.left === 0 && p.slot === "Scoring…", p.slot);
    p.page.tap(/FLY UNRANKED/);
    await p.airborne();
    await p.crash(5_000_000);
    const screen = p.page.text(".gameover-screen");
    await score();
    check("practice result unchanged", p.page.text(".gameover-screen") === screen && !!p.page.button(/FLY UNRANKED/), p.page.text());
    check("the filed flight got its rank", same(p.day.best, { score: 1000, time: 42, maxMultiplier: 1, rank: 7, attempt: 3 }) && p.day.used === 3, p.day);
  },
  async "day: a refusal under a later result"(s, open) {
    current(s);
    const p = await filer(s, open, "flown");
    s.prior("OrbitQA", ...SEEDS);
    const first = s.hold(DAILY);
    const second = s.hold(DAILY);
    await p.fly(5_000_000);
    await p.fly(400);
    await first();
    const text = await p.share();
    check("the later result keeps its own slot and score", p.slot === "Scoring…" && /400 pts/.test(text) && /attempt/.test(text), [p.slot, text]);
    check("and is not lent the refused medal", !/MEDAL$/.test(p.page.text("#medal-earned")) && !p.page.$(".rv-tier.got") && !/COPPER|SILVER|GOLD/.test(text), [p.page.text("#medal-earned"), !!p.page.$(".rv-tier.got"), text]);
    // The later flight's own result is kept until its own reply (release-scores step 4: preserve later local results);
    // the Web parent put the server's 30 back at once. The count is the server's either way.
    check("count is the server's, the later flight keeps its own until answered", p.day.used === 3 && p.day.best?.score === 400 && p.day.best.attempt === 2 && p.left === 0, p.day);
    await second();
    // each is told the count once (409, nothing filed in its place) and refused at it: four sends, none stored (E1)
    check(
      "then refused too, once each",
      capSaid(p.slot) && p.day.used === 3 && same(p.day.best, bare(30)) && s.dailySends().join() === "file,file,file,file" && !s.filed.some((f) => f.score === 400 || f.score === 5_000_000),
      [p.slot, s.dailySends(), p.day],
    );
  },
  async "day: only the sign-in that sent it may write"(s, open) {
    current(s);
    s.shell = true;
    s.prior("VegaQA", 77);
    for (const refused of [false, true]) {
      for (const back of [false, true]) {
        const tag = `${refused ? "refused" : "filed"}, ${back ? "same pilot signed in again" : "another pilot"}`;
        s.filed = s.filed.filter((f) => f.pilot === "VegaQA");
        const p = await app(s, open);
        if (refused) s.prior("OrbitQA", ...SEEDS);
        const { commit, reply } = s.split();
        const sends = s.to(DAILY).length;
        await p.fly(1000);
        for (const pilot of back ? ["VegaQA", "OrbitQA"] : ["VegaQA"]) {
          p.page.storage.setItem("orion.session", s.session(pilot));
          await p.tell("orion-native-session", { signedIn: true });
        }
        const day = JSON.stringify(p.day);
        check(`${tag}: the day is theirs`, p.day.owner === (back ? "orbitqa" : "vegaqa"), p.day);
        await commit();
        const posts = p.posted.length;
        await reply();
        check(`${tag}: untouched, nothing exported`, JSON.stringify(p.day) === day && p.posted.length === posts, p.day);
        // "refused" is the count refusal (409, three filed elsewhere) of a send from before the switch: it is no
        // proof the pilot on now is capped, so it is neither sent again nor offered as a Retry
        check(`${tag}: one send, nothing sent again`, s.to(DAILY).length === sends + 1, s.dailySends());
        check(`${tag}: no Retry from the old sign-in's count refusal`, !refused || !p.retry, p.slot);
      }
    }
  },
  async "day: a tab that lost the device writes nothing"(s, open) {
    current(s);
    for (const refused of [false, true]) {
      s.filed = [];
      const p = await filer(s, open, "flown");
      if (refused) s.prior("OrbitQA", ...SEEDS);
      const score = s.hold(DAILY);
      await p.fly(1000);
      const day = { date: DAY, used: 1, best: { ...bare(77), attempt: 1 }, owner: "vegaqa" };
      p.page.storage.setItem("orion.session", s.session("VegaQA"));
      p.page.storage.setItem("orion.dailyAttempts", JSON.stringify(day));
      await score();
      check(`${refused ? "refused" : "filed"}: the other pilot's day is untouched`, JSON.stringify(p.day) === JSON.stringify(day), p.day);
    }
  },
  async "day: a launch from a stale tab is not the other pilot's"(s, open) {
    current(s);
    const p = await filer(s, open, "flown");
    await p.fly(1000);
    p.base();
    await p.page.run(300);
    const theirs = signInElsewhere(p, s, 5_000_000);
    for (const [end, time] of [["quit", 0], ["free", 10], ["flown", 42]] as const) {
      await p.launch();
      check(`${end}: launch not charged to them`, same(p.day, theirs), p.day);
      if (end === "quit") await p.quit();
      else await p.crash(600, time);
      check(`${end}: their day is as they left it`, same(p.day, theirs), p.day);
      if (end !== "free") continue;
      s.filed.pop(); // a free flight is sent, but not as a Daily: the board does not count it
      p.base();
      await p.page.run(300);
    }
    check("filed for the pilot who flew it, nobody else", s.filed.length === 2 && s.filed.every((f) => f.pilot === "OrbitQA"), s.filed);
    const text = await p.share();
    check("shared with its own number: filed, quit, then this", text.includes("attempt 3/3") && /600 pts/.test(text), text);
    check("and not with their medal", !/COPPER|SILVER|GOLD/.test(text) && !p.page.$(".rv-tier.got") && !/MEDAL$/.test(p.page.text("#medal-earned")), text);

    // a guest's tab
    const g = await open(new FakeStorage());
    await g.fly(700);
    const taken = signInElsewhere(g, s, 77);
    await g.launch();
    await g.crash(600);
    check("guest: nothing written on their day", same(g.day, taken), g.day);
    check("guest: still asked for a name, second attempt", g.live && (await g.share()).includes("attempt 2/3"), g.slot);
    await g.saveAs("NovaTest");
    check("guest: once saved here the day is the guest's", g.day.owner === "novatest" && g.day.best.score === 600 && s.filed.at(-1)!.pilot === "NovaTest", g.day);
  },
  async "day: the device changes hands in flight"(s, open) {
    current(s);
    for (const [end, time] of [["free", 10], ["flown", 42]] as const) {
      s.filed = [];
      const p = await filer(s, open, "flown");
      await p.launch();
      const theirs = signInElsewhere(p, s, 5_000_000);
      await p.crash(600, time);
      check(`another tab, ${end}: their day is untouched`, same(p.day, theirs), p.day);
      if (end === "free") continue;
      check("another tab: filed for who flew it", s.filed.length === 1 && s.filed[0]!.pilot === "OrbitQA", s.filed);
      const text = await p.share();
      check("another tab: its own attempt, none of their medal", text.includes("attempt 1/3") && !/COPPER|SILVER|GOLD/.test(text), text);

      // the same, with the patrol over before the flight is
      const late = await filer(s, open, "flown", LATE);
      await late.launch();
      late.page.now += 60_000;
      const next = signInElsewhere(late, s, 77, NEXT);
      await late.crash(600);
      check("another tab, after midnight: their new day is untouched", same(late.day, next), late.day);
    }
    s.shell = true;
    for (const named of [true, false]) {
      for (const [end, time] of [["free", 10], ["flown", 42]] as const) {
        const tag = `the app, ${named ? "pilot known" : "before /api/me"}, ${end}`;
        s.filed = [];
        s.prior("VegaQA", 5_000_000);
        const boot = named ? null : s.hold("/api/me");
        const p = await app(s, open);
        if (boot) {
          // QA holds a ranked launch until a held session's profile says what is left (budgetUnchecked), so the
          // Web parent's flight launched before /api/me cannot start: it waits, then flies, and VegaQA's own
          // profile is the one still out when the device changes hands.
          p.page.$(".launch")!.click();
          await p.page.run(500);
          check(`${tag}: the launch waits for the pilot's attempts`, p.hook.state !== "playing", p.hook.state);
          await boot();
          await p.airborne();
        } else await p.launch();
        const me = named ? null : s.hold("/api/me");
        p.page.storage.setItem("orion.session", s.session("VegaQA"));
        await p.tell("orion-native-session", { signedIn: true });
        if (me) await me();
        const theirs = p.day;
        check(`${tag}: their day is up`, theirs.owner === "vegaqa" && theirs.best.score === 5_000_000, theirs);
        await p.crash(600, time);
        check(`${tag}: best and count are theirs alone`, same(p.day, theirs), p.day);
        check(`${tag}: not filed for them`, s.filed.length === 1, s.filed);
        if (end === "free") continue;
        // The flight's pilot is known at launch, so it stays OrbitQA's: QA's Switch pilot recovery names who flew it
        // (release-scores step 2 keeps it). The Web parent offered VegaQA "Save this score as VegaQA?".
        check(
          `${tag}: they are asked`,
          /OrbitQA flew this run and you are signed in as VegaQA\./.test(p.slot) && !!p.page.button(/^Switch pilot$/, "#rank-line"),
          p.slot,
        );
        await p.share();
        const text: string = p.posted.findLast((m) => m.type === "share").text;
        check(`${tag}: its own attempt, none of their medal`, text.includes("attempt 1/3") && !/COPPER|SILVER|GOLD/.test(text), text);
      }
    }
  },
  async "day: the same pilot keeps playing"(s, open) {
    current(s);
    // signed in again from another tab: an older sign-in, but still this pilot's day
    const p = await filer(s, open, "flown");
    await p.fly(1000);
    p.page.storage.setItem("orion.session", s.session("OrbitQA"));
    await p.launch();
    check("a launch under the older sign-in is charged", p.day.used === 2 && p.day.owner === "orbitqa", p.day);
    await p.crash(50, 10);
    check("and handed back when it ends early", p.day.used === 1, p.day);
    await p.fly(2000);
    check("and its best kept", p.day.used === 2 && p.day.best.score === 2000 && p.day.best.attempt === 2, p.day);
    // in the app, a new session of the same pilot in mid-flight
    s.shell = true;
    for (const [time, used] of [[10, 0], [42, 1]] as const) {
      s.filed = [];
      const q = await app(s, open);
      await q.launch();
      q.page.storage.setItem("orion.session", s.session("OrbitQA"));
      await q.tell("orion-native-session", { signedIn: true });
      await q.crash(600, time);
      check(`new session in flight, ${time} s: used ${used}`, q.day.used === used && q.day.owner === "orbitqa", q.day);
      if (used) check("and its result filed and kept", s.filed.length === 1 && same(q.day.best, { score: 600, time: 42, maxMultiplier: 1, rank: 7, attempt: 1 }), q.day);
    }
    s.filed = [];
    const r = await app(s, open);
    await r.launch();
    s.prior("OrbitQA", 10, 20); // from another device meanwhile
    r.page.storage.setItem("orion.session", s.session("OrbitQA"));
    await r.tell("orion-native-session", { signedIn: true });
    await r.crash(50, 10);
    check("an early end never hands back what the server counted", r.day.used === 2, r.day);
    // a name given to the first flight while the second is up: both are that pilot's
    s.shell = false;
    s.filed = [];
    const g = await open(new FakeStorage());
    await g.fly(1000);
    const signup = s.hold("/api/auth/guest");
    g.page.type(g.name!, "NovaTest");
    g.page.key("Enter");
    await settle();
    await g.launch();
    await signup();
    await g.crash(2000);
    check("a signup in flight keeps both attempts and the better score", g.day.owner === "novatest" && g.day.used === 2 && g.day.best.score === 2000 && g.day.best.attempt === 2, g.day);
  },
  async "day: a guest's launches move to the pilot they are saved as"(s, open) {
    current(s);
    // the first save binds both flights; the new pilot's day can be claimed before, with or after that
    for (const [i, claim] of ["with the signup", "during its profile", "by the score reply"].entries()) {
      for (const [end, time] of [["free", 10], ["quit", 0], ["flown", 42]] as const) {
        const tag = `${claim}, ${end}`;
        const name = `Nova${end}${i}`; // a name belongs to the page that made it
        s.filed = [];
        const p = await handedOver(s, open, 1);
        await p.fly(600);
        const gate = s.hold(claim === "during its profile" ? "/api/me" : "/api/auth/guest");
        if (claim === "by the score reply") s.on("/api/me", noProfile);
        await p.saveAs(name);
        await p.launch();
        await gate();
        // By the score reply alone, no profile has confirmed the account: no day is written from its name, so the
        // page's budget and its own share come first, then the account is confirmed and the stored day checked.
        const unconfirmed = claim === "by the score reply";
        if (!unconfirmed) check(`${tag}: both flights are the new pilot's`, p.day.owner === name.toLowerCase() && p.day.used === 2, p.day);
        if (end === "quit") await p.quit();
        else await p.crash(500, time);
        const used = end === "free" ? 1 : 2;
        if (unconfirmed) {
          check(`${tag}: the page's budget, used ${used}`, p.left === 3 - used, [p.day, p.left]);
          if (end === "flown") check(`${tag}: the second shares as the second`, (await p.share()).includes("attempt 2/3"));
          await confirmed(p);
          check(`${tag}: confirmed, both flights are the new pilot's`, p.day.owner === name.toLowerCase(), p.day);
        }
        check(`${tag}: used ${used}`, p.day.used === used && p.left === 3 - used, [p.day, p.left]);
        check(`${tag}: the filed best is the first`, p.day.best.score === 600 && p.day.best.attempt === 1, p.day.best);
        if (end === "flown" && !unconfirmed) check(`${tag}: the second shares as the second`, (await p.share()).includes("attempt 2/3"));
      }
    }
    // the second result is up before the first has a pilot: its number was the old day's
    s.filed = [];
    const up = await handedOver(s, open, 1);
    await up.fly(600);
    const signup = s.hold("/api/auth/guest");
    await up.saveAs("NovaUp");
    await up.fly(900);
    await signup();
    check("second result up: renumbered in place", (await up.share()).includes("attempt 2/3") && up.day.used === 2 && up.left === 1, [up.day, up.left]);

    // an older server's reply says nothing of the day
    s.filed = [];
    const old = await handedOver(s, open, 1);
    await old.fly(600);
    const named = s.hold("/api/auth/guest");
    await old.saveAs("NovaOld");
    s.on(DAILY, () => ({ body: { best: 600, dailyRank: 7, worldRank: null, countryRank: null, newBadges: [] } }));
    await old.launch();
    await named();
    check("older server: first of two", old.day.used === 2 && old.day.best?.attempt === 1 && old.day.best.score === 600, old.day);
  },
  async "day: a moved launch is charged once, after what its pilot's day holds"(s, open) {
    current(s);
    // the pilot quit once in another tab, which the server never heard of
    const p = await handedOver(s, open, 2);
    await p.fly(600);
    p.page.storage.setItem("orion.dailyAttempts", JSON.stringify({ date: DAY, used: 1, best: null, owner: "vegaqa" }));
    await p.login("VegaQA", "password2");
    check("their own quit stays, and comes first", p.day.used === 2 && p.day.best.attempt === 2 && (await p.share()).includes("attempt 2/3"), p.day);

    // a send that fails, then Retry
    s.filed = [];
    const r = await handedOver(s, open, 2);
    await r.fly(600);
    s.on(DAILY, () => ({ status: 429, body: { error: "too many submissions" } }));
    await r.saveAs("NovaTest");
    check("busy: charged to the new pilot, as their first", !!r.retry && r.day.owner === "novatest" && r.day.used === 1 && (await r.share()).includes("attempt 1/3"), r.day);
    r.page.now += 61_000;
    r.retry!.click();
    await settle();
    check("Retry: still once", r.day.used === 1 && r.left === 2 && r.day.best.attempt === 1 && s.filed.filter((f) => f.pilot === "NovaTest").length === 1, r.day);

    // another tab takes the device before the reply: their day is theirs, the share has its own number
    s.filed = [];
    const t = await handedOver(s, open, 2);
    await t.fly(600);
    s.on("/api/me", noProfile);
    const score = s.hold(DAILY);
    await t.saveAs("BoltQA");
    const theirs = signInElsewhere(t, s, 77);
    await score();
    check("device lost: their day is untouched", same(t.day, theirs), t.day);
    check("device lost: shared by the server's number", (await t.share()).includes("attempt 1/3"));
  },
  async "day: a profile that lands under the result renumbers its flight"(s, open) {
    current(s);
    s.shell = true;
    for (const [prior, nth] of [[0, 1], [1, 2]] as const) {
      s.filed = [];
      const p = await app(s, open);
      await p.fly(100);
      await p.fly(200);
      p.base();
      await p.page.run(300);
      if (prior) s.prior("VegaQA", 10);
      const profile = s.hold("/api/me");
      p.page.storage.setItem("orion.session", s.session("VegaQA"));
      await p.tell("orion-native-session", { signedIn: true });
      await p.fly(600);
      await profile();
      check(`${prior} prior: the day and its best`, p.day.owner === "vegaqa" && p.day.used === nth && p.day.best.score === 600 && p.day.best.attempt === nth, p.day);
      await p.share();
      const text: string = p.posted.findLast((m) => m.type === "share").text;
      check(`${prior} prior: shared as attempt ${nth}`, text.includes(`attempt ${nth}/3`), text);
    }
  },
  async "day: the same numbers from two pilots"(s, open) {
    current(s);
    s.shell = true;
    for (const refused of [false, true]) {
      s.filed = [];
      s.prior("VegaQA", 10, 20);
      const p = await app(s, open);
      await p.fly(600);
      p.base();
      await p.page.run(300);
      p.page.storage.setItem("orion.session", s.session("VegaQA"));
      await p.tell("orion-native-session", { signedIn: true });
      if (!refused) {
        await p.fly(600);
        check("filed: the third, not the other pilot's first", p.day.used === 3 && same(p.day.best, { score: 600, time: 42, maxMultiplier: 1, rank: 7, attempt: 3 }), p.day);
        continue;
      }
      // an older server's refusal says neither count nor best: the flight itself is what is dropped
      s.on(DAILY, () => ({ status: 429, body: { error: CAPPED } }));
      await p.fly(600);
      check("refused: gone from the day, though the other pilot filed the same", same(p.day.best, bare(20)) && p.day.used === 3, p.day);
    }
    // a guest's flight stays theirs to match once they sign in
    s.shell = false;
    s.filed = [];
    const g = await filing(s, open, "login", SEEDS.slice(0, 2), 600);
    await confirmed(g); // the day is the account's once its profile confirms it, not by callsign alone
    check("a guest's flight filed after sign-in takes its place in the day", g.day.used === 3 && g.day.best.attempt === 3 && g.day.best.time === 42, g.day);
  },
  async "day: sent before midnight, numbered by the patrol it is filed on"(s, open) {
    current(s);
    const busy: Handler = () => ({ status: 429, body: { error: "too many submissions" } });
    const turn = (p: Pilot): void => {
      p.page.now += 61_000;
      s.today = NEXT;
    };
    const start = async (): Promise<Pilot> => {
      s.filed = [];
      s.today = DAY;
      s.prior("OrbitQA", 10);
      return filer(s, open, "flown", LATE);
    };
    // third before it, first after it, by Retry
    let p = await start();
    await p.fly(500);
    s.on(DAILY, busy);
    await p.fly(600);
    check("third of its day while it waits", (await p.share()).includes("attempt 3/3") && !!p.retry, p.day);
    turn(p);
    p.retry!.click();
    await settle();
    let text = await p.share();
    // E3 (release-scores step 3): a flight stays its launch patrol's. Retried after that patrol closed, the server
    // refuses it as closed, so it stays the third of Dec 19, unranked, and the new patrol is not charged. The Web
    // parent let the server file it as the first of the new patrol.
    const ownPatrol = (t: string): boolean => t.includes("attempt 3/3") && t.includes(`Patrol #${number(DAY)}\n`) && !/today|#7/.test(t);
    const notCharged = (): boolean => p.day.date === DAY ? p.day.used === 3 : p.day.used === 0;
    check("by Retry: still the third of its own patrol, unranked", ownPatrol(text) && /Dec 19 patrol has closed/.test(p.slot) && !p.retry, [text, p.slot]);
    // dated explicitly (brief: no omitted date): every send names the patrol its flight was launched on
    check("by Retry: the new day not charged, dated for its patrol", notCharged() && !s.filed.some((f) => f.score === 600) && s.to(DAILY).every((c) => c.body.dailyDate === DAY), p.day);

    // two on their way at once, answered in either order
    for (const answered of ["AB", "BA"]) {
      p = await start();
      const sends: Record<string, ReturnType<Server["split"]>> = { A: s.split(), B: s.split() };
      await p.fly(500);
      await p.fly(600);
      check(`${answered}: third on the way`, (await p.share()).includes("attempt 3/3"));
      turn(p);
      await sends.A!.commit();
      await sends.B!.commit();
      await sends[answered[0]!]!.reply();
      text = await p.share();
      check(`${answered}: the other flight's reply does not touch the one in front`, ownPatrol(text), text);
      await sends[answered[1]!]!.reply();
      text = await p.share();
      // both filed after their patrol closed: refused as closed (E3), the one in front still its patrol's third
      check(`${answered}: both stay their own patrol's, the new one not charged`, ownPatrol(text) && notCharged() && !s.filed.some((f) => f.score >= 500), [text, p.day]);
    }
    // a flight launched since keeps its place behind it
    p = await start();
    const send = s.split();
    await p.fly(500);
    turn(p);
    await p.launch();
    await send.commit();
    await send.reply();
    await p.crash(600);
    text = await p.share();
    // the earlier flight was refused as Dec 19's (closed), so the one launched since is the new patrol's first (E3)
    check("launched since: first of the new patrol", text.includes("attempt 1/3") && text.includes(`Patrol #${number(NEXT)}\n`) && p.day.date === NEXT && p.day.used === 1, [text, p.day]);
  },
  async "day: a best from elsewhere shows no time or peak"(s, open) {
    current(s);
    for (const v3 of [false, true]) {
      s.shell = v3;
      const tag = v3 ? "v3" : "current";
      const p = await filing(s, open, "flown", SEEDS, 62);
      // the refused flight offers no Share (QA, release-scores step 4); the Web parent shared it with its own time and peak
      check(`${tag}: the refused flight offers no Share`, !p.page.$(".gameover-actions .share-btn"));
      p.base();
      await p.page.run(300);
      check(`${tag}: lobby shows the score alone`, p.page.text(".lobby-score") === "30" && !p.page.$(".lobby-meta .time"), p.page.text(".lobby-result"));
      const text = await p.shareLobby();
      check(`${tag}: so does its share`, /\n30 pts(\n|  ·)/.test(text) && !/⏱|\d:\d\d|peak|attempt/.test(text), text);

      const q = await filing(s, open, "flown", [30], 1000);
      q.base();
      await q.page.run(300);
      check(`${tag}: a flight from here keeps its time`, q.page.text(".lobby-meta .time") === "0:42", q.page.text(".lobby-result"));
      const own = await q.shareLobby();
      check(`${tag}: and its ×1.0 peak`, /⏱ 0:42 {2}· {2}1,000 pts {2}· {2}×1\.0 peak/.test(own) && /attempt 2\/3/.test(own), own);
    }
  },
  async "day: filed on the day the server says"(s, open) {
    current(s);
    for (const next of [false, true]) {
      const after = next ? "with a flight since" : "alone";
      // sent before midnight, stored after it
      s.filed = [];
      s.calls = [];
      s.today = DAY;
      let p = await filer(s, open, "flown", LATE);
      let send = s.split();
      await p.fly(1000);
      p.page.now += 60_000;
      s.today = NEXT;
      if (next) await p.launch();
      await send.commit();
      await send.reply();
      // E3 (release-scores step 3): the flight stays dated to the patrol it was launched on. Filed after that patrol
      // closed, the server refuses it as closed: not ranked, nothing stored, and the new day is never charged for it.
      // The Web parent let the server re-date it to the new patrol and charged it there.
      check(
        `stored after midnight, ${after}: refused as closed, the new day not charged for it`,
        s.dailySends().join() === "file" && s.filings()[0]!.body.dailyDate === DAY && !s.filed.some((f) => f.score === 1000) &&
          (p.day.date === NEXT ? p.day.used === (next ? 1 : 0) && !p.day.best : p.day.date === DAY && p.day.used === 1),
        [s.dailySends(), p.day],
      );
      check(`stored after midnight, ${after}: its own patrol keeps it unranked`, next || (p.day.date === DAY && p.day.best?.score === 1000 && p.day.best.rank === null), p.day.best);
      if (!next) {
        const text = await p.share();
        check(
          "shared as its own patrol, unranked",
          text.includes(`Patrol #${number(DAY)}\n`) && !/today|#7/.test(text) && /Dec 19 patrol has closed/.test(p.slot) && !p.retry,
          [text, p.slot],
        );
      }
      // stored before midnight, answered after it
      for (const refused of [false, true]) {
        s.filed = [];
        s.today = DAY;
        p = await filer(s, open, "flown", LATE);
        if (refused) s.prior("OrbitQA", ...SEEDS);
        send = s.split();
        await p.fly(1000);
        await send.commit();
        p.page.now += 60_000;
        s.today = NEXT;
        if (next) await p.launch();
        const day = p.day;
        await send.reply();
        // Filed before midnight, so ranked on its own patrol (E3): that patrol's record may take its rank, but no
        // count moves and the new day is left alone. The Web parent compared the whole record, rank included.
        const kept = next
          ? JSON.stringify(p.day) === JSON.stringify(day) && p.day.used === 1
          : p.day.date === DAY && p.day.used === day.used && p.day.best?.score === day.best?.score && p.day.best?.attempt === day.best?.attempt;
        check(`${refused ? "refused" : "stored"} before midnight, ${after}: the new day is left alone`, kept, [day, p.day]);
        if (!next) check(`${refused ? "refused" : "stored"} before midnight: no rank for today`, !/#7 today/.test(await p.share()), p.slot);
      }
    }
  },
  async "day: a busy server keeps Retry, and stray keys keep the score"(s, open) {
    current(s);
    const busy: Handler = () => ({ status: 429, body: { error: "too many submissions" } });
    for (const path of ["login", "flown"] as const) {
      s.filed = [];
      s.calls = [];
      const p = await filer(s, open, path);
      s.prior("OrbitQA", 30);
      s.on(DAILY, busy);
      await p.fly(1000);
      if (path === "login") await p.login();
      check(`${path}: Retry, count not moved by a temporary limit`, !!p.retry && p.day.used === 1, [p.slot, p.day]);
      await p.page.run(1500);
      check(`${path}: no promise that Space flies`, !/Space to fly/.test(p.page.text()));
      await p.pressSpace();
      p.page.key("Enter");
      await p.page.run(1500);
      // nothing resent by a key: a login that did not know the count asked for it first (E1, "ask,file")
      const sends = path === "login" ? "ask,file" : "file";
      check(`${path}: Space and Enter on the page leave it up`, p.onResult && !!p.retry && p.flights === 1 && s.dailySends().join() === sends, [p.hook.state, s.dailySends()]);
      p.retry!.focus();
      p.page.key("Enter", 3);
      await settle();
      // the stored day is the account's once its profile confirms it (no claim by callsign alone)
      if (path === "login") await confirmed(p);
      check(`${path}: Retry files it once`, s.filed.length === 2 && p.day.used === 2 && p.day.best.attempt === 2 && !p.retry, p.day);
      await p.page.run(1500);
      check(`${path}: Space offered again`, /Space to fly/.test(p.page.text()));
      await p.pressSpace();
      await p.airborne();
      check(`${path}: and flies`, p.day.used === 3 && p.flights === 2, p.day);
    }
    const p = await filer(s, open, "login");
    s.on(DAILY, busy);
    await p.fly(1000);
    await p.login();
    await p.launch();
    check("Fly again still leaves a waiting score behind on purpose", p.hook.state === "playing" && p.flights > 0);
  },
  async "day: busy, then the limit"(s, open) {
    current(s);
    const p = await filer(s, open, "flown");
    s.on(DAILY, () => ({ status: 429, body: { error: "too many submissions" } }));
    await p.fly(1000);
    s.prior("OrbitQA", ...SEEDS);
    const retry = p.retry!;
    retry.focus();
    p.page.key("Enter");
    await settle();
    check("Retry gives way to the limit", !p.retry && capSaid(p.slot) && p.day.used === 3 && same(p.day.best, bare(30)), p.day);
    check("the key that pressed it presses nothing else", p.page.document.activeElement.id === "rank-line", p.page.document.activeElement.id);
    p.page.key("Enter");
    p.page.key("Space");
    await p.page.run(400);
    check("nor does one right behind it", p.onResult && p.flights === 1, p.hook.state);
  },
  // QA's next action keeps the focus (result-board "focus stays on what flies next"): a ranked Fly again that the
  // reply turns into Fly unranked hands it to that replacement. A Retry replaced by the cap still goes to its slot.
  async "day: a button that changes under the focus hands it to its replacement"(s, open) {
    current(s);
    const p = await filer(s, open, "flown");
    s.prior("OrbitQA", 30, 20);
    const score = s.hold(DAILY);
    await p.fly(1000);
    const again = p.page.button(/Fly again/i)!;
    again.focus();
    await score();
    const unranked = p.page.button(/FLY UNRANKED/);
    check("gone, focus on Fly unranked", !again.isConnected && !!unranked && p.page.document.activeElement === unranked, [p.page.document.activeElement.id, p.page.document.activeElement.className]);

    s.filed = [];
    const q = await filer(s, open, "flown");
    s.prior("OrbitQA", 30);
    const one = s.hold(DAILY);
    await q.fly(1000);
    const still = q.page.button(/Fly again/i)!;
    still.focus();
    await one();
    check("a new number alone keeps the button and its focus", still.isConnected && q.page.document.activeElement === still && q.left === 1, q.page.text(".gameover-actions"));
  },
  async "day: an unclear reply proves nothing"(s, open) {
    current(s);
    for (const [label, spoil] of [
      ["lost after it was stored", { lost: true }],
      ["cut", { cut: true }],
      ["500", { status: 500, body: {} }],
      ["bare 429", { status: 429, body: {} }],
    ] as const) {
      s.filed = [];
      s.calls = [];
      const p = await filer(s, open, "login");
      s.on(DAILY, (c) => (s.rules(c), spoil));
      await p.fly(1000);
      await p.login();
      // An unknown outcome keeps a Retry that sends the frozen count again (release-save-decisions, One sender);
      // the Web parent ended here with no Retry. Either way nothing is resent by itself and the day is as it was.
      check(
        `${label}: Retry to check, not resent, day as it was`,
        !!p.retry && /^Score not confirmed\. It may already be saved\. Retry to check\./.test(p.slot) && s.dailySends().join() === "ask,file" && p.day.used === 1 && p.day.best.score === 1000 && p.day.best.rank === null,
        [p.slot, s.dailySends(), p.day],
      );
      p.retry!.click();
      await settle();
      const [first, again] = s.filings();
      check(
        `${label}: Retry asks with the same count, finds the score stored and charges nothing more`,
        s.dailySends().join() === "ask,file,file" && again?.body.filedBefore === first!.body.filedBefore && s.filed.length === 1 && !p.retry && /may already be saved/.test(p.slot) && p.day.used === 1 && p.day.best.score === 1000,
        [p.slot, s.dailySends(), p.day],
      );
      if ("lost" in spoil) continue; // the page is offline now: its next flight is not a ranked one
      await p.fly(500);
      check(`${label}: the next reply counts it once`, p.day.used === 2 && p.day.best.score === 1000 && s.filed.length === 2, p.day);
    }
  },
  async "day: an older server"(s, open) {
    // no facts in its replies: the exact sentence is the only sign of the limit
    s.fairness = true;
    const cap: Handler = () => ({ status: 429, body: { error: CAPPED } });
    const p = await filer(s, open, "flown");
    await p.fly(30, 20);
    const known = p.day.best;
    check("filed and ranked as before", known.rank === 7 && p.day.used === 1, p.day);
    s.on(DAILY, cap);
    await p.fly(5_000_000);
    check("limit: full day, no Retry, the known best back", p.day.used === 3 && same(p.day.best, known) && !p.retry && capSaid(p.slot) && p.left === 0, p.day);
    // QA offers no Share on a capped result at all (release-scores step 4), stricter than "nothing shared as ranked"
    check("and nothing shared as ranked", !p.page.$(".gameover-actions .share-btn"));

    s.filed = [];
    const q = await filer(s, open, "flown");
    s.on(DAILY, cap);
    await q.fly(1000);
    check("no best known: none claimed", q.day.used === 3 && q.day.best === null, q.day);

    s.on(DAILY, () => ({ status: 429, body: {} }), () => ({ status: 429, body: { error: "slow down" } }));
    const r = await filer(s, open, "flown");
    await r.fly(1000);
    r.page.tap(/^Retry$/, "#rank-line");
    await settle();
    check("any other 429 is not the limit", !!r.retry && r.day.used === 1 && r.day.best.score === 1000, [r.slot, r.day]);
  },
  async "day: facts that cannot be read are ignored whole"(s, open) {
    s.fairness = true;
    const ok = { best: 1000, dailyRank: 7, worldRank: null, countryRank: null, newBadges: [] };
    for (const daily of [null, "3", {}, { date: DAY }, { date: DAY, used: "3", best: 30 }, { date: DAY, used: -1, best: 30 }, { date: DAY, used: 1.5, best: 30 }, { date: DAY, used: 3, best: null }, { date: "today", used: 3, best: 30 }]) {
      const p = await filer(s, open, "flown");
      s.on(DAILY, () => ({ body: { ...ok, daily } }));
      await p.fly(1000);
      check(`filed with ${JSON.stringify(daily)}`, p.day.used === 1 && p.day.best.score === 1000 && p.day.best.rank === 7 && p.left === 2, p.day);
    }
  },
  async "day: a lobby in front is corrected in place"(s, open) {
    current(s);
    for (const v3 of [false, true]) {
      s.shell = v3; // on the website this only turns the newer lobby on
      for (const n of [1, 2, 3]) {
        const tag = `${v3 ? "v3" : "current"}, ${n} prior`;
        s.filed = [];
        const p = await filer(s, open, "flown");
        s.prior("OrbitQA", ...SEEDS.slice(0, n));
        const score = s.hold(DAILY);
        await p.fly(1000);
        p.base();
        await p.page.run(300);
        const lobby = p.page.$(LOBBY)!;
        check(`${tag}: as launched`, p.left === 2, p.page.text(LOBBY));
        const launch = p.page.$(".launch")!;
        launch.focus();
        const boards = s.to("/api/leaderboard/daily").length;
        await score();
        check(`${tag}: same lobby, new count`, p.page.$(LOBBY) === lobby && p.left === Math.max(0, 2 - n), p.page.text(LOBBY));
        check(`${tag}: best`, p.page.text(".lobby-score") === (n === 3 ? "30" : "1,000"), p.page.text(".lobby-score"));
        check(`${tag}: no refetch, no popup`, s.to("/api/leaderboard/daily").length === boards && !p.page.$("#patrol-complete-catcher"));
        check(`${tag}: the focused button is never swapped for another`, n === 1 ? p.page.document.activeElement === launch : p.page.document.activeElement.localName !== "button", p.page.document.activeElement.className);
      }
    }
    // another screen is up: it stays, and the way back paints the new day
    s.shell = false;
    s.filed = [];
    const p = await filer(s, open, "flown");
    s.prior("OrbitQA", 30, 20);
    const score = s.hold(DAILY);
    await p.fly(1000);
    p.base();
    await p.page.run(300);
    p.page.tap(/FULL BOARD/);
    const board = p.page.$(".full-board")!;
    await score();
    check("the open board stays up", p.page.$(".full-board") === board);
    p.back();
    check("and Back shows the day done", p.left === 0, p.page.text(LOBBY));
  },
  async "day: switches and other flights"(s, open) {
    current(s);
    s.fairness = false;
    const off = await filing(s, open, "flown", SEEDS.slice(0, 2), 1000);
    check("fairness off: done, and no practice to offer", off.day.used === 3 && off.left === 0 && !off.page.button(/FLY UNRANKED/), off.page.text(".gameover-actions"));

    s.gold.add("OrbitQA");
    const gold = await filing(s, open, "flown", SEEDS, 1000);
    check("unlimited: filed past three, never locked", gold.day.used === 4 && gold.day.best.attempt === 4 && !!gold.page.button(/Fly again/i), [gold.day, gold.page.text(".gameover-actions")]);
    await gold.launch();
    check("unlimited: and flies on", gold.day.used === 5, gold.day);

    await gold.quit();
    // taken after the quit: QA records a quit in today's day once (quits), which the Web parent did not
    const day = JSON.stringify({ ...gold.day });
    gold.page.$(".lobby-patrols-card button")!.click();
    await settle();
    const past = gold.page.document.querySelectorAll("#ui button").filter((b) => /this patrol/i.test(b.textContent)).at(-1);
    if (!past) throw new Error(`no past patrol: ${gold.page.text()}`);
    s.on(DAILY, () => ({ body: { best: 5, dailyRank: 2, worldRank: null, countryRank: null, newBadges: [], daily: { date: "2026-12-18", used: 9, best: 8_000_000 } } }));
    past.click();
    await gold.airborne();
    await gold.crash(700);
    check("a past patrol changes nothing today", JSON.stringify(gold.day) === day && !!s.to(DAILY).at(-1)!.body.dailyDate, gold.day);
    gold.page.tap(/^Fly again/i, ".gameover-actions");
    await gold.airborne();
    await gold.crash(50, 5);
    check("nor hands back an attempt when it ends early", JSON.stringify(gold.day) === day, gold.day);

    s.gold.clear();
    s.filed = [];
    s.calls = [];
    const free = await filer(s, open, "flown");
    await free.fly(50, 10);
    check("an early end is free and never sent as a Daily", free.day.used === 0 && s.to(DAILY).every((c) => !c.body.daily), free.day);
  },
  async "day: the app gets the corrected day"(s, open) {
    current(s);
    s.shell = true;
    for (const n of [2, 3]) {
      s.filed = [];
      const p = await app(s, open);
      s.prior("OrbitQA", ...SEEDS.slice(0, n));
      const score = s.hold(DAILY);
      await p.fly(1000);
      const days = (): any[] => p.posted.filter((m) => m.type === "session").map((m) => JSON.parse(m.dailyAttempts));
      const before = days().length;
      await score();
      const sent = days();
      check(`${n} prior: one export, of the corrected day`, sent.length === before + 1 && same(sent.at(-1), p.day) && p.day.used === 3, sent.at(-1));
      const b = sent.at(-1).best;
      check(`${n} prior: every number the app decodes is there`, Number.isInteger(b.score) && Number.isInteger(b.attempt) && b.attempt === (n === 3 ? 0 : 3) && typeof b.time === "number" && typeof b.maxMultiplier === "number", b);
    }
  },

  // --- 12. a past patrol flown today ---
  async "past patrol: its own result, today's record untouched"(s, open) {
    current(s);
    s.gold.add("OrbitQA");
    const p = await filer(s, open, "flown");
    await p.fly(5_000_000);
    const live = p.day;
    check("today: gold, ranked", live.best?.rank === 7 && live.used === 1 && /GOLD/.test(await p.share()), live);
    // below, level with and above today's best, with the day's facts missing, whole and unreadable
    const facts = [undefined, (date: string) => ({ date, used: 1, best: 1 }), () => ({ date: 7, used: "x" })];
    for (const [i, score] of [100, 5_000_000, 6_000_000].entries()) {
      p.base();
      await p.page.run(300);
      await openPast(p);
      const reply = s.hold(DAILY, (c) => pastReply(c, facts[i]));
      await p.crash(score, 51);
      const { dailyDate } = s.to(DAILY).at(-1)!.body;
      check(`${score}: filed on its own patrol`, dailyDate < DAY, dailyDate);
      check(`${score}: today as it was before the reply`, same(p.day, live), p.day);
      if (score === 100) {
        check("no borrowed medal", !p.page.$(".rv-tier.got") && !/MEDAL$/.test(p.page.text("#medal-earned")), p.page.text("#medal-earned"));
        check("its goal is its own next medal", !/Next up|best today/.test(p.page.text()) && (s.layout === "original" ? /pts to COPPER/.test(p.page.text("#medal-earned")) : true), p.page.text("#medal-earned"));
      }
      await reply();
      check(`${score}: today as it was after the reply`, same(p.day, live), p.day);
      check(`${score}: that board's rank and date`, p.slot.includes("#2") && /Dec \d+ board/.test(p.slot), p.slot);
      const text = await p.share();
      check(`${score}: shared as its own patrol`, text.startsWith(`ORION Patrol #${number(dailyDate)}\n`) && !/attempt |today/.test(text), text);
      check(`${score}: shared with its own medal`, /GOLD/.test(text) === score > 100 && !/COPPER|SILVER/.test(text), text);
    }
    await p.launch();
    await p.crash(50, 5);
    check("an early end neither spends nor hands back", same(p.day, live), p.day);
    check("and is not counted against today", p.left === null && !!p.page.button(/^Fly again/i), p.page.text(".gameover-actions"));
    p.base();
    await p.page.run(300);
    const lobby = await p.shareLobby();
    check("the lobby still shares today", lobby.startsWith(`ORION Patrol #${number(DAY)}\n`) && /5,000,000 pts/.test(lobby) && /#7 today/.test(lobby) && /attempt 1\//.test(lobby), lobby);
  },
  async "past patrol: flies again after today's last attempt"(s, open) {
    current(s);
    s.gold.add("OrbitQA");
    s.prior("OrbitQA", 10, 20);
    const p = await filer(s, open, "flown");
    const live = s.hold(DAILY);
    await p.fly(1000);
    p.base();
    await p.page.run(300);
    await openPast(p);
    const past = s.hold(DAILY, (c) => pastReply(c));
    await p.crash(700);
    const again = (): boolean => p.left === null && !!p.page.button(/^Fly again/i, ".gameover-actions");
    const { dailyDate } = s.to(DAILY).at(-1)!.body;
    check("offered before any reply", again(), p.page.text(".gameover-actions"));
    await past();
    const slot = p.slot;
    const shared = await p.share();
    check("offered after its own", again() && slot.includes("#2"), [slot, p.page.text(".gameover-actions")]);
    await live();
    check("today corrected behind it", p.day.used === 3 && p.day.best?.score === 1000 && p.day.best.rank === 7, p.day);
    check("the past result stays", again() && p.slot === slot && (await p.share()) === shared, [p.slot, p.page.text(".gameover-actions")]);
    const day = p.day;
    s.on(DAILY, (c) => pastReply(c));
    await p.pressSpace();
    await p.airborne();
    await p.crash(800);
    // An archive patrol's count is not known here: each of its flights asks first, then files once with the real one.
    check("the same patrol flown again", s.dailySends().join() === "file,ask,file,ask,file" && s.filings()[2]!.body.dailyDate === dailyDate && same(p.day, day), [s.dailySends(), p.day]);
    p.base();
    await p.page.run(300);
    check("today's limit holds at Base", p.left === 0, p.page.text(LOBBY));
  },
  async "past patrol: refused offline, then today's Daily"(s, open) {
    current(s);
    s.gold.add("OrbitQA");
    const p = await filer(s, open, "flown");
    await p.fly(1000);
    const back = s.hold("/api/leaderboard/daily");
    p.base();
    await p.page.run(300);
    s.on("/api/me/daily-history", () => ({ lost: true }));
    const flights = p.flights;
    await pickPast(p);
    await p.page.run(1500);
    check("refused", p.hook.state === "menu" && p.flights === flights, p.hook.state);
    await back(); // a reply: online again
    p.back();
    await p.page.run(300);
    await p.fly(2000);
    // dated explicitly (brief: no omitted date): today's patrol, not the past one refused before it
    check("today's patrol flown and counted", p.day.used === 2 && p.day.best?.score === 2000 && s.to(DAILY).at(-1)!.body.dailyDate === DAY, p.day);
  },
  async "past patrol: what the app's page reports"(s, open) {
    current(s);
    s.gold.add("OrbitQA");
    const first = await filer(s, open, "flown");
    await first.fly(5_000_000);
    const live = first.day;
    const past = "2026-12-18";
    for (const [date, score, time] of [[past, 100, 51], [past, 6_000_000, 51], [past, 100, 5], [DAY, 100, 51]] as const) {
      const posted: any[] = [];
      // As WebPlay.swift: the app names a past patrol's date, and launches today's with none.
      const dated = date === DAY ? "" : `&date=${date}`;
      const p = await open(first.page.storage, NOON, { search: `?nativePlay=daily&nativeAuto=stick&goldPatrol=1${dated}`, native: (m) => posted.push(m) });
      await p.airborne();
      if (date === past) s.on(DAILY, (c) => pastReply(c));
      await p.crash(score, time);
      await settle();
      const over = posted.findLast((m) => m.type === "gameOver");
      const label = `${date} ${score} in ${time}s`;
      if (date === past) check(`${label}: today untouched`, same(p.day, live), p.day);
      if (time === 5) {
        check(`${label}: nothing to share`, over?.score === score && over.shareText === null, over);
        continue;
      }
      const gold = date === DAY || score > 100;
      check(`${label}: its medal`, over?.score === score && over.medal === (gold ? "gold" : null), over?.medal);
      const text: string = over?.shareText ?? "";
      check(`${label}: its patrol`, text.startsWith(`ORION Patrol #${number(date)}\n`) && /GOLD/.test(text) === gold, text);
      check(`${label}: an attempt only for today`, /attempt 2\/3/.test(text) === (date === DAY) && !/#\d+ today/.test(text), text);
    }
    // Today's date spelled out is a rehearsal tapped before midnight: the page goes back to Home, crew or not.
    const me = s.me.bind(s);
    for (const crew of [true, false]) {
      s.me = (pilot) => ({ ...me(pilot), clipInbox: crew });
      const label = `stale rehearsal${crew ? ", crew" : ""}`;
      const before = read(first.page.storage, "dailyAttempts");
      const filed = JSON.stringify(s.filed);
      s.calls = [];
      const posted: any[] = [];
      const p = await open(first.page.storage, NOON, { search: `?nativePlay=daily&nativeAuto=stick&goldPatrol=1&date=${DAY}`, native: (m) => posted.push(m) });
      const states = new Set<string>([p.hook.state]);
      for (let i = 0; i < 60; i++) {
        await p.page.run(100);
        states.add(p.hook.state);
      }
      check(`${label}: one leave, no result`, posted.filter((m) => m.type === "leave").length === 1 && !posted.some((m) => m.type === "gameOver"), posted.map((m) => m.type));
      check(`${label}: no takeoff`, !states.has("launching") && !states.has("playing"), [...states]);
      check(`${label}: no attempt spent`, p.day.used === 2 && read(p.page.storage, "dailyAttempts") === before, p.day);
      check(`${label}: no run token`, p.flights === 0, p.flights);
      check(`${label}: nothing filed`, !s.to(DAILY).length && !s.to("/api/scores").length && JSON.stringify(s.filed) === filed, s.calls.map((c) => c.path));
    }
  },

  // --- 13. a session that ends takes only itself along ---
  async "session: sign out leaves another tab's sign-in and this screen alone"(s, open) {
    current(s);
    for (const pilot of ["VegaQA", "OrbitQA"]) {
      for (const when of ["before", "during"]) {
        for (const lost of [false, true]) {
          const tag = `${pilot} ${when}${lost ? ", no reply" : ""}`;
          s.calls = [];
          const p = await filer(s, open, "flown");
          const { storage } = p.page;
          const mine = read(storage, "session");
          await openProfile(p);
          let theirs = "";
          const day = { date: DAY, used: 1, best: { ...bare(77), attempt: 1 }, owner: pilot.toLowerCase() };
          const arrive = (): void => {
            theirs = s.session(pilot);
            storage.setItem("orion.session", theirs);
            storage.setItem("orion.dailyAttempts", JSON.stringify(day));
          };
          if (when === "before") arrive();
          const reply = s.hold("/api/auth/logout", lost ? () => ({ lost: true }) : undefined);
          p.page.tap(/^Sign out$/);
          await settle();
          const sent = s.to("/api/auth/logout");
          check(`${tag}: only the earlier session is ended`, sent.length === 1 && sent[0]!.token === mine, sent);
          check(`${tag}: menu before the reply`, !!p.page.$(".launch"), p.page.text());
          if (when === "during") {
            check(`${tag}: this device is signed out before the reply`, !read(storage, "session"));
            arrive();
          }
          await p.launch();
          const screen = p.page.text();
          await reply();
          check(`${tag}: the reply leaves the flight alone`, p.hook.state === "playing" && p.page.text() === screen, p.page.text());
          check(`${tag}: their sign-in and day are kept`, read(storage, "session") === theirs && same(p.day, day), p.day);
          const next = await open(storage);
          await openProfile(next);
          check(`${tag}: they are signed in on a reload`, next.page.$("#ui input")?.value === pilot, next.page.text());
        }
      }
    }
  },
  async "session: a rejected sign-in at startup leaves a newer one alone"(s, open) {
    current(s);
    for (const pilot of [null, "VegaQA", "OrbitQA"]) {
      const tag = pilot ?? "nobody else";
      const storage = new FakeStorage();
      storage.setItem("orion.session", "expired");
      const me = s.hold("/api/me");
      const p = await open(storage);
      const theirs = pilot && s.session(pilot);
      if (theirs) storage.setItem("orion.session", theirs);
      await me();
      check(`${tag}: what the device holds`, read(storage, "session") === theirs, read(storage, "session"));
      await openProfile(p);
      check(`${tag}: this page is signed out, not adopted`, /PILOT LOGIN/.test(p.page.text()), p.page.text());
      if (!pilot) continue;
      const next = await open(storage);
      await openProfile(next);
      check(`${tag}: signed in on a reload`, next.page.$("#ui input")?.value === pilot, next.page.text());
    }
  },
  async "session: a late password upgrade never sells to the next pilot"(s, open) {
    current(s);
    const checkout = "/api/billing/checkout";
    for (const stays of [true, false]) {
      const tag = stays ? "same pilot" : "replaced";
      s.calls = [];
      // the fixture answers for the shop, and refuses: no page here ever gets a link to follow
      s.on(checkout, () => ({ status: 403, body: { error: "simulated stop" } }));
      const storage = new FakeStorage();
      storage.setItem("orion.session", s.session("NovaQA"));
      storage.setItem("orion.guestSecret", "key-NovaQA");
      const p = await open(storage);
      await p.tell("orion-open-gold-patrol-paywall", { source: "wingmates" });
      p.page.$(".paywall-plan")!.click();
      await settle();
      p.page.type(p.page.$("#ui input")!, "fixture-only");
      const save = s.hold("/api/me", () => ({ body: { user: { callsign: "NovaQA", country: "CA" } } }));
      p.page.tap(/^Save password & continue$/);
      await settle();
      check(`${tag}: password sent by the guest, nothing bought yet`, s.to("/api/me").at(-1)?.body.password === "fixture-only" && s.to("/api/me").at(-1)?.pilot === "NovaQA" && !s.to(checkout).length);
      if (stays) {
        await save();
        check(`${tag}: goes on to checkout`, s.to(checkout).length === 1 && s.to(checkout)[0]!.pilot === "NovaQA", s.to(checkout));
        continue;
      }
      p.back(); // to the paywall
      await p.page.run(200);
      p.back(); // to the menu
      await p.page.run(200);
      await openProfile(p);
      p.page.tap(/^Sign out$/);
      await settle();
      await openProfile(p);
      p.submitLogin("VegaQA", "password2");
      await settle();
      const held = read(storage, "session");
      check(`${tag}: next pilot signed in`, s.sessions.get(held ?? "") === "VegaQA");
      const screen = p.page.text();
      await save();
      check(`${tag}: no checkout`, !s.to(checkout).length, s.to(checkout));
      check(`${tag}: no paywall, same screen`, !p.page.$(".gold-patrol-paywall") && p.page.text() === screen, p.page.text());
      await openProfile(p);
      check(`${tag}: still the next pilot`, read(storage, "session") === held && p.page.$("#ui input")?.value === "VegaQA", p.page.text());
    }
  },
  async "session: an earlier pilot's lost edit never blocks the next score"(s, open) {
    current(s);
    const p = await filer(s, open, "flown");
    await openProfile(p);
    const edit = s.hold("/api/me", () => ({ lost: true }));
    p.page.tap(/^Save$/);
    await settle();
    check("edit sent by the earlier pilot", s.to("/api/me").at(-1)?.pilot === "OrbitQA", s.to("/api/me").at(-1));
    p.back();
    await p.page.run(200);
    await openProfile(p);
    p.page.tap(/^Sign out$/);
    await settle();
    await openProfile(p);
    p.submitLogin("VegaQA", "password2");
    await settle();
    await p.launch();
    await edit();
    check("the flight goes on", p.hook.state === "playing", p.hook.state);
    await p.crash(520);
    await settle();
    check("filed once, for the next pilot", s.to(DAILY).length === 1 && s.filed.length === 1 && s.filed[0]!.pilot === "VegaQA" && s.filed[0]!.score === 520, s.filed);
    check("its rank is up", p.slot.includes("#7") && !/Scoring/.test(p.slot), p.slot);
  },
  async "session: only the sign-in held now is reported as rejected"(s, open) {
    current(s);
    s.shell = true;
    for (const replaced of [false, true]) {
      const tag = replaced ? "replaced" : "same pilot";
      const p = await app(s, open);
      const score = s.hold(DAILY, () => ({ status: 401, body: { error: "not signed in" } }));
      await p.fly(600);
      if (replaced) {
        p.page.storage.setItem("orion.session", s.session("VegaQA"));
        await p.tell("orion-native-session", { signedIn: true });
      }
      await score();
      const told = p.posted.filter((m) => m.type === "signedOut").length;
      check(`${tag}: what the app is told`, told === (replaced ? 0 : 1), told);
    }
  },
  async "session: deleting a guest takes its own sign-in and key"(s, open) {
    current(s);
    const p = await guest(s, open);
    const { storage } = p.page;
    const held = read(storage, "session");
    const key = read(storage, "guestSecret");
    await openProfile(p);
    const deletion = pressDelete(p, s, () => ({ status: 500, body: { error: "simulated failure" } }));
    await deletion.reply();
    check("a refused deletion keeps the profile, sign-in and key", /simulated failure/.test(p.page.text()) && p.page.$("#ui input")?.value === "NovaQA" && read(storage, "session") === held && read(storage, "guestSecret") === key && !!key, p.page.text());
    p.page.window.confirm = () => false;
    p.page.tap(/^Delete account$/);
    await settle();
    check("a declined question sends nothing", s.to("/api/me").length === deletion.sent.length + deletion.before);
    const again = pressDelete(p, s);
    check("asked once before the reply, for the pilot shown", again.prompts() === 1 && again.sent.length === 1 && again.sent[0]!.pilot === "NovaQA", again.sent);
    check("nothing dropped before the reply", read(storage, "session") === held && read(storage, "guestSecret") === key);
    await again.reply();
    check("sign-in and key gone, menu up", !read(storage, "session") && !read(storage, "guestSecret") && !!p.page.$(".launch"), p.page.text());
    await openProfile(p);
    check("signed out", /PILOT LOGIN/.test(p.page.text()), p.page.text());
  },
  async "session: deleting a password pilot lets the earlier guest return"(s, open) {
    current(s);
    const p = await guest(s, open);
    const { storage } = p.page;
    const key = read(storage, "guestSecret");
    await openProfile(p);
    p.page.tap(/^Sign out$/);
    await settle();
    await openProfile(p);
    p.submitLogin("VegaQA", "password2");
    await settle();
    await openProfile(p);
    const deletion = pressDelete(p, s);
    check("sent for the password pilot", deletion.sent.length === 1 && deletion.sent[0]!.pilot === "VegaQA", deletion.sent);
    await deletion.reply();
    check("signed out, the guest's key kept", !read(storage, "session") && !!key && read(storage, "guestSecret") === key);
    await p.fly(480);
    await p.saveAs("NovaQA");
    check("the guest is back and files", s.sessions.get(read(storage, "session") ?? "") === "NovaQA" && s.filed.some((f) => f.pilot === "NovaQA" && f.score === 480), p.slot);
  },
  async "session: a stale profile never asks or deletes"(s, open) {
    current(s);
    // a login given up on lands after the guest's save, under the guest's profile
    const p = await open();
    await p.fly(400);
    await p.openSignIn();
    const login = s.hold("/api/auth/login");
    p.submitLogin("VegaQA", "password2");
    p.back();
    await p.page.run(300);
    await p.saveAs("NovaQA");
    p.base();
    await p.page.run(300);
    await openProfile(p);
    await login();
    const { storage } = p.page;
    // the save as NovaQA was the newer choice: the given-up login's reply replaces nobody
    check("the given-up login keeps the guest on", s.sessions.get(read(storage, "session") ?? "") === "NovaQA" && p.page.$("#ui input")?.value === "NovaQA", p.page.text());
    // VegaQA's own fresh sign-in on this page, made behind the guest's profile
    await p.page.window.__orionApi.login("VegaQA", "password2");
    await settle();
    const held = read(storage, "session");
    const key = read(storage, "guestSecret");
    check("the earlier pilot is still shown", s.sessions.get(held ?? "") === "VegaQA" && p.page.$("#ui input")?.value === "NovaQA", p.page.text());
    const stale = pressDelete(p, s);
    check("replaced: not asked, nothing sent", !stale.prompts() && !stale.sent.length, stale.sent);
    // the stale screen leaves (QA's account screens: a press for a pilot no longer signed in only leaves),
    // and the profile opened next is the current pilot's
    check("replaced: the stale profile leaves, the sign-in and key stay", !!p.page.$(LOBBY) && read(storage, "session") === held && read(storage, "guestSecret") === key && !!key, p.page.text());
    await openProfile(p);
    check("replaced: the current profile is up", p.page.$("#ui input")?.value === "VegaQA", p.page.text());
    if (stale.sent.length) return;
    // the profile now up is the right one; leave it and open it again while the deletion is out
    const deletion = pressDelete(p, s, undefined, false);
    check("its own press asks and sends once", deletion.prompts() === 1 && deletion.sent.length === 1 && deletion.sent[0]!.pilot === "VegaQA", deletion.sent);
    p.back();
    await p.page.run(200);
    await openProfile(p);
    await stale.reply();
    const ended = pressDelete(p, s);
    check("signed out: not asked, nothing sent", !ended.prompts() && !ended.sent.length, ended.sent);
    // as above, the press on a profile whose pilot has gone only leaves it, here for Base signed out
    check("signed out: the profile leaves, nobody signed in", !!p.page.$(LOBBY) && /SIGN IN|PILOT LOGIN/.test(p.page.text()) && !read(storage, "session"), p.page.text());
  },
  async "session: a deletion leaves another tab's sign-in and key alone"(s, open) {
    current(s);
    // a key is dropped only if this page owned the device at the press and the same key is still there
    for (const [when, pilot, newKey, left] of [
      ["before", "VegaQA", false, true],
      ["before", "NovaQA", true, true],
      ["during", "VegaQA", false, false],
      ["during", "NovaQA", true, true],
    ] as const) {
      const tag = `${pilot} ${when}${newKey ? ", new key" : ""}`;
      s.guests.delete("NovaQA");
      const p = await guest(s, open);
      const { storage } = p.page;
      await openProfile(p);
      let theirs = "";
      const arrive = (): void => {
        theirs = s.session(pilot);
        storage.setItem("orion.session", theirs);
        if (newKey) storage.setItem("orion.guestSecret", "key-other");
      };
      if (when === "before") arrive();
      const deletion = pressDelete(p, s);
      check(`${tag}: sent for the pilot shown`, deletion.prompts() === 1 && deletion.sent.length === 1 && deletion.sent[0]!.pilot === "NovaQA" && deletion.sent[0]!.token !== (theirs || null), deletion.sent);
      if (when === "during") arrive();
      const day = p.day;
      await deletion.reply();
      const key = read(storage, "guestSecret");
      check(`${tag}: their sign-in and day are kept`, read(storage, "session") === theirs && same(p.day, day), p.day);
      check(`${tag}: the key`, key === (left ? (newKey ? "key-other" : "key-NovaQA") : null));
      check(`${tag}: this page goes to the menu`, !!p.page.$(".launch"), p.page.text());
      await openProfile(p);
      check(`${tag}: and is signed out`, /PILOT LOGIN/.test(p.page.text()), p.page.text());
    }
  },
  async "session: a key that arrives during a deletion is kept"(s, open) {
    current(s);
    const p = await guest(s, open);
    const { storage } = p.page;
    storage.removeItem("orion.guestSecret");
    await openProfile(p);
    const deletion = pressDelete(p, s);
    storage.setItem("orion.guestSecret", "key-arrived");
    await deletion.reply();
    check("signed out, the key kept", !read(storage, "session") && read(storage, "guestSecret") === "key-arrived");
  },
  async "session: a late deletion leaves the flight and the next pilot alone"(s, open) {
    current(s);
    for (const next of [null, "VegaQA", "NovaQA"]) {
      const tag = next ?? "same pilot";
      s.guests.delete("NovaQA");
      s.filed = [];
      const p = await guest(s, open);
      const { storage } = p.page;
      await openProfile(p);
      const deletion = pressDelete(p, s);
      p.back();
      await p.page.run(200);
      if (next) {
        await openProfile(p);
        p.page.tap(/^Sign out$/);
        await settle();
        if (next === "VegaQA") {
          await openProfile(p);
          p.submitLogin(next, "password2");
          await settle();
        } else {
          // the account was gone before its reply: the same name is a new pilot with a new key
          s.on("/api/auth/guest", () => {
            s.guests.set(next, "key-new");
            return { body: { token: s.session(next), user: { callsign: next, country: "CA" }, existing: false, guestSecret: "key-new" } };
          });
          await p.fly(450);
          await p.saveAs(next);
        }
      }
      const held = read(storage, "session");
      check(`${tag}: signed in before the reply`, s.sessions.get(held ?? "") === (next ?? "NovaQA"));
      await p.launch();
      const screen = p.page.text();
      await deletion.reply();
      check(`${tag}: the flight goes on`, p.hook.state === "playing" && p.page.text() === screen && !p.page.$(".launch"), p.page.text());
      check(`${tag}: the sign-in stored`, read(storage, "session") === (next ? held : null), read(storage, "session"));
      if (next === "NovaQA") check(`${tag}: the new pilot's key stays`, read(storage, "guestSecret") === "key-new");
      await p.crash(520);
      await settle();
      const filed = s.filed.filter((f) => f.score === 520);
      if (next) check(`${tag}: filed for the next pilot`, filed.length === 1 && filed[0]!.pilot === next, filed);
      else check(`${tag}: the result asks for a name`, p.live && !filed.length, p.slot);
    }
  },
  async "session: another pilot's deletion keeps a guest's late key"(s, open) {
    current(s);
    const p = await open();
    const { storage } = p.page;
    await p.fly(400);
    const signup = s.hold("/api/auth/guest");
    await p.saveAs("NovaQA");
    p.base();
    await p.page.run(300);
    await openProfile(p);
    p.submitLogin("VegaQA", "password2");
    await settle();
    await openProfile(p);
    const deletion = pressDelete(p, s);
    p.back();
    await p.page.run(200);
    await openProfile(p);
    p.page.tap(/^Sign out$/);
    await settle();
    await openProfile(p);
    p.submitLogin("OrbitQA", "password1");
    await settle();
    const held = read(storage, "session");
    await deletion.reply();
    await signup();
    check("the pilot signed in since stays", s.sessions.get(held ?? "") === "OrbitQA" && read(storage, "session") === held);
    check("the guest's only key is kept", read(storage, "guestSecret") === "key-NovaQA");
    check("the flight left behind is not filed", !s.filed.length, s.filed);
    await openProfile(p);
    p.page.tap(/^Sign out$/);
    await settle();
    await p.fly(480);
    await p.saveAs("NovaQA");
    check("the guest is back and files once", s.sessions.get(read(storage, "session") ?? "") === "NovaQA" && s.to(DAILY).length === 1 && s.filed.length === 1 && s.filed[0]!.pilot === "NovaQA" && s.filed[0]!.score === 480, s.filed);
  },
  async "session: a late startup repair never revives a deleted guest"(s, open) {
    current(s);
    /** An older guest's profile, up while the startup repair that fetches their first key is still out. */
    const repairing = async (tag: string) => {
      const { storage } = (await open()).page; // flown here before: the lobby is up while startup runs
      storage.setItem("orion.session", s.session("PriorQA"));
      const repair = s.hold("/api/auth/guest", () => ({
        body: { existing: true, user: { callsign: "PriorQA", country: "CA" }, token: s.session("PriorQA"), guestSecret: "first-key" },
      }));
      const asked = s.to("/api/auth/guest").length;
      const p = await open(storage);
      check(`${tag}: the repair is out`, s.to("/api/auth/guest").length === asked + 1 && !read(storage, "guestSecret"));
      await openProfile(p); // the lobby was painted signed out: the way back names the pilot
      p.back();
      await p.page.run(200);
      await openProfile(p);
      return { p, storage, repair };
    };
    // signing out is the control: that account still exists, so its first key is kept
    for (const [ending, next] of [["delete", null], ["delete", "VegaQA"], ["sign out", null]] as const) {
      const tag = `${ending}, then ${next ?? "nobody"}`;
      const { p, storage, repair } = await repairing(tag);
      if (ending === "delete") {
        const deletion = pressDelete(p, s);
        check(`${tag}: sent for the guest`, deletion.sent.length === 1 && deletion.sent[0]!.pilot === "PriorQA", deletion.sent);
        await deletion.reply();
      } else {
        p.page.tap(/^Sign out$/);
        await settle();
      }
      if (next) {
        await openProfile(p);
        p.submitLogin(next, "password2");
        await settle();
      }
      const held = read(storage, "session");
      check(`${tag}: signed in before the repair`, (s.sessions.get(held ?? "") ?? null) === next);
      await repair();
      check(`${tag}: the sign-in stored`, read(storage, "session") === held, read(storage, "session"));
      check(`${tag}: the key`, read(storage, "guestSecret") === (ending === "delete" ? null : "first-key"), read(storage, "guestSecret"));
      await openProfile(p);
      check(`${tag}: the pilot on this page`, next ? p.page.$("#ui input")?.value === next : /PILOT LOGIN/.test(p.page.text()), p.page.text());
    }
    // the repair answers first: the new sign-in and first key it brought are the deleted guest's too
    const signOut = async (p: Pilot): Promise<void> => {
      if (!p.page.$(".launch")) p.back();
      await p.page.run(200);
      await openProfile(p);
      p.page.tap(/^Sign out$/);
      await settle();
    };
    for (const then of ["nothing", "refused", "other tab", "later login", "signed out before the repair"] as const) {
      const tag = `repair first, ${then}`;
      const { p, storage, repair } = await repairing(tag);
      const asked = read(storage, "session");
      const deletion = pressDelete(p, s, () => (then === "refused" ? { status: 403, body: { error: "simulated refusal" } } : { body: { ok: true } }));
      check(`${tag}: sent once, for the guest`, deletion.sent.length === 1 && deletion.sent[0]!.token === asked && deletion.sent[0]!.pilot === "PriorQA", deletion.sent);
      const left = then === "signed out before the repair";
      if (left) await signOut(p);
      await repair();
      const renewed = read(storage, "session");
      check(`${tag}: the repair is not held back`, read(storage, "guestSecret") === "first-key" && (left ? !renewed : renewed !== asked && s.sessions.get(renewed ?? "") === "PriorQA"), renewed);
      if (then === "other tab") {
        storage.setItem("orion.session", s.session("OrbitQA"));
        storage.setItem("orion.guestSecret", "key-other");
      }
      if (then === "later login") {
        await signOut(p);
        await openProfile(p);
        p.submitLogin("VegaQA", "password2");
        await settle();
        check(`${tag}: signed in before the reply`, s.sessions.get(read(storage, "session") ?? "") === "VegaQA");
      }
      const held = read(storage, "session");
      await deletion.reply();
      check(`${tag}: the sign-in stored`, read(storage, "session") === (then === "nothing" ? null : held), read(storage, "session"));
      check(`${tag}: the key`, read(storage, "guestSecret") === (then === "refused" ? "first-key" : then === "other tab" ? "key-other" : null), read(storage, "guestSecret"));
      if (then === "nothing" || then === "other tab") check(`${tag}: this page goes to the menu`, !!p.page.$(".launch"), p.page.text());
      if (!p.page.$(".launch")) p.back();
      await p.page.run(200);
      await openProfile(p);
      const pilot = then === "refused" ? "PriorQA" : then === "later login" ? "VegaQA" : null;
      check(`${tag}: the pilot on this page`, pilot ? p.page.$("#ui input")?.value === pilot : /PILOT LOGIN/.test(p.page.text()), p.page.text());
    }
    // the renewed sign-in is the dead one if storage would not give it up: launches after it count
    const { p, storage, repair } = await repairing("renewed, removal failed");
    const deletion = pressDelete(p, s);
    await repair();
    const renewed = read(storage, "session");
    const failed = failOnce(storage, "removeItem");
    await deletion.reply();
    check("renewed, removal failed: that token stays, its key goes", failed() && !!renewed && read(storage, "session") === renewed && !read(storage, "guestSecret"));
    const flown = p.flights;
    await p.page.run(300);
    await p.launch();
    check("renewed, removal failed: the launch counts", p.flights === flown + 1 && p.day.used === 1, p.day);
  },
  async "session: overlapping sign-ins never choose a pilot for the score"(s, open) {
    current(s);
    const pilots = { password: "VegaQA", register: "NewQA", new: "GoogleQA", returning: "GoogleQA" };
    type Way = keyof typeof pilots;
    const country = /WHERE DO YOU FLY/;
    /** A sign-in form with Google on it, and what sends each way in with its profile held. */
    const form = async (fromResult: boolean) => {
      s.calls = [];
      s.filed = [];
      const p = await open();
      const google = p.google();
      if (fromResult) {
        await p.fly(400);
        await p.openSignIn();
      } else await openProfile(p);
      const send = async (way: Way) => {
        const profile = s.hold("/api/me");
        if (way === "password") p.submitLogin("VegaQA", "password2");
        else if (way === "register") {
          s.on("/api/auth/register", (c) => ({ body: { token: s.session(c.body.callsign), user: { callsign: c.body.callsign, country: "CA" } } }));
          p.page.tap(/^New pilot$/);
          const [name, word] = p.page.document.querySelectorAll("#ui input");
          p.page.type(name!, "NewQA");
          p.page.type(word!, "fixture-only");
          p.page.tap(/^Create pilot$/);
        } else google(way);
        await settle();
        check(`${way}: adopted, its profile still out`, s.sessions.get(read(p.page.storage, "session") ?? "") === pilots[way] && s.to("/api/me").at(-1)?.pilot === pilots[way]);
        return profile;
      };
      return { p, send };
    };
    for (const [first, second] of [["password", "new"], ["register", "new"], ["new", "password"], ["returning", "password"]] as [Way, Way][]) {
      const winner = pilots[second];
      const tag = `${first}, then ${second}`;
      const { p, send } = await form(true);
      const early = await send(first);
      const late = await send(second);
      // QA result-board ("the guest score goes once to the latest sign-in"): the older reply goes nowhere and
      // the login waits; the latest sign-in, completed with the form open, keeps its direct single save. (Web
      // asked "Save this score as" after each reply, with no country step.)
      await early();
      check(`${tag}: the first profile changes nothing, the login waits`, /PILOT LOGIN/.test(p.page.text()) && !s.to(DAILY).length && !country.test(p.page.text()), p.page.text());
      await late();
      if (second === "new") {
        check(`${tag}: the new pilot's own country step, nothing sent yet`, country.test(p.page.text()) && !s.to(DAILY).length, p.page.text());
        p.page.tap(/^Confirm$/);
        await settle();
      }
      check(`${tag}: saved once, for the pilot named`, p.onResult && s.filed.length === 1 && s.filed[0]!.pilot === winner && s.filed[0]!.score === 400, s.filed);
    }
    // the profiles cross: the sign-in that holds goes on at once, the replaced one then changes nothing
    {
      const { p, send } = await form(true);
      const early = await send("new");
      await (await send("password"))();
      check("crossed: the last sign-in files", p.onResult && s.filed.length === 1 && s.filed[0]!.pilot === "VegaQA", s.filed);
      await early();
      check("crossed: and only once", p.onResult && s.to(DAILY).length === 1 && !country.test(p.page.text()), p.page.text());
    }
    // no score waiting: the form stays until the sign-in that holds is done
    {
      const { p, send } = await form(false);
      const early = await send("new");
      const late = await send("password");
      await early();
      check("from the menu: the login waits", /PILOT LOGIN/.test(p.page.text()), p.page.text());
      await late();
      check("from the menu: then goes on", !!p.page.$(".launch") && !country.test(p.page.text()), p.page.text());
    }
    // Back was pressed, and the page has not left yet
    {
      const { p, send } = await form(true);
      const profile = await send("password");
      p.back();
      await profile();
      await p.page.run(200);
      check("leaving: asks before saving", p.onResult && p.slot.includes("Save this score as VegaQA") && !s.to(DAILY).length, p.page.text());
    }
  },
  async "session: a form never acts for a pilot it does not show"(s, open) {
    current(s);
    const me = s.me.bind(s);
    s.me = (pilot) => ({ ...me(pilot), stripeBilling: true }); // the profile offers Gold
    const checkout = "/api/billing/checkout";
    const edits = (): Call[] => s.to("/api/me").filter((c) => Object.keys(c.body).length);
    const quiet = (tag: string): void =>
      check(`${tag}: nothing sent`, !edits().length && !s.to("/api/auth/logout").length && !s.to(checkout).length && !s.to(DAILY).slice(filed).length, s.calls.slice(-3));
    let filed = 0;
    for (const [press, callsign] of [["Save", "VegaQA"], ["Save", "OrbitQA"], ["Set password", "VegaQA"], ["Sign out", "VegaQA"], ["Unlock Gold Patrol", "VegaQA"], ["Save password & continue", "VegaQA"]] as const) {
      const tag = `${press}, ${callsign} since`;
      s.calls = [];
      s.guests.clear();
      // a login given up on lands after another sign-in, under the form that one opened
      const p = await open();
      await p.fly(400);
      await p.openSignIn();
      const login = s.hold("/api/auth/login");
      p.submitLogin(callsign, callsign === "VegaQA" ? "password2" : "password1");
      p.back();
      await p.page.run(300);
      if (callsign === "VegaQA") await p.saveAs("NovaQA");
      else await p.login(); // the same pilot twice: the name cannot tell the two apart
      p.base();
      await p.page.run(300);
      const upgrade = press === "Save password & continue";
      if (upgrade) {
        await p.tell("orion-open-gold-patrol-paywall", { source: "wingmates" });
        p.page.$(".paywall-plan")!.click();
        await settle();
      } else await openProfile(p);
      const old = p.page.$("#ui input")!;
      const before = read(p.page.storage, "session");
      // the given-up login was overtaken by the save or login since: its reply replaces nobody
      await login();
      check(`${tag}: the given-up login replaces nobody`, read(p.page.storage, "session") === before && p.page.$("#ui input") === old);
      // the pilot's own fresh sign-in on this page, made behind the form
      await p.page.window.__orionApi.login(callsign, callsign === "VegaQA" ? "password2" : "password1");
      await settle();
      check(`${tag}: replaced under the same form`, read(p.page.storage, "session") !== before && p.page.$("#ui input") === old);
      filed = s.to(DAILY).length;
      for (const i of p.page.document.querySelectorAll("#ui input")) p.page.type(i, "fixture-only");
      p.page.button(new RegExp(`^${press}$`))!.click();
      await settle();
      quiet(tag);
      // a stale press only leaves (as the stale profile): the lobby for the pilot now signed in
      check(`${tag}: the way on`, upgrade ? !!p.page.$(".paywall-plan") : !!p.page.$(LOBBY) && p.page.$("#ui input") !== old && s.sessions.get(read(p.page.storage, "session") ?? "") === callsign, p.page.text());
    }
    // the country step after a new Google sign-in
    for (const press of ["Confirm", "Skip"]) {
      s.calls = [];
      filed = 0;
      const p = await open();
      const google = p.google();
      await p.fly(400);
      await p.openSignIn();
      const login = s.hold("/api/auth/login");
      p.submitLogin("VegaQA", "password2");
      google("new");
      await settle();
      await login();
      check(`${press}: the given-up login replaces nobody`, s.sessions.get(read(p.page.storage, "session") ?? "") === "GoogleQA" && !!p.page.button(new RegExp(`^${press}$`)), p.page.text());
      // the pilot's own fresh sign-in on this page, made behind the country step
      await p.page.window.__orionApi.login("VegaQA", "password2");
      await settle();
      p.page.tap(new RegExp(`^${press}$`));
      await settle();
      quiet(press);
      check(`${press}: asks before saving`, p.onResult && p.slot.includes("Save this score as VegaQA"), p.page.text());
    }
  },
  async "session: a login given up on keeps off the next screen"(s, open) {
    s.lobbyV3 = s.layout === "current";
    const checkout = "/api/billing/checkout";
    const id = (p: Pilot): string => p.page.text(".lobby-id-btn, .v3-id");
    const holder = (p: Pilot) => s.sessions.get(read(p.page.storage, "session") ?? "");
    /** The login the paywall asks for before it can sell anything. */
    const paywall = async (p: Pilot): Promise<void> => {
      await p.tell("orion-open-gold-patrol-paywall", { source: "wingmates" });
      p.page.$(".paywall-plan")!.click();
      await settle();
    };
    // Gold arrives with a profile that lands after Back: the same lobby, nothing read or spent twice
    {
      s.gold.add("VegaQA");
      const rules = s.rules.bind(s);
      s.on("/api/config", (c) => ({ body: { ...(rules(c).body as object), billing: { stripeCheckout: true, monthly: { displayAmount: "x" }, yearly: { displayAmount: "x" } } } }));
      const storage = new FakeStorage();
      storage.setItem("orion.dailyAttempts", JSON.stringify({ date: DAY, used: 3, owner: "vegaqa", best: { ...bare(300), attempt: 3 } }));
      s.prior("VegaQA", 100, 200, 300);
      const p = await open(storage);
      check("the lobby under test", !!p.page.$(".lobby-v3") === s.lobbyV3);
      await openProfile(p);
      const profile = s.hold("/api/me");
      p.submitLogin("VegaQA", "password2");
      await settle();
      p.back();
      await p.page.run(300);
      const lobby = p.page.$(".daily-lobby");
      check("gold: signed in, still on the free day", id(p).includes("VegaQA") && !!p.page.$(".lobby-upsell") && !p.page.$(".lobby-launch-sub"), p.page.text());
      await profile();
      check("gold: same lobby, unlimited now", !!lobby && p.page.$(".daily-lobby") === lobby && !p.page.$(".lobby-upsell") && !!p.page.$(".lobby-launch-sub"), p.page.text());
      check("gold: one read of each", ["/api/me/daily-history", "/api/leaderboard/daily"].every((path) => s.to(path).filter((c) => c.pilot === "VegaQA").length === 1));
      check("gold: nothing spent", p.day.used === 3 && !s.to(DAILY).length, p.day);
      s.gold.clear();
      s.filed = [];
    }
    // the paywall's login, left for the lobby or a flight
    for (const then of ["lobby", "flight"]) {
      s.calls = [];
      const p = await open(new FakeStorage());
      await paywall(p);
      const login = s.hold("/api/auth/login");
      p.submitLogin("VegaQA", "password2");
      await settle();
      p.back();
      await p.page.run(300);
      if (then === "flight") await p.launch();
      const launch = p.page.$(".launch");
      launch?.focus();
      await login();
      check(`paywall, ${then}: signed in, nothing bought`, holder(p) === "VegaQA" && !s.to(checkout).length && !p.page.$(".paywall-plan"), p.page.text());
      if (then === "flight") check("paywall, flight: goes on", p.hook.state === "playing" && !p.page.$("#ui .panel") && !p.page.$(".daily-lobby"), p.page.text());
      else {
        check("paywall, lobby: shows the pilot", id(p).includes("VegaQA") && p.page.text("#lobby-board-list").includes("Ace"), p.page.text());
        // A new pilot gets the lobby painted for them: the focus goes to the same launch control there, and
        // nothing is pressed or flown by the change.
        const now = p.page.$(".launch");
        check("paywall, lobby: launch and focus kept", !!launch && !!now && now.textContent === launch.textContent && p.page.document.activeElement === now && p.hook.state === "menu" && !p.flights, [p.page.text(), p.flights]);
      }
    }
    // An earlier login answers after this form's newer ones, then this form's last try is refused. The newest
    // choice decides, also when it fails: the earlier reply replaces nobody and the form's own sign-in stays.
    for (const then of ["still up", "leaving"]) {
      s.calls = [];
      const p = await open(new FakeStorage());
      await openProfile(p);
      const first = s.hold("/api/auth/login");
      p.submitLogin("VegaQA", "password2");
      p.back();
      await p.page.run(300);
      await paywall(p);
      const profile = s.hold("/api/me");
      p.submitLogin("OrbitQA", "password1");
      await settle();
      const last = s.hold("/api/auth/login");
      p.submitLogin("OrbitQA", "wrong");
      await settle();
      const field = p.page.$("#ui input");
      await first();
      const vega = s.to("/api/auth/login")[0]!;
      check(`${then}: the earlier login's late reply replaces nobody`, vega.body.callsign === "VegaQA" && holder(p) === "OrbitQA" && ![...s.sessions].some(([t, who]) => who === "VegaQA" && t === read(p.page.storage, "session")), holder(p));
      await profile();
      check(`${then}: the form waits for its last answer`, holder(p) === "OrbitQA" && !!field && p.page.$("#ui input") === field, p.page.text());
      if (then === "leaving") p.back();
      await last();
      if (then === "leaving") {
        check("leaving: left to Back", !!field && p.page.$("#ui input") === field, p.page.text());
        await p.page.run(300);
        check("leaving: then the lobby, as the pilot the form signed in", id(p).includes("OrbitQA") && !/PILOT LOGIN/.test(p.page.text()) && !s.to(checkout).length, p.page.text());
      } else {
        check("still up: the refusal and its form stay, under the pilot the form signed in", /PILOT LOGIN/.test(p.page.text()) && /wrong callsign or password/.test(p.page.text()) && holder(p) === "OrbitQA" && !s.to(checkout).length, p.page.text());
      }
    }
    // a refusal alone keeps its form
    {
      const p = await open(new FakeStorage());
      await openProfile(p);
      p.submitLogin("OrbitQA", "wrong");
      await settle();
      check("refused: form and reason stay", /PILOT LOGIN/.test(p.page.text()) && /wrong callsign or password/.test(p.page.text()), p.page.text());
    }
  },
  async "session: the lobby tabs keep the board, the week and the launch"(s, open) {
    s.lobbyV3 = true;
    current(s);
    const board = "/api/leaderboard/daily";
    const history = "/api/me/daily-history";
    const lost: Handler = () => ({ lost: true });
    // VegaQA sits below the rows the board lists, and flew yesterday
    const rules = s.rules.bind(s);
    s.rules = (c) => {
      if (c.path === history) return { body: { entries: [{ date: "2026-12-18", best: 87_000, bestTime: 42, runs: 1, rank: 17 }] } };
      const r = rules(c);
      if (c.path === board && c.pilot) Object.assign(r.body as object, { me: { rank: 201, best: 54_321, mode: "desktop" } });
      return r;
    };
    const tab = async (p: Pilot, name: string): Promise<void> => {
      p.page.$(`.tab-${name}`)!.click();
      await settle();
    };
    const reads = () => [board, history].map((path) => s.to(path).filter((c) => c.pilot === "VegaQA").length).join();
    const rows = (p: Pilot) => p.page.$("#daily-lobby-board-wrap")?.style.display !== "none" && p.page.text("#lobby-board-list").includes("Ace");
    const week = (p: Pilot) => p.page.document.querySelectorAll(".lobby-day").some((b) => /Dec 18.*copper/.test(b.getAttribute("aria-label") ?? ""));
    // Board, then Patrol, whose refresh loses one reply
    for (const path of [board, history]) {
      s.calls = [];
      const storage = new FakeStorage();
      storage.setItem("orion.session", s.session("VegaQA"));
      const p = await open(storage);
      await tab(p, "board");
      check(`${path} lost: Board alone reads nothing`, reads() === "1,1", reads());
      const lose = s.hold(path, lost);
      await tab(p, "patrol");
      await lose();
      check(`${path} lost: both asked for once more`, reads() === "2,2", reads());
      check(`${path} lost: rows and week stay`, rows(p) && week(p), p.page.text());
      const used = p.day.used ?? 0;
      p.page.$(".launch")!.click();
      await p.page.run(3000);
      check(`${path} lost: takes off on one attempt`, p.hook.state === "playing" && p.day.used === used + 1, [p.hook.state, p.day]);
    }
    // a guest signs in from Wingmates, then opens Board
    for (const then of ["answered", "lost"]) {
      s.calls = [];
      const p = await open(new FakeStorage());
      await tab(p, "wingmates");
      await tab(p, "board");
      check(`${then}: a guest keeps the rows, nothing read again`, p.page.text("#daily-lobby-board").includes("Ace") && s.to(board).length === 1, p.page.text());
      await tab(p, "wingmates");
      p.page.tap(/^Sign in to add wingmates$/i);
      await settle();
      p.submitLogin("VegaQA", "password2");
      await settle();
      const replies = [s.hold(board, then === "lost" ? lost : undefined), s.hold(history)];
      await tab(p, "board");
      await tab(p, "wingmates");
      await tab(p, "board");
      check(`${then}: one read of each for the new pilot`, reads() === "1,1", reads());
      check(`${then}: the rows wait, with no place of their own yet`, p.page.text("#daily-lobby-board").includes("Ace") && !p.page.$(".pinned"), p.page.text());
      const search = p.page.$("#daily-board-search")!;
      p.page.type(search, "Ace");
      await replies[0]!();
      const listed = p.page.text("#daily-lobby-board");
      check(`${then}: same screen and search`, p.page.$("#daily-board-search") === search && search.value === "Ace" && listed.includes("Ace") && !listed.includes("Low"), listed);
      p.page.type(search, "");
      check(`${then}: their own place`, p.page.text(".pinned").includes("VegaQA") === (then === "answered"), p.page.text());
      p.back();
      await replies[1]!();
      check(`${then}: rows and the late week in the lobby`, rows(p) && week(p), p.page.text());
      p.page.$(".launch")!.click();
      await p.page.run(3000);
      check(`${then}: takes off`, p.hook.state === "playing", p.hook.state);
    }
    // any other way back to the menu still notices that the server is gone
    {
      const p = await open(new FakeStorage());
      await tab(p, "wingmates");
      s.on(board, lost);
      p.back();
      await settle();
      p.page.$(".launch")!.click();
      await p.page.run(3000);
      check("Back, board lost: no launch offline", p.hook.state === "menu" && !p.day.used, [p.hook.state, p.day]);
    }
  },
  async "session: the calendar shows only the month of the pilot signed in"(s, open) {
    current(s);
    s.gold.add("OrbitQA");
    const history = "/api/me/daily-history";
    const best: Record<string, number> = { OrbitQA: 87_000 };
    const rules = s.rules.bind(s);
    s.rules = (c) => {
      if (c.path !== history) return rules(c);
      const score = best[c.pilot ?? ""];
      return { body: { entries: score ? [{ date: "2026-12-18", best: score, bestTime: 42, runs: 1, rank: 17 }] : [] } };
    };
    // the calendar's own reads: the lobby's week comes from the same route
    let months: string[] = [];
    let wait: Promise<void> | null = null;
    const send = s.fetch;
    s.fetch = async (url, init) => {
      const reply = send(url, init);
      if (/daily-history\?from=2026-12-01&to=2026-12-31$/.test(url)) {
        months.push(s.to(history).at(-1)!.pilot!);
        await wait;
      }
      return reply;
    };
    for (const [first, theirs] of [["answered", 23_000], ["answered", 0], ["pending", 23_000]] as const) {
      const tag = `${first}, then ${theirs || "an empty month"}`;
      best.VegaQA = theirs;
      months = [];
      let answer = (): void => {};
      wait = first === "pending" ? new Promise((r) => (answer = r)) : null;
      const p = await open(new FakeStorage());
      // every login form offers Google: the popup of the form OrbitQA signs in with, left open behind it,
      // is VegaQA's fresh choice later
      const google = p.google();
      // a VegaQA login, given up on, that lands under OrbitQA's calendar
      await openProfile(p);
      const abandoned = s.hold("/api/auth/login");
      p.submitLogin("VegaQA", "password2");
      p.back();
      await p.page.run(300);
      await openProfile(p);
      p.submitLogin("OrbitQA", "password1");
      await settle();
      const calendar = async (): Promise<void> => {
        p.page.document.querySelectorAll(".lobby-day").find((b) => b.getAttribute("aria-label")?.includes("Dec 18"))!.click();
        await settle();
      };
      const card = () => p.page.document.querySelectorAll(".day-card").find((c) => c.dataset.date === "2026-12-18")!;
      const score = () => card().querySelector(".day-card-score")?.textContent ?? "";
      const fly = () => !!card().querySelector(".day-card-action");
      await calendar();
      check(`${tag}: OrbitQA's month and archive`, months.join() === "OrbitQA" && score() === (first === "answered" ? "87,000" : "") && fly(), [months, score()]);
      wait = null;
      // the given-up login answers now: a newer choice was made since, so it replaces nobody
      await abandoned();
      await p.page.run(50);
      check(`${tag}: the given-up login changes nothing`, months.join() === "OrbitQA" && score() === (first === "answered" ? "87,000" : "") && fly() && s.sessions.get(read(p.page.storage, "session") ?? "") === "OrbitQA", [months, score()]);
      // VegaQA's own fresh choice, through the Google popup of the form OrbitQA signed in with
      s.on("/api/auth/google", () => ({ body: { token: s.session("VegaQA"), user: { callsign: "VegaQA", country: "CA" }, isNew: false } }));
      const profile = s.hold("/api/me");
      google("vega");
      await settle();
      await p.page.run(50);
      check(`${tag}: VegaQA's own month at once`, months.join() === "OrbitQA,VegaQA" && score() === (theirs ? "23,000" : ""), [months, score()]);
      check(`${tag}: no archive or lock before the profile`, !fly() && !card().classList.contains("day-card-locked"), card().textContent);
      await profile();
      answer();
      await p.page.run(50);
      check(`${tag}: locked for VegaQA, the old answer changes nothing`, card().classList.contains("day-card-locked") && !fly() && score() === (theirs ? "23,000" : ""), card().textContent);
      p.back();
      await settle();
      await calendar();
      check(`${tag}: reopened without another read`, months.join() === "OrbitQA,VegaQA" && score() === (theirs ? "23,000" : ""), [months, score()]);
    }
  },
  async "session: a launch taken back spends no attempt"(s, open) {
    current(s);
    s.gold.add("OrbitQA"); // today's card flies from the calendar with Gold only
    const storage = new FakeStorage();
    storage.setItem("orion.session", s.session("OrbitQA"));
    // switch rows that go stale 20 s in, with no newer ones served: the next launch waits for them
    const { features, ...config } = s.rules({ path: "/api/config" } as Call).body as Record<string, unknown>;
    storage.setItem("orion.flags.v1", JSON.stringify({ fetchedAt: NOON - 86_400_000 + 20_000, payload: features }));
    const rules = s.rules.bind(s);
    s.rules = (c) => (c.path === "/api/config" ? { body: config } : rules(c));
    const p = await open(storage);
    const { page } = p;
    const spent = (n: number) => p.flights === n && (p.day.used ?? 0) === n;
    const now = () => [p.hook.state, p.flights, p.day.used];

    page.document.querySelectorAll(".lobby-day").find((b) => b.getAttribute("aria-label")?.includes("Dec 18"))!.click();
    await settle();
    page.$(".day-card-today .day-card-action")!.click();
    await page.run(500);
    check("today's patrol takes off from the calendar", p.hook.state === "launching" && !!page.$(".calendar-screen") && spent(0), now());
    page.key("Escape");
    await page.run(2600);
    check("Back stays at Base, nothing spent", p.hook.state === "menu" && !!page.$(LOBBY) && spent(0), now());
    if (p.hook.state === "menu") await p.launch();
    check("the next launch spends one", p.hook.state === "playing" && spent(1), now());

    const world = p.hook.world;
    page.key("Escape");
    await page.run(NOON + 20_200 - page.now);
    page.tap(RESTART);
    await page.run(100);
    check("Restart waits over Pause", p.hook.state === "paused" && p.hook.world === world && spent(1), now());
    page.tap(/^Resume$/);
    await page.run(2600);
    check("Resume keeps the flight, nothing more spent", p.hook.state === "playing" && p.hook.world === world && spent(1), now());
    if (p.hook.world !== world) return;
    page.key("Escape");
    page.tap(RESTART);
    await page.run(2600);
    check("a Restart left alone spends one", p.hook.state === "playing" && p.hook.world !== world && spent(2), now());
  },
  async "session: the briefing holds First Flight until it is answered"(s, open) {
    current(s);
    const rules = s.rules.bind(s);
    s.on("/api/config", (c) => {
      const reply = rules(c);
      const { flags } = (reply.body as any).features;
      flags["ui.lobby"] = { kind: "client", versions: [{ id: 1, from: "2026-01-01", hash: "t", enabled: true, params: { tabBar: true, briefing: true, pilotTab: false } }] };
      flags["ui.funnel"].versions[0].params.skippableFirstFlight = false; // a quick Skip has no briefing
      return reply;
    });
    const storage = new FakeStorage();
    const p = await open(storage);
    const { page } = p;
    for (const key of ["runCount", "firstFlightDone", "briefing.v1"]) storage.removeItem(`orion.${key}`);
    await p.launch();
    const lesson = p.hook.world;
    lesson.time = 24.5; // its end is half a second away
    page.tap(/^Skip tutorial Fly the real patrol$/);
    await settle();
    const briefing = page.$(".briefing");
    const { time } = lesson;
    const now = () => [p.hook.state, lesson.time, p.flights, p.day.used, !!page.button(/^Resume$/)];
    const held = () => !!briefing && page.$(".briefing") === briefing && p.hook.world === lesson && lesson.time === time && !page.button(/^Resume$/) && !p.flights && !p.day.used;
    await page.run(4500);
    check("reading costs no lesson time", held(), now());
    for (const hidden of [true, false]) {
      page.document.hidden = hidden;
      page.document.dispatchEvent(new page.window.Event("visibilitychange"));
      await page.run(200);
    }
    check("the same briefing after the tab was hidden", held(), now());
    page.key("Enter");
    page.key("Enter");
    await page.run(3000);
    check("one launch, one attempt", p.hook.state === "playing" && p.hook.world !== lesson && p.flights === 1 && p.day.used === 1 && read(storage, "briefing.v1") === DAY, now());
  },
  async "session: a refused Restart keeps the paused flight"(s, open) {
    current(s);
    s.fairness = true; // practice opens once the three attempts are spent
    for (const kind of ["ranked", "practice"]) {
      for (const change of ["last attempt", "pilot", "day"]) {
        for (const when of ["before the press", "during the warp"]) {
          if (kind === "practice" && change === "last attempt") continue; // it starts with none left
          const tag = `${kind}, ${change}, ${when}`;
          s.filed = [];
          s.calls = [];
          const used = kind === "practice" ? 3 : 0;
          s.prior("OrbitQA", ...[101, 102, 103].slice(0, used));
          const storage = new FakeStorage();
          const late = s.hold("/api/auth/login"); // VegaQA's sign-in, answered once OrbitQA flies
          const p = await open(storage, change === "day" ? LATE : NOON);
          const { page } = p;
          const google = p.google(); // every login form offers it
          for (const [pilot, password] of [["VegaQA", "password2"], ["OrbitQA", "password1"]] as const) {
            await openProfile(p);
            p.submitLogin(pilot, password);
            await settle();
            if (pilot === "VegaQA") p.back(); // no answer yet
            await page.run(300);
          }
          if (kind === "practice") page.tap(/unranked/i);
          else page.$(".launch")!.click();
          await p.airborne();
          page.key("Escape");
          const { world } = p.hook;
          const { time } = world;
          const restart = () => page.button(RESTART);
          const tokens = p.flights;
          const now = () => [p.hook.state, p.hook.world === world, world.time - time, p.flights, p.day];
          check(`${tag}: Restart is on`, restart()?.disabled === false && p.day.used === (used || 1), now());
          const happens = async (): Promise<void> => {
            if (change === "last attempt") storage.setItem("orion.dailyAttempts", JSON.stringify({ ...p.day, used: 3 })); // another tab
            else if (change === "pilot") {
              // VegaQA's login was given up on for OrbitQA's: its late reply replaces nobody
              await late();
              check(`${tag}: the given-up login keeps OrbitQA on`, s.sessions.get(read(storage, "session") ?? "") === "OrbitQA" && p.hook.world === world, now());
              // the pilot really changes: VegaQA's own fresh choice, through the Google popup OrbitQA's form left open
              s.on("/api/auth/google", () => ({ body: { token: s.session("VegaQA"), user: { callsign: "VegaQA", country: "CA" }, isNew: false } }));
              google("vega");
              await settle();
            } else page.now += 60_000;
          };
          if (when === "before the press") await happens();
          const stored = () => read(storage, "dailyAttempts");
          let before = stored();
          restart()!.focus();
          restart()!.click();
          if (when === "during the warp") {
            await page.run(100);
            check(`${tag}: it takes off`, p.hook.state === "launching", now());
            await happens();
            before = stored();
          }
          await page.run(1000);
          const kept = () => p.hook.world === world && world.time === time && p.flights === tokens && stored() === before;
          check(`${tag}: back over the same flight, nothing spent`, p.hook.state === "paused" && kept() && !page.$(".fade-out"), now());
          // QA's reviewed focus contract (test-archive-isolation, pause-gate.md at 456b178): a refused press moves
          // the keyboard to the PAUSED heading, out of the Tab order, so the next Enter chooses nothing
          const heading = page.document.querySelectorAll(".heading").find((h) => h.textContent === "PAUSED");
          check(`${tag}: Restart is off and the keyboard is on the PAUSED heading`, restart()?.disabled === true && !!heading && page.document.activeElement === heading && heading.tabIndex === -1, page.document.activeElement?.textContent);
          page.key("Enter");
          check(`${tag}: another Enter does nothing`, p.hook.state === "paused" && kept(), now());
          if (p.hook.state === "paused") page.tap(/^Resume$/);
          check(`${tag}: Resume flies on`, p.hook.state === "playing" && kept(), now());
          await late();
        }
      }
    }
  },
  async "session: a ranked Daily takes off only if chosen and still left to fly"(s, open) {
    current(s);
    const rules = s.rules.bind(s);
    let briefed = false;
    s.rules = (c) => {
      const reply = rules(c);
      if (c.path === "/api/config") {
        (reply.body as any).features.flags["ui.lobby"] = { kind: "client", versions: [{ id: 1, from: "2026-01-01", hash: "t", enabled: true, params: { tabBar: s.layout === "current", briefing: briefed, pilotTab: false } }] };
      }
      return reply;
    };
    s.prior("OrbitQA", 101, 102); // one attempt left
    /** The lobby, or the app's play page, with that last attempt about to be flown. */
    const ready = async (briefing: boolean, native?: (m: any) => void): Promise<Pilot> => {
      briefed = briefing;
      s.calls = [];
      const storage = new FakeStorage();
      storage.setItem("orion.session", s.session("OrbitQA"));
      const p = await open(storage, NOON, native ? { search: "?nativePlay=daily", native } : {});
      if (briefing) storage.removeItem("orion.briefing.v1");
      if (!native) p.page.$(".launch")!.click();
      return p;
    };
    /** Another tab flies the last attempt: the shared day already says so. */
    const spend = (p: Pilot) => p.page.storage.setItem("orion.dailyAttempts", JSON.stringify({ ...p.day, used: 3 }));
    const now = (p: Pilot) => [p.hook.state, p.flights, p.day.used];

    // The keyboard presses the button that has the focus, before and after the briefing is ready.
    for (const code of ["Enter", "Space"] as const) {
      for (const wait of [1000, 4500]) {
        const tag = `Back by ${code} after ${wait} ms`;
        const p = await ready(true);
        await p.page.run(wait);
        const back = p.page.$(".briefing-back")!;
        back.focus();
        p.page.keydown(code, true);
        check(`${tag}: a key held from before does nothing`, p.page.$(".briefing-back") === back, now(p));
        p.page.key(code, 3);
        await p.page.run(3000);
        check(`${tag}: at Base, no launch recorded`, p.hook.state === "menu" && !!p.page.$(LOBBY) && !p.page.$(".briefing") && !p.flights && p.day.used === 2 && !read(p.page.storage, "briefing.v1"), now(p));
      }
      // Back focused before the briefing is ready keeps the focus once it is.
      const early = await ready(true);
      await early.page.run(150);
      const back = early.page.$(".briefing-back")!;
      back.focus();
      const before = !early.page.$(".briefing-ready");
      await early.page.run(4350);
      check(`early Back by ${code}: ready, the focus stays`, before && !!early.page.$(".briefing-ready") && early.page.document.activeElement === back, now(early));
      early.page.key(code);
      await early.page.run(3000);
      check(`early Back by ${code}: at Base, no launch recorded`, early.hook.state === "menu" && !!early.page.$(LOBBY) && !early.page.$(".briefing") && !early.flights && early.day.used === 2 && !read(early.page.storage, "briefing.v1"), now(early));

      const p = await ready(true);
      await p.page.run(4500);
      p.page.key(code);
      await p.airborne();
      check(`Launch by ${code}: the last attempt flies`, p.flights === 1 && p.day.used === 3 && read(p.page.storage, "briefing.v1") === DAY, now(p));
    }

    // The last attempt goes to another tab under the briefing, or during the takeoff it led to.
    for (const when of ["briefing", "warp after it", "warp"]) {
      const p = await ready(when !== "warp");
      const { page } = p;
      if (when !== "warp") {
        await page.run(4500);
        if (when === "briefing") spend(p);
        page.$(".briefing-launch")!.click();
      }
      await page.run(200);
      check(`${when}: not flown yet`, p.hook.state === (when === "briefing" ? "menu" : "launching") && !p.flights, now(p));
      spend(p);
      const before = read(page.storage, "dailyAttempts");
      await page.run(3000);
      check(`${when}: at Base, no fourth flight`, p.hook.state === "menu" && !!page.$(LOBBY) && !p.flights && read(page.storage, "dailyAttempts") === before, now(p));
      if (p.hook.state !== "menu") continue;
      page.tap(/unranked/i);
      await p.airborne();
      check(`${when}: practice is open and free`, !p.flights && p.day.used === 3, now(p));
    }

    // The app's play page leaves once. First Flight is free, whatever the day holds.
    const posts: any[] = [];
    const app = await ready(false, (m) => posts.push(m));
    await app.page.run(200);
    const warping = app.hook.state === "launching";
    spend(app);
    await app.page.run(3000);
    check("play page: one leave, no flight", warping && posts.filter((m) => m.type === "leave").length === 1 && app.hook.state !== "playing" && !app.flights && app.day.used === 3, now(app));

    const fresh = await open(new FakeStorage());
    s.calls = [];
    for (const key of ["runCount", "firstFlightDone"]) fresh.page.storage.removeItem(`orion.${key}`);
    fresh.page.$(".launch")!.click();
    await fresh.page.run(200);
    const lesson = fresh.hook.state === "launching";
    fresh.page.storage.setItem("orion.dailyAttempts", JSON.stringify({ date: DAY, used: 3, best: null }));
    await fresh.airborne();
    check("First Flight still takes off", lesson && fresh.hook.world.training && !fresh.flights && fresh.day.used === 3, now(fresh));
  },
  async "session: a paused Daily restarts only in the mode it was flown in"(s, open) {
    current(s);
    s.shell = true;
    const me = s.me.bind(s);
    let crew = ""; // the pilot with a preview armed
    s.me = (pilot) => ({ ...me(pilot), clipInbox: pilot === crew, creatorPreview: pilot === crew ? { expiresAt: NOON + 20_000, flags: { overdrive: { enabled: true, params: {} } } } : null });
    // `day`: a crew rehearsal of another date, which only the open gate marks as a preview
    for (const day of ["", "&day=2026-12-25"]) {
      for (const change of ["none", "expired before Pause", "expired at the press", "expired during the warp", "another pilot", "a preview arrives"]) {
        if (day && change.startsWith("expired")) continue; // a rehearsal has no end
        const tag = `${day ? "rehearsal" : "preview"}, ${change}`;
        const free = change !== "a preview arrives";
        crew = free ? "OrbitQA" : "";
        s.filed = [];
        s.calls = [];
        const storage = new FakeStorage();
        storage.setItem("orion.session", s.session("OrbitQA"));
        const p = await open(storage, NOON, { search: `?shell=1&appv=1.2&sessions=1${day}`, native: () => {} });
        const { page } = p;
        await p.launch();
        const { world } = p.hook;
        const { time } = world;
        const paid = free ? 0 : 1;
        const now = () => [p.hook.state, p.hook.world === world, world.time - time, p.flights, p.day];
        check(`${tag}: takes off in its mode`, p.flights === paid && (p.day.used ?? 0) === paid, now());
        if (change === "expired before Pause") page.now += 21_000;
        await p.tell("orion-native-pause", {});
        const restart = () => page.button(RESTART)!;
        check(`${tag}: Restart when Pause is drawn`, restart().disabled === (change === "expired before Pause"), now());
        if (change === "another pilot" || !free) {
          if (!free) crew = "OrbitQA";
          storage.setItem("orion.session", s.session(free ? "VegaQA" : "OrbitQA"));
          await p.tell("orion-native-session", { signedIn: true });
        }
        if (change === "expired at the press") page.now += 21_000;
        const before = read(storage, "dailyAttempts");
        restart().click();
        if (change === "expired during the warp") {
          await page.run(100);
          check(`${tag}: it takes off`, p.hook.state === "launching", now());
          page.now += 21_000;
        }
        await page.run(1100);
        if (change === "none") {
          check(`${tag}: restarts for free`, p.hook.state === "playing" && p.hook.world !== world && !p.flights && !p.day.used, now());
          continue;
        }
        const kept = () => p.hook.world === world && world.time === time && p.flights === paid && read(storage, "dailyAttempts") === before;
        check(`${tag}: back over the same flight, nothing spent`, p.hook.state === "paused" && kept() && restart()?.disabled === true, now());
        if (p.hook.state !== "paused") continue;
        page.tap(/^Resume$/);
        check(`${tag}: Resume flies on`, p.hook.state === "playing" && kept(), now());
        await p.crash(520);
        await settle();
        check(`${tag}: files as it was flown`, s.filed.length === paid && s.to(DAILY).length === paid && (p.day.best?.score ?? 0) === (free ? 0 : 520), [s.filed, p.day]);
        check(`${tag}: the result says which`, /DAILY PATROL PREVIEW/.test(page.text(".gameover-screen")) === free, page.text(".gameover-screen").slice(0, 200));
      }
    }
  },
  async "session: a launch chosen as a free preview never takes off ranked"(s, open) {
    current(s);
    const me = s.me.bind(s);
    const rules = s.rules.bind(s);
    let crew = true; // OrbitQA has a preview armed
    let ends = 0;
    let briefed = false;
    let late = false; // the switch rows never answer: a launch waits for them
    s.me = (pilot) => {
      const armed = crew && pilot === "OrbitQA";
      return { ...me(pilot), clipInbox: armed, creatorPreview: armed ? { expiresAt: ends, flags: { overdrive: { enabled: true, params: {} } } } : null };
    };
    s.rules = (c) => {
      const reply = rules(c);
      if (c.path !== "/api/config") return reply;
      const { features, ...rest } = reply.body as any;
      if (late) return { body: rest };
      const on = (params: object) => ({ kind: "client", versions: [{ id: 1, from: "2026-01-01", hash: "t", enabled: true, params }] });
      if (briefed) {
        features.flags["ui.lobby"] = on({ tabBar: s.layout === "current", briefing: true, pilotTab: false });
        features.flags["app.shell"] = on({ briefing: true, pilotTab: false, stories: true, minShell: 1 });
      }
      return reply;
    };
    const SHELL = "?shell=1&appv=1.2&sessions=1";
    /** OrbitQA's page. `lasts`: how long the preview still has. `stale`: its switch rows just went old. */
    const ready = async (o: { search?: string; lasts?: number; stale?: boolean; briefing?: boolean; native?: (m: any) => void } = {}): Promise<Pilot> => {
      crew = true;
      ends = NOON + (o.lasts ?? 60_000);
      briefed = !!o.briefing;
      late = false;
      s.shell = o.search === SHELL;
      s.calls = [];
      s.filed = [];
      const storage = new FakeStorage();
      storage.setItem("orion.session", s.session("OrbitQA"));
      if (o.stale) {
        const { features } = s.rules({ path: "/api/config", body: {}, pilot: null, token: null, limit: null }).body as any;
        storage.setItem("orion.flags.v1", JSON.stringify({ fetchedAt: NOON - 86_400_000, payload: features }));
        late = true;
      }
      const p = await open(storage, NOON, o.search ? { search: o.search, native: o.native ?? (() => {}) } : {});
      if (o.briefing) storage.removeItem("orion.briefing.v1");
      return p;
    };
    const now = (p: Pilot) => [p.hook.state, p.flights, p.day.used, p.page.text().slice(0, 160)];
    const free = (p: Pilot) => !p.flights && !p.day.used && !s.to(DAILY).length;
    const offersPreview = (p: Pilot) => /PREVIEW/.test(p.page.text());
    const expire = (p: Pilot) => void (p.page.now += 61_000);
    /** The app signs VegaQA in, who has no preview. */
    const switchPilot = async (p: Pilot): Promise<void> => {
      p.page.storage.setItem("orion.session", s.session("VegaQA"));
      await p.tell("orion-native-session", { signedIn: true });
    };
    /** Back at the lobby as it stands now, and one press there flies the ranked patrol once. */
    const cancelled = async (tag: string, p: Pilot, pilot = "OrbitQA"): Promise<void> => {
      const { page } = p;
      check(`${tag}: nothing flown or spent`, free(p), now(p));
      check(`${tag}: at the live lobby, no dialog`, p.hook.state === "menu" && !!page.$(LOBBY) && !!page.$(".launch") && !offersPreview(p) && !page.$(".briefing") && !page.$(".fade-out"), now(p));
      check(`${tag}: it shows ${pilot}`, page.text(LOBBY).toLowerCase().includes(pilot.toLowerCase()), now(p));
      if (p.hook.state !== "menu") return;
      await page.run(3000);
      check(`${tag}: no launch follows by itself`, p.hook.state === "menu" && free(p), now(p));
      page.$(".launch")!.click();
      if (briefed) {
        await page.run(4500);
        page.$(".briefing-launch")!.click();
      }
      await p.airborne();
      check(`${tag}: the next press flies ranked, once`, p.flights === 1 && p.day.used === 1, now(p));
    };

    for (const search of ["", SHELL]) {
      const host = search ? "shell" : "web";
      // The preview ends on screen, before the press.
      for (const from of ["lobby", "result", "result, Space"]) {
        const tag = `${host}, ${from}, ended before the press`;
        const p = await ready({ search });
        if (from !== "lobby") await p.fly(520);
        await p.page.run(1500);
        expire(p);
        check(`${tag}: the screen still says preview`, offersPreview(p) && free(p), now(p));
        if (from === "lobby") p.page.$(".launch")!.click();
        else if (from === "result") p.page.tap(/^Fly again/i, ".gameover-actions");
        else await p.pressSpace();
        await p.page.run(1500);
        await cancelled(tag, p);
      }
      // Still on: the first flight and the replay are both free.
      const p = await ready({ search });
      await p.fly(520);
      await p.launch();
      check(`${host}: a replay in a preview still on is free`, p.hook.state === "playing" && free(p), now(p));
    }

    // It ends while the launch waits for the switch rows.
    const waiting = await ready({ lasts: 1000, stale: true });
    waiting.page.$(".launch")!.click();
    await waiting.page.run(400);
    check("wait: chosen in time, not flown yet", waiting.hook.state === "menu" && offersPreview(waiting) && free(waiting), now(waiting));
    await waiting.page.run(1500);
    await cancelled("wait", waiting);

    // Another launch, taken back, already noticed the end: the lobby in front still says preview.
    const noticed = await ready({ stale: true });
    expire(noticed);
    noticed.page.tap(/training ground/i);
    await settle();
    check("noticed: the lobby still says preview", noticed.hook.state === "menu" && offersPreview(noticed), now(noticed));
    noticed.page.$(".launch")!.click();
    await noticed.page.run(1800);
    await cancelled("noticed", noticed);

    // Another pilot comes in during the warp, over the result, or under the briefing.
    for (const from of ["lobby, warp", "result, warp", "result", "briefing"]) {
      const tag = `another pilot, ${from}`;
      const p = await ready({ search: SHELL, briefing: from === "briefing" });
      const { page } = p;
      if (from.startsWith("result")) await p.fly(520);
      await page.run(900);
      if (from === "result") await switchPilot(p);
      if (from.startsWith("result")) page.tap(/^Fly again/i, ".gameover-actions");
      else page.$(".launch")!.click();
      if (from !== "result") {
        await page.run(from === "briefing" ? 4500 : 100);
        check(`${tag}: chosen in time`, (from === "briefing" ? !!page.$(".briefing-preview") : p.hook.state === "launching") && free(p), now(p));
        await switchPilot(p);
        if (from === "briefing") page.$(".briefing-launch")!.click();
      }
      await page.run(3000);
      if (from === "briefing") check(`${tag}: the day is not marked as briefed`, !read(page.storage, "briefing.v1"));
      await cancelled(tag, p, "VegaQA");
    }

    // Nothing of a preview flown before sticks to Training Ground, or to the live launch offered after it.
    const after = await ready();
    await after.fly(520);
    expire(after);
    after.page.tap(/^Fly again/i, ".gameover-actions");
    await after.page.run(300);
    after.page.tap(/training ground/i);
    await after.airborne();
    check("training after it flies", after.hook.world.training && free(after), now(after));
    after.hook.world.phase = "dead";
    await after.page.run(4000);
    after.page.tap(/^Fly the Daily Patrol$/i);
    await after.airborne();
    check("the ranked patrol after training flies on the first press", !after.hook.world.training && after.flights === 1 && after.day.used === 1, now(after));
    const { world } = after.hook;
    after.page.key("Escape");
    after.page.tap(RESTART);
    await after.page.run(1500);
    check("and restarts from Pause", after.hook.state === "playing" && after.hook.world !== world && after.flights === 2 && after.day.used === 2, now(after));

    // A past patrol flown as a preview files nothing on its replay either. Picked again, it flies for real.
    const past = await ready();
    await openPast(past);
    await past.crash(520);
    await past.page.run(1500);
    check("past patrol: flown as a preview", past.onResult && offersPreview(past) && free(past), now(past));
    expire(past);
    past.page.tap(/^Fly again/i, ".gameover-actions");
    await past.page.run(1500);
    check("past patrol: at the live lobby, nothing flown", past.hook.state === "menu" && !offersPreview(past) && free(past), now(past));
    await openPast(past);
    check("past patrol: picked again, it flies on the first press", past.flights === 1 && !past.day.used, now(past));

    // The app's play page leaves once, as it does for any launch it refuses.
    const posts: any[] = [];
    const play = await ready({ search: "?nativePlay=daily", lasts: 1000, stale: true, native: (m) => posts.push(m) });
    check("play page: waiting", play.hook.state !== "playing" && !posts.some((m) => m.type === "leave"), now(play));
    await play.page.run(4000);
    check("play page: one leave, nothing flown", posts.filter((m) => m.type === "leave").length === 1 && play.hook.state !== "playing" && free(play), [...now(play), posts.map((m) => m.type)]);
  },
  async "session: the open briefing stays in charge of its launch"(s, open) {
    current(s);
    const rules = s.rules.bind(s);
    s.rules = (c) => {
      if (c.path.startsWith("/api/friends")) return { body: { friends: [], incoming: [], outgoing: [], entries: [], activity: [] } };
      const reply = rules(c);
      if (c.path === "/api/config") {
        const { flags } = (reply.body as any).features;
        const on = (params: object) => ({ kind: "client", versions: [{ id: 1, from: "2026-01-01", hash: "t", enabled: true, params }] });
        flags["ui.lobby"] = on({ tabBar: true, briefing: true, pilotTab: false });
        if (s.shell) flags["app.shell"] = on({ briefing: true, pilotTab: false, stories: true, minShell: 1 });
      }
      return reply;
    };
    /** The briefing up over the lobby, with one reply still out that used to paint over it. */
    const briefed = async (late: string) => {
      s.calls = [];
      s.shell = late === "wingmates";
      s.rival = late === "challenge";
      const storage = new FakeStorage();
      if (!s.shell) {
        storage.setItem("orion.session", s.session("OrbitQA"));
        // a returning visitor: the switch rows are here before the first reply
        const { features } = s.rules({ path: "/api/config", body: {}, pilot: null, token: null, limit: null }).body as any;
        storage.setItem("orion.flags.v1", JSON.stringify({ fetchedAt: NOON - 60_000, payload: features }));
      }
      let release = s.shell ? null : s.hold(s.rival ? "/api/challenge/1234567" : "/api/me");
      const p = await open(storage, NOON, s.shell ? { search: "?shell=1&appv=1.2&sessions=1", native: () => {} } : s.rival ? { search: "?c=1234567" } : {});
      if (!release) {
        // Wingmates asked the app to sign in, and goes on there once the profile has landed
        p.page.$(".tab-wingmates")!.click();
        await settle();
        release = s.hold("/api/me");
        storage.setItem("orion.session", s.session("OrbitQA"));
        await p.tell("orion-native-session", { signedIn: true });
      }
      storage.removeItem("orion.briefing.v1");
      p.page.$(".launch")!.click();
      await p.page.run(200);
      return { p, page: p.page, release, dialog: p.page.$(".briefing") };
    };
    const now = (p: Pilot) => [p.hook.state, p.flights, p.day.used, !!p.page.$(".briefing"), p.page.text().slice(0, 160)];
    const idle = (p: Pilot) => p.hook.state === "menu" && !p.flights && !p.day.used && !read(p.page.storage, "briefing.v1");
    const atLobby = (p: Pilot) => !!p.page.$(LOBBY) && !p.page.$(".briefing") && !p.page.$(".wingmate-panel");

    for (const late of ["profile", "challenge", "wingmates"]) {
      const news = late === "challenge" ? /RivalQA/i : /OrbitQA/i;
      // Back, focused before the reply, keeps the focus and leads to a lobby that has the news.
      const b = await briefed(late);
      const back = b.page.$(".briefing-back")!;
      back.focus();
      await b.release();
      await b.page.run(4400);
      check(`${late}: the same briefing, focus still on Back`, !!b.dialog && b.page.$(".briefing") === b.dialog && !!b.page.$(".briefing-ready") && b.page.document.activeElement === back && idle(b.p), now(b.p));
      b.page.key("Enter");
      await b.page.run(3000);
      check(`${late}: Back leads to the lobby, with the news`, atLobby(b.p) && idle(b.p) && news.test(b.page.text()), now(b.p));

      // Answered first: the lobby takes the news, and nothing asked for before the launch opens.
      const early = await briefed(late);
      early.page.$(".briefing-back")!.click();
      await settle();
      await early.release();
      await early.page.run(300);
      check(`${late}: a reply after Back stays on the lobby`, atLobby(early.p) && idle(early.p) && news.test(early.page.text()), now(early.p));

      // Training Ground under the briefing is out of reach, and Launch flies the patrol.
      const f = await briefed(late);
      await f.release();
      f.page.button(/training ground/i)?.click();
      await f.page.run(4400);
      check(`${late}: still waiting for its answer`, f.page.$(".briefing") === f.dialog && idle(f.p), now(f.p));
      f.page.key("Enter");
      await f.page.run(3000);
      check(`${late}: Launch flies the ranked patrol once`, f.p.hook.state === "playing" && !f.p.hook.world.training && f.p.flights === 1 && f.p.day.used === 1 && !f.page.errors.length, now(f.p));
    }

    // No launch since: the sign-in still goes on to the friends it was asked from.
    s.shell = true;
    const p = await open(new FakeStorage(), NOON, { search: "?shell=1&appv=1.2&sessions=1", native: () => {} });
    p.page.$(".tab-wingmates")!.click();
    await settle();
    p.page.storage.setItem("orion.session", s.session("OrbitQA"));
    await p.tell("orion-native-session", { signedIn: true });
    await p.page.run(300);
    check("a sign-in with no launch since opens Wingmates", !!p.page.$(".wingmate-panel"), now(p));
  },
  async "session: a briefed launch flies only the patrol it showed"(s, open) {
    current(s);
    const rules = s.rules.bind(s);
    const me = s.me.bind(s);
    const day = "2026-12-29"; // THE PASSAGE replaces TITANFALL while its switch is on
    let passage = false;
    let crew: "" | "preview" | "link" = ""; // what the account brings once its profile lands
    const overlay = (on: boolean) => ({ entries: { "twin-orbs": { on } } });
    s.me = (pilot) => ({
      ...me(pilot),
      ...(crew ? { clipInbox: true } : {}),
      ...(crew === "preview" ? { creatorPreview: { expiresAt: Date.parse(`${day}T23:00:00Z`), flags: { "mutators.overlay": { enabled: true, params: overlay(true) } } } } : {}),
    });
    s.rules = (c) => {
      const reply = rules(c);
      if (c.path !== "/api/config") return reply;
      const { features } = reply.body as any;
      features.today = day;
      const row = { id: 1, from: "2026-01-01", hash: "t", enabled: true };
      features.flags["ui.lobby"] = { kind: "client", versions: [{ ...row, params: { tabBar: s.layout === "current", briefing: true, pilotTab: false } }] };
      features.flags["mutators.overlay"] = { kind: "gameplay", versions: [{ ...row, params: overlay(passage) }] };
      return reply;
    };
    const config: Call = { path: "/api/config", body: {}, pilot: null, token: null, limit: null };
    const NAMES = { off: "TITANFALL", on: "THE PASSAGE" };
    /** The briefing up from the switches this device kept, with the newer ones (or the profile) still out. */
    const briefed = async (from: boolean, to: boolean, o: { crew?: typeof crew; search?: string; time?: string; guest?: boolean } = {}) => {
      crew = o.crew ?? "";
      s.calls = [];
      passage = from;
      const kept = (s.rules(config).body as any).features;
      const at = Date.parse(o.time ?? `${day}T20:00:00Z`);
      const storage = new FakeStorage();
      // `guest`: nobody signed in, so no account answer stands between the launch and its takeoff
      if (!o.guest) storage.setItem("orion.session", s.session("OrbitQA"));
      storage.setItem("orion.flags.v1", JSON.stringify({ fetchedAt: at - 60_000, payload: kept }));
      const release = s.hold(crew ? "/api/me" : "/api/config");
      passage = to;
      const p = await open(storage, at, o.search ? { search: o.search, host: "surviveorion.com" } : {});
      storage.removeItem("orion.briefing.v1");
      p.page.$(".launch")!.click();
      await p.page.run(4500);
      return { p, page: p.page, release, dialog: p.page.$(".briefing") };
    };
    const name = (p: Pilot) => p.page.text(".briefing-name");
    const seen = (p: Pilot) => read(p.page.storage, "briefing.v1");
    const now = (p: Pilot) => [p.hook.state, name(p), p.flights, p.day.used, seen(p)];
    const cancelled = (p: Pilot) => p.hook.state === "menu" && !!p.page.$(LOBBY) && !p.page.$(".briefing") && !p.page.$(".fade-out") && !p.flights && !p.day.used && !seen(p);
    /** One press shows the patrol as it is now, and its Launch flies that one, once. */
    const next = async (tag: string, p: Pilot, shows: string, free = false, date = day): Promise<void> => {
      p.page.$(".launch")!.click();
      await p.page.run(4500);
      check(`${tag}: one press briefs ${shows}`, name(p) === shows && !!p.page.$(".briefing-ready") && !p.flights, now(p));
      p.page.key("Enter");
      await p.airborne();
      await p.page.run(1000);
      check(`${tag}: flown once`, p.flights === (free ? 0 : 1) && (p.day.used ?? 0) === (free ? 0 : 1) && seen(p) === (free ? null : date) && !p.page.errors.length, now(p));
    };

    for (const from of [false, true]) {
      const shown = from ? NAMES.on : NAMES.off;
      const other = from ? NAMES.off : NAMES.on;
      for (const when of ["briefing", "warp"]) {
        // The rows change the day: the launch is off, and no key left over from it flies anything.
        const tag = `${shown}, changed in the ${when}`;
        const { p, page, release } = await briefed(from, !from);
        check(`${tag}: shown first`, name(p) === shown, now(p));
        if (when === "warp") {
          page.$(".briefing-launch")!.click();
          await page.run(200);
          check(`${tag}: confirmed, not flown or marked yet`, p.hook.state === "launching" && !p.flights && !seen(p), now(p));
        }
        await release();
        if (when === "briefing") check(`${tag}: closed at once`, cancelled(p), now(p));
        await page.run(3000);
        page.document.activeElement.blur();
        page.key("Enter");
        await page.run(3000);
        check(`${tag}: at Base, nothing spent or marked`, cancelled(p), now(p));
        if (cancelled(p)) await next(tag, p, other);

        // The same rows again: the briefing or the warp goes on.
        const same = await briefed(from, from);
        if (when === "warp") same.page.$(".briefing-launch")!.click();
        else same.page.$(".briefing-back")!.focus();
        await same.release();
        if (when === "briefing") {
          check(`${shown}, unchanged: the same briefing and focus`, same.page.$(".briefing") === same.dialog && same.page.document.activeElement === same.page.$(".briefing-back"), now(same.p));
          same.page.$(".briefing-launch")!.click();
        }
        await same.p.airborne();
        await same.p.crash(520);
        await settle();
        check(`${shown}, unchanged in the ${when}: flown as shown, once`, s.to(DAILY).at(-1)?.body.mutator === (from ? "twin-orbs" : "titanfall") && same.p.flights === 1 && seen(same.p) === day, now(same.p));
      }
    }

    // What the profile brings can change it too: a creator preview, or the crew's own ?mutator= link.
    for (const brings of ["preview", "link"] as const) {
      const { p, release } = await briefed(false, false, { crew: brings, search: brings === "link" ? "?mutator=twin-orbs" : "" });
      check(`${brings}: the live patrol first`, name(p) === NAMES.off && !p.page.$(".briefing-preview"), now(p));
      await release();
      await p.page.run(300);
      check(`${brings}: closed`, cancelled(p), now(p));
      if (cancelled(p)) await next(brings, p, NAMES.on, true);
    }

    // Midnight passes under it: the patrol it names is over.
    const late = await briefed(false, false, { time: "2026-12-30T07:59:50Z" });
    await late.release();
    await late.page.run(8000);
    const tonight = late.page.$(".briefing") === late.dialog && late.page.text(".briefing-patrol").includes(day);
    late.page.key("Enter");
    await late.page.run(3000);
    check("midnight: yesterday's briefing launches nothing", tonight && cancelled(late.p), now(late.p));

    // Changed in the warp while another tab flew this patrol: the mark that tab left stays.
    const tab = await briefed(false, true);
    tab.page.$(".briefing-launch")!.click();
    await tab.page.run(200);
    const warping = tab.p.hook.state === "launching" && !seen(tab.p);
    tab.page.storage.setItem("orion.briefing.v1", day);
    await tab.release();
    await tab.page.run(3000);
    check("another tab's mark is left alone", warping && tab.p.hook.state === "menu" && seen(tab.p) === day && !tab.p.flights, now(tab.p));

    // A signed-in pilot whose rows are still out has no account answer yet either: the ranked takeoff waits for
    // its count (the bounded account wait) and nothing flies or is spent before it. The rows then change the
    // patrol it showed, so that launch stops and the next press briefs the new one.
    const waits = await briefed(false, true);
    waits.page.$(".briefing-launch")!.click();
    await waits.page.run(1000);
    check("rows out: no flight or attempt before the account answers", waits.p.hook.state !== "playing" && !waits.p.flights && !waits.p.day.used && !seen(waits.p), now(waits.p));
    await waits.release();
    await waits.page.run(3000);
    check("rows out: the changed patrol does not fly as shown", cancelled(waits.p), now(waits.p));
    if (cancelled(waits.p)) await next("rows out", waits.p, NAMES.on);

    // Flown, the briefing is done with: rows that change the day later do not stop the next flight. A guest with
    // attempts left has no account to wait for, so this flight is up before the rows land.
    const again = await briefed(false, true, { guest: true });
    again.page.$(".briefing-launch")!.click();
    await again.p.airborne();
    await again.release();
    await again.p.crash(520);
    await settle();
    await again.p.launch();
    check("the next flight has nothing left to compare", again.p.flights === 2 && again.p.day.used === 2, now(again.p));
  },
  async "session: the patrol after a crew preview is the live one"(s, open) {
    current(s);
    const rules = s.rules.bind(s);
    const me = s.me.bind(s);
    const day = "2026-12-29"; // THE PASSAGE replaces TITANFALL while its switch is on
    // the server's own date, as its /api/config below says: /api/me then counts the filed scores of this patrol
    s.today = day;
    const at = Date.parse(`${day}T20:00:00Z`);
    const overlay = (on: boolean) => ({ entries: { "twin-orbs": { on } } });
    const NAMES = { off: "TITANFALL", on: "THE PASSAGE" };
    const IDS = { off: "titanfall", on: "twin-orbs" };
    for (const live of ["off", "on"] as const) {
      const crew = live === "off" ? "on" : "off"; // OrbitQA's preview turns the day's switch the other way
      for (const path of ["expired", "expired, no briefing", "expired, Fly again", "signed out", "signed out, expired", "deleted", "deleted under the Full Board", "deleted, getItem fails", "deleted, removeItem fails", "shell, signed out", "shell, signed out in the warp"]) {
        const tag = `${NAMES[live]} live, ${path}`;
        const broken = (["getItem", "removeItem"] as const).find((op) => path.includes(op));
        const shell = path.startsWith("shell");
        const guest = !path.startsWith("expired");
        const briefing = !path.endsWith("no briefing");
        s.shell = shell;
        s.calls = [];
        s.filed = [];
        s.me = (pilot) => {
          const armed = pilot === "OrbitQA";
          return { ...me(pilot), clipInbox: armed, creatorPreview: armed ? { expiresAt: at + 60_000, flags: { "mutators.overlay": { enabled: true, params: overlay(crew === "on") } } } : null };
        };
        s.rules = (c) => {
          const reply = rules(c);
          if (c.path !== "/api/config") return reply;
          const { features } = reply.body as any;
          features.today = day;
          const row = { id: 1, from: "2026-01-01", hash: "t", enabled: true };
          features.flags["ui.lobby"] = { kind: "client", versions: [{ ...row, params: { tabBar: s.layout === "current", briefing, pilotTab: false } }] };
          if (shell) features.flags["app.shell"] = { kind: "client", versions: [{ ...row, params: { briefing, pilotTab: false, stories: true, minShell: 1 } }] };
          features.flags["mutators.overlay"] = { kind: "gameplay", versions: [{ ...row, params: overlay(live === "on") }] };
          return reply;
        };
        const storage = new FakeStorage();
        const token = s.session("OrbitQA");
        storage.setItem("orion.session", token);
        const p = await open(storage, at, shell ? { search: "?shell=1&appv=1.2&sessions=1", native: () => {} } : {});
        const { page } = p;
        storage.removeItem("orion.briefing.v1");
        const now = () => [p.hook.state, page.text(".briefing-name"), p.flights, p.day.used, page.text().slice(0, 120)];
        const offersPreview = () => /PREVIEW/.test(page.text());
        const unspent = () => !p.flights && !p.day.used && !s.to(DAILY).length;
        /** One press, through the briefing when there is one. */
        const launch = async (shows: string): Promise<void> => {
          page.$(".launch")!.click();
          if (!briefing) return;
          await page.run(4500);
          check(`${tag}: one press briefs ${shows}`, page.text(".briefing-name") === shows, now());
          page.$(".briefing-launch")?.click();
        };
        check(`${tag}: the preview is offered`, offersPreview(), now());
        if (path === "expired, Fly again") {
          await launch(NAMES[crew]);
          await p.airborne();
          await p.crash(520);
          await page.run(900);
          check(`${tag}: a preview still on is free`, unspent() && offersPreview(), now());
        }
        if (path === "shell, signed out in the warp") {
          await launch(NAMES[crew]);
          await page.run(200);
          check(`${tag}: confirmed, not flown yet`, p.hook.state === "launching" && unspent(), now());
        }
        if (shell) {
          storage.removeItem("orion.session");
          await p.tell("orion-native-session", { signedIn: false });
        } else if (guest) {
          await openProfile(p);
          const reads = s.to("/api/leaderboard/daily").length;
          const deletion = path.startsWith("deleted") ? pressDelete(p, s) : null;
          if (path === "deleted under the Full Board") {
            p.back();
            await page.run(300);
            page.tap(/FULL BOARD/);
            await settle();
            const board = page.$(".full-board");
            await deletion!.reply();
            await page.run(300);
            check(`${tag}: the open board stays up`, !!board && page.$(".full-board") === board, now());
            if (page.$(".full-board")) p.back();
          } else if (broken) {
            // storage fails once, on the deleted pilot's sign-in
            const real = storage[broken].bind(storage);
            let failed = 0;
            storage[broken] = (k: string): any => {
              if (k === "orion.session" && !failed++) throw new Error("storage unavailable");
              return real(k);
            };
            await deletion!.reply();
            storage[broken] = real;
            check(`${tag}: storage failed`, failed > 0);
          } else if (deletion) await deletion.reply();
          else page.tap(/^Sign out$/);
          await page.run(300);
          if (!deletion) check(`${tag}: the board is read once`, s.to("/api/leaderboard/daily").length === reads + 1, s.to("/api/leaderboard/daily").length - reads);
          check(`${tag}: crew controls gone`, !!page.$(".launch") && !page.$(".creator-day-select"), now());
        }
        if (path.includes("expired")) page.now += 61_000;
        if (path === "expired, Fly again") page.tap(/^Fly again/i, ".gameover-actions");
        else if (!guest) page.$(".launch")!.click(); // it still says preview: this press only brings the live lobby
        await page.run(3000);
        check(`${tag}: at the live lobby, nothing spent`, p.hook.state === "menu" && !!page.$(".launch") && !offersPreview() && !page.$(".briefing") && unspent(), now());
        // what storage would not give up is left as it was, a dead token
        if (guest) check(`${tag}: nobody is signed in`, read(storage, "session") === (broken ? token : null) && !/OrbitQA/i.test(page.text(LOBBY)), now());
        if (broken) continue; // the launches of a page whose dead token stayed are counted below
        await launch(NAMES[live]);
        await p.airborne();
        check(`${tag}: flown once, ranked`, p.flights === 1 && p.day.used === 1, now());
        await p.crash(520);
        await settle();
        const sent = guest ? s.to("/api/runs").at(-1) : s.to(DAILY)[0];
        check(`${tag}: filed under the live patrol`, sent?.body.mutator === IDS[live] && s.to(DAILY).length === (guest ? 0 : 1) && !page.errors.length, [sent?.body.mutator, ...now()]);
      }
    }
    // a preview can swap the lobby's layout too: the reply to a deletion comes once Back has shown it
    const v3 = s.layout === "current"; // the live layout
    const params = { tabBar: true, briefing: true, pilotTab: false };
    s.shell = false;
    for (const swaps of ["layout and mutator", "layout", "mutator"]) {
      const tag = `deleted after Back, the preview swaps ${swaps}`;
      const other = swaps.startsWith("layout");
      const flags = {
        ...(swaps.endsWith("mutator") ? { "mutators.overlay": { enabled: true, params: overlay(true) } } : {}),
        ...(other ? { "ui.lobby": { enabled: !v3, params } } : {}),
      };
      s.calls = [];
      s.filed = [];
      s.me = (pilot) => {
        const armed = pilot === "OrbitQA";
        return { ...me(pilot), clipInbox: armed, creatorPreview: armed ? { expiresAt: at + 60_000, flags } : null };
      };
      s.rules = (c) => {
        if (c.path === "/api/leaderboard/daily") return { body: { date: day, entries: [{ callsign: "AceQA", best: 9000, mode: "desktop" }], me: null } };
        const reply = rules(c);
        if (c.path !== "/api/config") return reply;
        const { features } = reply.body as any;
        features.today = day;
        features.flags["ui.lobby"] = { kind: "client", versions: [{ id: 1, from: "2026-01-01", hash: "t", enabled: v3, params }] };
        return reply;
      };
      const storage = new FakeStorage();
      storage.setItem("orion.session", s.session("OrbitQA"));
      const p = await open(storage, at);
      const { page } = p;
      const isV3 = () => !!page.$(".lobby-v3");
      const reads = () => s.to("/api/leaderboard/daily").length;
      const now = () => [p.hook.state, isV3(), p.flights, p.day.used, page.text().slice(0, 160)];
      await openProfile(p);
      const deletion = pressDelete(p, s);
      p.back();
      await page.run(300);
      const lobby = page.$(".daily-lobby");
      check(`${tag}: the preview's lobby`, !!lobby && isV3() === (other ? !v3 : v3) && /PREVIEW/.test(page.text()) && !!page.$(".creator-day-select"), now());
      const before = reads();
      const focused = page.$("#daily-lobby-board-wrap button");
      focused?.focus();
      await deletion.reply();
      await page.run(300);
      check(`${tag}: one lobby, in the live layout`, isV3() === v3 && page.document.querySelectorAll(".daily-lobby").length === 1, now());
      if (!other) check(`${tag}: the same lobby and focus`, page.$(".daily-lobby") === lobby && !!focused && page.document.activeElement === focused, now());
      check(`${tag}: signed out, crew controls gone`, /sign in/i.test(page.text(".lobby-id-btn, .v3-id")) && !page.$(".creator-day-select") && !/OrbitQA/i.test(page.text()), now());
      check(`${tag}: the offer is the ranked one`, /LAUNCH PATROL/i.test(page.text(".launch")) && !/PREVIEW|not scored/i.test(page.text()), now());
      check(`${tag}: board rows up, one read`, /AceQA/.test(page.text("#daily-lobby-board-wrap")) && reads() === before + 1, reads() - before);
      storage.removeItem("orion.briefing.v1");
      page.$(".launch")!.click();
      if (v3) {
        await page.run(4500);
        check(`${tag}: briefed on the live patrol, nothing spent`, page.text(".briefing-name") === NAMES.off && !page.$(".briefing-preview") && !p.flights && !p.day.used, now());
        page.$(".briefing-launch")?.click();
      }
      await p.airborne();
      check(`${tag}: one ranked flight`, p.flights === 1 && p.day.used === 1 && !page.errors.length, now());
    }
    // a deleted pilot's token that storage would not give up: this page's guest still has three attempts
    s.me = me;
    s.rules = rules;
    for (const [op, then] of [["getItem", "nothing"], ["removeItem", "nothing"], ["removeItem", "another tab signs in"], ["removeItem", "a later sign-in ends"]] as const) {
      const tag = `dead token kept, ${op} failed, ${then}`;
      s.calls = [];
      s.filed = [];
      const storage = new FakeStorage();
      const dead = s.session("OrbitQA");
      storage.setItem("orion.session", dead);
      const p = await open(storage);
      const { page } = p;
      const now = () => [p.hook.state, p.flights, p.day, page.text().slice(0, 160)];
      await openProfile(p);
      const deletion = pressDelete(p, s);
      const failed = failOnce(storage, op);
      await deletion.reply();
      check(`${tag}: signed out, the token stays`, failed() && read(storage, "session") === dead && /sign in/i.test(page.text(LOBBY)), now());
      await page.run(300);
      if (then !== "nothing") {
        if (then === "a later sign-in ends") {
          await openProfile(p);
          p.submitLogin("VegaQA", "password2");
          await settle();
          check(`${tag}: signed in`, s.sessions.get(read(storage, "session") ?? "") === "VegaQA");
          if (!page.$(".launch")) p.back();
          await page.run(300);
          await openProfile(p);
          page.tap(/^Sign out$/);
          await page.run(300);
          storage.setItem("orion.session", dead); // from a tab that still had it: no longer this page's
        } else signInElsewhere(p, s, 700);
        const stored = read(storage, "session");
        const theirs = read(storage, "dailyAttempts");
        await p.fly(500);
        check(`${tag}: their sign-in and day are left alone`, p.flights === 1 && read(storage, "session") === stored && read(storage, "dailyAttempts") === theirs && !s.to(DAILY).length, now());
        continue;
      }
      for (let i = 1; i <= 3; i++) {
        await p.fly(500 + i);
        check(`${tag}: flight ${i} counted, flown as nobody`, p.flights === i && p.day.used === i && s.to("/api/runs").length === i && s.to("/api/runs").at(-1)!.token === null && !s.to(DAILY).length, now());
      }
      p.base();
      await page.run(500);
      check(`${tag}: no fourth ranked start offered`, !!page.$(".launch") && !/LAUNCH PATROL|FLY AGAIN/i.test(page.text(".launch")), now());
      page.$(".launch")?.click();
      await page.run(3500);
      check(`${tag}: none taken, the token as it was`, p.flights === 3 && p.day.used === 3 && read(storage, "session") === dead && !page.errors.length, now());
    }
  },
  async "session: a ranked briefing never turns into a free flight"(s, open) {
    current(s);
    const rules = s.rules.bind(s);
    const me = s.me.bind(s);
    let crew = false; // the profile brings a preview that leaves the day's mutator alone
    s.me = (pilot) => ({ ...me(pilot), clipInbox: crew, creatorPreview: crew ? { expiresAt: NOON + 600_000, flags: { overdrive: { enabled: true, params: {} } } } : null });
    s.rules = (c) => {
      const reply = rules(c);
      if (c.path !== "/api/config") return reply;
      (reply.body as any).features.flags["ui.lobby"] = { kind: "client", versions: [{ id: 1, from: "2026-01-01", hash: "t", enabled: true, params: { tabBar: s.layout === "current", briefing: true, pilotTab: false } }] };
      return reply;
    };
    for (const when of ["briefing", "warp"]) {
      for (const brings of ["preview", "nothing new"]) {
        const tag = `${brings}, in the ${when}`;
        crew = brings === "preview";
        s.calls = [];
        const storage = new FakeStorage();
        storage.setItem("orion.session", s.session("OrbitQA"));
        const { features } = s.rules({ path: "/api/config", body: {}, pilot: null, token: null, limit: null }).body as any;
        storage.setItem("orion.flags.v1", JSON.stringify({ fetchedAt: NOON - 60_000, payload: features }));
        const release = s.hold("/api/me");
        const p = await open(storage);
        const { page } = p;
        storage.removeItem("orion.briefing.v1");
        const seen = () => read(storage, "briefing.v1");
        const now = () => [p.hook.state, !!page.$(".briefing"), !!page.$(".briefing-preview"), p.flights, p.day.used, seen()];
        const atBase = () => p.hook.state === "menu" && !!page.$(LOBBY) && /PREVIEW/.test(page.text(LOBBY)) && !page.$(".briefing") && !page.$(".fade-out") && !p.flights && !p.day.used && !seen();
        page.$(".launch")!.click();
        await page.run(4500);
        const dialog = page.$(".briefing");
        check(`${tag}: briefed as ranked`, !!page.$(".briefing-ready") && !page.$(".briefing-preview"), now());
        if (when === "warp") {
          page.$(".briefing-launch")!.click();
          await page.run(200);
          check(`${tag}: confirmed, not flown or marked yet`, p.hook.state === "launching" && !p.flights && !seen(), now());
        }
        await release();
        if (!crew) {
          if (when === "briefing") {
            check(`${tag}: the same briefing stays`, !!dialog && page.$(".briefing") === dialog, now());
            page.key("Enter");
          }
          await p.airborne();
          await page.run(1000);
          check(`${tag}: flown once, ranked and marked`, p.flights === 1 && p.day.used === 1 && seen() === DAY, now());
          continue;
        }
        if (when === "briefing") check(`${tag}: closed at once`, atBase(), now());
        await page.run(3000);
        page.document.activeElement.blur();
        page.key("Enter");
        await page.run(3000);
        check(`${tag}: at Base with the preview on offer, nothing spent or marked`, atBase(), now());
        if (!atBase()) continue;
        page.$(".launch")!.click();
        await page.run(4500);
        check(`${tag}: the next press says PREVIEW`, !!page.$(".briefing-preview"), now());
        page.key("Enter");
        await p.airborne();
        await p.crash(520);
        await settle();
        check(`${tag}: and flies free`, !p.flights && !p.day.used && !seen() && !s.to(DAILY).length && !page.errors.length, now());
      }
    }
  },
  async "session: a checkout reply stays with its own paywall and pilot"(s, open) {
    current(s);
    const checkout = "/api/billing/checkout";
    const answers: Record<string, Reply> = {
      url: { body: { url: "about:blank#first" } },
      refusal: { status: 503, body: { error: "fixture refusal" } },
      password: { status: 403, body: { error: "fixture upgrade", code: "RECOVERABLE_ACCOUNT_REQUIRED" } },
    };
    const steps = (pattern: RegExp): string => s.to("/api/paywall").map((c) => c.body.step).filter((step) => pattern.test(step)).join();
    for (const [answer, reply] of Object.entries(answers)) {
      for (const then of ["waiting", "flight", "reopened", "replaced", "launching", "replaced, launching"]) {
        const tag = `${answer}, ${then}`;
        const replaced = then.startsWith("replaced");
        const launching = then.endsWith("launching");
        const left = then === "flight" || then === "reopened";
        s.calls = [];
        s.filed = [];
        const storage = new FakeStorage();
        if (!replaced) storage.setItem("orion.session", s.session("OrbitQA"));
        const p = await open(storage);
        const went: string[] = []; // a checkout address goes here and nowhere else
        p.page.window.location.assign = (url: string) => void went.push(url);
        const paywall = () => p.page.$(".gold-patrol-paywall");
        const buy = async (plan: string): Promise<void> => {
          await p.tell("orion-open-gold-patrol-paywall", { source: "wingmates" });
          p.page.$(plan === "yearly" ? ".paywall-plan.featured" : ".paywall-plan")!.click();
          await settle();
        };
        // an earlier login, given up on, that lands under OrbitQA's paywall and replaces nobody; then VegaQA's
        // own fresh choice, through the Google popup OrbitQA's login form left open, replaces OrbitQA there
        let replace = async (): Promise<void> => {};
        if (replaced) {
          const google = p.google(); // every login form offers it
          await openProfile(p);
          const abandoned = s.hold("/api/auth/login");
          p.submitLogin("VegaQA", "password2");
          p.back();
          await p.page.run(300);
          await openProfile(p);
          p.submitLogin("OrbitQA", "password1");
          await settle();
          replace = async () => {
            await abandoned();
            check(`${tag}: the given-up login keeps OrbitQA on`, s.sessions.get(read(storage, "session") ?? "") === "OrbitQA");
            s.on("/api/auth/google", () => ({ body: { token: s.session("VegaQA"), user: { callsign: "VegaQA", country: "CA" }, isNew: false } }));
            google("vega");
            await settle();
          };
        }
        if (launching) {
          await p.fly(400);
          await p.page.run(800);
        }
        const first = s.hold(checkout, () => reply);
        await buy("monthly");
        const old = paywall();
        check(`${tag}: one request, by OrbitQA`, !!old && s.to(checkout).length === 1 && s.to(checkout)[0]!.pilot === "OrbitQA");
        let second = async (): Promise<void> => {};
        if (left) {
          p.back();
          await p.page.run(300);
        }
        if (then === "flight") await p.launch();
        if (then === "reopened") {
          second = s.hold(checkout, () => ({ body: { url: "about:blank#second" } }));
          await buy("yearly");
        }
        const flownBefore = p.flights;
        if (launching) {
          p.page.document.activeElement.blur();
          p.page.key("Space");
          await p.page.run(100);
        }
        await replace();
        if (launching) check(`${tag}: the old paywall is still fading`, p.hook.state === "launching" && paywall() === old);
        const front = paywall();
        await first();
        if (then === "waiting") {
          check(`${tag}: one outcome`, steps(/^checkout_/) === (answer === "url" ? "checkout_redirect" : "checkout_error"), steps(/./));
          check(`${tag}: redirect`, went.join() === (answer === "url" ? "about:blank#first" : ""), went);
          if (answer === "refusal") {
            check(`${tag}: reason shown`, p.page.text("#paywall-error") === "fixture refusal", p.page.text());
            p.page.$(".paywall-plan")!.click();
            await settle();
            check(`${tag}: and another try`, s.to(checkout).length === 2);
          }
          if (answer === "password") check(`${tag}: password step`, /SECURE YOUR ACCOUNT/.test(p.page.text()), p.page.text());
          continue;
        }
        check(`${tag}: no redirect or outcome`, !went.length && !steps(/^checkout_/), [went, steps(/./)]);
        check(`${tag}: dismissed only by Back`, steps(/^dismiss$/) === (left ? "dismiss" : ""), steps(/./));
        check(`${tag}: no password step`, !/SECURE YOUR ACCOUNT/.test(p.page.text()), p.page.text());
        if (then === "flight") check(`${tag}: goes on`, p.hook.state === "playing" && !p.page.$(".launch") && !paywall(), p.page.text());
        if (then === "reopened") {
          check(`${tag}: the new one stays busy`, !!front && front !== old && paywall() === front && !!p.page.$(".paywall-plan.featured")!.disabled && !p.page.text("#paywall-error"), p.page.text());
          await second();
          check(`${tag}: and redirects alone`, went.join() === "about:blank#second", went);
        }
        if (then === "replaced") check(`${tag}: the menu names VegaQA`, !paywall() && !!p.page.$(".launch") && p.page.text(".lobby-id-btn, .v3-id").includes("VegaQA"), p.page.text());
        if (launching) {
          check(`${tag}: no menu over the launch`, p.hook.state === "launching" && !p.page.$(".launch"), p.page.text());
          await p.page.run(600);
          // OrbitQA's launch is not VegaQA's to fly: with VegaQA really signed in during its warp it stops at Base
          if (replaced) check(`${tag}: OrbitQA's launch does not fly for VegaQA`, p.hook.state === "menu" && !!p.page.$(".launch") && p.page.text(".lobby-id-btn, .v3-id").includes("VegaQA") && !paywall() && p.flights === flownBefore, p.page.text());
          else check(`${tag}: takes off`, p.hook.state === "playing" && !p.page.$(".launch") && !paywall(), p.page.text());
        }
        check(`${tag}: nothing sent again`, s.to(checkout).length === (then === "reopened" ? 2 : 1));
      }
    }
  },
  async "session: a late save leaves the next screen and flight alone"(s, open) {
    current(s);
    /** OrbitQA, one flight filed, with a new name on its way from the profile. */
    const renaming = async () => {
      s.calls = [];
      const p = await filing(s, open, "flown", [], 300);
      p.base();
      await p.page.run(300);
      await openProfile(p);
      p.page.type(p.page.$("#ui input")!, "NewQA");
      const reply = s.hold("/api/me", (c) => {
        s.sessions.set(c.token!, "NewQA");
        for (const f of s.filed) f.pilot = "NewQA";
        return { body: { user: { callsign: "NewQA", country: "CA" } } };
      });
      p.page.tap(/^Save$/);
      await settle();
      return { p, reply };
    };
    for (const where of ["flying", "reopened", "leaving", "still there"]) {
      const { p, reply } = await renaming();
      if (where !== "still there") p.back();
      if (where === "flying" || where === "reopened") await p.page.run(300);
      if (where === "flying") await p.launch();
      if (where === "reopened") await openProfile(p);
      const field = p.page.$("#ui input");
      await reply();
      if (where === "still there") check(`${where}: back to the menu`, !!p.page.$(".launch"), p.page.text());
      else if (where !== "flying") check(`${where}: the screen stays`, !!field && p.page.$("#ui input") === field, p.page.text());
      if (where === "leaving") {
        await p.page.run(300);
        check(`${where}: Back still works`, !!p.page.$(".launch"), p.page.text());
      }
      if (where !== "flying") continue;
      check(`${where}: no menu over it`, p.hook.state === "playing" && !p.page.$(".launch"), p.page.text());
      await p.crash(520);
      await settle();
      const sent = s.filed.filter((f) => f.score === 520);
      check(`${where}: filed once, under the new name`, sent.length === 1 && sent[0]!.pilot === "NewQA" && s.to(DAILY).length === 2, s.filed);
      check(`${where}: ranked for them`, /NewQA/i.test(p.slot) && /7/.test(p.slot), p.slot);
      check(`${where}: their second attempt of the day`, p.day.owner === "newqa" && p.day.used === 2 && same(p.day.best, { score: 520, time: 42, maxMultiplier: 1, rank: 7, attempt: 2 }), p.day);
      check(`${where}: and on the share`, /attempt 2\/3/.test(await p.share()));
    }
    // Skip already went on from the country step
    {
      const p = await open();
      const google = p.google();
      await openProfile(p);
      google("new");
      await settle();
      const reply = s.hold("/api/me", () => ({ body: { user: { callsign: "GoogleQA", country: "FR" } } }));
      p.page.tap(/^Confirm$/);
      p.page.tap(/^Skip$/);
      await p.page.run(300);
      await p.launch();
      await reply();
      check("country: no menu over the flight", p.hook.state === "playing" && !p.page.$(".launch"), p.page.text());
    }
    // the password step before Gold, with Back pressed and the page not gone yet
    {
      s.calls = [];
      const p = await guest(s, open);
      await p.tell("orion-open-gold-patrol-paywall", { source: "wingmates" });
      p.page.$(".paywall-plan")!.click();
      await settle();
      p.page.type(p.page.$("#ui input")!, "fixture-only");
      const reply = s.hold("/api/me", () => ({ body: { user: { callsign: "NovaQA", country: "CA" } } }));
      p.page.tap(/^Save password & continue$/);
      p.back();
      await reply();
      await p.page.run(300);
      check("password step: back on the paywall, nothing bought", !!p.page.$(".paywall-plan") && !s.to("/api/billing/checkout").length, p.page.text());
    }
  },

  // --- 12. a guest whose stored session has ended ---
  async "ended: a guest who already plays today is reopened as the same pilot"(s, open) {
    current(s);
    s.prior("NovaQA", 700);
    // signed in under an earlier version: a session and a key, and nothing that names the pilot
    const storage = new FakeStorage();
    const first = "0123456789abcdef".repeat(4); // as long as a real one
    s.sessions.set(first, "NovaQA");
    s.guests.set("NovaQA", "key-NovaQA");
    storage.setItem("orion.session", first);
    storage.setItem("orion.guestSecret", "key-NovaQA");
    await open(storage);
    check("one visit while signed in is enough", noted(storage) === "NovaQA" && !storage.getItem("orion.guestPilot")!.includes(first), storage.getItem("orion.guestPilot"));

    s.sessions.delete(first);
    s.calls = [];
    const p = await open(storage);
    const asked = s.to("/api/auth/guest");
    check(
      "asked once, to reopen and never to sign up",
      asked.length === 1 && same(asked[0]!.body, { reopenCallsign: "NovaQA", country: "", guestSecret: "key-NovaQA" }),
      asked.map((c) => c.body),
    );
    const now = read(storage, "session")!;
    check("signed in as the same pilot, same key", s.sessions.get(now) === "NovaQA" && now !== first && read(storage, "guestSecret") === "key-NovaQA");
    check("noted for the next time", noted(storage) === "NovaQA" && storage.getItem("orion.guestPilot")!.includes(now.slice(-12)));
    check("the lobby is theirs, with today's count", p.hook.state === "menu" && p.day.owner === "novaqa" && p.day.used === 1 && p.left === 2, [p.day, p.left]);
    await p.fly(800);
    check("and so is the next score", s.filed.length === 2 && s.filed[1]!.pilot === "NovaQA" && s.filed[1]!.score === 800, s.filed);

    // and again a month later: the note moved to the new session
    s.sessions.clear();
    await open(storage);
    check("the next end is reopened too", s.sessions.get(read(storage, "session") ?? "") === "NovaQA" && s.to("/api/auth/guest").length === 2);
  },
  async "ended: nothing is reopened that this device does not know as its guest"(s, open) {
    current(s);
    const ended = async (tag: string, storage: FakeStorage, at: At = {}): Promise<Pilot> => {
      s.sessions.clear();
      s.calls = [];
      const p = await open(storage, NOON, at);
      check(`${tag}: nothing asked`, s.to("/api/auth/guest").length === 0, s.to("/api/auth/guest").map((c) => c.body));
      check(`${tag}: signed out`, !read(storage, "session") && !p.page.window.__orionApi.holdsSession, read(storage, "session"));
      return p;
    };
    {
      const storage = new FakeStorage();
      storage.setItem("orion.session", "from-before");
      storage.setItem("orion.guestSecret", "key-NovaQA");
      s.guests.set("NovaQA", "key-NovaQA");
      await ended("never seen by this version", storage);
      check("never seen by this version: the key stays", read(storage, "guestSecret") === "key-NovaQA");
    }
    {
      const { page: { storage } } = await lapse(s, open);
      storage.removeItem("orion.guestSecret");
      await ended("no key", storage);
    }
    {
      const p = await lapse(s, open);
      const { storage } = p.page;
      await openProfile(p);
      p.page.tap(/^Sign out$/);
      await settle();
      check("signed out: the note is gone, the key stays", !storage.getItem("orion.guestPilot") && !!read(storage, "guestSecret"));
      await ended("signed out", storage);
      // a password pilot's session on the same device ends, with that guest's key still here
      storage.setItem("orion.session", s.session("OrbitQA"));
      await open(storage);
      check("registered: no note", !storage.getItem("orion.guestPilot"));
      await ended("registered", storage);
    }
    {
      // an earlier version's tab signed OrbitQA in: it left the guest's note as it was
      const { page: { storage } } = await lapse(s, open);
      storage.setItem("orion.session", s.session("OrbitQA"));
      check("another session: the note is still the guest's", noted(storage) === "NovaQA");
      await ended("another session", storage);
    }
    {
      const p = await lapse(s, open);
      const { storage } = p.page;
      await openProfile(p);
      await pressDelete(p, s).reply();
      check("deleted: note and key gone", !storage.getItem("orion.guestPilot") && !read(storage, "guestSecret"));
      storage.setItem("orion.guestSecret", "key-NovaQA");
      await ended("deleted", storage);
    }
    {
      const p = await lapse(s, open);
      s.on("/api/me", () => ({ body: { user: { callsign: "NovaQA", country: "CA" } } }));
      await p.page.window.__orionApi.updateProfile({ password: "fixture-only" });
      check("given a password: no note", !p.page.storage.getItem("orion.guestPilot"));
      await ended("given a password", p.page.storage);
    }
    {
      const { page: { storage } } = await lapse(s, open);
      s.shell = true;
      await ended("in the app", storage, { search: "?shell=1&appv=1.2&sessions=1", native: () => {} });
      await ended("on the app's play page", storage, { search: "?nativePlay=daily", native: () => {} });
      const app = new FakeStorage();
      app.setItem("orion.session", s.session("NovaQA"));
      app.setItem("orion.guestSecret", "key-NovaQA");
      await open(app, NOON, { search: "?shell=1&appv=1.2&sessions=1", native: () => {} });
      check("in the app: nothing is noted", !app.getItem("orion.guestPilot"));
    }
  },
  async "ended: a renamed guest comes back under the new name, or not at all"(s, open) {
    current(s);
    const p = await lapse(s, open);
    const { storage } = p.page;
    const old = storage.getItem("orion.guestPilot")!;
    s.on("/api/me", () => ({ body: { user: { callsign: "RenamedQA", country: "CA" } } }));
    await p.page.window.__orionApi.updateProfile({ callsign: "RenamedQA" });
    check("the note follows the name", noted(storage) === "RenamedQA");
    s.guests.set("RenamedQA", s.guests.get("NovaQA")!);
    s.guests.delete("NovaQA");
    s.guests.set("NovaQA", "key-of-a-stranger");
    s.sessions.clear();
    const kept = new FakeStorage();
    for (const [k, v] of storage.map) kept.setItem(k, v);
    await open(storage);
    check("reopened under the new name", s.sessions.get(read(storage, "session") ?? "") === "RenamedQA");
    // renamed where the note could not follow, and the old name is someone else's by now
    kept.setItem("orion.guestPilot", old);
    s.sessions.clear();
    await open(kept);
    check("the stranger's pilot is not opened", !read(kept, "session") && s.sessions.size === 0 && s.guests.size === 2, [...s.sessions]);
  },
  async "ended: a sign-in or a sign-out made meanwhile stands"(s, open) {
    current(s);
    for (const when of ["profile", "reopening"] as const) {
      for (const then of ["another pilot", "same pilot", "signed out"] as const) {
        const tag = `${then} in another tab, during the ${when}`;
        const { page: { storage } } = await lapse(s, open);
        s.sessions.clear();
        s.calls = [];
        const release = s.hold(when === "profile" ? "/api/me" : "/api/auth/guest");
        const p = await open(storage);
        const theirs = then === "signed out" ? null : s.session(then === "same pilot" ? "NovaQA" : "VegaQA");
        if (theirs) storage.setItem("orion.session", theirs);
        else storage.removeItem("orion.session");
        await release();
        check(`${tag}: kept`, read(storage, "session") === theirs, read(storage, "session"));
        check(`${tag}: this page is signed out`, !p.page.window.__orionApi.holdsSession);
        check(`${tag}: asked at most once`, s.to("/api/auth/guest").length === (when === "profile" ? 0 : 1));
      }
      for (const first of ["the login", "the reopening"]) {
        const tag = `login here during the ${when}, ${first} answered first`;
        const { page: { storage } } = await lapse(s, open);
        s.sessions.clear();
        const release = s.hold(when === "profile" ? "/api/me" : "/api/auth/guest");
        const p = await open(storage);
        const login = s.hold("/api/auth/login");
        await openProfile(p);
        p.submitLogin("VegaQA", "password2");
        await settle();
        await (first === "the login" ? login : release)();
        if (first !== "the login") check(`${tag}: nobody is signed in over the wait`, !p.page.window.__orionApi.signedIn);
        await (first === "the login" ? release : login)();
        check(`${tag}: the login wins`, s.sessions.get(read(storage, "session") ?? "") === "VegaQA" && p.page.window.__orionApi.user?.callsign === "VegaQA", read(storage, "session"));
      }
    }
    // the page's own way out, pressed while the pilot is being reopened
    const { page: { storage } } = await lapse(s, open);
    s.sessions.clear();
    const release = s.hold("/api/auth/guest");
    const p = await open(storage);
    void p.page.window.__orionApi.logout();
    await release();
    check("signed out here meanwhile: still signed out", !read(storage, "session") && !p.page.window.__orionApi.holdsSession);
  },
  async "ended: any failure is the sign-out it always was, once"(s, open) {
    current(s);
    const failures: Record<string, Handler> = {
      "409": () => ({ status: 409, body: { error: "could not reopen this guest pilot" } }),
      "an older server": () => ({ status: 400, body: { error: "callsign must be 3-20 letters, digits, - or _" } }),
      ...UNANSWERED,
      "a new pilot, which it must never take": () => ({ body: { token: "t-new", user: { callsign: "NovaQA", country: "" }, existing: false, guestSecret: "key-new" } }),
    };
    for (const [tag, fail] of Object.entries(failures)) {
      const { page: { storage } } = await lapse(s, open);
      const day = read(storage, "dailyAttempts");
      s.sessions.clear();
      s.calls = [];
      s.on("/api/auth/guest", fail);
      const p = await open(storage);
      if (tag === "no answer") {
        check(`${tag}: the lobby is up meanwhile`, p.hook.state === "menu" && !!p.page.$(".launch"));
        await p.page.run(3000);
      }
      const { __orionApi: api } = p.page.window;
      check(`${tag}: signed out, still online`, !read(storage, "session") && !api.holdsSession && api.online === true, [read(storage, "session"), api.online]);
      const kept = JSON.parse(storage.getItem("orion.guestPilot") ?? "null");
      check(`${tag}: key and day kept`, read(storage, "guestSecret") === "key-NovaQA" && read(storage, "dailyAttempts") === day);
      check(`${tag}: ${FINAL.has(tag) ? "a clear no: nothing is left to ask" : "no clear no: left for the next page"}`, FINAL.has(tag) ? !kept : kept?.ended === true && kept.callsign === "NovaQA", kept);
      await api.confirmAccount();
      await api.refreshAccount();
      await p.fly(640);
      check(`${tag}: the flight asks for a name, as before`, p.live, p.slot);
      check(`${tag}: one try in all`, s.to("/api/auth/guest").length === 1, s.to("/api/auth/guest").length);
      const before = s.filed.length;
      await p.saveAs("NovaQA");
      check(`${tag}: which still brings the pilot back`, s.sessions.get(read(storage, "session") ?? "") === "NovaQA" && s.filed.length === before + 1, p.slot);
      s.filed = [];
    }
  },
  async "ended: a reopening nobody answered is tried again by the next page, once a page"(s, open) {
    current(s);
    for (const [tag, fail] of Object.entries(UNANSWERED)) {
      s.prior("NovaQA", 700);
      const storage = await unanswered(s, open, fail);
      const guests = s.guests.size;
      s.calls = [];
      s.on("/api/auth/guest", fail);
      const second = await open(storage);
      if (tag === "no answer") {
        check(`${tag}, again: the lobby is up meanwhile`, second.hook.state === "menu" && !!second.page.$(".launch"));
        await second.page.run(3000);
      }
      check(`${tag}, again: one more try, then signed out`, s.to("/api/auth/guest").length === 1 && !read(storage, "session") && !second.page.window.__orionApi.holdsSession, s.to("/api/auth/guest").length);
      await second.page.run(60_000);
      check(`${tag}, again: no other by itself`, s.to("/api/auth/guest").length === 1);
      const p = await open(storage);
      const asked = s.to("/api/auth/guest");
      check(`${tag}: then the same pilot, by a reopen only`, s.sessions.get(read(storage, "session") ?? "") === "NovaQA" && p.page.window.__orionApi.signedIn && s.guests.size === guests && asked.every((c) => c.body.reopenCallsign === "NovaQA" && !("callsign" in c.body)));
      check(`${tag}: with their count`, p.day.owner === "novaqa" && p.day.used === 1 && p.left === 2, [p.day, p.left]);
      check(`${tag}: and nothing left waiting`, !JSON.parse(storage.getItem("orion.guestPilot")!).ended);
      s.filed = [];
    }
  },
  async "ended: an answer after the three seconds signs nobody in, and is not the last word"(s, open) {
    current(s);
    for (const late of ["yes", "no"]) {
      const { page: { storage } } = await lapse(s, open);
      s.sessions.clear();
      const release = s.hold("/api/auth/guest", late === "yes" ? undefined : () => ({ status: 409, body: { error: "no" } }));
      const p = await open(storage);
      await p.page.run(3400);
      await release();
      check(`late ${late}: signed out here`, !read(storage, "session") && !p.page.window.__orionApi.holdsSession);
      s.calls = [];
      await open(storage);
      const back = s.sessions.get(read(storage, "session") ?? "") === "NovaQA";
      check(`late ${late}: ${late === "yes" ? "the next page has the pilot back" : "a clear no is still final"}`, late === "yes" ? back : !back && !s.to("/api/auth/guest").length);
    }
  },
  async "ended: any choice of the pilot's ends the wait for the next page"(s, open) {
    current(s);
    const api = (p: Pilot): any => p.page.window.__orionApi;
    const down: Handler = () => ({ status: 503, body: {} });
    const signOut = async (p: Pilot): Promise<void> => {
      await api(p).logout();
      await settle();
    };
    s.pilots.set("VegaQA", "password2");
    /** `here`: on the page that was refused. Else in another tab, open since then. */
    const ways: Record<string, (p: Pilot, storage: FakeStorage) => Promise<unknown>> = {
      "a new pilot": async (p) => {
        await api(p).guestSignup("FreshQA", "CA");
        await signOut(p);
      },
      "a login": async (p) => {
        await api(p).login("VegaQA", "password2");
        await signOut(p);
      },
      "the same guest, signed out again": async (p) => {
        await api(p).guestSignup("NovaQA", "CA", "reopen");
        await signOut(p);
      },
      "the same guest, given a password": async (p) => {
        await api(p).guestSignup("NovaQA", "CA", "reopen");
        s.on("/api/me", () => ({ body: { user: { callsign: "NovaQA", country: "CA" } } }));
        await api(p).updateProfile({ password: "fixture-only" });
      },
      "the same guest, deleted": async (p, storage) => {
        await api(p).guestSignup("NovaQA", "CA", "reopen");
        s.on("/api/me", () => ({ body: { ok: true } }));
        await api(p).deleteAccount();
        storage.setItem("orion.guestSecret", "key-NovaQA");
      },
    };
    for (const [what, act] of Object.entries(ways)) {
      for (const where of ["here", "in another tab"]) {
        const storage = await unanswered(s, open, down);
        s.on("/api/auth/guest", down);
        const first = await open(storage);
        s.on("/api/auth/guest", down);
        const tab = where === "here" ? first : await open(storage);
        s.next.clear();
        await act(tab, storage);
        check(`${what}, ${where}: nothing is left waiting`, !JSON.parse(storage.getItem("orion.guestPilot") ?? "null")?.ended, storage.getItem("orion.guestPilot"));
        s.sessions.clear();
        s.calls = [];
        // what this device holds once every session is over, whoever had it
        if (what !== "the same guest, given a password") check(`${what}, ${where}: signed out`, !read(storage, "session"));
        await open(storage);
        check(`${what}, ${where}: the next page asks nothing`, !s.to("/api/auth/guest").length && !read(storage, "session"), s.to("/api/auth/guest").map((c) => c.body));
      }
    }
    // the same, while the next page is asking
    for (const then of ["signed out here", "another tab in and out", "another tab in"]) {
      const storage = await unanswered(s, open, down);
      s.on("/api/auth/guest", down);
      const tab = await open(storage);
      s.next.clear();
      const release = s.hold("/api/auth/guest");
      const p = await open(storage);
      if (then === "signed out here") void api(p).logout();
      else {
        await api(tab).login("VegaQA", "password2");
        if (then !== "another tab in") await signOut(tab);
      }
      await release();
      const session = read(storage, "session");
      check(`${then} meanwhile: that stands`, then === "another tab in" ? s.sessions.get(session ?? "") === "VegaQA" : !session, session);
      check(`${then} meanwhile: this page signs nobody in`, !api(p).holdsSession);
      if (then === "another tab in") await signOut(tab);
      s.sessions.clear();
      s.calls = [];
      await open(storage);
      check(`${then} meanwhile: the next page asks nothing`, !s.to("/api/auth/guest").length && !read(storage, "session"));
    }
    // a sign-in whose profile never loaded, with no sign-out after it
    {
      const storage = await unanswered(s, open, down);
      s.on("/api/auth/guest", down);
      const p = await open(storage);
      s.on("/api/me", down);
      await api(p).login("VegaQA", "password2");
      check("a login with no profile: signed in, nothing left waiting", s.sessions.get(read(storage, "session") ?? "") === "VegaQA" && !storage.getItem("orion.guestPilot"));
      s.sessions.clear();
      s.calls = [];
      await open(storage);
      await open(storage);
      check("a login with no profile: once it ends, no page asks for the guest", !s.to("/api/auth/guest").length && !read(storage, "session"));
    }
    // a login that failed chose nobody
    const storage = await unanswered(s, open, down);
    s.on("/api/auth/guest", down);
    const p = await open(storage);
    await api(p).login("VegaQA", "wrong").catch(() => {});
    await open(storage);
    check("a login that failed: the next page still asks", s.sessions.get(read(storage, "session") ?? "") === "NovaQA");
    // another tab open on the ended session, refused while the wait is on, does not end it
    const both = (await lapse(s, open)).page.storage;
    s.sessions.clear();
    const held = [s.hold("/api/auth/guest", down), s.hold("/api/auth/guest", down)];
    await open(both);
    await open(both);
    for (const release of held) await release();
    await open(both);
    check("two tabs refused at once: the next page still asks", s.sessions.get(read(both, "session") ?? "") === "NovaQA");
  },
  async "ended: runs flown before the next page has the pilot back"(s, open) {
    current(s);
    const down: Handler = () => ({ status: 503, body: {} });
    s.filed = [];
    {
      // saved by name on the page that was refused
      const storage = await unanswered(s, open, down);
      s.on("/api/auth/guest", down);
      const p = await open(storage);
      await p.fly(640);
      check("signed out: the result asks for a name", p.live && !s.filed.length, p.slot);
      await p.saveAs("NovaQA");
      check("saved: that pilot's, once", s.filed.length === 1 && s.filed[0]!.pilot === "NovaQA", s.filed);
      s.calls = [];
      await open(storage);
      check("saved: nothing left to ask", !s.to("/api/auth/guest").length && s.sessions.get(read(storage, "session") ?? "") === "NovaQA");
    }
    s.filed = [];
    {
      // left unsaved: nobody's, as before, and never filed for anyone by the next page
      const storage = await unanswered(s, open, down);
      s.on("/api/auth/guest", down);
      const first = await open(storage);
      await first.fly(650);
      const p = await open(storage);
      check("unsaved: the pilot is back, nothing filed for them", p.page.window.__orionApi.user?.callsign === "NovaQA" && !s.filed.length, s.filed);
      await p.fly(660);
      check("unsaved: their next one is filed for them", s.filed.length === 1 && s.filed[0]!.pilot === "NovaQA" && s.filed[0]!.score === 660, s.filed);
    }
    for (const answer of ["yes", "none"]) {
      s.filed = [];
      const storage = await unanswered(s, open, down);
      const guests = s.guests.size;
      s.calls = [];
      const release = s.hold("/api/auth/guest");
      const p = await open(storage);
      p.page.$(".launch")!.click();
      await p.page.run(400);
      check(`launched while the next page asks, ${answer}: the press waits`, p.hook.state === "menu" && !p.flights, p.hook.state);
      if (answer === "yes") await release();
      else await p.page.run(3000);
      await p.airborne();
      await release();
      await p.crash(670);
      if (answer !== "yes") {
        check("  none: held for a name", p.live && !s.filed.length, p.slot);
        await p.saveAs("NovaQA");
      }
      check(`  ${answer}: filed once for that pilot`, s.filed.length === 1 && s.filed[0]!.pilot === "NovaQA" && s.guests.size === guests, s.filed);
    }
  },
  async "ended: a launch pressed meanwhile flies, for the right pilot"(s, open) {
    current(s);
    {
      s.filed = [];
      const { page: { storage } } = await lapse(s, open);
      s.sessions.clear();
      const release = s.hold("/api/auth/guest");
      const p = await open(storage);
      p.page.$(".launch")!.click();
      await p.page.run(400);
      check("reopened: the press waits for the count", p.hook.state === "menu" && !p.flights, p.hook.state);
      await release();
      await p.airborne();
      await p.crash(910);
      check("reopened: filed once, for that pilot", s.filed.length === 1 && s.filed[0]!.pilot === "NovaQA" && s.filed[0]!.score === 910, s.filed);
      check("reopened: on that pilot's day", p.day.owner === "novaqa" && p.day.used === 1 && p.day.best?.score === 910, p.day);
    }
    {
      // a launch still nobody's while the session was in doubt is counted on the reopened pilot's day
      s.filed = [];
      const { page: { storage } } = await lapse(s, open);
      s.sessions.clear();
      const release = s.hold("/api/auth/guest");
      const p = await open(storage);
      p.page.window.__orionApi.signIn.early = { date: DAY, used: 1, best: { score: 555, time: 42, maxMultiplier: 1, rank: null, attempt: 1 } };
      await release();
      check("an early flight is on the reopened pilot's day, once", p.day.owner === "novaqa" && p.day.used === 1 && p.day.best?.score === 555 && p.left === 2, [p.day, p.left]);
    }
    {
      s.filed = [];
      const { page: { storage } } = await lapse(s, open);
      s.sessions.clear();
      const release = s.hold("/api/auth/guest");
      const p = await open(storage);
      const guests = s.guests.size;
      p.page.$(".launch")!.click();
      await p.page.run(3000);
      await p.airborne();
      check("no answer in three seconds: it flies as signed out", !p.page.window.__orionApi.holdsSession);
      await release();
      check("a late answer signs nobody in under the flight", !read(storage, "session") && p.hook.state === "playing");
      await p.crash(920);
      check("its result is held for a name", p.live && !s.filed.length, p.slot);
      await p.saveAs("NovaQA");
      check("and saved by that pilot, with no new one", s.filed.length === 1 && s.filed[0]!.pilot === "NovaQA" && s.guests.size === guests, s.filed);
    }
  },
  async "ended: a flight already up when the session is refused goes to its pilot"(s, open) {
    current(s);
    const { page: { storage } } = await lapse(s, open);
    s.filed = [];
    // up before the session ended: only its score finds that out
    const p = await open(storage);
    await p.launch();
    const flying = read(storage, "session")!;
    s.sessions.delete(flying);
    const other = await open(storage); // another tab finds it first and has the pilot reopened
    check("the other tab reopened them", s.sessions.get(read(storage, "session") ?? "") === "NovaQA" && other.page.window.__orionApi.signedIn);
    await p.crash(930);
    check("nothing is filed for anyone else, and the score is not lost", !s.filed.length && /Score not saved/.test(p.slot) && /Sign back in/.test(p.slot), p.slot);
    p.page.tap(/^Sign back in$/, "#rank-line");
    await settle();
    check("signed back in, it is filed once", s.filed.length === 1 && s.filed[0]!.pilot === "NovaQA" && s.filed[0]!.score === 930, [s.filed, p.slot]);
  },
  async "ended: the app reopens the guest and the page inside it follows"(s, open) {
    current(s);
    s.shell = true;
    for (const when of ["the page signed itself out first", "a guest's flight is up by then", "a flight was up before the session ended"]) {
      s.filed = [];
      s.calls = [];
      s.guests.clear();
      s.guests.set("NovaQA", "key-NovaQA");
      const storage = new FakeStorage();
      const old = s.session("NovaQA");
      storage.setItem("orion.session", old);
      storage.setItem("orion.guestSecret", "key-NovaQA");
      const before = when.startsWith("a flight was up");
      if (!before) s.sessions.clear();
      const posted: any[] = [];
      const p = await open(storage, NOON, { search: "?shell=1&appv=1.3&sessions=1", native: (m) => posted.push(m) });
      if (before) {
        await p.launch();
        s.sessions.clear();
      } else {
        check(`${when}: signed out and reported once, nothing reopened by the page`,
          !read(storage, "session") && posted.filter((m) => m.type === "signedOut").length === 1 && !s.to("/api/auth/guest").length, posted);
        if (when.startsWith("a guest's")) await p.launch();
      }
      const next = s.session("NovaQA");
      await resume(p, old, next);
      check(`${when}: the pilot is back`, read(storage, "session") === next && p.page.window.__orionApi.user?.callsign === "NovaQA" && p.page.window.__orionApi.isGuest);
      if (p.hook.state === "playing") await p.crash(930);
      else await p.fly(930);
      if (!s.filed.length) await p.saveAs("NovaQA"); // flown as nobody: it asks, and never files by itself
      check(`${when}: the flight is filed once, for them`, s.filed.length === 1 && s.filed[0]!.pilot === "NovaQA" && s.filed[0]!.score === 930, [s.filed, p.slot]);
      check(`${when}: one attempt on their day`, p.day.owner === "novaqa" && p.day.used === 1 && p.day.best?.score === 930, p.day);
      check(`${when}: still the same guest, same key`, s.guests.size === 1 && read(storage, "guestSecret") === "key-NovaQA" && !s.to("/api/auth/guest").length, s.to("/api/auth/guest").map((c) => c.body));
    }
  },
  async "ended: the app reopens the guest while their result asks for a name"(s, open) {
    current(s);
    s.shell = true;
    /** Signed out in the app, a flight of 930 on screen, and the session the app then gets for NovaQA. */
    const asked = async () => {
      s.filed = [];
      s.calls = [];
      s.guests.clear();
      s.guests.set("NovaQA", "key-NovaQA");
      const storage = new FakeStorage();
      const old = s.session("NovaQA");
      storage.setItem("orion.session", old);
      storage.setItem("orion.guestSecret", "key-NovaQA");
      s.sessions.clear();
      const p = await open(storage, NOON, { search: "?shell=1&appv=1.3&sessions=1", native: () => {} });
      await p.fly(930);
      if (!p.live) throw new Error(`no name form: ${p.slot}`);
      return { p, old, next: s.session("NovaQA") };
    };
    const question = /Save this score as NovaQA\?/;
    {
      const { p, old, next } = await asked();
      p.page.type(p.name!, "Nova");
      await resume(p, old, next);
      check("the pilot is asked, in place of the name form", question.test(p.slot) && !p.name, p.slot);
      check("nothing is filed by itself", !s.to(DAILY).length && !s.to("/api/auth/guest").length, s.calls.map((c) => c.path));
      await p.tell("orion-native-session", { signedIn: true });
      check("the same session again changes nothing", question.test(p.slot) && !s.to(DAILY).length, p.slot);
      p.page.tap(/Save score/, "#rank-line");
      await settle();
      check("one Save files it once, for them", s.filed.length === 1 && s.filed[0]!.pilot === "NovaQA" && s.filed[0]!.score === 930, [s.filed, p.slot]);
      check("one attempt on their day", p.day.owner === "novaqa" && p.day.used === 1 && p.day.best?.score === 930, p.day);
      await p.tell("orion-native-session", { signedIn: true });
      check("a saved result asks nothing more", !question.test(p.slot) && s.filed.length === 1, p.slot);
    }
    {
      // the name is on its way when the session comes: no question that the refused signup would paint over
      const { p, old, next } = await asked();
      const signup = s.hold("/api/auth/guest");
      p.page.type(p.name!, "Nova");
      p.page.key("Enter");
      await settle();
      await resume(p, old, next);
      check("a name on its way: no question", !question.test(p.slot), p.slot);
      await signup();
      check("a name on its way: said not saved, nothing filed", /pilot changed during signup/.test(p.slot) && !s.filed.length && read(p.page.storage, "session") === next, p.slot);
    }
    {
      // a sign-in asked for from this result is still loading: it files the score itself, as before
      const { p, old, next } = await asked();
      p.page.tap(/Already a pilot/, "#rank-line");
      const profile = s.hold("/api/me");
      await resume(p, old, next);
      await p.tell("orion-native-session", { signedIn: true });
      check("a sign-in still loading: no question", !question.test(p.slot) && !s.filed.length, p.slot);
      await profile();
      check("a sign-in still loading: it files the score once", s.filed.length === 1 && s.filed[0]!.pilot === "NovaQA", [s.filed, p.slot]);
    }
    for (const then of ["closed again", "another pilot signs in"]) {
      // Settings opened from the result while the reopened pilot's account was on its way
      const tag = `Settings opened meanwhile, ${then}`;
      const { p, old, next } = await asked();
      const profile = s.hold("/api/me");
      await resume(p, old, next);
      p.page.tap(/Already a pilot/, "#rank-line");
      await profile();
      check(`${tag}: nothing filed by itself`, !s.filed.length, p.slot);
      if (then === "closed again") {
        await p.tell("shellSettingsClosed", {});
        check(`${tag}: the pilot is asked`, question.test(p.slot), p.slot);
        continue;
      }
      p.page.window.localStorage.setItem("orion.session", s.session("Bravo"));
      await p.tell("orion-native-session", { signedIn: true });
      check(`${tag}: filed once, for the one who signed in`, s.filed.length === 1 && s.filed[0]!.pilot === "Bravo", [s.filed, p.slot]);
    }
  },
};

/** Runs in the page what the app sends it after a reopening (scripts/test-native-guest.swift proves when it does). */
async function resume(p: Pilot, refused: string, next: string): Promise<void> {
  const swift = readFileSync(new URL("../ios/App/App/WebPlay.swift", import.meta.url), "utf8");
  const script = swift.split("func resumeSession(after refused: String) {")[1]?.match(/"""\n([\s\S]*?)"""/)?.[1];
  if (!script) throw new Error("WebPlay.swift no longer has resumeSession()");
  const js = script.replace("\\(Self.jsLiteral(refused))", JSON.stringify(refused.slice(-12))).replace("\\(Self.jsLiteral(token))", JSON.stringify(next));
  new Function("localStorage", "window", "CustomEvent", js)(p.page.storage, p.page.window, p.page.window.CustomEvent);
  await settle();
}

/** The pilot's own profile, or the login screen when nobody is signed in. */
async function openProfile(p: Pilot): Promise<void> {
  p.page.$(".lobby-id-btn, .v3-id")!.click();
  await settle();
}

/** NovaQA, a guest just saved from a flight of 400, back at the menu. */
async function guest(s: Server, open: Open): Promise<Pilot> {
  const p = await open();
  await p.fly(400);
  await p.saveAs("NovaQA");
  p.base();
  await p.page.run(300);
  const { storage } = p.page;
  if (s.sessions.get(read(storage, "session") ?? "") !== "NovaQA" || !read(storage, "guestSecret")) throw new Error(`no guest: ${p.page.text()}`);
  return p;
}

/** Replies that say nothing about the guest, and the ones above that are a clear no. */
const UNANSWERED: Record<string, Handler> = {
  "busy": () => ({ status: 429, body: { error: "slow down" } }),
  "broken": () => ({ status: 500, body: {} }),
  "offline": () => ({ lost: true }),
  "a reply cut off": () => ({ cut: true }),
  "no answer": () => new Promise<Reply>(() => {}),
};
const FINAL = new Set(["409", "an older server", "a new pilot, which it must never take"]);

/** NovaQA's session has ended and the page that found out got no answer to its reopening. */
async function unanswered(s: Server, open: Open, fail: Handler): Promise<FakeStorage> {
  const { page: { storage } } = await lapse(s, open);
  s.sessions.clear();
  s.on("/api/auth/guest", fail);
  const p = await open(storage);
  await p.page.run(3000);
  if (read(storage, "session") || p.page.window.__orionApi.holdsSession) throw new Error("still signed in");
  return storage;
}

/** The guest this device has noted for its session. */
const noted = (f: FakeStorage): unknown => JSON.parse(f.getItem("orion.guestPilot") ?? "null")?.callsign;

/** NovaQA, a guest of an earlier day on a device of their own, signed in at the menu. End `s.sessions` and open it again. */
async function lapse(s: Server, open: Open): Promise<Pilot> {
  const storage = new FakeStorage();
  s.guests.clear();
  s.guests.set("NovaQA", "key-NovaQA");
  storage.setItem("orion.session", s.session("NovaQA"));
  storage.setItem("orion.guestSecret", "key-NovaQA");
  const p = await open(storage);
  if (noted(storage) !== "NovaQA") throw new Error(`no guest noted: ${p.page.text()}`);
  return p;
}

/**
 * Press Delete account and say yes. The fixture answers "deleted" once `reply` is called and
 * deletes nothing. `hold: false` uses the answer an earlier press that sent nothing left waiting.
 */
function pressDelete(p: Pilot, s: Server, then: Handler = () => ({ body: { ok: true } }), hold = true) {
  let prompts = 0;
  p.page.window.confirm = () => (prompts++, true);
  const before = s.to("/api/me").length;
  const reply = hold ? s.hold("/api/me", then) : settle;
  p.page.tap(/^Delete account$/);
  return { before, reply, prompts: () => prompts, sent: s.to("/api/me").slice(before) };
}

/** The next `op` on the stored sign-in throws, once. Call the result to mend it: did it throw? */
function failOnce(storage: FakeStorage, op: "getItem" | "removeItem"): () => boolean {
  const real = storage[op].bind(storage);
  let failed = false;
  storage[op] = (k: string): any => {
    if (k === "orion.session" && !failed) {
      failed = true;
      throw new Error("storage unavailable");
    }
    return real(k);
  };
  return () => {
    storage[op] = real;
    return failed;
  };
}

/** Pick the latest past patrol this pilot can fly from the calendar. */
async function pickPast(p: Pilot): Promise<void> {
  p.page.$(".lobby-patrols-card button")!.click();
  await settle();
  const fly = p.page.document.querySelectorAll("#ui button").filter((b) => /this patrol/i.test(b.textContent)).at(-1);
  if (!fly) throw new Error(`no past patrol: ${p.page.text()}`);
  fly.click();
}
async function openPast(p: Pilot): Promise<void> {
  await pickPast(p);
  await p.airborne();
}
/** A past patrol's board answers second place, with or without the facts of that day. */
function pastReply(c: Call, facts?: (date: string) => object): Reply {
  const daily = facts?.(c.body.dailyDate);
  return { body: { best: c.body.score, dailyRank: 2, worldRank: null, countryRank: null, newBadges: [], ...(daily ? { daily } : {}) } };
}

/** Sam's seeds: the best came first. */
const SEEDS = [30, 10, 20];
const noProfile: Handler = () => ({ status: 500, body: {} });
const sorted = (o: any): string => JSON.stringify(o && Object.fromEntries(Object.entries(o).sort()));
/** Same fields and values, whatever their order. */
function same(a: any, b: any): boolean {
  return sorted({ ...a, best: sorted(a?.best) }) === sorted({ ...b, best: sorted(b?.best) }) && !a === !b;
}
function current(s: Server): void {
  s.facts = true;
  s.fairness = true;
}
/** VegaQA signs this device in from another tab and has flown once there. Returns the day they leave. */
function signInElsewhere(p: Pilot, s: Server, score: number, date = DAY): object {
  const day = { date, used: 1, best: { ...bare(score), time: 60, attempt: 1 }, owner: "vegaqa" };
  p.page.storage.setItem("orion.session", s.session("VegaQA"));
  p.page.storage.setItem("orion.dailyAttempts", JSON.stringify(day));
  return day;
}
/** A guest's page on a device where OrbitQA flew `flights` today and then signed out. */
async function handedOver(s: Server, open: Open, flights: number): Promise<Pilot> {
  const p = await filer(s, open, "flown");
  for (let i = 1; i <= flights; i++) await p.fly(i * 100);
  p.page.storage.removeItem("orion.session");
  return open(p.page.storage);
}
/** A pilot about to fly: a guest, whose next sign-in gets no profile, or one signed in since boot. */
async function filer(s: Server, open: Open, path: "login" | "flown", now = NOON): Promise<Pilot> {
  const storage = new FakeStorage();
  if (path === "flown") storage.setItem("orion.session", s.session("OrbitQA"));
  const p = await open(storage, now);
  if (path === "login") s.on("/api/me", noProfile);
  return p;
}
/** One flight filed for OrbitQA, whose `prior` scores came from elsewhere and are news to this page. */
async function filing(s: Server, open: Open, path: "login" | "flown", prior: number[], score: number): Promise<Pilot> {
  if (prior.length || !s.ledger.size) s.filed = [];
  s.calls = [];
  const p = await filer(s, open, path);
  s.prior("OrbitQA", ...prior);
  await p.fly(score);
  if (path === "login") await p.login();
  return p;
}
/** Let the page confirm its held sign-in's account, as its next launch or lobby would, then settle. */
async function confirmed(p: Pilot): Promise<void> {
  await p.page.window.__orionApi.confirmAccount();
  await p.page.run(300);
}
/** OrbitQA in the app's shell, with what the page posts to it. */
async function app(s: Server, open: Open): Promise<Pilot & { posted: any[] }> {
  const storage = new FakeStorage();
  storage.setItem("orion.session", s.session("OrbitQA"));
  const posted: any[] = [];
  return Object.assign(await open(storage, NOON, { search: "?shell=1&appv=1.2&sessions=1", native: (m) => posted.push(m) }), { posted });
}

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
    await run(`${layout}: ${label}`, async () => {
      await body(server, (...a) => Pilot.open(server, ...a));
      check("no Daily sent on the plain score route", server.plainDailies === 0, server.plainDailies);
    });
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
    const real = ["/api/auth/guest", DAILY, "/api/scores", "/api/me", "/api/leaderboard/daily"];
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
    check("score filed on the conditional route and ranked", status.includes(`${DAILY} 200`) && /LoopbackQA/i.test(p.slot), [status, p.slot]);
    check("no Daily on the plain route", !status.some((x) => x.startsWith("/api/scores ")), status);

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
