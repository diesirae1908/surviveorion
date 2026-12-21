/** Lab-side one-step events, drained by the presentation layer (never by the engine). */
export type LabEvent =
  /** A counted near miss: `n` distinct drones inside the window (1..needed). */
  | { type: "streak"; n: number; x: number; y: number }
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
  | { type: "reliefDrop"; x: number; y: number }
  | { type: "hitStop"; ms: number; kills: number }
  | { type: "split"; at: number; delta: number }
  | { type: "rivalCue"; kind: "last" | "best"; at: number }
  | { type: "rivalPassed"; kind: "last" | "best"; at: number };

export type RhythmPhase = "launch" | "learn" | "staged" | "lull" | "intense" | "pressure" | "relief";
