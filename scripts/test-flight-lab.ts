/**
 * Flight Lab sim tests: the real engine World + the lab layer, headless.
 *   npx tsx scripts/test-flight-lab.ts
 * No DOM, no storage, no network. Prints a pass/fail line per check.
 *
 * Flight Lab 03 runs every simulation call on a lab-only generator seeded
 * from the patrol date (restored in `finally`), so a flight no longer
 * depends on ambient Math.random. Scenarios still seed it (harness only) to
 * prove exactly that: different ambient streams, same flight.
 */
import fs from "node:fs";
import path from "node:path";
import { DIRECT_CRUISE, FIXED_DT, SHIP } from "../src/config";
import { killDrone, spawnDroneDirect } from "../src/enemies";
import type { InputState } from "../src/input";
import type { Drone } from "../src/types";
import { autopilot, moveInput } from "../src/flightLab/autopilot";
import {
  chargerPostAt,
  createChargerStats,
  isAttacking,
  lockTimeAt,
  restAfterDashAt,
  spawnCharger,
  updateChargers,
  type Charger,
} from "../src/flightLab/charger";
import { DailyBook, bestDailyScore, counted, launchesLeft, recordsFor, resetIn, winningRun } from "../src/flightLab/daily";
import { Director, arrivalsSuppressed, labRng, planForDay, rhythmPhaseAt } from "../src/flightLab/director";
import type { LabEvent, RhythmPhase } from "../src/flightLab/events";
import { createFocus, focusDepth, focusOnGraze } from "../src/flightLab/focus";
import { LabRun } from "../src/flightLab/labSim";
import {
  LabStore,
  RivalTracker,
  takeaway,
  type DayRecords,
  type FlightRecord,
  type KeyValue,
  type RecapStats,
} from "../src/flightLab/rivalry";
import {
  BURST,
  CHARGER,
  DAILY,
  FOCUS,
  LAB_DAILY_KEY,
  LAB_OLDER_KEYS,
  LAB_PREFS_KEY,
  LAB_PROBE_KEY,
  LAB_V3_PREFIX,
  LAB_VERSION,
  RHYTHM,
} from "../src/flightLab/tuning";

const ROOT = path.resolve(new URL(".", import.meta.url).pathname, "..");
let failures = 0;
let passes = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (ok) passes++;
  else failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

/** Test harness only: reproducible drone wobble (see the header). */
function seedRandom(n: number): void {
  Math.random = labRng(0x5eed0000 + n);
}

const DATE = "2026-12-21";
const emptyDay = (date = DATE): DayRecords => ({ date, flights: [], taught: false });
const move = (x: number, y: number): InputState => moveInput(x, y, 8);
const STILL = move(0, 0);
const degBetween = (a: number, b: number): number => {
  let d = Math.abs(a - b) % (2 * Math.PI);
  if (d > Math.PI) d = 2 * Math.PI - d;
  return (d * 180) / Math.PI;
};

function sandbox(viewW = 16, viewH = 10): LabRun {
  seedRandom(1);
  return new LabRun({ viewW, viewH, date: DATE, records: emptyDay(), sandbox: true });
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
check("version cue reads FLIGHT LAB 03", LAB_VERSION === "FLIGHT LAB 03");
check("FOCUS needs two distinct grazes inside 2.6 s and lasts 4 s", FOCUS.needed === 2 && FOCUS.window === 2.6 && FOCUS.duration === 4);
{
  const lab = sandbox();
  const w = lab.world;
  w.ship.x = -6;
  for (const x of [-3, 0, 3]) parked(lab, x, CONTACT + 0.3);
  const ev: LabEvent[] = [];
  let onAt = -1;
  let offAt = -1;
  let depthAfterEaseIn = -1;
  for (let i = 0; i < Math.round(1.4 / FIXED_DT); i++) {
    run(lab, FIXED_DT, move(1, 0), ev);
    if (onAt < 0 && ev.some((e) => e.type === "focusOn")) onAt = w.time;
  }
  const streaks = ev.filter((e) => e.type === "streak").map((e) => (e.type === "streak" ? e.n : 0));
  check("graze streak counts 1, 2 distinct drones", streaks.join(",") === "1,2", streaks.join(","));
  check("second distinct graze opens FOCUS", ev.some((e) => e.type === "focusOn") && lab.focus.phase === "active");
  check("ship survived the grazes", w.phase === "playing");

  // hostile slow: a free mover travels ~hostileScale as far per step at full depth
  const mover = spawnDroneDirect(w, 6, -3, 0.9, 1.2);
  run(lab, 0.4, STILL);
  depthAfterEaseIn = focusDepth(lab.focus);
  const x0 = mover.x;
  const y0 = mover.y;
  run(lab, 0.5, STILL);
  const slowStep = Math.hypot(mover.x - x0, mover.y - y0) / 0.5;
  const inFocus = lab.focus.phase === "active";
  for (let i = 0; i < Math.round((FOCUS.duration + 0.2) / FIXED_DT) && offAt < 0; i++) {
    const e = run(lab, FIXED_DT, STILL);
    if (e.some((x) => x.type === "focusOff")) offAt = w.time;
  }
  const x1 = mover.x;
  const y1 = mover.y;
  run(lab, 0.5, STILL);
  const fullStep = Math.hypot(mover.x - x1, mover.y - y1) / 0.5;
  const ratio = slowStep / fullStep;
  check(
    "FOCUS slows hostile travel hard (ratio near hostileScale 0.25)",
    inFocus && ratio > FOCUS.hostileScale - 0.06 && ratio < FOCUS.hostileScale + 0.08,
    ratio.toFixed(3),
  );
  check("FOCUS onset is sharp (full depth inside the ease-in)", depthAfterEaseIn === 1, depthAfterEaseIn.toFixed(2));
  check("FOCUS lasts 4 s of sim time", onAt > 0 && Math.abs(offAt - onAt - FOCUS.duration) <= FIXED_DT * 1.5, `${(offAt - onAt).toFixed(3)} s`);
  check("FOCUS expires into cooldown", lab.focus.phase === "cooldown", lab.focus.phase);
  const ev2 = run(lab, FOCUS.cooldown + 0.1, STILL);
  check("cooldown resets to idle with a ready cue", lab.focus.phase === "idle" && ev2.some((e) => e.type === "focusReady"));
}
{
  // the release eases out: half way through the ease-out the slow is half gone
  const f = createFocus();
  f.phase = "active";
  f.elapsed = FOCUS.duration - FOCUS.easeOut / 2;
  const mid = focusDepth(f);
  f.elapsed = FOCUS.duration - 0.01;
  check("FOCUS release eases out (no snap back)", Math.abs(mid - 0.5) < 0.01 && focusDepth(f) < 0.05, mid.toFixed(2));
}
{
  // ship steering and speed are never slowed or taken over: the same stick
  // moves the ship exactly like a twin flight with no FOCUS
  const fly = (withDrones: boolean): { x: number; y: number; focus: string; speed: number } => {
    const l = sandbox();
    if (withDrones) for (const x of [-3, 0, 3]) parked(l, x, CONTACT + 0.3);
    l.world.ship.x = -7;
    run(l, 1.3, move(1, 0));
    const focus = l.focus.phase;
    run(l, 0.6, moveInput(0, -1, DIRECT_CRUISE.med));
    const s = l.world.ship;
    return { x: s.x, y: s.y, focus, speed: Math.hypot(s.vx, s.vy) };
  };
  const a = fly(true);
  const b = fly(false);
  check("ship steering identical with and without FOCUS", a.focus === "active" && b.focus === "idle" && a.x === b.x && a.y === b.y, `${a.x.toFixed(3)},${a.y.toFixed(3)}`);
  check("ship keeps full cruise speed in FOCUS", Math.abs(a.speed - DIRECT_CRUISE.med) < 0.05 && a.speed === b.speed, a.speed.toFixed(3));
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
{
  // a real graze stays credited when that drone dies inside the window
  const lab = sandbox();
  const w = lab.world;
  w.ship.x = -6;
  const a = parked(lab, -3, CONTACT + 0.3);
  parked(lab, 0, CONTACT + 0.3);
  const ev: LabEvent[] = [];
  let killed = false;
  for (let i = 0; i < Math.round(1.4 / FIXED_DT); i++) {
    run(lab, FIXED_DT, move(1, 0), ev);
    if (!killed && ev.some((e) => e.type === "streak")) {
      killDrone(w, a); // a charger or a blast takes it right after the shave
      killed = true;
    }
  }
  check("graze on a drone killed afterwards still counts toward FOCUS", killed && !a.alive && ev.some((e) => e.type === "focusOn"));
}
{
  // the same through a charger dash: the bait kill never steals the streak
  const lab = sandbox();
  const w = lab.world;
  w.ship.x = -6;
  const a = parked(lab, -3, CONTACT + 0.3);
  parked(lab, 0, CONTACT + 0.3);
  const ev: LabEvent[] = [];
  let swept = false;
  for (let i = 0; i < Math.round(1.4 / FIXED_DT); i++) {
    run(lab, FIXED_DT, move(1, 0), ev);
    if (!swept && ev.some((e) => e.type === "streak")) {
      const c = spawnCharger(lab.chargers, w, { angle: 0, dashes: 1, warn: 0 });
      c.phase = "dash";
      c.x = c.prevX = c.pathX0 = a.x + 2;
      c.y = c.prevY = c.pathY0 = a.y;
      c.aimX = -1;
      c.aimY = 0;
      c.pathX1 = a.x - 0.5;
      c.pathY1 = a.y;
      swept = true;
    }
  }
  check("graze on a drone the charger then sweeps still counts", swept && !a.alive && lab.chargerStats.baitKills >= 1 && ev.some((e) => e.type === "focusOn"));
}
{
  // the window: an old graze expires, a second graze inside it fires
  const d1 = { alive: true } as Drone;
  const d2 = { alive: true } as Drone;
  const late = createFocus();
  const ev: LabEvent[] = [];
  focusOnGraze(late, d1, 10, ev);
  focusOnGraze(late, d2, 10 + FOCUS.window + 0.05, ev);
  check("a graze older than the window no longer counts", late.phase === "idle" && late.streak.length === 1);
  const inTime = createFocus();
  focusOnGraze(inTime, d1, 10, ev);
  d1.alive = false;
  focusOnGraze(inTime, d1, 10.5, ev);
  check("same drone never counts twice, dead or alive", inTime.phase === "idle" && inTime.streak.length === 1);
  focusOnGraze(inTime, d2, 10 + FOCUS.window - 0.05, ev);
  check("second distinct graze inside the window opens FOCUS", inTime.phase === "active" && inTime.activations === 1);
}

// ---------------------------------------------------------------- CHARGER
function chargerAt(lab: LabRun, angle = 0, dashes = 1): Charger {
  return spawnCharger(lab.chargers, lab.world, { angle, dashes, warn: 0 }, lab.chargerStats);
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
}
{
  // lock lengths: the flight's first lock holds a full second (measured in
  // steps, lock event to dash event); later locks ramp slowly back to 0.55 s
  // (the first minute keeps them long and readable, 0.55 s only after 90 s)
  const measure = (time: number, priorLocks: number): number => {
    const lab = sandbox();
    lab.world.time = time;
    lab.chargerStats.locks = priorLocks;
    const c = chargerAt(lab, 0);
    let lockAt = -1;
    let dashAt = -1;
    for (let i = 0; i < 400 && dashAt < 0; i++) {
      lab.step(STILL);
      for (const e of lab.events) {
        if (e.type === "chargerLock" && e.id === c.id) lockAt = lab.world.time;
        if (e.type === "chargerDash" && e.id === c.id) dashAt = lab.world.time;
      }
      lab.events.length = 0;
      lab.world.events.length = 0;
    }
    return dashAt - lockAt;
  };
  const first = measure(12, 0);
  const second = measure(15, 1);
  const late = measure(95, 7);
  check("first lock of a flight holds at least a full second", first >= 1.0 && lockTimeAt(12, true) >= 1.0, `${first.toFixed(3)} s`);
  check("later locks ramp down from the first", second < first && second >= CHARGER.lockTime, `${second.toFixed(3)} s`);
  check("late locks are back to the original 0.55 s after 90 s", Math.abs(late - CHARGER.lockTime) <= FIXED_DT * 1.5 && lockTimeAt(CHARGER.lockRampEnd, false) === CHARGER.lockTime && CHARGER.lockRampEnd === 90, `${late.toFixed(3)} s`);
  const ramp = [14, 18, 22, 26, 30, 34, 40, 60, 80, 90].map((t) => lockTimeAt(t, false));
  check("lock ramp never lengthens with time", ramp.every((v, i) => i === 0 || v <= ramp[i - 1]), ramp.map((v) => v.toFixed(2)).join(" "));
  check("the first minute keeps locks readable (>= 0.7 s up to 60 s)", lockTimeAt(60, false) >= 0.7, lockTimeAt(60, false).toFixed(2));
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
{
  // attack slots: a third charger holds at its post, it is never dropped,
  // and two locks never land inside the attack gap
  const lab = sandbox();
  lab.world.time = 65;
  lab.world.ship.shieldIFrames = 1e9;
  const cs = [0, Math.PI / 2, Math.PI].map((a) => chargerAt(lab, a));
  const locks: number[] = [];
  let maxAtk = 0;
  let heldSeen = false;
  const ids = new Set<number>();
  for (let i = 0; i < Math.round(12 / FIXED_DT); i++) {
    lab.step(STILL);
    maxAtk = Math.max(maxAtk, lab.chargers.filter(isAttacking).length);
    heldSeen ||= cs[2].phase === "hold";
    for (const e of lab.events) {
      if (e.type === "chargerLock") locks.push(lab.world.time);
      if (e.type === "chargerDash") ids.add(e.id);
    }
    lab.events.length = 0;
    lab.world.events.length = 0;
  }
  const gaps = locks.slice(1).map((t, i) => t - locks[i]);
  check("at most two chargers attack at once, the third holds", maxAtk === 2 && heldSeen, `max=${maxAtk}`);
  check("the held charger still attacks (never dropped)", cs.every((c) => ids.has(c.id)), `${ids.size}/3 dashed`);
  check("locks keep the attack gap", gaps.every((g) => g >= CHARGER.attackGap - FIXED_DT), gaps.map((g) => g.toFixed(2)).join(" "));
  const early = sandbox();
  early.world.time = 12;
  early.world.ship.shieldIFrames = 1e9;
  chargerAt(early, 0);
  chargerAt(early, Math.PI);
  let earlyMax = 0;
  for (let i = 0; i < Math.round(6 / FIXED_DT); i++) {
    early.step(STILL);
    earlyMax = Math.max(earlyMax, early.chargers.filter(isAttacking).length);
    early.events.length = 0;
    early.world.events.length = 0;
  }
  check("before 60 s only one charger attacks at a time", earlyMax === 1 && early.chargerStats.seen === 2 && CHARGER.soloUntil === 60);
}
{
  // the simple escape is forgiving: after a dash hits the wall the next
  // charger rests before it may wind up (longer in the first minute)
  const restAfter = (t: number): number => {
    const lab = sandbox();
    lab.world.time = t;
    lab.world.ship.shieldIFrames = 1e9;
    chargerAt(lab, 0);
    chargerAt(lab, Math.PI);
    let impactAt = -1;
    let nextWindup = -1;
    for (let i = 0; i < Math.round(10 / FIXED_DT) && nextWindup < 0; i++) {
      lab.step(STILL);
      for (const e of lab.events) {
        if (e.type === "chargerImpact" && impactAt < 0) impactAt = lab.world.time;
        else if (e.type === "chargerWindup" && impactAt > 0) nextWindup = lab.world.time;
      }
      lab.events.length = 0;
      lab.world.events.length = 0;
    }
    return nextWindup - impactAt;
  };
  const early = restAfter(20);
  check("first minute: a breather of at least 1.6 s after each dash", early >= CHARGER.restAfterDash - FIXED_DT && restAfterDashAt(20) === 1.6, `${early.toFixed(2)} s`);
  check("after 60 s the breather shortens (escalation)", restAfterDashAt(70) < restAfterDashAt(20) && restAfterDashAt(70) >= 0.5);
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
  for (let i = 0; i < 200 && c.alive && c.phase !== "recover"; i++) {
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
  const want = "launch,learn,staged,lull,staged,lull,intense,pressure,staged,relief";
  check("phase order: launch, learn, two staged waves with reliefs, intense, cycles", phases.slice(0, 10).join(",") === want, phases.slice(0, 10).join(","));
  check(
    "short reliefs cover 32-35 s and 42-45 s",
    arrivalsSuppressed(32.5) && arrivalsSuppressed(34.9) && arrivalsSuppressed(42.5) && !arrivalsSuppressed(31.9) && !arrivalsSuppressed(35.1) && !arrivalsSuppressed(45.1),
  );
}

/** Observer that cannot die (shield i-frames), so the whole script plays out. */
function observerRun(date: string, seconds: number, input: (l: LabRun) => InputState = () => STILL, viewW = 17.8, viewH = 10) {
  seedRandom(2);
  const lab = new LabRun({ viewW, viewH, date, records: emptyDay(date) });
  const firstPower = lab.world.pickups[0]?.power;
  const ev: LabEvent[] = [];
  const seen = new WeakSet<Drone>();
  for (const d of lab.world.drones) seen.add(d);
  const script: string[] = [];
  const arrivals: number[] = [];
  const pending: Record<string, number> = {};
  const angles = new Set<string>();
  const locks: { t: number; len: number; id: number }[] = [];
  const windups: { t: number; id: number }[] = [];
  let ambient10 = 0;
  let maxAtk = 0;
  let pairIds: number[] = [];
  const steps = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps; i++) {
    lab.world.ship.shieldIFrames = 1e9;
    lab.step(input(lab));
    const t = lab.world.time;
    for (const d of lab.world.drones) {
      if (!seen.has(d)) {
        seen.add(d);
        arrivals.push(t);
      }
    }
    for (const e of lab.world.events) {
      if (e.type === "formation") script.push(`${t.toFixed(3)}:${e.kind}`);
      if (e.type === "ambientSpawn" && t < RHYTHM.learnFrom) ambient10++;
    }
    for (const at of [RHYTHM.lullFrom, RHYTHM.lull2From]) {
      if (pending[at] === undefined && t >= at) pending[at] = lab.world.spawnTelegraphs.length;
    }
    for (const c of lab.chargers) angles.add(Math.atan2(c.postY, c.postX).toFixed(1));
    maxAtk = Math.max(maxAtk, lab.chargers.filter(isAttacking).length);
    for (const e of lab.events) {
      if (e.type === "chargerLock") locks.push({ t, len: e.lockTime, id: e.id });
      if (e.type === "chargerWindup") windups.push({ t, id: e.id });
      if (e.type === "pair" && pairIds.length === 0) pairIds = lab.chargers.slice(-2).map((c) => c.id);
    }
    ev.push(...lab.events);
    lab.events.length = 0;
    lab.world.events.length = 0;
  }
  return { lab, ev, arrivals, pending, angles, script, locks, windups, ambient10, maxAtk, firstPower, pairIds };
}
const TITLES = { crossfire: "CROSSFIRE", net: "THE NET", stampede: "STAMPEDE" } as const;
{
  const r = observerRun(DATE, 160);
  const titles = r.ev.filter((e) => e.type === "banner").map((e) => (e.type === "banner" ? e.title : ""));
  const plan = r.lab.director!.plan;
  check("staged wave A announced at 25 s", titles[0] === TITLES[plan.staged], titles.slice(0, 7).join(" | "));
  check(
    "a short relief, staged wave B, another short relief",
    titles[1] === "BREATHE" && titles[2] === TITLES[plan.staged2] && titles[3] === "BREATHE" && plan.staged2 !== plan.staged,
  );
  const pairBanner = r.ev.find((e) => e.type === "banner" && e.title === "TWIN CHARGERS");
  const firstPairAt = r.lab.director!.log.find((l) => l.what === "pair-a")?.at ?? -1;
  check("intense opens with the tide; the twin pair waits until after 60 s", titles[4] === "SWARM TIDE" && !!pairBanner && titles.indexOf("TWIN CHARGERS") > 4 && firstPairAt > 60, `pair at ${firstPairAt.toFixed(1)} s`);
  check("cycles keep announcing after 60 s", titles.length >= 10, `${titles.length} banners`);
  for (const [from, to] of [[RHYTHM.lullFrom, RHYTHM.staged2From], [RHYTHM.lull2From, RHYTHM.intenseFrom]]) {
    const n = r.arrivals.filter((t) => t > from + 0.05 && t < to).length;
    check(`relief ${from}-${to} s: no arrivals beyond telegraphs already showing`, n <= r.pending[from], `arrivals=${n} pending=${r.pending[from]}`);
  }
  const intense = r.arrivals.filter((t) => t >= RHYTHM.intenseFrom && t < RHYTHM.cyclesFrom).length;
  const learn = r.arrivals.filter((t) => t >= RHYTHM.learnFrom && t < RHYTHM.stagedFrom).length;
  check("the intense window brings more than the learn window", intense > learn, `intense=${intense} learn=${learn}`);
  check("relief drop before the intense window", r.ev.some((e) => e.type === "reliefDrop"));
  check("chargers arrive from varied angles", r.angles.size >= 5, [...r.angles].join(" "));
  check("opening deals the day's useful power", r.firstPower === plan.firstPower && ["shockwave", "pulse", "freeze"].includes(String(r.firstPower)));

  // the opening: a thin ambient trickle, no formation, the first charger aims near 12 s
  check("launch keeps the engine ambient thin (0-10 s)", r.ambient10 <= 6, `${r.ambient10} ambient spawns`);
  const firstFormation = Number(r.script[0]?.split(":")[0] ?? 99);
  check("no engine formation before 16 s", firstFormation >= RHYTHM.firstFormationAt - FIXED_DT, `${firstFormation.toFixed(2)} s`);
  const teach = r.lab.director!.log.find((l) => l.what === "teach-charger");
  const aim = r.windups[0];
  const lock = r.locks[0];
  check("first charger visibly aims near 12 s", !!teach && !!aim && aim.t >= 11.5 && aim.t <= 12.5, `spawn ${teach?.at.toFixed(2)} aim ${aim?.t.toFixed(2)}`);
  check("first lock near 12.8 s holds at least a second", !!lock && lock.t < 13.5 && lock.len >= 1.0, `lock ${lock?.t.toFixed(2)} for ${lock?.len.toFixed(2)} s`);
  const lateLocks = r.locks.filter((l) => l.t > CHARGER.lockRampEnd);
  check("late locks all back to 0.55 s", lateLocks.length > 5 && lateLocks.every((l) => l.len === CHARGER.lockTime), `${lateLocks.length} late locks`);

  // the twin pair: different angles, both spawned, both attack, staggered
  const pairs = r.ev.filter((e) => e.type === "pair");
  const seps = pairs.map((e) => (e.type === "pair" ? degBetween(e.angleA, e.angleB) : 0));
  check("twin pairs recur late (from 64.5 s, every other cycle)", pairs.length >= 2, `${pairs.length} pairs`);
  check("each pair comes from visibly different angles (100-145 deg)", seps.every((d) => d >= 100 && d <= 145), seps.map((d) => d.toFixed(0)).join(" "));
  const log = r.lab.director!.log;
  const requested = log.filter((l) => /charger|ambush|^pair-[ab]$/.test(l.what)).length;
  check("every requested charger arrives (none dropped by the cap)", requested === r.lab.chargerStats.seen, `requested=${requested} seen=${r.lab.chargerStats.seen}`);
  check("never more than two attacking at once", r.maxAtk <= CHARGER.maxAttackers && r.lab.chargerStats.maxAttacking === 2, `max=${r.maxAtk}`);
  const gaps = r.locks.slice(1).map((l, i) => l.t - r.locks[i].t);
  check("locks keep a fair gap all flight", gaps.every((g) => g >= CHARGER.attackGap - FIXED_DT), `min ${Math.min(...gaps).toFixed(2)} s`);
  // (this observer stands still and gets grazed into FOCUS, which stretches
  // charger timing; the clean stagger is measured in the late-pair test below)
  const pairIds = new Set(r.pairIds);
  const pairLocks = r.locks.filter((l) => pairIds.has(l.id)).slice(0, 2);
  const stagger = pairLocks.length === 2 ? pairLocks[1].t - pairLocks[0].t : -1;
  check("the first pair: both chargers lock, staggered by at least the gap", pairIds.size === 2 && stagger >= CHARGER.attackGap - FIXED_DT, `locks ${pairLocks.map((l) => l.t.toFixed(2)).join(", ")}`);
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
  check("each day flies all three staged patterns", plans.every((p) => new Set([p.staged, p.staged2, p.intenseStaged]).size === 3));
}
{
  // Determinism of the whole flight (not only the script): the same input on
  // the same date and size replays the same map, timings, drops and score
  // whatever the ambient Math.random does, and the lab hands Math.random
  // back untouched after every call. Player choices still change the flight.
  const fly = (date: string, ambientSeed: number, steer: (t: number) => InputState, vw = 16, vh = 10, taught = false) => {
    const ambient = labRng(0xabc000 + ambientSeed);
    Math.random = ambient;
    let leaked = false;
    const lab = new LabRun({ viewW: vw, viewH: vh, date, records: { date, flights: [], taught } });
    leaked ||= Math.random !== ambient;
    const frames: string[] = [];
    const drops: string[] = [];
    for (let i = 0; i < Math.round(45 / FIXED_DT) && lab.world.phase === "playing"; i++) {
      lab.step(steer(lab.world.time));
      leaked ||= Math.random !== ambient;
      Math.random(); // ambient code keeps drawing between frames
      for (const e of lab.world.events) if (e.type === "pickup" || e.type === "droneSpawn") drops.push(`${lab.world.time.toFixed(3)}:${e.type}`);
      if (i % 30 === 0) frames.push(lab.world.drones.map((d) => `${d.x.toFixed(4)},${d.y.toFixed(4)}`).join(";") + `|${lab.world.pickups.map((p) => `${p.power}@${p.x.toFixed(3)},${p.y.toFixed(3)}`).join(";")}`);
      lab.events.length = 0;
      lab.world.events.length = 0;
    }
    const sig = JSON.stringify({ t: lab.world.time.toFixed(3), score: lab.world.score, kills: lab.world.kills, frames, drops });
    return { sig, leaked, score: lab.world.score, time: lab.world.time };
  };
  const steerA = (t: number) => move(Math.cos(t * 0.9), Math.sin(t * 1.3));
  const a1 = fly(DATE, 1, steerA);
  const a2 = fly(DATE, 2, steerA);
  const a3 = fly(DATE, 3, steerA, 16, 10, true);
  check("same input, same date, any ambient Math.random: identical flight", a1.sig === a2.sig && a2.sig === a3.sig, `t=${a1.time.toFixed(2)} score=${a1.score}`);
  check("Math.random is always handed back (never leaks out of the lab)", !a1.leaked && !a2.leaked && !a3.leaked);
  const p1 = fly(DATE, 4, steerA, 10, 16);
  const p2 = fly(DATE, 5, steerA, 10, 16);
  check("portrait replays identically too", p1.sig === p2.sig);
  const b = fly(DATE, 1, (t) => move(-Math.sin(t * 1.7), Math.cos(t * 0.4)));
  check("different choices make a different flight", b.sig !== a1.sig);
  const c = fly("2026-12-22", 1, steerA);
  check("another date makes a different flight", c.sig !== a1.sig);
  seedRandom(0);
}
{
  // portrait phones run the same script turned 90 degrees: the first charger
  // comes from the long axis (top or bottom), not across the 10-unit width
  const r = observerRun(DATE, 16, () => STILL, 10, 17.8);
  const teach = r.lab.director!.log.find((l) => l.what === "teach-charger");
  check("portrait: the first charger enters along the long axis", !!teach && Math.abs(teach.y!) > 5 && Math.abs(teach.x!) < 2, `post ${teach?.x?.toFixed(1)},${teach?.y?.toFixed(1)}`);
}

// ---------------------------------------------------------------- OPENING
{
  // A passive pilot parked at the centre sees the first lock on every day,
  // in 16x10 landscape and 10x16 portrait (and the 16:9 extremes). No
  // invulnerability: drones may still end the flight, just not before the lock.
  let saw = 0;
  let total = 0;
  let killedByFirstDash = 0;
  let minClear = 99;
  const misses: string[] = [];
  for (const [vw, vh] of [[16, 10], [10, 16], [17.8, 10], [10, 17.8]] as const) {
    for (let k = 0; k < 10; k++) {
      const date = `2026-11-${String(10 + k).padStart(2, "0")}`;
      seedRandom(100 + k);
      const lab = new LabRun({ viewW: vw, viewH: vh, date, records: emptyDay(date) });
      let lockAt = -1;
      for (let i = 0; i < Math.round(20 / FIXED_DT) && lab.world.phase === "playing"; i++) {
        lab.step(STILL);
        if (lockAt < 0 && lab.events.some((e) => e.type === "chargerLock")) lockAt = lab.world.time;
        if (lockAt < 0) {
          for (const d of lab.world.drones) minClear = Math.min(minClear, Math.hypot(d.x - lab.world.ship.x, d.y - lab.world.ship.y));
        }
        lab.events.length = 0;
        lab.world.events.length = 0;
      }
      total++;
      const died = lab.world.deathCause?.time ?? 99;
      if (lockAt > 0 && died > lockAt) saw++;
      else misses.push(`${vw}x${vh} ${date} died ${died.toFixed(1)}`);
      if (lab.world.deathCause?.detail === "charger" && died < 15) killedByFirstDash++;
    }
  }
  check("idle centre pilot sees the first lock, every day, landscape and portrait", saw === total, `${saw}/${total} ${misses.join("; ")}`);
  check("no drone even crowds the idle pilot before the lock", minClear > 1.0, `closest ${minClear.toFixed(2)}`);
  check("the first dash is a real threat to a pilot who never sidesteps", killedByFirstDash >= total * 0.8, `${killedByFirstDash}/${total}`);
}
{
  // the bait line sits on the first charger's path to a centred pilot
  seedRandom(7);
  const lab = new LabRun({ viewW: 16, viewH: 10, date: DATE, records: emptyDay() });
  let swept = 0;
  run(lab, 14.4, (l) => {
    if (l.chargerStats.baitKills > swept) swept = l.chargerStats.baitKills;
    return STILL;
  });
  check("the first dash sweeps the bait line (idle pilot, no input)", lab.chargerStats.bestBait >= 4, `best dash ${lab.chargerStats.bestBait}`);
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
  const v1 = JSON.stringify({ v: 1, days: { "2026-12-21": { date: "2026-12-21", flights: [flight(77, [900], 4321)], taught: true } } });
  const v2 = JSON.stringify({ v: 2, days: { "2026-12-21": { date: "2026-12-21", flights: [flight(66, [800], 5432)], taught: true } } });
  kv.map.set("orion.flightlab.v1", v1);
  kv.map.set("orion.flightlab.v2", v2);
  kv.map.set("orion.flightlab.prefs.v1", "{}");
  const store = new LabStore(kv);
  check("lab store refuses non-v3 keys, older labs included", store.set("orion.settings", "x") === false && store.get("orion.settings") === null && store.get("orion.flightlab.v2") === null && !kv.touched.has("orion.settings") && !kv.touched.has("orion.flightlab.v2"));
  check("Flight Lab 03 keys live in their own v3 namespace", [LAB_DAILY_KEY, LAB_PREFS_KEY, LAB_PROBE_KEY].every((k) => k.startsWith(LAB_V3_PREFIX)) && LAB_OLDER_KEYS.every((k) => !k.startsWith(LAB_V3_PREFIX)));
  const book = new DailyBook(store, () => 1000);
  check("older lab scores are never read as today's", book.read(DATE).attempts.length === 0 && bestDailyScore(book.read(DATE)) === 0);
  const a = book.launch("2026-12-20");
  check("records are isolated by patrol day", a.ok && book.read(DATE).attempts.length === 0 && book.read("2026-12-20").attempts.length === 1);
  check("only v3 keys are touched", [...kv.touched].every((k) => k.startsWith(LAB_V3_PREFIX)), [...kv.touched].join(","));
  check("older lab records stay byte for byte", kv.map.get("orion.flightlab.v1") === v1 && kv.map.get("orion.flightlab.v2") === v2 && kv.map.get("orion.flightlab.prefs.v1") === "{}");
  for (let i = 0; i < 10; i++) book.launch(`2026-12-${String(10 + i).padStart(2, "0")}`);
  const shape = JSON.parse(kv.map.get(LAB_DAILY_KEY)!) as { days: Record<string, unknown> };
  check("old days are pruned", Object.keys(shape.days).length <= 7);
}
{
  // THE LOCAL DAILY BOOK: three launches per date, debited on takeoff, best score wins
  let clock = 5000;
  const kv = new SpyKV();
  const book = new DailyBook(new LabStore(kv), () => clock++);
  check("storage that works is persistent", book.persistent);
  const r1 = book.launch(DATE);
  check("launch 1 is debited at once (flying, slot 1)", r1.ok && r1.attempt.n === 1 && book.read(DATE).attempts[0].status === "flying" && launchesLeft(book.read(DATE)) === 2);
  if (!r1.ok) throw new Error("launch 1");
  const f1 = book.finish(DATE, r1.attempt.id, flight(40, [300], 600));
  check("finish attaches the result to its own slot", f1.applied && f1.day.attempts[0].result?.score === 600);
  const again = book.finish(DATE, r1.attempt.id, flight(90, [999], 99999));
  check("a repeated or stale finish never rewrites a slot", !again.applied && book.read(DATE).attempts[0].result?.score === 600);
  const r2 = book.launch(DATE);
  if (!r2.ok) throw new Error("launch 2");
  book.finish(DATE, r2.attempt.id, flight(70, [500, 1400], 1500));
  const r3 = book.launch(DATE);
  if (!r3.ok) throw new Error("launch 3");
  book.finish(DATE, r3.attempt.id, flight(30, [200], 300), true);
  const day = book.read(DATE);
  check("best score wins, whatever the time (and a lower last run keeps it)", bestDailyScore(day) === 1500 && winningRun(day)?.n === 2);
  check("three launches used", launchesLeft(day) === 0 && counted(day).length === 3);
  const r4 = book.launch(DATE);
  check("a fourth launch is refused", !r4.ok && book.read(DATE).attempts.length === 3);
  check("a forfeit after finishing changes nothing", !book.forfeit(DATE, r3.attempt.id).applied);
  check("taught flag is kept for the hint", day.taught === true);
  const rec = recordsFor(day, r3.attempt.id);
  check("records for a flight exclude itself", rec.flights.length === 2 && rec.flights.every((f) => f.score !== 300));

  // reload mid-run: a second book on the same storage sees the debit
  const kv2 = new SpyKV();
  const b1 = new DailyBook(new LabStore(kv2), () => clock++);
  const x = b1.launch(DATE);
  const b2 = new DailyBook(new LabStore(kv2), () => clock++);
  check("reload keeps the debit (the run stays used, unfinished)", x.ok && b2.read(DATE).attempts.length === 1 && b2.read(DATE).attempts[0].status === "flying" && launchesLeft(b2.read(DATE)) === 2);
  check("deliberate forfeit: slot used, no score", x.ok && b2.forfeit(DATE, x.attempt.id).applied && b2.read(DATE).attempts[0].status === "forfeit" && bestDailyScore(b2.read(DATE)) === 0);
  // two tabs racing for the last launch: only three ever count
  b1.launch(DATE);
  const t1 = b1.launch(DATE);
  const t2 = b2.launch(DATE);
  const raced = b2.read(DATE);
  check("two tabs: never more than three counted launches", t1.ok && !t2.ok && counted(raced).length === 3 && launchesLeft(raced) === 0);
  check("time to reset is a short countdown", /^\d+h \d\dm$/.test(resetIn(Date.UTC(2026, 11, 21, 18))) && resetIn(Date.UTC(2026, 11, 22, 7, 59, 30)) === "under a minute");
}
{
  // refused and full storage: the page keeps going on its own copy, never a fourth launch
  const blocked = new DailyBook(
    new LabStore({
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    }),
  );
  check("refused storage is reported (session only)", !blocked.persistent);
  for (let i = 0; i < 5; i++) blocked.launch(DATE);
  check("refused storage: still exactly three launches", blocked.read(DATE).attempts.length === 3 && launchesLeft(blocked.read(DATE)) === 0);

  // writes fail after the first launch, and the store keeps answering its old copy
  const kv = new SpyKV();
  let allow = 2;
  const stale: KeyValue = {
    getItem: (k) => kv.getItem(k),
    setItem: (k, v) => {
      if (allow-- <= 0) throw new Error("QuotaExceededError");
      kv.setItem(k, v);
    },
  };
  const book = new DailyBook(new LabStore(stale));
  const s1 = book.launch(DATE);
  const s2 = book.launch(DATE);
  check("full storage flips to session only", s1.ok && s2.ok && !book.persistent);
  book.launch(DATE);
  const s4 = book.launch(DATE);
  const storedCount = (JSON.parse(kv.map.get(LAB_DAILY_KEY)!) as { days: Record<string, { attempts: unknown[] }> }).days[DATE].attempts.length;
  check("a stale stored copy never reopens a slot", !s4.ok && book.read(DATE).attempts.length === 3 && storedCount === 1, `stored ${storedCount}`);
}
{
  // a retry starts from the scored runs as they stood at launch, on the same timing
  const book = new DailyBook(new LabStore(new SpyKV()));
  const l1 = book.launch(DATE);
  if (!l1.ok) throw new Error("launch");
  seedRandom(3);
  const first = new LabRun({ viewW: 17.8, viewH: 10, date: DATE, records: recordsFor(l1.day, l1.attempt.id) });
  run(first, 3, STILL);
  first.world.phase = "dead";
  first.world.score = 420;
  book.finish(DATE, l1.attempt.id, first.record(1));
  const l2 = book.launch(DATE);
  if (!l2.ok) throw new Error("launch");
  const again = new LabRun({ viewW: 17.8, viewH: 10, date: DATE, records: recordsFor(l2.day, l2.attempt.id) });
  check("run 2 sees run 1's score as today's best", again.rival.prevBestScore === 420);
  check("retry starts clean (time, score, chargers)", again.world.time === 0 && again.world.score === 0 && again.chargers.length === 0);
  check("retry keeps the day's plan (same opening timing)", JSON.stringify(again.director!.plan) === JSON.stringify(first.director!.plan));
  const practice = new LabRun({ viewW: 17.8, viewH: 10, date: DATE, records: recordsFor(book.read(DATE)), practice: true });
  check("practice flies the same course as the scored runs", JSON.stringify(practice.director!.plan) === JSON.stringify(first.director!.plan) && practice.rival.practice);
}
{
  const none = new RivalTracker(emptyDay());
  const ev: LabEvent[] = [];
  for (let t = 0; t <= 61; t += 0.5) none.step(t, t * 10, true, ev);
  check("no prior runs: no splits, cues or bests", ev.length === 0 && none.target(10) === null && !none.newBest);

  // best run: 600 points, 300 at 0:30; another run 200 (no split)
  const day: DayRecords = { date: DATE, flights: [flight(40, [300], 600), flight(22, [], 200)], taught: false };
  const tr = new RivalTracker(day);
  const ev2: LabEvent[] = [];
  for (let t = 0; t <= 50; t += FIXED_DT) tr.step(t, t < 30 ? t * 15 : 450 + (t - 30) * 20, true, ev2);
  const split = ev2.find((e) => e.type === "split");
  check("30 s split compares with the best run's score there", split?.type === "split" && split.delta === 150, JSON.stringify(split));
  const cue = ev2.find((e) => e.type === "rivalCue");
  check("score cue fires once within reach of the best (75%)", cue?.type === "rivalCue" && cue.best === 600 && ev2.filter((e) => e.type === "rivalCue").length === 1);
  check("target shows only once within reach, until passed", tr.target(400) === null && tr.target(500)?.best === 600 && tr.target(601) === null);
  const passed = ev2.filter((e) => e.type === "rivalPassed");
  check("new best score celebrated once, only when passed", passed.length === 1 && tr.newBest && passed[0].type === "rivalPassed" && !passed[0].practice);
  const ev3: LabEvent[] = [];
  const tr2 = new RivalTracker(day);
  for (let t = 0; t <= 39; t += FIXED_DT) tr2.step(t, 590, true, ev3);
  check("no best claimed short of the real best", !tr2.newBest && !ev3.some((e) => e.type === "rivalPassed"));
  const prac = new RivalTracker(day, { practice: true });
  const ev4: LabEvent[] = [];
  prac.step(10, 700, true, ev4);
  check("practice can never set a best (a muted note only)", !prac.newBest && prac.aboveInPractice && ev4.some((e) => e.type === "rivalPassed" && e.practice));
  const tr3 = new RivalTracker({ date: DATE, flights: [flight(30.5, [100], 100)], taught: false });
  const e: LabEvent[] = [];
  tr3.step(31, 500, false, e);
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
    bestStreak: 1,
    baitKills: 0,
    bestBait: 0,
    chargersSeen: 1,
    chargerDashes: 2,
    diedToCharger: false,
    newBest: false,
    practice: false,
    prevBestScore: 0,
    vsBest: [],
  };
  const lines = [
    takeaway({ ...base, diedToCharger: true }),
    takeaway({ ...base, newBest: true, prevBestScore: 120, score: 300 }),
    takeaway(base),
    takeaway({ ...base, chargerDashes: 0, time: 6 }),
    takeaway({ ...base, baitKills: 6, bestBait: 6 }),
    takeaway({ ...base, baitKills: 6, bestBait: 6, bestStreak: 0 }),
    takeaway({ ...base, baitKills: 6, bestBait: 6, prevBestScore: 900, vsBest: [{ at: 30, score: 250, delta: -180 }] }),
  ];
  check("takeaway: charger death names the dodge", lines[0].includes("Sidestep"));
  check("takeaway: new best names the real margin", lines[1].includes("New best by 180"), lines[1]);
  check("takeaway: unbaited charger teaches the bait", lines[2].includes("Stand behind a swarm"), lines[2]);
  check("takeaway: quick death is still useful", lines[3].length > 20);
  check("takeaway: focus progress uses the real streak (1 of 2)", lines[4].includes("1 of 2") && lines[4].includes("second"), lines[4]);
  check("takeaway: no streak yet teaches two shaves", lines[5].includes("two different drones"), lines[5]);
  check("takeaway: a split behind the best run names the gap and the mark", lines[6] === "180 behind your best run at 0:30. Line up a charger before that mark.", lines[6]);
}
{
  // RISK AND REWARD: the same charger, two choices. A safe dodge lane (no
  // drones on the line) costs nothing and pays nothing; baiting it through
  // a lined-up swarm pays every kill with ordinary chain credit.
  const choice = (bait: boolean) => {
    const lab = sandbox();
    const w = lab.world;
    w.ship.x = -5;
    if (bait) for (let i = 0; i < 6; i++) parked(lab, -2 + i * 0.9, 0, 0);
    else for (let i = 0; i < 6; i++) parked(lab, -2 + i * 0.9, 3.6, 0); // the same swarm, off the line
    const c = chargerAt(lab, 0);
    const ev: LabEvent[] = [];
    stepUntil(lab, c, "locked", STILL, ev);
    for (let i = 0; i < 200 && c.alive && c.phase !== "recover"; i++) run(lab, FIXED_DT, move(0, -1), ev);
    return { alive: w.phase === "playing", score: w.score, kills: lab.chargerStats.baitKills, chain: lab.maxChain };
  };
  const safe = choice(false);
  const rich = choice(true);
  check("safe lane: the dodge survives and earns no kills", safe.alive && safe.kills === 0, `score ${safe.score.toFixed(0)}`);
  check("rich bait: the same dodge clears the line for many times the points", rich.alive && rich.kills === 6 && rich.score > safe.score * 5 && rich.chain >= 5, `score ${rich.score.toFixed(0)} vs ${safe.score.toFixed(0)}, kills ${rich.kills}, chain ${rich.chain}`);
}

// ---------------------------------------------------------------- PLAYTHROUGH
/**
 * Scripted pilot (the same autopilot the start-screen demo flies) at normal
 * cruise speed and with NO invulnerability: baiting works on the real
 * opening and the flight carries on into the later phases.
 */
function playthrough(vw: number, vh: number, dates: string[], seconds = 90) {
  const rows: string[] = [];
  let baited = 0;
  let baitedAny = 0;
  let pastFirstDash = 0;
  let bestT = 0;
  let focusTotal = 0;
  let frozenOk = 0;
  for (const [k, date] of dates.entries()) {
    seedRandom(200 + k);
    const lab = new LabRun({ viewW: vw, viewH: vh, date, records: emptyDay(date) });
    let earlyBait = 0;
    let focusOn = 0;
    let atDeath: string | null = null;
    let stable = true;
    for (let i = 0; i < seconds / FIXED_DT && lab.world.phase !== "dead"; i++) {
      lab.step(lab.world.phase === "playing" ? autopilot(lab) : STILL);
      if (lab.world.time < 16) earlyBait = lab.chargerStats.baitKills;
      focusOn += lab.events.filter((e) => e.type === "focusOn").length;
      // from the death step through the recap the numbers never move
      if (lab.world.phase !== "playing") {
        const s = lab.recap();
        const sig = JSON.stringify([s.score, s.kills, s.baitKills, s.bestBait, s.focus, s.bestStreak, s.chargerDashes, s.grazes]);
        if (atDeath === null) atDeath = sig;
        else stable &&= sig === atDeath && s.baitKills <= s.kills;
      }
      lab.events.length = 0;
      lab.world.events.length = 0;
    }
    if (atDeath !== null && stable && lab.world.phase === "dead") frozenOk++;
    const t = lab.world.deathCause?.time ?? lab.world.time;
    bestT = Math.max(bestT, t);
    focusTotal += focusOn;
    if (earlyBait >= 3) baited++;
    if (earlyBait >= 1) baitedAny++;
    if (t > 15) pastFirstDash++;
    const cause = lab.world.deathCause ? (lab.world.deathCause.detail ?? lab.world.deathCause.kind) : "alive";
    rows.push(`${vw}x${vh} ${date}: firstBait=${earlyBait} bait=${lab.chargerStats.baitKills} focus=${focusOn} t=${t.toFixed(1)} end=${cause}`);
  }
  return { rows, baited, baitedAny, pastFirstDash, bestT, focusTotal, frozenOk };
}
{
  const dates = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26"];
  const land = playthrough(17.8, 10, dates);
  const phone = playthrough(10, 17.8, dates);
  for (const r of [...land.rows, ...phone.rows]) console.log(`      ${r}`);
  for (const [name, p] of [["landscape", land], ["phone 10x17.8", phone]] as const) {
    // 03's teaching charger dashes once (no second burst stacked on the first),
    // so this pilot gets one chance at it instead of two
    check(`${name}: scripted pilot baits the first charger`, p.baitedAny >= 5 && p.baited >= 3, `${p.baitedAny}/${dates.length} any, ${p.baited}/${dates.length} for 3+`);
    check(`${name}: scripted pilot dodges the first dash and flies on`, p.pastFirstDash >= 5, `${p.pastFirstDash}/${dates.length}`);
    check(`${name}: a scripted flight reaches the intense window`, p.bestT > RHYTHM.intenseFrom, `${p.bestT.toFixed(1)} s`);
    check(`${name}: scripted flights earn FOCUS (two shaves)`, p.focusTotal >= dates.length, `${p.focusTotal} activations`);
    check(`${name}: recap numbers stay frozen from death to recap`, p.frozenOk === dates.length - p.rows.filter((r) => r.endsWith("alive")).length, `${p.frozenOk} flights`);
  }
}
{
  // The real twin pair in a real flight: the scripted pilot flies untouchable
  // to 64.4 s, then fully vulnerable through both staggered dashes, in
  // landscape and on phone proportions. Counts flights that dodge both.
  const results: string[] = [];
  let pairDodged = 0;
  let pairTried = 0;
  for (const [vw, vh] of [[17.8, 10], [10, 17.8]] as const) {
    for (let k = 0; k < 8; k++) {
      const date = `2026-12-${String(10 + k).padStart(2, "0")}`;
      seedRandom(300 + k);
      const lab = new LabRun({ viewW: vw, viewH: vh, date, records: emptyDay(date) });
      let pairIds: number[] = [];
      const dashes = new Set<number>();
      let impacts = 0;
      for (let i = 0; i < 73 / FIXED_DT && lab.world.phase === "playing"; i++) {
        if (lab.world.time < 64.4) lab.world.ship.shieldIFrames = 0.05;
        lab.step(autopilot(lab));
        for (const e of lab.events) {
          if (e.type === "pair") pairIds = lab.chargers.slice(-2).map((c) => c.id);
          if (e.type === "chargerDash" && pairIds.includes(e.id)) dashes.add(e.id);
          if (e.type === "chargerImpact" && pairIds.includes(e.id)) impacts++;
        }
        lab.events.length = 0;
        lab.world.events.length = 0;
      }
      if (impacts >= 2 || lab.world.deathCause?.detail === "charger") {
        pairTried++;
        if (impacts >= 2 && lab.world.phase === "playing") pairDodged++;
      }
      results.push(`${vw}x${vh} ${date}: pairDashes=${dashes.size} impacts=${impacts} end=${lab.world.deathCause?.detail ?? lab.world.deathCause?.kind ?? "alive"}`);
    }
  }
  for (const r of results) console.log(`      ${r}`);
  check("scripted pilot dodges both staggered pair dashes in real flights", pairDodged >= pairTried * 0.6 && pairDodged >= 5, `${pairDodged}/${pairTried} that met the pair`);
}
{
  // A clean late encounter: the real Director.pair at 64.5 s with its two
  // bait lines popped as drones, no ambient, no invulnerability. A scripted
  // legal dodge clears both lines on every angle pair, landscape and phone.
  const rows: string[] = [];
  let ok = 0;
  let tried = 0;
  for (const [vw, vh] of [[16, 10], [17.8, 10], [10, 16], [10, 17.8]] as const) {
    for (const [angle, turn] of [[0, 0.62 * Math.PI], [Math.PI / 4, -0.7 * Math.PI], [Math.PI, 0.56 * Math.PI], [-Math.PI / 2, -0.8 * Math.PI]]) {
      const lab = sandbox(vw, vh);
      const w = lab.world;
      w.time = 64.5;
      const d = new Director(lab, DATE);
      d.pair(angle, turn, 1.2, false, "pair");
      for (const t of w.spawnTelegraphs) spawnDroneDirect(w, t.x, t.y, 0.9, 1.0);
      w.spawnTelegraphs.length = 0;
      const locks: number[] = [];
      for (let i = 0; i < Math.round(9 / FIXED_DT) && w.phase === "playing"; i++) {
        lab.step(autopilot(lab));
        for (const e of lab.events) if (e.type === "chargerLock") locks.push(w.time);
        lab.events.length = 0;
        w.events.length = 0;
      }
      tried++;
      // both attack soon after arriving (FOCUS from grazing the bait lines may
      // stretch charger time), slightly staggered (0.6 to 1 s)
      const good =
        w.phase === "playing" &&
        lab.chargerStats.dashes === 2 &&
        locks.length === 2 &&
        locks[0] - 64.5 <= 6 &&
        locks[1] - locks[0] >= CHARGER.attackGap - FIXED_DT &&
        locks[1] - locks[0] <= 1.0;
      if (good) ok++;
      rows.push(`${vw}x${vh} a=${angle.toFixed(2)} turn=${turn.toFixed(2)}: ${good ? "dodged" : "hit"} locks=${locks.map((t) => t.toFixed(2)).join(",")} bait=${lab.chargerStats.baitKills}`);
    }
  }
  for (const r of rows) console.log(`      ${r}`);
  check("late pair: a scripted legal dodge clears both lines on every setup", ok === tried, `${ok}/${tried}`);
}

{
  // SURVIVAL: 02's demo pilot (this same autopilot, normal cruise, no
  // invulnerability, no change to steering, speed, time or scoring) reached
  // 60 s on 1 of Sam's ten dates in 16x10 and 3 of 10 in 10x16. The 03 course
  // must clear that materially in both orientations, keep the charger a
  // real killer and still end flights after the first minute.
  const BASE_02 = { "16x10": 1, "10x16": 3 };
  let chargerDeaths = 0;
  let ended = 0;
  for (const [vw, vh] of [[16, 10], [10, 16]] as const) {
    let reached = 0;
    const secs: string[] = [];
    for (let k = 0; k < 10; k++) {
      const date = `2026-12-${21 + k}`;
      const lab = new LabRun({ viewW: vw, viewH: vh, date, records: emptyDay(date) });
      while (lab.world.phase === "playing" && lab.world.time < 150) {
        lab.step(autopilot(lab, DIRECT_CRUISE.med));
        lab.events.length = 0;
        lab.world.events.length = 0;
      }
      const t = lab.world.deathCause?.time ?? lab.world.time;
      if (t >= 60) reached++;
      if (lab.world.deathCause?.detail === "charger") chargerDeaths++;
      if (lab.world.phase !== "playing") ended++;
      secs.push(t.toFixed(1));
    }
    const key = `${vw}x${vh}` as keyof typeof BASE_02;
    console.log(`      ${key} life: ${secs.join(" ")}`);
    check(`${key}: the demo pilot reaches 60 s far more often than in 02`, reached >= BASE_02[key] + 3, `${reached}/10 vs 02 ${BASE_02[key]}/10`);
  }
  check("the charger stays a real threat (kills some of these flights)", chargerDeaths >= 4, `${chargerDeaths}/20 charger deaths`);
  check("play escalates after 60 s: most flights still end before 150 s", ended >= 15, `${ended}/20 ended`);
  check("three scored runs a day, with a press guard", DAILY.attempts === 3 && DAILY.pressGuard >= 0.3);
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
  const html = fs.readFileSync(path.join(dir, "lab.html"), "utf8");
  check("start screen and title carry the Flight Lab 03 cue", /<span>FLIGHT LAB 03<\/span>/.test(html) && /<title>[^<]*Flight Lab 03/.test(html));
  check("start screen teaches two shaves for FOCUS", /Two close shaves/.test(html));
  check("the page says LOCAL and OFFLINE, and not ranked", /LOCAL DAILY · OFFLINE/.test(html) && /Not Orion's ranked Daily Patrol/.test(html));
  const main = fs.readFileSync(path.join(dir, "main.ts"), "utf8");
  check("practice is labelled unscored in the flow", main.includes('"PRACTICE · UNSCORED"'));
  const sim = fs.readFileSync(path.join(dir, "labSim.ts"), "utf8");
  check("the lab's seeded Math.random swap is restored in finally", /Math\.random = rng;[\s\S]{0,80}finally \{\s*Math\.random = ambient;/.test(sim));
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures > 0 ? 1 : 0);
