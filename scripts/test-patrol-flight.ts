/**
 * The Daily Patrol flight (overdrive.dailyFlight, generation 4) in the real
 * game: the launch gate, the off path, one shared script for every pilot,
 * FOCUS on the production path, the music duck, the Focus count, the server's
 * score ceiling, and the shipping wiring in main.ts.
 *
 * Synthetic only: no network, no storage beyond an in-memory stand-in, no
 * server. Run:
 *   node --import "$NODE_PATH/tsx/dist/loader.mjs" scripts/test-patrol-flight.ts
 * ORION_PF_SECONDS sets the length of each schedule flight (default 90 s).
 * ORION_PF_SECONDS=300 is the full 5-minute sweep: run it before a release of
 * the flight. The sweep splits over ORION_PF_JOBS child processes (default: half
 * the cores, at most 6) that share nothing; every day is flown either way.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DRONE, FIXED_DT, LIGHTHOUSE, OPENING, PICKUPS, SHIP, SPAWNER } from "../src/config";
import { updateSpawner } from "../src/enemies";
import { createWorld, tick } from "../src/gameState";
import { rulesFromDefaults, dailyFlightRules, type RunRules } from "../src/flags";
import { killLighthouse, updateLighthouses } from "../src/lighthouse";
import { hashString, rand, scheduleRand, setRunSeed, simRand } from "../src/math";
import { updatePickups } from "../src/pickups";
import {
  MUTATOR_POOL,
  clearActiveMutators,
  getMutatorsForDateStr,
  mutatorAmbientRateScale,
  mutatorFloodSurgeActive,
  mutatorForceAssemblyKind,
  mutatorFormationsOnly,
  mutatorMenagerieActive,
  mutatorPickupHoldOne,
  mutatorViewScale,
  setActiveMutators,
  setOverlayGate,
} from "../src/mutators";
import { FOCUS_MUSIC_DUCK, PatrolFlight, flightApplies, type FlightLaunch } from "../src/patrolFlight";
import { autopilot, moveInput } from "../src/flightLab/autopilot";
import { SHARED_CHARGER_KILL_SCALE, spawnCharger } from "../src/flightLab/charger";
import { SHARED_POP_CLEARANCE, labRng, standardDropDay } from "../src/flightLab/director";
import { hostileScale } from "../src/flightLab/focus";
import { FOCUS_CROWD, slowedCrowd } from "../src/flightLab/labView";
import { FOCUS, RHYTHM } from "../src/flightLab/tuning";
import type { InputState } from "../src/input";
import type { SpawnTelegraph, World } from "../src/types";
// @ts-expect-error plain JS server module, no types
import { validateRun } from "../server/validate.mjs";

const ROOT = path.resolve(new URL(".", import.meta.url).pathname, "..");
const LONG = Number(process.env.ORION_PF_SECONDS ?? 90);
/** "k/n" in a child process of the sweep: fly every n-th day and print the result. */
const SHARD = process.env.ORION_PF_SHARD?.split("/").map(Number);
let failures = 0;
let passes = 0;
function check(name: string, ok: boolean, detail: unknown = ""): void {
  if (ok) passes++;
  else failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || detail === "" ? "" : `  (${typeof detail === "string" ? detail : JSON.stringify(detail)})`}`);
}
const note = (s: string): void => console.log(`NOTE  ${s}`);

// ---------------------------------------------------------------- rules
const plain = (): RunRules => {
  const r = rulesFromDefaults({ overdrive: true });
  return { ...r, overdrive: structuredClone(r.overdrive) };
};
const withFlight = (): RunRules => {
  const r = plain();
  return { ...r, overdrive: { ...r.overdrive!, dailyFlight: true } };
};
const launchOf = (over: Partial<FlightLaunch> = {}): FlightLaunch => ({
  rules: withFlight(),
  patrolDate: "2026-12-22",
  daily: true,
  archive: false,
  training: false,
  firstFlight: false,
  gameMode: "classic",
  ...over,
});

// ---------------------------------------------------------------- gate
if (!SHARD) {
  check("gate: the bundled default carries no flight (default off)", !dailyFlightRules(rulesFromDefaults({ overdrive: true })) && !dailyFlightRules(rulesFromDefaults()));
  check("gate: a row with dailyFlight on, live Daily: on", flightApplies(launchOf()));
  check("gate: no flight param (Overdrive on, today's rows): off", !flightApplies(launchOf({ rules: plain() })));
  check("gate: dailyFlight false: off", !flightApplies(launchOf({ rules: { ...plain(), overdrive: { ...plain().overdrive!, dailyFlight: false } } })));
  check("gate: Overdrive off (base rules): off", !flightApplies(launchOf({ rules: rulesFromDefaults() })));
  check("gate: an archive day: off", !flightApplies(launchOf({ archive: true })));
  check("gate: Training: off", !flightApplies(launchOf({ training: true, daily: false })));
  check("gate: First Flight: off", !flightApplies(launchOf({ firstFlight: true })));
  // the host is no part of the question: a launch that still named the app would fly the same course
  check("gate: the app builds (play page, web shell) fly it too", flightApplies({ ...launchOf(), appBuild: true } as FlightLaunch));
  check("gate: the app builds with the switch off: off", !flightApplies({ ...launchOf({ rules: plain() }), appBuild: true } as FlightLaunch));
  check("gate: Classic (not a Daily): off", !flightApplies(launchOf({ daily: false })));
  check("gate: Iron Rain: off", !flightApplies(launchOf({ gameMode: "ironrain" })));
  // the unranked practice is a Daily launch of the same course (runIsDaily true):
  // the real startRun shows it in test-archive-isolation ("patrol flight" scenario)
  check("gate: the unranked practice of today's course: on (same launch shape as the Daily)", flightApplies(launchOf()));
}

// ---------------------------------------------------------------- page stand-ins
interface FakeFx {
  ducks: number[];
  holds: number[];
  pops: string[];
  fx: ConstructorParameters<typeof PatrolFlight>[0];
}
function fakeFx(): FakeFx {
  const f: FakeFx = {
    ducks: [],
    holds: [],
    pops: [],
    fx: null as unknown as FakeFx["fx"],
  };
  f.fx = {
    particles: { burst: () => {}, impactFlash: () => {} },
    popups: { spawn: (_x, _y, text) => void f.pops.push(text) },
    audio: { cueOutput: () => null, setMusicDuck: (l) => void f.ducks.push(l) },
    holdSim: (ms) => void f.holds.push(ms),
  };
  return f;
}

/** A Daily launch the way startRun does it (mutators, view scale, seed, world, flight). */
function daily(date: string, rules: RunRules, rngSeed: number, fx = fakeFx(), portrait = false, over: Partial<FlightLaunch> = {}): { w: World; pf: PatrolFlight; fx: FakeFx; on: boolean } {
  Math.random = labRng(rngSeed);
  setActiveMutators(getMutatorsForDateStr(date), date);
  const scale = mutatorViewScale();
  setRunSeed(hashString(`orion-daily-${date}`));
  const w = createWorld((portrait ? 10 : 17.8) * scale, (portrait ? 17.8 : 10) * scale, false, 0, "classic", true, false, rules);
  const pf = new PatrolFlight(fx.fx);
  const on = pf.launch(w, launchOf({ rules, patrolDate: date, ...over }));
  return { w, pf, fx, on };
}

/**
 * One fixed step the way main.ts runs it: the controller's tick, the page's
 * engine events read and cleared (drainEvents), then the flight's own.
 */
function step(r: { w: World; pf: PatrolFlight }, input: InputState, read?: (w: World) => void): void {
  r.pf.tick(r.w, input, FIXED_DT);
  read?.(r.w);
  r.w.events.length = 0;
  r.pf.drain();
}

// ---------------------------------------------------------------- off path
if (!SHARD) {
  const date = "2026-12-22";
  const a = daily(date, plain(), 7);
  const pilot = (w: World): InputState => moveInput(Math.cos(w.time * 0.9), Math.sin(w.time * 1.3));
  const trace: string[] = [];
  for (let i = 0; i < Math.round(60 / FIXED_DT) && a.w.phase === "playing"; i++) {
    step(a, pilot(a.w));
    trace.push(`${a.w.score}|${a.w.drones.length}|${a.w.ship.x.toFixed(6)}`);
  }
  const b = (() => {
    Math.random = labRng(7);
    setActiveMutators(getMutatorsForDateStr(date), date);
    const scale = mutatorViewScale();
    setRunSeed(hashString(`orion-daily-${date}`));
    return createWorld(17.8 * scale, 10 * scale, false, 0, "classic", true, false, plain());
  })();
  const stock: string[] = [];
  for (let i = 0; i < trace.length; i++) {
    tick(b, pilot(b), FIXED_DT);
    b.events.length = 0;
    stock.push(`${b.score}|${b.drones.length}|${b.ship.x.toFixed(6)}`);
  }
  check("off path: launch says no flight, no layer, no Focus count", !a.on && !a.pf.on && a.pf.focusCount() === null);
  check("off path: 60 s through the controller equal the bare engine tick step for step", trace.length > 100 && trace.join() === stock.join(), `${trace.length} steps`);
  check("off path: never ducks the music", a.fx.ducks.every((d) => d === 1));
}

// ---------------------------------------------------------------- schedules: two different pilots
//
// Two questions, kept apart. (1) Two pilots who steer differently get one
// script: compared under the SAME ambient randomness, with no day or channel
// excused because the old engine drifts there. (2) One pilot who steers the
// same twice gets one flight: compared under DIFFERENT ambient randomness, with
// extra page draws between steps and the reduced-effects setting flipped.
interface Sched {
  /** The day's script: identical for every pilot. */
  formation: string[];
  pickups: string[];
  flightDrops: string[];
  beats: string[];
  mines: string[];
  lighthouseClock: string[];
  evolutionClock: string[];
  creatures: string[];
  hazards: string[];
  falls: string[];
  ambient: string[];
  streams: string;
  /** Reactions to the pilot, by sim time: what they carry is compared, never whether they happened. */
  lighthouses: Map<string, string>;
  evolved: Map<string, string>;
  crowdEvolutions: number;
  holdOne: string[];
  firstPower: string;
  unseededPops: number;
  unseededSeen: number;
  closePops: number;
  minPopGap: number;
  focus: number | null;
  /** The steering, and one digest of the whole sim per second. */
  inputs: InputState[];
  trace: string[];
}
type Pilot = "skim" | "lazy";
interface FlyOptions {
  portrait?: boolean;
  /** Fly these inputs again instead of steering. */
  replay?: InputState[];
  /** Seed of the page's Math.random. */
  ambient?: number;
  /** Extra page draws between steps, and reduced effects. */
  noisy?: boolean;
}
const AMBIENT = 101;

/** Everything a pilot could notice, in full precision. */
function digest(w: World, pf: PatrolFlight): string {
  let sum = 0;
  for (const d of w.drones) sum += d.x * 3 + d.y * 7 + d.jitterSeed;
  for (const p of w.pickups) sum += p.x * 11 + p.y * 13;
  for (const c of pf.current?.chargers ?? []) sum += c.x * 17 + c.y * 19;
  return [w.time.toFixed(3), w.score, w.kills, w.grazes, w.phase, pf.focusCount(), w.ship.x, w.ship.y, w.drones.length, w.assemblies.length, sum].join("|");
}

function fly(date: string, flight: boolean, pilot: Pilot, seconds: number, o: FlyOptions = {}): Sched {
  const r = daily(date, flight ? withFlight() : plain(), o.ambient ?? AMBIENT, fakeFx(), o.portrait);
  const w = r.w;
  const direct = mutatorForceAssemblyKind() !== null || mutatorMenagerieActive();
  const holdOne = mutatorPickupHoldOne();
  const s: Sched = {
    formation: [],
    pickups: [],
    flightDrops: [],
    beats: [],
    mines: [],
    lighthouseClock: [],
    evolutionClock: [],
    creatures: [],
    hazards: [],
    falls: [],
    ambient: [],
    streams: "",
    lighthouses: new Map(),
    evolved: new Map(),
    crowdEvolutions: 0,
    holdOne: [],
    firstPower: w.pickups[0]?.power ?? "",
    unseededPops: 0,
    unseededSeen: 0,
    closePops: 0,
    minPopGap: Infinity,
    focus: null,
    inputs: [],
    trace: [],
  };
  const seen = new WeakSet<object>();
  for (const m of w.mines) seen.add(m);
  const seenTele = new WeakSet<SpawnTelegraph>();
  const t4 = (): string => w.time.toFixed(4);
  const steps = o.replay?.length ?? Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps; i++) {
    w.ship.shieldIFrames = 1e9; // both pilots fly the whole span: only their steering differs
    const before = w.spawnTelegraphs.filter((t) => t.unseeded);
    for (const t of before) {
      if (!seenTele.has(t)) {
        seenTele.add(t);
        s.unseededSeen++;
      }
    }
    const input =
      o.replay?.[i] ??
      (pilot === "skim"
        ? autopilot({ world: w, chargers: r.pf.current?.chargers ?? [] }, 8, { skim: true })
        : moveInput(Math.sin(w.time * 0.37) - w.ship.x * 0.05, Math.cos(w.time * 0.23) - w.ship.y * 0.05, 5));
    if (!o.replay) s.inputs.push(input);
    const roster = new Set(w.drones);
    const evolutionTimer = w.assemblyTimer;
    const crowdTimer = w.crowdAssemblyTimer;
    const lighthouseTimer = w.lighthouseTimer;
    const ev: World["events"] = [];
    step(r, input, (w) => {
      ev.push(...w.events);
      // read before any later step can collect it: what, where and when at creation
      for (const e of r.pf.current?.events ?? []) {
        if (e.type !== "reliefDrop") continue;
        const orb = w.pickups.find((p) => p.x === e.x && p.y === e.y);
        s.flightDrops.push(`${t4()}:${orb?.power}:${e.x}:${e.y}`);
      }
    });
    r.pf.frame(FIXED_DT, true, false, o.noisy === true);
    if (o.noisy) for (let k = i % 3; k >= 0; k--) Math.random();
    for (const t of before) {
      if (w.spawnTelegraphs.includes(t)) continue;
      s.unseededPops++;
      for (const d of w.drones) {
        if (roster.has(d) || Math.hypot(d.x - t.x, d.y - t.y) > 0.8) continue;
        const gap = Math.hypot(d.x - w.ship.x, d.y - w.ship.y);
        s.minPopGap = Math.min(s.minPopGap, gap);
        if (gap < SHIP.radius + DRONE.radius * d.scale) s.closePops++;
      }
    }
    // the clocks jump up on each scheduled event, whether or not it could happen
    const beat = w.assemblyTimer > evolutionTimer + 1;
    if (beat) s.evolutionClock.push(`${t4()}:${w.assemblyTimer.toFixed(6)}`);
    if (w.lighthouseTimer > lighthouseTimer + 1) s.lighthouseClock.push(`${t4()}:${w.lighthouseTimer.toFixed(6)}`);
    // the crowd valve runs after the scheduled evolution and may fire on the same
    // tick: with both, the first of two creatures is the scheduled one, and a
    // single creature could be either's, so it is not compared
    const crowd = w.crowdAssemblyTimer > crowdTimer + 1;
    let scheduled = beat && (!crowd || ev.filter((e) => e.type === "assembly").length === 2);
    for (const e of ev) {
      if (e.type === "formation") s.formation.push(`${t4()}:${e.kind}`);
      else if (e.type === "pickupSpawn") (holdOne ? s.holdOne : s.pickups).push(holdOne ? e.power : `${t4()}:${e.power}:${e.x.toFixed(6)}:${e.y.toFixed(6)}`);
      else if (e.type === "lighthouseSpawn") s.lighthouses.set(t4(), w.lighthouses.find((l) => l.x === e.x && l.y === e.y)?.angle.toFixed(6) ?? "gone");
      else if (e.type === "assembly") {
        if (direct) s.creatures.push(`${t4()}:${e.kind}`);
        else if (scheduled) {
          s.evolved.set(t4(), e.kind);
          scheduled = false;
        } else s.crowdEvolutions++;
      } else if (e.type === "floodSurge" || e.type === "lightsOut" || e.type === "ringWarning") s.hazards.push(`${t4()}:${e.type}`);
      else if (e.type === "ambientSpawn") s.ambient.push(t4());
    }
    for (const m of w.mines) {
      if (seen.has(m)) continue;
      seen.add(m);
      s.mines.push(`${t4()}:${m.x.toFixed(6)}:${m.y.toFixed(6)}`);
    }
    for (const m of w.meteorTelegraphs) {
      if (seen.has(m)) continue;
      seen.add(m);
      s.falls.push(`${t4()}:${m.x.toFixed(6)}:${m.y.toFixed(6)}`);
    }
    if (i % 60 === 59 || i === steps - 1) s.trace.push(digest(w, r.pf));
  }
  s.beats = (r.pf.current?.director?.log ?? []).map((b) => `${b.at.toFixed(4)}:${b.what}:${b.x ?? ""}:${b.y ?? ""}`);
  s.streams = `${rand().toFixed(12)}|${scheduleRand().toFixed(12)}`;
  s.focus = r.pf.focusCount();
  return s;
}

/** The first difference, short enough to read. */
function firstDiff(a: string[] | string, b: string[] | string): string {
  if (typeof a === "string" || typeof b === "string") return `${a} / ${b}`;
  const i = Array.from({ length: Math.max(a.length, b.length) }, (_, k) => k).find((k) => a[k] !== b[k]);
  return i === undefined ? "same" : `#${i}: ${a[i]} / ${b[i]}`;
}

// one date per pool entry (first day it flies, overlays allowed), plus an
// ordinary pre-mutator day and Sunday pairs
setOverlayGate(() => true);
const dates: { date: string; ids: string[] }[] = [];
{
  const want = new Set(MUTATOR_POOL.map((m) => m.id));
  const seenCombo = new Set<string>();
  let sundays = 0;
  const d0 = Date.UTC(2026, 7, 10);
  for (let k = 0; k < 900 && (want.size > 0 || sundays < 2); k++) {
    const date = new Date(d0 + k * 86400000).toISOString().slice(0, 10);
    const ids = getMutatorsForDateStr(date).map((m) => m.id);
    const fresh = ids.some((id) => want.has(id));
    const pair = ids.length > 1 && sundays < 2 && !seenCombo.has(ids.join("+"));
    if (fresh || pair) {
      dates.push({ date, ids });
      seenCombo.add(ids.join("+"));
      if (ids.length > 1) sundays++;
      for (const id of ids) want.delete(id);
    }
  }
  dates.unshift({ date: "2026-07-01", ids: getMutatorsForDateStr("2026-07-01").map((m) => m.id) });
  if (!SHARD) check("schedule sweep: every pool entry is flown at least once", MUTATOR_POOL.every((m) => dates.some((d) => d.ids.includes(m.id))), MUTATOR_POOL.filter((m) => !dates.some((d) => d.ids.includes(m.id))).map((m) => m.id));
}

/** One script for every pilot of the day, on every day, with no exemption. */
const SCRIPT = ["formation", "pickups", "flightDrops", "beats", "mines", "lighthouseClock", "evolutionClock", "creatures", "hazards", "falls", "ambient", "streams"] as const;
interface SweepTotals {
  focusSeen: number;
  restricted: number;
  standardDrops: number;
  crowdDays: number;
  holdOneDays: number;
}
const totals: SweepTotals = { focusSeen: 0, restricted: 0, standardDrops: 0, crowdDays: 0, holdOneDays: 0 };

function sameScript(label: string, a: Sched, b: Sched): void {
  const off = SCRIPT.filter((c) => JSON.stringify(a[c]) !== JSON.stringify(b[c]));
  check(`script ${label}: two different pilots, ${LONG} s, every scheduled event and both seeded streams identical`, off.length === 0, off.map((c) => `${c} ${firstDiff(a[c], b[c])}`).join("; "));
  // reactions: a scheduled evolution forms, and a lighthouse finds room, only
  // when the pilot's field allows it. When it does for both, it is the same one.
  const clash = (x: Map<string, string>, y: Map<string, string>): string[] => [...x].filter(([t, v]) => y.has(t) && y.get(t) !== v).map(([t, v]) => `${t} ${v}/${y.get(t)}`);
  const evolved = clash(a.evolved, b.evolved);
  const beams = clash(a.lighthouses, b.lighthouses);
  check(`reactions ${label}: a scheduled evolution or lighthouse both pilots met has one kind and one angle`, evolved.length === 0 && beams.length === 0, [...evolved, ...beams].join("; "));
  const powers = new Set([...a.holdOne, ...b.holdOne]);
  check(`reactions ${label}: hold-one replacements only ever bring the day's one power`, powers.size <= 1, [...powers]);
}

function sweepDay({ date, ids }: { date: string; ids: string[] }): void {
  const label = `${date} [${ids.join("+") || "no mutator"}]`;
  const fa = fly(date, true, "skim", LONG);
  const fb = fly(date, true, "lazy", LONG);
  const sa = fly(date, false, "skim", LONG);
  const sb = fly(date, false, "lazy", LONG);
  sameScript(`${label} landscape`, fa, fb);
  const drift = SCRIPT.filter((c) => JSON.stringify(sa[c]) !== JSON.stringify(sb[c]));
  if (drift.length > 0) note(`${label}: switch off, ${drift.join(", ")} still differ between pilots (the old engine, unchanged)`);

  // the same steering again, on another page: other ambient randomness, extra
  // draws between steps, reduced effects; after three other flights
  const again = fly(date, true, "skim", LONG, { replay: fa.inputs, ambient: 909, noisy: true });
  check(`replay ${label} landscape: the same steering gives the same flight, second by second`, fa.trace.join() === again.trace.join(), firstDiff(fa.trace, again.trace));
  const pa = fly(date, true, "skim", LONG, { portrait: true });
  const pb = fly(date, true, "lazy", LONG, { portrait: true });
  sameScript(`${label} portrait`, pa, pb);
  const pAgain = fly(date, true, "skim", LONG, { portrait: true, replay: pa.inputs, ambient: 909, noisy: true });
  check(`replay ${label} portrait: the same steering gives the same flight, second by second`, pa.trace.join() === pAgain.trace.join(), firstDiff(pa.trace, pAgain.trace));

  // Monopower, Passage and hold-one days (and any day with its own power
  // rules): the flight places no power at all, so the drops are stock's
  setActiveMutators(getMutatorsForDateStr(date), date);
  const std = standardDropDay();
  const zero = mutatorAmbientRateScale() === 0;
  clearActiveMutators();
  if (!std) {
    check(`powers ${label}: a restricted-drop day gets no power from the flight, and stock's first orb`, fa.flightDrops.length === 0 && fb.flightDrops.length === 0 && fa.firstPower === sa.firstPower, { drops: fa.flightDrops.length + fb.flightDrops.length, first: [fa.firstPower, sa.firstPower] });
    totals.restricted++;
  } else if (fa.flightDrops.length > 0) totals.standardDrops++;
  if (zero) check(`zero ambient ${label}: the flight pops no drone of its own and adds no ambient`, fa.unseededSeen === 0 && fb.unseededSeen === 0 && JSON.stringify(fb.ambient) === JSON.stringify(sb.ambient), { seen: fa.unseededSeen + fb.unseededSeen, ambient: [fb.ambient.length, sb.ambient.length] });
  const pops = [fa, fb, pa, pb];
  check(`pops ${label}: no flight drone pops on the pilot (lethal first frame)`, pops.every((f) => f.closePops === 0), { close: pops.map((f) => f.closePops), min: Math.min(...pops.map((f) => f.minPopGap)) });
  check(`focus count ${label}: a number with the flight, null without`, typeof fa.focus === "number" && typeof fb.focus === "number" && sa.focus === null && sb.focus === null);
  if ((fa.focus ?? 0) > 0) totals.focusSeen++;
  if (fa.crowdEvolutions !== fb.crowdEvolutions) totals.crowdDays++;
  if (fa.holdOne.length > 0) totals.holdOneDays++;

  // a real autopilot flight, free to die, within the server's ceiling
  const f = daily(date, withFlight(), 77);
  for (let i = 0; i < Math.round(LONG / FIXED_DT) && f.w.phase === "playing"; i++) {
    step(f, autopilot({ world: f.w, chargers: f.pf.current!.chargers }, 8, { skim: true }));
  }
  if (f.w.time >= 3) {
    const names = ids.map((id) => MUTATOR_POOL.find((m) => m.id === id)!.name);
    const v = validateRun({ score: Math.round(f.w.score), timeSurvived: f.w.time, kills: f.w.kills, maxMultiplier: f.w.maxMultiplier, mode: "desktop", gameMode: "classic", mutatorNames: names });
    check(`ceiling ${label}: an autopilot flight passes validateRun`, v === null, v);
  }
}

const RESULT = "@@sweep ";
if (SHARD) {
  dates.forEach((d, i) => {
    if (i % SHARD[1] === SHARD[0]) sweepDay(d);
  });
  // leave only once the parent has it all: it may be busy flying, and an exit now would drop what it has not read
  await new Promise<void>((sent) => process.stdout.write(`${RESULT}${JSON.stringify({ passes, failures, totals })}\n`, () => sent()));
  process.exit(0);
}
const t0 = Date.now();
const JOBS = Math.max(1, Number(process.env.ORION_PF_JOBS) || Math.min(6, Math.floor(os.cpus().length / 2)));
const shards = Array.from({ length: JOBS }, (_, k) =>
  new Promise<{ out: string; code: number | null }>((done) => {
    const child = spawn(process.execPath, [...process.execArgv, process.argv[1]], { env: { ...process.env, ORION_PF_SHARD: `${k}/${JOBS}` }, stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (b) => (out += b));
    child.on("close", (code) => done({ out, code }));
  }),
);
check("pops: the clearance a shared pop keeps is wider than contact", SHARED_POP_CLEARANCE > SHIP.radius + DRONE.radius);

// ---------------------------------------------------------------- the flight's own randomness
{
  const seedless = Math.random;
  const day = "2026-12-22";
  const run = (date: string, ambient: number): string => fly(date, true, "lazy", 45, { ambient }).trace.join();
  const first = run(day, 1);
  const other = run("2026-12-24", 2);
  check("randomness: the same day flies the same again after another day was flown", run(day, 3) === first && other !== first);

  // the page's Math.random is neither replaced nor drawn by the flight
  let draws = 0;
  const r = daily(day, withFlight(), 5);
  const page = (): number => (draws++, 0.25);
  Math.random = page;
  const flight = new PatrolFlight(r.fx.fx);
  const on = flight.launch(r.w, launchOf({ patrolDate: day }));
  let kept = true;
  for (let i = 0; i < Math.round(60 / FIXED_DT); i++) {
    r.w.ship.shieldIFrames = 1e9;
    flight.tick(r.w, moveInput(Math.cos(r.w.time), Math.sin(r.w.time * 0.7), 8), FIXED_DT);
    r.w.events.length = 0;
    flight.drain();
    kept &&= Math.random === page;
  }
  check("randomness: 60 s of flight never replaces or draws the page's Math.random", on && kept && draws === 0, draws);

  // an exception inside a step puts the page's source back
  let threw = false;
  const events = r.w.events;
  Object.defineProperty(r.w, "events", { configurable: true, get: () => { throw new Error("mid-step"); } });
  try {
    flight.tick(r.w, moveInput(1, 0), FIXED_DT);
  } catch {
    threw = true;
  }
  Object.defineProperty(r.w, "events", { configurable: true, writable: true, value: events });
  check("randomness: a step that throws still hands the source back", threw && simRand() === 0.25 && draws === 1, draws);
  const off = daily(day, plain(), 5);
  draws = 0;
  Math.random = page;
  for (let i = 0; i < 600; i++) step(off, moveInput(1, 0));
  check("randomness: with the switch off the engine still draws the page's own, as before", draws > 0 && !off.w.flightCourse);
  Math.random = seedless;
}

// ---------------------------------------------------------------- the opening is never empty
//
// Dec 27, 2026: on a day whose only drones are its formations, the flight held
// and slowed the formation clock, and the field stayed without a drone for 40 s
// or more. Every day is flown on both fields. In view = inside the field's box.
{
  const FIRST_BY = { formationsOnly: 8, flood: 11, other: 3 };
  const EMPTY_MAX = 10;
  const SCHEDULE_FROM = "2026-12-27";
  const SCHEDULE_DAYS = 80;
  type Kind = keyof typeof FIRST_BY;
  // read off the pool's own numbers, not the helper under test: a wrong helper must not move a day to another bound
  const kindOf = (): Kind =>
    mutatorFloodSurgeActive() ? "flood" : mutatorAmbientRateScale() === 0 && mutatorForceAssemblyKind() === null && !mutatorMenagerieActive() ? "formationsOnly" : "other";
  const inView = (w: World, p: { x: number; y: number }): boolean => Math.abs(p.x) < w.viewW / 2 && Math.abs(p.y) < w.viewH / 2;
  const pilots: Record<string, (w: World) => InputState> = {
    still: () => moveInput(0, 0),
    drifting: (w) => moveInput(Math.sin(w.time * 0.37) - w.ship.x * 0.05, Math.cos(w.time * 0.23) - w.ship.y * 0.05, 5),
    "in a corner": () => moveInput(1, 1, 8),
  };
  interface Opening {
    kind: Kind;
    first: number;
    empty: number;
    /** Formation times in the first minute. */
    formations: number[];
  }
  const open = (date: string, portrait: boolean, pilot: string, flight = true): Opening => {
    const r = daily(date, flight ? withFlight() : plain(), AMBIENT, fakeFx(), portrait);
    const o: Opening = { kind: kindOf(), first: Infinity, empty: 0, formations: [] };
    let gap = 0;
    for (let i = 0; i < Math.round(60 / FIXED_DT); i++) {
      r.w.ship.shieldIFrames = 1e9;
      step(r, pilots[pilot](r.w), (w) => {
        for (const e of w.events) if (e.type === "formation") o.formations.push(w.time);
      });
      const drone = r.w.drones.some((d) => d.alive && !d.allied && inView(r.w, d));
      if (drone && o.first === Infinity) o.first = r.w.time;
      gap = drone || (r.pf.current?.chargers ?? []).some((c) => inView(r.w, c)) ? 0 : gap + FIXED_DT;
      o.empty = Math.max(o.empty, gap);
    }
    return o;
  };

  // every real date of the schedule from Dec 27, as flown with the overlay
  // entries off and on, then one day per pool entry
  const from = Date.parse(SCHEDULE_FROM);
  const real = Array.from({ length: SCHEDULE_DAYS }, (_, k) => new Date(from + k * 86400000).toISOString().slice(0, 10));
  const flown: { date: string; overlay: boolean }[] = [];
  for (const date of real) {
    setOverlayGate(() => false);
    const legacy = getMutatorsForDateStr(date).map((m) => m.id).join();
    flown.push({ date, overlay: false });
    setOverlayGate(() => true);
    if (getMutatorsForDateStr(date).map((m) => m.id).join() !== legacy) flown.push({ date, overlay: true });
  }
  for (const d of dates) if (!real.includes(d.date)) flown.push({ date: d.date, overlay: true });
  const late: string[] = [];
  const empty: string[] = [];
  const slow: string[] = [];
  const worst: Record<Kind, { first: number; empty: number; days: number }> = {
    formationsOnly: { first: 0, empty: 0, days: 0 },
    flood: { first: 0, empty: 0, days: 0 },
    other: { first: 0, empty: 0, days: 0 },
  };
  for (const { date, overlay } of flown) {
    setOverlayGate(() => overlay);
    const label = `${date} [${getMutatorsForDateStr(date).map((m) => m.id).join("+")}]`;
    let kind: Kind = "other";
    for (const portrait of [false, true]) {
      const at = portrait ? "portrait" : "landscape";
      for (const pilot of ["still", "drifting"]) {
        const o = open(date, portrait, pilot);
        kind = o.kind;
        const w = worst[kind];
        w.first = Math.max(w.first, o.first);
        w.empty = Math.max(w.empty, o.empty);
        if (o.first > FIRST_BY[kind]) late.push(`${label} ${at}, ${pilot}: ${o.first.toFixed(1)} s`);
        if (o.empty > Math.max(EMPTY_MAX, FIRST_BY[kind])) empty.push(`${label} ${at}, ${pilot}: ${o.empty.toFixed(1)} s`);
      }
      if (kind !== "formationsOnly") continue;
      // the first formation at the day's own time, then near its own pace (RHYTHM.ownFormationCurve: at most 3 fewer before the first relief)
      const on = open(date, portrait, "in a corner");
      const off = open(date, portrait, "in a corner", false);
      if (on.first > FIRST_BY[kind]) late.push(`${label} ${at}, in a corner: ${on.first.toFixed(1)} s`);
      const before = (o: Opening): number => o.formations.filter((t) => t < RHYTHM.lullFrom).length;
      if (Math.abs(on.formations[0] - off.formations[0]) > 1e-6 || before(on) < before(off) - 3) slow.push(`${label} ${at}: first ${on.formations[0]?.toFixed(1)} / ${off.formations[0].toFixed(1)} s, ${before(on)} / ${before(off)} by ${RHYTHM.lullFrom} s`);
    }
    worst[kind].days++;
  }
  setOverlayGate(() => true);
  const some = (l: string[]): string => `${l.length}: ${l.slice(0, 4).join("; ")}`;
  check(`opening: a drone is in view by ${FIRST_BY.formationsOnly} s on a formation-only day, ${FIRST_BY.flood} s on a Flood day, ${FIRST_BY.other} s on any other (${flown.length} days from the schedule and the pool, both fields)`, late.length === 0, some(late));
  check(`opening: the first minute never has ${EMPTY_MAX} s in a row with no enemy in view (Flood: ${FIRST_BY.flood} s)`, empty.length === 0, some(empty));
  check("opening: a formation-only day gets its first formation at its own time, then at most 3 fewer than with the switch off before the first relief", slow.length === 0 && worst.formationsOnly.days >= 5, some(slow));
  for (const [k, w] of Object.entries(worst)) note(`opening, ${k}: ${w.days} days, first drone by ${w.first.toFixed(1)} s, longest empty stretch ${w.empty.toFixed(1)} s`);

  // the rule names days by what they fly, never by id or date
  const only = MUTATOR_POOL.filter((m) => {
    setActiveMutators([m], "2026-12-31");
    return mutatorFormationsOnly();
  }).map((m) => m.id);
  const pick = (id: string): (typeof MUTATOR_POOL)[number] => MUTATOR_POOL.find((m) => m.id === id)!;
  const pair = (a: string, b: string): boolean => {
    setActiveMutators([pick(a), pick(b)], "2026-12-31");
    return mutatorFormationsOnly();
  };
  check("opening: formation-only days are GREAT WALL and YEAR OF THE SERPENT, also with BLACKOUT, never beside a creature day", only.join() === "great-wall,year-of-the-serpent" && pair("blackout", "great-wall") && !pair("year-of-the-serpent", "demolition-day") && !pair("great-wall", "menagerie"), only);

  // the first train, met by a pilot held anywhere, beside a wall and in a corner too
  const bad: string[] = [];
  let met = 0;
  for (const date of ["2026-12-27", "2027-02-09", "2027-02-12"]) {
    for (const portrait of [false, true]) {
      for (const [fx, fy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
        const r = daily(date, withFlight(), AMBIENT, fakeFx(), portrait);
        const w = r.w;
        const label = `${date} ${portrait ? "portrait" : "landscape"} ${fx},${fy}`;
        const at = [fx * (w.viewW / 2 - 0.42), fy * (w.viewH / 2 - 0.42)];
        let head: World["drones"][number] | undefined;
        let heading = 0;
        let seenAt = Infinity;
        for (let i = 0; i < Math.round(9 / FIXED_DT) && seenAt === Infinity; i++) {
          [w.ship.x, w.ship.y] = at;
          w.ship.vx = w.ship.vy = 0;
          w.ship.shieldIFrames = 1e9;
          step(r, moveInput(0, 0));
          if (!head && w.drones.length > 0) {
            head = w.drones[0];
            met++;
            heading = Math.atan2(head.scriptDirY!, head.scriptDirX!);
            if (w.drones.some((d) => inView(w, d))) bad.push(`${label}: pops up inside the view`);
            const gap = Math.min(...w.drones.map((d) => Math.hypot(d.x - w.ship.x, d.y - w.ship.y)));
            if (gap < OPENING.telegraphMinDistance - 1e-6) bad.push(`${label}: starts ${gap.toFixed(1)} from the pilot`);
          }
          if (!head) continue;
          if (inView(w, head)) seenAt = w.time;
          else if (Math.abs(Math.atan2(head.scriptDirY!, head.scriptDirX!) - heading) > 1e-9) bad.push(`${label}: turns before it is in view`);
        }
        if (seenAt > FIRST_BY.formationsOnly) bad.push(`${label}: in view at ${seenAt.toFixed(1)} s`);
        const drawn = head ? Math.atan2(head.scriptDirY!, head.scriptDirX!) : 0;
        for (let i = 0; i < 60; i++) step(r, moveInput(0, 0));
        if (head && head.alive && head.scriptMode && Math.abs(Math.atan2(head.scriptDirY!, head.scriptDirX!) - drawn) < 1e-9) bad.push(`${label}: never wanders`);
      }
    }
  }
  check(`opening: the first train starts outside the view, flies straight in, in view by ${FIRST_BY.formationsOnly} s, is never set down within ${OPENING.telegraphMinDistance} of the pilot, then wanders (54 stands)`, bad.length === 0 && met === 54, some(bad));
  clearActiveMutators();
}

// ---------------------------------------------------------------- bonus drops: same power, spot and time for everyone
{
  // both relief orders, and both opening powers' follow-ups, among these days
  const days = ["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-26", "2026-12-28"].filter((d) => {
    setActiveMutators(getMutatorsForDateStr(d), d);
    return standardDropDay();
  });
  const kinds = new Set<string>();
  const bad: string[] = [];
  let taken = 0;
  let compared = 0;
  for (const date of days) {
    for (const portrait of [false, true]) {
      // where the ship is held and what it has banked, then one that sits on each drop
      const pilots: { shield: boolean; at: (w: World) => [number, number] }[] = [
        { shield: false, at: () => [0, 0] },
        { shield: true, at: () => [0, 0] },
        { shield: true, at: (w) => [w.viewW / 2 - 0.6, w.viewH / 2 - 0.6] },
        { shield: false, at: (w) => [-w.viewW / 2 + 0.6, 0] },
      ];
      let shared: string | null = null;
      let spots: { x: number; y: number }[] = [];
      for (let k = 0; k <= pilots.length; k++) {
        const r = daily(date, withFlight(), AMBIENT, fakeFx(), portrait);
        const w = r.w;
        const drops: string[] = [];
        const mine: { x: number; y: number }[] = [];
        let droppedAt = -99;
        for (let i = 0; i < Math.round(80 / FIXED_DT); i++) {
          const pilot = pilots[k];
          // the last pilot waits on the next spot, and stays a moment once it has dropped
          const spot = w.time - droppedAt < 0.2 ? spots[drops.length - 1] : spots[drops.length];
          const at = pilot ? pilot.at(w) : [spot?.x ?? 0, spot?.y ?? 0];
          [w.ship.x, w.ship.y] = at;
          w.ship.vx = w.ship.vy = 0;
          w.ship.shieldIFrames = 1e9;
          w.powers.shieldActive = pilot?.shield ?? true;
          step(r, moveInput(0, 0), (w) => {
            for (const e of r.pf.current!.events) {
              if (e.type !== "reliefDrop") continue;
              const orb = w.pickups.find((p) => p.x === e.x && p.y === e.y)!;
              drops.push(`${w.time.toFixed(4)}:${orb.power}:${e.x}:${e.y}`);
              mine.push({ x: e.x, y: e.y });
              droppedAt = w.time;
              kinds.add(orb.power);
              const inset = PICKUPS.edgeInset;
              if (Math.abs(e.x) > w.viewW / 2 - inset || Math.abs(e.y) > w.viewH / 2 - inset) bad.push(`${date}: ${e.x},${e.y} outside the field`);
              if (orb.vx || orb.vy) bad.push(`${date}: drifts`);
            }
            if (!pilot) taken += w.events.filter((e) => e.type === "pickup" && mine.some((m) => m.x === e.x && m.y === e.y)).length;
          });
        }
        const got = drops.join(" ");
        if (shared === null) {
          shared = got;
          spots = mine;
          if (drops.map((d) => Number(d.split(":")[0]).toFixed(1)).join() !== "22.6,42.0,79.0") bad.push(`${date}: times ${got}`);
        } else if (got !== shared) bad.push(`${date} ${portrait ? "portrait" : "landscape"} pilot ${k}: ${got} / ${shared}`);
        compared += drops.length;
      }
    }
  }
  check("bonus drops: one power, spot and time for every shield and position, at 22.6, 42 and 79 s, inside the walls", bad.length === 0 && days.length >= 3 && compared === days.length * 2 * 5 * 3, bad.slice(0, 3).join("; ") || { days: days.length, compared });
  check("bonus drops: a pilot already on the spot collects it, and the drop is the same", taken === days.length * 2 * 3, taken);
  check("bonus drops: shield and shockwave both turn up across days", kinds.has("shield") && kinds.has("shockwave"), [...kinds]);
}

// ---------------------------------------------------------------- THE LIGHTHOUSE: a full field spends the same draws
{
  const date = "2026-12-25";
  const trial = (rules: RunRules, clear: boolean, portrait: boolean, over: Partial<FlightLaunch> = {}): { next: string; flown: boolean } => {
    const { w } = daily(date, rules, 94, fakeFx(), portrait, over);
    const spawn = (): void => {
      w.lighthouseTimer = FIXED_DT;
      updateLighthouses(w, FIXED_DT);
    };
    for (let i = 0; i < LIGHTHOUSE.maxActive; i++) spawn();
    if (clear) killLighthouse(w, w.lighthouses[0]);
    spawn(); // full: skipped. One down: lands.
    const drops: string[] = [];
    for (let i = 0; i < 3; i++) {
      w.events.length = 0;
      w.pickupTimer = FIXED_DT;
      updatePickups(w, FIXED_DT);
      for (const e of w.events) if (e.type === "pickupSpawn") drops.push(`${e.power}:${e.x}:${e.y}:${w.pickupTimer}`);
    }
    spawn();
    return { next: [...drops, w.lighthouseTimer, rand(), scheduleRand()].join("|"), flown: w.flightCourse === true };
  };
  for (const portrait of [false, true]) {
    const at = portrait ? "portrait" : "landscape";
    const on = [trial(withFlight(), false, portrait), trial(withFlight(), true, portrait)];
    check(`lighthouse ${at}: full or one destroyed, the flight's next powers, interval and both streams are the same`, on[0].next === on[1].next && on.every((r) => r.flown), on);
    for (const [name, rules, over] of [
      ["switch off", plain(), {}],
      ["an archive day on a flight row", withFlight(), { archive: true }],
    ] as [string, RunRules, Partial<FlightLaunch>][]) {
      const off = [trial(rules, false, portrait, over), trial(rules, true, portrait, over)];
      check(`lighthouse ${at}: ${name} keeps the old skip (no draw), and never flies the course`, off[0].next !== off[1].next && off.every((r) => !r.flown));
    }
  }
}

// ---------------------------------------------------------------- a full field (the drone cap) spends the same draws
{
  const kinds = new Set<string>();
  /** 60 late formations, each met with `have` drones already on the field: the streams after them all, and after each. */
  const each: { kind: string; made: number; next: string }[] = [];
  const trial = (rules: RunRules, have: number): string => {
    const { w } = daily("2026-12-22", rules, 11);
    const filler = w.drones[0];
    each.length = 0;
    for (let i = 0; i < 60; i++) {
      w.time = 240;
      w.drones = Array.from({ length: have }, () => filler);
      w.formationTimer = w.nextFormationDelay;
      updateSpawner(w, FIXED_DT);
      for (const e of w.events) {
        if (e.type !== "formation") continue;
        kinds.add(e.kind);
        each.push({ kind: e.kind, made: w.drones.length - have, next: `${rand()}|${scheduleRand()}` });
      }
      w.events.length = 0;
    }
    return `${rand()}|${scheduleRand()}`;
  };
  const flight = [trial(withFlight(), 1), trial(withFlight(), SPAWNER.maxDrones)];
  const off = [trial(plain(), 1), trial(plain(), SPAWNER.maxDrones)];
  check("full field: 60 late formations leave both seeded streams where an empty field does", flight[0] === flight[1] && ["wall", "serpent", "swarm", "pincer", "megawall"].every((k) => kinds.has(k)), { flight, kinds: [...kinds] });
  // a nearly full field: the head or the first few land, the rest is cut
  trial(withFlight(), 1);
  const open = [...each];
  for (const have of [545, 549, 550]) {
    trial(withFlight(), have);
    for (const kind of ["serpent", "swarm"]) {
      const at = each.map((e, i) => ({ ...e, i })).filter((e) => e.kind === kind);
      const wrong = at.filter((e) => e.next !== open[e.i].next || e.kind !== open[e.i].kind);
      check(`full field: a ${kind} met with ${have} drones lands ${550 - have} and leaves both streams where an open field does`, SPAWNER.maxDrones === 550 && at.length > 0 && at.every((e) => e.made === 550 - have) && wrong.length === 0, { met: at.length, made: at.map((e) => e.made), wrong: wrong.length });
    }
  }
  check("full field: with the switch off the old cut stays (it skips draws)", off[0] !== off[1] && off[0] === flight[0]);
}

// ---------------------------------------------------------------- FOCUS on the production path
{
  const date = "2026-12-22";
  const twin = (): ReturnType<typeof daily> => daily(date, withFlight(), 33);
  const n = twin();
  const f = twin();
  const go = moveInput(1, 0.2, 8);
  for (let i = 0; i < Math.round(25 / FIXED_DT); i++) {
    for (const r of [n, f]) {
      r.w.ship.shieldIFrames = 1e9;
      step(r, moveInput(Math.sin(r.w.time), Math.cos(r.w.time * 0.7), 8));
    }
  }
  const lf = f.pf.current!;
  lf.focus.phase = "active";
  lf.focus.elapsed = FOCUS.easeIn + 0.01;
  lf.focus.activations += 1;
  check("focus: hostiles at the FOCUS scale (25%)", Math.abs(lf.hostileScale - 0.25) < 1e-9 && Math.abs(hostileScale(lf.focus) - 0.25) < 1e-9, lf.hostileScale);
  const free = (r: ReturnType<typeof daily>) => r.w.drones.filter((d) => d.alive && !d.assembly && !d.allied);
  const startN = free(n).map((d) => ({ d, x: d.x, y: d.y }));
  const startF = free(f).map((d) => ({ d, x: d.x, y: d.y }));
  const ship0 = { n: n.w.ship.x, f: f.w.ship.x };
  for (let i = 0; i < 12; i++) {
    for (const r of [n, f]) {
      r.w.ship.shieldIFrames = 1e9;
      step(r, go);
    }
    lf.focus.elapsed = Math.min(lf.focus.elapsed, FOCUS.easeIn + 0.01); // hold full depth
  }
  const moved = (s: { d: { x: number; y: number; alive: boolean }; x: number; y: number }[]) => s.filter((p) => p.d.alive).reduce((a, p) => a + Math.hypot(p.d.x - p.x, p.d.y - p.y), 0);
  const ratio = moved(startF) / Math.max(1e-9, moved(startN));
  check("focus: hostile travel over 12 steps is about a quarter of the twin flight's", startN.length > 0 && ratio > 0.15 && ratio < 0.4, ratio.toFixed(3));
  check("focus: the pilot keeps full speed and steering", Math.abs(f.w.ship.x - ship0.f - (n.w.ship.x - ship0.n)) < 1e-6, [f.w.ship.x - ship0.f, n.w.ship.x - ship0.n]);
  check("focus: the score and survival clock run at full speed", f.w.time === n.w.time);

  // duck: on through FOCUS, back on pause, on leaving, on a new launch
  f.fx.ducks.length = 0;
  f.pf.frame(1 / 60, true, false, false);
  const inFocus = f.fx.ducks.at(-1);
  f.pf.frame(1 / 60, true, true, false);
  const paused = f.fx.ducks.at(-1);
  f.pf.frame(1 / 60, true, false, true);
  const reduced = f.fx.ducks.at(-1);
  f.pf.frame(1 / 60, false, false, false);
  const left = f.fx.ducks.at(-1);
  check("duck: music dips during FOCUS, back to full on pause and on leaving the flight", inFocus === FOCUS_MUSIC_DUCK && paused === 1 && reduced === FOCUS_MUSIC_DUCK && left === 1, [inFocus, paused, reduced, left]);
  const fresh = daily(date, withFlight(), 34, f.fx);
  check("duck: a new launch starts at full music", f.fx.ducks.at(-1) === 1 && fresh.pf.focusCount() === 0);
  const overlayOff = f.pf.overlay(1, 0);
  check("overlay: nothing drawn once the flight is left (menu, result, another run)", overlayOff === null);
  f.pf.frame(1 / 60, true, false, false);
  check("overlay: drawn while the flight plays", f.pf.overlay(1, 0) !== null);
  check("focus count: counts activations (this flight opened one)", f.pf.focusCount() === lf.focus.activations && lf.focus.activations >= 1);
  // a hidden tab: the real page's visibility handler, pause and music are flown
  // in scripts/test-patrol-flight-page.ts
}

// ---------------------------------------------------------------- slowed detail
{
  check("slowed detail: crowd factor 0 alone, rising to 1 in a crowd (the wake and halo thin with it)", slowedCrowd(0) === 0 && slowedCrowd(FOCUS_CROWD.from) === 0 && slowedCrowd(4) > 0 && slowedCrowd(4) < 1 && slowedCrowd(FOCUS_CROWD.full) === 1 && slowedCrowd(99) === 1);
  check("slowed detail: the wake is short (under a drone length)", FOCUS_CROWD.wake < 2 * DRONE.radius + 0.1, FOCUS_CROWD.wake);
}

// ---------------------------------------------------------------- the server's ceiling
{
  const src = fs.readFileSync(path.join(ROOT, "server/validate.mjs"), "utf8");
  const maxScale = Number(src.match(/const MAX_KILL_SCALE = (\d+(?:\.\d+)?)/)?.[1]);
  check("ceiling: a Daily charger kill pays at most the validator's MAX_KILL_SCALE", SHARED_CHARGER_KILL_SCALE <= maxScale, `${SHARED_CHARGER_KILL_SCALE} vs ${maxScale}`);

  // a real flight that rams a charger every 2 s at the top multiplier for 3 min
  const r = daily("2026-12-22", withFlight(), 55);
  const w = r.w;
  const l = r.pf.current!;
  let rams: number;
  for (let i = 0; i < Math.round(180 / FIXED_DT) && w.phase === "playing"; i++) {
    if (i % 120 === 0) {
      w.powers.starshellTimer = Math.max(w.powers.starshellTimer, 2.5);
      const c = spawnCharger(l.chargers, w, { angle: (i / 120) % 6.28, dashes: 1, warn: 0 }, l.chargerStats);
      c.phase = "aim";
      c.x = w.ship.x + 0.3;
      c.y = w.ship.y;
    }
    step(r, autopilot({ world: w, chargers: l.chargers }, 8, { skim: true }));
  }
  rams = l.chargerStats.destroyed;
  const names = getMutatorsForDateStr("2026-12-22").map((m) => m.name);
  const verdict = validateRun({ score: Math.round(w.score), timeSurvived: w.time, kills: w.kills, maxMultiplier: w.maxMultiplier, mode: "desktop", gameMode: "classic", mutatorNames: names });
  check("ceiling: a charger-ramming flight passes validateRun", verdict === null && rams > 10, { verdict, rams, score: w.score, kills: w.kills, time: w.time.toFixed(1) });

  // real autopilot flights on every swept day pass it too: see sweepDay
}

// ---------------------------------------------------------------- shipping wiring (main.ts)
{
  const main = fs.readFileSync(path.join(ROOT, "src/main.ts"), "utf8");
  check("wiring: main.ts never calls the bare engine tick (every step goes through the controller)", !/(^|[^.\w])tick\(world/m.test(main) && /patrolFlight\.tick\(world, input\.sample\(\), FIXED_DT\)/.test(main) && !/import \{[^}]*\btick\b[^}]*\} from "\.\/gameState"/.test(main));
  check("wiring: the launch decides once in startRun from the pinned rules", /patrolFlight\.launch\(world, \{\s*rules,/.test(main));
  check("wiring: the result keeps the Focus count", /focus: patrolFlight\.focusCount\(\)/.test(main));
  const api = fs.readFileSync(path.join(ROOT, "src/api.ts"), "utf8");
  check("payload: the API client never mentions Focus (display only, never sent)", !/focus/i.test(api));
  const shipped = ["src/patrolFlight.ts", "src/flightLab/flightLayer.ts", "src/flightLab/director.ts", "src/flightLab/charger.ts", "src/flightLab/focus.ts", "src/flightLab/focusCue.ts", "src/flightLab/labView.ts", "src/flightLab/labAudio.ts"];
  const leaks = shipped.filter((p) => /localStorage|orion\.flightlab|LAB_DAILY_KEY|labMusic|rivalry|\.mp3/.test(fs.readFileSync(path.join(ROOT, p), "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "")));
  check("shipping: the flight modules carry no storage keys, lab music, rivalry or page", leaks.length === 0, leaks.join(", "));
}

clearActiveMutators();

// ---------------------------------------------------------------- the sweep's results
for (const { out, code } of await Promise.all(shards)) {
  const lines = out.trimEnd().split("\n");
  const last = lines.at(-1)?.startsWith(RESULT) ? JSON.parse(lines.pop()!.slice(RESULT.length)) : null;
  console.log(lines.join("\n"));
  check("schedule sweep: this part ran to its end", code === 0 && last !== null, code);
  if (!last) continue;
  passes += last.passes;
  failures += last.failures;
  for (const k of Object.keys(totals) as (keyof SweepTotals)[]) totals[k] += last.totals[k];
}
note(`schedule sweep: ${dates.length} days x 9 flights x ${LONG} s in ${((Date.now() - t0) / 1000).toFixed(0)} s (${JOBS} processes)`);
note(`reactions to the pilot, left out of the script: crowd-pressure evolutions differ on ${totals.crowdDays} days, hold-one replacements on ${totals.holdOneDays} days, and where a lighthouse stands (the far side from the ship)`);
check("schedule sweep: the skimming pilot opened FOCUS on some days", totals.focusSeen > 0, totals.focusSeen);
check("schedule sweep: restricted-drop days were flown, and standard days do get the flight's drops", totals.restricted > 0 && totals.standardDrops > 0, totals);

console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
console.log("All patrol-flight checks passed.");
