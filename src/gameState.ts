import { FLOOD_SURGE, LIGHTHOUSE, MINES, POWERS, SCORING, SHIP, STARFALL_RAIN, type GameMode } from "./config";
import { initBlackout, updateBlackout } from "./blackout";
import { updateCreatureChoreography } from "./creatures";
import { droneRadius, initSpawner, killDrone, updateAssemblies, updateDrones, updateSpawner } from "./enemies";
import type { InputState } from "./input";
import { isMineArmed, killMine, mineRadius, shatterFrozenMine, updateMines } from "./mines";
import { circlesOverlap, clampToBounds } from "./physics";
import { initPickups, updatePickups } from "./pickups";
import { blastRadius, createPowersState, detonateShield, updatePowers } from "./powers";
import {
  chargeFromGraze,
  createOverdriveState,
  grazeTierForClearance,
  updateOverdrive,
  upgradeGrazeCharge,
} from "./overdrive";
import { registerGraze, updateScoring } from "./scoring";
import { createShip, updateShip } from "./ship";
import { updateStarfallRain } from "./starfall";
import {
  distToBeam,
  isLighthouseArmed,
  killLighthouse,
  lighthouseBeamWidth,
  lighthouseBodyRadius,
  updateLighthouses,
} from "./lighthouse";
import {
  mutatorGrazeBandScale,
  mutatorGrazeCooldownScale,
} from "./mutators";
import { updateFloodSurge } from "./flood";
import { grazeClearance, trackClosestCall, trackTopGrazes } from "./highlights";
import { sampleShipTrack } from "./clipSidecar";
import { BASE_RULES, type RunRules } from "./flags";
import type { DeathCause, World } from "./types";

export const DEATH_TO_GAMEOVER_SECONDS = 1.4;

export function createWorld(
  viewW: number,
  viewH: number,
  sandbox = false,
  grace = 0,
  gameMode: GameMode = "classic",
  daily = false,
  training = false,
  rules: RunRules = BASE_RULES,
): World {
  const world: World = {
    viewW,
    viewH,
    sandbox,
    training,
    gameMode,
    daily,
    grace: gameMode === "ironrain" ? 0 : grace, // Iron Rain never softens
    rules,
    overdrive: createOverdriveState(),
    grazes: 0,
    deathCause: null,
    phase: "playing",
    time: 0,
    deathTimer: 0,
    ship: createShip(),
    drones: [],
    mines: [],
    lighthouses: [],
    lighthouseTimer: LIGHTHOUSE.firstAt,
    pickups: [],
    spawnTelegraphs: [],
    powers: createPowersState(),
    score: 0,
    scoreKills: 0,
    scoreSurvival: 0,
    scoreBonuses: 0,
    multiplier: 1,
    multiplierDecayTimer: 0,
    kills: 0,
    maxMultiplier: 1,
    chainCount: 0,
    chainTimer: 0,
    spawnAccumulator: 0,
    lateAmbientAccumulator: 0,
    formationTimer: 0,
    nextFormationDelay: 0,
    sustainedSpawnCooldown: 0,
    pickupTimer: 0,
    powerSpawnCounts: {},
    mineTimer: MINES.intervalRange[0],
    // STARFALL only (see starfall.ts); harmless on every other day, the
    // timer is never consumed unless the mutator is active.
    meteorRainTimer: STARFALL_RAIN.intervalStart,
    meteorTelegraphs: [],
    floodSurgeTimer: FLOOD_SURGE.openingDelay,
    floodTelegraphs: [],
    blackoutPhase: "idle",
    blackoutTimer: 0,
    blackoutNextGap: 0,
    blackoutHadReal: false,
    assemblyTimer: 0, // set by initSpawner (schedule stream)
    crowdAssemblyTimer: 0,
    assemblies: [],
    // Round 5 creature days only (see creatures.ts); harmless everywhere else.
    creatureTimer: 0,
    creatureSpawnQueue: [],
    creatureLastKind: null,
    shake: 0,
    events: [],
    closestCall: null,
    topGrazes: [],
    shipTrack: [],
    clipArena: { w: viewW, h: viewH },
    clipView: { w: 0, h: 0 },
  };
  sampleShipTrack(world.shipTrack, world.time, world.ship.x, world.ship.y);
  if (!sandbox) {
    initSpawner(world);
    initPickups(world);
    initBlackout(world);
  }
  return world;
}

export function resizeWorld(world: World, viewW: number, viewH: number): void {
  world.viewW = viewW;
  world.viewH = viewH;
  clampToBounds(world.ship, world, SHIP.wallInset);
}

/** One fixed-timestep simulation step. */
export function tick(world: World, input: InputState, dt: number): void {
  if (world.phase === "playing") {
    if (world.ship.shieldIFrames && world.ship.shieldIFrames > 0) {
      world.ship.shieldIFrames = Math.max(0, world.ship.shieldIFrames - dt);
    }
    updateShip(world, input, dt);
  } else {
    world.deathTimer += dt;
    if (world.phase === "dying" && world.deathTimer >= DEATH_TO_GAMEOVER_SECONDS) {
      world.phase = "dead";
    }
  }

  updateSpawner(world, dt);
  updateDrones(world, dt);
  updateAssemblies(world, dt);
  updateCreatureChoreography(world, dt);
  updateMines(world, dt);
  updateLighthouses(world, dt);
  updateStarfallRain(world, dt);
  updateFloodSurge(world, dt);
  updateBlackout(world, dt);
  updatePickups(world, dt);
  updatePowers(world, dt);
  updateScoring(world, dt);
  updateOverdrive(world, dt);
  handleShipDroneCollisions(world);
  handleShipMineCollisions(world);
  handleShipLighthouseCollisions(world);
  handleSlamCollisions(world);
  handleHowlerRams(world);
  handleShipBlastCollisions(world);
  handleGrazes(world);
  if (world.phase === "playing") {
    sampleShipTrack(world.shipTrack, world.time, world.ship.x, world.ship.y);
  }

  // sweep dead drones
  world.drones = world.drones.filter((d) => d.alive);

  world.shake = Math.max(0, world.shake - dt * 3.8);
}

/** True invuln that rams on contact: shell, dash, vortex, or a charge window. */
function isRamInvulnerable(world: World): boolean {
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

function shipRamRadius(world: World): number {
  if (world.powers.starshellTimer > 0) return POWERS.starshell.killRadius;
  if (world.powers.ionTimer > 0) return POWERS.ion.ramRadius;
  if (world.powers.thunderTimer > 0) return POWERS.thunder.ramRadius;
  if (
    world.powers.afterburnerCharge > 0 ||
    world.powers.afterburnerDash > 0 ||
    world.powers.afterburnerGrace > 0
  ) {
    return POWERS.afterburner.ramRadius;
  }
  return SHIP.radius;
}

function handleShipDroneCollisions(world: World): void {
  if (world.phase !== "playing") return;
  const s = world.ship;
  const shipR = shipRamRadius(world);

  for (const d of world.drones) {
    if (!d.alive || d.allied) continue;
    if (!circlesOverlap(s.x, s.y, shipR, d.x, d.y, droneRadius(d))) continue;

    // starshell / dash / charge / vortex / ion: contact ram-kills
    if (isRamInvulnerable(world)) {
      killDrone(world, d);
      // OVERDRIVE star nova: each ram kill buys a little more shell, capped
      const od = world.powers.odStarshell;
      if (od && world.powers.starshellTimer > 0 && od.extended < od.maxExtend) {
        const add = Math.min(od.perKillExtend, od.maxExtend - od.extended);
        world.powers.starshellTimer += add;
        od.extended += add;
      }
      continue;
    }

    // frozen drones shatter harmlessly on contact
    if (d.frozen > 0) {
      killDrone(world, d);
      continue;
    }

    if (world.powers.shieldActive) {
      killDrone(world, d);
      detonateShield(world);
      continue;
    }

    if ((s.shieldIFrames ?? 0) > 0) continue;

    // death: knockback impulse away from the drone, then explosion state
    const dx = s.x - d.x;
    const dy = s.y - d.y;
    const dist = Math.hypot(dx, dy) || 1;
    s.vx += (dx / dist) * SHIP.deathKnockback;
    s.vy += (dy / dist) * SHIP.deathKnockback;
    world.phase = "dying";
    world.deathTimer = 0;
    world.shake = Math.max(world.shake, 0.7);
    const cause = recordDeathCause(
      world,
      d.formation ? "formation" : d.assembly ? "creature" : "drone",
      d.formation ?? d.assembly?.kind,
    );
    world.events.push({ type: "death", x: s.x, y: s.y, cause });
    return;
  }
}

/** Remember what ended the run and where (the ship's position now). */
function recordDeathCause(world: World, kind: DeathCause["kind"], detail?: string): DeathCause {
  const cause: DeathCause = { kind, time: world.time, x: world.ship.x, y: world.ship.y };
  if (detail !== undefined) cause.detail = detail;
  world.deathCause = cause;
  return cause;
}

function handleShipMineCollisions(world: World): void {
  if (world.phase !== "playing") return;
  const s = world.ship;
  const shipR = shipRamRadius(world);

  for (const m of world.mines) {
    if (!m.alive) continue;
    if (!circlesOverlap(s.x, s.y, shipR, m.x, m.y, mineRadius())) continue;

    // frozen mines shatter on contact, same as frozen drones (no boom)
    if (m.frozen > 0) {
      shatterFrozenMine(world, m);
      continue;
    }

    if (!isMineArmed(m)) continue;

    if (isRamInvulnerable(world)) {
      killMine(world, m);
      continue;
    }

    if (world.powers.shieldActive) {
      killMine(world, m);
      detonateShield(world);
      continue;
    }

    if ((s.shieldIFrames ?? 0) > 0) continue;

    const dx = s.x - m.x;
    const dy = s.y - m.y;
    const dist = Math.hypot(dx, dy) || 1;
    s.vx += (dx / dist) * SHIP.deathKnockback;
    s.vy += (dy / dist) * SHIP.deathKnockback;
    world.phase = "dying"; // set before killMine so no points are credited
    killMine(world, m); // it blows up with you
    world.deathTimer = 0;
    world.shake = Math.max(world.shake, 0.7);
    world.events.push({ type: "death", x: s.x, y: s.y, cause: recordDeathCause(world, "mine") });
    return;
  }
}

function handleShipLighthouseCollisions(world: World): void {
  if (world.phase !== "playing") return;
  const s = world.ship;
  const invuln = isRamInvulnerable(world);
  const shipR = shipRamRadius(world);

  for (const lh of world.lighthouses) {
    if (!lh.alive) continue;
    const bodyHit = circlesOverlap(s.x, s.y, shipR, lh.x, lh.y, lighthouseBodyRadius());
    const beamHit = distToBeam(lh, world, s.x, s.y) <= lighthouseBeamWidth(lh) / 2 + SHIP.radius;
    if (!bodyHit && !beamHit) continue;
    if (invuln) {
      killLighthouse(world, lh);
      continue;
    }
    if (!isLighthouseArmed(lh)) continue;
    if (world.powers.shieldActive) {
      killLighthouse(world, lh);
      detonateShield(world);
      continue;
    }
    if ((s.shieldIFrames ?? 0) > 0) continue;
    const dx = s.x - lh.x;
    const dy = s.y - lh.y;
    const dist = Math.hypot(dx, dy) || 1;
    s.vx += (dx / dist) * SHIP.deathKnockback;
    s.vy += (dy / dist) * SHIP.deathKnockback;
    world.phase = "dying";
    world.deathTimer = 0;
    world.shake = Math.max(world.shake, 0.7);
    world.events.push({ type: "death", x: s.x, y: s.y, cause: recordDeathCause(world, "beam") });
    return;
  }
}

function handleSlamCollisions(world: World): void {
  if (world.phase !== "playing") return;
  const slammed = world.drones.filter((d) => d.alive && (d.slamTimer ?? 0) > 0);
  if (slammed.length === 0) return;
  for (const s of slammed) {
    const sr = droneRadius(s);
    for (const t of world.drones) {
      if (!t.alive || t === s || t.allied || (t.slamTimer ?? 0) > 0) continue;
      if (circlesOverlap(s.x, s.y, sr, t.x, t.y, droneRadius(t))) killDrone(world, t);
    }
  }
}

function handleHowlerRams(world: World): void {
  if (world.phase !== "playing") return;
  const pack = world.drones.filter((d) => d.alive && d.allied);
  if (pack.length === 0) return;
  for (const a of pack) {
    const ar = droneRadius(a);
    for (const t of world.drones) {
      if (!t.alive || t.allied) continue;
      if (circlesOverlap(a.x, a.y, ar, t.x, t.y, droneRadius(t))) killDrone(world, t);
    }
  }
}

/**
 * STARFALL only: a meteor crater flagged `lethalToShip` costs the run same
 * as a drone hit, unless a banked shield absorbs it. Every other blast
 * source (Shockwave, Missiles, the Meteor Storm power, mine explosions)
 * never sets that flag, so this is a no-op on every other day and mode.
 */
function handleShipBlastCollisions(world: World): void {
  if (world.phase !== "playing") return;
  const s = world.ship;
  const shipR = shipRamRadius(world);

  for (const b of world.powers.blasts) {
    if (!b.lethalToShip) continue;
    const r = blastRadius(b);
    if (r <= 0) continue;
    if (!circlesOverlap(s.x, s.y, shipR, b.x, b.y, r)) continue;

    // same escape hatches as a drone hit: the shell/dash/vortex/charge window
    // ride it out (there's nothing to ram-kill, so just skip the crater).
    if (isRamInvulnerable(world)) continue;

    if (world.powers.shieldActive) {
      detonateShield(world);
      continue;
    }

    if ((s.shieldIFrames ?? 0) > 0) continue;

    const dx = s.x - b.x;
    const dy = s.y - b.y;
    const dist = Math.hypot(dx, dy) || 1;
    s.vx += (dx / dist) * SHIP.deathKnockback;
    s.vy += (dy / dist) * SHIP.deathKnockback;
    world.phase = "dying";
    world.deathTimer = 0;
    world.shake = Math.max(world.shake, 0.7);
    world.events.push({ type: "death", x: s.x, y: s.y, cause: recordDeathCause(world, "crater") });
    return;
  }
}

/**
 * Graze pass: shaving past a live drone (inside the band beyond actual
 * contact) pays points and keeps the multiplier alive. Only counts when the
 * near-miss is genuinely risky — true invulnerability (starshell, dash,
 * open vortex, ion/thunder charge) disables it, as do frozen drones (they shatter
 * harmlessly anyway). A banked shield does NOT disable grazes: contact
 * would still cost the extra life, so the near-miss is a real risk.
 */
function handleGrazes(world: World): void {
  if (world.phase !== "playing") return;
  if (isRamInvulnerable(world)) return;

  const s = world.ship;
  const od = world.rules.overdrive;
  const trackBest = od?.bestClearanceInBand === true;
  const band = SCORING.grazeBand * mutatorGrazeBandScale();
  for (const d of world.drones) {
    if (!d.alive || d.frozen > 0 || d.allied) continue;
    const onCooldown = (d.grazeTimer ?? 0) > 0;
    if (onCooldown && !trackBest) continue;
    const contact = SHIP.radius + droneRadius(d);
    const outer = contact + band;
    const dx = d.x - s.x;
    const dy = d.y - s.y;
    const sq = dx * dx + dy * dy;
    if (sq <= outer * outer && sq > contact * contact) {
      const clearance = grazeClearance(Math.sqrt(sq), contact, band);
      if (!onCooldown) {
        d.grazeTimer = SCORING.grazeCooldown * mutatorGrazeCooldownScale();
        registerGraze(world, d.x, d.y);
        chargeFromGraze(world, clearance);
        if (trackBest && od) {
          const { tier } = grazeTierForClearance(od, clearance);
          d.grazeTier = tier;
          d.grazeBestClearance = clearance;
        }
        const candidate = {
          time: world.time,
          x: d.x,
          y: d.y,
          clearance,
        };
        if (trackBest) d.grazeHighlightRef = candidate;
        world.closestCall = trackClosestCall(world.closestCall, candidate);
        world.topGrazes = trackTopGrazes(world.topGrazes, candidate);
      } else if (trackBest && od) {
        const prevBest = d.grazeBestClearance ?? 1;
        if (clearance < prevBest) {
          d.grazeBestClearance = clearance;
          const ref = d.grazeHighlightRef;
          if (ref) {
            // Update the active pass in place so one drone never floods all 5 topGrazes slots.
            ref.time = world.time;
            ref.x = d.x;
            ref.y = d.y;
            ref.clearance = clearance;
            world.closestCall = trackClosestCall(world.closestCall, ref);
            if (world.topGrazes.includes(ref)) {
              world.topGrazes.sort((a, b) => a.clearance - b.clearance);
            } else {
              world.topGrazes = trackTopGrazes(world.topGrazes, ref);
            }
          } else {
            const candidate = {
              time: world.time,
              x: d.x,
              y: d.y,
              clearance,
            };
            d.grazeHighlightRef = candidate;
            world.closestCall = trackClosestCall(world.closestCall, candidate);
            world.topGrazes = trackTopGrazes(world.topGrazes, candidate);
          }
          const prevTier = (d.grazeTier ?? 1) as 1 | 2 | 3;
          const next = grazeTierForClearance(od, clearance);
          if (next.tier > prevTier) {
            const prevScale =
              prevTier === 3 ? od.razorGrazeScale : prevTier === 1 ? od.outerGrazeScale : 1;
            d.grazeTier = next.tier;
            upgradeGrazeCharge(world, prevScale, next.scale);
            world.events.push({ type: "grazeUpgrade", x: d.x, y: d.y, tier: next.tier as 2 | 3 });
          }
        }
      }
    }
  }
}
