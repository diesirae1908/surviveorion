import type { Drone } from "../types";
import type { LabEvent } from "./events";
import { FOCUS } from "./tuning";

/**
 * FOCUS: near misses as a deliberate skill. Every engine graze (already
 * cooled down per drone in gameState.ts) is matched to its drone; three
 * DISTINCT drones inside a short window open a brief slow of every hostile.
 * The same drone can never count twice in one streak, so orbiting one
 * contact never farms it.
 */
export interface FocusState {
  phase: "idle" | "active" | "cooldown";
  /** Seconds since the phase began. */
  elapsed: number;
  streak: { drone: Drone; t: number }[];
  /** Activations this flight. */
  activations: number;
  /** Most distinct drones held in one window this flight. */
  bestStreak: number;
}

export function createFocus(): FocusState {
  return { phase: "idle", elapsed: 0, streak: [], activations: 0, bestStreak: 0 };
}

/** Distinct drones currently counted toward the next FOCUS. */
export function streakCount(f: FocusState): number {
  return f.streak.length;
}

/** Hostile movement scale this step (1 = normal). */
export function hostileScale(f: FocusState): number {
  if (f.phase !== "active") return 1;
  const k = FOCUS.hostileScale;
  const inT = Math.min(1, f.elapsed / FOCUS.easeIn);
  const left = FOCUS.duration - f.elapsed;
  const outT = Math.min(1, Math.max(0, left) / FOCUS.easeOut);
  const depth = Math.min(inT, outT);
  return 1 - (1 - k) * depth;
}

/** Seconds of FOCUS left (0 when inactive). */
export function focusLeft(f: FocusState): number {
  return f.phase === "active" ? Math.max(0, FOCUS.duration - f.elapsed) : 0;
}

/** Register one engine graze against `drone` at sim time `now`. */
export function focusOnGraze(f: FocusState, drone: Drone, now: number, events: LabEvent[]): void {
  if (f.phase !== "idle") return;
  pruneStreak(f, now);
  if (f.streak.some((s) => s.drone === drone)) return; // never twice in one streak
  f.streak.push({ drone, t: now });
  const n = f.streak.length;
  f.bestStreak = Math.max(f.bestStreak, n);
  events.push({ type: "streak", n, x: drone.x, y: drone.y });
  if (n >= FOCUS.needed) {
    f.phase = "active";
    f.elapsed = 0;
    f.streak = [];
    f.activations += 1;
    events.push({ type: "focusOn", x: drone.x, y: drone.y });
  }
}

function pruneStreak(f: FocusState, now: number): void {
  f.streak = f.streak.filter((s) => now - s.t <= FOCUS.window && s.drone.alive);
}

/** Advance the state machine by `dt` of sim time (wall clock never drives it). */
export function updateFocus(f: FocusState, dt: number, now: number, events: LabEvent[]): void {
  f.elapsed += dt;
  if (f.phase === "idle") {
    pruneStreak(f, now);
  } else if (f.phase === "active" && f.elapsed >= FOCUS.duration) {
    f.phase = "cooldown";
    f.elapsed = 0;
    events.push({ type: "focusOff" });
  } else if (f.phase === "cooldown" && f.elapsed >= FOCUS.cooldown) {
    f.phase = "idle";
    f.elapsed = 0;
    f.streak = [];
    events.push({ type: "focusReady" });
  }
}
