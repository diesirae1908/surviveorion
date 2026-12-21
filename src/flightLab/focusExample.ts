import type { Drone } from "../types";
import type { LabEvent } from "./events";
import { createFocus, focusDepth, focusOnGraze, hostileScale, updateFocus, type FocusState } from "./focus";
import { CUE_STYLE, FOCUS_CUE, type CueCircle, cueSize, drawFocusLabel, focusCue, placeCue } from "./focusCue";
import { FOCUS } from "./tuning";

/**
 * Help's "See FOCUS" (Flight Lab 04c): a short scripted example on a small
 * canvas, played only when asked. It runs the real FOCUS state machine
 * (focus.ts: the 2.6 s window, two different drones, 4 s at 1/4 speed with
 * the real ramps, then the cooldown) and draws the same cues as a flight
 * (the label, the blue marks, the wave, the rim, the cool rings). It is not
 * a flight: no engine world, no run, no score, no storage, no sound, and it
 * never touches the menu's inputs. Pure enough to test without a DOM.
 *
 * Script (sim seconds): the ship crosses left to right at full speed and
 * passes close to drone A (~0.9 s) and then a different drone B (~1.7 s),
 * which opens FOCUS. The ship then keeps zipping back and forth on the right
 * at the same speed while every drone crawls, then the swarm speeds back up.
 */
const STEP = 1 / 60;
/** Stage in example units. */
export const EX_W = 12;
export const EX_H = 4.5;
const SHIP_SPEED = 3.4;
const DRONE_SPEED = 1.4;
/** Lane offset of A and B from the ship's line: a close pass, never a touch. */
const PASS = 0.62;
/** Inside this distance a pass is credited (the engine's graze band is wider). */
const CREDIT = 0.7;
const DRONE_R = 0.24;
/** Full length of one play, sim seconds. */
export const EX_LENGTH = 9;

interface ExDrone {
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  /** A or B: the two that can be passed; lanes never come close. */
  passable: boolean;
  wraps: boolean;
  /** Identity for the real state machine (it only compares references). */
  ref: Drone;
}

export type ExPhase = "before" | "focus" | "after";

export class FocusExample {
  focus: FocusState = createFocus();
  t = 0;
  playing = false;
  /** Something to draw: started at least once since the last reset. */
  shown = false;
  /** Lab events the state machine raised (streak, focusOn, focusOff, focusReady). */
  readonly log: LabEvent[] = [];
  phase: ExPhase = "before";
  private acc = 0;
  private ship = { x: 0, y: 0, prevX: 0, prevY: 0, dir: 1 };
  private drones: ExDrone[] = [];
  private marks: { d: ExDrone; t: number }[] = [];
  private waveT = -1;
  private releaseT = -1;
  private cueBelow: boolean | null = null;

  constructor() {
    this.reset();
  }

  /** Back to the first frame, not playing, nothing shown. */
  reset(): void {
    this.focus = createFocus();
    this.t = 0;
    this.acc = 0;
    this.playing = false;
    this.shown = false;
    this.phase = "before";
    this.log.length = 0;
    this.marks = [];
    this.waveT = -1;
    this.releaseT = -1;
    this.cueBelow = null;
    this.ship = { x: -5.2, y: 0, prevX: -5.2, prevY: 0, dir: 1 };
    const d = (x: number, y: number, passable: boolean, wraps: boolean): ExDrone => ({
      x,
      y,
      prevX: x,
      prevY: y,
      vx: -DRONE_SPEED,
      vy: 0,
      passable,
      wraps,
      ref: { alive: true } as Drone,
    });
    // A meets the ship at 1.0 s, B at 1.8 s (inside the 2.6 s window)
    const meet = (t: number): number => -5.2 + SHIP_SPEED * t + DRONE_SPEED * t;
    this.drones = [d(meet(1.0), PASS, true, false), d(meet(1.8), -PASS, true, false)];
    for (let i = 0; i < 4; i++) {
      this.drones.push(d(-4.5 + i * 3.2, 1.75, false, true));
      this.drones.push(d(-3 + i * 3.2, -1.75, false, true));
    }
  }

  /** Play from the start (a replay restarts it). */
  start(): void {
    this.reset();
    this.playing = true;
    this.shown = true;
  }

  /** Advance by wall time while playing (capped per frame, fixed steps). */
  update(dt: number): void {
    if (!this.playing) return;
    this.acc += Math.min(Math.max(0, dt), 0.1);
    while (this.acc >= STEP && this.playing) {
      this.acc -= STEP;
      this.step();
    }
  }

  /** One fixed step of the script, on the real FOCUS rules. */
  step(): void {
    const k = hostileScale(this.focus);
    const s = this.ship;
    s.prevX = s.x;
    s.prevY = s.y;
    // the pilot never slows: full speed before, during and after
    s.x += s.dir * SHIP_SPEED * STEP;
    if (s.x >= 5.2) {
      s.x = 5.2;
      s.dir = -1;
    } else if (s.dir < 0 && s.x <= 2.4) {
      s.x = 2.4;
      s.dir = 1;
    }
    for (const d of this.drones) {
      d.prevX = d.x;
      d.prevY = d.y;
      d.x += d.vx * k * STEP;
      d.y += d.vy * k * STEP;
      if (d.wraps && d.x < -EX_W / 2 - 0.5) {
        d.x += EX_W + 1;
        d.prevX = d.x;
      }
    }
    this.t += STEP;
    const now = this.t;
    const first = this.log.length;
    for (const d of this.drones) {
      if (!d.passable) continue;
      if (Math.hypot(d.x - s.x, d.y - s.y) <= CREDIT) focusOnGraze(this.focus, d.ref, now, this.log);
    }
    updateFocus(this.focus, STEP, now, this.log);
    for (let i = first; i < this.log.length; i++) {
      const e = this.log[i];
      if (e.type === "streak") {
        const d = this.drones.find((x) => x.ref === e.drone);
        if (d) this.marks.push({ d, t: 0 });
      } else if (e.type === "focusOn") {
        this.waveT = 0;
        this.phase = "focus";
      } else if (e.type === "focusOff") {
        this.releaseT = 0;
        this.phase = "after";
      }
    }
    for (const m of this.marks) m.t += STEP;
    this.marks = this.marks.filter((m) => m.t < FOCUS_CUE.markTime);
    if (this.waveT >= 0) this.waveT = this.waveT + STEP > 0.7 ? -1 : this.waveT + STEP;
    if (this.releaseT >= 0) this.releaseT = this.releaseT + STEP > 0.45 ? -1 : this.releaseT + STEP;
    if (this.t >= EX_LENGTH) this.playing = false;
  }

  /** Where every drone is now (tests measure the slow from this). */
  dronePositions(): { x: number; y: number }[] {
    return this.drones.map((d) => ({ x: d.x, y: d.y }));
  }

  get shipPos(): { x: number; y: number } {
    return { x: this.ship.x, y: this.ship.y };
  }

  /** Draw the current frame into a canvas of css size cssW x cssH (the context in css px). */
  draw(ctx: CanvasRenderingContext2D, cssW: number, cssH: number, reduced: boolean): void {
    const scale = Math.min(cssW / EX_W, cssH / EX_H);
    const ox = cssW / 2;
    const oy = cssH / 2;
    const P = (x: number, y: number): { x: number; y: number } => ({ x: ox + x * scale, y: oy - y * scale });
    const c = CUE_STYLE.cyan;
    const depth = focusDepth(this.focus);
    ctx.save();
    ctx.fillStyle = "#07070f";
    ctx.fillRect(0, 0, cssW, cssH);
    // the slow: cool rings and short wakes on every drone, scaled by the real depth
    for (const d of this.drones) {
      const p = P(d.x, d.y);
      const r = DRONE_R * scale;
      if (depth > 0) {
        ctx.strokeStyle = `rgba(${c}, ${(0.34 * depth).toFixed(3)})`;
        ctx.lineWidth = Math.max(2, r * 0.5);
        ctx.beginPath();
        ctx.moveTo(p.x + r, p.y);
        ctx.lineTo(p.x + r + 0.6 * scale, p.y);
        ctx.stroke();
      }
      ctx.fillStyle = "#c41e3a";
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#ff4455";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      if (depth > 0) {
        ctx.strokeStyle = `rgba(${c}, ${(0.62 * depth).toFixed(3)})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 0.12 * scale, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    // the drones just passed: the blue mark
    for (const m of this.marks) {
      const p = P(m.d.x, m.d.y);
      ctx.strokeStyle = `rgba(${c}, ${Math.max(0, 1 - m.t / FOCUS_CUE.markTime).toFixed(3)})`;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, (DRONE_R + 0.24) * scale, 0, Math.PI * 2);
      ctx.stroke();
    }
    const s = P(this.ship.x, this.ship.y);
    // onset wave (a still ring in reduced motion) and the release ring
    if (this.waveT >= 0) {
      const k = this.waveT / 0.7;
      const r = reduced ? 1.4 * scale : (0.4 + 4.6 * (1 - (1 - k) * (1 - k))) * scale;
      ctx.strokeStyle = `rgba(${c}, ${(0.85 * (1 - k)).toFixed(3)})`;
      ctx.lineWidth = 2 + 4 * (1 - k);
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (this.releaseT >= 0) {
      const k = this.releaseT / 0.45;
      const r = (reduced ? 1.1 : 2.4 - 1.6 * k) * scale;
      ctx.strokeStyle = `rgba(${c}, ${(0.6 * (1 - k)).toFixed(3)})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    // the ship: a gold arrow, always full speed
    ctx.save();
    ctx.translate(s.x, s.y);
    if (this.ship.dir < 0) ctx.scale(-1, 1);
    ctx.fillStyle = "#ffd700";
    ctx.beginPath();
    ctx.moveTo(0.42 * scale, 0);
    ctx.lineTo(-0.28 * scale, 0.24 * scale);
    ctx.lineTo(-0.14 * scale, 0);
    ctx.lineTo(-0.28 * scale, -0.24 * scale);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    if (this.focus.phase === "active") {
      const left = Math.max(0, 1 - this.focus.elapsed / FOCUS.duration);
      ctx.strokeStyle = `rgba(${c}, 0.9)`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(s.x, s.y, 0.62 * scale, -Math.PI / 2, -Math.PI / 2 - Math.PI * 2 * left, true);
      ctx.stroke();
    }
    // the rim, steady, with the real depth
    if (depth > 0) {
      ctx.strokeStyle = `rgba(${c}, ${(0.85 * depth).toFixed(3)})`;
      ctx.lineWidth = 3;
      ctx.strokeRect(1.5, 1.5, cssW - 3, cssH - 3);
    }
    // the same label as in flight, smaller
    const cue = focusCue(this.focus, this.t);
    if (cue) {
      const { w, h } = cueSize(ctx, cue, true);
      const circles: CueCircle[] = this.drones.map((d) => {
        const p = P(d.x, d.y);
        return { x: p.x, y: p.y, r: DRONE_R * scale + 2 };
      });
      const box = placeCue(s.x, s.y, w, h, 0.5 * scale, { left: 2, top: 2, right: cssW - 2, bottom: cssH - 2 }, circles, [], this.cueBelow);
      this.cueBelow = box.below;
      drawFocusLabel(ctx, box, cue, true);
    } else {
      this.cueBelow = null;
    }
    // what this is, and which part of it
    ctx.font = '700 11px "Rajdhani", system-ui, sans-serif';
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillStyle = "rgba(204, 170, 102, 0.95)";
    const tag = this.phase === "before" ? "EXAMPLE · BEFORE" : this.phase === "focus" ? "EXAMPLE · FOCUS" : "EXAMPLE · AFTER";
    ctx.fillText(tag, 8, 6);
    ctx.restore();
  }
}
