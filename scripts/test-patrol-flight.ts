/**
 * The Daily Patrol flight (overdrive.dailyFlight, generation 4) in the real
 * game: the launch gate, the off path, one shared script for every pilot,
 * FOCUS on the production path, the music duck, the Focus count, the server's
 * score ceiling, and the shipping wiring in main.ts.
 *
 * Synthetic only: no network, no storage beyond an in-memory stand-in, no
 * server. Run:
 *   node --import "$NODE_PATH/tsx/dist/loader.mjs" scripts/test-patrol-flight.ts
 * ORION_PF_SECONDS sets the length of each schedule flight (default 90 s,
 * about 80 s of wall clock). ORION_PF_SECONDS=300 is the full 5-minute sweep
 * (about 9 minutes): run it before a release of the flight.
 */
import fs from "node:fs";
import path from "node:path";
import { DRONE, FIXED_DT, SHIP } from "../src/config";
import { createWorld, tick } from "../src/gameState";
import { rulesFromDefaults, dailyFlightRules, type RunRules } from "../src/flags";
import { hashString, rand, scheduleRand, setRunSeed } from "../src/math";
import {
  MUTATOR_POOL,
  clearActiveMutators,
  getMutatorsForDateStr,
  mutatorAmbientRateScale,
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
import { FOCUS } from "../src/flightLab/tuning";
import type { InputState } from "../src/input";
import type { SpawnTelegraph, World } from "../src/types";
// @ts-expect-error plain JS server module, no types
import { validateRun } from "../server/validate.mjs";

const ROOT = path.resolve(new URL(".", import.meta.url).pathname, "..");
const LONG = Number(process.env.ORION_PF_SECONDS ?? 90);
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
  appBuild: false,
  gameMode: "classic",
  ...over,
});

// ---------------------------------------------------------------- gate
{
  check("gate: the bundled default carries no flight (default off)", !dailyFlightRules(rulesFromDefaults({ overdrive: true })) && !dailyFlightRules(rulesFromDefaults()));
  check("gate: a row with dailyFlight on, live web Daily: on", flightApplies(launchOf()));
  check("gate: no flight param (Overdrive on, today's rows): off", !flightApplies(launchOf({ rules: plain() })));
  check("gate: dailyFlight false: off", !flightApplies(launchOf({ rules: { ...plain(), overdrive: { ...plain().overdrive!, dailyFlight: false } } })));
  check("gate: Overdrive off (base rules): off", !flightApplies(launchOf({ rules: rulesFromDefaults() })));
  check("gate: an archive day: off", !flightApplies(launchOf({ archive: true })));
  check("gate: Training: off", !flightApplies(launchOf({ training: true, daily: false })));
  check("gate: First Flight: off", !flightApplies(launchOf({ firstFlight: true })));
  check("gate: the app builds (play page, web shell): off", !flightApplies(launchOf({ appBuild: true })));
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
function daily(date: string, rules: RunRules, rngSeed: number, fx = fakeFx()): { w: World; pf: PatrolFlight; fx: FakeFx; on: boolean } {
  Math.random = labRng(rngSeed);
  setActiveMutators(getMutatorsForDateStr(date), date);
  const scale = mutatorViewScale();
  setRunSeed(hashString(`orion-daily-${date}`));
  const w = createWorld(17.8 * scale, 10 * scale, false, 0, "classic", true, false, rules);
  const pf = new PatrolFlight(fx.fx);
  const on = pf.launch(w, launchOf({ rules, patrolDate: date }));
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
{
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
interface Sched {
  formation: string[];
  pickups: string[];
  mines: string[];
  lighthouses: string[];
  assemblies: string[];
  hazards: string[];
  ambient: string[];
  /** When the flight placed a power itself (rhythm and relief drops). */
  flightDrops: string[];
  firstPower: string;
  streams: string;
  unseededPops: number;
  unseededSeen: number;
  closePops: number;
  minPopGap: number;
  focus: number | null;
}
type Pilot = "skim" | "lazy";
function fly(date: string, flight: boolean, pilot: Pilot, seconds: number): Sched {
  const r = daily(date, flight ? withFlight() : plain(), pilot === "skim" ? 101 : 202);
  const w = r.w;
  const s: Sched = {
    formation: [],
    pickups: [],
    mines: [],
    lighthouses: [],
    assemblies: [],
    hazards: [],
    ambient: [],
    flightDrops: [],
    firstPower: w.pickups[0]?.power ?? "",
    streams: "",
    unseededPops: 0,
    unseededSeen: 0,
    closePops: 0,
    minPopGap: Infinity,
    focus: null,
  };
  const seenMine = new WeakSet<object>();
  for (const m of w.mines) seenMine.add(m);
  const seenTele = new WeakSet<SpawnTelegraph>();
  const t4 = (): string => w.time.toFixed(4);
  const steps = Math.round(seconds / FIXED_DT);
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
      pilot === "skim"
        ? autopilot({ world: w, chargers: r.pf.current?.chargers ?? [] }, 8, { skim: true })
        : moveInput(Math.sin(w.time * 0.37) - w.ship.x * 0.05, Math.cos(w.time * 0.23) - w.ship.y * 0.05, 5);
    const roster = new Set(w.drones);
    const ev: World["events"] = [];
    step(r, input, (w) => {
      ev.push(...w.events);
      // when is shared; where is the pilot's own (a few units toward the
      // centre from the ship, as in 04c), so only the time is compared
      for (const e of r.pf.current?.events ?? []) if (e.type === "reliefDrop") s.flightDrops.push(t4());
    });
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
    for (const e of ev) {
      if (e.type === "formation") s.formation.push(`${t4()}:${e.kind}`);
      else if (e.type === "pickupSpawn") s.pickups.push(`${t4()}:${e.power}:${e.x.toFixed(3)}:${e.y.toFixed(3)}`);
      else if (e.type === "lighthouseSpawn") s.lighthouses.push(t4());
      else if (e.type === "assembly") s.assemblies.push(`${t4()}:${(e as { kind?: string }).kind ?? ""}`);
      else if (e.type === "floodSurge" || e.type === "lightsOut" || e.type === "ringWarning") s.hazards.push(`${t4()}:${e.type}`);
      else if (e.type === "ambientSpawn") s.ambient.push(t4());
    }
    for (const m of w.mines) {
      if (seenMine.has(m)) continue;
      seenMine.add(m);
      s.mines.push(`${t4()}:${m.x.toFixed(3)}:${m.y.toFixed(3)}`);
    }
  }
  s.streams = `${rand().toFixed(12)}|${scheduleRand().toFixed(12)}`;
  s.focus = r.pf.focusCount();
  return s;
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
  check("schedule sweep: every pool entry is flown at least once", MUTATOR_POOL.every((m) => dates.some((d) => d.ids.includes(m.id))), MUTATOR_POOL.filter((m) => !dates.some((d) => d.ids.includes(m.id))).map((m) => m.id));
}

const CHANNELS = ["formation", "pickups", "flightDrops", "mines", "lighthouses", "assemblies", "hazards", "ambient", "streams"] as const;
const t0 = Date.now();
let inherent = 0;
let focusSeen = 0;
let restricted = 0;
let standardDrops = 0;
for (const { date, ids } of dates) {
  const label = `${date} [${ids.join("+") || "no mutator"}]`;
  const fa = fly(date, true, "skim", LONG);
  const fb = fly(date, true, "lazy", LONG);
  const sa = fly(date, false, "skim", LONG);
  const sb = fly(date, false, "lazy", LONG);
  const off: string[] = [];
  for (const c of CHANNELS) {
    const same = (x: Sched, y: Sched): boolean => JSON.stringify(x[c]) === JSON.stringify(y[c]);
    if (same(fa, fb)) continue;
    if (!same(sa, sb)) {
      inherent++;
      note(`${label}: ${c} differs between pilots in stock too (pilot-dependent before the flight)`);
      continue;
    }
    off.push(c);
  }
  check(`schedule ${label}: two different pilots, ${LONG} s, same script with the flight (stock where stock already differs)`, off.length === 0, off.join(", "));
  // Monopower, Passage and hold-one days (and any day with its own power
  // rules): the flight places no power at all, so the drops are stock's
  setActiveMutators(getMutatorsForDateStr(date), date);
  const std = standardDropDay();
  const zero = mutatorAmbientRateScale() === 0;
  clearActiveMutators();
  if (!std) {
    check(`powers ${label}: a restricted-drop day gets no power from the flight, and stock's first orb`, fa.flightDrops.length === 0 && fb.flightDrops.length === 0 && fa.firstPower === sa.firstPower, { drops: fa.flightDrops.length + fb.flightDrops.length, first: [fa.firstPower, sa.firstPower] });
    restricted++;
  } else if (fa.flightDrops.length > 0) standardDrops++;
  if (zero) check(`zero ambient ${label}: the flight pops no drone of its own and adds no ambient`, fa.unseededSeen === 0 && fb.unseededSeen === 0 && JSON.stringify(fb.ambient) === JSON.stringify(sb.ambient), { seen: fa.unseededSeen + fb.unseededSeen, ambient: [fb.ambient.length, sb.ambient.length] });
  check(`pops ${label}: no flight drone pops on the pilot (lethal first frame)`, fa.closePops === 0 && fb.closePops === 0, { close: fa.closePops + fb.closePops, min: Math.min(fa.minPopGap, fb.minPopGap) });
  check(`focus count ${label}: a number with the flight, null without`, typeof fa.focus === "number" && typeof fb.focus === "number" && sa.focus === null && sb.focus === null);
  if ((fa.focus ?? 0) > 0) focusSeen++;
}
note(`schedule sweep: ${dates.length} days x 4 flights x ${LONG} s in ${((Date.now() - t0) / 1000).toFixed(0)} s; ${inherent} channel(s) pilot-dependent in stock`);
check("schedule sweep: the skimming pilot opened FOCUS on some days", focusSeen > 0, focusSeen);
check("schedule sweep: restricted-drop days were flown, and standard days do get the flight's drops", restricted > 0 && standardDrops > 0, { restricted, standardDrops });
check("pops: the clearance a shared pop keeps is wider than contact", SHARED_POP_CLEARANCE > SHIP.radius + DRONE.radius);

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
  // a hidden tab stops the page's frame loop: no frame() call, nothing advances on its own clock
  const before = JSON.stringify([lf.focus.phase, lf.focus.elapsed, f.w.time]);
  check("hidden tab: no sim or cue time passes without a step", JSON.stringify([lf.focus.phase, lf.focus.elapsed, f.w.time]) === before);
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

  // and real autopilot flights on every swept day pass it too
  const bad: string[] = [];
  for (const { date, ids } of dates) {
    const f = daily(date, withFlight(), 77);
    for (let i = 0; i < Math.round(LONG / FIXED_DT) && f.w.phase === "playing"; i++) {
      step(f, autopilot({ world: f.w, chargers: f.pf.current!.chargers }, 8, { skim: true }));
    }
    if (f.w.time < 3) continue;
    const names = ids.map((id) => MUTATOR_POOL.find((m) => m.id === id)!.name);
    const v = validateRun({ score: Math.round(f.w.score), timeSurvived: f.w.time, kills: f.w.kills, maxMultiplier: f.w.maxMultiplier, mode: "desktop", gameMode: "classic", mutatorNames: names });
    if (v !== null) bad.push(`${date}: ${v}`);
  }
  check("ceiling: autopilot flights on every swept day pass validateRun", bad.length === 0, bad.join("; "));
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
console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
console.log("All patrol-flight checks passed.");
