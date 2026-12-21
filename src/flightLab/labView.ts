import { PALETTE, SHIP } from "../config";
import { droneRadius } from "../enemies";
import { fieldLayout } from "../playView";
import type { Drone, Ship } from "../types";
import { segDist2, type Charger } from "./charger";
import type { FocusState } from "./focus";
import { focusDepth, focusLeft, streakCount, streakLeft } from "./focus";
import { CHARGER, FOCUS, RAM } from "./tuning";

/**
 * Lab overlays drawn on the engine canvas right after `Renderer.render`:
 * the charger and its telegraph, the FOCUS streak and slow, the gold wake,
 * bounded shockwave distortion, and the rivalry chips under the timer.
 * Presentation only: nothing here reads or writes the sim beyond drawing.
 *
 * FOCUS reads without sound: two pips over the hull with a draining window
 * arc, a blue shockwave ring from the pilot at onset, a blue edge vignette
 * and a timer ring while it lasts, a FOCUS chip with a draining bar under
 * the clock, and a contracting ring at release. None of it covers the ship,
 * a charger line or the drones near the pilot (strokes and edges only).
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

  clear(): void {
    this.ripples.length = 0;
    this.waves.length = 0;
    this.wake.length = 0;
    this.wakeHeat = 0;
    this.chip = null;
    this.ramFlare = 0;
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

  update(dt: number, ship: Ship, alive: boolean): void {
    for (const r of this.ripples) r.t += dt / r.life;
    this.ripples = this.ripples.filter((r) => r.t < 1);
    for (const w of this.waves) w.t += dt;
    this.waves = this.waves.filter((w) => w.t < w.life);
    this.wakeHeat = Math.max(0, this.wakeHeat - dt);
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
    this.drones = drones;
    const lay = fieldLayout(f.cssW, f.cssH, f.viewW, f.viewH);
    const s = lay.scale * f.dpr;
    ctx.save();
    ctx.setTransform(s, 0, 0, -s, (f.cssW / 2) * f.dpr, (f.cssH / 2) * f.dpr);
    ctx.beginPath();
    ctx.rect(-f.viewW / 2, -f.viewH / 2, f.viewW, f.viewH);
    ctx.clip();
    for (const w of this.waves) this.drawWave(ctx, w, f);
    for (const c of chargers) this.drawTelegraph(ctx, c, f, ship, shipAlive);
    this.drawWake(ctx);
    for (const c of chargers) this.drawCharger(ctx, c, f);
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

  /** "×7 ON THE LINE" in gold beside the charger, upright in screen space. */
  private drawBaitCount(ctx: CanvasRenderingContext2D, f: ViewFrame, x: number, y: number, n: number): void {
    const lay = fieldLayout(f.cssW, f.cssH, f.viewW, f.viewH);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1 / lay.scale, -1 / lay.scale);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = '700 17px "Rajdhani", system-ui, sans-serif';
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(10, 10, 18, 0.85)";
    const text = `×${n} ON THE LINE`;
    ctx.strokeText(text, 0, -18);
    ctx.fillStyle = PALETTE.gold;
    ctx.fillText(text, 0, -18);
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
      if (bait >= 2) this.drawBaitCount(ctx, f, x0 + ux * 1.3, y0 + uy * 1.3, bait);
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

  private drawFocusShip(ctx: CanvasRenderingContext2D, focus: FocusState, ship: Ship, f: ViewFrame): void {
    const t = f.uiTime;
    const x = ship.prevX + (ship.x - ship.prevX) * f.alpha;
    const y = ship.prevY + (ship.y - ship.prevY) * f.alpha;
    ctx.save();
    ctx.translate(x, y);
    if (focus.phase === "active") {
      // timer ring: drains clockwise as the slow runs out
      const left = focusLeft(focus) / FOCUS.duration;
      ctx.strokeStyle = `rgba(${FOCUS_BLUE}, 0.85)`;
      ctx.lineWidth = 0.06;
      ctx.beginPath();
      ctx.arc(0, 0, 0.95, Math.PI / 2, Math.PI / 2 + Math.PI * 2 * left);
      ctx.stroke();
      ctx.strokeStyle = "rgba(255, 215, 0, 0.35)";
      ctx.lineWidth = 0.02;
      ctx.beginPath();
      ctx.arc(0, 0, 1.08 + (f.reduced ? 0 : 0.04 * Math.sin(t * 6)), 0, Math.PI * 2);
      ctx.stroke();
    } else {
      // one pip per graze needed, above the hull; the first lit graze shows
      // its window draining so the second shave reads as "now"
      const n = focus.phase === "idle" ? streakCount(focus) : 0;
      if (n > 0 || focus.phase === "cooldown") {
        const gap = 0.32;
        for (let i = 0; i < FOCUS.needed; i++) {
          const px = (i - (FOCUS.needed - 1) / 2) * gap;
          const on = i < n;
          ctx.fillStyle = on ? PALETTE.gold : focus.phase === "cooldown" ? "rgba(170, 136, 68, 0.25)" : "rgba(170, 136, 68, 0.7)";
          ctx.beginPath();
          ctx.arc(px, 0.78, on ? 0.1 : 0.07, 0, Math.PI * 2);
          ctx.fill();
        }
        if (n > 0) {
          const k = streakLeft(focus, f.simTime) / FOCUS.window;
          ctx.strokeStyle = "rgba(255, 215, 0, 0.75)";
          ctx.lineWidth = 0.035;
          ctx.beginPath();
          ctx.arc(0, 0, 0.62, Math.PI / 2, Math.PI / 2 + Math.PI * 2 * k);
          ctx.stroke();
        }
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
    ctx.setTransform(f.dpr, 0, 0, f.dpr, 0, 0);
    if (focus && focus.phase === "active") {
      // blue edges only: the centre (the pilot and what is near) stays clear
      const k = focusDepth(focus);
      const g = ctx.createRadialGradient(f.cssW / 2, f.cssH / 2, Math.min(f.cssW, f.cssH) * 0.38, f.cssW / 2, f.cssH / 2, Math.hypot(f.cssW, f.cssH) / 2);
      g.addColorStop(0, "rgba(40, 90, 140, 0)");
      g.addColorStop(1, `rgba(60, 150, 220, ${(0.3 * k).toFixed(3)})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, f.cssW, f.cssH);
    }
    for (const r of this.ripples) this.drawRipple(ctx, canvas, f, r);
    this.drawChips(ctx, f, focus, marker, ram);
    ctx.restore();
  }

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
    // lens: the field just inside the ring, magnified outward
    const dx = r.x * f.dpr;
    const dy = r.y * f.dpr;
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

  private drawChips(
    ctx: CanvasRenderingContext2D,
    f: ViewFrame,
    focus: FocusState | null,
    marker: ScoreMarker | null,
    ram: RamView | null,
  ): void {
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
    if (focus && focus.phase === "active") {
      // the word and a draining bar: readable with the sound off
      const left = focusLeft(focus);
      ctx.font = '700 15px "Rajdhani", system-ui, sans-serif';
      ctx.fillStyle = `rgb(${FOCUS_BLUE})`;
      ctx.fillText(`FOCUS ${left.toFixed(1)}`, cx, y);
      const w = 72;
      ctx.fillStyle = `rgba(${FOCUS_BLUE}, 0.25)`;
      ctx.fillRect(cx - w / 2, y + 19, w, 2);
      ctx.fillStyle = `rgb(${FOCUS_BLUE})`;
      ctx.fillRect(cx - w / 2, y + 19, w * (left / FOCUS.duration), 2);
      y += 26;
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
