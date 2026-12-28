/**
 * Flight Lab tuning (unranked offline prototype). Every lab-only number lives
 * here so the shipping `src/config.ts` stays untouched.
 */

/** Version cue shown on the start screen, HUD and recap. */
export const LAB_VERSION = "FLIGHT LAB 04";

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
  /**
   * Later locks ramp from lockRampFrom back to lockTime between these flight
   * times (Flight Lab 03: the simple escape stays forgiving through the first
   * minute and only reaches the original 0.55 s in the late game).
   */
  lockRampFrom: 0.95,
  lockRampStart: 14,
  lockRampEnd: 90,
  /** Chargers attacking (windup to dash) at once; extras hold at their post, never dropped. */
  maxAttackers: 2,
  /** Before this flight time only one charger attacks at a time (the pair arrives after it). */
  soloUntil: 60,
  /** A held charger starts its windup no sooner than this after another's lock. */
  attackGap: 0.6,
  /**
   * Room to recover: after a dash lands, no other charger starts its windup
   * for this long (sim seconds), so a second burst never stacks on the first.
   */
  restAfterDash: 1.6,
  /** From the cycles on the rest shortens to this. */
  restAfterDashLate: 0.7,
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
  /** Engine ambient kept during the launch (0-10 s). */
  launchAmbient: 0.25,
  /** The launch standoff for engine telegraphs ends here. */
  learnEase: 18,
  /**
   * Flight Lab 03: share of the engine's own ambient rate kept, by flight time
   * (piecewise linear between the points, full from the last one). The
   * first minute is where 02 lost most pilots, so it ramps instead of jumping.
   */
  ambientCurve: [
    [10, 0.25],
    [18, 0.26],
    [30, 0.34],
    [45, 0.46],
    [60, 0.66],
    [85, 1],
  ] as readonly (readonly [number, number])[],
  /** Speed scale for engine-placed drones (ambient, formations) by the time they appear. */
  enginePaceCurve: [
    [30, 0.85],
    [60, 0.92],
    [80, 1],
  ] as readonly (readonly [number, number])[],
  /** Speed of lab-placed drones (packs, bait lines) by flight time when a beat names none. */
  labSpeedCurve: [
    [20, 0.8],
    [60, 0.9],
    [80, 1],
  ] as readonly (readonly [number, number])[],
  /** Share of the engine's formation and evolution cadence kept, by flight time. */
  formationCurve: [
    [16, 0.4],
    [45, 0.5],
    [60, 0.7],
    [85, 1],
  ] as readonly (readonly [number, number])[],
  /**
   * The same share on a formation-only day (GREAT WALL, YEAR OF THE SERPENT),
   * from learnFrom: its own pace before that, so the field never opens empty,
   * then a little room while the chargers are learned.
   */
  ownFormationCurve: [
    [30, 0.75],
    [60, 1],
  ] as readonly (readonly [number, number])[],
  /** After a charger dash lands: this long with no new arrivals and a wide standoff. */
  recoverAfterDash: 2.0,
  recoverStandoff: 3.2,
  /**
   * Launch standoff for engine ambient telegraphs: travel x (10 - t) + standoff
   * world units from the pilot, so nothing popping in the launch can reach an
   * idle ship before the first lock; then the standoff alone until learnEase.
   */
  launchTravel: 0.55,
  launchStandoff: 3.2,
  /** No engine formation before this flight time (the first one waits, it is not dropped). */
  firstFormationAt: 16,
  /**
   * The Daily on a formation-only day: the first serpent train starts this
   * far outside the view along its line in (world units), about 3 s of flight.
   */
  firstTrainApproach: 3,
  /** Extra ambient spawns per second layered on the engine ramp. */
  learnExtra: 0,
  intenseExtra: 0.5,
  cycleExtraBase: 0.9,
  cycleExtraGrowth: 0.3,
  /** Lab packs never telegraph closer than this to the pilot. */
  packMinDist: 2.8,
  /** Launch-window packs keep farther off. */
  openingMinDist: 4.2,
};

/** Rivalry cues (score first). */
export const RIVAL = {
  splitEvery: 30,
  /** The in-flight target cue shows once the score reaches this share of today's best. */
  cueAt: 0.75,
  /** Days of local Daily records kept. */
  maxDays: 7,
};

/** The local Daily: three scored launches per patrol date, best score wins. */
export const DAILY = {
  attempts: 3,
  /** A fresh press is needed this long after a screen appears (seconds). */
  pressGuard: 0.35,
};

/**
 * Lab-only storage. Flight Lab 04 keeps every record under its own v4
 * namespace: the Daily book and its preferences. Older labs' keys (v1, v2,
 * prefs.v1 and every v3 key) and the shipping game's storage are never read
 * or written.
 */
export const LAB_DAILY_KEY = "orion.flightlab.v4.daily";
export const LAB_PREFS_KEY = "orion.flightlab.v4.prefs";
/** A one-byte write at boot tells whether this browser keeps the Daily between visits. */
export const LAB_PROBE_KEY = "orion.flightlab.v4.probe";
export const LAB_V4_PREFIX = "orion.flightlab.v4.";
/** Older labs, named only so the tests can prove they stay untouched. */
export const LAB_OLDER_KEYS = [
  "orion.flightlab.v1",
  "orion.flightlab.v2",
  "orion.flightlab.prefs.v1",
  "orion.flightlab.v3.daily",
  "orion.flightlab.v3.prefs",
  "orion.flightlab.v3.probe",
] as const;
export const LAB_KEY_PREFIX = "orion.flightlab.";

/**
 * Ram (the Starshell gold bubble), Flight Lab 04. Contact itself is the
 * engine's for drones and the charger's own (charger.ts) for chargers; these
 * numbers only shape what the pilot sees and hears, tied to the real timer.
 */
export const RAM = {
  /** The last seconds of a shell: the ring and chip blink and a tick sounds. */
  warnFrom: 1.5,
  /** One tick per this many seconds inside the warning (1.5, 1.0, 0.5 s left). */
  tickEvery: 0.5,
  /** Timer ring radius, just outside the engine's spiked shell (world units). */
  ringRadius: 1.06,
};
