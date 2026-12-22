import type { PowerId } from "../config";
import type { Drone } from "../types";

/** Lab-side one-step events, drained by the presentation layer (never by the engine). */
export type LabEvent =
  /**
   * A counted near miss: `n` distinct drones inside the window (1..needed).
   * `drone` is the one just passed (presentation marks it; never read by the sim).
   */
  | { type: "streak"; n: number; x: number; y: number; drone?: Drone }
  | { type: "focusOn"; x: number; y: number }
  | { type: "focusOff" }
  | { type: "focusReady" }
  | { type: "chargerWarn"; id: number; x: number; y: number }
  | { type: "chargerWindup"; id: number; x: number; y: number }
  /** `first` = the flight's first lock (the long teaching lock). */
  | { type: "chargerLock"; id: number; x: number; y: number; first: boolean; lockTime: number }
  | { type: "chargerDash"; id: number; x: number; y: number }
  | { type: "chargerImpact"; id: number; x: number; y: number; kills: number }
  /** Drones the charger swept on one dash: normal kills already credited. */
  | { type: "chargerCombo"; id: number; x: number; y: number; kills: number }
  /** The pilot destroyed a charger (blast, shield, ram). */
  | { type: "chargerDown"; id: number; x: number; y: number; points: number; by: "blast" | "shield" | "ram" }
  | { type: "chargerGone"; id: number; x: number; y: number }
  | { type: "hint"; text: string }
  | { type: "banner"; title: string; sub: string; tone: "attack" | "lull" | "big" }
  /** Two chargers from different sides, staggered (logged for tests and the recap). */
  | { type: "pair"; angleA: number; angleB: number }
  | { type: "phase"; name: RhythmPhase }
  /** The Daily flight names the day's shared `power`; the lab leaves it out. */
  | { type: "reliefDrop"; x: number; y: number; power?: PowerId }
  | { type: "hitStop"; ms: number; kills: number }
  /** Score at a 30 s mark against the best run at the same mark. */
  | { type: "split"; at: number; delta: number }
  /** The score is closing on today's best. */
  | { type: "rivalCue"; best: number }
  /** The score passed today's best (a practice flight only says so, it never sets a best). */
  | { type: "rivalPassed"; best: number; practice: boolean }
  /** Ram (the Starshell gold bubble) came up; `full` is its real length in seconds. */
  | { type: "ramOn"; full: number }
  /**
   * The bubble destroyed something by contact this step (presentation only:
   * the kill and its points already happened in the engine or the charger).
   * `n` counts hits in this shell, `charger` marks a rammed charger.
   */
  | { type: "ramHit"; x: number; y: number; n: number; charger: boolean }
  /** The shell is about to end: one tick per RAM.tickEvery inside RAM.warnFrom. */
  | { type: "ramTick"; left: number }
  /** The shell ran out while the pilot was flying; `hits` landed in it. */
  | { type: "ramOff"; hits: number };

export type RhythmPhase = "launch" | "learn" | "staged" | "lull" | "intense" | "pressure" | "relief";
