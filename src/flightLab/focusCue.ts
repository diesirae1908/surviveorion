import { FOCUS } from "./tuning";
import { focusLeft, streakCount, streakLeft, type FocusState } from "./focus";

/**
 * Flight Lab 04c: the FOCUS cue over the pilot, read straight from the real
 * state machine (focus.ts). Pure: no DOM, no clock of its own. The cue reads
 * sim time only, so a paused flight shows the same cue until it resumes.
 *
 *   first distinct graze  -> FOCUS 1/2 with the real window draining
 *   second distinct graze -> FOCUS 2/2 (inverted, for TRIGGER_HOLD of sim time)
 *   then                  -> SLOW MOTION 3.2 with the real 4 s draining
 *   expiry, cooldown      -> nothing
 */
export const FOCUS_CUE = {
  /** Sim seconds the inverted FOCUS 2/2 holds before SLOW MOTION takes over. */
  triggerHold: 0.45,
  /** Wall seconds a passed drone keeps its blue mark. */
  markTime: 0.75,
  /** Distance from the ship centre to the near edge of the label, world units (clears the Ram ring at 1.06). */
  gapWorld: 1.3,
  /** The clock and score band at the top of the screen, css px under the safe area. */
  topBand: 46,
  /** Margin to every screen edge, css px. */
  edge: 6,
};

export type FocusCueKind = "streak" | "trigger" | "slow";

export interface FocusCue {
  kind: FocusCueKind;
  text: string;
  /** 0..1 share of the bar still lit (the real window or the real FOCUS time). */
  k: number;
}

/** The cue the pilot should see right now, or null (nothing to say). */
export function focusCue(f: FocusState, simTime: number): FocusCue | null {
  if (f.phase === "active") {
    if (f.elapsed < FOCUS_CUE.triggerHold) return { kind: "trigger", text: `FOCUS ${FOCUS.needed}/${FOCUS.needed}`, k: 1 };
    const left = focusLeft(f);
    return { kind: "slow", text: `SLOW MOTION ${left.toFixed(1)}`, k: Math.max(0, Math.min(1, left / FOCUS.duration)) };
  }
  if (f.phase !== "idle") return null;
  const n = streakCount(f);
  if (n <= 0 || n >= FOCUS.needed) return null;
  const k = streakLeft(f, simTime) / FOCUS.window;
  if (k <= 0) return null;
  return { kind: "streak", text: `FOCUS ${n}/${FOCUS.needed}`, k: Math.min(1, k) };
}

/** Something on screen the label should not cover (css px). */
export interface CueCircle {
  x: number;
  y: number;
  r: number;
  /** How much covering it costs (default 1, a drone). */
  weight?: number;
}
export interface CueSegment {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Half width of the drawn band. */
  hw: number;
}

export interface CueBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface CueBox {
  x: number;
  y: number;
  w: number;
  h: number;
  below: boolean;
  /** Which spot around the ship (placeCueAround): kept from frame to frame. */
  slot?: number;
}

/** What a red charger line counts against the drones under a label: in the lab, and in the Daily (never traded for a crowd). */
const LAB_LINE_WEIGHT = 6;
export const CUE_LINE_WEIGHT = 40;

/** Overlap score of a label box: drones count 1 (or their own `weight`), a red charger line `line`. */
export function cuePenalty(x: number, y: number, w: number, h: number, circles: readonly CueCircle[], segments: readonly CueSegment[], line = LAB_LINE_WEIGHT): number {
  let p = 0;
  for (const c of circles) {
    const nx = Math.max(x, Math.min(c.x, x + w));
    const ny = Math.max(y, Math.min(c.y, y + h));
    if ((c.x - nx) ** 2 + (c.y - ny) ** 2 <= c.r * c.r) p += c.weight ?? 1;
  }
  for (const s of segments) {
    const len = Math.hypot(s.x1 - s.x0, s.y1 - s.y0);
    const n = Math.max(2, Math.ceil(len / 6));
    for (let i = 0; i <= n; i++) {
      const px = s.x0 + ((s.x1 - s.x0) * i) / n;
      const py = s.y0 + ((s.y1 - s.y0) * i) / n;
      if (px >= x - s.hw && px <= x + w + s.hw && py >= y - s.hw && py <= y + h + s.hw) {
        p += line;
        break;
      }
    }
  }
  return p;
}

/**
 * Where the label goes: centred over the ship, clamped to the edges, flipped
 * under the ship when the top (or the clock band) is too close, and moved to
 * the side with less under it so it never sits on nearby drones or a red
 * line. `prevBelow` keeps the side it had unless the other is strictly
 * clearer (no flicker), and `canSwitch` holds a fresh switch for a moment.
 */
export function placeCue(
  shipX: number,
  shipY: number,
  w: number,
  h: number,
  gap: number,
  bounds: CueBounds,
  circles: readonly CueCircle[],
  segments: readonly CueSegment[],
  prevBelow: boolean | null,
  canSwitch = true,
): CueBox {
  const x = Math.max(bounds.left, Math.min(shipX - w / 2, bounds.right - w));
  const aboveY = shipY - gap - h;
  const belowY = shipY + gap;
  const aboveFits = aboveY >= bounds.top;
  const belowFits = belowY + h <= bounds.bottom;
  let below: boolean;
  if (!aboveFits && belowFits) below = true;
  else if (!belowFits && aboveFits) below = false;
  else if (!aboveFits && !belowFits) below = false;
  else {
    const pa = cuePenalty(x, aboveY, w, h, circles, segments);
    const pb = cuePenalty(x, belowY, w, h, circles, segments);
    const keep = prevBelow ?? false;
    if (!canSwitch) below = keep;
    else if (keep) below = !(pa < pb);
    else below = pb < pa;
  }
  const y = below ? belowY : Math.max(bounds.top, aboveY);
  return { x, y, w, h, below };
}

/** Something painted on top of the field: a HUD box, or words (a lower `weight`: a label may cover them if it must). */
export interface CueBlock {
  x: number;
  y: number;
  w: number;
  h: number;
  weight?: number;
}
const HUD_WEIGHT = 1000;
/** Seconds the label rests between moves, and when a charger line has come under it. */
const REST = 1;
const REST_ON_LINE = 0.35;
/** A spot outside the ship's own column must be this much clearer to leave the current one (in drones). */
const SIDE_MARGIN = 2;
/** How far aside a corner spot starts, in gaps: past the charger's lane through the ship. */
const CORNER_REACH = 0.75;
/** Spots around the ship, best first: over, under, then corners before sides (corners leave the way out open). `out` is away from the nearer side wall. */
const CUE_SPOTS: readonly { out: -1 | 0 | 1; down: -1 | 0 | 1 }[] = [
  { out: 0, down: -1 },
  { out: 0, down: 1 },
  { out: 1, down: -1 },
  { out: 1, down: 1 },
  { out: 1, down: 0 },
  { out: -1, down: -1 },
  { out: -1, down: 1 },
  { out: -1, down: 0 },
];

/**
 * The Daily's placement. Over or under the ship as in `placeCue`, and when both
 * are blocked and a spot beside the ship is clearly better, there: every spot
 * keeps about the same `gap` from the ship, so the label stays with it. A spot
 * off the screen is out, and so is one on a HUD box while another is left.
 * `prev` is the last frame's `slot` and `since` the seconds since the label last
 * moved: it stays until another spot is clearly better, and rests between moves
 * (less when a charger line runs under it, not at all when its spot is gone).
 * A crowd on every side keeps it over or under the ship.
 */
export function placeCueAround(
  shipX: number,
  shipY: number,
  w: number,
  h: number,
  gap: number,
  bounds: CueBounds,
  circles: readonly CueCircle[],
  segments: readonly CueSegment[],
  hud: readonly CueBlock[],
  prev: number | null,
  since = Infinity,
): CueBox {
  const clampX = (x: number): number => Math.max(bounds.left, Math.min(x, bounds.right - w));
  const out = shipX <= (bounds.left + bounds.right) / 2 ? 1 : -1;
  const spots = CUE_SPOTS.map((s) => {
    const side = s.out * out;
    // a corner is the spot over or under, slid aside: it slides back at a wall instead of being lost
    const reach = s.down === 0 ? gap : gap * CORNER_REACH;
    const x0 = side === 0 ? shipX - w / 2 : side > 0 ? shipX + reach : shipX - reach - w;
    const x = s.down === 0 ? x0 : clampX(x0);
    const y = s.down < 0 ? shipY - gap - h : s.down > 0 ? shipY + gap : Math.max(bounds.top, Math.min(shipY - h / 2, bounds.bottom - h));
    let cost = Infinity;
    if (x >= bounds.left && x + w <= bounds.right && y >= bounds.top && y + h <= bounds.bottom) {
      cost = cuePenalty(x, y, w, h, circles, segments, CUE_LINE_WEIGHT);
      for (const b of hud) if (x < b.x + b.w && b.x < x + w && y < b.y + b.h && b.y < y + h) cost += b.weight ?? HUD_WEIGHT;
    }
    return { x, y, slot: side * 3 + s.down, column: side === 0, below: s.down > 0, cost };
  });
  let at = spots.find((s) => s.slot === prev && s.cost < HUD_WEIGHT);
  if (!at || since >= (at.cost >= CUE_LINE_WEIGHT ? REST_ON_LINE : REST)) {
    // no spot yet (or it is gone): over the ship, else under it
    at ??= spots.find((s) => s.column && s.cost < HUD_WEIGHT) ?? { ...spots[0], cost: Infinity };
    const from = at;
    for (const s of spots) {
      const margin = s.column && from.column ? 1 : SIDE_MARGIN;
      if (s.cost < at.cost && s.cost <= from.cost - margin) at = s;
    }
  }
  return { x: at.x, y: Math.max(bounds.top, at.y), w, h, below: at.below, slot: at.slot };
}

/** Label look (css px). */
export const CUE_STYLE = {
  font: '700 17px "Rajdhani", system-ui, sans-serif',
  fontSmall: '700 13px "Rajdhani", system-ui, sans-serif',
  /** Bright cyan on near black: about 12:1. */
  cyan: "120, 225, 255",
  ink: "6, 14, 26",
};

/** Label size for a cue at a font size (17 in flight, 13 in the Help example). */
export function cueSize(ctx: CanvasRenderingContext2D, cue: FocusCue, small = false): { w: number; h: number } {
  ctx.save();
  ctx.font = small ? CUE_STYLE.fontSmall : CUE_STYLE.font;
  const tw = ctx.measureText(cue.text).width;
  ctx.restore();
  const fs = small ? 13 : 17;
  return { w: Math.ceil(tw + (small ? 14 : 20)), h: fs + (small ? 12 : 15) };
}

/**
 * The label itself, screen upright: a dark pill with a cyan edge, the words,
 * and the real time left as a bar. FOCUS 2/2 is inverted (cyan pill, dark
 * words) for its short hold: one steady state change, never a blink.
 */
export function drawFocusLabel(ctx: CanvasRenderingContext2D, box: { x: number; y: number; w: number; h: number }, cue: FocusCue, small = false): void {
  const { x, y, w, h } = box;
  const inv = cue.kind === "trigger";
  const fs = small ? 13 : 17;
  const c = CUE_STYLE.cyan;
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = inv ? `rgb(${c})` : `rgba(${CUE_STYLE.ink}, 0.9)`;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = `rgb(${c})`;
  ctx.lineWidth = small ? 1 : 1.5;
  ctx.strokeRect(x + 0.75, y + 0.75, w - 1.5, h - 1.5);
  ctx.font = small ? CUE_STYLE.fontSmall : CUE_STYLE.font;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillStyle = inv ? `rgb(${CUE_STYLE.ink})` : `rgb(${c})`;
  ctx.fillText(cue.text, x + w / 2, y + (small ? 3 : 4));
  // the bar: the real window or the real FOCUS time left
  const bw = w - (small ? 10 : 14);
  const bx = x + (w - bw) / 2;
  const by = y + fs + (small ? 4 : 6);
  const bh = small ? 2 : 3;
  ctx.fillStyle = inv ? `rgba(${CUE_STYLE.ink}, 0.35)` : `rgba(${c}, 0.25)`;
  ctx.fillRect(bx, by, bw, bh);
  ctx.fillStyle = inv ? `rgb(${CUE_STYLE.ink})` : `rgb(${c})`;
  ctx.fillRect(bx, by, bw * Math.max(0, Math.min(1, cue.k)), bh);
  ctx.restore();
}
