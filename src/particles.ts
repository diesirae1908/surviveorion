import { PALETTE } from "./config";

// Cosmetic randomness only: particles fire on player-dependent events
// (kills, pickups), so they must never draw from the seeded gameplay streams.
const cosmeticRange = (min: number, max: number): number =>
  min + Math.random() * (max - min);

/** Fixed ring-buffer capacity: zero per-frame allocations and zero splice() GC stalls. */
export const PARTICLE_CAP = 320;

export type ParticleKind = "circle" | "streak" | "shard" | "flash";

interface Particle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  kind: ParticleKind;
  angle: number;
  spin: number;
}

/** Short goldPale crescent on the hull side a drone just passed. Visual only. */
interface GrazeArc {
  angle: number;
  life: number;
  maxLife: number;
}

/** Gold ring that expands off the hull on a graze (ui.hud pops). Visual only. */
interface RingPulse {
  life: number;
}
const RING_LIFE = 0.32;
const RING_R0 = 0.5;
const RING_R1 = 1.05;

const GRAZE_ARC_LIFE = 0.34;
const GRAZE_ARC_HALF = 0.82;
const GRAZE_ARC_RADIUS = 0.52;
/** Two frames at 60 Hz for additive white-hot impact flash discs. */
const FLASH_LIFE = 0.036;

export class Particles {
  private readonly slots: Particle[] = Array.from({ length: PARTICLE_CAP }, () => ({
    active: false,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    life: 0,
    maxLife: 1,
    size: 0.1,
    color: PALETTE.gold,
    kind: "circle",
    angle: 0,
    spin: 0,
  }));
  private writeIdx = 0;
  private activeCount = 0;
  private grazeArcs: GrazeArc[] = [];
  private rings: RingPulse[] = [];

  /** Number of live particles currently in the fixed ring buffer (<= PARTICLE_CAP). */
  get count(): number {
    return this.activeCount;
  }

  /** Snapshot of active particle kinds (for unit tests). */
  activeKinds(): ParticleKind[] {
    const out: ParticleKind[] = [];
    for (let i = 0; i < PARTICLE_CAP; i++) {
      if (this.slots[i].active) out.push(this.slots[i].kind);
    }
    return out;
  }

  private allocSlot(): Particle {
    const p = this.slots[this.writeIdx];
    this.writeIdx = (this.writeIdx + 1) % PARTICLE_CAP;
    if (!p.active) {
      p.active = true;
      this.activeCount++;
    }
    return p;
  }

  burst(
    x: number,
    y: number,
    colors: string[],
    count: number,
    speed: number,
    life: number,
    size: number,
    kind: ParticleKind = "streak",
  ): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = cosmeticRange(speed * 0.3, speed);
      const p = this.allocSlot();
      p.x = x;
      p.y = y;
      p.vx = Math.cos(a) * v;
      p.vy = Math.sin(a) * v;
      p.life = cosmeticRange(life * 0.5, life);
      p.maxLife = life;
      p.size = cosmeticRange(size * 0.5, size);
      p.color = colors[Math.floor(Math.random() * colors.length)];
      p.kind = kind;
      p.angle = a;
      p.spin = kind === "shard" ? cosmeticRange(-14, 14) : 0;
    }
  }

  /** Two-frame additive white-hot impact flash disc at a kill or detonation center. */
  impactFlash(x: number, y: number, radius = 0.45, color: string = PALETTE.white): void {
    const p = this.allocSlot();
    p.x = x;
    p.y = y;
    p.vx = 0;
    p.vy = 0;
    p.life = FLASH_LIFE;
    p.maxLife = FLASH_LIFE;
    p.size = radius;
    p.color = color;
    p.kind = "flash";
    p.angle = 0;
    p.spin = 0;
  }

  /** Hull-following goldPale slash. `angle` is ship-to-drone at the graze instant. */
  grazeArc(angle: number): void {
    this.grazeArcs.push({ angle, life: GRAZE_ARC_LIFE, maxLife: GRAZE_ARC_LIFE });
  }

  /** Gold ring around the ship (position follows the hull at draw time). */
  ringPulse(): void {
    this.rings.push({ life: RING_LIFE });
  }

  update(dt: number): void {
    const drag = Math.max(0, 1 - 1.5 * dt);
    for (let i = 0; i < PARTICLE_CAP; i++) {
      const p = this.slots[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this.activeCount--;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= drag;
      p.vy *= drag;
      if (p.spin !== 0) p.angle += p.spin * dt;
    }
    for (let i = this.grazeArcs.length - 1; i >= 0; i--) {
      this.grazeArcs[i].life -= dt;
      if (this.grazeArcs[i].life <= 0) {
        const last = this.grazeArcs.pop()!;
        if (i < this.grazeArcs.length) this.grazeArcs[i] = last;
      }
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      this.rings[i].life -= dt;
      if (this.rings[i].life <= 0) {
        const last = this.rings.pop()!;
        if (i < this.rings.length) this.rings[i] = last;
      }
    }
  }

  clear(): void {
    for (let i = 0; i < PARTICLE_CAP; i++) this.slots[i].active = false;
    this.writeIdx = 0;
    this.activeCount = 0;
    this.grazeArcs.length = 0;
    this.rings.length = 0;
  }

  /**
   * Draw in world space; assumes the world transform is already applied.
   * When `streakMode` (`ui.hud.streakParticles`) is false, draws legacy circles
   * and skips impact flashes so the OFF path stays unchanged.
   */
  draw(ctx: CanvasRenderingContext2D, ship?: { x: number; y: number }, streakMode = false): void {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    if (streakMode) {
      ctx.lineCap = "round";
      for (let i = 0; i < PARTICLE_CAP; i++) {
        const p = this.slots[i];
        if (!p.active) continue;
        const t = p.life / p.maxLife;
        if (p.kind === "flash") {
          ctx.globalAlpha = t * 0.92;
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * (0.55 + 0.45 * t), 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = t;
          ctx.fillStyle = PALETTE.white;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * 0.35 * (0.6 + 0.4 * t), 0, Math.PI * 2);
          ctx.fill();
        } else if (p.kind === "shard") {
          const r = p.size * (0.55 + 0.45 * t) * 1.45;
          const ca = Math.cos(p.angle);
          const sa = Math.sin(p.angle);
          ctx.globalAlpha = t;
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.moveTo(p.x + ca * r * 1.25, p.y + sa * r * 1.25);
          ctx.lineTo(p.x - sa * r * 0.5, p.y + ca * r * 0.5);
          ctx.lineTo(p.x - ca * r, p.y - sa * r);
          ctx.lineTo(p.x + sa * r * 0.42, p.y - ca * r * 0.42);
          ctx.closePath();
          ctx.fill();
        } else if (p.kind === "streak") {
          const spd = Math.hypot(p.vx, p.vy);
          ctx.globalAlpha = t;
          if (spd > 0.25) {
            const len = Math.min(0.65, spd * 0.048 + p.size * 2.2) * (0.35 + 0.65 * t);
            const ux = p.vx / spd;
            const uy = p.vy / spd;
            ctx.strokeStyle = p.color;
            ctx.lineWidth = Math.max(0.032, p.size * (0.55 + 0.45 * t));
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(p.x - ux * len, p.y - uy * len);
            ctx.stroke();
          } else {
            ctx.fillStyle = p.color;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.size * (0.5 + 0.5 * t), 0, Math.PI * 2);
            ctx.fill();
          }
        } else {
          ctx.globalAlpha = t;
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * (0.5 + 0.5 * t), 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else {
      for (let i = 0; i < PARTICLE_CAP; i++) {
        const p = this.slots[i];
        if (!p.active || p.kind === "flash") continue;
        const t = p.life / p.maxLife;
        ctx.globalAlpha = t;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (0.5 + 0.5 * t), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (ship && this.grazeArcs.length > 0) {
      ctx.lineCap = "round";
      for (const a of this.grazeArcs) {
        const t = a.life / a.maxLife;
        const expand = 1 + (1 - t) * 0.18;
        const r = GRAZE_ARC_RADIUS * expand;
        ctx.strokeStyle = PALETTE.goldPale;
        ctx.lineWidth = 0.11;
        ctx.globalAlpha = 0.95 * t;
        ctx.beginPath();
        ctx.arc(ship.x, ship.y, r, a.angle - GRAZE_ARC_HALF, a.angle + GRAZE_ARC_HALF);
        ctx.stroke();
        ctx.strokeStyle = PALETTE.goldPale;
        ctx.lineWidth = 0.045;
        ctx.globalAlpha = 0.85 * t;
        ctx.beginPath();
        ctx.arc(ship.x, ship.y, r, a.angle - GRAZE_ARC_HALF, a.angle + GRAZE_ARC_HALF);
        ctx.stroke();
      }
    }
    if (ship && this.rings.length > 0) {
      ctx.strokeStyle = PALETTE.gold;
      for (const r of this.rings) {
        const k = 1 - r.life / RING_LIFE; // 0 -> 1
        ctx.globalAlpha = 0.8 * (1 - k);
        ctx.lineWidth = 0.07 * (1 - k * 0.6);
        ctx.beginPath();
        ctx.arc(ship.x, ship.y, RING_R0 + (RING_R1 - RING_R0) * (1 - (1 - k) * (1 - k)), 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}
