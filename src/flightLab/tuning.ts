/**
 * Flight Lab tuning (unranked offline prototype). Every lab-only number lives
 * here so the shipping `src/config.ts` stays untouched.
 */

/** Near misses as a skill: three distinct grazes in a short window. */
export const FOCUS = {
  /** Sliding window for the streak, seconds of sim time. */
  window: 2.6,
  /** Distinct live drones needed inside the window. */
  needed: 3,
  /** Heightened state length (sim seconds). */
  duration: 3.2,
  /** Hostile movement scale while active (ship steering stays full). */
  hostileScale: 0.42,
  /** Ease in / out of the slow (sim seconds). */
  easeIn: 0.15,
  easeOut: 0.45,
  /** After expiry the streak cannot build again for this long. */
  cooldown: 3.0,
};

/** The red charging drone. */
export const CHARGER = {
  /** Drawn body radius (world units). */
  bodyRadius: 0.42,
  /** Contact radius against the ship hitbox (a little under the drawn body). */
  hitRadius: 0.34,
  /** Corridor half-width that kills drones it sweeps through. */
  killRadius: 0.5,
  /** Arrival from outside the wall to its post. */
  enterTime: 1.0,
  /** How far inside the wall it takes its post. */
  postInset: 1.7,
  /** Aim tracks the ship (turn rate limited). */
  windupTime: 0.85,
  turnRate: 7, // rad/s while tracking
  /** Aim frozen, path drawn solid: the dodge window. */
  lockTime: 0.55,
  /** Dash speed along the committed path (world units/s). */
  dashSpeed: 25,
  /** Path stops this far inside the wall. */
  wallInset: 0.45,
  /** Stunned at the end of a dash. */
  recoverTime: 0.85,
  /** Fades out harmlessly after its last dash. */
  burnoutTime: 0.7,
  /** Reward when the pilot destroys it (blast, shield, ram). */
  killPointsScale: 4,
  killMultiplierScale: 2,
};

/** Big-burst presentation (bounded, presentation only). */
export const BURST = {
  /** Kills inside this sim window count as one burst. */
  window: 0.12,
  /** Kills needed for a hit stop. */
  minKills: 6,
  /** Hit stop length range, ms of wall clock. */
  minMs: 38,
  maxMs: 85,
  /** Never two hit stops closer than this (sim seconds). */
  cooldown: 0.7,
};

/** Rhythm (sim seconds). */
export const RHYTHM = {
  buildFrom: 10,
  stagedFrom: 25,
  lullFrom: 35,
  bigFrom: 40,
  cyclesFrom: 60,
  cycleLength: 24,
  /** Inside a cycle: pressure, staged attack, relief. */
  cycleStagedAt: 10,
  cycleReliefAt: 19,
  /** Extra ambient spawns per second layered on the engine ramp. */
  buildExtra: 1.0,
  bigExtra: 1.4,
  cycleExtraBase: 1.2,
  cycleExtraGrowth: 0.25,
};

/** Rivalry cues. */
export const RIVAL = {
  splitEvery: 30,
  /** Cue lead before a prior time: 35% of it, clamped. */
  leadFraction: 0.35,
  leadMin: 1.5,
  leadMax: 5,
  /** Flights kept per patrol day, and days kept. */
  maxFlights: 40,
  maxDays: 7,
};

/** Lab-only storage key: never shared with the shipping game. */
export const LAB_STORAGE_KEY = "orion.flightlab.v1";
export const LAB_PREFS_KEY = "orion.flightlab.prefs.v1";
export const LAB_KEY_PREFIX = "orion.flightlab.";
