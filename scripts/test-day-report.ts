// The day report's rules, the shown marker and its storage, the gated What's new entries and the
// admin message filter. Offline, DOM-free. The real client runs in scripts/test-day-report-page.ts.
//
//   npx tsx scripts/test-day-report.ts

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

class Store {
  map = new Map<string, string>();
  denyRead = (_k: string) => false;
  denyWrite = (_k: string) => false;
  getItem(k: string): string | null {
    if (this.denyRead(k)) throw new Error("SecurityError");
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    if (this.denyWrite(k)) throw new Error("QuotaExceededError");
    this.map.set(k, String(v));
  }
  removeItem(k: string): void {
    if (this.denyWrite(k)) throw new Error("QuotaExceededError");
    this.map.delete(k);
  }
}
const store = new Store();
Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true });

const report = await import("../src/dayReport.ts");
const save = await import("../src/save.ts");
const updates = await import("../src/updates.ts");
const { dayUiFeatures } = await import("../src/flags.ts");
const { menuRowSpecs } = await import("../src/lobby/menuRows.ts");
const {
  buildDayReport, recordRunMeasure, loadDayMeasures, dropDayMeasures, resetDayMeasuresForTest, sameMeasureOwner,
  previousPatrolBest, previousPatrolDate, reportDetailLines, reportKicker, formatFlight, deltaLine, nextPatrolLine, DAY_MEASURES_KEY,
} = report;

const ROOT = path.resolve(new URL(".", import.meta.url).pathname, "..");
let passed = 0;
function check(label: string, fn: () => void): void {
  try {
    fn();
    passed++;
  } catch (e) {
    console.error(`FAIL  ${label}`);
    throw e;
  }
}
const fresh = (): void => {
  store.map.clear();
  store.denyRead = store.denyWrite = () => false;
  resetDayMeasuresForTest();
  save.resetPatrolCompleteShownForTest();
};

const DAY = "2026-12-22";
const ACE = { owner: "ace", ownerSince: 1_760_000_000_000 };
const best = (score: number, attempt: number, rank: number | null = 14) => ({ score, time: 1, maxMultiplier: 2, rank, attempt });
/** Lucas's example: 10,603, 8,755 and 9,140; run 2 is the longest at 2:41; FOCUS once, twice and once. */
const EXAMPLE = [
  { attempt: 1, score: 10_603, seconds: 132.4, focus: 1 },
  { attempt: 2, score: 8_755, seconds: 161.7, focus: 2 },
  { attempt: 3, score: 9_140, seconds: 140, focus: 1 },
];
const dayOf = (owner: object = ACE, used = 3) => ({ date: DAY, used, best: best(10_603, 1), ...owner });
const recordAll = (owner: object = ACE, runs = EXAMPLE): void => {
  for (const r of runs) recordRunMeasure({ date: DAY, ...owner }, r);
};
const input = (over: Partial<Parameters<typeof buildDayReport>[0]> = {}) => ({
  date: DAY, today: DAY, day: dayOf(), measures: loadDayMeasures(), previousBest: 9_703, signedIn: true, ...over,
});

check("the final-flight example reads in full", () => {
  fresh();
  recordAll();
  const r = buildDayReport(input());
  assert.deepEqual(r.best, { score: 10_603, run: 1 });
  assert.equal(r.delta, 900);
  assert.equal(r.rankAtFiling, 14);
  assert.equal(r.longest, 161.7, "the longest run is another flight than the best");
  assert.equal(r.focus, 4);
  assert.equal(r.closed, false);
  assert.deepEqual(reportDetailLines(r).map((l) => l.text), [
    "+900 vs previous patrol",
    "#14 on the board at last filing",
    "Longest flight 2:41",
    "Focus ×4",
  ]);
  assert.equal(reportDetailLines(r)[0].tone, "up");
});

check("the place: at filing only when the best was the day's last flight, else at last filing", () => {
  fresh();
  const words = (day: object): string[] => reportDetailLines(buildDayReport(input({ day: day as never }))).map((l) => l.text);
  assert.ok(words({ ...dayOf(), best: best(10_603, 3) }).includes("#14 on the board at filing"));
  assert.ok(words({ ...dayOf(), best: best(10_603, 2) }).includes("#14 on the board at last filing"));
  assert.ok(words({ ...dayOf(), best: best(10_603, 0) }).includes("#14 on the board at last filing"), "an unknown run claims nothing");
});

check("a best nobody confirmed says so, with no comparison and no place", () => {
  fresh();
  const out = buildDayReport(input({ confirmed: false }));
  assert.equal(out.scope, "unconfirmed");
  assert.equal(out.delta, null);
  assert.equal(out.rankAtFiling, null, "the stored place can belong to another, lower flight");
  assert.deepEqual(reportDetailLines(out).map((l) => l.text), ["On this device, not confirmed on the board"]);
  const guest = buildDayReport(input({ day: dayOf({}), signedIn: false, previousBest: null }));
  assert.deepEqual(reportDetailLines(guest).map((l) => l.text), ["On this device"]);
  assert.equal(buildDayReport(input({ confirmed: true })).scope, undefined);
  assert.deepEqual(reportDetailLines({ date: DAY, closed: false, best: { score: 1, run: 1 }, delta: null, rankAtFiling: null, longest: null, focus: null }), [], "a report without the new fields still reads");
});

check("a closed patrol keeps its own name", () => {
  assert.equal(reportKicker({ date: DAY, closed: false }), "BEST OF THE DAY");
  assert.equal(reportKicker({ date: DAY, closed: true }), "BEST OF DEC 22");
  assert.equal(reportKicker({ date: "2027-01-01", closed: true }), "BEST OF JAN 1");
});

check("measurements another tab dropped do not come back from this page's memory", () => {
  fresh();
  recordAll();
  store.map.delete(DAY_MEASURES_KEY); // as dropDayMeasures does there for a refused flight
  assert.equal(loadDayMeasures(), null);
  assert.equal(buildDayReport(input({ measures: loadDayMeasures() })).longest, null);
});

check("a lower best than the previous patrol is quiet, never a loss headline", () => {
  fresh();
  recordAll();
  const r = buildDayReport(input({ previousBest: 11_166 }));
  assert.equal(deltaLine(r.delta!), "-563 vs previous patrol");
  assert.equal(reportDetailLines(r)[0].tone, "quiet");
  assert.equal(deltaLine(0), "Level with previous patrol");
});

check("no comparison without a proven previous patrol", () => {
  fresh();
  recordAll();
  assert.equal(buildDayReport(input({ previousBest: null })).delta, null);
  assert.equal(buildDayReport(input({ previousBest: 0 })).delta, null, "a zero is no known score");
});

check("Focus disabled: no Focus line, never a fake zero", () => {
  fresh();
  recordAll(ACE, EXAMPLE.map((r) => ({ ...r, focus: null })));
  const r = buildDayReport(input());
  assert.equal(r.focus, null);
  assert.equal(r.longest, 161.7);
  assert.ok(!reportDetailLines(r).some((l) => /Focus/.test(l.text)));
});

check("Focus on only part of the day, or none fired: no Focus line", () => {
  fresh();
  recordAll(ACE, [EXAMPLE[0], { ...EXAMPLE[1], focus: null }, EXAMPLE[2]]);
  assert.equal(buildDayReport(input()).focus, null);
  fresh();
  recordAll(ACE, EXAMPLE.map((r) => ({ ...r, focus: 0 })));
  assert.equal(buildDayReport(input()).focus, null, "a measured zero says nothing worth a line");
});

check("a quit, or a flight measured elsewhere, leaves the day partial: no longest, no Focus", () => {
  fresh();
  recordAll(ACE, EXAMPLE.slice(0, 2));
  const r = buildDayReport(input());
  assert.equal(r.longest, null);
  assert.equal(r.focus, null);
  assert.deepEqual(r.best, { score: 10_603, run: 1 }, "the best still leads");
});

check("measurements that disagree with the day's best prove nothing", () => {
  fresh();
  recordAll(ACE, [{ ...EXAMPLE[0], score: 9_999 }, EXAMPLE[1], EXAMPLE[2]]);
  assert.equal(buildDayReport(input()).longest, null);
});

check("ownership: renamed is the same pilot; reused callsign, joining and callsign-only are not", () => {
  fresh();
  recordAll();
  const renamed = buildDayReport(input({ day: dayOf({ owner: "ace-two", ownerSince: ACE.ownerSince }) }));
  assert.equal(renamed.longest, 161.7);
  const reused = buildDayReport(input({ day: dayOf({ owner: "ace", ownerSince: ACE.ownerSince + 1 }) }));
  assert.equal(reused.longest, null);
  const joined = buildDayReport(input({ day: dayOf({ owner: "ace" }) }));
  assert.equal(joined.longest, null, "a callsign alone never matches");
  fresh();
  recordAll({});
  assert.equal(buildDayReport(input({ day: dayOf(ACE) })).longest, null, "a guest's device day is not the account's");
  assert.equal(buildDayReport(input({ day: dayOf({}), signedIn: false })).longest, 161.7, "the same guest device day reads");
  assert.equal(buildDayReport(input({ day: dayOf({}), signedIn: false })).rankAtFiling, null, "no account, no board place");
  assert.equal(sameMeasureOwner({ owner: "a" }, { owner: "a" }), false);
  assert.equal(sameMeasureOwner({}, {}), true);
});

check("another day's measurements are never used", () => {
  fresh();
  recordAll();
  assert.equal(buildDayReport(input({ date: "2026-12-23", today: "2026-12-23", day: { ...dayOf(), date: "2026-12-23" } })).longest, null);
});

check("attempt zero is an unknown run: no Run label; no completed run: no score at all", () => {
  fresh();
  const unknown = buildDayReport(input({ day: { date: DAY, used: 3, best: best(10_603, 0), ...ACE } }));
  assert.deepEqual(unknown.best, { score: 10_603, run: null });
  const none = buildDayReport(input({ day: { date: DAY, used: 3, best: null, ...ACE } }));
  assert.equal(none.best, null);
  assert.deepEqual(reportDetailLines(none), []);
  assert.equal(buildDayReport(input({ day: null })).best, null);
});

check("a closed patrol is marked closed", () => {
  fresh();
  recordAll();
  assert.equal(buildDayReport(input({ today: "2026-12-23" })).closed, true);
});

check("recording is idempotent per attempt and keeps one day for one owner", () => {
  fresh();
  recordAll();
  recordRunMeasure({ date: DAY, ...ACE }, EXAMPLE[1]);
  assert.equal(loadDayMeasures()!.runs.length, 3);
  recordRunMeasure({ date: "2026-12-23", ...ACE }, EXAMPLE[0]);
  assert.deepEqual(loadDayMeasures()!.runs.map((r) => r.attempt), [1], "a new day replaces the old one");
  recordRunMeasure({ date: "2026-12-23", owner: "bee", ownerSince: 5 }, EXAMPLE[1]);
  const m = loadDayMeasures()!;
  assert.equal(m.owner, "bee");
  assert.deepEqual(m.runs.map((r) => r.attempt), [2], "another pilot never inherits");
  recordRunMeasure({ date: DAY, ...ACE }, { attempt: 0, score: 1, seconds: 1, focus: null });
  recordRunMeasure({ date: DAY, ...ACE }, { attempt: 1, score: 1, seconds: Number.NaN, focus: null });
  assert.equal(loadDayMeasures()!.owner, "bee", "invalid measurements are not kept");
  dropDayMeasures("2026-12-23");
  assert.equal(loadDayMeasures(), null);
  assert.equal(store.map.has(DAY_MEASURES_KEY), false);
});

check("storage refusing reads and writes: page memory holds the measurements", () => {
  fresh();
  store.denyWrite = () => true;
  recordAll();
  store.denyRead = () => true;
  assert.equal(loadDayMeasures()!.runs.length, 3);
  assert.equal(buildDayReport(input({ measures: loadDayMeasures() })).focus, 4);
  store.map.set(DAY_MEASURES_KEY, "{not json");
  store.denyRead = store.denyWrite = () => false;
  resetDayMeasuresForTest();
  assert.equal(loadDayMeasures(), null, "a broken record reads as none");
});

check("the shown marker: once per page when storage refuses, and never throws", () => {
  fresh();
  store.denyRead = store.denyWrite = (k) => k.startsWith("patrolCompleteShown:");
  assert.equal(save.consumePatrolCompletePopup(0, DAY), true);
  assert.equal(save.consumePatrolCompletePopup(0, DAY), false);
  assert.equal(save.hasShownPatrolComplete(DAY), true);
  assert.equal(save.consumePatrolCompletePopup(0, "2026-12-23"), true, "the next patrol is its own day");
  fresh();
  save.markPatrolCompleteShown(DAY);
  assert.equal(store.getItem(`patrolCompleteShown:${DAY}`), "1", "stored when storage works");
});

check("previous patrol: same sign-in, the day right before, comparable rules, a real score", () => {
  const signIn = {};
  const history = { signIn, entries: [{ date: "2026-12-21", best: 9_703, runs: 3 }, { date: "2026-12-20", best: 50_000, runs: 3 }] };
  const base = { date: DAY, verified: true, comparable: true, archiveAccess: false, previousCap: 3, history, signIn };
  assert.equal(previousPatrolBest(base), 9_703);
  assert.equal(previousPatrolBest({ ...base, signIn: {} }), null, "another sign-in's history");
  assert.equal(previousPatrolBest({ ...base, verified: false }), null);
  assert.equal(previousPatrolBest({ ...base, comparable: false }), null, "first day of a rules change");
  assert.equal(previousPatrolBest({ ...base, history: { signIn, entries: [{ date: "2026-12-20", best: 50_000, runs: 3 }] } }), null, "never an older day");
  assert.equal(previousPatrolBest({ ...base, history: { signIn, entries: [{ date: "2026-12-21", best: 0, runs: 3 }] } }), null);
  // a past patrol flown from the archive raises that day's best in the same history
  assert.equal(previousPatrolBest({ ...base, archiveAccess: true }), null, "an account that can replay it");
  for (const runs of [undefined, 0, 4, 2.5]) {
    assert.equal(previousPatrolBest({ ...base, history: { signIn, entries: [{ date: "2026-12-21", best: 9_703, runs }] } }), null, `runs ${runs}`);
  }
  assert.equal(previousPatrolBest({ ...base, history: { signIn, entries: [{ date: "2026-12-21", best: 9_703, runs: 1 }] } }), 9_703);
  assert.equal(previousPatrolBest({ ...base, history: null }), null);
  assert.equal(previousPatrolDate("2026-03-01"), "2026-02-28");
  assert.equal(previousPatrolDate("2026-03-09"), "2026-03-08", "across the spring DST change");
});

check("next patrol clock on the Pacific day, DST included", () => {
  assert.equal(nextPatrolLine(new Date("2026-03-08T07:30:00Z")), "Next patrol in 30m", "11:30 PM PST");
  assert.equal(nextPatrolLine(new Date("2026-03-08T09:00:00Z")), "Next patrol in 22h 0m", "the short spring day");
  assert.equal(nextPatrolLine(new Date("2026-11-01T07:00:00Z")), "Next patrol in 25h 0m", "the long autumn day");
  assert.equal(nextPatrolLine(new Date("2026-12-23T07:59:40Z")), "Next patrol in under a minute");
  assert.equal(formatFlight(161.7), "2:41");
  assert.equal(formatFlight(59), "0:59");
});

check("the switches: website only, explicit true only, rows from before read off", () => {
  assert.deepEqual(dayUiFeatures(null, false), { dayReport: false, creatorContact: false, updatesDot: false, creatorNote: false });
  const old = { tabBar: true, briefing: true, pilotTab: true };
  assert.deepEqual(dayUiFeatures(old, false), { dayReport: false, creatorContact: false, updatesDot: false, creatorNote: false });
  const on = { ...old, dayReport: true, creatorContact: true, updatesDot: true, creatorNote: true };
  assert.deepEqual(dayUiFeatures(on, false), { dayReport: true, creatorContact: true, updatesDot: true, creatorNote: true });
  assert.deepEqual(dayUiFeatures(on, true), { dayReport: false, creatorContact: false, updatesDot: false, creatorNote: false }, "never in an app build");
  assert.equal(dayUiFeatures({ ...old, dayReport: "true" as unknown as boolean }, false).dayReport, false);
  const registry = JSON.parse(fs.readFileSync(path.join(ROOT, "server/flags-registry.json"), "utf8"));
  const params = registry.flags["ui.lobby"].default.params;
  assert.equal(params.dayReport, false);
  assert.equal(params.creatorContact, false);
  assert.equal(params.updatesDot, false);
  assert.equal(params.creatorNote, false);
  assert.equal(params.creatorNoteDays, 7);
  assert.deepEqual(registry.flags["ui.lobby"].bounds, { creatorNoteDays: [1, 365] });
  assert.equal(registry.flags["ui.lobby"].kind, "client", "independent of the gameplay rows");
});

check("menu rows: plainer words only with the switch", () => {
  const env = { unreadUpdate: true, appStoreLive: false };
  const off = menuRowSpecs({}, env);
  assert.equal(off.find((r) => r.id === "feedback")!.label, "Feedback");
  assert.equal(off.find((r) => r.id === "updates")!.label, "Field updates");
  const on = menuRowSpecs({}, { ...env, creatorContact: true, updatesDot: true });
  assert.equal(on.find((r) => r.id === "feedback")!.label, "Talk to the creator");
  assert.equal(on.find((r) => r.id === "updates")!.label, "What's new");
  assert.equal(on.find((r) => r.id === "updates")!.notif, true);
  assert.deepEqual(on.map((r) => r.id), off.map((r) => r.id), "same rows, same order");
});

const raw = JSON.parse(fs.readFileSync(path.join(ROOT, "public/updates.json"), "utf8"));

check("updates.json: older bundles read exactly the feed they read before", () => {
  const plain = updates.parseUpdates(raw);
  assert.equal(plain[0].id, "2026-12-06-patrol-readiness");
  assert.ok(!plain.some((u) => u.id.startsWith("2026-12-22")), "nothing new in `updates`");
  assert.ok(Array.isArray(raw.upcoming) && raw.upcoming.length === 3);
  const newestPlain = plain.map((u) => u.date).sort().at(-1)!;
  for (const u of raw.upcoming) assert.ok(u.date >= newestPlain, `${u.id}: an older date would leave it behind the ordinary feed`);
  for (const u of raw.upcoming) {
    assert.equal(u.link, null, "no external link");
    assert.ok(Array.isArray(u.requires) && u.requires.length > 0);
    assert.ok(!JSON.stringify(u).includes("\u2014"));
  }
});

check("gated entries: listed only when their features are on here, never a popup", () => {
  const none = updates.selectFeed(raw, () => false);
  assert.equal(none.latest!.id, "2026-12-06-patrol-readiness");
  assert.equal(none.quiet, false);
  const ui = updates.selectFeed(raw, (f) => f === "dayReport" || f === "creatorContact");
  assert.equal(ui.latest!.id, "2026-12-22-last-word");
  assert.equal(ui.quiet, true);
  const seen = "2026-12-06-patrol-readiness";
  assert.equal(updates.feedUnread(ui, seen), true, "the dot");
  assert.equal(updates.feedAutoShow(ui, seen, 9), false, "no popup for it");
  assert.equal(updates.feedUnread(ui, "2026-12-22-last-word"), false, "reading clears the dot");
  const half = updates.selectFeed(raw, (f) => f === "dayReport");
  assert.equal(half.latest!.id, seen, "every feature it names must be on");
  // rolled back after it was read: the older entry does not come back as news or as a popup
  assert.equal(updates.feedUnread(none, "2026-12-22-last-word"), false);
  assert.equal(updates.feedAutoShow(none, "2026-12-22-last-word", 9), false);
  // everything on: one article for all of it, whichever half came first
  const both = updates.selectFeed(raw, () => true);
  assert.equal(both.latest!.id, "2026-12-22-new-patrol");
  for (const first of ["2026-12-22-last-word", "2026-12-22-breathing-room"]) {
    assert.equal(updates.feedUnread(both, first), true, `after ${first}, the other half is news`);
    assert.equal(updates.feedAutoShow(both, first, 9), false);
  }
  // an ordinary new entry keeps the old behaviour, popup included
  assert.equal(updates.feedAutoShow(none, "2026-10-31-rising-gold", 9), true);
  assert.equal(updates.feedAutoShow(none, null, 0), false, "fresh profile");
  // malformed gated entries are dropped
  assert.equal(updates.parseUpcoming({ upcoming: [{ id: "x", date: "2026-12-30", title: "t", body: [], link: null, requires: [] }] }).length, 0);
  const odd = updates.selectFeed({ updates: [], upcoming: [{ id: "x", date: "2026-12-30", title: "t", body: [], link: null, requires: ["somethingElse"] }] }, () => true);
  assert.equal(odd.latest, null, "an unknown feature keeps it hidden");
});

check("gated entries: every combination of the three features, and every way back", () => {
  const PLAIN = "2026-12-06-patrol-readiness";
  const names = ["dailyFlight", "dayReport", "creatorContact"] as const;
  const want = (on: ReadonlySet<string>): string =>
    on.size === 3 ? "2026-12-22-new-patrol"
    : on.has("dailyFlight") ? "2026-12-22-breathing-room"
    : on.has("dayReport") && on.has("creatorContact") ? "2026-12-22-last-word"
    : PLAIN;
  const requires = new Map<string, string[]>(raw.upcoming.map((u: { id: string; requires: string[] }) => [u.id, u.requires]));
  const sets = Array.from({ length: 8 }, (_, bits) => new Set<string>(names.filter((_n, i) => bits & (1 << i))));
  for (const on of sets) {
    const feed = updates.selectFeed(raw, (f) => on.has(f));
    const label = [...on].join("+") || "none";
    assert.equal(feed.latest!.id, want(on), label);
    assert.equal(feed.quiet, want(on) !== PLAIN, label);
    assert.equal(updates.feedUnread(feed, feed.latest!.id), false, `${label}: read is read`);
    // whatever was read before the switches moved here
    for (const before of sets) {
      const read = want(before);
      const told = new Set(requires.get(read) ?? []);
      const news = (requires.get(want(on)) ?? []).some((r) => !told.has(r));
      assert.equal(updates.feedUnread(feed, read), news, `${read} read, then ${label}: ${news ? "news" : "nothing old comes back"}`);
      assert.equal(updates.feedAutoShow(feed, read, 9), false, `${read} read, then ${label}: no popup`);
    }
  }
});

check("a later ordinary entry wins over the gated ones; the same date waits behind them", () => {
  const plus = (date: string) => ({ ...raw, updates: [{ id: "later", date, title: "Later", body: ["x"], link: null }, ...raw.updates] });
  const on = updates.selectFeed(plus("2026-12-23"), () => true);
  assert.equal(on.latest!.id, "later");
  assert.equal(on.quiet, false);
  assert.equal(updates.feedUnread(on, "2026-12-22-new-patrol"), true, "news after the combined article");
  const off = updates.selectFeed(plus("2026-12-23"), () => false);
  assert.equal(updates.feedUnread(off, "2026-12-22-new-patrol"), true, "also once the switches are back off");
  assert.equal(updates.selectFeed(plus("2026-12-22"), () => true).latest!.id, "2026-12-22-new-patrol");
});

check("the combined article says what the two others say, no more", () => {
  const by = (id: string) => raw.upcoming.find((u: { id: string }) => u.id === id);
  assert.deepEqual(by("2026-12-22-new-patrol").body, [...by("2026-12-22-breathing-room").body, ...by("2026-12-22-last-word").body]);
  assert.equal(raw.upcoming[0].id, "2026-12-22-new-patrol", "first: on one date the first listed wins");
});

check("admin: a repeated subject finds every message it counted, whatever the spacing", () => {
  const html = fs.readFileSync(path.join(ROOT, "server/admin.html"), "utf8");
  const block = html.slice(html.indexOf("// feedback-filter:start"), html.indexOf("// feedback-filter:end"));
  const { feedbackView } = new Function(`${block}; return { feedbackView };`)();
  const msg = (message: string) => ({ message, callsign: null, email: null, context: "ua" });
  for (const [a, b] of [["The  game froze", "The  game froze"], ["The game froze", "The  game froze"], ["The\tgame froze", "The   game froze"], ["The game froze", " The game froze \nsecond line"]]) {
    const list = [msg(a), msg(b), msg("Something else")];
    const [subject, count] = feedbackView(list, "player", "").repeated[0];
    assert.equal(count, 2);
    assert.equal(feedbackView(list, "player", subject).rows.length, 2, JSON.stringify([a, b]));
  }
  assert.equal(feedbackView([msg("The game froze"), msg("x")], "all", "  the   GAME ").rows.length, 1, "typed spacing does not matter");
  assert.equal(feedbackView([msg("a"), msg("b")], "all", "   ").rows.length, 2, "spaces alone filter nothing");
  assert.equal(feedbackView([msg("a <b>x</b>")], "all", "<b>").rows[0].message, "a <b>x</b>", "the message itself is untouched");
});

check("admin: player messages apart from crash reports, local filter, repeated subjects, escaped", () => {
  const html = fs.readFileSync(path.join(ROOT, "server/admin.html"), "utf8");
  const block = html.slice(html.indexOf("// feedback-filter:start"), html.indexOf("// feedback-filter:end"));
  const { feedbackKind, feedbackView } = new Function(`${block}; return { feedbackKind, feedbackView };`)();
  const list = [
    { message: "[crash] TypeError: x is undefined\n at main.js:1", callsign: null, email: null, context: "ua" },
    { message: "[Crash] TypeError: x is undefined\n at main.js:9", callsign: "Ace", email: null, context: "ua" },
    { message: "Love the new chargers! Can I ask how FOCUS works?", callsign: null, email: "pilot@example.test", context: "ua" },
    { message: "[Power idea] a tractor beam", callsign: "Bee", email: null, context: "ua" },
    { message: "<img src=x onerror=alert(1)>", callsign: "Cee", email: null, context: "ua" },
  ];
  assert.equal(feedbackKind(list[0]), "crash");
  assert.equal(feedbackKind(list[2]), "player", "an anonymous question is a player message");
  const all = feedbackView(list, "all", "");
  assert.deepEqual(all.counts, { all: 5, player: 3, crash: 2 });
  assert.equal(feedbackView(list, "player", "").rows.length, 3);
  assert.equal(feedbackView(list, "crash", "").rows.length, 2);
  assert.deepEqual(feedbackView(list, "crash", "").repeated, [["[crash] typeerror: x is undefined", 2]]);
  assert.equal(feedbackView(list, "all", "example.test").rows.length, 1, "filters on email too");
  assert.equal(feedbackView(list, "player", "bee").rows.length, 1, "and on callsign");
  const render = html.slice(html.indexOf("function renderFeedback"), html.indexOf("async function go()"));
  for (const field of ["f.message", "f.context", "f.callsign", "f.email", "r[0]"]) assert.match(render, new RegExp(`esc\\(${field.replace(/[.[\]]/g, "\\$&")}`), `${field} is escaped`);
  assert.doesNotMatch(render + block, /fetch\(|<script|XMLHttpRequest/, "no request or script");
  assert.match(render, /The newest .* messages of any kind/, "the window is labelled");
});

console.log(`PASS  day report: ${passed} groups`);
