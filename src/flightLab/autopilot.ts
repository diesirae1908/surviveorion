import { SHIP } from "../config";
import { droneRadius } from "../enemies";
import type { InputState } from "../input";
import type { World } from "../types";
import { segDist2, type Charger } from "./charger";

/**
 * Scripted pilot for the start-screen demo and the playthrough test. It flies
 * through the same InputState a player produces (direct control, cruise
 * speed), never touches the sim directly:
 *   1. on a locked or dashing charger's line: leave the line sideways
 *   2. a charger winding up: stand behind the nearest swarm (the bait)
 *   3. otherwise: drift to the most open nearby spot, shying from close drones
 */
export function moveInput(x: number, y: number, cruise = 8): InputState {
  const l = Math.hypot(x, y);
  return {
    turn: 0,
    thrust: 0,
    heading: null,
    moveVector: l > 1e-6 ? { x: x / l, y: y / l } : { x: 0, y: 0 },
    inertia: false,
    cruiseSpeed: cruise,
  };
}

/** Dodge side committed per charger lock. */
const dodgeSide = new WeakMap<Charger, { dir: 1 | -1; lockAt: number }>();

export interface PilotView {
  world: World;
  chargers: readonly Charger[];
}

export interface PilotStyle {
  /**
   * Between charger attacks, shave past nearby drones on purpose (inside the
   * graze band, outside contact) so FOCUS shows up: the start-screen demo.
   */
  skim?: boolean;
}

export function autopilot(l: PilotView, cruise = 8, style: PilotStyle = {}): InputState {
  const w = l.world;
  const s = w.ship;
  const hw = w.viewW / 2 - 0.9;
  const hh = w.viewH / 2 - 0.9;
  const clampX = (x: number): number => Math.max(-hw, Math.min(hw, x));
  const clampY = (y: number): number => Math.max(-hh, Math.min(hh, y));

  // 1) the committed line covers us: step off it, toward the roomier side
  //    (chosen once per lock, so the pilot never dithers on the line)
  for (const c of l.chargers) {
    if (c.phase !== "locked" && c.phase !== "dash") continue;
    const clear = 1.5;
    if (segDist2(s.x, s.y, c.pathX0, c.pathY0, c.pathX1, c.pathY1) < clear * clear) {
      const px = -c.aimY;
      const py = c.aimX;
      let side = dodgeSide.get(c);
      if (side === undefined || side.lockAt !== c.pathX0 + c.pathY0) {
        const room = (sx: number, sy: number): number => Math.min(hw - Math.abs(sx), hh - Math.abs(sy));
        const crowd = (sx: number, sy: number): number => {
          let n = 0;
          for (const d of w.drones) if (d.alive && Math.hypot(d.x - sx, d.y - sy) < 1.6) n++;
          return n;
        };
        // a second committed (or nearly committed) line: never sidestep onto it
        const otherLines = (sx: number, sy: number): number => {
          let n = 0;
          for (const o of l.chargers) {
            if (o === c) continue;
            const committed = o.phase === "locked" || o.phase === "dash";
            if (!committed && !(o.phase === "windup" && o.t > 0.4)) continue;
            const ex = committed ? o.pathX1 : o.x + o.aimX * 30;
            const ey = committed ? o.pathY1 : o.y + o.aimY * 30;
            const x0 = committed ? o.pathX0 : o.x;
            const y0 = committed ? o.pathY0 : o.y;
            if (segDist2(sx, sy, x0, y0, ex, ey) < 1.3 * 1.3) n++;
          }
          return n;
        };
        const score = (dir: number): number =>
          room(s.x + px * dir * 2, s.y + py * dir * 2) -
          crowd(s.x + px * dir * 1.5, s.y + py * dir * 1.5) * 0.6 -
          otherLines(s.x + px * dir * 1.6, s.y + py * dir * 1.6) * 4;
        const plus = score(1);
        const minus = score(-1);
        side = { dir: plus >= minus ? 1 : -1, lockAt: c.pathX0 + c.pathY0 };
        dodgeSide.set(c, side);
      }
      const r = repel(w);
      return moveInput(px * side.dir + r.x * 0.3, py * side.dir + r.y * 0.3, cruise);
    }
  }

  // 2) a charger arriving or winding up: put the nearest swarm between it and us
  let goal: { x: number; y: number } | null = null;
  const winding =
    l.chargers.find((c) => c.phase === "windup") ?? l.chargers.find((c) => c.phase === "enter" || c.phase === "hold");
  if (winding) {
    const live = w.drones.filter((d) => d.alive);
    if (live.length >= 3) {
      const near = live
        .map((d) => ({ d, k: (d.x - winding.x) ** 2 + (d.y - winding.y) ** 2 }))
        .sort((a, b) => a.k - b.k)
        .slice(0, Math.min(8, live.length));
      const cx = near.reduce((a, n) => a + n.d.x, 0) / near.length;
      const cy = near.reduce((a, n) => a + n.d.y, 0) / near.length;
      const ux = cx - winding.x;
      const uy = cy - winding.y;
      const ul = Math.hypot(ux, uy) || 1;
      goal = { x: clampX(cx + (ux / ul) * 3.2), y: clampY(cy + (uy / ul) * 3.2) };
    }
  }

  // 2b) demo style: shave a drone that can still pay a graze, passing it at
  //     ~0.7 units (inside the graze band, clear of contact)
  let skimming = false;
  if (!goal && style.skim && !l.chargers.some((c) => c.phase === "windup" || c.phase === "locked" || c.phase === "dash")) {
    let pick: { x: number; y: number } | null = null;
    let pickD = 3.5;
    for (const d of w.drones) {
      if (!d.alive || d.allied || (d.grazeTimer ?? 0) > 0) continue;
      const dist = Math.hypot(d.x - s.x, d.y - s.y);
      if (dist < pickD && dist > 0.9) {
        pickD = dist;
        pick = d;
      }
    }
    if (pick) {
      const vx = (pick.x - s.x) / pickD;
      const vy = (pick.y - s.y) / pickD;
      const pass = { x: clampX(pick.x - vy * 0.72 + vx * 1.2), y: clampY(pick.y + vx * 0.72 + vy * 1.2) };
      // only an isolated drone: nothing else near the pass or on the way there
      const target = pick;
      const crowded = w.drones.some(
        (d) =>
          d.alive &&
          d !== target &&
          (Math.hypot(d.x - pass.x, d.y - pass.y) < 1.8 ||
            segDist2(d.x, d.y, s.x, s.y, pass.x, pass.y) < 1.1 * 1.1 ||
            Math.hypot(d.x - target.x, d.y - target.y) < 1.5),
      );
      if (!crowded) {
        goal = pass;
        skimming = true;
      }
    }
  }

  // 3) the most open spot of a coarse grid around us
  if (!goal) {
    let best = -Infinity;
    for (let gx = -4; gx <= 4; gx++) {
      for (let gy = -3; gy <= 3; gy++) {
        const x = clampX(s.x + gx * 0.9);
        const y = clampY(s.y + gy * 0.9);
        let m = 99;
        for (const d of w.drones) {
          if (!d.alive) continue;
          // look ahead: where the drone will be shortly
          m = Math.min(m, Math.hypot(d.x + d.vx * 0.4 - x, d.y + d.vy * 0.4 - y));
        }
        for (const c of l.chargers) {
          m = Math.min(m, Math.hypot(c.x - x, c.y - y) - 0.6);
          // never settle on (or cross) a committed line, or one about to commit
          if (c.phase === "locked" || c.phase === "dash" || (c.phase === "windup" && c.t > 0.5)) {
            const ex = c.phase === "windup" ? c.x + c.aimX * 30 : c.pathX1;
            const ey = c.phase === "windup" ? c.y + c.aimY * 30 : c.pathY1;
            const x0 = c.phase === "windup" ? c.x : c.pathX0;
            const y0 = c.phase === "windup" ? c.y : c.pathY0;
            if (segDist2(x, y, x0, y0, ex, ey) < 1.8 * 1.8) m -= 6;
          }
        }
        // a straight path there must not cut through a drone
        let pathRisk = 0;
        for (const d of w.drones) {
          if (!d.alive) continue;
          const r = SHIP.radius + droneRadius(d) + 0.35;
          if (segDist2(d.x, d.y, s.x, s.y, x, y) < r * r) pathRisk += 1;
        }
        const score = Math.min(m, 4.5) - 0.06 * Math.hypot(x, y) - 0.03 * Math.hypot(x - s.x, y - s.y) - pathRisk * 1.2;
        if (score > best) {
          best = score;
          goal = { x, y };
        }
      }
    }
  }

  // a skim keeps only a tight personal ring, so it can pass inside the graze band
  const r = repel(w, skimming ? 0.18 : 0.9);
  const gx = (goal?.x ?? 0) - s.x;
  const gy = (goal?.y ?? 0) - s.y;
  const gl = Math.hypot(gx, gy);
  const k = gl > 0.15 ? Math.min(1, gl / 0.6) : 0;
  return moveInput((gl > 0 ? gx / gl : 0) * k + r.x, (gl > 0 ? gy / gl : 0) * k + r.y, cruise);
}

/** Push away from drones inside a small danger ring (strongest when closest). */
function repel(w: World, margin = 0.9): { x: number; y: number } {
  const s = w.ship;
  let rx = 0;
  let ry = 0;
  for (const d of w.drones) {
    if (!d.alive) continue;
    const dx = s.x - d.x;
    const dy = s.y - d.y;
    const dist = Math.hypot(dx, dy);
    const danger = SHIP.radius + droneRadius(d) + margin;
    if (dist < danger && dist > 1e-6) {
      const push = (danger - dist) * 7;
      rx += (dx / dist) * push;
      ry += (dy / dist) * push;
    }
  }
  return { x: rx, y: ry };
}
