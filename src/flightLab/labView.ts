import { PALETTE, SHIP } from "../config";
import { droneRadius } from "../enemies";
import { fieldLayout } from "../playView";
import type { Drone, Ship } from "../types";
import { segDist2, type Charger } from "./charger";
import type { FocusState } from "./focus";
import { focusDepth, focusLeft } from "./focus";
import { CUE_STYLE, FOCUS_CUE, type CueBox, type CueCircle, type CueSegment, type FocusCue, cueSize, drawFocusLabel, focusCue, placeCue, placeCueAround, type CueBlock, CUE_LINE_WEIGHT } from "./focusCue";
import { CHARGER, FOCUS, RAM } from "./tuning";

/**
 * Lab overlays drawn on the engine canvas right after `Renderer.render`:
 * the charger and its telegraph, the FOCUS streak and slow, the gold wake,
 * bounded shockwave distortion, and the rivalry chips under the timer.
 * Presentation only: nothing here reads or writes the sim beyond drawing.
 *
 * FOCUS reads without sound (Flight Lab 04c): one screen-upright label just
 * over the pilot, timed by the real state (FOCUS 1/2 with the window
 * draining, FOCUS 2/2, then SLOW MOTION with the real seconds left), a short
 * blue mark on each drone the pilot passed, the blue shockwave at onset, a
 * steady blue rim, a cool ring and short wake on every slowed hostile while
 * it lasts, the pilot's gold wake, and a contracting ring at release. The
 * label clamps to the screen, flips under the pilot near the top and moves
 * off nearby drones and red charger lines. Nothing pulses on a clock, so a
 * paused flight shows a still frame.
 */
export interface ViewFrame {
  cssW: number;
  cssH: number;
  dpr: number;
  viewW: number;
  viewH: number;
  uiTime: number;
  /** Interpolation alpha between fixed steps. */
  alpha: number;
  reduced: boolean;
  safeTop: number;
  /** Current flight time (for the streak window arc). */
  simTime: number;
  /**
   * Where this frame's css box sits on the canvas (css px; 0 when it is the
   * whole canvas). The real game draws in its letterboxed field.
   */
  ox?: number;
  oy?: number;
  /**
   * The Daily: what the page paints on top (css px in this box). With it the
   * FOCUS label keeps off those boxes and may stand beside the ship when over
   * and under it are both taken. Absent in the lab: over or under only.
   */
  hud?: readonly CueBlock[];
}

interface Ripple {
  x: number; // css px
  y: number;
  t: number; // 0..1
  life: number; // seconds
  maxR: number; // css px
  strength: number;
}

/** A world-space ring centred where the pilot was (onset expands, release contracts). */
interface Wave {
  x: number;
  y: number;
  t: number; // seconds alive
  life: number;
  kind: "on" | "off" | "ramOff";
}

/** In-flight score target under the clock (text and 0..1 fill). */
export interface ScoreMarker {
  text: string;
  k: number;
}

/** Ram as drawn: seconds left on the engine's own Starshell timer and its full length. */
export interface RamView {
  left: number;
  full: number;
}

const RAM_GOLD = "255, 215, 0";
const RAM_WHITE = "255, 250, 235";

/** Inside the warning the ring and chip blink (steady white in reduced motion). */
function ramBlink(left: number, uiTime: number, reduced: boolean): boolean {
  if (left > RAM.warnFrom) return false;
  return reduced ? true : Math.sin(uiTime * Math.PI * 2 * (left < 0.6 ? 9 : 6)) > 0;
}

/**
 * FOCUS motion detail in a crowd: within `radius` (world units) of `from`
 * other drones the wake starts to shorten and the outline to thin, fully by
 * `full`. `wake` is the longest wake (the 04c wake was 0.6 units, square-ended).
 */
export const FOCUS_CROWD = { radius: 1.2, from: 2, full: 6, wake: 0.38 };

/** 0 alone .. 1 in a full crowd. */
export function slowedCrowd(neighbours: number): number {
  return Math.max(0, Math.min(1, (neighbours - FOCUS_CROWD.from) / (FOCUS_CROWD.full - FOCUS_CROWD.from)));
}

/** "×4 ON THE LINE" (css px): how far over its spot on the line it sits, and the room it keeps to the field's edge (the screen shake moves it up to 3.5). */
const BAIT = { px: 17, stroke: 3, rise: 18, margin: 4 };

/**
 * Where the bait count's centre goes, css px in the field: over `at`, as ever,
 * while all of it (outline included) is on the field. Else it slides in from
 * the side and, where it must also change height or would slide over the
 * charger, takes the nearest height that is clear: over or under its spot, or
 * just over or under the charger's `body`.
 */
function placeBait(at: { x: number; y: number }, w: number, h: number, field: { w: number; h: number }, body: { x: number; y: number; r: number }): { x: number; y: number } {
  const [halfW, halfH] = [w / 2 + BAIT.margin, h / 2 + BAIT.margin];
  const within = (v: number, half: number, size: number): number => (size < half * 2 ? size / 2 : Math.max(half, Math.min(v, size - half)));
  const usual = at.y - BAIT.rise;
  const x = within(at.x, halfW, field.w);
  if (x === at.x && within(usual, halfH, field.h) === usual) return { x, y: usual };
  const aside = Math.max(0, Math.abs(body.x - x) - w / 2);
  const clear = (y: number): boolean => Math.hypot(aside, Math.max(0, Math.abs(body.y - y) - h / 2)) >= body.r;
  const reach = body.r + h / 2 + 0.01;
  const heights = [usual, at.y + BAIT.rise, body.y - reach, body.y + reach]
    .filter((y) => within(y, halfH, field.h) === y && clear(y))
    .sort((a, b) => Math.abs(a - usual) - Math.abs(b - usual));
  return { x, y: heights[0] ?? within(usual, halfH, field.h) };
}

const RIPPLE_CAP = 3;
const WAVE_CAP = 2;
const FOCUS_BLUE = "140, 210, 255";

export class LabView {
  private ripples: Ripple[] = [];
  private waves: Wave[] = [];
  private wake: { x: number; y: number; t: number }[] = [];
  private wakeHeat = 0;
  /** Split chip: text, color, seconds left. */
  private chip: { text: string; color: string; left: number } | null = null;
  /** This frame's drones (read only, for the bait count on a locked line). */
  private drones: readonly Drone[] = [];
  /** A ram just landed: the timer ring flares (seconds left of the flare). */
  private ramFlare = 0;
  /** Drones the pilot just passed close to (FOCUS 1/2, 2/2): a short blue mark each. */
  private marks: { drone: Drone; t: number }[] = [];
  /** This frame's charger list, ship and whether it flies (label placement). */
  private chargers: readonly Charger[] = [];
  private ship: Ship | null = null;
  /** Side of the FOCUS label last frame (null: no label), and a hold after a flip. */
  private cueBelow: boolean | null = null;
  /** The Daily's spot around the ship last frame (null: no label). */
  private cueSlot: number | null = null;
  /** Seconds since that spot last changed under a label. */
  private cueRest = Infinity;
  private cueHold = 0;

  clear(): void {
    this.ripples.length = 0;
    this.waves.length = 0;
    this.wake.length = 0;
    this.wakeHeat = 0;
    this.chip = null;
    this.ramFlare = 0;
    this.marks.length = 0;
    this.cueBelow = null;
    this.cueSlot = null;
    this.cueHold = 0;
    this.cueRest = Infinity;
  }

  /** The drone a counted close pass went by: a blue accent for FOCUS_CUE.markTime. */
  markDrone(d: Drone): void {
    this.marks = this.marks.filter((m) => m.drone !== d);
    this.marks.push({ drone: d, t: 0 });
    if (this.marks.length > 4) this.marks.shift();
  }

  /** Drones still marked (tests and the Help example read this). */
  get markedDrones(): Drone[] {
    return this.marks.map((m) => m.drone);
  }

  /** A ram hit: the ring flares and the field ripples at the contact point. */
  ramHit(f: ViewFrame, x: number, y: number, charger: boolean): void {
    this.ramFlare = charger ? 0.28 : 0.16;
    this.ripple(f, x, y, charger ? 2.6 : 1.2, charger ? 1.2 : 0.6);
  }

  /** The shell ran out: a gold ring closes back onto the pilot. */
  ramOff(f: ViewFrame, x: number, y: number): void {
    if (this.waves.length >= WAVE_CAP) this.waves.shift();
    this.waves.push({ x, y, t: 0, life: f.reduced ? 0.35 : 0.4, kind: "ramOff" });
    this.ramFlare = 0;
  }

  /** Drones within FOCUS_CROWD.radius of each drone this frame (FOCUS detail thins in a crowd). */
  private crowd = new Map<Drone, number>();

  /** World units -> css px. */
  toCss(f: ViewFrame, x: number, y: number): { x: number; y: number; scale: number } {
    const lay = fieldLayout(f.cssW, f.cssH, f.viewW, f.viewH);
    return { x: f.cssW / 2 + x * lay.scale, y: f.cssH / 2 - y * lay.scale, scale: lay.scale };
  }

  /** Distortion ring at a world point (bounded count; skipped in reduced motion). */
  ripple(f: ViewFrame, wx: number, wy: number, worldR: number, strength = 1): void {
    if (f.reduced) return;
    const p = this.toCss(f, wx, wy);
    if (this.ripples.length >= RIPPLE_CAP) this.ripples.shift();
    this.ripples.push({ x: p.x, y: p.y, t: 0, life: 0.5, maxR: worldR * p.scale, strength });
  }

  /** FOCUS onset: the blue shockwave from the pilot (plus a lens ring in full motion). */
  focusWave(f: ViewFrame, x: number, y: number): void {
    if (this.waves.length >= WAVE_CAP) this.waves.shift();
    this.waves.push({ x, y, t: 0, life: f.reduced ? 0.6 : FOCUS.waveTime, kind: "on" });
    this.ripple(f, x, y, FOCUS.waveRadius * 0.8, 1.6);
  }

  /** FOCUS release: a ring that closes back onto the pilot. */
  focusRelease(f: ViewFrame, x: number, y: number): void {
    if (this.waves.length >= WAVE_CAP) this.waves.shift();
    this.waves.push({ x, y, t: 0, life: f.reduced ? 0.4 : 0.45, kind: "off" });
  }

  /** A graze lights the wake for a moment. */
  grazeWake(): void {
    this.wakeHeat = 0.55;
  }

  splitChip(text: string, color: string): void {
    this.chip = { text, color, left: 3.2 };
  }

  update(dt: number, ship: Ship, alive: boolean, focusActive = false): void {
    for (const r of this.ripples) r.t += dt / r.life;
    this.ripples = this.ripples.filter((r) => r.t < 1);
    for (const w of this.waves) w.t += dt;
    this.waves = this.waves.filter((w) => w.t < w.life);
    for (const m of this.marks) m.t += dt;
    this.marks = this.marks.filter((m) => m.t < FOCUS_CUE.markTime && m.drone.alive);
    this.cueHold = Math.max(0, this.cueHold - dt);
    this.cueRest += dt;
    this.wakeHeat = Math.max(0, this.wakeHeat - dt);
    // in FOCUS the pilot keeps a gold wake: the fast one among slow hostiles
    if (focusActive && alive) this.wakeHeat = Math.max(this.wakeHeat, 0.12);
    this.ramFlare = Math.max(0, this.ramFlare - dt);
    if (alive && this.wakeHeat > 0) this.wake.push({ x: ship.x, y: ship.y, t: 0 });
    for (const p of this.wake) p.t += dt;
    this.wake = this.wake.filter((p) => p.t < 0.45).slice(-40);
    if (this.chip) {
      this.chip.left -= dt;
      if (this.chip.left <= 0) this.chip = null;
    }
  }

  /** World-space layer: call with the 2D context in css-pixel transform. */
  drawWorld(
    ctx: CanvasRenderingContext2D,
    f: ViewFrame,
    chargers: readonly Charger[],
    focus: FocusState | null,
    ship: Ship,
    shipAlive: boolean,
    drones: readonly Drone[] = [],
    ram: RamView | null = null,
  ): void {
    const lay = fieldLayout(f.cssW, f.cssH, f.viewW, f.viewH);
    const s = lay.scale * f.dpr;
    ctx.save();
    ctx.setTransform(s, 0, 0, -s, (f.cssW / 2) * f.dpr, (f.cssH / 2) * f.dpr);
    ctx.beginPath();
    ctx.rect(-f.viewW / 2, -f.viewH / 2, f.viewW, f.viewH);
    ctx.clip();
    this.drawWorldLayer(ctx, f, chargers, focus, ship, shipAlive, drones, ram);
    ctx.restore();
  }

  /**
   * The world-space layer on a context already in world units (y up), the
   * way the real game's renderer holds it between its own layers.
   */
  drawWorldLayer(
    ctx: CanvasRenderingContext2D,
    f: ViewFrame,
    chargers: readonly Charger[],
    focus: FocusState | null,
    ship: Ship,
    shipAlive: boolean,
    drones: readonly Drone[] = [],
    ram: RamView | null = null,
  ): void {
    this.drones = drones;
    this.chargers = chargers;
    this.ship = shipAlive ? ship : null;
    ctx.save();
    for (const w of this.waves) this.drawWave(ctx, w, f);
    for (const c of chargers) this.drawTelegraph(ctx, c, f, ship, shipAlive);
    this.drawWake(ctx);
    for (const c of chargers) this.drawCharger(ctx, c, f);
    if (focus && shipAlive && focus.phase === "active") this.drawSlowed(ctx, f, chargers, focusDepth(focus));
    if (shipAlive) this.drawMarks(ctx, f);
    if (focus && shipAlive) this.drawFocusShip(ctx, focus, ship, f);
    if (ram && shipAlive && ram.left > 0) this.drawRamRing(ctx, ram, ship, f);
    ctx.restore();
  }

  /**
   * Ram timer: a heavy ring just outside the engine's gold shell, over a dark
   * collar so it reads on any background, draining clockwise from the top
   * with the real timer. It flares on every hit and blinks white through the
   * last RAM.warnFrom seconds.
   */
  private drawRamRing(ctx: CanvasRenderingContext2D, ram: RamView, ship: Ship, f: ViewFrame): void {
    const x = ship.prevX + (ship.x - ship.prevX) * f.alpha;
    const y = ship.prevY + (ship.y - ship.prevY) * f.alpha;
    const R = RAM.ringRadius;
    const k = Math.max(0, Math.min(1, ram.left / Math.max(0.01, ram.full)));
    const warn = ram.left <= RAM.warnFrom;
    const lit = ramBlink(ram.left, f.uiTime, f.reduced);
    const flare = this.ramFlare > 0 ? 1 : 0;
    const top = Math.PI / 2;
    ctx.save();
    ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(10, 10, 18, 0.75)";
    ctx.lineWidth = 0.17 + 0.05 * flare;
    ctx.beginPath();
    ctx.arc(x, y, R, 0, Math.PI * 2);
    ctx.stroke();
    // drained part: a faint track so the remaining share reads at a glance
    ctx.strokeStyle = `rgba(${RAM_GOLD}, 0.18)`;
    ctx.lineWidth = 0.06;
    ctx.beginPath();
    ctx.arc(x, y, R, 0, Math.PI * 2);
    ctx.stroke();
    // the time left (canvas y is up here: clockwise on screen = decreasing angle)
    const color = lit || flare ? RAM_WHITE : RAM_GOLD;
    ctx.strokeStyle = `rgba(${color}, ${warn && !lit ? 0.55 : 1})`;
    ctx.lineWidth = 0.1 + 0.06 * flare;
    ctx.beginPath();
    ctx.arc(x, y, R, top, top - Math.PI * 2 * k, true);
    ctx.stroke();
    ctx.restore();
  }

  /** Live drones inside a committed dash corridor (what the dash would sweep now). */
  private onLine(x0: number, y0: number, x1: number, y1: number): number {
    let n = 0;
    for (const d of this.drones) {
      if (!d.alive || d.allied) continue;
      const r = CHARGER.killRadius + droneRadius(d);
      if (segDist2(d.x, d.y, x0, y0, x1, y1) <= r * r) n++;
    }
    return n;
  }

  /** "×7 ON THE LINE" in gold beside the charger, upright in screen space and whole on the field. */
  private drawBaitCount(ctx: CanvasRenderingContext2D, f: ViewFrame, c: Charger, x: number, y: number, n: number): void {
    const lay = fieldLayout(f.cssW, f.cssH, f.viewW, f.viewH);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1 / lay.scale, -1 / lay.scale);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `700 ${BAIT.px}px "Rajdhani", system-ui, sans-serif`;
    ctx.lineWidth = BAIT.stroke;
    ctx.strokeStyle = "rgba(10, 10, 18, 0.85)";
    const text = `×${n} ON THE LINE`;
    const at = this.toCss(f, x, y);
    const body = { ...this.toCss(f, c.pathX0, c.pathY0), r: CHARGER.bodyRadius * 1.45 * lay.scale }; // to the tip of its nose
    const to = placeBait(at, ctx.measureText(text).width + BAIT.stroke, BAIT.px * 1.2 + BAIT.stroke, { w: f.cssW, h: f.cssH }, body);
    ctx.strokeText(text, to.x - at.x, to.y - at.y);
    ctx.fillStyle = PALETTE.gold;
    ctx.fillText(text, to.x - at.x, to.y - at.y);
    ctx.restore();
  }

  private drawWave(ctx: CanvasRenderingContext2D, w: Wave, f: ViewFrame): void {
    const k = Math.min(1, w.t / w.life);
    const fade = 1 - k;
    ctx.save();
    ctx.lineCap = "round";
    if (w.kind === "on") {
      // reduced motion: a still ring that fades; full: a fast expanding front
      const r = f.reduced ? 1.6 : 0.4 + (FOCUS.waveRadius - 0.4) * (1 - (1 - k) * (1 - k));
      ctx.strokeStyle = `rgba(${FOCUS_BLUE}, ${(0.85 * fade).toFixed(3)})`;
      ctx.lineWidth = 0.08 + 0.22 * fade;
      ctx.beginPath();
      ctx.arc(w.x, w.y, r, 0, Math.PI * 2);
      ctx.stroke();
      if (!f.reduced) {
        ctx.strokeStyle = `rgba(255, 255, 255, ${(0.5 * fade).toFixed(3)})`;
        ctx.lineWidth = 0.04;
        ctx.beginPath();
        ctx.arc(w.x, w.y, Math.max(0.2, r - 0.35), 0, Math.PI * 2);
        ctx.stroke();
      }
    } else if (w.kind === "ramOff") {
      // the shell closing: a gold ring falls from the timer ring onto the hull
      const r = f.reduced ? RAM.ringRadius : RAM.ringRadius + 0.5 - (RAM.ringRadius + 0.5 - 0.3) * k;
      ctx.strokeStyle = `rgba(${RAM_GOLD}, ${(0.9 * fade).toFixed(3)})`;
      ctx.lineWidth = 0.05 + 0.1 * fade;
      ctx.beginPath();
      ctx.arc(w.x, w.y, Math.max(0.2, r), 0, Math.PI * 2);
      ctx.stroke();
    } else {
      const r = f.reduced ? 1.3 : 3.2 - 2.2 * k;
      ctx.setLineDash([0.22, 0.16]);
      ctx.strokeStyle = `rgba(${FOCUS_BLUE}, ${(0.6 * fade).toFixed(3)})`;
      ctx.lineWidth = 0.06;
      ctx.beginPath();
      ctx.arc(w.x, w.y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawTelegraph(ctx: CanvasRenderingContext2D, c: Charger, f: ViewFrame, ship: Ship, shipAlive: boolean): void {
    const t = f.uiTime;
    if (c.phase === "warn") {
      // edge marker where it will cross the wall
      const k = Math.min(1, c.t / Math.max(0.01, c.warnTime));
      const pulse = 0.5 + 0.5 * Math.sin(t * 18);
      ctx.save();
      ctx.globalAlpha = 0.25 + 0.55 * k * pulse;
      ctx.fillStyle = PALETTE.redBright;
      const ang = Math.atan2(c.postY, c.postX);
      ctx.translate(c.postX + Math.cos(ang) * 1.1, c.postY + Math.sin(ang) * 1.1);
      ctx.rotate(ang + Math.PI);
      ctx.beginPath();
      ctx.moveTo(0.45, 0);
      ctx.lineTo(-0.2, 0.32);
      ctx.lineTo(-0.05, 0);
      ctx.lineTo(-0.2, -0.32);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      return;
    }
    if (c.phase !== "windup" && c.phase !== "locked") return;
    const locked = c.phase === "locked";
    const x0 = locked ? c.pathX0 : c.x;
    const y0 = locked ? c.pathY0 : c.y;
    let x1 = c.pathX1;
    let y1 = c.pathY1;
    if (!locked) {
      // preview: where it would go if it locked now
      x1 = c.x + c.aimX * 40;
      y1 = c.y + c.aimY * 40;
    }
    ctx.save();
    if (locked) {
      const k = Math.min(1, c.t / Math.max(0.01, c.lockTime));
      const halfW = CHARGER.hitRadius + SHIP.radius;
      // corridor band (the real hit width)
      ctx.strokeStyle = `rgba(255, 68, 85, ${(0.18 + 0.12 * k).toFixed(3)})`;
      ctx.lineWidth = halfW * 2;
      ctx.lineCap = "butt";
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      // committed line, hot white core
      const blink = k > 0.7 && Math.sin(t * 40) > 0 ? 1 : 0.85;
      ctx.strokeStyle = `rgba(255, 240, 230, ${blink})`;
      ctx.lineWidth = 0.06;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      // chevrons running toward the wall
      const len = Math.hypot(x1 - x0, y1 - y0);
      const ux = (x1 - x0) / (len || 1);
      const uy = (y1 - y0) / (len || 1);
      ctx.fillStyle = "rgba(255, 120, 130, 0.85)";
      const off = (t * 6) % 1.2;
      for (let d = 0.9 + off; d < len - 0.3; d += 1.2) {
        const cx = x0 + ux * d;
        const cy = y0 + uy * d;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(Math.atan2(uy, ux));
        ctx.beginPath();
        ctx.moveTo(0.16, 0);
        ctx.lineTo(-0.1, 0.14);
        ctx.lineTo(-0.1, -0.14);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      // the flight's first lock: point both ways off the line, right where
      // the pilot is (only while the pilot is actually on or near it)
      if (c.cue && shipAlive && segDist2(ship.x, ship.y, x0, y0, x1, y1) < 2.2 * 2.2) this.drawSidestep(ctx, ship, ux, uy, t);
      // the payoff, legible before the dash: drones on the committed line
      const bait = shipAlive ? this.onLine(x0, y0, x1, y1) : 0;
      if (bait >= 2) this.drawBaitCount(ctx, f, c, x0 + ux * 1.3, y0 + uy * 1.3, bait);
    } else {
      const k = Math.min(1, c.t / CHARGER.windupTime);
      ctx.setLineDash([0.28, 0.22]);
      ctx.lineDashOffset = -t * 2;
      ctx.strokeStyle = `rgba(255, 68, 85, ${(0.12 + 0.33 * k).toFixed(3)})`;
      ctx.lineWidth = 0.05 + 0.04 * k;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Two white chevrons either side of the ship, perpendicular to the locked line. */
  private drawSidestep(ctx: CanvasRenderingContext2D, ship: Ship, ux: number, uy: number, t: number): void {
    const px = -uy;
    const py = ux;
    const bob = 0.08 * Math.sin(t * 12);
    ctx.save();
    ctx.fillStyle = "rgba(255, 246, 235, 0.92)";
    for (const side of [1, -1]) {
      const d = 0.85 + bob;
      ctx.save();
      ctx.translate(ship.x + px * side * d, ship.y + py * side * d);
      ctx.rotate(Math.atan2(py * side, px * side));
      ctx.beginPath();
      ctx.moveTo(0.22, 0);
      ctx.lineTo(-0.08, 0.17);
      ctx.lineTo(0.0, 0);
      ctx.lineTo(-0.08, -0.17);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  private drawCharger(ctx: CanvasRenderingContext2D, c: Charger, f: ViewFrame): void {
    if (c.phase === "warn") return;
    const t = f.uiTime;
    const x = c.prevX + (c.x - c.prevX) * f.alpha;
    const y = c.prevY + (c.y - c.prevY) * f.alpha;
    const ang = Math.atan2(c.aimY, c.aimX);
    const R = CHARGER.bodyRadius;
    let alpha = 1;
    let charge = 0;
    let stretch = 1;
    if (c.phase === "hold") charge = 0.12 + 0.08 * Math.sin(t * 5);
    if (c.phase === "windup") charge = Math.min(1, c.t / CHARGER.windupTime) * 0.7;
    if (c.phase === "locked") charge = 0.7 + 0.3 * Math.min(1, c.t / Math.max(0.01, c.lockTime));
    if (c.phase === "dash") {
      charge = 1;
      stretch = 1.5;
    }
    if (c.phase === "recover") charge = 0.15;
    if (c.phase === "burnout") alpha = Math.max(0, 1 - c.t / CHARGER.burnoutTime) * (Math.sin(t * 50) > 0 ? 1 : 0.4);

    ctx.save();
    ctx.globalAlpha = alpha;
    // dash streak: motion trail along the committed path
    if (c.phase === "dash") {
      const g = ctx.createLinearGradient(c.pathX0, c.pathY0, x, y);
      g.addColorStop(0, "rgba(255, 68, 85, 0)");
      g.addColorStop(1, "rgba(255, 110, 120, 0.75)");
      ctx.strokeStyle = g;
      ctx.lineWidth = R * 1.4;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(c.pathX0, c.pathY0);
      ctx.lineTo(x, y);
      ctx.stroke();
    }
    ctx.translate(x, y);
    // charge ring contracting onto the core (a slow breathing ring while it holds)
    if (c.phase === "windup" || c.phase === "locked" || c.phase === "hold") {
      const r = R * (2.4 - 1.3 * charge);
      ctx.strokeStyle = `rgba(255, 90, 100, ${(0.35 + 0.5 * charge).toFixed(3)})`;
      ctx.lineWidth = 0.05;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    // glow
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, R * 2.2);
    glow.addColorStop(0, `rgba(255, 68, 85, ${(0.35 + 0.35 * charge).toFixed(3)})`);
    glow.addColorStop(1, "rgba(255, 68, 85, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, R * 2.2, 0, Math.PI * 2);
    ctx.fill();
    // barbs (spin faster as it charges)
    ctx.save();
    ctx.rotate(t * (1.5 + charge * 9));
    ctx.fillStyle = PALETTE.redDark;
    for (let i = 0; i < 3; i++) {
      ctx.rotate((Math.PI * 2) / 3);
      ctx.beginPath();
      ctx.moveTo(R * 0.6, 0.08);
      ctx.lineTo(R * 1.35, 0);
      ctx.lineTo(R * 0.6, -0.08);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    // arrowhead body along the aim
    ctx.rotate(ang);
    ctx.scale(stretch, 1 / Math.sqrt(stretch));
    const body = ctx.createLinearGradient(-R, 0, R * 1.4, 0);
    body.addColorStop(0, PALETTE.redDark);
    body.addColorStop(0.55, PALETTE.red);
    body.addColorStop(1, PALETTE.redBright);
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.moveTo(R * 1.45, 0);
    ctx.lineTo(-R * 0.75, R * 0.85);
    ctx.lineTo(-R * 0.35, 0);
    ctx.lineTo(-R * 0.75, -R * 0.85);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = `rgba(255, 180, 170, ${(0.5 + 0.5 * charge).toFixed(3)})`;
    ctx.lineWidth = 0.035;
    ctx.stroke();
    // hot core
    ctx.fillStyle = charge > 0.7 ? "#fff3ea" : "#ffb3a8";
    ctx.beginPath();
    ctx.arc(R * 0.25, 0, 0.07 + 0.08 * charge, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawWake(ctx: CanvasRenderingContext2D): void {
    if (this.wake.length < 2) return;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    for (let i = 1; i < this.wake.length; i++) {
      const a = this.wake[i - 1];
      const b = this.wake[i];
      const life = 1 - b.t / 0.45;
      ctx.strokeStyle = `rgba(255, 215, 0, ${(0.55 * life).toFixed(3)})`;
      ctx.lineWidth = 0.05 + 0.16 * life;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Every slowed hostile while FOCUS runs: a thin cool outline just inside
   * its own edge and a short wake that tapers to a point behind its real
   * motion (fills and strokes only, the red bodies and lines stay readable).
   * Nothing is drawn outside a body but the wake, so no outline reads as a
   * bigger hitbox, and in a crowd (FOCUS_CROWD) the wake shortens and both
   * thin out so the gaps between drones stay clear. Scaled by the real
   * depth, so it eases in and out with the slow.
   */
  private drawSlowed(ctx: CanvasRenderingContext2D, f: ViewFrame, chargers: readonly Charger[], k: number): void {
    if (k <= 0) return;
    const c = CUE_STYLE.cyan;
    this.countCrowd();
    ctx.save();
    for (const d of this.drones) {
      if (!d.alive || d.allied) continue;
      const x = d.prevX + (d.x - d.prevX) * f.alpha;
      const y = d.prevY + (d.y - d.prevY) * f.alpha;
      const mx = d.x - d.prevX;
      const my = d.y - d.prevY;
      const m = Math.hypot(mx, my);
      const r = droneRadius(d);
      const crowd = slowedCrowd(this.crowd.get(d) ?? 0);
      const len = FOCUS_CROWD.wake * (1 - 0.7 * crowd);
      if (m > 1e-5 && len > 0.04) {
        // a wedge from the trailing edge to a point: never wider than the body
        const ux = mx / m;
        const uy = my / m;
        const half = r * 0.55 * (1 - 0.5 * crowd);
        const bx = x - ux * r * 0.85;
        const by = y - uy * r * 0.85;
        ctx.fillStyle = `rgba(${c}, ${(0.3 * k * (1 - 0.5 * crowd)).toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(bx - uy * half, by + ux * half);
        ctx.lineTo(bx - ux * len, by - uy * len);
        ctx.lineTo(bx + uy * half, by - ux * half);
        ctx.closePath();
        ctx.fill();
      }
      ctx.strokeStyle = `rgba(${c}, ${(0.62 * k * (1 - 0.55 * crowd)).toFixed(3)})`;
      ctx.lineWidth = 0.035 * (1 - 0.5 * crowd);
      ctx.beginPath();
      ctx.arc(x, y, Math.max(0.02, r - 0.03), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.lineCap = "round";
    for (const ch of chargers) {
      if (ch.phase === "warn" || ch.phase === "burnout") continue;
      const x = ch.prevX + (ch.x - ch.prevX) * f.alpha;
      const y = ch.prevY + (ch.y - ch.prevY) * f.alpha;
      ctx.strokeStyle = `rgba(${c}, ${(0.62 * k).toFixed(3)})`;
      ctx.lineWidth = 0.045;
      ctx.beginPath();
      ctx.arc(x, y, CHARGER.bodyRadius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** How many live hostiles sit within FOCUS_CROWD.radius of each one (a grid, not all pairs). */
  private countCrowd(): void {
    this.crowd.clear();
    const R = FOCUS_CROWD.radius;
    const cells = new Map<string, Drone[]>();
    const key = (i: number, j: number): string => `${i},${j}`;
    for (const d of this.drones) {
      if (!d.alive || d.allied) continue;
      const kk = key(Math.floor(d.x / R), Math.floor(d.y / R));
      const list = cells.get(kk);
      if (list) list.push(d);
      else cells.set(kk, [d]);
    }
    for (const d of this.drones) {
      if (!d.alive || d.allied) continue;
      const i = Math.floor(d.x / R);
      const j = Math.floor(d.y / R);
      let n = 0;
      for (let a = -1; a <= 1; a++) {
        for (let b = -1; b <= 1; b++) {
          for (const o of cells.get(key(i + a, j + b)) ?? []) {
            if (o !== d && (o.x - d.x) ** 2 + (o.y - d.y) ** 2 <= R * R) n++;
          }
        }
      }
      this.crowd.set(d, n);
    }
  }

  /** Neighbours of a drone in the last FOCUS frame (tests). */
  crowdOf(d: Drone): number {
    return this.crowd.get(d) ?? 0;
  }

  /** The drones a counted close pass went by: a bright blue ring that fades. */
  private drawMarks(ctx: CanvasRenderingContext2D, f: ViewFrame): void {
    if (this.marks.length === 0) return;
    ctx.save();
    for (const mk of this.marks) {
      const d = mk.drone;
      if (!d.alive) continue;
      const fade = Math.max(0, 1 - mk.t / FOCUS_CUE.markTime);
      const x = d.prevX + (d.x - d.prevX) * f.alpha;
      const y = d.prevY + (d.y - d.prevY) * f.alpha;
      const r = droneRadius(d) + 0.24;
      ctx.strokeStyle = `rgba(10, 10, 18, ${(0.6 * fade).toFixed(3)})`;
      ctx.lineWidth = 0.14;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = `rgba(${CUE_STYLE.cyan}, ${fade.toFixed(3)})`;
      ctx.lineWidth = 0.08;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * On the pilot: the FOCUS timer ring while it runs (drains clockwise). The
   * streak itself is the label over the pilot (drawScreen); in the cooldown
   * two dim pips say the next FOCUS is not ready yet.
   */
  private drawFocusShip(ctx: CanvasRenderingContext2D, focus: FocusState, ship: Ship, f: ViewFrame): void {
    const x = ship.prevX + (ship.x - ship.prevX) * f.alpha;
    const y = ship.prevY + (ship.y - ship.prevY) * f.alpha;
    ctx.save();
    ctx.translate(x, y);
    if (focus.phase === "active") {
      const left = focusLeft(focus) / FOCUS.duration;
      ctx.strokeStyle = `rgba(${CUE_STYLE.cyan}, 0.9)`;
      ctx.lineWidth = 0.07;
      ctx.beginPath();
      ctx.arc(0, 0, 0.95, Math.PI / 2, Math.PI / 2 + Math.PI * 2 * left);
      ctx.stroke();
    } else if (focus.phase === "cooldown") {
      const gap = 0.32;
      ctx.fillStyle = "rgba(170, 136, 68, 0.25)";
      for (let i = 0; i < FOCUS.needed; i++) {
        ctx.beginPath();
        ctx.arc((i - (FOCUS.needed - 1) / 2) * gap, 0.78, 0.07, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  /** Screen-space layer: FOCUS tint, distortion rings, chips. */
  drawScreen(
    ctx: CanvasRenderingContext2D,
    canvas: HTMLCanvasElement,
    f: ViewFrame,
    focus: FocusState | null,
    marker: ScoreMarker | null,
    ram: RamView | null = null,
  ): void {
    ctx.save();
    ctx.setTransform(f.dpr, 0, 0, f.dpr, (f.ox ?? 0) * f.dpr, (f.oy ?? 0) * f.dpr);
    const alive = this.ship !== null;
    if (focus && alive && focus.phase === "active") this.drawRim(ctx, f, focusDepth(focus));
    for (const r of this.ripples) this.drawRipple(ctx, canvas, f, r);
    this.drawChips(ctx, f, marker, ram);
    const cue = focus && alive ? focusCue(focus, f.simTime) : null;
    if (cue) this.drawCue(ctx, f, cue, ram !== null && ram.left > 0);
    else {
      this.cueBelow = null;
      this.cueSlot = null;
      this.cueRest = Infinity;
      this.lastCue = null;
    }
    ctx.restore();
  }

  /**
   * FOCUS on the whole screen: a steady cool vignette and a bright blue rim
   * (no pulse), scaled by the real depth so it arrives with the slow and
   * fades out with its release. The centre, where the pilot flies, stays clear.
   */
  private drawRim(ctx: CanvasRenderingContext2D, f: ViewFrame, k: number): void {
    if (k <= 0) return;
    const c = CUE_STYLE.cyan;
    const g = ctx.createRadialGradient(f.cssW / 2, f.cssH / 2, Math.min(f.cssW, f.cssH) * 0.36, f.cssW / 2, f.cssH / 2, Math.hypot(f.cssW, f.cssH) / 2);
    g.addColorStop(0, "rgba(40, 90, 140, 0)");
    g.addColorStop(1, `rgba(60, 150, 220, ${(0.42 * k).toFixed(3)})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, f.cssW, f.cssH);
    ctx.strokeStyle = `rgba(${c}, ${(0.28 * k).toFixed(3)})`;
    ctx.lineWidth = 14;
    ctx.strokeRect(7, 7, f.cssW - 14, f.cssH - 14);
    ctx.strokeStyle = `rgba(${c}, ${(0.85 * k).toFixed(3)})`;
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, f.cssW - 4, f.cssH - 4);
  }

  /** The FOCUS label over (or under) the pilot, clear of nearby drones and red lines. */
  private drawCue(ctx: CanvasRenderingContext2D, f: ViewFrame, cue: FocusCue, ramChip: boolean): void {
    const ship = this.ship!;
    const sx = ship.prevX + (ship.x - ship.prevX) * f.alpha;
    const sy = ship.prevY + (ship.y - ship.prevY) * f.alpha;
    const p = this.toCss(f, sx, sy);
    const { w, h } = cueSize(ctx, cue);
    const circles: CueCircle[] = [];
    const segments: CueSegment[] = [];
    const near = (x: number, y: number): boolean => Math.abs(x - p.x) < 260 && Math.abs(y - p.y) < 260;
    for (const d of this.drones) {
      if (!d.alive || d.allied) continue;
      const q = this.toCss(f, d.prevX + (d.x - d.prevX) * f.alpha, d.prevY + (d.y - d.prevY) * f.alpha);
      if (near(q.x, q.y)) circles.push({ x: q.x, y: q.y, r: droneRadius(d) * p.scale + 3 });
    }
    for (const c of this.chargers) {
      if (c.phase === "warn") continue;
      const q = this.toCss(f, c.x, c.y);
      circles.push({ x: q.x, y: q.y, r: CHARGER.bodyRadius * 2.2 * p.scale, weight: f.hud ? CUE_LINE_WEIGHT : undefined });
      if (c.phase === "windup" || c.phase === "locked" || c.phase === "dash") {
        const locked = c.phase !== "windup";
        const a = this.toCss(f, locked ? c.pathX0 : c.x, locked ? c.pathY0 : c.y);
        const b = this.toCss(f, locked ? c.pathX1 : c.x + c.aimX * 40, locked ? c.pathY1 : c.y + c.aimY * 40);
        segments.push({ x0: a.x, y0: a.y, x1: b.x, y1: b.y, hw: (CHARGER.hitRadius + SHIP.radius) * p.scale + 2 });
      }
    }
    // the RAM chip under the clock
    if (ramChip) circles.push({ x: f.cssW / 2, y: f.safeTop + 62, r: 46 });
    const E = FOCUS_CUE.edge;
    const gap = FOCUS_CUE.gapWorld * p.scale;
    const bounds = { left: E, top: f.safeTop + FOCUS_CUE.topBand, right: f.cssW - E, bottom: f.cssH - E };
    let box: CueBox;
    if (f.hud) {
      box = placeCueAround(p.x, p.y, w, h, gap, bounds, circles, segments, f.hud, this.cueSlot, this.cueRest);
      if (this.cueSlot !== null && box.slot !== this.cueSlot) this.cueRest = 0;
      this.cueSlot = box.slot ?? null;
    } else {
      box = placeCue(p.x, p.y, w, h, gap, bounds, circles, segments, this.cueBelow, this.cueHold <= 0);
      if (this.cueBelow !== null && box.below !== this.cueBelow) this.cueHold = 0.35;
      this.cueBelow = box.below;
    }
    this.lastCue = { text: cue.text, kind: cue.kind, box };
    drawFocusLabel(ctx, box, cue);
  }

  /** The label drawn last frame (tests), null when none. */
  lastCue: { text: string; kind: string; box: CueBox } | null = null;

  private drawRipple(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, f: ViewFrame, r: Ripple): void {
    const e = 1 - (1 - r.t) * (1 - r.t);
    const rad = Math.max(2, r.maxR * e);
    const th = 18 * (1 - r.t) + 4;
    const mag = 1 + 0.045 * r.strength * (1 - r.t);
    ctx.save();
    ctx.beginPath();
    ctx.arc(r.x, r.y, rad + th, 0, Math.PI * 2);
    ctx.arc(r.x, r.y, Math.max(0, rad - th), 0, Math.PI * 2, true);
    ctx.clip();
    // lens: the field just inside the ring, magnified outward (canvas pixels)
    const dx = (r.x + (f.ox ?? 0)) * f.dpr;
    const dy = (r.y + (f.oy ?? 0)) * f.dpr;
    ctx.setTransform(mag, 0, 0, mag, dx * (1 - mag), dy * (1 - mag));
    ctx.globalAlpha = 0.9;
    ctx.drawImage(canvas, 0, 0);
    ctx.restore();
    ctx.save();
    ctx.strokeStyle = `rgba(255, 230, 150, ${(0.35 * (1 - r.t)).toFixed(3)})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(r.x, r.y, rad, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  private drawChips(ctx: CanvasRenderingContext2D, f: ViewFrame, marker: ScoreMarker | null, ram: RamView | null): void {
    const cx = f.cssW / 2;
    let y = f.safeTop + 50;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    if (ram && ram.left > 0) {
      // RAM and the seconds left, over a draining bar: tied to the real timer
      const lit = ramBlink(ram.left, f.uiTime, f.reduced);
      const color = lit ? RAM_WHITE : RAM_GOLD;
      ctx.font = '700 16px "Rajdhani", system-ui, sans-serif';
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(10, 10, 18, 0.8)";
      const text = `RAM ${ram.left.toFixed(1)}`;
      ctx.strokeText(text, cx, y);
      ctx.fillStyle = `rgb(${color})`;
      ctx.fillText(text, cx, y);
      const w = 84;
      const k = Math.max(0, Math.min(1, ram.left / Math.max(0.01, ram.full)));
      ctx.fillStyle = "rgba(10, 10, 18, 0.7)";
      ctx.fillRect(cx - w / 2 - 1, y + 19, w + 2, 5);
      ctx.fillStyle = `rgba(${RAM_GOLD}, 0.3)`;
      ctx.fillRect(cx - w / 2, y + 20, w, 3);
      ctx.fillStyle = `rgb(${color})`;
      ctx.fillRect(cx - w / 2, y + 20, w * k, 3);
      y += 28;
    }
    if (this.chip) {
      const a = Math.min(1, this.chip.left / 0.5);
      ctx.globalAlpha = a;
      ctx.font = '700 15px "Rajdhani", system-ui, sans-serif';
      ctx.fillStyle = this.chip.color;
      ctx.fillText(this.chip.text, cx, y);
      ctx.globalAlpha = 1;
      y += 20;
    }
    if (marker) {
      // the score target closing in: label and a thin bar that fills toward it
      ctx.font = '600 13px "Rajdhani", system-ui, sans-serif';
      ctx.fillStyle = "rgba(255, 238, 136, 0.85)";
      ctx.fillText(marker.text, cx, y);
      const w = 72;
      ctx.fillStyle = "rgba(170, 136, 68, 0.35)";
      ctx.fillRect(cx - w / 2, y + 17, w, 2);
      ctx.fillStyle = PALETTE.gold;
      ctx.fillRect(cx - w / 2, y + 17, w * Math.max(0, Math.min(1, marker.k)), 2);
    }
  }
}
