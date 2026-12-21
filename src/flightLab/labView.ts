import { PALETTE, SHIP } from "../config";
import { fieldLayout } from "../playView";
import type { Ship } from "../types";
import type { Charger } from "./charger";
import type { FocusState } from "./focus";
import { focusLeft, streakCount } from "./focus";
import { fmtTime } from "./rivalry";
import { CHARGER, FOCUS } from "./tuning";

/**
 * Lab overlays drawn on the engine canvas right after `Renderer.render`:
 * the charger and its telegraph, the FOCUS streak and slow, the gold wake,
 * bounded shockwave distortion, and the rivalry chips under the timer.
 * Presentation only: nothing here reads or writes the sim beyond drawing.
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
}

interface Ripple {
  x: number; // css px
  y: number;
  t: number; // 0..1
  life: number; // seconds
  maxR: number; // css px
  strength: number;
}

const RIPPLE_CAP = 3;

export class LabView {
  private ripples: Ripple[] = [];
  private wake: { x: number; y: number; t: number }[] = [];
  private wakeHeat = 0;
  /** Split chip: text, color, seconds left. */
  private chip: { text: string; color: string; left: number } | null = null;

  clear(): void {
    this.ripples.length = 0;
    this.wake.length = 0;
    this.wakeHeat = 0;
    this.chip = null;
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
    this.wakeHeat = Math.max(0, this.wakeHeat - dt);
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
  ): void {
    const lay = fieldLayout(f.cssW, f.cssH, f.viewW, f.viewH);
    const s = lay.scale * f.dpr;
    ctx.save();
    ctx.setTransform(s, 0, 0, -s, (f.cssW / 2) * f.dpr, (f.cssH / 2) * f.dpr);
    ctx.beginPath();
    ctx.rect(-f.viewW / 2, -f.viewH / 2, f.viewW, f.viewH);
    ctx.clip();
    for (const c of chargers) this.drawTelegraph(ctx, c, f);
    this.drawWake(ctx);
    for (const c of chargers) this.drawCharger(ctx, c, f);
    if (focus && shipAlive) this.drawFocusShip(ctx, focus, ship, f);
    ctx.restore();
  }

  private drawTelegraph(ctx: CanvasRenderingContext2D, c: Charger, f: ViewFrame): void {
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
      const k = Math.min(1, c.t / CHARGER.lockTime);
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
    if (c.phase === "windup") charge = Math.min(1, c.t / CHARGER.windupTime) * 0.7;
    if (c.phase === "locked") charge = 0.7 + 0.3 * Math.min(1, c.t / CHARGER.lockTime);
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
    // charge ring contracting onto the core
    if (c.phase === "windup" || c.phase === "locked") {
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
      const left = focusLeft(focus) / FOCUS.duration;
      ctx.strokeStyle = "rgba(140, 220, 255, 0.75)";
      ctx.lineWidth = 0.05;
      ctx.beginPath();
      ctx.arc(0, 0, 0.95, Math.PI / 2, Math.PI / 2 + Math.PI * 2 * left);
      ctx.stroke();
      ctx.strokeStyle = "rgba(255, 215, 0, 0.35)";
      ctx.lineWidth = 0.02;
      ctx.beginPath();
      ctx.arc(0, 0, 1.08 + 0.04 * Math.sin(t * 6), 0, Math.PI * 2);
      ctx.stroke();
    } else {
      // three streak pips above the hull
      const n = focus.phase === "idle" ? streakCount(focus) : 0;
      if (n > 0 || focus.phase === "cooldown") {
        for (let i = 0; i < FOCUS.needed; i++) {
          const px = (i - 1) * 0.26;
          const on = i < n;
          ctx.fillStyle = on ? PALETTE.gold : focus.phase === "cooldown" ? "rgba(170, 136, 68, 0.25)" : "rgba(170, 136, 68, 0.6)";
          ctx.beginPath();
          ctx.arc(px, 0.75, on ? 0.08 : 0.055, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }

  /** Screen-space layer: FOCUS tint, distortion rings, rivalry chips. */
  drawScreen(
    ctx: CanvasRenderingContext2D,
    canvas: HTMLCanvasElement,
    f: ViewFrame,
    focus: FocusState | null,
    marker: { label: string; at: number; now: number; lead: number } | null,
  ): void {
    ctx.save();
    ctx.setTransform(f.dpr, 0, 0, f.dpr, 0, 0);
    if (focus && focus.phase === "active") {
      const left = focusLeft(focus);
      const k = Math.min(1, focus.elapsed / 0.2, left / 0.4);
      const g = ctx.createRadialGradient(f.cssW / 2, f.cssH / 2, Math.min(f.cssW, f.cssH) * 0.35, f.cssW / 2, f.cssH / 2, Math.hypot(f.cssW, f.cssH) / 2);
      g.addColorStop(0, "rgba(40, 90, 140, 0)");
      g.addColorStop(1, `rgba(60, 140, 200, ${(0.22 * k).toFixed(3)})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, f.cssW, f.cssH);
    }
    for (const r of this.ripples) this.drawRipple(ctx, canvas, f, r);
    this.drawChips(ctx, f, marker);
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

  private drawChips(ctx: CanvasRenderingContext2D, f: ViewFrame, marker: { label: string; at: number; now: number; lead: number } | null): void {
    const cx = f.cssW / 2;
    let y = f.safeTop + 50;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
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
      const remain = marker.at - marker.now;
      if (remain > 0 && remain <= marker.lead) {
        const k = 1 - remain / marker.lead;
        ctx.font = '600 13px "Rajdhani", system-ui, sans-serif';
        ctx.fillStyle = "rgba(255, 238, 136, 0.85)";
        ctx.fillText(`${marker.label} ${fmtTime(marker.at)}`, cx, y);
        // a thin bar that fills as the mark comes up
        const w = 64;
        ctx.fillStyle = "rgba(170, 136, 68, 0.35)";
        ctx.fillRect(cx - w / 2, y + 17, w, 2);
        ctx.fillStyle = PALETTE.gold;
        ctx.fillRect(cx - w / 2, y + 17, w * k, 2);
      }
    }
  }
}
