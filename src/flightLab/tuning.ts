/**
 * Flight Lab tuning (unranked offline prototype). Every lab-only number lives
 * here so the shipping `src/config.ts` stays untouched.
 */

/** Version cue shown on the start screen, HUD and recap. */
export const LAB_VERSION = "FLIGHT LAB 02";

/** Near misses as a skill: two distinct grazes in a short window. */
export const FOCUS = {
  /** Sliding window for the streak, seconds of sim time. */
  window: 2.6,
  /** Distinct drones grazed inside the window (a grazed drone that dies later still counts). */
  needed: 2,
  /** Heightened state length (sim seconds). */
  duration: 4.0,
  /** Hostile movement scale at full depth (ship steering stays full). */
  hostileScale: 0.25,
  /** Ease in / out of the slow (sim seconds): a sharp onset, a readable release. */
  easeIn: 0.12,
  easeOut: 0.6,
  /** After expiry the streak cannot build again for this long. */
  cooldown: 3.0,
  /** Blue shockwave from the pilot at onset (world units, seconds). */
  waveRadius: 7.5,
  waveTime: 0.7,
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
  /** Aim frozen, path drawn solid: the dodge window (the shortest lock, from ramp end on). */
  lockTime: 0.55,
  /** The first lock of every flight holds at least this long (sim seconds). */
  firstLockTime: 1.05,
  /** Later locks ramp from lockRampFrom back to lockTime between these flight times. */
  lockRampFrom: 0.85,
  lockRampStart: 14,
  lockRampEnd: 34,
  /** Chargers attacking (windup to dash) at once; extras hold at their post, never dropped. */
  maxAttackers: 2,
  /** Before this flight time only one charger attacks at a time. */
  soloUntil: 25,
  /** A held charger starts its windup no sooner than this after another's lock. */
  attackGap: 0.6,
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
  /** 10-25 learn the charger. */
  learnFrom: 10,
  /** 25-45: two staged waves, each followed by a short relief. */
  stagedFrom: 25,
  lullFrom: 32,
  staged2From: 35,
  lull2From: 42,
  /** 45-60 intense, with the twin charger pair. */
  intenseFrom: 45,
  cyclesFrom: 60,
  cycleLength: 24,
  /** Inside a cycle: pressure, staged attack, relief. */
  cycleStagedAt: 10,
  cycleReliefAt: 19,
  /** Engine ambient kept during the launch (0-10 s), easing back to full by learnEase. */
  launchAmbient: 0.25,
  learnEase: 18,
  /**
   * Launch standoff for engine ambient telegraphs: travel x (10 - t) + standoff
   * world units from the pilot, so nothing popping in the launch can reach an
   * idle ship before the first lock; then the standoff alone until learnEase.
   */
  launchTravel: 0.55,
  launchStandoff: 3.2,
  /** No engine formation before this flight time (the first one waits, it is not dropped). */
  firstFormationAt: 16,
  /** Extra ambient spawns per second layered on the engine ramp. */
  learnExtra: 0.5,
  intenseExtra: 1.4,
  cycleExtraBase: 1.2,
  cycleExtraGrowth: 0.25,
  /** Lab packs never telegraph closer than this to the pilot. */
  packMinDist: 2.8,
  /** Launch-window packs keep farther off. */
  openingMinDist: 4.2,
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

/**
 * Lab-only storage key: never shared with the shipping game. Flight Lab 02
 * changed the balance, so its records live under v2 and the v1 records stay
 * exactly as they were (never read, never written).
 */
export const LAB_STORAGE_KEY = "orion.flightlab.v2";
export const LAB_V1_STORAGE_KEY = "orion.flightlab.v1";
export const LAB_PREFS_KEY = "orion.flightlab.prefs.v1";
export const LAB_KEY_PREFIX = "orion.flightlab.";
