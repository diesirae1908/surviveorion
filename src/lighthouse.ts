// THE LIGHTHOUSE: destroyable scanners with a growing rotating beam.
// Lethal to the ship only. Spawn cadence rides the schedule stream so every
// pilot on the day sees the same scanners. Gated on lighthouseActive.

import { LIGHTHOUSE } from "./config";
import { killDronesInRadius } from "./enemies";
import { randRange, scheduleRange, simRand } from "./math";
import { mutatorLighthouseActive } from "./mutators";
import { registerKill } from "./scoring";
import type { Lighthouse, World } from "./types";

/** Non-lethal arming telegraph duration after a scanner spawns (seconds). */
export const LIGHTHOUSE_ARM_SECONDS = 0.6;
/** Preferred minimum spawn standoff distance from the ship (world units). */
export const LIGHTHOUSE_SHIP_STANDOFF = 4.0;

export function isLighthouseArmed(lh: Lighthouse): boolean {
  return lh.age >= LIGHTHOUSE_ARM_SECONDS;
}

export function lighthouseBodyRadius(): number {
  return LIGHTHOUSE.bodyRadius;
}

export function lighthouseGrow(lh: Lighthouse): number {
  return Math.min(1, lh.age / LIGHTHOUSE.growTime);
}

export function lighthouseBeamWidth(lh: Lighthouse): number {
  const t = lighthouseGrow(lh);
  return LIGHTHOUSE.beamWidthFrom + (LIGHTHOUSE.beamWidthTo - LIGHTHOUSE.beamWidthFrom) * t;
}

/** Half the shorter playfield axis. Follows view-scale mutators; default 5. */
export function lighthouseBeamCap(world: World): number {
  return 0.5 * Math.min(world.viewW, world.viewH);
}

export function lighthouseBeamLength(lh: Lighthouse, world: World): number {
  const t = lighthouseGrow(lh);
  const grown = LIGHTHOUSE.beamLengthFrom + (LIGHTHOUSE.beamLengthTo - LIGHTHOUSE.beamLengthFrom) * t;
  return Math.min(grown, lighthouseBeamCap(world));
}

/** Distance from point to the beam segment (body center to tip). */
export function distToBeam(lh: Lighthouse, world: World, px: number, py: number): number {
  const len = lighthouseBeamLength(lh, world);
  const x2 = lh.x + Math.cos(lh.angle) * len;
  const y2 = lh.y + Math.sin(lh.angle) * len;
  const dx = x2 - lh.x;
  const dy = y2 - lh.y;
  const seg = dx * dx + dy * dy;
  if (seg <= 1e-8) return Math.hypot(px - lh.x, py - lh.y);
  let t = ((px - lh.x) * dx + (py - lh.y) * dy) / seg;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (lh.x + dx * t), py - (lh.y + dy * t));
}

export function updateLighthouses(world: World, dt: number): void {
  if (!mutatorLighthouseActive()) return;
  if (world.phase === "playing" && !world.sandbox && !world.training) {
    world.lighthouseTimer -= dt;
    if (world.lighthouseTimer <= 0) {
      world.lighthouseTimer = scheduleRange(...LIGHTHOUSE.intervalRange);
      trySpawnLighthouse(world);
    }
  }

  for (let i = world.lighthouses.length - 1; i >= 0; i--) {
    const lh = world.lighthouses[i];
    if (!lh.alive) {
      world.lighthouses.splice(i, 1);
      continue;
    }
    lh.age += dt;
    lh.angle += LIGHTHOUSE.spinRate * dt;
  }
}

function trySpawnLighthouse(world: World): void {
  const halfW = world.viewW / 2 - 1.2;
  const halfH = world.viewH / 2 - 1.2;
  const candidates: { x: number; y: number }[] = [];
  for (let attempt = 0; attempt < 12; attempt++) {
    candidates.push({ x: randRange(-halfW, halfW), y: randRange(-halfH, halfH) });
  }
  const alive = world.lighthouses.filter((l) => l.alive).length;
  if (alive >= LIGHTHOUSE.maxActive) {
    // How many still stand depends on the pilot. The Daily flight spends the
    // angle draw of a skipped spawn too, so the schedule stream stays shared.
    // Every other run keeps the old skip (no draw).
    if (world.flightCourse) scheduleRange(0, Math.PI * 2);
    return;
  }

  // Pick the candidate farthest from the ship (naturally prefers >= 4.0u standoff)
  // using only the 12 already-drawn candidates (zero extra RNG draws).
  let best = candidates[0];
  let bestDistSq = -1;
  const sx = world.ship.x;
  const sy = world.ship.y;
  for (const c of candidates) {
    const dx = c.x - sx;
    const dy = c.y - sy;
    const d2 = dx * dx + dy * dy;
    if (d2 > bestDistSq) {
      bestDistSq = d2;
      best = c;
    }
  }
  const { x, y } = best;
  const angle = scheduleRange(0, Math.PI * 2);
  world.lighthouses.push({
    x,
    y,
    age: 0,
    angle,
    alive: true,
    seed: simRand() * Math.PI * 2,
  });
  world.events.push({ type: "lighthouseSpawn", x, y });
}

export function killLighthouse(world: World, lh: Lighthouse): void {
  if (!lh.alive) return;
  lh.alive = false;
  const points = registerKill(world, lh.x, lh.y);
  world.events.push({ type: "lighthouseKill", x: lh.x, y: lh.y, points });
  world.shake = Math.max(world.shake, 0.22);
  world.powers.waves.push({
    x: lh.x,
    y: lh.y,
    elapsed: 0,
    lifetime: 0.45,
    maxRadius: LIGHTHOUSE.destroyRadius,
    color: "#ffcc66",
  });
  killDronesInRadius(world, lh.x, lh.y, LIGHTHOUSE.destroyRadius);
}

export function killLighthousesInRadius(world: World, x: number, y: number, radius: number): void {
  const r = radius + LIGHTHOUSE.bodyRadius;
  for (const lh of world.lighthouses) {
    if (!lh.alive) continue;
    const dx = lh.x - x;
    const dy = lh.y - y;
    if (dx * dx + dy * dy <= r * r) killLighthouse(world, lh);
  }
}
