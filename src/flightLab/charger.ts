import { POWERS, SHIP } from "../config";
import { droneRadius, killDrone } from "../enemies";
import { isMineArmed, killMine, mineRadius } from "../mines";
import { blastRadius, detonateShield } from "../powers";
import { registerKill } from "../scoring";
import type { World } from "../types";
import type { LabEvent } from "./events";
import { CHARGER } from "./tuning";

/**
 * The red charger: a lab hostile that winds up, LOCKS its aim, then dashes
 * along the committed line to the wall. Everything it sweeps dies through
 * the engine's own `killDrone` (normal points, multiplier and chain credit,
 * once per drone), so a pilot who baits it through the swarm is paid like
 * any other kill. Contact rules mirror gameState.ts drone contact: true
 * invulnerability rams it, a banked shield absorbs it, shield i-frames pass
 * through, anything else ends the run.
 *
 * Fairness: at most CHARGER.maxAttackers chargers attack (windup to their
 * last dash) at once, only one before CHARGER.soloUntil. An extra charger is
 * never dropped: it holds at its post ("hold") until a slot frees. Two locks
 * are always at least CHARGER.attackGap apart, so a pair attacks staggered.
 * The first lock of every flight holds CHARGER.firstLockTime; later locks
 * ramp back to CHARGER.lockTime.
 */
export type ChargerPhase = "warn" | "enter" | "hold" | "windup" | "locked" | "dash" | "recover" | "burnout";

export interface Charger {
  id: number;
  phase: ChargerPhase;
  /** Seconds in the current phase. */
  t: number;
  /** Seconds the warn phase lasts (edge marker before it crosses the wall). */
  warnTime: number;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  entryX: number;
  entryY: number;
  postX: number;
  postY: number;
  /** Unit aim. Frozen from `locked` until the dash ends. */
  aimX: number;
  aimY: number;
  /** Committed dash path (valid from `locked`). */
  pathX0: number;
  pathY0: number;
  pathX1: number;
  pathY1: number;
  dashesLeft: number;
  dashKills: number;
  totalKills: number;
  alive: boolean;
  /** First encounter of a flight: shows the short hint. */
  teach: boolean;
  /** Lock length of the current (or last) lock, sim seconds. */
  lockTime: number;
  /** The current lock is the flight's first: draw the sidestep cue. */
  cue: boolean;
  /** Seconds this charger has spent holding for an attack slot. */
  held: number;
}

export interface ChargerStats {
  dashes: number;
  /** Drones swept by charger dashes (already credited as normal kills). */
  baitKills: number;
  /** Best single dash. */
  bestBait: number;
  destroyed: number;
  /** Chargers seen this flight. */
  seen: number;
  /** Locks this flight (the first one is the long teaching lock). */
  locks: number;
  /** World time of the latest lock (spacing between attacks). */
  lastLockAt: number;
  /** Most chargers attacking at once this flight. */
  maxAttacking: number;
  /** World time the latest dash landed (the rest before the next windup). */
  lastImpactAt: number;
}

export function createChargerStats(): ChargerStats {
  return { dashes: 0, baitKills: 0, bestBait: 0, destroyed: 0, seen: 0, locks: 0, lastLockAt: -99, maxAttacking: 0, lastImpactAt: -99 };
}

/** Rest after a landed dash before another charger may wind up, at flight time `t`. */
export function restAfterDashAt(t: number): number {
  return t < CHARGER.soloUntil ? CHARGER.restAfterDash : CHARGER.restAfterDashLate;
}

/** Lock length for a lock starting at flight time `t` (`first` = the flight's first lock). */
export function lockTimeAt(t: number, first: boolean): number {
  if (first) return CHARGER.firstLockTime;
  const k = Math.max(0, Math.min(1, (t - CHARGER.lockRampStart) / (CHARGER.lockRampEnd - CHARGER.lockRampStart)));
  return CHARGER.lockRampFrom + (CHARGER.lockTime - CHARGER.lockRampFrom) * k;
}

/** Attack slots open at flight time `t`. */
export function attackSlotsAt(t: number): number {
  return t < CHARGER.soloUntil ? 1 : CHARGER.maxAttackers;
}

/** A charger holding an attack slot: winding up, locked, dashing, or between dashes. */
export function isAttacking(c: Charger): boolean {
  if (!c.alive) return false;
  return c.phase === "windup" || c.phase === "locked" || c.phase === "dash" || (c.phase === "recover" && c.dashesLeft > 0);
}

let nextId = 1;

/** Field half extents the dash path and posts respect. */
function halfExtents(world: World, inset: number): { hw: number; hh: number } {
  return { hw: Math.max(0.5, world.viewW / 2 - inset), hh: Math.max(0.5, world.viewH / 2 - inset) };
}

/** Where a ray from (x, y) along unit (dx, dy) leaves the inset box. */
export function rayToWall(world: World, x: number, y: number, dx: number, dy: number, inset: number): { x: number; y: number } {
  const { hw, hh } = halfExtents(world, inset);
  let tMax = Infinity;
  if (dx > 1e-6) tMax = Math.min(tMax, (hw - x) / dx);
  else if (dx < -1e-6) tMax = Math.min(tMax, (-hw - x) / dx);
  if (dy > 1e-6) tMax = Math.min(tMax, (hh - y) / dy);
  else if (dy < -1e-6) tMax = Math.min(tMax, (-hh - y) / dy);
  if (!Number.isFinite(tMax) || tMax < 0) tMax = 0;
  return { x: x + dx * tMax, y: y + dy * tMax };
}

/** Post (inside the wall) and entry (outside it) for a charger arriving from field angle `angle`. */
export function chargerPostAt(world: World, angle: number): { postX: number; postY: number; entryX: number; entryY: number } {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const wall = rayToWall(world, 0, 0, dx, dy, 0);
  const post = rayToWall(world, 0, 0, dx, dy, CHARGER.postInset);
  return { postX: post.x, postY: post.y, entryX: wall.x + dx * 1.2, entryY: wall.y + dy * 1.2 };
}

export function spawnCharger(
  list: Charger[],
  world: World,
  opts: { angle: number; dashes: number; warn?: number; teach?: boolean },
  stats?: ChargerStats,
): Charger {
  const at = chargerPostAt(world, opts.angle);
  const c: Charger = {
    id: nextId++,
    phase: "warn",
    t: 0,
    warnTime: opts.warn ?? 0.7,
    x: at.entryX,
    y: at.entryY,
    prevX: at.entryX,
    prevY: at.entryY,
    entryX: at.entryX,
    entryY: at.entryY,
    postX: at.postX,
    postY: at.postY,
    aimX: -Math.cos(opts.angle),
    aimY: -Math.sin(opts.angle),
    pathX0: 0,
    pathY0: 0,
    pathX1: 0,
    pathY1: 0,
    dashesLeft: Math.max(1, opts.dashes),
    dashKills: 0,
    totalKills: 0,
    alive: true,
    teach: opts.teach === true,
    lockTime: CHARGER.lockTime,
    cue: false,
    held: 0,
  };
  list.push(c);
  if (stats) stats.seen += 1;
  return c;
}

/** Squared distance from point to segment. */
export function segDist2(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax;
  const vy = by - ay;
  const l2 = vx * vx + vy * vy;
  let t = l2 > 0 ? ((px - ax) * vx + (py - ay) * vy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + vx * t - px;
  const cy = ay + vy * t - py;
  return cx * cx + cy * cy;
}

/** Same windows as gameState.ts isRamInvulnerable (kept in step by test-flight-lab). */
export function shipRamInvulnerable(world: World): boolean {
  const p = world.powers;
  return (
    p.starshellTimer > 0 ||
    p.afterburnerDash > 0 ||
    p.afterburnerGrace > 0 ||
    p.vortices.length > 0 ||
    p.ionTimer > 0 ||
    p.thunderTimer > 0 ||
    p.afterburnerCharge > 0
  );
}

/** Same radii as gameState.ts shipRamRadius. */
export function shipContactRadius(world: World): number {
  const p = world.powers;
  if (p.starshellTimer > 0) return POWERS.starshell.killRadius;
  if (p.ionTimer > 0) return POWERS.ion.ramRadius;
  if (p.thunderTimer > 0) return POWERS.thunder.ramRadius;
  if (p.afterburnerCharge > 0 || p.afterburnerDash > 0 || p.afterburnerGrace > 0) return POWERS.afterburner.ramRadius;
  return SHIP.radius;
}

/** True while the charger's body is a live threat. */
export function chargerLethal(c: Charger): boolean {
  return c.alive && c.phase !== "warn" && c.phase !== "burnout" && c.phase !== "enter";
}

/**
 * True while a ram (Starshell and the engine's other ram windows) can destroy
 * the charger: whenever it is a live threat, and also while it is entering
 * once any of its drawn body is inside the field. The warn marker is only a
 * ghost on the wall and a burning-out charger is already spent: neither is
 * tangible, so neither can be rammed or pay.
 */
export function chargerRammable(world: World, c: Charger): boolean {
  if (chargerLethal(c)) return true;
  if (!c.alive || c.phase !== "enter") return false;
  return Math.abs(c.x) <= world.viewW / 2 + CHARGER.bodyRadius && Math.abs(c.y) <= world.viewH / 2 + CHARGER.bodyRadius;
}

/**
 * Contact reach between the pilot and a charger. Ordinary flight keeps the
 * forgiving hit radius (a little under the drawn body). A ram meets the
 * drawn body: when the gold bubble visibly touches the red body, it counts.
 */
export function chargerContactReach(world: World): number {
  return shipContactRadius(world) + (shipRamInvulnerable(world) ? CHARGER.bodyRadius : CHARGER.hitRadius);
}

/**
 * What destroying a charger pays. The lab pays CHARGER.killPointsScale; the
 * real Daily pays SHARED_CHARGER_KILL_SCALE, the highest per-kill scale the
 * server's ceiling allows (server/validate.mjs MAX_KILL_SCALE).
 */
export interface ChargerRules {
  killPointsScale: number;
}

/** server/validate.mjs MAX_KILL_SCALE (pulse x2 on a frozen drone x1.5): a Daily charger kill never pays more. */
export const SHARED_CHARGER_KILL_SCALE = 3;

const LAB_CHARGER_RULES: ChargerRules = { killPointsScale: CHARGER.killPointsScale };

function destroyCharger(
  world: World,
  c: Charger,
  by: "blast" | "shield" | "ram",
  events: LabEvent[],
  stats: ChargerStats,
  rules: ChargerRules,
): void {
  c.alive = false;
  stats.destroyed += 1;
  const points = registerKill(world, c.x, c.y, {
    pointsScale: rules.killPointsScale,
    multiplierScale: CHARGER.killMultiplierScale,
  });
  events.push({ type: "chargerDown", id: c.id, x: c.x, y: c.y, points, by });
}

function killShip(world: World, c: Charger): void {
  const s = world.ship;
  const dx = s.x - c.x;
  const dy = s.y - c.y;
  const dist = Math.hypot(dx, dy) || 1;
  s.vx += (dx / dist) * SHIP.deathKnockback;
  s.vy += (dy / dist) * SHIP.deathKnockback;
  world.phase = "dying";
  world.deathTimer = 0;
  world.shake = Math.max(world.shake, 0.8);
  const cause = { kind: "creature" as const, detail: "charger", time: world.time, x: s.x, y: s.y };
  world.deathCause = cause;
  world.events.push({ type: "death", x: s.x, y: s.y, cause });
}

/**
 * Ship contact against the swept segment (ax, ay) -> (c.x, c.y) this step.
 * Returns true when the charger is gone (rammed or absorbed by the shield).
 *
 * The ram is decided first and on its own terms (Flight Lab 04): before, a
 * charger that was still entering failed the lethal test and returned early,
 * so it slid through an active gold bubble untouched and could kill the
 * pilot the moment the shell ran out. A banked shield is never spent while a
 * ram is up, and ordinary flight (no ram) is unchanged.
 */
function shipContact(
  world: World,
  c: Charger,
  ax: number,
  ay: number,
  events: LabEvent[],
  stats: ChargerStats,
  rules: ChargerRules,
): boolean {
  if (world.phase !== "playing") return false;
  const s = world.ship;
  if (shipRamInvulnerable(world)) {
    if (!chargerRammable(world, c)) return false;
    const r = chargerContactReach(world);
    if (segDist2(s.x, s.y, ax, ay, c.x, c.y) > r * r) return false;
    destroyCharger(world, c, "ram", events, stats, rules);
    return true;
  }
  if (!chargerLethal(c)) return false;
  // ordinary flight: the dash sweeps its segment, every other phase is the
  // point it stands on (exactly as before 04)
  const r = chargerContactReach(world);
  const sweep = c.phase === "dash";
  if (segDist2(s.x, s.y, sweep ? ax : c.x, sweep ? ay : c.y, c.x, c.y) > r * r) return false;
  if (world.powers.shieldActive) {
    detonateShield(world);
    destroyCharger(world, c, "shield", events, stats, rules);
    return true;
  }
  if ((s.shieldIFrames ?? 0) > 0) return false;
  killShip(world, c);
  return false;
}

/** Pilot blasts (shockwave, missiles, meteors) destroy a charger they touch. */
function blastContact(world: World, c: Charger, events: LabEvent[], stats: ChargerStats, rules: ChargerRules): boolean {
  if (!chargerLethal(c) || world.phase !== "playing") return false;
  for (const b of world.powers.blasts) {
    if (b.lethalToShip) continue;
    const r = blastRadius(b) + CHARGER.bodyRadius;
    const dx = b.x - c.x;
    const dy = b.y - c.y;
    if (r > 0 && dx * dx + dy * dy <= r * r) {
      destroyCharger(world, c, "blast", events, stats, rules);
      return true;
    }
  }
  return false;
}

/** Sweep the dash segment: every drone in the corridor dies once, via the engine. */
function sweepKills(world: World, c: Charger, ax: number, ay: number): number {
  let kills = 0;
  for (const d of world.drones) {
    if (!d.alive || d.allied) continue;
    const r = CHARGER.killRadius + droneRadius(d);
    if (segDist2(d.x, d.y, ax, ay, c.x, c.y) <= r * r) {
      killDrone(world, d);
      kills += 1;
    }
  }
  for (const m of world.mines) {
    if (!m.alive || !isMineArmed(m)) continue;
    const r = CHARGER.killRadius + mineRadius();
    if (segDist2(m.x, m.y, ax, ay, c.x, c.y) <= r * r) killMine(world, m);
  }
  return kills;
}

function lockPath(world: World, c: Charger): void {
  const end = rayToWall(world, c.x, c.y, c.aimX, c.aimY, CHARGER.wallInset);
  c.pathX0 = c.x;
  c.pathY0 = c.y;
  c.pathX1 = end.x;
  c.pathY1 = end.y;
}

function turnToward(c: Charger, tx: number, ty: number, maxTurn: number): void {
  const want = Math.atan2(ty - c.y, tx - c.x);
  const cur = Math.atan2(c.aimY, c.aimX);
  let da = want - cur;
  da -= Math.PI * 2 * Math.round(da / (Math.PI * 2));
  const a = cur + Math.max(-maxTurn, Math.min(maxTurn, da));
  c.aimX = Math.cos(a);
  c.aimY = Math.sin(a);
}

const smooth = (t: number): number => t * t * (3 - 2 * t);

/**
 * Advance every charger by `dt` (already scaled by FOCUS: hostiles only).
 * Must run after `tick` so kills land in the same step's event list.
 */
export function updateChargers(
  list: Charger[],
  world: World,
  dt: number,
  events: LabEvent[],
  stats: ChargerStats,
  rules: ChargerRules = LAB_CHARGER_RULES,
): void {
  const slots = attackSlotsAt(world.time);
  for (const c of list) {
    if (!c.alive) continue;
    c.prevX = c.x;
    c.prevY = c.y;
    c.t += dt;
    const s = world.ship;
    switch (c.phase) {
      case "warn":
        if (c.t >= c.warnTime) {
          c.phase = "enter";
          c.t = 0;
          events.push({ type: "chargerWarn", id: c.id, x: c.postX, y: c.postY });
        }
        break;
      case "enter": {
        const k = smooth(Math.min(1, c.t / CHARGER.enterTime));
        c.x = c.entryX + (c.postX - c.entryX) * k;
        c.y = c.entryY + (c.postY - c.entryY) * k;
        turnToward(c, s.x, s.y, CHARGER.turnRate * dt);
        if (c.t >= CHARGER.enterTime) {
          c.t = 0;
          c.phase = "hold";
          // falls into "hold" next: a free slot starts the windup on that step
        }
        break;
      }
      case "hold": {
        turnToward(c, s.x, s.y, CHARGER.turnRate * dt);
        const busy = list.filter((o) => o !== c && isAttacking(o)).length;
        // the breather protects a live pilot; after death the clock stops and chargers just finish on screen
        const rested = world.phase !== "playing" || world.time - stats.lastImpactAt >= restAfterDashAt(world.time);
        if (busy < slots && rested) {
          c.phase = "windup";
          c.t = 0;
          events.push({ type: "chargerWindup", id: c.id, x: c.x, y: c.y });
          if (c.teach && world.phase === "playing") {
            events.push({ type: "hint", text: "RED CHARGER: keep the swarm between you, sidestep when its line turns solid" });
          }
          stats.maxAttacking = Math.max(stats.maxAttacking, busy + 1);
        } else {
          c.held += dt;
        }
        break;
      }
      case "windup":
        if (world.phase === "playing") turnToward(c, s.x, s.y, CHARGER.turnRate * dt);
        // never lock inside another charger's lock gap: pairs attack staggered
        if (c.t >= CHARGER.windupTime && world.time - stats.lastLockAt >= CHARGER.attackGap) {
          c.phase = "locked";
          c.t = 0;
          c.lockTime = lockTimeAt(world.time, stats.locks === 0);
          const first = stats.locks === 0;
          c.cue = first;
          stats.locks += 1;
          stats.lastLockAt = world.time;
          lockPath(world, c);
          events.push({ type: "chargerLock", id: c.id, x: c.x, y: c.y, first, lockTime: c.lockTime });
        }
        break;
      case "locked":
        if (c.t >= c.lockTime) {
          c.phase = "dash";
          c.t = 0;
          c.dashKills = 0;
          if (world.phase === "playing") stats.dashes += 1;
          events.push({ type: "chargerDash", id: c.id, x: c.x, y: c.y });
        }
        break;
      case "dash": {
        const ax = c.x;
        const ay = c.y;
        const rx = c.pathX1 - c.x;
        const ry = c.pathY1 - c.y;
        const left = Math.hypot(rx, ry);
        const stepLen = CHARGER.dashSpeed * dt;
        const done = stepLen >= left;
        if (done) {
          c.x = c.pathX1;
          c.y = c.pathY1;
        } else {
          c.x += c.aimX * stepLen;
          c.y += c.aimY * stepLen;
        }
        // Read the phase per charger: the engine tick or an earlier charger may
        // have just killed the pilot. After that a dash still flies on screen
        // but sweeps, credits, teaches and combos nothing.
        if (world.phase === "playing") {
          const kills = sweepKills(world, c, ax, ay);
          c.dashKills += kills;
          c.totalKills += kills;
          stats.baitKills += kills;
          stats.bestBait = Math.max(stats.bestBait, c.dashKills);
        }
        if (shipContact(world, c, ax, ay, events, stats, rules)) break;
        if (done) {
          stats.lastImpactAt = world.time;
          world.shake = Math.max(world.shake, 0.25);
          events.push({ type: "chargerImpact", id: c.id, x: c.x, y: c.y, kills: c.dashKills });
          if (c.dashKills > 0 && world.phase === "playing") {
            events.push({ type: "chargerCombo", id: c.id, x: c.x, y: c.y, kills: c.dashKills });
          }
          c.dashesLeft -= 1;
          c.phase = "recover";
          c.t = 0;
        }
        break;
      }
      case "recover":
        if (c.t >= CHARGER.recoverTime) {
          c.t = 0;
          if (c.dashesLeft > 0) {
            c.phase = "windup";
            events.push({ type: "chargerWindup", id: c.id, x: c.x, y: c.y });
          } else {
            c.phase = "burnout";
          }
        }
        break;
      case "burnout":
        if (c.t >= CHARGER.burnoutTime) {
          c.alive = false;
          events.push({ type: "chargerGone", id: c.id, x: c.x, y: c.y });
        }
        break;
    }
    if (!c.alive) continue;
    if (c.phase !== "dash") {
      // swept from last step's spot: an entering charger moves several units
      // in a second and must not step past a bubble between two checks
      if (shipContact(world, c, c.prevX, c.prevY, events, stats, rules)) continue;
    }
    blastContact(world, c, events, stats, rules);
  }
  for (let i = list.length - 1; i >= 0; i--) if (!list[i].alive) list.splice(i, 1);
}
