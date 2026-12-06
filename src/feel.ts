// In-run game feel: kill and graze feedback today, the Rising Gold HUD feel
// later. Everything here is cosmetic and uses Math.random only (never the
// seeded sim streams). The `graze` and `droneKilled` bodies were moved here
// unchanged from main.ts drainEvents, so later feel work edits only this file.

import { PALETTE, SCORING, SHIP } from "./config";
import type { HudParams } from "./flags";
import { hapticGraze } from "./native";
import type { RenderOpts } from "./render";
import type { FxContext, GameEvent, World } from "./types";

// --- Rising Gold in-run HUD constants (design constants, not switches) ---
/** Score size in CSS px: the one big number. */
export const SCORE_PX_PHONE = 34;
export const SCORE_PX_DESKTOP = 40;
/**
 * Kill pop rise and life (see popups.ts). The rise is deliberately in WORLD
 * units (0.9, about 30 to 55 CSS px depending on field scale) so it scales with
 * the ship; the plan's flat 24 px was dropped on purpose (review item e).
 */
export const POP_RISE_WORLD = 0.9;
export const POP_MS = 450;
/** At most one kill pop per this many ms, so a mass kill reads as one number. */
export const KILL_POP_MIN_GAP_MS = 120;
/**
 * No kill, chain or graze pops this long after an overdriveFire, so the form
 * name is the only text near the ship (was 300 ms and kill pops only).
 */
export const KILL_POP_AFTER_FIRE_MS = 500;
/**
 * Bug 5 (QA): graze +N popups coalesce to at most one per this many ms. Points
 * earned inside the gap are held and shown in the next popup (or a trailing
 * one), so the shown total equals the earned total. Scoring, ring and haptic
 * stay per graze.
 */
export const GRAZE_POP_MIN_GAP_MS = 150;
/**
 * QA v3 bug 2: CHAIN xN and PULSE xN pops show at most one per this many ms per
 * kind. A burst keeps only the latest value (counts are totals, not deltas)
 * and a trailing pop shows it when the gap ends. All days: the old flood
 * (35 pops in 0.5 s) happened with every switch off too, and scoring is untouched.
 */
export const COUNT_POP_MIN_GAP_MS = 300;
/** Edge radar (ui.hud.edgeRadar): most chevrons drawn, nearest first. */
export const EDGE_RADAR_MAX = 24;
/** Time to impact (s) beyond which a chevron is at its faintest. */
export const EDGE_RADAR_HORIZON_S = 3;
/** Crowding radius for the danger vignette, in drawn ship lengths. */
export const VIGNETTE_RADIUS_SHIP_LENGTHS = 1.5;
/** A drawn hull is about 1.1 world units long before visualScale. */
const SHIP_LENGTH_WORLD = 1.1 * SHIP.visualScale;
const VIGNETTE_RADIUS = VIGNETTE_RADIUS_SHIP_LENGTHS * SHIP_LENGTH_WORLD;
/** Drones inside the radius that give the full vignette. */
const VIGNETTE_FULL_AT = 4;
/** Seconds of the vignette easing toward its target. */
const VIGNETTE_EASE = 0.18;
/** Stick: continuous use before it dims, dimmed alpha, fade duration. */
export const STICK_FADE_AFTER_S = 1;
export const STICK_FADE_ALPHA = 0.15;
const STICK_FADE_S = 0.4;
/** Multiplier chain bar flickers when about to lose a sub-x2 multiplier. */
const FLICKER_BELOW_MULT = 2;
const FLICKER_WINDOW_S = 0.6;
/** Screen-space HUD metrics. */
const HUD_PAD = 18;
const HUD_LEFT_MAX_W = 240;
const CENTER_HALF_W = 24; // half-width of the time readout at 22px

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

// --- pure helpers (tested in scripts/test-feel.ts) ---

/** 0..1 fill of the multiplier chain bar: the hold window before decay starts. */
export function chainBarFill(world: World): number {
  if (world.multiplier <= 1.01) return 0;
  return clamp01(world.multiplierDecayTimer / SCORING.multiplierDecayDelay);
}

/** True while a sub-x2 multiplier is about to start draining. */
export function chainBarFlicker(world: World): boolean {
  const m = world.multiplier;
  const t = world.multiplierDecayTimer;
  return m > 1.01 && m < FLICKER_BELOW_MULT && t > 0 && t < FLICKER_WINDOW_S;
}

/** Stick alpha multiplier: 1 for the first second of use, then eases to STICK_FADE_ALPHA; 0 when idle. */
export function stickAlpha(heldSeconds: number, idle: boolean, hud: HudParams | null): number {
  if (!hud || !hud.stickFade) return 1;
  if (idle) return 0;
  const over = heldSeconds - STICK_FADE_AFTER_S;
  if (over <= 0) return 1;
  const k = clamp01(over / STICK_FADE_S);
  return 1 + (STICK_FADE_ALPHA - 1) * k;
}

/** 0..1 crowding: live, mobile drones within the vignette radius of the hull. Allocation free. */
export function vignetteAmount(world: World): number {
  const { x, y } = world.ship;
  const r = VIGNETTE_RADIUS;
  const r2 = r * r;
  let n = 0;
  const drones = world.drones;
  for (let i = 0; i < drones.length; i++) {
    const d = drones[i];
    if (!d.alive || d.frozen > 0) continue;
    const dx = d.x - x;
    if (dx > r || dx < -r) continue; // bounding box first
    const dy = d.y - y;
    if (dy > r || dy < -r) continue;
    if (dx * dx + dy * dy <= r2) n++;
  }
  return clamp01(n / VIGNETTE_FULL_AT);
}

/** Kill pops only inside a real chain, with the switch on and effects full. */
export function killPopAllowed(chainCount: number, hud: HudParams | null, effects: "full" | "lite"): boolean {
  return !!hud && hud.pops && effects === "full" && chainCount >= hud.killPopMinChain;
}

export interface HudRect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface HudLayout {
  pad: number;
  padTop: number;
  /** Top-left block: score, multiplier, chain bar, best. */
  scoreY: number;
  multY: number;
  barY: number;
  barH: number;
  bestY: number;
  /** Width the score may use before it must shrink. */
  scoreMaxW: number;
  leftRect: HudRect;
  centerRect: HudRect;
  pauseRect: HudRect;
  /** Bottom edge (CSS y) the power timers must stay above. */
  bottomLimit: number;
}

/** Same placement as today with the new score block stacked under the same padTop. Pure. */
export function hudLayout(
  cssW: number,
  cssH: number,
  safe: { top: number; right: number; bottom: number; left: number },
  daily: boolean,
  scorePx: number,
): HudLayout {
  const pad = HUD_PAD + safe.left;
  const padTop = HUD_PAD + safe.top;
  const scoreY = padTop;
  const multY = scoreY + Math.round(scorePx * 1.12);
  const barY = multY + 24;
  const barH = 4;
  const bestY = barY + barH + 6;
  const scoreMaxW = Math.min(HUD_LEFT_MAX_W, cssW / 2 - CENTER_HALF_W - 8 - pad);
  const centerBottom = daily ? padTop + 76 : padTop + 28;
  return {
    pad,
    padTop,
    scoreY,
    multY,
    barY,
    barH,
    bestY,
    scoreMaxW,
    leftRect: { x: 0, y: 0, w: pad + scoreMaxW, h: bestY + 18 },
    centerRect: { x: cssW / 2 - 160, y: 0, w: 320, h: centerBottom },
    pauseRect: { x: cssW - 72 - safe.right, y: safe.top, w: 72, h: 72 },
    bottomLimit: cssH - safe.bottom,
  };
}

/** Largest score font (<= basePx) that fits maxW, using a per-glyph estimate for tabular Rajdhani. */
export function fitScorePx(chars: number, maxW: number, basePx: number): number {
  const need = chars * 0.56 * basePx;
  if (need <= maxW) return basePx;
  return Math.max(20, Math.floor((maxW / (chars * 0.56)) * 10) / 10);
}

// --- HUD text boxes (WS-H, bug 4 + pace chip placement; pure, measure injected) ---

/** Gap between the multiplier text and the CHAIN label (bug 4: no longer a fixed x offset). */
export const CHAIN_GAP_PX = 10;
/** Pace chip metrics. */
const PACE_PAD_X = 8;
const PACE_PAD_Y = 4;
const PACE_LINE_PX = 12;
const PACE_LINE_GAP = 2;
/** Gap under the pause button: the field frame line sits about 2 px below it (QA v3), so the plate clears it. */
const PACE_FRAME_CLEAR = 8;
/** Pause button rect height (CSS px), mirrored from hudLayout. */
const PAUSE_H = 72;
/** Digit height / font size for the big score (no descenders). */
const SCORE_GLYPH_H = 0.75;

export interface HudBox {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type HudMeasure = (text: string, px: number, bold: boolean) => number;
export interface HudTextsIn {
  /** Left block (same y values the renderer paints with). */
  scoreText: string;
  scorePx: number;
  scoreY: number;
  multText: string;
  multY: number;
  chainText: string | null;
  chainY: number;
  /** Chain bar (ui.hud only), null when absent. */
  bar: HudBox | null;
  bestText: string;
  bestY: number;
  /** Center block. */
  timeText: string;
  daily: boolean;
  subtitle: string | null;
  warning: string | null;
  /** Pace chip lines, null = no chip. */
  paceLines: string[] | null;
}
export interface HudTextBoxes {
  score: HudBox;
  mult: HudBox;
  chain: HudBox | null;
  bar: HudBox | null;
  best: HudBox;
  time: HudBox;
  dailyLabel: HudBox | null;
  subtitle: HudBox | null;
  warning: HudBox | null;
  pace: HudBox | null;
  pause: HudBox;
}

const boxHit = (a: HudBox, b: HudBox): boolean =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/**
 * Every top-HUD text box for one frame, with the collision fixes: CHAIN sits
 * after the measured multiplier; the mutator subtitle and wind warning drop
 * (padTop + 58, then under whatever they hit) when they would touch the left
 * block; the pace chip sits under the pause button and slides below any
 * center line it would touch. Pure: `measure` is injected.
 */
export function hudTextBoxes(
  viewport: { w: number; h: number },
  safe: { top: number; right: number; bottom: number; left: number },
  t: HudTextsIn,
  measure: HudMeasure,
): HudTextBoxes {
  const pad = HUD_PAD + safe.left;
  const padTop = HUD_PAD + safe.top;
  const mk = (x: number, y: number, text: string, px: number, bold: boolean): HudBox => ({
    x,
    y,
    w: measure(text, px, bold),
    h: Math.ceil(px * 1.2),
  });
  const score = mk(pad, t.scoreY, t.scoreText, t.scorePx, true);
  score.h = Math.ceil(t.scorePx * SCORE_GLYPH_H); // digits only: cap height, not the line box
  const mult = mk(pad, t.multY, t.multText, 18, true);
  const chain = t.chainText ? mk(pad + mult.w + CHAIN_GAP_PX, t.chainY, t.chainText, 14, true) : null;
  const best = mk(pad, t.bestY, t.bestText, 14, false);
  const time = mk(0, padTop, t.timeText, 22, false);
  time.x = viewport.w / 2 - time.w / 2;
  const centered = (y: number, text: string, px: number): HudBox => {
    const b = mk(0, y, text, px, true);
    b.x = viewport.w / 2 - b.w / 2;
    return b;
  };
  const obstacles = [score, mult, best, ...(chain ? [chain] : []), ...(t.bar ? [t.bar] : [])];
  const dailyLabel = t.daily ? centered(padTop + 28, "☀ D A I L Y   P A T R O L", 12) : null;

  // Center lines below the daily label. Default y as today; drop only on a hit.
  const lines: { box: HudBox | null; text: string | null; baseY: number }[] = [
    { box: null, text: t.daily ? t.subtitle : null, baseY: padTop + 44 },
    { box: null, text: t.daily ? t.warning : null, baseY: t.daily && t.subtitle ? padTop + 60 : padTop + 44 },
  ];
  let floor = -Infinity;
  let dropped = false;
  for (const ln of lines) {
    if (!ln.text) continue;
    let y = Math.max(ln.baseY, floor);
    let box = centered(y, ln.text, 11);
    const candidates = [padTop + 58];
    let hit = obstacles.find((o) => boxHit(box, o));
    if (hit && !dropped) {
      y = Math.max(y, candidates[0]);
      box = centered(y, ln.text, 11);
      hit = obstacles.find((o) => boxHit(box, o));
    }
    for (let i = 0; hit && i < 4; i++) {
      y = hit.y + hit.h + 2;
      box = centered(y, ln.text, 11);
      hit = obstacles.find((o) => boxHit(box, o));
    }
    if (y > ln.baseY) dropped = true;
    ln.box = box;
    floor = box.y + 16; // today's line pitch
  }
  const subtitle = lines[0].box;
  const warning = lines[1].box;

  const pause: HudBox = { x: viewport.w - 72 - safe.right, y: safe.top, w: 72, h: PAUSE_H };
  let pace: HudBox | null = null;
  if (t.paceLines && t.paceLines.length > 0) {
    let w = 0;
    for (const l of t.paceLines) w = Math.max(w, measure(l, PACE_LINE_PX, true));
    w += PACE_PAD_X * 2;
    const h = PACE_PAD_Y * 2 + t.paceLines.length * PACE_LINE_PX + (t.paceLines.length - 1) * PACE_LINE_GAP;
    const right = viewport.w - 18 - safe.right;
    pace = { x: right - w, y: pause.y + pause.h + PACE_FRAME_CLEAR, w, h };
    const others = [time, ...(dailyLabel ? [dailyLabel] : []), ...(subtitle ? [subtitle] : []), ...(warning ? [warning] : [])];
    for (let i = 0; i < 6; i++) {
      const hit = others.find((o) => boxHit(pace as HudBox, o));
      if (!hit) break;
      pace = { ...pace, y: hit.y + hit.h + 3 };
    }
  }
  return { score, mult, chain, bar: t.bar, best, time, dailyLabel, subtitle, warning, pace, pause };
}

/** Chevron look from distance to the visible edge (world units) and closing speed (units/s). Pure. */
export function radarChevron(dist: number, speed: number): { tti: number; alpha: number; size: number } {
  const tti = speed > 1e-6 ? Math.max(0, Math.min(EDGE_RADAR_HORIZON_S, dist / speed)) : EDGE_RADAR_HORIZON_S;
  const urgency = 1 - tti / EDGE_RADAR_HORIZON_S; // 0 far, 1 imminent
  return { tti, alpha: 0.3 + 0.7 * urgency, size: 1 + 0.9 * urgency };
}

// Kill pop budget (cosmetic, wall clock). The clock is injectable for tests.
let popClock: () => number = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
let lastPopAt = -Infinity;
let lastFireAt = -Infinity;
let batchKillCount = 0;
/** Test seam: replace the clock and clear the budget. */
export function resetKillPopBudget(clock?: () => number, schedule?: GrazeScheduler): void {
  if (clock) popClock = clock;
  if (schedule) grazeSchedule = schedule;
  lastPopAt = -Infinity;
  lastFireAt = -Infinity;
  batchKillCount = 0;
  lastGrazePopAt = -Infinity;
  grazeHeld = 0;
  if (grazeTimer !== null) grazeCancel(grazeTimer);
  grazeTimer = null;
  for (const k of Object.keys(countPops) as CountKind[]) {
    const st = countPops[k];
    if (st.timer !== null) grazeCancel(st.timer);
    st.timer = null;
    st.last = -Infinity;
    st.pending = null;
  }
}

// Graze popup coalescing (bug 5). Timer seam is injectable for tests.
export interface GrazeScheduler {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}
let grazeSchedule: GrazeScheduler = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};
const grazeCancel = (h: unknown): void => grazeSchedule.clear(h);
let lastGrazePopAt = -Infinity;
let grazeHeld = 0;
let grazeTimer: unknown = null;

/** Show one graze popup for `points` plus anything held; a held remainder flushes after the gap. */
function grazePop(ctx: FxContext, x: number, y: number, points: number): void {
  const { popups } = ctx;
  const now = popClock();
  grazeHeld += points;
  if (grazeTimer !== null) {
    grazeCancel(grazeTimer);
    grazeTimer = null;
  }
  if (now - lastGrazePopAt >= GRAZE_POP_MIN_GAP_MS) {
    lastGrazePopAt = now;
    const total = grazeHeld;
    grazeHeld = 0;
    popups.spawn(x, y + 0.55, `+${total}`, PALETTE.gold, 0.72, 1.15);
    return;
  }
  const wait = Math.max(0, lastGrazePopAt + GRAZE_POP_MIN_GAP_MS - now);
  grazeTimer = grazeSchedule.set(() => {
    grazeTimer = null;
    if (grazeHeld <= 0) return;
    lastGrazePopAt = popClock();
    const total = grazeHeld;
    grazeHeld = 0;
    popups.spawn(x, y + 0.55, `+${total}`, PALETTE.gold, 0.72, 1.15);
  }, wait);
}

export type CountKind = "chain" | "pulse";
interface CountPopState {
  last: number;
  timer: unknown;
  pending: { x: number; y: number; n: number } | null;
}
const countPops: Record<CountKind, CountPopState> = {
  chain: { last: -Infinity, timer: null, pending: null },
  pulse: { last: -Infinity, timer: null, pending: null },
};
const COUNT_POP_LOOK: Record<CountKind, { word: string; color: string }> = {
  chain: { word: "CHAIN", color: PALETTE.goldPale },
  pulse: { word: "PULSE", color: PALETTE.pulse },
};

/** Rate-limited CHAIN xN / PULSE xN pop: one per COUNT_POP_MIN_GAP_MS per kind, latest value wins. */
export function countPop(ctx: FxContext, kind: CountKind, n: number, x: number, y: number): void {
  const st = countPops[kind];
  const look = COUNT_POP_LOOK[kind];
  const show = (px: number, py: number, pn: number): void => {
    st.last = popClock();
    ctx.popups.spawn(px, py + 0.7, `${look.word} \u00d7${pn}`, look.color, 0.5);
  };
  const now = popClock();
  if (now - st.last >= COUNT_POP_MIN_GAP_MS) {
    if (st.timer !== null) grazeCancel(st.timer);
    st.timer = null;
    st.pending = null;
    show(x, y, n);
    return;
  }
  st.pending = { x, y, n };
  if (st.timer !== null) return;
  st.timer = grazeSchedule.set(() => {
    st.timer = null;
    const p = st.pending;
    st.pending = null;
    if (p && !firePopQuiet(ctx)) show(p.x, p.y, p.n);
  }, Math.max(0, st.last + COUNT_POP_MIN_GAP_MS - now));
}

/**
 * Call once per drained batch, before the events are handled: burst kills are
 * pushed before the overdriveFire / shockwave event, so the quiet window and
 * the tick's kill count must be captured first.
 */
export function primeFire(events: readonly GameEvent[]): void {
  let kills = 0;
  for (const e of events) {
    if (e.type === "overdriveFire") lastFireAt = popClock();
    else if (e.type === "droneKilled") kills++;
  }
  batchKillCount = kills;
}

/** True while the form name owns the ship: popups other than it hold back. */
export function firePopQuiet(ctx: FxContext): boolean {
  return !!ctx.flags.overdriveFx?.formPopup && popClock() - lastFireAt < KILL_POP_AFTER_FIRE_MS;
}

/** True when this pickup's orb is being spent on a form, so its label is dropped. */
export function pickupLabelSuppressed(events: readonly GameEvent[], power: string, ctx: FxContext): boolean {
  if (!ctx.flags.overdriveFx?.formPopup) return false;
  return events.some((o) => o.type === "overdriveFire" && o.form && o.power === power);
}

/** Shield hit-stop length in ms: the registry param, clamped to its bounds. */
export function hudHitStopMs(hud: HudParams): number {
  const ms = hud.hitStopShieldMs ?? 60;
  return Math.max(0, Math.min(150, ms));
}

/** Offensive hit-stop constants (gated by `ui.hud.offensiveHitStop` and full effects). */
export const HIT_STOP_OVERDRIVE_FIRE_MS = 28;
export const HIT_STOP_SHOCKWAVE_MS = 28;
export const HIT_STOP_SHOCKWAVE_MIN_KILLS = 8;
export const HIT_STOP_VORTEX_COLLAPSE_MS = 40;

/**
 * Brief offensive hit-stop duration in ms for a gameplay event, or 0 when
 * `ui.hud.offensiveHitStop` is off, effects are lite, or the kill threshold is
 * not met. Pure helper for unit tests.
 */
export function offensiveHitStopMs(
  e: GameEvent,
  hud: HudParams | null,
  effects: "full" | "lite",
  batchKills = 0,
): number {
  if (!hud || hud.offensiveHitStop !== true || effects !== "full") return 0;
  if (e.type === "overdriveFire") return HIT_STOP_OVERDRIVE_FIRE_MS;
  if (e.type === "shockwave") return batchKills >= HIT_STOP_SHOCKWAVE_MIN_KILLS ? HIT_STOP_SHOCKWAVE_MS : 0;
  if (e.type === "vortexCollapse") return HIT_STOP_VORTEX_COLLAPSE_MS;
  return 0;
}

/** React to a gameplay event. */
export function onEvent(e: GameEvent, ctx: FxContext): void {
  const { particles, popups, audio, world } = ctx;
  switch (e.type) {
    case "droneKilled": {
      const streaks = ctx.flags.hud?.streakParticles === true;
      if (e.wasFrozen) {
        if (streaks) particles.burst(e.x, e.y, [PALETTE.freeze, PALETTE.white, "#dffaff"], 16, 4, 0.7, 0.1, "shard");
        else particles.burst(e.x, e.y, [PALETTE.freeze, PALETTE.white, "#dffaff"], 16, 4, 0.7, 0.1);
      } else if (e.source === "pulse") {
        particles.burst(e.x, e.y, [PALETTE.pulse, PALETTE.goldPale, "#ffcc77"], 16, 5, 0.65, 0.12);
      } else {
        particles.burst(e.x, e.y, [PALETTE.redBright, PALETTE.gold, "#ff8866"], 14, 5, 0.6, 0.12);
      }
      if (streaks) {
        particles.impactFlash?.(e.x, e.y, 0.38, e.wasFrozen ? "#dffaff" : PALETTE.white);
      }
      // no floating +points outside a real chain: with the dense swarm the
      // numbers cluttered the view. ui.hud adds a rising +N inside chains only.
      audio.droneKill();
      if (killPopAllowed(world.chainCount, ctx.flags.hud, ctx.effects)) {
        const now = popClock();
        if (now - lastPopAt >= KILL_POP_MIN_GAP_MS && !firePopQuiet(ctx)) {
          lastPopAt = now;
          popups.spawnRising(e.x, e.y + 0.3, `+${e.points}`, PALETTE.goldPale, 0.5, POP_MS / 1000, POP_RISE_WORLD);
        }
      }
      break;
    }
    case "overdriveFire": {
      lastFireAt = popClock();
      const holdMs = offensiveHitStopMs(e, ctx.flags.hud, ctx.effects, batchKillCount);
      if (holdMs > 0) ctx.holdSim(holdMs);
      break;
    }
    case "shockwave": {
      const holdMs = offensiveHitStopMs(e, ctx.flags.hud, ctx.effects, batchKillCount);
      if (holdMs > 0) ctx.holdSim(holdMs);
      break;
    }
    case "vortexCollapse": {
      const holdMs = offensiveHitStopMs(e, ctx.flags.hud, ctx.effects, batchKillCount);
      if (holdMs > 0) ctx.holdSim(holdMs);
      break;
    }
    case "graze":
      particles.burst(e.x, e.y, [PALETTE.goldPale, PALETTE.white], 5, 2.5, 0.3, 0.06);
      particles.grazeArc(Math.atan2(e.y - world.ship.y, e.x - world.ship.x));
      audio.graze();
      void hapticGraze();
      if (!firePopQuiet(ctx)) grazePop(ctx, e.x, e.y, e.points);
      if (ctx.flags.hud?.pops && ctx.effects === "full") particles.ringPulse();
      break;
    case "grazeUpgrade":
      if (e.tier === 3) {
        particles.burst(e.x, e.y, [PALETTE.gold, PALETTE.white], 6, 3.0, 0.32, 0.065);
        particles.grazeArc(Math.atan2(e.y - world.ship.y, e.x - world.ship.x));
        audio.graze();
        void hapticGraze();
        if (ctx.flags.hud?.pops && ctx.effects === "full") particles.ringPulse();
      }
      break;
    case "shieldDetonate": {
      const hud = ctx.flags.hud;
      if (!hud || ctx.effects !== "full") break;
      if (hud.hitStop) ctx.holdSim(hudHitStopMs(hud));
      if (hud.pops) {
        if (hud.streakParticles) particles.burst(e.x, e.y, [PALETTE.shield, PALETTE.white, "#cfeeff"], 18, 5.5, 0.55, 0.1, "shard");
        else particles.burst(e.x, e.y, [PALETTE.shield, PALETTE.white, "#cfeeff"], 18, 5.5, 0.55, 0.1);
      }
      if (hud.streakParticles) particles.impactFlash?.(e.x, e.y, 0.85, PALETTE.white);
      break;
    }
  }
}

// Danger vignette state: eased so a drone grazing past does not strobe the edge.
let vigLevel = 0;
let vigLastT = 0;
let vigGrad: CanvasGradient | null = null;
let vigW = 0;
let vigH = 0;

/** Screen-space overlay drawn once per frame inside the field clip. Vignette only, ui.hud + full effects. */
export function drawOverlay(g: CanvasRenderingContext2D, world: World, opts: RenderOpts): void {
  const hud = opts.flags.hud;
  if (!hud || !hud.vignette || opts.effects !== "full" || world.phase !== "playing") {
    vigLevel = 0;
    return;
  }
  const dt = Math.min(0.1, Math.max(0, opts.uiTime - vigLastT));
  vigLastT = opts.uiTime;
  const target = vignetteAmount(world);
  vigLevel += (target - vigLevel) * Math.min(1, dt / VIGNETTE_EASE);
  const a = vigLevel * hud.vignetteMaxAlpha;
  if (a < 0.01) return;
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const w = g.canvas.width / dpr;
  const h = g.canvas.height / dpr;
  if (!vigGrad || vigW !== w || vigH !== h) {
    const r = Math.hypot(w, h) / 2;
    vigGrad = g.createRadialGradient(w / 2, h / 2, r * 0.55, w / 2, h / 2, r);
    vigGrad.addColorStop(0, "rgba(255,68,85,0)");
    vigGrad.addColorStop(1, "rgba(255,68,85,1)");
    vigW = w;
    vigH = h;
  }
  g.save();
  g.globalAlpha = a;
  g.fillStyle = vigGrad;
  g.fillRect(0, 0, w, h);
  g.restore();
}
