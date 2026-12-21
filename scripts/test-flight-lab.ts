/**
 * Flight Lab sim tests: the real engine World + the lab layer, headless.
 *   npx tsx scripts/test-flight-lab.ts
 * No DOM, no storage, no network. Prints a pass/fail line per check.
 */
import fs from "node:fs";
import path from "node:path";
import { FIXED_DT, SHIP } from "../src/config";
import { spawnDroneDirect } from "../src/enemies";
import type { InputState } from "../src/input";
import type { Drone } from "../src/types";
import { autopilot, moveInput } from "../src/flightLab/autopilot";
import { chargerPostAt, spawnCharger, updateChargers, createChargerStats, type Charger } from "../src/flightLab/charger";
import { arrivalsSuppressed, planForDay, rhythmPhaseAt } from "../src/flightLab/director";
import type { LabEvent, RhythmPhase } from "../src/flightLab/events";
import { LabRun } from "../src/flightLab/labSim";
import {
  LabStore,
  RivalTracker,
  cueLead,
  loadDay,
  saveDay,
  takeaway,
  type DayRecords,
  type FlightRecord,
  type KeyValue,
  type RecapStats,
} from "../src/flightLab/rivalry";
import { BURST, CHARGER, FOCUS, LAB_STORAGE_KEY, RHYTHM } from "../src/flightLab/tuning";

const ROOT = path.resolve(new URL(".", import.meta.url).pathname, "..");
let failures = 0;
let passes = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (ok) passes++;
  else failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

const DATE = "2026-12-21";
const emptyDay = (date = DATE): DayRecords => ({ date, flights: [], taught: false });
const move = (x: number, y: number): InputState => moveInput(x, y, 8);
const STILL = move(0, 0);

function sandbox(): LabRun {
  return new LabRun({ viewW: 16, viewH: 10, date: DATE, records: emptyDay(), sandbox: true });
}

/** Step and collect lab events (engine events are cleared like the presentation drain). */
function run(lab: LabRun, seconds: number, input: InputState | ((lab: LabRun) => InputState), sink: LabEvent[] = []): LabEvent[] {
  const steps = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps; i++) {
    lab.step(typeof input === "function" ? input(lab) : input);
    sink.push(...lab.events);
    lab.events.length = 0;
    lab.world.events.length = 0;
  }
  return sink;
}

function parked(lab: LabRun, x: number, y: number, speed = 0.01): Drone {
  return spawnDroneDirect(lab.world, x, y, 0.9, speed);
}
const CONTACT = SHIP.radius + 0.28 * 0.9;

// ---------------------------------------------------------------- FOCUS
{
  const lab = sandbox();
  const w = lab.world;
  w.ship.x = -6;
  for (const x of [-3, 0, 3]) parked(lab, x, CONTACT + 0.3);
  const ev = run(lab, 1.4, move(1, 0));
  const streaks = ev.filter((e) => e.type === "streak").map((e) => (e.type === "streak" ? e.n : 0));
  check("graze streak counts 1, 2, 3 distinct drones", streaks.join(",") === "1,2,3", streaks.join(","));
  check("third distinct graze opens FOCUS", ev.some((e) => e.type === "focusOn") && lab.focus.phase === "active");
  check("ship survived the grazes", w.phase === "playing");

  // hostile slow: a free mover travels ~hostileScale as far per step
  const mover = spawnDroneDirect(w, 6, -3, 0.9, 1.2);
  run(lab, 0.4, STILL);
  const x0 = mover.x;
  const y0 = mover.y;
  run(lab, 0.5, STILL);
  const slowStep = Math.hypot(mover.x - x0, mover.y - y0) / 0.5;
  const inFocus = lab.focus.phase === "active";
  run(lab, FOCUS.duration, STILL); // let it expire
  const x1 = mover.x;
  const y1 = mover.y;
  run(lab, 0.5, STILL);
  const fullStep = Math.hypot(mover.x - x1, mover.y - y1) / 0.5;
  const ratio = slowStep / fullStep;
  check(
    "FOCUS slows hostile travel (ratio near hostileScale)",
    inFocus && ratio > FOCUS.hostileScale - 0.08 && ratio < FOCUS.hostileScale + 0.1,
    ratio.toFixed(3),
  );
  check("FOCUS expires into cooldown", lab.focus.phase === "cooldown", lab.focus.phase);
  const ev2 = run(lab, FOCUS.cooldown + 0.1, STILL);
  check("cooldown resets to idle with a ready cue", lab.focus.phase === "idle" && ev2.some((e) => e.type === "focusReady"));
}
{
  // ship steering is never slowed or taken over: the same stick moves the
  // ship exactly like a twin flight with no FOCUS
  const fly = (withDrones: boolean): { x: number; y: number; focus: string } => {
    const l = sandbox();
    if (withDrones) for (const x of [-3, 0, 3]) parked(l, x, CONTACT + 0.3);
    l.world.ship.x = -7;
    run(l, 1.3, move(1, 0));
    const focus = l.focus.phase;
    run(l, 0.6, move(0, -1));
    return { x: l.world.ship.x, y: l.world.ship.y, focus };
  };
  const a = fly(true);
  const b = fly(false);
  check("ship steering identical with and without FOCUS", a.focus === "active" && b.focus === "idle" && a.x === b.x && a.y === b.y, `${a.x.toFixed(3)},${a.y.toFixed(3)}`);
}
{
  // farming one drone never opens FOCUS
  const lab = sandbox();
  parked(lab, 0, 0.75, 0);
  lab.world.ship.x = -2;
  let dir = 1;
  const ev = run(lab, 8, (l) => {
    if (l.world.ship.x > 2) dir = -1;
    if (l.world.ship.x < -2) dir = 1;
    return move(dir, 0);
  });
  const maxN = Math.max(0, ...ev.filter((e) => e.type === "streak").map((e) => (e.type === "streak" ? e.n : 0)));
  check("one drone grazed repeatedly never opens FOCUS", !ev.some((e) => e.type === "focusOn") && maxN <= 1, `grazes=${lab.world.grazes} maxStreak=${maxN}`);
}

// ---------------------------------------------------------------- CHARGER
function chargerAt(lab: LabRun, angle = 0, dashes = 1): Charger {
  return spawnCharger(lab.chargers, lab.world, { angle, dashes, warn: 0 });
}
function stepUntil(lab: LabRun, c: Charger, phase: Charger["phase"], input: InputState, sink: LabEvent[]): void {
  for (let i = 0; i < 600 && c.alive && c.phase !== phase; i++) run(lab, FIXED_DT, input, sink);
}
{
  // locked aim never changes; sidestep at lock survives
  const lab = sandbox();
  const c = chargerAt(lab, 0);
  const ev: LabEvent[] = [];
  stepUntil(lab, c, "locked", STILL, ev);
  const aim = { x: c.aimX, y: c.aimY };
  const pathEnd = { x1: c.pathX1, y1: c.pathY1 };
  let aimHeld = true;
  for (let i = 0; i < 200 && c.alive; i++) {
    run(lab, FIXED_DT, move(0, 1), ev);
    if (c.phase === "locked" || c.phase === "dash") {
      aimHeld &&= c.aimX === aim.x && c.aimY === aim.y && c.pathX1 === pathEnd.x1 && c.pathY1 === pathEnd.y1;
    }
  }
  check("locked aim and path never change", aimHeld);
  check("sidestep after lock survives", lab.world.phase === "playing", `ship y=${lab.world.ship.y.toFixed(2)}`);
  check("dash reaches the wall (impact event)", ev.some((e) => e.type === "chargerImpact"));
  check("dash path stays inside the arena", Math.abs(pathEnd.x1) <= lab.world.viewW / 2 && Math.abs(pathEnd.y1) <= lab.world.viewH / 2);
  check("telegraph gives at least 1.3 s from windup to dash", CHARGER.windupTime + CHARGER.lockTime >= 1.3);
}
{
  const lab = sandbox();
  const c = chargerAt(lab, 0);
  const ev: LabEvent[] = [];
  stepUntil(lab, c, "burnout", STILL, ev);
  run(lab, 0.2, STILL, ev);
  check("no dodge: the charger kills the ship", lab.world.phase !== "playing" && lab.world.deathCause?.detail === "charger");
  check("death event carries the charger cause", lab.world.deathCause?.kind === "creature");
}
{
  // swept collision: one huge step across the ship still connects
  const lab = sandbox();
  const c = chargerAt(lab, 0);
  const ev: LabEvent[] = [];
  stepUntil(lab, c, "dash", STILL, ev);
  const stats = createChargerStats();
  updateChargers(lab.chargers, lab.world, 0.5, ev, stats); // 12.5 units in one step
  check("swept dash cannot tunnel through the ship", lab.world.deathCause?.detail === "charger");
}
{
  const lab = sandbox();
  lab.world.powers.shieldActive = true;
  const c = chargerAt(lab, 0);
  const ev: LabEvent[] = [];
  stepUntil(lab, c, "dash", STILL, ev);
  let iframes = 0;
  for (let i = 0; i < 120 && c.alive; i++) {
    run(lab, FIXED_DT, STILL, ev);
    iframes = Math.max(iframes, lab.world.ship.shieldIFrames ?? 0);
  }
  const down = ev.find((e) => e.type === "chargerDown");
  check(
    "banked shield absorbs the charger and destroys it",
    lab.world.phase === "playing" && down?.type === "chargerDown" && down.by === "shield" && !lab.world.powers.shieldActive,
  );
  check("shield break grants i-frames", iframes > 0, iframes.toFixed(2));
}
{
  const lab = sandbox();
  lab.world.powers.starshellTimer = 5;
  const c = chargerAt(lab, 0);
  const ev: LabEvent[] = [];
  stepUntil(lab, c, "burnout", STILL, ev);
  const down = ev.find((e) => e.type === "chargerDown");
  check("starshell rams the charger (pilot paid)", lab.world.phase === "playing" && down?.type === "chargerDown" && down.by === "ram" && down.points > 0);
}
{
  const lab = sandbox();
  const c = chargerAt(lab, 0);
  const ev: LabEvent[] = [];
  stepUntil(lab, c, "dash", STILL, ev);
  lab.world.ship.shieldIFrames = 2;
  run(lab, 1, STILL, ev);
  check("shield i-frames pass through without a kill", lab.world.phase === "playing" && !ev.some((e) => e.type === "chargerDown"));
}

// ---------------------------------------------------------------- MULTI-KILL
{
  const lab = sandbox();
  const w = lab.world;
  w.ship.x = -5;
  const line: Drone[] = [];
  for (let i = 0; i < 7; i++) line.push(parked(lab, -2 + i * 0.9, 0, 0));
  const c = chargerAt(lab, 0);
  const ev: LabEvent[] = [];
  let killEvents = 0;
  const before = w.kills;
  stepUntil(lab, c, "locked", STILL, ev);
  for (let i = 0; i < 160 && c.alive && c.phase !== "recover"; i++) {
    lab.step(move(0, -1));
    killEvents += w.events.filter((e) => e.type === "droneKilled").length;
    ev.push(...lab.events);
    lab.events.length = 0;
    w.events.length = 0;
  }
  const combo = ev.filter((e) => e.type === "chargerCombo");
  const stops = ev.filter((e) => e.type === "hitStop");
  check("baited dash kills the whole line", line.every((d) => !d.alive), `${line.filter((d) => !d.alive).length}/7`);
  check("each drone credited exactly once (kills and events)", w.kills - before === 7 && killEvents === 7, `kills=${w.kills - before} events=${killEvents}`);
  check("one combo event for the dash", combo.length === 1 && combo[0].type === "chargerCombo" && combo[0].kills === 7);
  check("normal chain credit (chain >= 5)", lab.maxChain >= 5, `chain=${lab.maxChain}`);
  check("big bait asks for one bounded hit stop", stops.length === 1 && stops[0].type === "hitStop" && stops[0].ms <= BURST.maxMs, JSON.stringify(stops));
  check("pilot dodged the bait", w.phase === "playing");
}

// ---------------------------------------------------------------- NO CREDIT AFTER DEATH
{
  // Charger A sweeps one live drone and kills the pilot in the same step.
  // Charger B (next in the list, same step) and a later teaching charger C
  // then dash through two parked bands while the engine idles to the recap.
  // Only the pre-death drone may be credited.
  const lab = sandbox();
  const w = lab.world;
  const reach = SHIP.radius + CHARGER.hitRadius;
  const live = parked(lab, reach + 0.1, 0, 0);
  const band: Drone[] = [];
  for (let i = 0; i < 14; i++) {
    band.push(parked(lab, -6.9 + i, 3, 0));
    band.push(parked(lab, -6.9 + i, -3, 0));
  }
  const dashing = (c: Charger, x: number, y: number, ax: number): void => {
    c.phase = "dash";
    c.t = 0;
    c.x = c.prevX = c.pathX0 = x;
    c.y = c.prevY = c.pathY0 = y;
    c.aimX = ax;
    c.aimY = 0;
    c.pathX1 = ax * (w.viewW / 2 - CHARGER.wallInset);
    c.pathY1 = y;
  };
  dashing(chargerAt(lab, 0), reach + 0.3, 0, -1);
  dashing(chargerAt(lab, Math.PI), -7.2, 3, 1);
  spawnCharger(lab.chargers, w, { angle: Math.PI / 2, dashes: 1, warn: 0.05, teach: true });
  const after: LabEvent[] = [];
  let deathStep = -1;
  for (let i = 0; i < 360; i++) {
    const wasPlaying = w.phase === "playing";
    lab.step(STILL);
    if (wasPlaying && w.phase !== "playing") deathStep = i;
    if (w.phase !== "playing") after.push(...lab.events);
    lab.events.length = 0;
    w.events.length = 0;
  }
  const s = lab.recap();
  const names = (t: LabEvent["type"]) => after.filter((e) => e.type === t).length;
  check("post-death: charger A killed the pilot on the first step", deathStep === 0 && w.deathCause?.detail === "charger", `step=${deathStep}`);
  check("post-death: the engine idled on to the recap", w.phase === "dead");
  check("post-death: the pre-death sweep is still credited once", !live.alive && s.kills === 1 && s.baitKills === 1 && s.bestBait === 1, `kills=${s.kills} bait=${s.baitKills} best=${s.bestBait}`);
  check("post-death: no charger sweeps after death", band.every((d) => d.alive), `${band.filter((d) => !d.alive).length}/${band.length} swept`);
  check("post-death: bait never exceeds kills", s.baitKills <= s.kills, `kills=${s.kills} bait=${s.baitKills}`);
  check("post-death: no dash counted after death", s.chargerDashes === 0, `dashes=${s.chargerDashes}`);
  check(
    "post-death: no combo, hint or hit stop after death",
    names("chargerCombo") === 0 && names("hint") === 0 && names("hitStop") === 0,
    `combo=${names("chargerCombo")} hint=${names("hint")} hitStop=${names("hitStop")}`,
  );
  check("post-death: chargers still finish on screen", after.some((e) => e.type === "chargerDash") && after.some((e) => e.type === "chargerImpact"));
}

// ---------------------------------------------------------------- RHYTHM
{
  const phases: RhythmPhase[] = [];
  for (let t = 0; t < 110; t += 0.5) {
    const p = rhythmPhaseAt(t);
    if (phases[phases.length - 1] !== p) phases.push(p);
  }
  check(
    "phase order launch > build > staged > lull > big > cycles",
    phases.slice(0, 8).join(",") === "launch,build,staged,lull,big,pressure,staged,relief",
    phases.slice(0, 8).join(","),
  );
  check("lull covers 35-40 s", arrivalsSuppressed(36) && arrivalsSuppressed(39.9) && !arrivalsSuppressed(34.9) && !arrivalsSuppressed(40.1));
}

/** Observer that cannot die (shield i-frames), so the whole script plays out. */
function observerRun(date: string, seconds: number, input: (l: LabRun) => InputState = () => STILL) {
  const lab = new LabRun({ viewW: 17.8, viewH: 10, date, records: emptyDay(date) });
  const ev: LabEvent[] = [];
  const seen = new WeakSet<Drone>();
  for (const d of lab.world.drones) seen.add(d);
  const script: string[] = [];
  const arrivals: number[] = [];
  let lullPending = -1;
  const angles = new Set<string>();
  const steps = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps; i++) {
    lab.world.ship.shieldIFrames = 1e9;
    lab.step(input(lab));
    for (const d of lab.world.drones) {
      if (!seen.has(d)) {
        seen.add(d);
        arrivals.push(lab.world.time);
      }
    }
    for (const e of lab.world.events) if (e.type === "formation") script.push(`${lab.world.time.toFixed(3)}:${e.kind}`);
    if (lullPending < 0 && lab.world.time >= 35) lullPending = lab.world.spawnTelegraphs.length;
    for (const c of lab.chargers) angles.add(Math.atan2(c.postY, c.postX).toFixed(1));
    ev.push(...lab.events);
    lab.events.length = 0;
    lab.world.events.length = 0;
  }
  return { lab, ev, arrivals, lullPending, angles, script };
}
{
  const r = observerRun(DATE, 108);
  const titles = r.ev.filter((e) => e.type === "banner").map((e) => (e.type === "banner" ? e.title : ""));
  const plan = r.lab.director!.plan;
  const stagedTitle = { crossfire: "CROSSFIRE", net: "THE NET", stampede: "STAMPEDE" }[plan.staged];
  check("staged attack announced at 25 s", titles[0] === stagedTitle, titles.join(" | "));
  check("lull and big encounter announced", titles[1] === "BREATHE" && titles[2] === "SWARM TIDE");
  check("cycles keep announcing after 60 s", titles.length >= 5, `${titles.length} banners`);
  const lullArrivals = r.arrivals.filter((t) => t > 35.05 && t < 40).length;
  check("lull: no arrivals beyond telegraphs already showing", lullArrivals <= r.lullPending, `arrivals=${lullArrivals} pending=${r.lullPending}`);
  const bigArrivals = r.arrivals.filter((t) => t >= 40 && t < 60).length;
  const buildArrivals = r.arrivals.filter((t) => t >= 10 && t < 25).length;
  check("big encounter brings more than the build", bigArrivals > buildArrivals, `big=${bigArrivals} build=${buildArrivals}`);
  check("relief drop at the lull", r.ev.some((e) => e.type === "reliefDrop"));
  check("chargers arrive from varied angles", r.angles.size >= 4, [...r.angles].join(" "));
  const teach = r.lab.director!.log.find((l) => l.what === "teach-charger");
  check("first charger appears inside the first 6 s", !!teach && teach.at < 6, `${teach?.at.toFixed(2)}`);
  const first = r.lab.world.pickups.length >= 0 && planForDay(DATE).firstPower;
  check("opening deals the day's useful power", ["shockwave", "pulse", "freeze"].includes(String(first)));
}
{
  // Same patrol day: the lab beats (times, packs, charger posts) and the
  // engine's seeded formation script are identical even when two pilots fly
  // differently. (Ambient pops deliberately avoid the pilot, as in the game.)
  const a = observerRun(DATE, 70, (l) => move(Math.cos(l.world.time * 0.9), Math.sin(l.world.time * 1.3)));
  const b = observerRun(DATE, 70, (l) => move(-Math.sin(l.world.time * 1.7), Math.cos(l.world.time * 0.4)));
  const fixed = (r: ReturnType<typeof observerRun>) => r.lab.director!.log.filter((l) => l.what !== "net-ring" && l.what !== "relief");
  const sig = (r: ReturnType<typeof observerRun>) => JSON.stringify({ log: fixed(r), script: r.script });
  check("retry on the same patrol day replays the same script", sig(a) === sig(b), `${fixed(a).length} beats, ${a.script.length} formations`);
  const c = observerRun("2026-12-22", 70);
  check("another patrol day gets a different script", sig(c) !== sig(a));
  const plans = ["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"].map(planForDay);
  const variety = new Set(plans.map((p) => `${p.staged}/${p.side}/${p.firstPower}`)).size;
  check("patrol days vary the plan", variety >= 3, `${variety} distinct of 6`);
}

// ---------------------------------------------------------------- RECORDS
class SpyKV implements KeyValue {
  map = new Map<string, string>();
  touched = new Set<string>();
  getItem(k: string): string | null {
    this.touched.add(k);
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.touched.add(k);
    this.map.set(k, v);
  }
}
const flight = (time: number, splits: number[], score = 0): FlightRecord => ({
  time,
  score,
  kills: 0,
  grazes: 0,
  splits,
  focus: 0,
  baitKills: 0,
  at: time,
});
{
  const kv = new SpyKV();
  const store = new LabStore(kv);
  store.set("orion.settings", "x");
  check("lab store refuses non-lab keys", store.get("orion.settings") === null && !kv.touched.has("orion.settings"));
  const a = loadDay(store, "2026-12-20");
  a.flights.push(flight(20, []));
  saveDay(store, a);
  const b = loadDay(store, "2026-12-21");
  check("records are isolated by patrol day", b.flights.length === 0 && loadDay(store, "2026-12-20").flights.length === 1);
  check("only the lab key is touched", [...kv.touched].every((k) => k === LAB_STORAGE_KEY), [...kv.touched].join(","));
  for (let i = 0; i < 10; i++) saveDay(store, { date: `2026-12-${String(10 + i).padStart(2, "0")}`, flights: [flight(5, [])], taught: false });
  const shape = JSON.parse(kv.map.get(LAB_STORAGE_KEY)!) as { days: Record<string, unknown> };
  check("old days are pruned", Object.keys(shape.days).length <= 7);
  const broken = new LabStore({
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("denied");
    },
  });
  const d = loadDay(broken, DATE);
  d.flights.push(flight(9, []));
  saveDay(broken, d);
  check("storage refusal falls back to memory", loadDay(broken, DATE).flights.length === 1);
}
{
  // a retry starts from the records as they stood at launch
  const store = new LabStore(new SpyKV());
  const day = loadDay(store, DATE);
  const first = new LabRun({ viewW: 17.8, viewH: 10, date: DATE, records: day });
  run(first, 3, STILL);
  first.world.phase = "dead";
  day.flights.push(first.record(1));
  saveDay(store, day);
  const again = new LabRun({ viewW: 17.8, viewH: 10, date: DATE, records: loadDay(store, DATE) });
  check("retry sees the previous flight as its rival", again.rival.lastTime > 2.9 && again.rival.prevBestTime > 2.9);
  check("retry starts clean (time, score, chargers)", again.world.time === 0 && again.world.score === 0 && again.chargers.length === 0);
}
{
  const none = new RivalTracker(emptyDay());
  const ev: LabEvent[] = [];
  for (let t = 0; t <= 61; t += 0.5) none.step(t, t * 10, true, ev);
  check("no prior flights: no splits, cues or bests", ev.length === 0 && none.target(10) === null && !none.newBestTime);

  const day: DayRecords = { date: DATE, flights: [flight(40, [300], 600), flight(22, [], 200)], taught: false };
  const tr = new RivalTracker(day);
  const ev2: LabEvent[] = [];
  for (let t = 0; t <= 50; t += FIXED_DT) tr.step(t, t < 30 ? t * 15 : 450 + (t - 30) * 20, true, ev2);
  const split = ev2.find((e) => e.type === "split");
  check("30 s split compares with the last flight that reached it", split?.type === "split" && split.delta === 150, JSON.stringify(split));
  const lastCue = ev2.find((e) => e.type === "rivalCue" && e.kind === "last");
  check("advance cue before the last flight's time", lastCue?.type === "rivalCue" && lastCue.at === 22);
  check("cue lead scales for short runs", cueLead(8) < 3 && cueLead(8) >= 1.5 && cueLead(60) === 5);
  const passedBest = ev2.filter((e) => e.type === "rivalPassed" && e.kind === "best");
  check("new survival best celebrated once, only when passed", passedBest.length === 1 && tr.newBestTime);
  const ev3: LabEvent[] = [];
  const tr2 = new RivalTracker(day);
  for (let t = 0; t <= 39; t += FIXED_DT) tr2.step(t, 0, true, ev3);
  check("no best claimed short of the real best", !tr2.newBestTime && !ev3.some((e) => e.type === "rivalPassed" && e.kind === "best"));
  const tr3 = new RivalTracker({ date: DATE, flights: [flight(30.5, [100])], taught: false });
  const e: LabEvent[] = [];
  tr3.step(31, 0, false, e);
  check("dead flight stops comparing", e.length === 0);
}
{
  const base: RecapStats = {
    time: 20,
    score: 300,
    kills: 4,
    grazes: 2,
    maxChain: 3,
    focus: 0,
    bestStreak: 2,
    baitKills: 0,
    bestBait: 0,
    chargersSeen: 1,
    chargerDashes: 2,
    diedToCharger: false,
    newBestTime: false,
    prevBestTime: 0,
    lastSplit: null,
  };
  const lines = [
    takeaway({ ...base, diedToCharger: true }),
    takeaway({ ...base, newBestTime: true, time: 47 }),
    takeaway(base),
    takeaway({ ...base, chargerDashes: 0, time: 6 }),
    takeaway({ ...base, baitKills: 6, bestBait: 6 }),
  ];
  check("takeaway: charger death names the dodge", lines[0].includes("Sidestep"));
  check("takeaway: new best names the next mark", lines[1].includes("1:00"));
  check("takeaway: unbaited charger teaches the bait", lines[2].includes("Lure"));
  check("takeaway: quick death is still useful", lines[3].length > 20);
  check("takeaway: focus progress uses the real streak", lines[4].includes("2 of 3"), lines[4]);
}

// ---------------------------------------------------------------- PLAYTHROUGH
{
  // Scripted pilot (the same autopilot the start-screen demo flies) at
  // normal cruise speed and with NO invulnerability: proves baiting works on
  // the real opening and that the flight carries on into the next phases.
  const results: string[] = [];
  let baited = 0;
  let reachedBuild = 0;
  let bestT = 0;
  const dates = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"];
  for (const date of dates) {
    const lab = new LabRun({ viewW: 17.8, viewH: 10, date, records: emptyDay(date) });
    let earlyBait = 0;
    let focusOn = 0;
    for (let i = 0; i < 90 / FIXED_DT && lab.world.phase === "playing"; i++) {
      lab.step(autopilot(lab));
      if (lab.world.time < 12) earlyBait = lab.chargerStats.baitKills;
      focusOn += lab.events.filter((e) => e.type === "focusOn").length;
      lab.events.length = 0;
      lab.world.events.length = 0;
    }
    const t = lab.world.deathCause?.time ?? lab.world.time;
    bestT = Math.max(bestT, t);
    if (earlyBait >= 3) baited++;
    if (t > RHYTHM.buildFrom + 2) reachedBuild++;
    const cause = lab.world.deathCause ? (lab.world.deathCause.detail ?? lab.world.deathCause.kind) : "alive";
    results.push(`${date}: firstBait=${earlyBait} bait=${lab.chargerStats.baitKills} focus=${focusOn} t=${t.toFixed(1)} end=${cause}`);
  }
  for (const r of results) console.log(`      ${r}`);
  check("scripted pilot baits the first charger for 3+ kills", baited >= 3, `${baited}/${dates.length}`);
  check("scripted pilot gets past the opening into the build", reachedBuild >= 3, `${reachedBuild}/${dates.length}`);
  check("a scripted flight reaches the staged attack", bestT > 25, `${bestT.toFixed(1)} s`);
}

// ---------------------------------------------------------------- STATIC
{
  const gs = fs.readFileSync(path.join(ROOT, "src/gameState.ts"), "utf8");
  const ch = fs.readFileSync(path.join(ROOT, "src/flightLab/charger.ts"), "utf8");
  const pick = (src: string, fn: string): string[] => {
    const i = src.indexOf(fn);
    const body = src.slice(i, src.indexOf("\n}\n", i));
    return [...body.matchAll(/p\.(\w+)(?: > 0|\.length > 0)/g)].map((m) => m[1]).sort();
  };
  const a = pick(gs, "function isRamInvulnerable");
  const b = pick(ch, "function shipRamInvulnerable");
  check("charger contact mirrors engine invulnerability windows", a.length > 0 && a.join() === b.join());
  const post = chargerPostAt({ viewW: 16, viewH: 10 } as never, 0);
  check("charger post sits inside the wall", post.postX < 8 && post.postX > 5 && post.entryX > 8);
  const dir = path.join(ROOT, "src/flightLab");
  const files = fs
    .readdirSync(dir, { recursive: true })
    .map(String)
    .filter((f) => /\.(ts|css|html)$/.test(f))
    .map((f) => path.join(dir, f));
  files.push(
    path.join(ROOT, "scripts/build-flight-lab.mjs"),
    path.join(ROOT, "scripts/test-flight-lab.ts"),
    path.join(ROOT, "scripts/test-flight-lab-boot.mjs"),
  );
  const bad = files.filter((f) => fs.existsSync(f) && fs.readFileSync(f, "utf8").includes("\u2014"));
  check("no em dash in Flight Lab sources", bad.length === 0, bad.join(","));
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures > 0 ? 1 : 0);
