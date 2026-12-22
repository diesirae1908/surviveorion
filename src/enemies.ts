import { ASSEMBLY, DRONE, FLOOD_SURGE, IRONRAIN, OPENING, POWERS, SCORING, SPAWNER, TRAINING, openingFairness, openingWindScale, type FormationKind } from "./config";
import { clamp, clamp01, escalate, lerp, rand, randDir, randInCircle, randRange, scheduleRand, scheduleRange, simRand, smoothNoise } from "./math";
import {
  mutatorAmbientRateScale,
  mutatorAmbientSoftCapScale,
  mutatorAssemblyCountScale,
  mutatorAssemblyIntervalScale,
  mutatorAssemblyMaxConcurrent,
  mutatorClumpMaxScale,
  mutatorDroneSpeedScale,
  mutatorFirstCreatureDelayRange,
  mutatorFirstFormationDelayCap,
  mutatorFormationIntervalScale,
  mutatorFormationWeights,
  mutatorForceAssemblyKind,
  mutatorAmbientSoftCapActive,
  mutatorAmbientMinutesFloor,
  mutatorFormationsDisabled,
  mutatorFloodSurgeActive,
  mutatorLateAmbientRate,
  mutatorLateFormationIntervalScale,
  mutatorMenagerieActive,
  mutatorScaleClamp,
  mutatorTelegraphDurationScale,
  mutatorTelegraphRatio,
  mutatorWindVector,
} from "./mutators";
import { halfDiagonal, randomEdgePoint } from "./physics";
import { overdriveHeatScale } from "./overdrive";
import { registerKill } from "./scoring";
import type { Assembly, AssemblyKind, Drone, KillSource, World } from "./types";

/** Effective drone-size clamp: a Daily Mutator can widen it (bigger only). */
function effectiveScaleClamp(): readonly [number, number] {
  return mutatorScaleClamp() ?? SPAWNER.scaleClamp;
}

/** Effective loose-drone relief valve; a Daily Mutator can tighten or loosen it. */
function effectiveAmbientSoftCap(): number {
  return SPAWNER.ambientSoftCap * mutatorAmbientSoftCapScale();
}

/** Effective ambient clump size; a Daily Mutator can gather bigger/smaller blobs. */
function effectiveClumpMax(): number {
  return Math.max(1, SPAWNER.clumpMax * mutatorClumpMaxScale());
}

/** Effective concurrent-evolution cap; a Daily Mutator can lower it (TITANFALL). */
function effectiveAssemblyMaxConcurrent(): number {
  return mutatorAssemblyMaxConcurrent() ?? ASSEMBLY.maxConcurrent;
}

/**
 * Difficulty clock: Classic escalates with real time; Iron Rain is pinned at
 * a late-game depth from second zero (flat endurance — no ramp, no growth).
 */
export function difficultyMinutes(world: World): number {
  if (world.training) return 0; // Training Ground never escalates
  return world.gameMode === "ironrain" ? IRONRAIN.pinnedMinutes : world.time / 60;
}

/** 0 during the 10s hold, 1 after the 10-12s linear release. Iron Rain stays ramped. */
function openingScale(time: number, gameMode: World["gameMode"]): number {
  return openingFairness(time, gameMode);
}

function openingHoming(world: World): number {
  return lerp(OPENING.homingSpeedFrom, 1, openingScale(world.time, world.gameMode));
}

/** Edge-spawn margin during the opening. Same draw count as SPAWNER.edgeMargin;
 * only the mapped perimeter grows, and only on short-axis fields where an idle
 * origin ship would otherwise be reachable before 12s. */
function openingEdgeMargin(world: World): number {
  const open = openingScale(world.time, world.gameMode);
  const minHalf = Math.min(world.viewW, world.viewH) / 2;
  const hold = Math.max(
    SPAWNER.edgeMargin,
    OPENING.telegraphMinDistance + OPENING.edgeTravelPad - minHalf,
  );
  return lerp(hold, SPAWNER.edgeMargin, open);
}

// --- drones ---

function createDrone(
  x: number,
  y: number,
  scale: number,
  speedMultiplier: number,
): Drone {
  return {
    x,
    y,
    prevX: x,
    prevY: y,
    vx: 0,
    vy: 0,
    scale,
    speedMultiplier,
    mass: lerp(DRONE.massMin, DRONE.massMax, clamp(scale, 0, 1)),
    // per-drone flavor (wobble phase, sprite spin) stays off the seeded
    // streams: drone counts differ per player, so drawing here would desync
    jitterSeed: simRand() * 100,
    spin: simRand() * Math.PI * 2,
    frozen: 0,
    alive: true,
  };
}

/**
 * Deal every live drone its flavor again (wobble phase, sprite spin) from the
 * current `simRand` source: a flight that pins its own source at launch covers
 * the opening burst `createWorld` already spawned.
 */
export function redealDroneFlavor(world: World): void {
  for (const d of world.drones) {
    d.jitterSeed = simRand() * 100;
    d.spin = simRand() * Math.PI * 2;
  }
}

export function droneRadius(d: Drone): number {
  // frozen drones grow an ice shell: bigger to see and easier to shatter
  return DRONE.radius * d.scale * (d.frozen > 0 ? DRONE.frozenScale : 1);
}

function nearestHostile(world: World, self: Drone): Drone | null {
  let best: Drone | null = null;
  let bestSq = Infinity;
  for (const d of world.drones) {
    if (!d.alive || d.allied || d === self) continue;
    const dx = d.x - self.x;
    const dy = d.y - self.y;
    const sq = dx * dx + dy * dy;
    if (sq < bestSq) {
      bestSq = sq;
      best = d;
    }
  }
  return best;
}

function nearestFlareAt(world: World, x: number, y: number): { x: number; y: number } | null {
  let best: { x: number; y: number } | null = null;
  let bestSq = Infinity;
  const r2 = POWERS.flare.pullRadius * POWERS.flare.pullRadius;
  for (const f of world.powers.flares) {
    const dx = f.x - x;
    const dy = f.y - y;
    const sq = dx * dx + dy * dy;
    if (sq < bestSq && sq <= r2) {
      bestSq = sq;
      best = f;
    }
  }
  return best;
}

function nearestFlare(world: World, d: Drone): { x: number; y: number } | null {
  return nearestFlareAt(world, d.x, d.y);
}

function turnAssemblyToward(a: Assembly, tx: number, ty: number, turnRate: number, dt: number): void {
  const desired = Math.atan2(ty, tx);
  const current = Math.atan2(a.dirY, a.dirX);
  let delta = desired - current;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  const turn = clamp(delta, -turnRate * dt, turnRate * dt);
  const heading = current + turn;
  a.dirX = Math.cos(heading);
  a.dirY = Math.sin(heading);
}

/** Loose homing drones — not marching a script, not conscripted to a shape, not piled on a flare. */
function countFreeDrones(world: World): number {
  let n = 0;
  for (const d of world.drones) {
    if (d.alive && !d.scriptMode && !d.assembly && !nearestFlare(world, d)) n++;
  }
  return n;
}

/** Speed factor from drone size: small = slower, large = faster. */
function droneSizeSpeedFactor(scale: number): number {
  const [minScale, maxScale] = effectiveScaleClamp();
  // one-size mode (zero-width clamp): no size, no size-speed spread
  if (maxScale <= minScale) return 1;
  const t = clamp((scale - minScale) / (maxScale - minScale), 0, 1);
  return lerp(DRONE.sizeSpeed.small, DRONE.sizeSpeed.large, t);
}

export function updateDrones(world: World, dt: number): void {
  const ship = world.ship;
  const chase = world.phase === "playing";
  // SOLAR WIND: hashed crosswind nudge after homing/script movement. Only a
  // fraction of the displacement sticks (see DRONE.windDriftFraction) so
  // drones visibly drift without net-leaving the arena. Same vector as the
  // ship this frame (world.time; see mutators.ts). No seeded-stream draws.
  const windRaw = mutatorWindVector(world.time);
  const wScale = openingWindScale(world.time, world.gameMode);
  const wind = windRaw ? { x: windRaw.x * wScale, y: windRaw.y * wScale } : null;

  for (const d of world.drones) {
    d.prevX = d.x;
    d.prevY = d.y;

    if (d.grazeTimer && d.grazeTimer > 0) {
      d.grazeTimer -= dt;
      if (d.grazeTimer <= 0) {
        d.grazeTier = undefined;
        d.grazeBestClearance = undefined;
        d.grazeHighlightRef = undefined;
      }
    }

    if (d.frozen > 0) {
      d.frozen -= dt;
      d.vx = 0;
      d.vy = 0;
      continue;
    }

    d.spin += dt * 1.5;

    // assembly members are steered by updateAssemblies, not homing/scripts
    if (d.assembly) continue;

    // scripted formation movement releases back to homing when its timer ends
    if (d.scriptMode) {
      d.scriptTimer = (d.scriptTimer ?? 0) - dt;
      if (d.scriptTimer <= 0) {
        d.scriptMode = undefined;
        d.followTarget = null;
        d.scriptSpeedScale = undefined;
      }
    }

    let hx = d.vx;
    let hy = d.vy;
    let scripted = false;

    // Flare overrides trains/walls: they drop the script and pile on the decoy.
    // Assemblies stay a shape and are steered in updateAssemblies.
    const flare = !d.allied && chase ? nearestFlare(world, d) : null;
    if (flare) {
      d.scriptMode = undefined;
      d.followTarget = null;
      d.scriptSpeedScale = undefined;
      const tx = flare.x - d.x;
      const ty = flare.y - d.y;
      const dist = Math.hypot(tx, ty);
      if (dist > 0.35) {
        hx = tx / dist;
        hy = ty / dist;
      } else {
        d.vx = 0;
        d.vy = 0;
        continue;
      }
    } else if (d.scriptMode === "straight" && d.scriptDirX !== undefined && d.scriptDirY !== undefined) {
      // serpent heads carve a smooth-noise curve; walls march dead straight
      if (d.scriptWander) {
        const turn = smoothNoise(world.time * 0.9, d.scriptPhase ?? d.jitterSeed) * d.scriptWander * dt;
        const cos = Math.cos(turn);
        const sin = Math.sin(turn);
        const nx = d.scriptDirX * cos - d.scriptDirY * sin;
        const ny = d.scriptDirX * sin + d.scriptDirY * cos;
        d.scriptDirX = nx;
        d.scriptDirY = ny;
        // keep wandering heads inside the arena: reflect off the walls
        const hw = world.viewW / 2;
        const hh = world.viewH / 2;
        if ((d.x < -hw && d.scriptDirX < 0) || (d.x > hw && d.scriptDirX > 0)) {
          d.scriptDirX = -d.scriptDirX;
        }
        if ((d.y < -hh && d.scriptDirY < 0) || (d.y > hh && d.scriptDirY > 0)) {
          d.scriptDirY = -d.scriptDirY;
        }
      }
      hx = d.scriptDirX;
      hy = d.scriptDirY;
      scripted = true;
    } else if (d.scriptMode === "follow") {
      const leader = d.followTarget;
      if (leader && leader.alive) {
        const tx = leader.x - d.x;
        const ty = leader.y - d.y;
        const dist = Math.hypot(tx, ty);
        if (dist <= SPAWNER.formations.serpent.spacing) {
          // holding position in the train
          d.vx = 0;
          d.vy = 0;
          continue;
        }
        hx = tx / dist;
        hy = ty / dist;
        scripted = true;
      } else {
        d.scriptMode = undefined;
        d.followTarget = null;
      }
    }

    if (!scripted && !flare) {
      if (d.slamTimer && d.slamTimer > 0) {
        d.slamTimer -= dt;
        d.vx = d.slamVx ?? 0;
        d.vy = d.slamVy ?? 0;
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        continue;
      }
      if (world.powers.cloakTimer > 0) {
        const ox = d.hoverX ?? d.x;
        const oy = d.hoverY ?? d.y;
        d.hoverX = ox;
        d.hoverY = oy;
        d.x = ox + Math.sin(world.time * 3.1 + d.jitterSeed) * POWERS.cloak.hoverAmp;
        d.y = oy + Math.cos(world.time * 2.7 + d.jitterSeed * 1.7) * POWERS.cloak.hoverAmp;
        d.vx = 0;
        d.vy = 0;
        continue;
      }
      if (chase) {
        let tx = ship.x - d.x;
        let ty = ship.y - d.y;
        if (d.allied) {
          const prey = nearestHostile(world, d);
          if (prey) {
            tx = prey.x - d.x;
            ty = prey.y - d.y;
          }
        }
        const dist = Math.hypot(tx, ty);
        if (dist > 0.01) {
          hx = tx / dist;
          hy = ty / dist;
        }
      } else {
        const l = Math.hypot(hx, hy);
        if (l > 0.01) {
          hx /= l;
          hy /= l;
        } else {
          hx = 1;
          hy = 0;
        }
      }
    }

    // perpendicular wobble (Unity Perlin jitter equivalent); scripted drones
    // skip it so walls and trains hold their shape
    if (!scripted && SPAWNER.jitterStrength > 0) {
      const n = smoothNoise(world.time * DRONE.jitterFrequency, d.jitterSeed);
      const px = -hy;
      const py = hx;
      hx += px * n * SPAWNER.jitterStrength;
      hy += py * n * SPAWNER.jitterStrength;
      const l = Math.hypot(hx, hy);
      hx /= l;
      hy /= l;
    }

    let speed = DRONE.baseSpeed * d.speedMultiplier * droneSizeSpeedFactor(d.scale) * mutatorDroneSpeedScale();
    if (scripted && d.scriptSpeedScale) speed *= d.scriptSpeedScale;
    // Opening ramp: only loose homing (no script, no assembly, not flare-piled).
    if (!scripted && !flare) {
      speed *= openingHoming(world);
      // OVERDRIVE: a HOT hull makes nearby loose chasers faster. Only the
      // homing branch (scripted, assembly, flare-piled and allied drones keep
      // their own pace), and only while HOT so the common path costs one flag.
      if (world.overdrive.hot && chase && !d.allied) {
        speed *= overdriveHeatScale(world, Math.hypot(ship.x - d.x, ship.y - d.y));
      }
    }
    d.vx = hx * speed;
    d.vy = hy * speed;
    d.x += d.vx * dt;
    d.y += d.vy * dt;
    if (wind) {
      const stick = DRONE.windDriftFraction;
      d.x += wind.x * dt * stick;
      d.y += wind.y * dt * stick;
    }
  }
}

/** Kill a drone: mark dead, emit event, credit score. Removal happens in tick(). */
export function killDrone(world: World, d: Drone, source?: KillSource): void {
  if (!d.alive) return;
  d.alive = false;

  // Skill kills pay more: pulse skill shots double the points, and frozen
  // shatters (risky by design) pay extra and build the multiplier faster.
  // Modifiers stack multiplicatively (pulsing a frozen drone gets both).
  const wasFrozen = d.frozen > 0;
  let pointsScale = 1;
  let multiplierScale = 1;
  if (source === "pulse" || source === "thunder") pointsScale *= SCORING.pulsePointsScale;
  if (wasFrozen) {
    pointsScale *= SCORING.frozenPointsScale;
    multiplierScale *= SCORING.frozenMultiplierScale;
  }

  // OVERDRIVE freeze form: a shattered drone pulls its frozen neighbors along
  const od = world.rules.overdrive;
  if (od && d.odFrozen && wasFrozen) {
    d.odFrozen = false;
    world.overdrive.chainQueue.push({ x: d.x, y: d.y, left: od.forms.freeze.chainMax });
  }

  const points = registerKill(world, d.x, d.y, { pointsScale, multiplierScale });
  world.events.push({
    type: "droneKilled",
    x: d.x,
    y: d.y,
    scale: d.scale,
    wasFrozen,
    source,
    points,
  });
}

export function killDronesInRadius(world: World, x: number, y: number, radius: number): void {
  for (const d of world.drones) {
    if (!d.alive || d.allied) continue;
    const dx = d.x - x;
    const dy = d.y - y;
    const r = radius + droneRadius(d);
    if (dx * dx + dy * dy <= r * r) killDrone(world, d);
  }
}

// --- spawner (port of Unity EnemySpawner: ramps + formations) ---

export function initSpawner(world: World): void {
  // Training Ground: just a couple of gentle drones to warm up against —
  // no formations or assemblies are ever scheduled (updateSpawner skips them).
  if (world.training) {
    for (let i = 0; i < TRAINING.initialBurst; i++) {
      const dir = randDir();
      const r = spawnRadius(world);
      spawnAt(world, dir.x * r, dir.y * r, 0, { speedScale: TRAINING.speedScale });
    }
    return;
  }

  if (mutatorFormationsDisabled()) {
    world.nextFormationDelay = 1e9;
  } else {
    scheduleNextFormation(world);
  }
  world.assemblyTimer = scheduleRange(...ASSEMBLY.intervalRange);
  if (mutatorFloodSurgeActive()) {
    world.floodSurgeTimer = FLOOD_SURGE.openingDelay;
  }
  // Round 5 creature days: starting the countdown at 0 means the very first
  // choreographed event schedules on the first tick, so its own short
  // telegraph (0.4-1.5s, see CREATURE_DAYS) is the only opening delay, no
  // separate "don't open empty" cap needed like the formation-day fix above.
  // MENAGERIE is the one exception: it wants a deliberate reveal beat
  // instead of an instant first creature (see mutators.ts
  // firstCreatureDelayRange), so it overrides this to a fixed seeded delay,
  // drawn once here from the schedule stream, same discipline as every
  // other one-time setup draw in this function.
  const firstCreatureDelay = mutatorFirstCreatureDelayRange();
  world.creatureTimer = firstCreatureDelay !== null ? scheduleRange(...firstCreatureDelay) : 0;
  world.creatureSpawnQueue = [];
  world.creatureLastKind = null;

  // Iron Rain: no gentle burst — the run opens with an immediate mega-wall
  // and the first regular formation lands seconds later.
  if (world.gameMode === "ironrain") {
    world.nextFormationDelay = IRONRAIN.firstFormationDelay;
    const before = world.drones.length; // tag only: no draws
    spawnMegaWallFormation(world, IRONRAIN.pinnedMinutes);
    for (let i = before; i < world.drones.length; i++) world.drones[i].formation = "megawall";
    world.events.push({ type: "formation", kind: "megawall" });
    world.sustainedSpawnCooldown = SPAWNER.formations.postFormationDelay;
    return;
  }

  // Classic breathes before the first formation; new-pilot grace opens even
  // gentler (smaller burst, later first formation) for the first few runs.
  world.nextFormationDelay += SPAWNER.firstFormationExtraDelay + 8 * world.grace;
  // A zero-ambient formation day (GREAT WALL, YEAR OF THE SERPENT) can cap
  // the first delay so the run doesn't sit empty waiting on it (see
  // mutators.ts firstFormationDelayCap; null on every ordinary day).
  const delayCap = mutatorFirstFormationDelayCap();
  if (delayCap !== null) world.nextFormationDelay = Math.min(world.nextFormationDelay, delayCap);
  // opening burst scales with the day's ambient rate so a zero-ambient day
  // (same knob as the ongoing trickle below) truly opens with nothing but
  // the scripted patterns, not a free burst that ignores the override.
  const burst = mutatorFloodSurgeActive()
    ? 0
    : Math.round(SPAWNER.initialBurst * (1 - 0.5 * world.grace) * mutatorAmbientRateScale());
  // opening drones start at the far formation radius for a gentle ramp-in
  for (let i = 0; i < burst; i++) {
    const dir = randDir();
    const r = spawnRadius(world);
    spawnAt(world, dir.x * r, dir.y * r, 0);
  }
}

/** Ambient-spawn damping for grace runs; fades out over the first minute. */
function graceSpawnScale(world: World): number {
  if (world.grace <= 0) return 1;
  return 1 - 0.35 * world.grace * clamp01(1 - world.time / 60);
}

/**
 * Ambient spawns per second the spawner adds right now (the exact rate
 * `updateSpawner` accumulates). Read by the Daily Patrol flight layer
 * (`overdrive.dailyFlight`) to thin the opening by a share of the real rate.
 */
export function ambientSpawnRate(world: World): number {
  return (
    escalate(Math.max(difficultyMinutes(world), mutatorAmbientMinutesFloor()), SPAWNER.spawnsPerSecond) *
    graceSpawnScale(world) *
    mutatorAmbientRateScale()
  );
}

export function updateSpawner(world: World, dt: number): void {
  if (world.phase !== "playing" || world.sandbox) return;

  // Training Ground: a capped, slow ambient trickle — nothing else
  if (world.training) {
    updateTelegraphs(world, dt, 0);
    if (world.drones.length >= TRAINING.maxDrones) {
      world.spawnAccumulator = 0;
      return;
    }
    world.spawnAccumulator += TRAINING.spawnsPerSecond * dt;
    while (world.spawnAccumulator >= 1) {
      world.spawnAccumulator -= 1;
      spawnAmbient(world, 0, 1);
    }
    return;
  }

  const minutes = difficultyMinutes(world);
  world.spawnAccumulator += ambientSpawnRate(world) * dt;

  updateTelegraphs(world, dt, minutes);
  if (!mutatorFormationsDisabled()) handleFormations(world, minutes, dt);

  // Late-run stray-drone trickle on a zero-ambient formation day (GREAT WALL,
  // YEAR OF THE SERPENT (see mutators.ts lateFormationGrowth); zero on every
  // other day and mode). It runs on its own accumulator, ahead of the
  // post-formation cooldown, on purpose: those days fire a formation every
  // ~1.2s late in the run, and each one both zeroes world.spawnAccumulator and
  // re-arms sustainedSpawnCooldown, so a trickle sharing the normal ambient
  // path would be swallowed entirely (measured: exactly zero spawns).
  const lateAmbientRate = mutatorLateAmbientRate(minutes);
  if (lateAmbientRate > 0) {
    world.lateAmbientAccumulator += lateAmbientRate * dt;
    while (world.lateAmbientAccumulator >= 1) {
      world.lateAmbientAccumulator -= 1;
      spawnAmbient(world, minutes, 1);
    }
  }

  if (world.sustainedSpawnCooldown > 0) {
    world.sustainedSpawnCooldown -= dt;
    return;
  }

  while (world.spawnAccumulator >= 1) {
    // Zombie clumping: spend 1..clumpMax of the spawn budget on one pack.
    // The accumulator may dip negative — average rate is unchanged, arrivals
    // just group. Fixed rand draws per pack keep Daily Patrol shared.
    const clump = 1 + Math.floor(rand() * effectiveClumpMax());
    world.spawnAccumulator -= clump;
    spawnAmbient(world, minutes, clump);
  }
}

/** Count down warning glows; pop a drone when one expires. */
function updateTelegraphs(world: World, dt: number, minutes: number): void {
  for (let i = world.spawnTelegraphs.length - 1; i >= 0; i--) {
    const t = world.spawnTelegraphs[i];
    t.timer -= dt;
    if (t.timer <= 0) {
      world.spawnTelegraphs.splice(i, 1);
      const opts = mutatorAmbientSoftCapActive() ? { ambient: true } : undefined;
      // A layer-placed telegraph (the Daily Patrol flight layer) pops with no
      // seeded draw: its count depends on where the pilot is, so it must never
      // move the shared `rand` stream. Engine telegraphs never carry the tag.
      if (t.unseeded) spawnWithJitter(world, t.x, t.y, minutes, 0, opts);
      else spawnAt(world, t.x, t.y, minutes, opts);
      world.events.push({ type: "droneSpawn", x: t.x, y: t.y });
    }
  }
}

/** Place a warning glow at an on-screen point away from the ship. */
function telegraphAt(world: World, x: number, y: number, duration: number): void {
  world.spawnTelegraphs.push({ x, y, timer: duration, duration });
}

function telegraphAmbient(world: World, count = 1): void {
  const cfg = SPAWNER.telegraph;
  const open = openingScale(world.time, world.gameMode);
  const minDist = lerp(OPENING.telegraphMinDistance, cfg.minDistanceFromShip, open);
  // BLACKOUT: warnings stay, but the reaction window shrinks (see mutators.ts).
  const duration =
    cfg.duration * mutatorTelegraphDurationScale() * lerp(OPENING.telegraphDurationScale, 1, open);
  const hw = world.viewW / 2 - cfg.edgeInset;
  const hh = world.viewH / 2 - cfg.edgeInset;
  // fixed number of draws (ship position must not advance the seeded stream
  // differently per player); take the first candidate far enough away.
  // If the view is too small for minDist (THE PIT), keep the farthest of the 10.
  let x = 0;
  let y = 0;
  let found = false;
  let bestX = 0;
  let bestY = 0;
  let bestDist2 = -1;
  for (let attempt = 0; attempt < 10; attempt++) {
    const cx = randRange(-hw, hw);
    const cy = randRange(-hh, hh);
    const dx = cx - world.ship.x;
    const dy = cy - world.ship.y;
    const dist2 = dx * dx + dy * dy;
    if (dist2 > bestDist2) {
      bestDist2 = dist2;
      bestX = cx;
      bestY = cy;
    }
    if (found) continue;
    x = cx;
    y = cy;
    if (dist2 >= minDist ** 2) found = true;
  }
  if (!found) {
    x = bestX;
    y = bestY;
  }
  telegraphAt(world, x, y, duration);
  // pack members glow in around the anchor (clamped inside the view)
  for (let i = 1; i < count; i++) {
    const a = rand() * Math.PI * 2;
    const r = SPAWNER.clumpRadius * (0.4 + 0.6 * rand());
    const px = clamp(x + Math.cos(a) * r, -hw, hw);
    const py = clamp(y + Math.sin(a) * r, -hh, hh);
    telegraphAt(world, px, py, duration);
  }
}

function spawnAt(
  world: World,
  x: number,
  y: number,
  minutes: number,
  opts?: { scale?: number; speedScale?: number; ambient?: boolean },
): Drone | null {
  // draw before the cap checks so a capped run consumes the same layout rolls
  const jitter = (rand() - 0.5) * 2 * SPAWNER.scaleJitter;
  return spawnWithJitter(world, x, y, minutes, jitter, opts);
}

/** `spawnAt` after its one seeded draw: the size jitter is given, nothing is drawn here. */
function spawnWithJitter(
  world: World,
  x: number,
  y: number,
  minutes: number,
  jitter: number,
  opts?: { scale?: number; speedScale?: number; ambient?: boolean },
): Drone | null {
  if (world.drones.length >= SPAWNER.maxDrones) return null;
  // ambient relief valve: a field silted up with loose singles stops taking
  // more of them (formations/assemblies still deliver their patterns)
  if (opts?.ambient && countFreeDrones(world) >= effectiveAmbientSoftCap()) return null;
  // the clamp covers formation sizes too, so a pinned clamp = one size for all
  const [clampMin, clampMax] = effectiveScaleClamp();
  const scale = clamp(opts?.scale ?? 0.6 + jitter, clampMin, clampMax);
  const speedMult =
    Math.max(0.1, escalate(minutes, SPAWNER.speedMultiplier)) * (opts?.speedScale ?? 1);
  const drone = createDrone(x, y, scale, speedMult);
  world.drones.push(drone);
  return drone;
}

/** Direct spawn for the tutorial sandbox: fixed size, fixed (gentle) speed. */
export function spawnDroneDirect(
  world: World,
  x: number,
  y: number,
  scale = 0.9,
  speedMultiplier = 0.8,
): Drone {
  const drone = createDrone(x, y, scale, speedMultiplier);
  world.drones.push(drone);
  return drone;
}

/** Formation distance from the ship: outside the view no matter the aspect. */
export function spawnRadius(world: World): number {
  return Math.max(SPAWNER.minSpawnRadius, halfDiagonal(world) + 1.5);
}

/**
 * Ambient spawns: most telegraph on-screen (red fade-in, then pop) so danger
 * is visible and dodgeable; the rest sneak in from just past the view edge to
 * keep the radar chevrons honest. Packs (count > 1) gather around one anchor
 * so the crowd arrives in blobs with lanes between them.
 */
function spawnAmbient(world: World, minutes: number, count = 1): void {
  // Test-only marker (no visual/audio effect, never handled in main.ts's
  // drainEvents, same pattern as pickupSpawn): lets sim-test confirm a
  // zero-ambient day (GREAT WALL, YEAR OF THE SERPENT) really produces none.
  world.events.push({ type: "ambientSpawn", x: world.ship.x, y: world.ship.y });
  if (rand() < mutatorTelegraphRatio()) {
    telegraphAmbient(world, count);
    return;
  }

  const shipDist = (p: { x: number; y: number }): number =>
    Math.hypot(p.x - world.ship.x, p.y - world.ship.y);

  // fixed number of draws (see telegraphAmbient); keep the farthest candidate
  // once one clears the minimum ship distance
  const edgeMargin = openingEdgeMargin(world);
  let best = randomEdgePoint(world, edgeMargin);
  let bestDist = shipDist(best);
  for (let attempt = 0; attempt < 8; attempt++) {
    const p = randomEdgePoint(world, edgeMargin);
    if (bestDist >= SPAWNER.minDistanceFromShip) continue;
    const dist = shipDist(p);
    if (dist > bestDist) {
      best = p;
      bestDist = dist;
    }
  }
  const capOpts = mutatorAmbientSoftCapActive() ? { ambient: true } : undefined;
  spawnAt(world, best.x, best.y, minutes, capOpts);
  for (let i = 1; i < count; i++) {
    const a = rand() * Math.PI * 2;
    const r = SPAWNER.clumpRadius * (0.4 + 0.6 * rand());
    spawnAt(world, best.x + Math.cos(a) * r, best.y + Math.sin(a) * r, minutes, capOpts);
  }
}

/** Minimum ship standoff for THE FLOOD edge pops (world units). */
export const FLOOD_SHIP_STANDOFF = 3.0;

/** THE FLOOD metronome pop: one drone from a random edge. Always consumes
 * the same draws (edge + spawnAt jitter) even if the field is already full.
 * If the edge point is within FLOOD_SHIP_STANDOFF of the ship, the drone spawns
 * deterministically on the opposite edge (-x, -y) with zero extra RNG draws;
 * the returned anchor stays the seeded point so the beat script is invariant. */
export function spawnFloodPop(world: World, minutes: number): { x: number; y: number } {
  const p = randomEdgePoint(world, openingEdgeMargin(world));
  const dx = p.x - world.ship.x;
  const dy = p.y - world.ship.y;
  const tooClose = dx * dx + dy * dy < FLOOD_SHIP_STANDOFF * FLOOD_SHIP_STANDOFF;
  spawnAt(world, tooClose ? -p.x : p.x, tooClose ? -p.y : p.y, minutes);
  return p;
}

// --- formations ---

/** Formations start big and reach full size fast (swarmy by ~20s). */
function formationIntensity(minutes: number): number {
  return lerp(0.75, 1, clamp(minutes, 0, 1));
}

/** Past the ramp, formations keep growing: +1 enemy per N minutes, capped. */
function formationCountBonus(minutes: number): number {
  const cfg = SPAWNER.formations;
  return Math.min(cfg.maxCountBonus, Math.floor(minutes / cfg.countGrowthMinutes));
}

/**
 * Weighted formation pick; heavier patterns only enter the pool later.
 * Iron Rain uses its own wall-heavy weights (and its pinned minutes unlock
 * the whole roster from second zero).
 */
function rollFormationKind(world: World, minutes: number): FormationKind {
  const cfg = SPAWNER.formations;
  const mutatorWeights = mutatorFormationWeights();
  const weights =
    world.gameMode === "ironrain"
      ? IRONRAIN.formationWeights
      : mutatorWeights ?? cfg.weights;
  // Iron Rain's pinned minutes already unlock the whole roster from second
  // zero (see the comment above); a Daily Mutator that fully replaces the
  // weight table (GREAT WALL, YEAR OF THE SERPENT) gets the same bypass.
  // The day's curated diet already IS the gate, so stacking the normal
  // "heavier patterns unlock over time" ramp on top risks an empty pool (and
  // a silently fizzled formation) before the one allowed kind's own
  // minMinutes clears (serpent's is 18s, with no wall/megawall to
  // pinch-hit since every other weight is zeroed by the override).
  const gateBypassed = world.gameMode === "ironrain" || mutatorWeights !== null;
  const pool = (Object.keys(weights) as FormationKind[]).filter(
    (kind) => gateBypassed || minutes >= (cfg.minMinutes[kind] ?? 0),
  );

  let total = 0;
  for (const kind of pool) total += weights[kind];

  let roll = scheduleRand() * total;
  for (const kind of pool) {
    roll -= weights[kind];
    if (roll <= 0) return kind;
  }
  return pool[pool.length - 1];
}

function handleFormations(world: World, minutes: number, dt: number): void {
  world.formationTimer += dt;
  if (world.formationTimer < world.nextFormationDelay) return;

  const kind = rollFormationKind(world, minutes);
  world.events.push({ type: "formation", kind });
  const dronesBefore = world.drones.length; // tag only: no draws
  switch (kind) {
    case "line":
      spawnLineFormation(world, minutes);
      break;
    case "ring":
      spawnRingFormation(world, minutes);
      break;
    case "burst":
      spawnBurstFormation(world, minutes);
      break;
    case "wall":
      spawnWallFormation(world, minutes);
      break;
    case "serpent":
      spawnSerpentFormation(world, minutes);
      break;
    case "pincer":
      spawnPincerFormation(world, minutes);
      break;
    case "corners":
      spawnCornersFormation(world, minutes);
      break;
    case "tightring":
      spawnRingAt(world, minutes, SPAWNER.formations.tightring);
      break;
    case "swarm":
      spawnSwarmFormation(world, minutes);
      break;
    case "megawall":
      spawnMegaWallFormation(world, minutes);
      break;
  }
  for (let i = dronesBefore; i < world.drones.length; i++) world.drones[i].formation = kind;

  world.spawnAccumulator = 0;
  world.sustainedSpawnCooldown = SPAWNER.formations.postFormationDelay;
  scheduleNextFormation(world);
}

/** Formations come faster over time: the interval shrinks toward a floor. */
function scheduleNextFormation(world: World): void {
  world.formationTimer = 0;
  const cfg = SPAWNER.formations;
  const minutes = difficultyMinutes(world);
  const t = clamp01(minutes / cfg.intervalRampMinutes);
  const min = lerp(cfg.intervalRange[0], cfg.intervalFloor[0], t);
  const max = lerp(cfg.intervalRange[1], cfg.intervalFloor[1], t);
  // A zero-ambient formation day keeps tightening past the ramp instead of
  // plateauing on the floor (see mutators.ts lateFormationGrowth); 1x on
  // every ordinary day and mode.
  const scale = mutatorFormationIntervalScale() * mutatorLateFormationIntervalScale(minutes);
  world.nextFormationDelay = scheduleRange(min, max) * scale;
}

/** A sweeping line of drones approaching from one off-screen direction. */
function spawnLineFormation(world: World, minutes: number): void {
  const { spacing } = SPAWNER.formations.line;
  const count =
    Math.max(2, Math.round(SPAWNER.formations.line.count * formationIntensity(minutes))) +
    formationCountBonus(minutes);
  const dir = randDir();
  const dist = spawnRadius(world) + 1;
  const cx = world.ship.x + dir.x * dist;
  const cy = world.ship.y + dir.y * dist;
  const tx = -dir.y;
  const ty = dir.x;
  const half = (count - 1) / 2;

  for (let i = 0; i < count; i++) {
    const off = (i - half) * spacing;
    spawnAt(world, cx + tx * off, cy + ty * off, minutes);
  }
}

/**
 * The ring closes in ON-screen: a circle of warnings around the player with
 * one second to escape through a gap before it materializes. Also drives the
 * tight-ring variant (smaller radius, more drones).
 */
function spawnRingAt(
  world: World,
  minutes: number,
  cfg: { count: number; radius: number; telegraphDuration: number },
): void {
  const count =
    Math.max(3, Math.round(cfg.count * formationIntensity(minutes))) +
    formationCountBonus(minutes);
  const startAngle = rand() * Math.PI * 2;
  const maxCx = Math.max(0, world.viewW / 2 - cfg.radius);
  const maxCy = Math.max(0, world.viewH / 2 - cfg.radius);
  const cx = clamp(world.ship.x, -maxCx, maxCx);
  const cy = clamp(world.ship.y, -maxCy, maxCy);
  const minShipDist = cfg.radius * 0.95;
  const minShipDistSq = minShipDist * minShipDist;

  for (let i = 0; i < count; i++) {
    const a = startAngle + (Math.PI * 2 * i) / count;
    const ox = Math.cos(a) * cfg.radius;
    const oy = Math.sin(a) * cfg.radius;
    let tx = cx + ox;
    let ty = cy + oy;
    // When clamping the ring center pulls the wall-side arc onto a wall-hugging
    // ship, mirror that telegraph onto the opposite arc of the same on-screen circle.
    const ddx = tx - world.ship.x;
    const ddy = ty - world.ship.y;
    if (ddx * ddx + ddy * ddy < minShipDistSq) {
      tx = cx - ox;
      ty = cy - oy;
    }
    telegraphAt(world, tx, ty, cfg.telegraphDuration);
  }
  world.events.push({ type: "ringWarning" });
}

function spawnRingFormation(world: World, minutes: number): void {
  spawnRingAt(world, minutes, SPAWNER.formations.ring);
}

/** A dense swarm bursting in from a single off-screen point. */
function spawnBurstFormation(world: World, minutes: number): void {
  const { spreadRadius } = SPAWNER.formations.burst;
  const count =
    Math.max(3, Math.round(SPAWNER.formations.burst.count * formationIntensity(minutes))) +
    formationCountBonus(minutes);
  const dir = randDir();
  const dist = spawnRadius(world) + spreadRadius;
  const ox = world.ship.x + dir.x * dist;
  const oy = world.ship.y + dir.y * dist;

  for (let i = 0; i < count; i++) {
    const off = randInCircle();
    spawnAt(world, ox + off.x * spreadRadius, oy + off.y * spreadRadius, minutes);
  }
}

/**
 * A formation cut short by the drone cap (SPAWNER.maxDrones) used to skip its
 * remaining layout draws. How full the field is depends on what the pilot has
 * killed, so the Daily flight spends them anyway and the rest of the day stays
 * the same for everyone. Every other run keeps the old cut (no draws).
 */
function fullFieldDraws(world: World, n: number): void {
  if (world.flightCourse) for (let i = 0; i < n; i++) rand();
}

/**
 * The Daily flight's wander phase for a scripted drone, on jitterSeed's own
 * 0..100 scale, read off a direction its formation already drew. A drone's
 * jitterSeed comes from the sim sequence, which has moved further for a pilot
 * who met more drones, so the same serpent curved differently for two pilots.
 * No new draw. Every other run keeps jitterSeed (undefined here).
 */
function layoutPhase(world: World, v: { x: number; y: number }): number | undefined {
  if (!world.flightCourse) return undefined;
  return (Math.atan2(v.y, v.x) / (Math.PI * 2) + 0.5) * 100;
}

/** Which arena edge a wall marches in from. */
type WallSide = 0 | 1 | 2 | 3; // left, right, bottom, top

/**
 * One wall of drones spanning an arena edge (minus escape gaps), marching
 * straight across on a fixed heading. Uniform size so the line stays a line;
 * the script releases back to homing once the wall has fully crossed.
 */
function spawnWallSpan(
  world: World,
  minutes: number,
  side: WallSide,
  cfg: { spacing: number; gapSize: number; scale: number; speedScale: number },
  opts?: { rows?: number; rowOffset?: number; gapCount?: number },
): void {
  const margin = SPAWNER.edgeMargin + 0.5;
  const hw = world.viewW / 2;
  const hh = world.viewH / 2;
  const alongX = side >= 2; // bottom/top walls span the x axis
  const span = alongX ? world.viewW : world.viewH;
  // Iron Rain packs walls tighter and shrinks the escape gaps
  const ironrain = world.gameMode === "ironrain";
  const spacingScale = ironrain ? IRONRAIN.wallSpacingScale : 1;
  const gapScale = ironrain ? IRONRAIN.wallGapScale : 1;
  // early walls are sparser, tightening to full density by the 3-minute mark
  const spacing = (cfg.spacing * spacingScale) / formationIntensity(minutes);
  const gapSize = cfg.gapSize * gapScale;

  // player-sized escape gaps, spread across the span (shared by every row so
  // multi-row walls stay threadable)
  const gapCount = opts?.gapCount ?? (span > 12 ? 2 : 1);
  const gaps: number[] = [];
  for (let g = 0; g < gapCount; g++) {
    gaps.push(randRange(-span * 0.4, span * 0.4));
  }

  const rows = opts?.rows ?? 1;
  const rowOffset = opts?.rowOffset ?? 0;

  const dirX = side === 0 ? 1 : side === 1 ? -1 : 0;
  const dirY = side === 2 ? 1 : side === 3 ? -1 : 0;
  const startX = side === 0 ? -hw - margin : side === 1 ? hw + margin : 0;
  const startY = side === 2 ? -hh - margin : side === 3 ? hh + margin : 0;

  const crossDist =
    (alongX ? world.viewH : world.viewW) + 2 * margin + 0.5 + rowOffset * (rows - 1);
  const speed =
    DRONE.baseSpeed *
    Math.max(0.1, escalate(minutes, SPAWNER.speedMultiplier)) *
    cfg.speedScale *
    droneSizeSpeedFactor(cfg.scale);
  const timer = crossDist / speed;

  const count = Math.floor(span / spacing) + 1;
  const half = (count - 1) / 2;
  for (let row = 0; row < rows; row++) {
    // trailing rows start further behind the leading edge, staggered half a
    // step sideways so the wall reads as a thick lattice, not stacked lines
    const back = rowOffset * row;
    const sideStagger = (row % 2) * spacing * 0.5;
    for (let i = 0; i < count; i++) {
      const off = (i - half) * spacing + sideStagger;
      if (gaps.some((g) => Math.abs(off - g) < gapSize / 2)) continue;
      const x = alongX ? off : startX - dirX * back;
      const y = alongX ? startY - dirY * back : off;
      const d = spawnAt(world, x, y, minutes, { scale: cfg.scale, speedScale: cfg.speedScale });
      if (!d) {
        if (world.flightCourse) continue; // full field: see fullFieldDraws
        return;
      }
      d.scriptMode = "straight";
      d.scriptDirX = dirX;
      d.scriptDirY = dirY;
      d.scriptTimer = timer;
    }
  }
}

/**
 * Iron Rain only: occasionally a wall spawns with NO escape gap — the only
 * way through is a power (shockwave, starshell, shield, afterburner). Iron
 * Rain never runs seeded (Daily Patrol is Classic-only), so simRand is
 * safe here.
 */
function rollGapless(world: World): { gapCount: number } | undefined {
  if (world.gameMode !== "ironrain") return undefined;
  return simRand() < IRONRAIN.gaplessWallChance ? { gapCount: 0 } : undefined;
}

/** A dot wall sweeps across the arena from one random edge. */
function spawnWallFormation(world: World, minutes: number): void {
  const side = Math.floor(rand() * 4) as WallSide;
  spawnWallSpan(world, minutes, side, SPAWNER.formations.wall, rollGapless(world));
  world.events.push({ type: "ringWarning" });
}

/** Two walls converge from opposite edges — thread a gap or die. */
function spawnPincerFormation(world: World, minutes: number): void {
  const cfg = SPAWNER.formations.pincer;
  if (rand() < 0.5) {
    spawnWallSpan(world, minutes, 0, cfg);
    spawnWallSpan(world, minutes, 1, cfg);
  } else {
    spawnWallSpan(world, minutes, 2, cfg);
    spawnWallSpan(world, minutes, 3, cfg);
  }
  world.events.push({ type: "ringWarning" });
}

/**
 * A dotted train: the head carves a smooth-noise curve toward the player
 * while the body trails behind it; the whole train releases to homing when
 * the head's script expires.
 */
function spawnSerpentFormation(world: World, minutes: number): void {
  const cfg = SPAWNER.formations.serpent;
  const count =
    Math.max(6, Math.round(cfg.count * formationIntensity(minutes))) +
    formationCountBonus(minutes);
  const dir = randDir();
  const dist = spawnRadius(world);
  const hx = world.ship.x + dir.x * dist;
  const hy = world.ship.y + dir.y * dist;
  const aim = Math.atan2(world.ship.y - hy, world.ship.x - hx) + randRange(-0.4, 0.4);
  const hdx = Math.cos(aim);
  const hdy = Math.sin(aim);

  const head = spawnAt(world, hx, hy, minutes, { scale: cfg.scale, speedScale: cfg.speedScale });
  if (!head) {
    fullFieldDraws(world, count - 1);
    return;
  }
  head.scriptMode = "straight";
  head.scriptDirX = hdx;
  head.scriptDirY = hdy;
  head.scriptTimer = cfg.duration;
  head.scriptWander = cfg.wander;
  head.scriptPhase = layoutPhase(world, dir);

  let prev = head;
  for (let i = 1; i < count; i++) {
    const seg = spawnAt(world, hx - hdx * cfg.spacing * i, hy - hdy * cfg.spacing * i, minutes, {
      scale: cfg.scale,
      speedScale: cfg.speedScale,
    });
    if (!seg) {
      fullFieldDraws(world, count - 1 - i);
      break;
    }
    seg.scriptMode = "follow";
    seg.followTarget = prev;
    seg.scriptTimer = cfg.duration + 0.5 + i * 0.05;
    prev = seg;
  }
}

/**
 * The big one: a slow, 3-row-thick wall spanning the whole arena with a
 * single narrow gap. Thread the gap or blast a hole with a power.
 */
function spawnMegaWallFormation(world: World, minutes: number): void {
  const cfg = SPAWNER.formations.megawall;
  const side = Math.floor(rand() * 4) as WallSide;
  spawnWallSpan(world, minutes, side, cfg, {
    rows: cfg.rows,
    rowOffset: cfg.rowOffset,
    gapCount: rollGapless(world) ? 0 : 1,
  });
  world.events.push({ type: "ringWarning" });
}

/**
 * A loose school of drones drifting across the arena as one organic blob:
 * every drone shares roughly the same heading (through the player) with a
 * little individual wander, then the school releases to homing.
 */
function spawnSwarmFormation(world: World, minutes: number): void {
  const cfg = SPAWNER.formations.swarm;
  const count =
    Math.max(8, Math.round(cfg.count * formationIntensity(minutes))) +
    formationCountBonus(minutes);
  const dir = randDir();
  const dist = spawnRadius(world) + cfg.spreadRadius;
  const cx = world.ship.x + dir.x * dist;
  const cy = world.ship.y + dir.y * dist;
  const aim = Math.atan2(world.ship.y - cy, world.ship.x - cx);

  // release as the school passes the player so it re-forms into a hunt
  const speed =
    DRONE.baseSpeed *
    Math.max(0.1, escalate(minutes, SPAWNER.speedMultiplier)) *
    cfg.speedScale *
    droneSizeSpeedFactor(cfg.scale);
  const timer = (dist + 5) / speed;

  for (let i = 0; i < count; i++) {
    const off = randInCircle();
    const d = spawnAt(
      world,
      cx + off.x * cfg.spreadRadius,
      cy + off.y * cfg.spreadRadius,
      minutes,
      { scale: cfg.scale, speedScale: cfg.speedScale },
    );
    if (!d) {
      if (!world.flightCourse) return;
      fullFieldDraws(world, 2); // this one's heading and timer, below
      continue;
    }
    const a = aim + randRange(-0.18, 0.18);
    d.scriptMode = "straight";
    d.scriptDirX = Math.cos(a);
    d.scriptDirY = Math.sin(a);
    d.scriptTimer = timer * randRange(0.9, 1.1);
    d.scriptWander = cfg.wander;
    d.scriptPhase = layoutPhase(world, off);
  }
}

// --- drone evolutions (crowded drones fuse into creatures with new behavior) ---

/** Current drone speed baseline for evolution steering/travel. */
function assemblyBaseSpeed(world: World): number {
  return (
    DRONE.baseSpeed *
    Math.max(0.1, escalate(difficultyMinutes(world), SPAWNER.speedMultiplier))
  );
}

function disbandAssembly(world: World, a: Assembly): void {
  for (const m of a.members) m.assembly = null;
  const i = world.assemblies.indexOf(a);
  if (i >= 0) world.assemblies.splice(i, 1);
}

/**
 * Violent end: the creature bursts back into ordinary drones, flung outward
 * from the anchor as brief straight-line shrapnel before resuming homing.
 * Burst timing/member counts are player-dependent, so all randomness here
 * stays on simRand: touching the seeded streams would desync Daily
 * Patrol runs (variable draws per run).
 */
function burstAssembly(
  world: World,
  a: Assembly,
  speedScale: number,
  scatterTime: number,
): void {
  for (const m of a.members) {
    m.assembly = null;
    const dx = m.x - a.x;
    const dy = m.y - a.y;
    const len = Math.hypot(dx, dy);
    let dirX: number;
    let dirY: number;
    if (len > 0.05) {
      dirX = dx / len;
      dirY = dy / len;
    } else {
      const ang = simRand() * Math.PI * 2;
      dirX = Math.cos(ang);
      dirY = Math.sin(ang);
    }
    m.scriptMode = "straight";
    m.scriptDirX = dirX;
    m.scriptDirY = dirY;
    m.scriptTimer = scatterTime * (0.85 + simRand() * 0.3);
    m.scriptSpeedScale = speedScale;
    m.scriptWander = 0;
  }
  a.members.length = 0;
  world.events.push({ type: "assemblyBurst", x: a.x, y: a.y, kind: a.kind });
  const i = world.assemblies.indexOf(a);
  if (i >= 0) world.assemblies.splice(i, 1);
}

/** A member's world-space slot: local (slotX along heading, slotY perp) rotated into the travel frame. */
function slotWorldOffset(a: Assembly, d: Drone): { x: number; y: number } {
  const theta = Math.atan2(a.dirY, a.dirX) + (a.kind === "wheel" ? a.spin : 0);
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const sx = d.slotX ?? 0;
  const sy = d.slotY ?? 0;
  return { x: sx * cos - sy * sin, y: sx * sin + sy * cos };
}

/**
 * Conscript free ambient drones near a random seed into an evolved creature
 * (lance bar, rolling wheel, hunter vee, or bomb slab).
 * Member selection depends on the local drone layout (player-dependent), so
 * it uses positions + simRand and never touches the seeded streams.
 */
function tryFormAssembly(world: World, count: number, kind: AssemblyKind): void {
  const free = world.drones.filter(
    (d) => d.alive && !d.scriptMode && !d.assembly && d.frozen <= 0 && !nearestFlare(world, d),
  );
  if (free.length < ASSEMBLY.minMembers) return;

  const seed = free[Math.floor(simRand() * free.length)];
  const members = free
    .filter((d) => Math.hypot(d.x - seed.x, d.y - seed.y) <= ASSEMBLY.gatherRadius)
    .sort(
      (a, b) =>
        Math.hypot(a.x - seed.x, a.y - seed.y) - Math.hypot(b.x - seed.x, b.y - seed.y),
    )
    .slice(0, count);
  if (members.length < ASSEMBLY.minMembers) return;

  let cx = 0;
  let cy = 0;
  for (const m of members) {
    cx += m.x;
    cy += m.y;
  }
  cx /= members.length;
  cy /= members.length;

  const aimLen = Math.hypot(world.ship.x - cx, world.ship.y - cy) || 1;
  const aimX = (world.ship.x - cx) / aimLen;
  const aimY = (world.ship.y - cy) / aimLen;

  const assembly: Assembly = {
    kind,
    phase: "form",
    timer: ASSEMBLY.formTime,
    members,
    x: cx,
    y: cy,
    dirX: aimX,
    dirY: aimY,
    speed: 0,
    radius: 1,
    bounces: 0,
    spin: 0,
  };

  const slots = assemblySlots(kind, members.length);
  members.forEach((d, i) => {
    d.assembly = assembly;
    d.slotX = slots[i].x;
    d.slotY = slots[i].y;
  });
  assembly.radius = assemblyRadiusFor(kind, members.length);

  world.assemblies.push(assembly);
  world.events.push({ type: "assembly", x: cx, y: cy, kind });
}

/**
 * Slot offsets in the assembly's travel frame (slotX along the heading,
 * slotY perpendicular) for a given kind + member count. Shared by conscribed
 * assemblies (tryFormAssembly) and direct-spawned ones (spawnAssemblyDirect,
 * see creatures.ts) so both paths produce byte-identical shapes.
 */
function assemblySlots(kind: AssemblyKind, count: number): { x: number; y: number }[] {
  const half = (count - 1) / 2;
  const ringRadius = Math.max(1.1, (count * ASSEMBLY.spacing) / (Math.PI * 2));
  const cols = Math.max(2, Math.ceil(Math.sqrt(count)));
  const rows = Math.ceil(count / cols);
  const slots: { x: number; y: number }[] = [];
  for (let i = 0; i < count; i++) {
    let sx: number;
    let sy: number;
    switch (kind) {
      case "hunter": {
        // arrowhead pointing along the travel direction: tip first
        const row = Math.ceil(i / 2);
        const side = i === 0 ? 0 : i % 2 === 1 ? 1 : -1;
        sx = -row * ASSEMBLY.spacing * 0.9;
        sy = side * row * ASSEMBLY.spacing * 0.75;
        break;
      }
      case "wheel": {
        const a = (i / count) * Math.PI * 2;
        sx = Math.cos(a) * ringRadius;
        sy = Math.sin(a) * ringRadius;
        break;
      }
      case "bomb": {
        // a dense slab, packed tighter than any other shape
        const col = i % cols;
        const row = Math.floor(i / cols);
        sx = (row - (rows - 1) / 2) * ASSEMBLY.spacing * 0.7;
        sy = (col - (cols - 1) / 2) * ASSEMBLY.spacing * 0.7;
        break;
      }
      default: {
        // lance: broadside bar, perpendicular to the travel direction
        sx = 0;
        sy = (i - half) * ASSEMBLY.spacing;
      }
    }
    slots.push({ x: sx, y: sy });
  }
  return slots;
}

/** Shape half-extent for a given kind + member count (for wall bounces). */
function assemblyRadiusFor(kind: AssemblyKind, count: number): number {
  const half = (count - 1) / 2;
  const ringRadius = Math.max(1.1, (count * ASSEMBLY.spacing) / (Math.PI * 2));
  const cols = Math.max(2, Math.ceil(Math.sqrt(count)));
  const rows = Math.ceil(count / cols);
  switch (kind) {
    case "wheel":
      return ringRadius;
    case "hunter":
      return Math.ceil((count - 1) / 2) * ASSEMBLY.spacing * 0.9;
    case "bomb":
      return (Math.max(cols, rows) / 2) * ASSEMBLY.spacing * 0.7;
    default:
      return half * ASSEMBLY.spacing;
  }
}

/**
 * Population valve for the drone cap: silently retire up to `n` drones that
 * belong to no live creature, farthest from the ship first, so a scheduled
 * creature always has room to arrive. Frozen drones are spared (the pilot paid
 * for those shatters). Not a kill: no score, no multiplier, no event.
 */
function retireDistantFreeDrones(world: World, n: number): void {
  const loose = world.drones
    .filter((d) => d.alive && !d.assembly && d.frozen <= 0 && !nearestFlare(world, d))
    .sort(
      (a, b) =>
        Math.hypot(b.x - world.ship.x, b.y - world.ship.y) -
        Math.hypot(a.x - world.ship.x, a.y - world.ship.y),
    )
    .slice(0, n);
  for (const d of loose) {
    d.alive = false;
    const i = world.drones.indexOf(d);
    if (i >= 0) world.drones.splice(i, 1);
  }
}

/**
 * Round 5 Daily Mutator (creature days): spawn an assembly FULLY FORMED.
 * Member drones are created directly at their rotated slot positions around
 * `anchorX,anchorY` and bound to the assembly immediately, skipping the
 * gather/conscription phase entirely. Everything about WHERE/WHEN this event
 * happens was already decided on the seeded streams by the caller
 * (creatures.ts); this function only touches simRand via createDrone's
 * cosmetic spin/jitter, same as every other drone-creation path.
 *
 * `speedScale` is the creature day's late-growth pace multiplier (see
 * creatures.ts lateSpeedScale): the drone baseline speed ramp is deliberately
 * near-flat, so this is what makes a late-run creature actually move faster
 * than an early-run one. 1 = the kind's normal ASSEMBLY.kinds speed.
 */
export function spawnAssemblyDirect(
  world: World,
  minutes: number,
  kind: AssemblyKind,
  count: number,
  anchorX: number,
  anchorY: number,
  dirX: number,
  dirY: number,
  speedScale = 1,
): void {
  // Late growth (2026-08-11) made the drone cap genuinely reachable on these
  // days (a 10-minute run peaks in the 300-500 range against SPAWNER.maxDrones
  // 550, where it used to peak near 100), and skipping a scheduled creature
  // would make the shared daily script depend on how much the pilot had
  // killed. So clear space instead: retire the loose leftovers farthest from
  // the ship (drones shed by earlier creatures, no longer part of any shape).
  // No score, no kill event: this is a population valve, not a reward.
  const overflow = world.drones.length + count - SPAWNER.maxDrones;
  if (overflow > 0) retireDistantFreeDrones(world, overflow);
  // nothing loose left to clear (every drone is in a live shape): the cap wins
  if (world.drones.length + count > SPAWNER.maxDrones) return;

  const slots = assemblySlots(kind, count);
  const theta = Math.atan2(dirY, dirX);
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const [clampMin, clampMax] = effectiveScaleClamp();
  const scale = clamp(0.6, clampMin, clampMax);
  const speedMult = Math.max(0.1, escalate(minutes, SPAWNER.speedMultiplier));

  const members: Drone[] = [];
  for (const slot of slots) {
    const wx = slot.x * cos - slot.y * sin;
    const wy = slot.x * sin + slot.y * cos;
    const d = createDrone(anchorX + wx, anchorY + wy, scale, speedMult);
    world.drones.push(d);
    members.push(d);
  }

  const assembly: Assembly = {
    kind,
    phase: "active", // fully formed already: no gather telegraph to wait through
    timer: 0,
    members,
    x: anchorX,
    y: anchorY,
    dirX,
    dirY,
    speed: 0,
    radius: assemblyRadiusFor(kind, count),
    bounces: 0,
    spin: 0,
  };

  const base = assemblyBaseSpeed(world) * speedScale;
  const K = ASSEMBLY.kinds;
  switch (kind) {
    case "lance":
      assembly.timer = K.lance.duration;
      assembly.speed = base * K.lance.speedScale;
      break;
    case "wheel":
      assembly.timer = K.wheel.duration;
      assembly.speed = base * K.wheel.speedScale;
      break;
    case "hunter":
      assembly.timer = K.hunter.duration;
      assembly.speed = base * K.hunter.speedScale;
      break;
    case "bomb":
      assembly.timer = K.bomb.fuse;
      assembly.speed = base * K.bomb.speedScale;
      break;
  }

  members.forEach((d, i) => {
    d.assembly = assembly;
    d.slotX = slots[i].x;
    d.slotY = slots[i].y;
  });

  world.assemblies.push(assembly);
  world.events.push({ type: "assembly", x: anchorX, y: anchorY, kind });
}

/** Move a member toward its (rotated) slot, capped at `speed`; updates vx/vy. */
function steerMemberToSlot(a: Assembly, d: Drone, speed: number, dt: number): void {
  const off = slotWorldOffset(a, d);
  const tx = a.x + off.x - d.x;
  const ty = a.y + off.y - d.y;
  const dist = Math.hypot(tx, ty);
  const step = Math.min(dist, speed * dt);
  if (dist > 0.001) {
    d.x += (tx / dist) * step;
    d.y += (ty / dist) * step;
    d.vx = (tx / dist) * (step / dt);
    d.vy = (ty / dist) * (step / dt);
  } else {
    d.vx = a.speed * a.dirX;
    d.vy = a.speed * a.dirY;
  }
}

/** Reflect the anchor heading off the arena walls; returns true on a bounce. */
function bounceAssembly(world: World, a: Assembly, margin: number): boolean {
  const hw = world.viewW / 2 - margin;
  const hh = world.viewH / 2 - margin;
  let bounced = false;
  if ((a.x < -hw && a.dirX < 0) || (a.x > hw && a.dirX > 0)) {
    a.dirX = -a.dirX;
    bounced = true;
  }
  if ((a.y < -hh && a.dirY < 0) || (a.y > hh && a.dirY > 0)) {
    a.dirY = -a.dirY;
    bounced = true;
  }
  if (bounced) a.bounces++;
  return bounced;
}

/**
 * Evolution lifecycle. The event timer + kind/count rolls ride the seeded
 * schedule stream with a fixed number of draws per event (gated after the
 * draws), so Daily Patrol runs fire identical evolution events for everyone.
 * The crowd-pressure trigger below is simRand-only (player-dependent).
 */
export function updateAssemblies(world: World, dt: number): void {
  if (world.sandbox || world.training) return;

  if (world.phase !== "playing") {
    // death: release everyone so the swarm drifts naturally during the cinematic
    while (world.assemblies.length > 0) disbandAssembly(world, world.assemblies[0]);
    return;
  }

  const kinds: AssemblyKind[] = ["lance", "wheel", "hunter", "bomb"];

  const maxConcurrent = effectiveAssemblyMaxConcurrent();

  // Round 5: on a forced-creature day (single-kind, or MENAGERIE's mixed-
  // kind choreography), updateCreatureChoreography (creatures.ts) owns
  // spawning entirely: conscription and the crowd-pressure valve stay off
  // so the scripted schedule isn't diluted by leftover evolutions. Every
  // other day/mode behaves exactly as before.
  const directSpawnActive = mutatorForceAssemblyKind() !== null || mutatorMenagerieActive();

  if (!directSpawnActive) {
    world.assemblyTimer -= dt;
    if (world.assemblyTimer <= 0) {
      world.assemblyTimer = scheduleRange(...ASSEMBLY.intervalRange) * mutatorAssemblyIntervalScale();
      // fixed draws per event — consumed even when the event fizzles
      const count = Math.round(scheduleRange(...ASSEMBLY.countRange) * mutatorAssemblyCountScale());
      const kind = kinds[Math.min(kinds.length - 1, Math.floor(scheduleRand() * kinds.length))];
      if (
        difficultyMinutes(world) >= ASSEMBLY.minMinutes &&
        world.assemblies.length < maxConcurrent
      ) {
        tryFormAssembly(world, count, kind);
      }
    }

    // Crowd-pressure valve: too many loose homing drones → an extra evolution
    // fires now, thinning the swarm into one readable creature.
    world.crowdAssemblyTimer -= dt;
    if (
      world.crowdAssemblyTimer <= 0 &&
      world.assemblies.length < maxConcurrent &&
      difficultyMinutes(world) >= ASSEMBLY.minMinutes &&
      countFreeDrones(world) >= ASSEMBLY.crowdTrigger
    ) {
      world.crowdAssemblyTimer = ASSEMBLY.crowdCooldown;
      const count = Math.round(
        (ASSEMBLY.countRange[0] +
          simRand() * (ASSEMBLY.countRange[1] - ASSEMBLY.countRange[0])) *
          mutatorAssemblyCountScale(),
      );
      const kind = kinds[Math.floor(simRand() * kinds.length)];
      tryFormAssembly(world, count, kind);
    }
  }

  const hw = world.viewW / 2;
  const hh = world.viewH / 2;
  const K = ASSEMBLY.kinds;

  for (let i = world.assemblies.length - 1; i >= 0; i--) {
    const a = world.assemblies[i];
    // dead members drop out; frozen members are released back to the swarm
    // (so they resume normal homing when they thaw)
    a.members = a.members.filter((m) => {
      if (m.alive && m.frozen <= 0) return true;
      m.assembly = null;
      return false;
    });
    if (a.members.length < 3) {
      disbandAssembly(world, a);
      continue;
    }

    const flare = nearestFlareAt(world, a.x, a.y);
    // Hold the fuse while baited so the shape stays a blob instead of popping.
    if (!flare || a.phase === "form") a.timer -= dt;

    if (a.phase === "form") {
      const speed = assemblyBaseSpeed(world) * ASSEMBLY.formSpeedScale;
      for (const m of a.members) steerMemberToSlot(a, m, speed, dt);
      if (a.timer <= 0) {
        a.phase = "active";
        const base = assemblyBaseSpeed(world);
        // launch heading: at the ship for everything but the bomb, which
        // keeps drifting the way the crowd was already leaning
        if (a.kind !== "bomb") {
          const len = Math.hypot(world.ship.x - a.x, world.ship.y - a.y) || 1;
          a.dirX = (world.ship.x - a.x) / len;
          a.dirY = (world.ship.y - a.y) / len;
        }
        switch (a.kind) {
          case "lance":
            a.timer = K.lance.duration;
            a.speed = base * K.lance.speedScale;
            break;
          case "wheel":
            a.timer = K.wheel.duration;
            a.speed = base * K.wheel.speedScale;
            break;
          case "hunter":
            a.timer = K.hunter.duration;
            a.speed = base * K.hunter.speedScale;
            break;
          case "bomb":
            a.timer = K.bomb.fuse;
            a.speed = base * K.bomb.speedScale;
            break;
        }
      }
      continue;
    }

    // --- active: each kind moves like a different creature ---

    if (flare) {
      const dx = flare.x - a.x;
      const dy = flare.y - a.y;
      const dist = Math.hypot(dx, dy);
      const hold = Math.max(0.8, a.radius * 0.35);
      if (dist > 0.01) turnAssemblyToward(a, dx, dy, K.hunter.turnRate, dt);
      if (dist > hold) {
        a.x += a.dirX * a.speed * dt;
        a.y += a.dirY * a.speed * dt;
      }
    } else if (a.kind === "hunter") {
      // limited turn rate: it tracks the ship but can be outflown, not outrun
      turnAssemblyToward(a, world.ship.x - a.x, world.ship.y - a.y, K.hunter.turnRate, dt);
      a.x += a.dirX * a.speed * dt;
      a.y += a.dirY * a.speed * dt;
    } else {
      a.x += a.dirX * a.speed * dt;
      a.y += a.dirY * a.speed * dt;
    }

    if (a.kind === "wheel") {
      // roll rate matches travel speed so the ring visibly rolls, not slides
      a.spin += (a.speed / Math.max(0.5, a.radius)) * dt;
    }

    const memberSpeed = a.speed * 1.6; // catches up, then tracks the shape
    for (const m of a.members) steerMemberToSlot(a, m, memberSpeed, dt);

    // lance/wheel rebound off the walls; enough hits shatters them
    if (a.kind === "lance" || a.kind === "wheel") {
      const cfg = a.kind === "lance" ? K.lance : K.wheel;
      const margin = a.kind === "wheel" ? a.radius : 0.4;
      bounceAssembly(world, a, margin);
      if (!flare && (a.bounces > cfg.maxBounces || a.timer <= 0)) {
        burstAssembly(world, a, ASSEMBLY.shatterSpeedScale, ASSEMBLY.shatterTime);
        continue;
      }
    }

    if (!flare && a.kind === "bomb" && a.timer <= 0) {
      // detonation: members become fast straight-line shrapnel
      burstAssembly(world, a, K.bomb.shrapnelSpeedScale, K.bomb.shrapnelTime);
      continue;
    }

    if (!flare && a.kind === "hunter" && a.timer <= 0) {
      // the vee tires out and dissolves back into the swarm
      disbandAssembly(world, a);
      continue;
    }

    // safety valve: anything that somehow leaves the arena dissolves
    const out =
      Math.abs(a.x) > hw + ASSEMBLY.gatherRadius || Math.abs(a.y) > hh + ASSEMBLY.gatherRadius;
    if (out) disbandAssembly(world, a);
  }
}

/** Simultaneous bursts from all four arena corners. */
function spawnCornersFormation(world: World, minutes: number): void {
  const cfg = SPAWNER.formations.corners;
  const per =
    Math.max(2, Math.round(cfg.countPerCorner * formationIntensity(minutes))) +
    Math.ceil(formationCountBonus(minutes) / 4);
  const hw = world.viewW / 2 + SPAWNER.edgeMargin;
  const hh = world.viewH / 2 + SPAWNER.edgeMargin;

  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (let i = 0; i < per; i++) {
        const off = randInCircle();
        spawnAt(world, sx * hw + off.x * cfg.spreadRadius, sy * hh + off.y * cfg.spreadRadius, minutes);
      }
    }
  }
}
