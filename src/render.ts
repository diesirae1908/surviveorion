import { ASSEMBLY, BLACKOUT, MINES, PALETTE, PICKUPS, POWERS, POWER_COLORS, SCORING, SHIP, VIEW_MIN, type PowerId } from "./config";
import { fieldLayout, fieldWorldSize, playViewport, type FieldLayout } from "./playView";
import { droneRadius } from "./enemies";
import type { TouchStickView } from "./input";
import { clamp01, lerp } from "./math";
import {
  getActiveMutators,
  mutatorBlackoutPulse,
  mutatorPowerAmpScale,
  mutatorRedTint,
  mutatorStarshellDurationScale,
  mutatorWindShiftWarning,
  mutatorWindVector,
} from "./mutators";
import { blackoutOverlayAmount, blackoutTelegraphMul } from "./blackout";
import { blastRadius, ionConeRadius, thunderRayWidth } from "./powers";
import {
  isLighthouseArmed,
  LIGHTHOUSE_ARM_SECONDS,
  lighthouseBeamLength,
  lighthouseBeamWidth,
  lighthouseBodyRadius,
} from "./lighthouse";
import type { Particles } from "./particles";
import type { Popups } from "./popups";
import type { Pickup, World } from "./types";
import type { ClientFlags, HudParams, OverdriveFxParams } from "./flags";
import * as feel from "./feel";
import {
  SCORE_PX_DESKTOP,
  SCORE_PX_PHONE,
  chainBarFill,
  chainBarFlicker,
  fitScorePx,
  hudLayout,
  hudTextBoxes,
  stickAlpha,
  type HudLayout,
  type HudBox,
  type HudTextBoxes,
} from "./feel";
import * as deathFx from "./fx/deathFx";
import * as overdriveFx from "./fx/overdriveFx";
import * as sky from "./sky";
import { paceLines, type PaceView } from "./pace";
import { DEFAULT_TRAIL_ID } from "./ladder";
import { LITE_LIFE_SCALE, ShipWake, resolveShipTrail, wakeJitter, type TrailCosmetic } from "./cosmetics";

interface Star {
  x: number;
  y: number;
  size: number;
  phase: number;
  brightness: number;
}

/** Full-screen cinematic overlays (launch warp, arrival flash, death veil, boot intro). */
export interface TransitionFx {
  kind: "warp" | "flash" | "death" | "intro";
  t: number; // 0..1 progress
}

export interface RenderOpts {
  alpha: number; // interpolation factor between fixed steps
  uiTime: number; // wall-clock seconds for animations that run while paused
  shakeEnabled: boolean;
  showHud: boolean;
  /** false on the menu backdrop, where a parked ship looks odd */
  showShip: boolean;
  bestScore: number;
  /** Daily Patrol run/launch: tags the HUD and warp so the mode is visible. */
  daily: boolean;
  /** The launch goes into First Flight: the warp names the tutorial, not the patrol. */
  tutorial?: boolean;
  /** Unranked practice replay of today's Daily Patrol after ranked attempts are spent. */
  unranked?: boolean;
  touch: TouchStickView | null;
  fx: TransitionFx | null;
  /** Presentation switches for today (null entry = off). */
  flags: ClientFlags;
  /** "lite" trims screen-wide effects (setting or prefers-reduced-motion). */
  effects: "full" | "lite";
  /** Live pace chip data (WS-H); null = none. */
  pace: PaceView | null;
  /** Equipped cosmetics (WS-O2); `trail: null` = the default hull trail. */
  cosmetics: { trail: TrailCosmetic | null };
  /** Extra layers of the run in progress (the Daily Patrol flight); absent = none. */
  overlay?: RenderOverlay | null;
}

/** The live field box an overlay draws in (css px on the canvas; `dpr` canvas px per css px). */
export interface OverlayFrame {
  dpr: number;
  /** The field's css box on the canvas. */
  ox: number;
  oy: number;
  cssW: number;
  cssH: number;
  /** World extent the field shows (the renderer's, not a smaller arena's). */
  viewW: number;
  viewH: number;
  /** Notch inset reaching into the field (css px). */
  safeTop: number;
  /** Where this frame's HUD paints, in the field's css box: overlay words and labels stay off it. */
  hud: readonly HudBox[];
}

/** What the HUD shows this frame and where, worked out once before anything on screen is painted. */
interface HudFrame {
  hud: HudParams | null;
  mutators: ReturnType<typeof getActiveMutators>;
  scorePx: number;
  lay: HudLayout | null;
  timeText: string;
  warning: ReturnType<typeof mutatorWindShiftWarning>;
  paceOn: boolean;
  boxes: HudTextBoxes;
  /** Active power timers, bottom-left: name, seconds left, full length, color. */
  powers: [string, number, number, string][];
  powerRect: HudBox;
}

/**
 * Layers drawn by the run itself, between the renderer's own: `world` after
 * the ship and before particles, popups and the HUD (context in world units,
 * y up, screen shake included, clipped to the field); `screen` after the
 * field tints and before the HUD (context in canvas px, no transform).
 */
export interface RenderOverlay {
  world(ctx: CanvasRenderingContext2D, f: OverlayFrame): void;
  screen(ctx: CanvasRenderingContext2D, f: OverlayFrame): void;
}

const pingPong = (t: number): number => {
  const m = t % 2;
  return m < 1 ? m : 2 - m;
};

/** Brand HUD/cinematic face. Rajdhani is loaded in index.html; one fallback frame is OK. */
const CANVAS_FONT = '"Rajdhani", system-ui, sans-serif';
const canvasFont = (spec: string): string => `${spec} ${CANVAS_FONT}`;
/** HUD alpha while the ship is under overlapping HUD (desktop / landscape). */
const HUD_UNDER_SHIP_ALPHA = 0.35;

if (typeof document !== "undefined" && document.fonts) {
  void document.fonts.load(`700 28px ${CANVAS_FONT}`);
  void document.fonts.ready;
}

/** Wake lane offsets (perpendicular to heading): constants, so no per-frame arrays. */
const WAKE_LANES_ONE: readonly number[] = [0];
const WAKE_LANES_TWIN: readonly number[] = [-0.2, 0.2];

/** Max squared-trauma screen micro-shake amplitude in CSS px. */
export const MICRO_SHAKE_MAX_PX = 3.5;

/** Squared-trauma micro-shake in CSS px, capped at MICRO_SHAKE_MAX_PX. */
export function microShakePx(shake: number): number {
  if (shake <= 0.01) return 0;
  const trauma = clamp01(shake / 0.7);
  return trauma * trauma * MICRO_SHAKE_MAX_PX;
}

/** Shortest-arc angular interpolation (prevents +/- PI wrap flips). */
export function lerpAngleShort(from: number, to: number, alpha: number): number {
  let da = to - from;
  da -= Math.PI * 2 * Math.round(da / (Math.PI * 2));
  return from + da * alpha;
}

/** Convert a `#rrggbb` hex brand token to `rgba(r,g,b,a)`. */
function hexAlpha(hex: string, alpha: number): string {
  const h = hex.startsWith("#") ? hex.slice(1) : hex;
  if (h.length !== 6) return hex;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
}

export interface DroneStamps {
  base: HTMLCanvasElement;
  heated: HTMLCanvasElement;
  frozen: HTMLCanvasElement;
  allied: HTMLCanvasElement;
  halo: HTMLCanvasElement;
}

const STAMP_SIZE = 128;
const STAMP_HALF = STAMP_SIZE / 2;
const STAMP_HEX_R = 48;
const STAMP_DRAW_RATIO = STAMP_HALF / STAMP_HEX_R;
let cachedDroneStamps: DroneStamps | null | undefined;

function makeStampCanvas(): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = STAMP_SIZE;
  c.height = STAMP_SIZE;
  const g = c.getContext("2d");
  if (!g) return null;
  return [c, g];
}

function bakeHexStamp(
  inner: string,
  outer: string,
  stroke: string,
  core: string,
  crystalFacets = false,
): HTMLCanvasElement | null {
  const made = makeStampCanvas();
  if (!made) return null;
  const [c, g] = made;
  const r = STAMP_HEX_R;
  g.translate(STAMP_HALF, STAMP_HALF);
  g.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;
    if (i === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  }
  g.closePath();
  const dg = g.createRadialGradient(0, 0, r * 0.2, 0, 0, r);
  dg.addColorStop(0, inner);
  dg.addColorStop(1, outer);
  g.fillStyle = dg;
  g.fill();
  g.strokeStyle = stroke;
  g.lineWidth = 5.6;
  g.stroke();

  if (crystalFacets) {
    g.strokeStyle = "rgba(223,250,255,0.45)";
    g.lineWidth = 2.4;
    g.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = (Math.PI / 3) * i;
      g.moveTo(Math.cos(a) * r * 0.85, Math.sin(a) * r * 0.85);
      g.lineTo(-Math.cos(a) * r * 0.85, -Math.sin(a) * r * 0.85);
    }
    g.stroke();
  }

  g.globalCompositeOperation = "lighter";
  g.fillStyle = core;
  g.beginPath();
  g.arc(0, 0, r * 0.3, 0, Math.PI * 2);
  g.fill();
  return c;
}

function bakeHaloStamp(): HTMLCanvasElement | null {
  const made = makeStampCanvas();
  if (!made) return null;
  const [c, g] = made;
  const r = STAMP_HALF - 2;
  const hg = g.createRadialGradient(STAMP_HALF, STAMP_HALF, r * 0.12, STAMP_HALF, STAMP_HALF, r);
  hg.addColorStop(0, "rgba(255,68,85,0.95)");
  hg.addColorStop(0.5, "rgba(196,30,58,0.42)");
  hg.addColorStop(1, "rgba(196,30,58,0)");
  g.fillStyle = hg;
  g.beginPath();
  g.arc(STAMP_HALF, STAMP_HALF, r, 0, Math.PI * 2);
  g.fill();
  return c;
}

/**
 * Lazily pre-bake the 5 tiny offscreen drone sprite stamps once. Returns null
 * safely in headless/Node test environments where `document` is undefined.
 */
export function getDroneStamps(): DroneStamps | null {
  if (cachedDroneStamps !== undefined) return cachedDroneStamps;
  if (typeof document === "undefined") {
    cachedDroneStamps = null;
    return null;
  }
  const base = bakeHexStamp(PALETTE.redBright, PALETTE.redDark, "#3d0810", "#ff8866");
  const heated = bakeHexStamp(overdriveFx.HEAT_INNER, overdriveFx.HEAT_OUTER, overdriveFx.HEAT_STROKE, overdriveFx.HEAT_CORE);
  const frozen = bakeHexStamp("#e8f8ff", "#4d88b8", "#2a4a66", "#dffaff", true);
  const allied = bakeHexStamp(PALETTE.goldPale, PALETTE.goldDark, "#3d0810", PALETTE.gold);
  const halo = bakeHaloStamp();
  cachedDroneStamps = base && heated && frozen && allied && halo ? { base, heated, frozen, allied, halo } : null;
  return cachedDroneStamps;
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private stars: Star[] = [];
  private cssW = 0;
  private cssH = 0;
  /** Notch / home-indicator insets so the HUD never hides under phone chrome. */
  private safe = { top: 0, right: 0, bottom: 0, left: 0 };
  /** ui.hud flag as of the last drawHud (drawTouchOverlay has no opts). */
  private hudFlag: HudParams | null = null;
  private touchHeldFrom = 0;
  private touchLastDraw = 0;
  viewW = VIEW_MIN;
  viewH = VIEW_MIN;
  private field: FieldLayout = { scale: 1, ox: 0, oy: 0, fieldCssW: 0, fieldCssH: 0 };

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d")!;
    this.resize();
  }

  /**
   * Insets are CSS-only, so measure them off a probe element. --safe-* first: the app sets it from the
   * phone's real insets, while env() still reads 0 as its page loads. On the website --safe-* is env().
   */
  private measureSafeArea(): void {
    // Test-only hook (Chromium cannot emulate env(safe-area-inset-*)): QA sets
    // window.__orionSafeInsets before load. Production never sets it.
    const injected = (
      window as unknown as { __orionSafeInsets?: { top: number; right: number; bottom: number; left: number } }
    ).__orionSafeInsets;
    if (injected) {
      this.safe = { top: injected.top || 0, right: injected.right || 0, bottom: injected.bottom || 0, left: injected.left || 0 };
      return;
    }
    const probe = document.createElement("div");
    probe.style.cssText =
      "position:fixed;inset:0;visibility:hidden;pointer-events:none;" +
      "padding:" +
      ["top", "right", "bottom", "left"].map((s) => `var(--safe-${s}, env(safe-area-inset-${s}, 0px))`).join(" ") +
      ";";
    document.body.appendChild(probe);
    const cs = getComputedStyle(probe);
    this.safe = {
      top: parseFloat(cs.paddingTop) || 0,
      right: parseFloat(cs.paddingRight) || 0,
      bottom: parseFloat(cs.paddingBottom) || 0,
      left: parseFloat(cs.paddingLeft) || 0,
    };
    probe.remove();
  }

  /** Fit canvas to the window; field aspect is clamped to [16:10, 16:9]. */
  resize(): void {
    this.measureSafeArea();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const injected = (
      window as unknown as { __orionViewport?: { w: number; h: number } }
    ).__orionViewport;
    const vv = window.visualViewport;
    const winW = injected?.w || vv?.width || window.innerWidth;
    const winH = injected?.h || vv?.height || window.innerHeight;
    const play = playViewport(winW, winH);
    this.cssW = play.w;
    this.cssH = play.h;
    this.canvas.width = Math.round(this.cssW * dpr);
    this.canvas.height = Math.round(this.cssH * dpr);
    this.canvas.style.width = `${this.cssW}px`;
    this.canvas.style.height = `${this.cssH}px`;
    this.canvas.style.left = `${(winW - this.cssW) / 2}px`;
    this.canvas.style.top = `${(winH - this.cssH) / 2}px`;
    this.canvas.style.right = "auto";
    this.canvas.style.bottom = "auto";

    const field = fieldWorldSize(this.cssW, this.cssH);
    this.viewW = field.w;
    this.viewH = field.h;
    this.field = fieldLayout(this.cssW, this.cssH, this.viewW, this.viewH);
    this.generateStars();
  }

  private generateStars(): void {
    this.stars = [];
    const worldW = this.viewW;
    const worldH = this.viewH;
    const count = Math.round(1.6 * worldW * worldH);
    for (let i = 0; i < count; i++) {
      this.stars.push({
        x: (Math.random() - 0.5) * worldW,
        y: (Math.random() - 0.5) * worldH,
        size: Math.random() < 0.88 ? 0.01 + Math.random() * 0.02 : 0.03 + Math.random() * 0.025,
        phase: Math.random() * Math.PI * 2,
        brightness: 0.25 + Math.random() * 0.65,
      });
    }
  }

  /** Clip path for the live field rect in css pixels (current transform = css). */
  private fieldClipPath(): void {
    const { ctx } = this;
    ctx.beginPath();
    ctx.rect(this.field.ox, this.field.oy, this.field.fieldCssW, this.field.fieldCssH);
  }

  /** 1.5px dim gold frame so the wall reads as a wall, even when the field fills. */
  private drawFieldFrame(): void {
    const { ctx } = this;
    const { ox, oy, fieldCssW, fieldCssH } = this.field;
    ctx.save();
    ctx.strokeStyle = "rgba(255, 215, 0, 0.45)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(ox + 0.75, oy + 0.75, Math.max(0, fieldCssW - 1.5), Math.max(0, fieldCssH - 1.5));
    ctx.restore();
  }

  render(world: World, particles: Particles, popups: Popups, opts: RenderOpts): void {
    const { ctx } = this;
    const dpr = this.canvas.width / this.cssW;
    this.field = fieldLayout(this.cssW, this.cssH, this.viewW, this.viewH);
    const scale = this.field.scale * dpr;

    // bars: solid black, opaque. World (stars, enemies, tints) never draws here.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, this.cssW, this.cssH);

    let shakePxX = 0;
    let shakePxY = 0;
    if (opts.shakeEnabled && world.shake > 0.01) {
      const mag = microShakePx(world.shake);
      shakePxX = (Math.random() - 0.5) * 2 * mag;
      shakePxY = (Math.random() - 0.5) * 2 * mag;
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.fieldClipPath();
    ctx.clip();

    const grad = ctx.createRadialGradient(
      this.cssW / 2,
      this.cssH / 2,
      0,
      this.cssW / 2,
      this.cssH / 2,
      Math.max(this.field.fieldCssW, this.field.fieldCssH) * 0.7,
    );
    grad.addColorStop(0, PALETTE.bgTop);
    grad.addColorStop(1, PALETTE.bgBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(this.field.ox, this.field.oy, this.field.fieldCssW, this.field.fieldCssH);

    // world transform (y up), origin at canvas center so the contained field
    // stays centered. Clip keeps shaken sprites out of the bars.
    ctx.setTransform(
      scale,
      0,
      0,
      -scale,
      (this.cssW / 2 + shakePxX) * dpr,
      (this.cssH / 2 + shakePxY) * dpr,
    );

    if (
      !sky.drawSky(ctx, {
        viewport: { cssW: this.cssW, cssH: this.cssH, viewW: this.viewW, viewH: this.viewH },
        field: this.field,
        world,
        mutators: opts.daily ? getActiveMutators() : [],
        uiTime: opts.uiTime,
        flags: opts.flags,
        effects: opts.effects,
      })
    ) {
      this.drawStars(opts.uiTime);
    }

    this.drawArenaBoundary(world);
    this.drawWindCurrent(world, opts.uiTime);
    this.drawOffscreenThreats(world, opts.uiTime, opts.effects === "full" && opts.flags.hud?.edgeRadar === true);
    this.drawSpawnTelegraphs(world, opts.uiTime);
    this.drawMeteorTelegraphs(world, opts.uiTime);
    this.drawCreatureTelegraphs(world, opts.uiTime);
    const streakFx = opts.flags.hud?.streakParticles === true;
    this.drawTrail(world, opts);
    this.drawBlasts(world, opts.uiTime);
    this.drawWaves(world, streakFx);
    this.drawVortices(world, opts.uiTime);
    this.drawArcBolts(world);
    this.drawPickups(world, opts.uiTime);
    this.drawMines(world, opts.uiTime);
    this.drawLighthouses(world, opts.uiTime);
    this.drawFlares(world, opts.uiTime);
    this.drawThunderBolts(world);
    this.drawRazor(world, opts.uiTime);
    this.drawMagnetField(world, opts.uiTime);
    this.drawProjectiles(world, opts.alpha);
    this.drawBullets(world, opts.alpha);
    this.drawMissiles(world, opts.alpha);
    this.drawDrones(world, opts.alpha, opts.flags.overdriveFx, streakFx);
    if (opts.showShip && world.phase === "playing") this.drawShip(world, opts);
    if (opts.overlay) opts.overlay.world(ctx, this.overlayFrame(dpr, []));
    particles.draw(
      ctx,
      {
        x: lerp(world.ship.prevX, world.ship.x, opts.alpha),
        y: lerp(world.ship.prevY, world.ship.y, opts.alpha),
      },
      streakFx,
    );
    popups.draw(ctx);
    ctx.restore();

    // screen-space UI (field edge, then mutator tints clipped to the field)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawFieldFrame();
    ctx.save();
    this.fieldClipPath();
    ctx.clip();
    // RED ALERT: a subtle pulsing red vignette, cosmetic only (no gameplay
    // state, so it's safe to skip on the daily determinism scripts).
    if (world.daily && world.phase === "playing" && mutatorRedTint()) {
      this.drawRedAlertVignette(opts.uiTime);
    }
    if (world.daily && world.phase === "playing" && mutatorBlackoutPulse()) {
      this.drawBlackoutVignette(world);
    }
    feel.drawOverlay(ctx, world, opts);
    ctx.restore();
    const hudFrame = opts.showHud ? this.hudFrame(world, opts) : null;
    if (opts.overlay) {
      ctx.save();
      opts.overlay.screen(ctx, this.overlayFrame(dpr, hudFrame ? this.hudBoxes(world, opts, hudFrame) : []));
      ctx.restore();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    if (hudFrame) this.drawHud(world, opts, hudFrame);
    else {
      const pauseBtn = typeof document !== "undefined" ? document.getElementById("pause-btn") : null;
      if (pauseBtn instanceof HTMLElement) pauseBtn.style.opacity = "1";
    }
    if (opts.showHud) this.drawPauseHudRings(world, opts.alpha);
    if (opts.touch?.active) this.drawTouchOverlay(opts.touch);

    // death moment (ui.result deathMoment): red flash over the first 150 ms after
    // the hit. Drawn here, not in drawDeathFx, which only runs once gameover starts.
    const flash = deathFx.flashAlpha();
    if (flash > 0) {
      this.ctx.fillStyle = `rgba(196, 30, 58, ${flash.toFixed(3)})`;
      this.ctx.fillRect(0, 0, this.cssW, this.cssH);
    }

    // cinematic overlays (drawn above everything, below the DOM UI)
    if (opts.fx) {
      if (opts.fx.kind === "warp") this.drawWarpFx(opts.fx.t, opts.uiTime, opts.daily, !!opts.tutorial);
      else if (opts.fx.kind === "flash") this.drawFlashFx(opts.fx.t);
      else if (opts.fx.kind === "intro") this.drawIntroFx(opts.fx.t, opts.uiTime);
      else this.drawDeathFx(opts.fx.t, opts.uiTime);
    }
  }

  private overlayFrame(dpr: number, hud: readonly HudBox[]): OverlayFrame {
    const f = this.field;
    return {
      dpr,
      ox: f.ox,
      oy: f.oy,
      cssW: f.fieldCssW,
      cssH: f.fieldCssH,
      viewW: this.viewW,
      viewH: this.viewH,
      safeTop: Math.max(0, this.safe.top - f.oy),
      hud: hud.map((b) => ({ ...b, x: b.x - f.ox, y: b.y - f.oy })),
    };
  }

  /**
   * Every box the HUD paints this frame, for the overlay. On a wind day the
   * line under the mutator name is kept free between warnings too, so nothing
   * placed under the clock jumps when one starts.
   */
  private hudBoxes(world: World, opts: RenderOpts, h: HudFrame): HudBox[] {
    const b = h.boxes;
    const out = [b.score, b.mult, b.chain, b.bar, b.best, b.time, b.dailyLabel, b.subtitle, b.warning, b.pace, b.pause];
    if (opts.daily && b.subtitle && !b.warning && mutatorWindVector(world.time)) out.push({ ...b.subtitle, y: b.subtitle.y + 16 });
    if (h.powers.length > 0) out.push(h.powerRect);
    return out.filter((x) => x !== null);
  }

  /** RED ALERT flavor: a slow-pulsing red edge glow, clipped to the field. */
  private drawRedAlertVignette(uiTime: number): void {
    const { ctx } = this;
    const cx = this.field.ox + this.field.fieldCssW / 2;
    const cy = this.field.oy + this.field.fieldCssH / 2;
    const fw = this.field.fieldCssW;
    const fh = this.field.fieldCssH;
    const pulse = 0.5 + 0.5 * Math.sin(uiTime * 2.2);
    const grad = ctx.createRadialGradient(
      cx,
      cy,
      Math.min(fw, fh) * 0.35,
      cx,
      cy,
      Math.max(fw, fh) * 0.72,
    );
    grad.addColorStop(0, "rgba(196, 30, 58, 0)");
    grad.addColorStop(1, `rgba(196, 30, 58, ${(0.14 + 0.08 * pulse).toFixed(3)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(this.field.ox, this.field.oy, fw, fh);
  }

  /** BLACKOUT: flicker, then a true lights-out with a lantern around the ship.
   * Outside the feathered pocket the overlay is fully opaque black. */
  private drawBlackoutVignette(world: World): void {
    const amount = blackoutOverlayAmount(world);
    if (amount <= 0) return;
    const { ctx } = this;
    const W = this.cssW;
    const H = this.cssH;
    const opacity = BLACKOUT.overlayOpacity * amount;

    if (world.blackoutPhase !== "dark") {
      ctx.fillStyle = `rgba(0, 0, 0, ${opacity.toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
      return;
    }

    const unit = this.field.scale;
    const sx = W / 2 + world.ship.x * unit;
    const sy = H / 2 - world.ship.y * unit;
    const inner = Math.max(1, BLACKOUT.lanternRadius * unit);
    const outer = Math.max(inner + 1, (BLACKOUT.lanternRadius + BLACKOUT.lanternFeather) * unit);
    // Inside the starting circle is clear; outside the ending circle is
    // fully opaque (Canvas paints the end color past r1).
    const grad = ctx.createRadialGradient(sx, sy, inner, sx, sy, outer);
    grad.addColorStop(0, "rgba(0, 0, 0, 0)");
    grad.addColorStop(1, `rgba(0, 0, 0, ${opacity.toFixed(3)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  }

  // --- cinematic transitions ---

  /**
   * Launch warp: a golden stargate ring forms in the void, star lines
   * stretch into a hyperspace tunnel, and the view plunges into the core.
   */
  private drawWarpFx(t: number, uiTime: number, daily: boolean, tutorial: boolean): void {
    const { ctx } = this;
    const cx = this.cssW / 2;
    const cy = this.cssH / 2;
    const maxR = Math.hypot(cx, cy);

    // gently dim the backdrop as the gate takes over
    ctx.fillStyle = `rgba(4, 4, 12, ${0.35 * clamp01(t * 2)})`;
    ctx.fillRect(0, 0, this.cssW, this.cssH);

    const ease = t * t * (3 - 2 * t); // smoothstep
    const open = clamp01(t / 0.45); // gate forming
    const plunge = clamp01((t - 0.45) / 0.55); // flying into it
    const ringR = lerp(maxR * 0.06, maxR * 1.35, ease * ease);

    // hyperspace star streaks, radiating from the gate
    const streaks = 150;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < streaks; i++) {
      // deterministic pseudo-random per streak
      const h = Math.sin(i * 127.1) * 43758.5453;
      const rnd = h - Math.floor(h);
      const ang = (i / streaks) * Math.PI * 2 + rnd * 0.35;
      const speed = 0.35 + rnd * 0.65;
      const d0 = maxR * (0.08 + rnd * 0.55) * (1 - plunge * 0.7);
      const len = maxR * (0.02 + (open * 0.12 + plunge * 1.1) * speed);
      const a = clamp01(open * 0.5 + plunge) * (0.25 + rnd * 0.5);
      const gold = rnd < 0.6;
      ctx.strokeStyle = gold ? `rgba(255, 216, 120, ${a})` : `rgba(150, 210, 255, ${a})`;
      ctx.lineWidth = 1 + rnd * 1.6 + plunge * 1.2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * d0, cy + Math.sin(ang) * d0);
      ctx.lineTo(cx + Math.cos(ang) * (d0 + len), cy + Math.sin(ang) * (d0 + len));
      ctx.stroke();
    }
    ctx.restore();

    // the stargate ring itself: layered strokes + rotating rune dashes
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const ringAlpha = clamp01(open * 1.4) * (1 - plunge * 0.55);
    ctx.shadowColor = "rgba(255, 200, 80, 0.9)";
    ctx.shadowBlur = 30 + open * 40;
    ctx.strokeStyle = `rgba(255, 215, 0, ${ringAlpha})`;
    ctx.lineWidth = 5 + open * 6 + plunge * 10;
    ctx.beginPath();
    ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
    ctx.stroke();

    // inner cyan rim
    ctx.shadowColor = "rgba(140, 220, 255, 0.8)";
    ctx.shadowBlur = 22;
    ctx.strokeStyle = `rgba(170, 230, 255, ${ringAlpha * 0.8})`;
    ctx.lineWidth = 2 + open * 2;
    ctx.beginPath();
    ctx.arc(cx, cy, ringR * 0.93, 0, Math.PI * 2);
    ctx.stroke();

    // rotating rune segments
    ctx.shadowBlur = 0;
    ctx.strokeStyle = `rgba(255, 238, 136, ${ringAlpha * 0.9})`;
    ctx.lineWidth = 3 + open * 3;
    ctx.setLineDash([ringR * 0.09, ringR * 0.16]);
    ctx.lineDashOffset = uiTime * 90;
    ctx.beginPath();
    ctx.arc(cx, cy, ringR * 1.06, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // the core: dark void that ignites as we dive in
    const coreR = Math.max(ringR * 0.92, 1);
    const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR);
    const glow = clamp01(plunge * 1.3);
    core.addColorStop(0, `rgba(${255}, ${244 - 60 * (1 - glow)}, ${200 * glow + 30}, ${0.15 + glow * 0.85})`);
    core.addColorStop(0.55, `rgba(90, 70, 160, ${0.25 + glow * 0.4})`);
    core.addColorStop(1, "rgba(10, 8, 24, 0)");
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
    ctx.fill();

    // Daily Patrol briefing: name the mission during the jump so launching
    // the daily never feels like a plain launch. First Flight says tutorial
    // here already, at a size a phone can read.
    if (daily || tutorial) {
      const minDim = Math.min(this.cssW, this.cssH);
      const a = clamp01(t / 0.25) * (1 - clamp01((t - 0.75) / 0.15));
      if (a > 0) {
        ctx.save();
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = canvasFont(`bold ${minDim * 0.05}px`);
        ctx.fillStyle = `rgba(255, 215, 0, ${a})`;
        ctx.shadowColor = "rgba(255, 200, 60, 0.85)";
        ctx.shadowBlur = 24;
        ctx.fillText(tutorial ? "T U T O R I A L" : "D A I L Y   P A T R O L", cx, cy - minDim * 0.16);
        ctx.font = canvasFont(`${tutorial ? Math.max(14, minDim * 0.022) : minDim * 0.022}px`);
        ctx.shadowBlur = 8;
        ctx.fillStyle = `rgba(255, 238, 136, ${a * 0.85})`;
        ctx.fillText(
          tutorial ? "a short practice flight, costs no attempt" : "same swarm for every pilot, today's board",
          cx,
          cy - minDim * 0.105,
        );
        ctx.restore();
      }
    }

    // white-out at the very end, handing over to the arrival flash
    const white = clamp01((t - 0.86) / 0.14);
    if (white > 0) {
      ctx.fillStyle = `rgba(255, 250, 235, ${white})`;
      ctx.fillRect(0, 0, this.cssW, this.cssH);
    }
  }

  /**
   * Boot cinematic (~5s), storyboarded like a mini-trailer: a slow push-in
   * through deep space, the gold dart cruising across frame, a hexagonal
   * drone swarm pouring in behind it — then on the braam the ship dashes off,
   * a golden shockwave detonates the pursuers, and ORION slams in letter by
   * letter before the whole thing hands over to the menu.
   */
  private drawIntroFx(t: number, uiTime: number): void {
    const { ctx } = this;
    const W = this.cssW;
    const H = this.cssH;
    const cx = W / 2;
    const cy = H / 2;
    const maxR = Math.hypot(cx, cy);
    const minDim = Math.min(W, H);

    const HIT = 0.42; // the braam / title slam moment
    const fadeOut = clamp01((t - 0.9) / 0.1); // hand-over to the menu

    // deterministic pseudo-random per element (stable across frames)
    const rnd = (i: number, salt: number): number => {
      const h = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
      return h - Math.floor(h);
    };

    // the hero flight line: a gentle weave from off-screen left to the
    // two-thirds mark, where the slam happens
    const pathAt = (p: number): { x: number; y: number } => ({
      x: lerp(-W * 0.16, W * 0.62, p),
      y: cy + Math.sin(p * 3.6 + 0.6) * H * 0.07,
    });
    const shipAppear = 0.1;
    const shipP = (t - shipAppear) / (HIT - shipAppear); // >1 after the hit

    ctx.save();
    ctx.globalAlpha = 1 - fadeOut;

    // black void over the menu backdrop
    ctx.fillStyle = "rgb(3, 3, 9)";
    ctx.fillRect(0, 0, W, H);

    // camera shake right after the slam (the frame itself stays stable)
    const shakeAmp = t >= HIT ? (1 - clamp01((t - HIT) / 0.12)) * minDim * 0.012 : 0;
    const sx = Math.sin(uiTime * 61) * shakeAmp;
    const sy = Math.cos(uiTime * 53) * shakeAmp;
    ctx.save();
    ctx.translate(sx, sy);

    // faint nebulae in the palette purple / gold, barely there
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const neb1 = ctx.createRadialGradient(W * 0.3, H * 0.34, 0, W * 0.3, H * 0.34, maxR * 0.8);
    neb1.addColorStop(0, "rgba(136, 119, 255, 0.07)");
    neb1.addColorStop(1, "rgba(136, 119, 255, 0)");
    ctx.fillStyle = neb1;
    ctx.fillRect(0, 0, W, H);
    const neb2 = ctx.createRadialGradient(W * 0.74, H * 0.7, 0, W * 0.74, H * 0.7, maxR * 0.7);
    neb2.addColorStop(0, "rgba(255, 200, 80, 0.05)");
    neb2.addColorStop(1, "rgba(255, 200, 80, 0)");
    ctx.fillStyle = neb2;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();

    // parallax starfield with a slow camera push-in
    const push = t * 0.3;
    for (let i = 0; i < 110; i++) {
      const layer = 0.35 + rnd(i, 1) * 0.65; // depth, 1 = closest
      const k = 1 + push * layer;
      const x = cx + (rnd(i, 2) - 0.5) * W * 1.3 * k;
      const y = cy + (rnd(i, 3) - 0.5) * H * 1.3 * k;
      const tw = 0.55 + 0.45 * Math.sin(uiTime * (0.8 + rnd(i, 4) * 2.4) + rnd(i, 5) * Math.PI * 2);
      const a = (0.2 + layer * 0.55) * tw;
      ctx.fillStyle = rnd(i, 6) < 0.85 ? `rgba(255, 247, 224, ${a})` : `rgba(150, 210, 255, ${a})`;
      ctx.beginPath();
      ctx.arc(x, y, 0.5 + layer * 1.4, 0, Math.PI * 2);
      ctx.fill();
    }

    // red threat glow building at the edges as the swarm closes in,
    // snuffed out right after the shockwave clears them
    const threat =
      clamp01((t - 0.24) / (HIT - 0.24)) * (t < HIT ? 1 : 1 - clamp01((t - HIT) / 0.15));
    if (threat > 0.01) {
      const tg = ctx.createRadialGradient(cx, cy, maxR * 0.55, cx, cy, maxR * 1.05);
      tg.addColorStop(0, "rgba(196, 30, 58, 0)");
      tg.addColorStop(1, `rgba(196, 30, 58, ${0.32 * threat})`);
      ctx.fillStyle = tg;
      ctx.fillRect(0, 0, W, H);
    }

    // hero ship: cruises along the flight line, afterburner-dashes off on the hit
    const dashT = t >= HIT ? clamp01((t - HIT) / 0.12) : 0;
    if (shipP > -0.05 && dashT < 1) {
      const p = Math.min(shipP, 1);
      let pos = pathAt(p);
      const ahead = pathAt(p + 0.01);
      let angle = Math.atan2(ahead.y - pos.y, ahead.x - pos.x);
      if (dashT > 0) {
        pos = { x: pos.x + dashT * dashT * W * 1.4, y: pos.y };
        angle *= 1 - dashT;
      }
      const size = minDim * 0.1;

      // fading gold wake behind the ship
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (let k = 1; k <= 12; k++) {
        const tp = p - k * 0.018;
        if (tp < -0.05) break;
        const wp = pathAt(tp);
        const fade = 1 - k / 12;
        ctx.fillStyle = `rgba(255, 200, 80, ${0.16 * fade * (1 - dashT)})`;
        ctx.beginPath();
        ctx.arc(wp.x, wp.y, size * 0.09 * (0.4 + fade * 0.6), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      this.drawIntroShip(pos.x, pos.y, angle, size, dashT > 0 ? 1 + dashT : 0.7, uiTime);
    }

    // slam shockwave, centered where the ship was when it dashed
    const shockOrigin = pathAt(1);
    const ringT = t >= HIT ? clamp01((t - HIT) / 0.3) : 0;
    const ringR = lerp(minDim * 0.05, maxR * 1.2, ringT * ringT * (3 - 2 * ringT));

    // the swarm: real hex drones pouring in behind the ship, gaining on it
    for (let i = 0; i < 14; i++) {
      const closeIn = clamp01((t - 0.24) / (HIT - 0.24)) * 0.45;
      const lag = (0.16 + rnd(i, 7) * 0.3) * (1 - closeIn);
      // frozen at the slam so the shockwave catches them where they stood
      const q = Math.min(shipP, 1) - lag;
      if (q < -0.3) continue;
      const pos = pathAt(q);
      pos.y +=
        (rnd(i, 8) - 0.5) * H * 0.24 * (1 - closeIn * 0.5) +
        Math.sin(t * 46 + i * 2.7) * H * 0.008;
      const r = minDim * (0.016 + rnd(i, 12) * 0.018);
      const spin = uiTime * (0.8 + rnd(i, 9) * 2) * (rnd(i, 11) < 0.5 ? -1 : 1);

      // when does the expanding shockwave reach this drone?
      let sinceDeath = -1;
      if (t >= HIT) {
        const dist = Math.hypot(pos.x - shockOrigin.x, pos.y - shockOrigin.y);
        const f = clamp01((dist - minDim * 0.05) / (maxR * 1.2 - minDim * 0.05));
        // inverse smoothstep: when the eased ring radius sweeps past `dist`
        const invT = 0.5 - Math.sin(Math.asin(1 - 2 * f) / 3);
        sinceDeath = t - (HIT + 0.3 * invT);
      }

      if (sinceDeath < 0) {
        this.drawIntroDrone(pos.x, pos.y, r, spin);
        continue;
      }

      // detonation flash as the ring passes
      const flashA = 1 - clamp01(sinceDeath / 0.05);
      if (flashA > 0) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        const g = ctx.createRadialGradient(pos.x, pos.y, 0, pos.x, pos.y, r * 3.2);
        g.addColorStop(0, `rgba(255, 250, 235, ${0.9 * flashA})`);
        g.addColorStop(0.5, `rgba(255, 180, 70, ${0.5 * flashA})`);
        g.addColorStop(1, "rgba(255, 180, 70, 0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, r * 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // shrapnel shards flying outward
      const shardLife = clamp01(sinceDeath / 0.11);
      if (shardLife < 1) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.lineCap = "round";
        for (let k = 0; k < 6; k++) {
          const ang = rnd(i, 20 + k) * Math.PI * 2;
          const d = minDim * (2 + rnd(i, 30 + k) * 3) * sinceDeath;
          const px = pos.x + Math.cos(ang) * d;
          const py = pos.y + Math.sin(ang) * d;
          const a = (1 - shardLife) * 0.8;
          ctx.strokeStyle =
            rnd(i, 40 + k) < 0.5 ? `rgba(255, 120, 90, ${a})` : `rgba(255, 210, 120, ${a})`;
          ctx.lineWidth = Math.max(1, r * 0.22 * (1 - shardLife));
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px + Math.cos(ang) * r * 0.9, py + Math.sin(ang) * r * 0.9);
          ctx.stroke();
        }
        ctx.restore();
      }

      // drifting embers that linger through the title beat
      const emberLife = clamp01(sinceDeath / 0.45);
      if (emberLife < 1 && sinceDeath > 0.03) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        for (let k = 0; k < 2; k++) {
          const ang = -Math.PI / 2 + (rnd(i, 50 + k) - 0.5) * 1.6;
          const drift = minDim * (0.12 + rnd(i, 60 + k) * 0.18) * sinceDeath;
          const ex = pos.x + Math.cos(ang) * drift + Math.sin(uiTime * 2 + i + k) * minDim * 0.004;
          const ey = pos.y + Math.sin(ang) * drift;
          const a = (1 - emberLife) * (0.4 + 0.25 * Math.sin(uiTime * 9 + i * 3 + k * 5));
          if (a <= 0) continue;
          ctx.fillStyle = `rgba(255, 200, 100, ${a})`;
          ctx.beginPath();
          ctx.arc(ex, ey, Math.max(1, r * 0.16), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // the shockwave ring itself
    if (t >= HIT && ringT < 1) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.strokeStyle = `rgba(255, 215, 0, ${0.7 * (1 - ringT)})`;
      ctx.lineWidth = 3 + (1 - ringT) * 9;
      ctx.shadowColor = "rgba(255, 200, 80, 0.9)";
      ctx.shadowBlur = 26;
      ctx.beginPath();
      ctx.arc(shockOrigin.x, shockOrigin.y, ringR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = `rgba(255, 250, 235, ${0.5 * (1 - ringT)})`;
      ctx.lineWidth = 1.5 + (1 - ringT) * 3;
      ctx.beginPath();
      ctx.arc(shockOrigin.x, shockOrigin.y, ringR * 0.9, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // ORION slams in letter by letter: overshooting scale, gold gradient,
    // a hot white core pass right at each letter's impact
    if (t >= HIT) {
      const titleSize = minDim * 0.17;
      const letters = ["O", "R", "I", "O", "N"];
      ctx.save();
      ctx.font = canvasFont(`bold ${titleSize}px`);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const spacing = titleSize * 0.24;
      const widths = letters.map((ch) => ctx.measureText(ch).width);
      const total = widths.reduce((a, b) => a + b, 0) + spacing * (letters.length - 1);
      const ty = cy - minDim * 0.02;
      // local-space gradient, painted inside each letter's translate
      const grad = ctx.createLinearGradient(0, -titleSize * 0.5, 0, titleSize * 0.5);
      grad.addColorStop(0, PALETTE.goldPale);
      grad.addColorStop(0.55, PALETTE.gold);
      grad.addColorStop(1, PALETTE.goldDark);
      let lx = cx - total / 2;
      for (let i = 0; i < letters.length; i++) {
        const slam = clamp01((t - HIT - i * 0.014) / 0.09);
        const letterX = lx + widths[i] / 2;
        lx += widths[i] + spacing;
        if (slam <= 0) continue;
        const ease = 1 - (1 - slam) ** 3;
        ctx.save();
        ctx.translate(letterX, ty);
        ctx.scale(lerp(2.4, 1, ease), lerp(2.4, 1, ease));
        ctx.globalAlpha = ease * (1 - fadeOut);
        ctx.shadowColor = "rgba(255, 200, 60, 0.85)";
        ctx.shadowBlur = 34 + Math.sin(uiTime * 3.2) * 8;
        ctx.fillStyle = grad;
        ctx.fillText(letters[i], 0, 0);
        ctx.shadowBlur = 0;
        ctx.fillStyle = `rgba(255, 250, 235, ${(1 - slam) * 0.9})`;
        ctx.fillText(letters[i], 0, 0);
        ctx.restore();
      }
      ctx.restore();

      // tagline fades in after the slam settles
      const tagA = clamp01((t - HIT - 0.22) / 0.15);
      if (tagA > 0) {
        ctx.save();
        ctx.globalAlpha = tagA * (1 - fadeOut);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = canvasFont(`${minDim * 0.032}px`);
        ctx.fillStyle = "rgb(228, 60, 84)";
        ctx.shadowColor = "rgba(196, 30, 58, 0.7)";
        ctx.shadowBlur = 14;
        ctx.fillText("S U R V I V E   T H E   S W A R M", cx, cy + minDim * 0.11);
        ctx.restore();
      }
    }

    // white impact flash at the slam
    const flash = t >= HIT ? clamp01(1 - (t - HIT) / 0.1) : 0;
    if (flash > 0) {
      ctx.fillStyle = `rgba(255, 250, 235, ${flash * flash * 0.9})`;
      ctx.fillRect(-sx, -sy, W, H);
    }

    ctx.restore(); // end of shaken space

    // vignette over everything for the filmic look
    const vg = ctx.createRadialGradient(cx, cy, maxR * 0.45, cx, cy, maxR * 1.05);
    vg.addColorStop(0, "rgba(0, 0, 0, 0)");
    vg.addColorStop(1, "rgba(0, 0, 0, 0.45)");
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);

    // letterbox bars: slide in at the start, retract during the hand-over
    const barH = H * 0.075 * clamp01(t / 0.06) * (1 - fadeOut);
    if (barH > 0) {
      ctx.fillStyle = "rgb(0, 0, 0)";
      ctx.fillRect(0, 0, W, barH);
      ctx.fillRect(0, H - barH, W, barH);
    }

    // skip hint, resting in the bottom letterbox bar
    const hintA = clamp01((t - 0.2) / 0.08) * (1 - fadeOut);
    if (hintA > 0) {
      ctx.save();
      ctx.globalAlpha = hintA * (0.45 + 0.15 * Math.sin(uiTime * 2.4));
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = canvasFont(`${Math.max(11, minDim * 0.016)}px`);
      ctx.fillStyle = PALETTE.goldPale;
      ctx.fillText("tap or press any key to skip", cx, H - Math.max(barH / 2, minDim * 0.03));
      ctx.restore();
    }

    ctx.restore();
  }

  /** The hero ship at screen scale — same silhouette as the in-game dart. */
  private drawIntroShip(
    x: number,
    y: number,
    angle: number,
    size: number,
    flame: number,
    uiTime: number,
  ): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(size, size);

    // engine flame (hotter and longer during the dash)
    if (flame > 0) {
      const flicker = 0.8 + 0.2 * Math.sin(uiTime * 40);
      const flameLen = 0.55 * flicker * flame;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const fg = ctx.createLinearGradient(-0.35, 0, -0.35 - flameLen, 0);
      fg.addColorStop(0, flame > 1.2 ? "#ffe9b0" : "#ffb347");
      fg.addColorStop(1, "rgba(196,30,58,0)");
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.moveTo(-0.32, 0.14);
      ctx.lineTo(-0.32 - flameLen, 0);
      ctx.lineTo(-0.32, -0.14);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // hull: the same sleek gold dart with red canopy as drawShip
    ctx.lineJoin = "round";
    ctx.lineWidth = 0.06;
    const hull = ctx.createLinearGradient(-0.4, 0, 0.55, 0);
    hull.addColorStop(0, PALETTE.goldDark);
    hull.addColorStop(0.6, PALETTE.gold);
    hull.addColorStop(1, PALETTE.goldPale);
    ctx.fillStyle = hull;
    ctx.strokeStyle = PALETTE.goldPale;
    ctx.beginPath();
    ctx.moveTo(0.55, 0);
    ctx.lineTo(-0.3, 0.32);
    ctx.lineTo(-0.18, 0);
    ctx.lineTo(-0.3, -0.32);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = PALETTE.red;
    ctx.beginPath();
    ctx.ellipse(0.14, 0, 0.13, 0.07, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  /** A pursuing drone at screen scale — same hex shell as the in-game swarm. */
  private drawIntroDrone(x: number, y: number, r: number, spin: number): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(spin);
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    const dg = ctx.createRadialGradient(0, 0, r * 0.2, 0, 0, r);
    dg.addColorStop(0, PALETTE.redBright);
    dg.addColorStop(1, PALETTE.redDark);
    ctx.fillStyle = dg;
    ctx.fill();
    ctx.strokeStyle = "#3d0810";
    ctx.lineWidth = Math.max(1, r * 0.18);
    ctx.stroke();
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = "#ff8866";
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /** Arrival flash: the warp's white-out fading to reveal gameplay. */
  private drawFlashFx(t: number): void {
    const { ctx } = this;
    const a = clamp01(1 - t);
    ctx.fillStyle = `rgba(255, 250, 235, ${a * a})`;
    ctx.fillRect(0, 0, this.cssW, this.cssH);
  }

  /**
   * Death veil: the field darkens and a slow crimson tide rises from the
   * bottom of the screen while the wreckage drifts.
   */
  private drawDeathFx(t: number, uiTime: number): void {
    const { ctx } = this;
    const ease = t * t * (3 - 2 * t);

    // darken the world
    ctx.fillStyle = `rgba(2, 2, 8, ${ease * 0.6})`;
    ctx.fillRect(0, 0, this.cssW, this.cssH);

    // rising red tide with a slow heartbeat pulse
    const pulse = 0.85 + 0.15 * Math.sin(uiTime * 2.4);
    const rise = ease * pulse;
    const tide = ctx.createLinearGradient(0, this.cssH, 0, this.cssH * (1 - rise * 1.15));
    tide.addColorStop(0, `rgba(140, 10, 30, ${0.55 * ease})`);
    tide.addColorStop(0.5, `rgba(196, 30, 58, ${0.28 * ease})`);
    tide.addColorStop(1, "rgba(196, 30, 58, 0)");
    ctx.fillStyle = tide;
    ctx.fillRect(0, 0, this.cssW, this.cssH);

    // blood-red vignette closing in from the corners
    const vig = ctx.createRadialGradient(
      this.cssW / 2,
      this.cssH / 2,
      Math.min(this.cssW, this.cssH) * (0.55 - ease * 0.15),
      this.cssW / 2,
      this.cssH / 2,
      Math.max(this.cssW, this.cssH) * 0.8,
    );
    vig.addColorStop(0, "rgba(60, 4, 12, 0)");
    vig.addColorStop(1, `rgba(60, 4, 12, ${0.75 * ease})`);
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, this.cssW, this.cssH);
  }

  // --- world drawing ---

  private drawStars(time: number): void {
    const { ctx } = this;
    for (const s of this.stars) {
      const tw = 0.6 + 0.4 * Math.sin(time * 1.4 + s.phase);
      ctx.globalAlpha = s.brightness * tw;
      ctx.fillStyle = PALETTE.white;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  private drawShip(world: World, opts: RenderOpts): void {
    const { ctx } = this;
    const s = world.ship;
    const x = lerp(s.prevX, s.x, opts.alpha);
    const y = lerp(s.prevY, s.y, opts.alpha);
    const angle = lerpAngleShort(s.prevAngle, s.angle, opts.alpha);

    // multiplier heat: ease-out so x5+ photographs; no vignette
    const heat = clamp01((world.multiplier - 1) / (SCORING.multiplierMax - 1));
    const heatVis = 1 - (1 - heat) * (1 - heat);
    if (heat > 0.02) {
      const r = 0.62 + heatVis * 0.95;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = heatVis * (0.58 + 0.16 * Math.sin(opts.uiTime * 6));
      const mg = ctx.createRadialGradient(x, y, 0.12, x, y, r);
      mg.addColorStop(0, PALETTE.goldPale);
      mg.addColorStop(0.45, "rgba(255,215,0,0.5)");
      mg.addColorStop(1, "rgba(255,215,0,0)");
      ctx.fillStyle = mg;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    if ((s.shieldIFrames ?? 0) > 0 && Math.floor(opts.uiTime * 24) % 2 === 0) {
      ctx.globalAlpha = 0.42;
    }
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(SHIP.visualScale, SHIP.visualScale);

    // engine plume: length follows speed (coasting included), not only thrust
    const dashing = world.powers.afterburnerDash > 0;
    const speedNorm = clamp01(Math.hypot(s.vx, s.vy) / 8);
    const plume = Math.max(s.thrusting, speedNorm, dashing ? 1 : 0);
    if (plume > 0.04) {
      const flicker = 0.8 + 0.2 * Math.sin(opts.uiTime * 40);
      const flameLen = (dashing ? 1.1 : 0.28 + 0.42 * plume) * flicker;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const fg = ctx.createLinearGradient(-0.35, 0, -0.35 - flameLen, 0);
      fg.addColorStop(0, dashing ? "#ffe9b0" : "#ffb347");
      fg.addColorStop(1, "rgba(196,30,58,0)");
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.moveTo(-0.32, 0.16);
      ctx.lineTo(-0.32 - flameLen, 0);
      ctx.lineTo(-0.32, -0.16);
      ctx.closePath();
      ctx.fill();
      const coreLen = flameLen * 0.55;
      const cg = ctx.createLinearGradient(-0.35, 0, -0.35 - coreLen, 0);
      cg.addColorStop(0, dashing ? "#fff6d0" : "#ffe0a0");
      cg.addColorStop(1, "rgba(255,180,60,0)");
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.moveTo(-0.32, 0.07);
      ctx.lineTo(-0.32 - coreLen, 0);
      ctx.lineTo(-0.32, -0.07);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // dark contrast collar under the hull when x5+ / HOT / Starshell stack so
    // additive golden glows never wash the dart silhouette into a yellow blob
    if (world.multiplier >= 5 || world.overdrive.hot || world.powers.starshellTimer > 0) {
      ctx.save();
      ctx.lineJoin = "round";
      ctx.strokeStyle = "rgba(10, 10, 18, 0.88)";
      ctx.lineWidth = 0.16;
      ctx.beginPath();
      ctx.moveTo(0.55, 0);
      ctx.lineTo(-0.3, 0.32);
      ctx.lineTo(-0.18, 0);
      ctx.lineTo(-0.3, -0.32);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }

    // hull: 2-facet metallic gold dart (#ffee88 highlight wing / #cc8800 shadow wing)
    ctx.lineJoin = "round";
    const hiWing = ctx.createLinearGradient(-0.3, 0.32, 0.55, 0);
    hiWing.addColorStop(0, PALETTE.gold);
    hiWing.addColorStop(1, PALETTE.goldPale);
    ctx.fillStyle = hiWing;
    ctx.beginPath();
    ctx.moveTo(0.55, 0);
    ctx.lineTo(-0.3, 0.32);
    ctx.lineTo(-0.18, 0);
    ctx.closePath();
    ctx.fill();

    const loWing = ctx.createLinearGradient(-0.3, -0.32, 0.55, 0);
    loWing.addColorStop(0, PALETTE.goldDark);
    loWing.addColorStop(0.75, PALETTE.gold);
    loWing.addColorStop(1, PALETTE.gold);
    ctx.fillStyle = loWing;
    ctx.beginPath();
    ctx.moveTo(0.55, 0);
    ctx.lineTo(-0.18, 0);
    ctx.lineTo(-0.3, -0.32);
    ctx.closePath();
    ctx.fill();

    // center spine ridge + crisp Flare rim
    ctx.strokeStyle = PALETTE.goldPale;
    ctx.lineWidth = 0.025;
    ctx.globalAlpha = 0.65;
    ctx.beginPath();
    ctx.moveTo(-0.18, 0);
    ctx.lineTo(0.55, 0);
    ctx.stroke();
    ctx.globalAlpha = 1;

    ctx.lineWidth = 0.055;
    ctx.strokeStyle = PALETTE.goldPale;
    ctx.beginPath();
    ctx.moveTo(0.55, 0);
    ctx.lineTo(-0.3, 0.32);
    ctx.lineTo(-0.18, 0);
    ctx.lineTo(-0.3, -0.32);
    ctx.closePath();
    ctx.stroke();

    // red canopy accent
    ctx.fillStyle = PALETTE.red;
    ctx.beginPath();
    ctx.ellipse(0.14, 0, 0.13, 0.07, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // OVERDRIVE hull ring + HOT glow (no-op while ui.overdriveFx is off)
    overdriveFx.drawShipOverlay(ctx, world, opts, x, y, this.field.scale);

    // ion charge: aimed cone in world space so you can steer the shove
    if (world.powers.ionTimer > 0) {
      this.drawIonChargeCone(x, y, angle, world.powers.ionTimer, opts.uiTime, ionConeRadius(world));
    }

    // thunder charge: aimed ray in world space so you can steer the bolt
    if (world.powers.thunderTimer > 0) {
      this.drawThunderChargeAim(x, y, angle, world.powers.thunderTimer, opts.uiTime, thunderRayWidth(world));
    }

    // afterburner charge: swelling orange glow before the dash fires
    if (world.powers.afterburnerCharge > 0) {
      const progress = 1 - world.powers.afterburnerCharge / POWERS.afterburner.chargeTime;
      const r = 0.4 + progress * 0.6;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = 0.35 + 0.25 * Math.sin(opts.uiTime * 30);
      const ag = ctx.createRadialGradient(x, y, 0.1, x, y, r);
      ag.addColorStop(0, "#ffd9a0");
      ag.addColorStop(1, "rgba(255,102,51,0)");
      ctx.fillStyle = ag;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // afterburner arrival grace: flickering ember aura that fades with the window
    if (world.powers.afterburnerGrace > 0 && world.powers.afterburnerDash <= 0) {
      const fade = clamp01(
        world.powers.afterburnerGrace / POWERS.afterburner.arrivalInvulnTime,
      );
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = fade * (0.4 + 0.25 * Math.sin(opts.uiTime * 24));
      const gg = ctx.createRadialGradient(x, y, 0.15, x, y, 1.35);
      gg.addColorStop(0, "rgba(255,217,160,0.55)");
      gg.addColorStop(0.55, "rgba(255,102,51,0.55)");
      gg.addColorStop(1, "rgba(255,102,51,0)");
      ctx.fillStyle = gg;
      ctx.beginPath();
      ctx.arc(x, y, 1.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = PALETTE.afterburner;
      ctx.lineWidth = 0.04;
      ctx.stroke();
      ctx.restore();
    }

    // shield bubble: steady (it persists until it absorbs a hit)
    if (world.powers.shieldActive) {
      const alpha = 0.3 + 0.08 * Math.sin(opts.uiTime * 2.5);
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = alpha;
      const sg = ctx.createRadialGradient(x, y, 0.25, x, y, 0.7);
      sg.addColorStop(0, "rgba(102,204,255,0)");
      sg.addColorStop(0.8, "rgba(102,204,255,0.35)");
      sg.addColorStop(1, PALETTE.shield);
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.arc(x, y, 0.7, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = PALETTE.shield;
      ctx.lineWidth = 0.05;
      ctx.stroke();
      ctx.restore();
    }

    // vortex shimmer: while a singularity is open the ship is untouchable
    if (world.powers.vortices.length > 0) {
      const alpha = 0.22 + 0.1 * Math.sin(opts.uiTime * 6);
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = alpha;
      const vg = ctx.createRadialGradient(x, y, 0.2, x, y, 0.65);
      vg.addColorStop(0, "rgba(155,102,255,0)");
      vg.addColorStop(0.8, "rgba(155,102,255,0.3)");
      vg.addColorStop(1, PALETTE.vortex);
      ctx.fillStyle = vg;
      ctx.beginPath();
      ctx.arc(x, y, 0.65, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = PALETTE.vortex;
      ctx.lineWidth = 0.04;
      ctx.setLineDash([0.12, 0.14]);
      ctx.lineDashOffset = -opts.uiTime * 1.5;
      ctx.stroke();
      ctx.restore();
    }

    // starshell: golden ram-kill shell with rotating star points
    if (world.powers.starshellTimer > 0) {
      const remaining = world.powers.starshellTimer;
      let alpha = 0.5;
      if (remaining <= POWERS.starshell.flickerLastSeconds) {
        alpha = lerp(0.25, 0.75, pingPong(opts.uiTime * 5));
      }
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = alpha;
      const shellR = 0.8;
      const gg = ctx.createRadialGradient(x, y, 0.25, x, y, shellR);
      gg.addColorStop(0, "rgba(255,210,77,0)");
      gg.addColorStop(0.75, "rgba(255,210,77,0.4)");
      gg.addColorStop(1, PALETTE.starshell);
      ctx.fillStyle = gg;
      ctx.beginPath();
      ctx.arc(x, y, shellR, 0, Math.PI * 2);
      ctx.fill();
      // spiked rim so it reads as "touching this kills THEM"
      ctx.strokeStyle = PALETTE.starshell;
      ctx.lineWidth = 0.06;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = opts.uiTime * 1.8 + (Math.PI / 4) * i;
        ctx.moveTo(x + Math.cos(a) * shellR * 0.92, y + Math.sin(a) * shellR * 0.92);
        ctx.lineTo(x + Math.cos(a) * shellR * 1.18, y + Math.sin(a) * shellR * 1.18);
      }
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, shellR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // autocannon: silvery turret ring with a barrel tracking the last target
    if (world.powers.autocannonTimer > 0) {
      const aim = world.powers.autocannonAngle;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = 0.7;
      ctx.strokeStyle = PALETTE.autocannon;
      ctx.lineWidth = 0.05;
      ctx.beginPath();
      ctx.arc(x, y, 0.42, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 0.09;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(aim) * 0.42, y + Math.sin(aim) * 0.42);
      ctx.lineTo(x + Math.cos(aim) * 0.72, y + Math.sin(aim) * 0.72);
      ctx.stroke();
      ctx.restore();
    }

    // pulse shot charge glow at the nose
    if (world.powers.pulseTimer > 0) {
      const progress = 1 - world.powers.pulseTimer / POWERS.pulse.chargeTime;
      const r = 0.1 + progress * 0.4;
      const nx = x + Math.cos(angle) * POWERS.pulse.spawnOffset;
      const ny = y + Math.sin(angle) * POWERS.pulse.spawnOffset;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const pg = ctx.createRadialGradient(nx, ny, 0, nx, ny, r);
      pg.addColorStop(0, "#fff2cc");
      pg.addColorStop(1, "rgba(255,170,51,0)");
      ctx.fillStyle = pg;
      ctx.beginPath();
      ctx.arc(nx, ny, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  /** Charge preview: full-size cone that tracks facing so the shove can be aimed. */
  private drawIonChargeCone(
    x: number,
    y: number,
    angle: number,
    timer: number,
    uiTime: number,
    radius: number,
  ): void {
    const { ctx } = this;
    const progress = 1 - timer / POWERS.ion.chargeTime;
    const half = Math.acos(POWERS.ion.coneDot);
    const a0 = angle - half;
    const a1 = angle + half;
    const pulse = 0.55 + 0.45 * Math.sin(uiTime * 14);
    const alpha = (0.18 + 0.28 * progress) * pulse;

    ctx.save();
    ctx.globalCompositeOperation = "lighter";

    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.arc(x, y, radius, a0, a1);
    ctx.closePath();
    ctx.fillStyle = `rgba(102, 221, 255, ${alpha})`;
    ctx.fill();

    ctx.strokeStyle = PALETTE.ion;
    ctx.globalAlpha = 0.35 + 0.5 * progress;
    ctx.lineWidth = 0.06;
    ctx.stroke();

    // slam axis: the line slammed drones will fly
    const fx = Math.cos(angle);
    const fy = Math.sin(angle);
    ctx.lineWidth = 0.08;
    ctx.globalAlpha = 0.45 + 0.5 * progress;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + fx * radius, y + fy * radius);
    ctx.stroke();

    const nose = Math.max(POWERS.ion.ramRadius, 0.35 + progress * 0.55);
    const ng = ctx.createRadialGradient(x, y, 0, x, y, nose);
    ng.addColorStop(0, "#e8fbff");
    ng.addColorStop(1, "rgba(102,221,255,0)");
    ctx.globalAlpha = 1;
    ctx.fillStyle = ng;
    ctx.beginPath();
    ctx.arc(x, y, nose, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  /** Charge preview: the full ray tracks facing so the bolt can be aimed. */
  private drawThunderChargeAim(
    x: number,
    y: number,
    angle: number,
    timer: number,
    uiTime: number,
    width: number,
  ): void {
    const { ctx } = this;
    const progress = 1 - timer / POWERS.thunder.chargeTime;
    const amp = mutatorPowerAmpScale();
    const len = POWERS.thunder.length * amp;
    const fx = Math.cos(angle);
    const fy = Math.sin(angle);
    const x2 = x + fx * len;
    const y2 = y + fy * len;
    const pulse = 0.55 + 0.45 * Math.sin(uiTime * 16);
    const alpha = (0.18 + 0.42 * progress) * pulse;

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    ctx.strokeStyle = PALETTE.thunder;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = width * (0.55 + 0.7 * progress);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    ctx.strokeStyle = PALETTE.white;
    ctx.globalAlpha = alpha * 0.7;
    ctx.lineWidth = width * 0.35;
    ctx.stroke();

    const nose = Math.max(POWERS.thunder.ramRadius, 0.32 + progress * 0.5);
    const ng = ctx.createRadialGradient(x, y, 0, x, y, nose);
    ng.addColorStop(0, "#e8fbff");
    ng.addColorStop(1, "rgba(140,240,255,0)");
    ctx.globalAlpha = 1;
    ctx.fillStyle = ng;
    ctx.beginPath();
    ctx.arc(x, y, nose, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  /** SOLAR WIND: gold current marks. Rim chevrons sit on the downwind edge
   * and field ticks drift with the heading. During the pre-flip warning the
   * incoming heading pulses in and the current one fades. */
  private drawWindCurrent(world: World, uiTime: number): void {
    if (world.phase !== "playing") return;
    const wind = mutatorWindVector(world.time);
    if (!wind) return;
    const warning = mutatorWindShiftWarning(world.time);
    const currentAngle = Math.atan2(wind.y, wind.x);
    const pulse = warning ? 0.62 + 0.38 * Math.sin(uiTime * 11) : 1;
    this.drawWindMarks(world, currentAngle, warning ? 0.28 * pulse : 0.32, uiTime, false);
    if (warning) {
      this.drawWindMarks(world, warning.incomingAngle, 0.58 * pulse, uiTime, true);
    }
  }

  private drawWindMarks(
    world: World,
    angle: number,
    alpha: number,
    uiTime: number,
    incoming: boolean,
  ): void {
    const { ctx } = this;
    const hw = world.viewW / 2;
    const hh = world.viewH / 2;
    const ux = Math.cos(angle);
    const uy = Math.sin(angle);
    const color = incoming ? PALETTE.goldPale : PALETTE.bronze;

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;

    const drift = (uiTime * 1.4) % 1;
    const cols = 4;
    const rows = 3;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const gx = ((i + 0.5) / cols - 0.5) * (hw * 2 - 1.6);
        const gy = ((j + 0.5) / rows - 0.5) * (hh * 2 - 1.6);
        const x = gx + ux * drift * 1.2;
        const y = gy + uy * drift * 1.2;
        if (Math.abs(x) > hw - 0.35 || Math.abs(y) > hh - 0.35) continue;
        this.drawWindChevron(x, y, angle, incoming ? 0.16 : 0.13);
      }
    }

    const inset = 0.4;
    const count = 7;
    if (uy > 0.22) {
      for (let i = 0; i < count; i++) {
        this.drawWindChevron(((i + 0.5) / count - 0.5) * (hw * 2 - 1.1), hh - inset, angle, 0.2);
      }
    }
    if (uy < -0.22) {
      for (let i = 0; i < count; i++) {
        this.drawWindChevron(((i + 0.5) / count - 0.5) * (hw * 2 - 1.1), -hh + inset, angle, 0.2);
      }
    }
    if (ux > 0.22) {
      for (let i = 0; i < count; i++) {
        this.drawWindChevron(hw - inset, ((i + 0.5) / count - 0.5) * (hh * 2 - 1.1), angle, 0.2);
      }
    }
    if (ux < -0.22) {
      for (let i = 0; i < count; i++) {
        this.drawWindChevron(-hw + inset, ((i + 0.5) / count - 0.5) * (hh * 2 - 1.1), angle, 0.2);
      }
    }

    ctx.restore();
  }

  private drawWindChevron(x: number, y: number, angle: number, size: number): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(size, 0);
    ctx.lineTo(-size * 0.45, size * 0.55);
    ctx.lineTo(-size * 0.45, -size * 0.55);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  /** Alarm chevrons at the screen edge pointing at approaching off-screen drones. */
  private drawOffscreenThreats(world: World, time: number, radar = false): void {
    if (world.phase !== "playing") return;
    if (radar) {
      this.drawEdgeRadar(world, time);
      return;
    }
    const { ctx } = this;
    const hw = this.viewW / 2;
    const hh = this.viewH / 2;
    const inset = 0.35;
    const pulse = 0.72 + 0.28 * Math.sin(time * 8);
    const warnR = 8;
    const ship = world.ship;

    for (const d of world.drones) {
      if (!d.alive) continue;
      if (Math.abs(d.x) <= hw && Math.abs(d.y) <= hh) continue; // on-screen

      const x = Math.max(-hw + inset, Math.min(hw - inset, d.x));
      const y = Math.max(-hh + inset, Math.min(hh - inset, d.y));
      const dx = d.x - x;
      const dy = d.y - y;
      const sq = dx * dx + dy * dy;
      if (sq > warnR * warnR) continue; // only warn about nearby threats
      const dist = Math.sqrt(sq);

      const onLeft = d.x < -hw;
      const onRight = d.x > hw;
      const onBottom = d.y < -hh;
      const onTop = d.y > hh;
      const cornered =
        (onLeft && ship.x <= -hw + 2) ||
        (onRight && ship.x >= hw - 2) ||
        (onBottom && ship.y <= -hh + 2) ||
        (onTop && ship.y >= hh - 2);
      const sizeMul = cornered ? 1.4 : 1;
      const alphaMul = cornered ? 1.5 : 1;

      const angle = Math.atan2(dy, dx);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.globalAlpha = Math.min(1, 0.75 * (1 - dist / warnR) * pulse * alphaMul);
      ctx.fillStyle = PALETTE.redBright;
      ctx.beginPath();
      ctx.moveTo(0.352 * sizeMul, 0);
      ctx.lineTo(-0.128 * sizeMul, 0.224 * sizeMul);
      ctx.lineTo(-0.128 * sizeMul, -0.224 * sizeMul);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  /**
   * ui.hud.edgeRadar: chevrons scale with time to the visible edge (closing
   * speed from the drone velocity), formation members draw wider, nearest
   * EDGE_RADAR_MAX only. Scratch arrays are reused so a swarm does not allocate.
   */
  private radarDist: number[] = [];
  private radarIdx: number[] = [];
  private drawEdgeRadar(world: World, time: number): void {
    const { ctx } = this;
    const hw = this.viewW / 2;
    const hh = this.viewH / 2;
    const inset = 0.35;
    const warnR = 8;
    const ship = world.ship;
    const drones = world.drones;
    const dist = this.radarDist;
    const idx = this.radarIdx;
    dist.length = 0;
    idx.length = 0;
    for (let i = 0; i < drones.length; i++) {
      const d = drones[i];
      if (!d.alive) continue;
      if (Math.abs(d.x) <= hw && Math.abs(d.y) <= hh) continue;
      const x = Math.max(-hw + inset, Math.min(hw - inset, d.x));
      const y = Math.max(-hh + inset, Math.min(hh - inset, d.y));
      const sq = (d.x - x) * (d.x - x) + (d.y - y) * (d.y - y);
      if (sq > warnR * warnR) continue;
      // insertion by distance, capped at EDGE_RADAR_MAX
      let k = idx.length;
      while (k > 0 && dist[k - 1] > sq) k--;
      if (k >= feel.EDGE_RADAR_MAX) continue;
      dist.splice(k, 0, sq);
      idx.splice(k, 0, i);
      if (idx.length > feel.EDGE_RADAR_MAX) {
        dist.length = feel.EDGE_RADAR_MAX;
        idx.length = feel.EDGE_RADAR_MAX;
      }
    }
    const pulse = 0.85 + 0.15 * Math.sin(time * 8);
    for (let n = 0; n < idx.length; n++) {
      const d = drones[idx[n]];
      const x = Math.max(-hw + inset, Math.min(hw - inset, d.x));
      const y = Math.max(-hh + inset, Math.min(hh - inset, d.y));
      const dx = d.x - x;
      const dy = d.y - y;
      const edgeDist = Math.sqrt(dx * dx + dy * dy);
      const speed = d.frozen > 0 ? 0 : Math.hypot(d.vx, d.vy);
      // closing speed along the line to the edge point
      const closing = edgeDist > 1e-6 ? Math.max(0, -(d.vx * dx + d.vy * dy) / edgeDist) : speed;
      const c = feel.radarChevron(edgeDist, closing);
      const cornered =
        (d.x < -hw && ship.x <= -hw + 2) ||
        (d.x > hw && ship.x >= hw - 2) ||
        (d.y < -hh && ship.y <= -hh + 2) ||
        (d.y > hh && ship.y >= hh - 2);
      const sizeMul = c.size * (cornered ? 1.25 : 1);
      const wide = d.scriptMode ? 1.7 : 1; // formation members read as a wider front
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.atan2(dy, dx));
      ctx.globalAlpha = Math.min(1, c.alpha * pulse * (cornered ? 1.2 : 1));
      ctx.fillStyle = PALETTE.redBright;
      ctx.beginPath();
      ctx.moveTo(0.352 * sizeMul, 0);
      ctx.lineTo(-0.128 * sizeMul, 0.224 * sizeMul * wide);
      ctx.lineTo(-0.128 * sizeMul, -0.224 * sizeMul * wide);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  /** Red warning glows where drones are about to materialize. */
  private drawSpawnTelegraphs(world: World, time: number): void {
    if (world.spawnTelegraphs.length === 0) return;
    const { ctx } = this;
    const blackoutMul = blackoutTelegraphMul(world);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const t of world.spawnTelegraphs) {
      const progress = 1 - t.timer / t.duration; // 0 -> 1 as the pop nears
      const pulse = 0.75 + 0.25 * Math.sin(time * 18 + t.x * 3);

      // swelling core glow
      const r = 0.25 + progress * 0.45;
      ctx.globalAlpha = (0.25 + progress * 0.6) * pulse * blackoutMul;
      const g = ctx.createRadialGradient(t.x, t.y, 0, t.x, t.y, r);
      g.addColorStop(0, "#ff8a7a");
      g.addColorStop(0.5, PALETTE.redBright);
      g.addColorStop(1, "rgba(196,30,58,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(t.x, t.y, r, 0, Math.PI * 2);
      ctx.fill();

      // collapsing ring: reads as a countdown
      ctx.globalAlpha = (0.55 * progress + 0.1) * blackoutMul;
      ctx.strokeStyle = PALETTE.redBright;
      ctx.lineWidth = 0.045;
      ctx.beginPath();
      ctx.arc(t.x, t.y, 0.28 + (1 - progress) * 0.55, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** STARFALL only: ground reticle warning where a meteor is about to land. */
  private drawMeteorTelegraphs(world: World, time: number): void {
    if (world.meteorTelegraphs.length === 0) return;
    const { ctx } = this;
    const blackoutMul = blackoutTelegraphMul(world);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const t of world.meteorTelegraphs) {
      const progress = clamp01(1 - t.timer / t.duration); // 0 -> 1 as impact nears
      const pulse = 0.7 + 0.3 * Math.sin(time * 10 + t.x * 2.5);

      // converging ring: starts wide, contracts down onto the lethal blast radius
      const outerR = t.radius * (1.8 - 0.8 * progress);
      ctx.globalAlpha = (0.35 + 0.45 * progress) * pulse * blackoutMul;
      ctx.strokeStyle = PALETTE.redBright;
      ctx.lineWidth = 0.05;
      ctx.beginPath();
      ctx.arc(t.x, t.y, outerR, 0, Math.PI * 2);
      ctx.stroke();

      // ground footprint: crimson warning glow that brightens as impact nears
      ctx.globalAlpha = (0.12 + 0.28 * progress) * blackoutMul;
      const g = ctx.createRadialGradient(t.x, t.y, 0, t.x, t.y, t.radius);
      g.addColorStop(0, PALETTE.redBright);
      g.addColorStop(0.55, PALETTE.red);
      g.addColorStop(1, "rgba(196,30,58,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(t.x, t.y, t.radius, 0, Math.PI * 2);
      ctx.fill();

      // targeting-lock crosshair ticks: slow spin, freezes just before impact
      ctx.globalAlpha = (0.6 + 0.4 * progress) * blackoutMul;
      ctx.strokeStyle = PALETTE.redBright;
      ctx.lineWidth = 0.045;
      const spin = progress < 0.92 ? time * 1.4 : 0;
      for (let i = 0; i < 4; i++) {
        const a = spin + (Math.PI / 2) * i;
        const inner = t.radius * 0.55;
        const outer = t.radius * 0.85;
        ctx.beginPath();
        ctx.moveTo(t.x + Math.cos(a) * inner, t.y + Math.sin(a) * inner);
        ctx.lineTo(t.x + Math.cos(a) * outer, t.y + Math.sin(a) * outer);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /**
   * Round 5 creature days: a brief warning at the anchor of a scripted
   * assembly counting down to materialize (short flash for hunter/lance/
   * wheel, which are already telegraphed by their inbound motion; a longer
   * strobe for the bomb, which has none).
   */
  private drawCreatureTelegraphs(world: World, time: number): void {
    if (world.creatureSpawnQueue.length === 0) return;
    const { ctx } = this;
    const blackoutMul = blackoutTelegraphMul(world);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const q of world.creatureSpawnQueue) {
      // A staggered event queues every structure up front, so items still
      // waiting out their stagger have timer > duration and are not telegraphed
      // yet (2026-08-12 de-clumping pass: without this, spreading a burst over
      // ~3s would litter the edges with warning rings seconds ahead of the
      // arrivals and give the whole event away).
      if (q.timer > q.duration) continue;
      const progress = clamp01(1 - q.timer / q.duration);
      const pulse = 0.6 + 0.4 * Math.sin(time * 14 + q.x * 3);
      const r = 0.7 + Math.sqrt(q.count) * 0.35;

      ctx.globalAlpha = (0.25 + 0.5 * progress) * pulse * blackoutMul;
      ctx.strokeStyle = PALETTE.redBright;
      ctx.lineWidth = 0.05;
      ctx.beginPath();
      ctx.arc(q.x, q.y, r * (1.4 - 0.4 * progress), 0, Math.PI * 2);
      ctx.stroke();

      ctx.globalAlpha = (0.1 + 0.22 * progress) * blackoutMul;
      const g = ctx.createRadialGradient(q.x, q.y, 0, q.x, q.y, r);
      g.addColorStop(0, "#ffd8dd");
      g.addColorStop(0.5, PALETTE.redBright);
      g.addColorStop(1, "rgba(255,68,85,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(q.x, q.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /**
   * Trails. First the equipped ladder trail (cosmetic wake behind the ship,
   * `opts.cosmetics.trail`; none for the default Hull Gold), then the burning
   * afterburner trail: lethal embers that fade out (today's look, unchanged).
   */
  private drawTrail(world: World, opts: RenderOpts): void {
    const time = opts.uiTime;
    this.drawShipWake(world, opts);
    if (world.powers.trail.length === 0) return;
    const { ctx } = this;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const t of world.powers.trail) {
      const life = 1 - t.age / POWERS.afterburner.trailLifetime;
      const flicker = 0.8 + 0.2 * Math.sin(time * 25 + t.x * 7 + t.y * 5);
      const r = POWERS.afterburner.trailKillRadius * (0.6 + 0.4 * life) * flicker;
      ctx.globalAlpha = life * 0.8;
      const g = ctx.createRadialGradient(t.x, t.y, 0, t.x, t.y, r);
      g.addColorStop(0, "#ffe9b0");
      g.addColorStop(0.4, PALETTE.afterburner);
      g.addColorStop(1, "rgba(196,30,58,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(t.x, t.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /** Wake of the equipped ladder trail (or default Golden Flight Ribbon). Render-side history only; never touches the sim. */
  private readonly shipWake = new ShipWake();
  private readonly wakeLeftX = new Float32Array(ShipWake.MAX);
  private readonly wakeLeftY = new Float32Array(ShipWake.MAX);
  private readonly wakeRightX = new Float32Array(ShipWake.MAX);
  private readonly wakeRightY = new Float32Array(ShipWake.MAX);

  /** Single smooth tapered quad-strip polygon for ribbon trails (zero butt-cap cracks). */
  private drawRibbonQuadStrip(
    wake: ShipWake,
    n: number,
    now: number,
    life: number,
    halfMaxW: number,
    color: string,
    headAlpha: number,
    midAlpha: number,
  ): void {
    const { ctx, wakeLeftX, wakeLeftY, wakeRightX, wakeRightY } = this;
    for (let i = 0; i < n; i++) {
      const p = wake.at(i);
      const prev = i > 0 ? wake.at(i - 1) : p;
      const next = i + 1 < n ? wake.at(i + 1) : p;
      let tx = next.x - prev.x;
      let ty = next.y - prev.y;
      const len = Math.hypot(tx, ty);
      if (len > 1e-5) {
        tx /= len;
        ty /= len;
      } else {
        tx = Math.cos(p.a);
        ty = Math.sin(p.a);
      }
      const nx = -ty;
      const ny = tx;
      const k = clamp01(1 - (now - p.t) / life);
      const hw = halfMaxW * k;
      wakeLeftX[i] = p.x + nx * hw;
      wakeLeftY[i] = p.y + ny * hw;
      wakeRightX[i] = p.x - nx * hw;
      wakeRightY[i] = p.y - ny * hw;
    }

    const tail = wake.at(0);
    const head = wake.at(n - 1);
    let gx0 = tail.x;
    let gy0 = tail.y;
    if (Math.hypot(head.x - tail.x, head.y - tail.y) < 0.15) {
      gx0 = head.x - Math.cos(head.a) * 0.8;
      gy0 = head.y - Math.sin(head.a) * 0.8;
    }
    const grad = ctx.createLinearGradient(gx0, gy0, head.x, head.y);
    grad.addColorStop(0, hexAlpha(color, 0));
    grad.addColorStop(0.55, hexAlpha(color, midAlpha));
    grad.addColorStop(1, hexAlpha(color, headAlpha));

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(wakeLeftX[0], wakeLeftY[0]);
    for (let i = 1; i < n; i++) ctx.lineTo(wakeLeftX[i], wakeLeftY[i]);
    for (let i = n - 1; i >= 0; i--) ctx.lineTo(wakeRightX[i], wakeRightY[i]);
    ctx.closePath();
    ctx.fill();
  }

  private drawShipWake(world: World, opts: RenderOpts): void {
    const trail = resolveShipTrail(opts.cosmetics.trail, opts.flags.hud?.defaultRibbon === true);
    if (!trail || !opts.showShip || world.phase !== "playing") {
      this.shipWake.clear();
      return;
    }
    const { ctx } = this;
    const s = world.ship;
    const wake = this.shipWake;
    const now = opts.uiTime;
    const life = trail.life * (opts.effects === "lite" ? LITE_LIFE_SCALE : 1);
    // heading lerps along the short arc so the twin lanes do not flip across the +/-pi wrap
    wake.push(lerp(s.prevX, s.x, opts.alpha), lerp(s.prevY, s.y, opts.alpha), lerpAngleShort(s.prevAngle, s.angle, opts.alpha), now);
    wake.prune(now, life);
    const n = wake.count;
    if (n < 2) return;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    if (trail.style === "ribbon") {
      const isDefault = trail.id === DEFAULT_TRAIL_ID;
      // Default Golden Flight Ribbon stays crisp and thin (width 0.13); ladder ribbons stay fuller with an inner core
      const halfOuter = isDefault ? trail.width * 0.5 : trail.width * 0.8;
      this.drawRibbonQuadStrip(wake, n, now, life, halfOuter, trail.color, isDefault ? 0.65 : 0.78, isDefault ? 0.28 : 0.38);
      if (!isDefault) {
        this.drawRibbonQuadStrip(wake, n, now, life, halfOuter * 0.42, PALETTE.white, 0.55, 0.22);
      }
      ctx.restore();
      return;
    }
    ctx.strokeStyle = trail.color;
    ctx.fillStyle = trail.color;
    ctx.lineCap = "butt"; // round caps stack alpha at every joint and read as beads
    const lanes = trail.style === "twin" ? WAKE_LANES_TWIN : WAKE_LANES_ONE;
    for (let li = 0; li < lanes.length; li++) {
      const lane = lanes[li];
      for (let i = 1; i < n; i++) {
        const a = wake.at(i - 1);
        const b = wake.at(i);
        const k = 1 - (now - b.t) / life; // 1 at the ship, 0 at the tail
        if (k <= 0) continue;
        const taper = trail.style === "comet" ? k * k : k;
        // comet: slower alpha fall-off and a wider core, still gold (QA v3: read too faint)
        ctx.globalAlpha = trail.style === "comet" ? Math.min(1, Math.sqrt(k) * 1.05) : Math.min(1, k * 0.7);
        ctx.lineWidth = trail.width * (0.25 + 0.75 * taper) * (trail.style === "twin" ? 1 : trail.style === "comet" ? 2.1 : 1.6);
        // heading is the ship's nose; the lane offset is perpendicular to it
        const ox = -Math.sin(b.a) * lane;
        const oy = Math.cos(b.a) * lane;
        const oax = -Math.sin(a.a) * lane;
        const oay = Math.cos(a.a) * lane;
        ctx.beginPath();
        ctx.moveTo(a.x + oax, a.y + oay);
        ctx.lineTo(b.x + ox, b.y + oy);
        ctx.stroke();
      }
    }
    if (trail.style === "spark" && opts.effects !== "lite") {
      for (let i = 0; i < n; i += 2) {
        const p = wake.at(i);
        const k = 1 - (now - p.t) / life;
        if (k <= 0) continue;
        const j = wakeJitter(p.t, 1);
        const drift = (now - p.t) * 0.5;
        ctx.globalAlpha = k * 0.9;
        const r = 0.025 + 0.03 * wakeJitter(p.t, 2);
        ctx.beginPath();
        ctx.arc(p.x + (j - 0.5) * 0.5 + Math.cos(p.a + Math.PI / 2) * drift * (j - 0.5), p.y + (wakeJitter(p.t, 3) - 0.5) * 0.5 + Math.sin(p.a + Math.PI / 2) * drift * (j - 0.5), r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawDrones(world: World, alpha: number, odFx: OverdriveFxParams | null, useStamps = false): void {
    const { ctx } = this;
    const stamps = useStamps ? getDroneStamps() : null;
    for (const d of world.drones) {
      if (!d.alive) continue;
      const x = lerp(d.prevX, d.x, alpha);
      const y = lerp(d.prevY, d.y, alpha);
      const r = droneRadius(d);
      const frozen = d.frozen > 0;
      // thawing drones flicker during their last second of freeze
      const thawFlicker = frozen && d.frozen < 1 && Math.sin(d.frozen * 30) > 0;

      const slamming = (d.slamTimer ?? 0) > 0;

      ctx.save();
      ctx.translate(x, y);

      if (slamming) {
        ctx.globalCompositeOperation = "lighter";
        const sg = ctx.createRadialGradient(0, 0, r * 0.2, 0, 0, r * 2.1);
        sg.addColorStop(0, PALETTE.ion);
        sg.addColorStop(1, "rgba(102,221,255,0)");
        ctx.globalAlpha = 0.7;
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.arc(0, 0, r * 2.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = "source-over";
      } else if (world.powers.ionTimer > 0 && !d.allied) {
        const dx = d.x - world.ship.x;
        const dy = d.y - world.ship.y;
        const dist = Math.hypot(dx, dy);
        const coneR = ionConeRadius(world);
        if (dist > 0.05 && dist <= coneR + r) {
          const fx = Math.cos(world.ship.angle);
          const fy = Math.sin(world.ship.angle);
          if ((dx / dist) * fx + (dy / dist) * fy >= POWERS.ion.coneDot) {
            ctx.strokeStyle = PALETTE.ion;
            ctx.globalAlpha = 0.7;
            ctx.lineWidth = 0.07;
            ctx.beginPath();
            ctx.arc(0, 0, r * 1.35, 0, Math.PI * 2);
            ctx.stroke();
            ctx.globalAlpha = 1;
          }
        }
      }

      // evolved drones glow in on-brand Red / Alarm / Starlight variants so
      // power colors stay strictly functional (no off-brand purple or orange)
      if (d.assembly) {
        const a = d.assembly;
        let glow = a.phase === "active" ? 0.55 : 0.35;
        if (a.kind === "bomb" && a.phase === "active") {
          // accelerating strobe: the closer to zero, the angrier the blink
          const urgency = 1 - clamp01(a.timer / ASSEMBLY.kinds.bomb.fuse);
          glow = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(world.time * (8 + urgency * 34)));
        }
        ctx.globalCompositeOperation = "lighter";
        if (stamps) {
          const haloR = r * (a.kind === "lance" ? 2.0 : 1.9);
          ctx.globalAlpha = a.kind === "wheel" ? glow * 0.85 : glow;
          ctx.drawImage(stamps.halo, -haloR, -haloR, haloR * 2, haloR * 2);
          if (a.kind === "bomb") {
            ctx.globalAlpha = glow * 0.65;
            ctx.fillStyle = PALETTE.redBright;
            ctx.beginPath();
            ctx.arc(0, 0, r * 1.25, 0, Math.PI * 2);
            ctx.fill();
          } else if (a.kind === "lance") {
            ctx.globalAlpha = glow * 0.45;
            ctx.strokeStyle = PALETTE.white;
            ctx.lineWidth = 0.045;
            ctx.beginPath();
            ctx.arc(0, 0, r * 1.28, 0, Math.PI * 2);
            ctx.stroke();
          }
        } else {
          let color: [string, string];
          switch (a.kind) {
            case "wheel":
              color = [PALETTE.red, "rgba(196,30,58,0)"];
              break;
            case "hunter":
              color = [PALETTE.redBright, "rgba(255,68,85,0)"];
              break;
            case "bomb":
              color = [PALETTE.redBright, "rgba(196,30,58,0)"];
              break;
            default: // lance
              color = ["#ff7888", "rgba(255,68,85,0)"];
          }
          const ag = ctx.createRadialGradient(0, 0, r * 0.3, 0, 0, r * 1.9);
          ag.addColorStop(0, color[0]);
          ag.addColorStop(1, color[1]);
          ctx.globalAlpha = glow;
          ctx.fillStyle = ag;
          ctx.beginPath();
          ctx.arc(0, 0, r * 1.9, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = "source-over";
      }

      ctx.rotate(d.spin);

      // OVERDRIVE heat: loose drones near a HOT ship read hotter than base red
      const heatInner = odFx ? overdriveFx.drawDroneTint(world, d, PALETTE.redBright, odFx) : PALETTE.redBright;
      const heated = heatInner !== PALETTE.redBright;

      if (stamps && !slamming) {
        const stamp = frozen && !thawFlicker
          ? stamps.frozen
          : d.allied
            ? stamps.allied
            : heated
              ? stamps.heated
              : stamps.base;
        const drawR = r * STAMP_DRAW_RATIO;
        ctx.drawImage(stamp, -drawR, -drawR, drawR * 2, drawR * 2);
        ctx.restore();
        continue;
      }

      // hexagonal shell (legacy path or rare slamming state)
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      const dg = ctx.createRadialGradient(0, 0, r * 0.2, 0, 0, r);
      if (frozen && !thawFlicker) {
        dg.addColorStop(0, "#e8f8ff");
        dg.addColorStop(1, "#4d88b8");
      } else {
        if (d.allied) {
          dg.addColorStop(0, PALETTE.goldPale);
          dg.addColorStop(1, PALETTE.goldDark);
        } else if (slamming) {
          dg.addColorStop(0, "#e8fbff");
          dg.addColorStop(1, "#1a6a88");
        } else {
          dg.addColorStop(0, heatInner);
          dg.addColorStop(1, heated ? overdriveFx.HEAT_OUTER : PALETTE.redDark);
        }
      }
      ctx.fillStyle = dg;
      ctx.fill();
      ctx.strokeStyle = frozen && !thawFlicker ? "#2a4a66" : slamming ? "#0a4458" : heated ? overdriveFx.HEAT_STROKE : "#3d0810";
      ctx.lineWidth = 0.05;
      ctx.stroke();

      // core: warm glow normally, ice crystal when frozen
      ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = frozen && !thawFlicker ? "#dffaff" : d.allied ? PALETTE.gold : slamming ? PALETTE.ion : heated ? overdriveFx.HEAT_CORE : "#ff8866";
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  /** THE PASSAGE: opacity of an orb in its pair's last seconds (blinks, then fades). 1 otherwise. */
  private pairAlpha(p: Pickup): number {
    if (p.pairId === undefined || p.magnetized) return 1;
    const left = PICKUPS.pair.lifetime - p.age;
    if (left > PICKUPS.pair.blinkFrom) return 1;
    const fade = Math.max(0, left / PICKUPS.pair.blinkFrom);
    return (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(left * 14))) * (0.4 + 0.6 * fade);
  }

  private drawPickups(world: World, time: number): void {
    const { ctx } = this;
    // THE PASSAGE: a thin bronze tether marks the two orbs of a pair, so several
    // pairs on the board still read as pairs
    for (const p of world.pickups) {
      if (!p.primary || p.magnetized) continue;
      const q = world.pickups.find((o) => o !== p && o.pairId === p.pairId && !o.magnetized);
      if (!q) continue;
      ctx.save();
      ctx.globalAlpha = 0.4 * this.pairAlpha(p);
      ctx.strokeStyle = PALETTE.bronze;
      ctx.lineWidth = 0.04;
      ctx.setLineDash([0.2, 0.16]);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      ctx.stroke();
      ctx.restore();
    }
    for (const p of world.pickups) {
      const pa = this.pairAlpha(p);
      const bob = 1 + 0.1 * Math.sin(p.age * PICKUPS.bobSpeed);
      const r = PICKUPS.radius * bob;
      const color = POWER_COLORS[p.power];

      ctx.save();
      ctx.translate(p.x, p.y);

      // soft glow
      ctx.globalCompositeOperation = "lighter";
      const g = ctx.createRadialGradient(0, 0, r * 0.3, 0, 0, r * 2);
      g.addColorStop(0, color);
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.globalAlpha = (0.35 + 0.12 * Math.sin(time * 3 + p.age)) * pa;
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, r * 2, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = pa;
      ctx.fillStyle = "rgba(10,10,18,0.85)";
      ctx.strokeStyle = color;
      ctx.lineWidth = 0.06;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      this.drawPowerGlyph(p.power, r * 0.55, color);
      ctx.restore();
    }
  }

  /** Small vector icon per power, drawn centered at the origin. */
  private drawPowerGlyph(power: PowerId, size: number, color: string): void {
    const { ctx } = this;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 0.06;
    ctx.lineCap = "round";
    ctx.beginPath();
    switch (power) {
      case "shield":
        ctx.moveTo(0, size);
        ctx.quadraticCurveTo(size, size * 0.6, size * 0.75, -size * 0.3);
        ctx.quadraticCurveTo(size * 0.5, -size * 0.9, 0, -size);
        ctx.quadraticCurveTo(-size * 0.5, -size * 0.9, -size * 0.75, -size * 0.3);
        ctx.quadraticCurveTo(-size, size * 0.6, 0, size);
        ctx.closePath();
        ctx.stroke();
        break;
      case "shockwave":
        ctx.arc(0, 0, size * 0.35, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, size * 0.9, -0.4, Math.PI - 0.4);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, size * 0.9, Math.PI - 0.4 + 0.8, Math.PI * 2 - 0.4 - 0.8 + Math.PI);
        ctx.stroke();
        break;
      case "pulse":
        ctx.moveTo(size * 0.3, size);
        ctx.lineTo(-size * 0.4, size * 0.05);
        ctx.lineTo(size * 0.05, size * 0.05);
        ctx.lineTo(-size * 0.3, -size);
        ctx.lineTo(size * 0.4, -size * 0.05);
        ctx.lineTo(-size * 0.05, -size * 0.05);
        ctx.closePath();
        ctx.fill();
        break;
      case "magnet":
        ctx.arc(0, size * 0.15, size * 0.65, Math.PI, 0, true);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-size * 0.65, size * 0.15);
        ctx.lineTo(-size * 0.65, size * 0.75);
        ctx.moveTo(size * 0.65, size * 0.15);
        ctx.lineTo(size * 0.65, size * 0.75);
        ctx.stroke();
        break;
      case "afterburner":
        ctx.moveTo(0, size);
        ctx.quadraticCurveTo(size * 0.8, 0, size * 0.25, -size * 0.35);
        ctx.quadraticCurveTo(size * 0.3, -size * 0.75, 0, -size);
        ctx.quadraticCurveTo(-0.3 * size, -size * 0.75, -size * 0.25, -size * 0.35);
        ctx.quadraticCurveTo(-size * 0.8, 0, 0, size);
        ctx.closePath();
        ctx.fill();
        break;
      case "freeze":
        // snowflake: six spokes with tips
        for (let i = 0; i < 6; i++) {
          const a = (Math.PI / 3) * i;
          const cx = Math.cos(a);
          const cy = Math.sin(a);
          ctx.moveTo(0, 0);
          ctx.lineTo(cx * size, cy * size);
          ctx.moveTo(cx * size * 0.6 - cy * size * 0.2, cy * size * 0.6 + cx * size * 0.2);
          ctx.lineTo(cx * size, cy * size);
          ctx.lineTo(cx * size * 0.6 + cy * size * 0.2, cy * size * 0.6 - cx * size * 0.2);
        }
        ctx.stroke();
        break;
      case "starshell":
        // five-pointed star
        for (let i = 0; i < 5; i++) {
          const outer = -Math.PI / 2 + (Math.PI * 2 * i) / 5;
          const inner = -Math.PI / 2 + (Math.PI * 2 * (i + 0.5)) / 5;
          const px = Math.cos(outer) * size;
          const py = Math.sin(outer) * size;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
          ctx.lineTo(Math.cos(inner) * size * 0.45, Math.sin(inner) * size * 0.45);
        }
        ctx.closePath();
        ctx.fill();
        break;
      case "missiles":
        // three darts fanning outward
        for (let i = -1; i <= 1; i++) {
          const a = Math.PI / 2 + i * 0.8;
          const cx = Math.cos(a);
          const cy = Math.sin(a);
          const bx = cx * size * 0.15;
          const by = cy * size * 0.15 - size * 0.4;
          const tx = cx * size + bx;
          const ty = cy * size + by;
          const px = -cy * size * 0.22;
          const pyy = cx * size * 0.22;
          ctx.moveTo(tx, ty);
          ctx.lineTo(bx + px, by + pyy);
          ctx.lineTo(bx - px, by - pyy);
          ctx.closePath();
        }
        ctx.fill();
        break;
      case "arc":
        ctx.moveTo(-size * 0.15, size);
        ctx.lineTo(size * 0.35, -size * 0.05);
        ctx.lineTo(-size * 0.05, -size * 0.05);
        ctx.lineTo(size * 0.2, -size);
        ctx.lineTo(-size * 0.35, size * 0.05);
        ctx.lineTo(size * 0.05, size * 0.05);
        ctx.closePath();
        ctx.fill();
        break;
      case "autocannon":
        // crosshair: ring + four ticks + center dot
        ctx.arc(0, 0, size * 0.55, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        for (let i = 0; i < 4; i++) {
          const a = (Math.PI / 2) * i;
          ctx.moveTo(Math.cos(a) * size * 0.55, Math.sin(a) * size * 0.55);
          ctx.lineTo(Math.cos(a) * size, Math.sin(a) * size);
        }
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, size * 0.14, 0, Math.PI * 2);
        ctx.fill();
        break;
      case "meteors":
        // falling comet: filled head with trailing speed lines
        ctx.arc(-size * 0.3, -size * 0.35, size * 0.42, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(-size * 0.05, -size * 0.05);
        ctx.lineTo(size * 0.75, size * 0.75);
        ctx.moveTo(-size * 0.45, size * 0.15);
        ctx.lineTo(size * 0.15, size * 0.85);
        ctx.moveTo(-size * 0.05, -size * 0.6);
        ctx.lineTo(size * 0.65, size * 0.15);
        ctx.stroke();
        break;
      case "vortex": {
        // inward spiral (2 turns)
        const turns = 2;
        const steps = 40;
        ctx.moveTo(size, 0);
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          const a = t * Math.PI * 2 * turns;
          const r = size * (1 - t * 0.9);
          ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, size * 0.12, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case "razor":
        ctx.rotate(-0.4);
        ctx.moveTo(-size * 0.15, size);
        ctx.lineTo(size * 0.15, size * 0.15);
        ctx.lineTo(size * 0.08, -size);
        ctx.lineTo(-size * 0.08, -size * 0.1);
        ctx.closePath();
        ctx.fill();
        break;
      case "thunder":
        ctx.moveTo(-size * 0.15, size);
        ctx.lineTo(size * 0.35, size * 0.1);
        ctx.lineTo(size * 0.05, size * 0.1);
        ctx.lineTo(size * 0.2, -size);
        ctx.lineTo(-size * 0.35, -size * 0.05);
        ctx.lineTo(-size * 0.02, -size * 0.05);
        ctx.closePath();
        ctx.fill();
        break;
      case "cloak":
        ctx.arc(0, 0, size * 0.7, 0.4, Math.PI - 0.4);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(-size * 0.22, -size * 0.05, size * 0.12, 0, Math.PI * 2);
        ctx.arc(size * 0.22, -size * 0.05, size * 0.12, 0, Math.PI * 2);
        ctx.fill();
        break;
      case "flare":
        ctx.moveTo(0, -size);
        for (let i = 0; i < 8; i++) {
          const a = -Math.PI / 2 + (Math.PI * 2 * i) / 8;
          const rad = i % 2 === 0 ? size : size * 0.45;
          ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
        }
        ctx.closePath();
        ctx.fill();
        break;
      case "ion":
        ctx.arc(0, 0, size * 0.35, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-size * 0.15, -size * 0.7);
        ctx.lineTo(size * 0.85, 0);
        ctx.lineTo(-size * 0.15, size * 0.7);
        ctx.stroke();
        break;
      case "howlers":
        ctx.arc(-size * 0.25, 0, size * 0.42, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(size * 0.3, size * 0.1, size * 0.32, 0, Math.PI * 2);
        ctx.stroke();
        break;
    }
  }

  private drawLighthouses(world: World, time: number): void {
    const { ctx } = this;
    for (const lh of world.lighthouses) {
      if (!lh.alive) continue;
      const len = lighthouseBeamLength(lh, world);
      const width = lighthouseBeamWidth(lh);
      const br = lighthouseBodyRadius();
      const armed = isLighthouseArmed(lh);
      const armT = clamp01(lh.age / LIGHTHOUSE_ARM_SECONDS);

      // Lethal scanner beam in Alarm Red (#ff4455) / Rising Red (#c41e3a);
      // pulsing translucent telegraph during the 0.6s non-lethal arming grace.
      ctx.save();
      ctx.translate(lh.x, lh.y);
      ctx.rotate(lh.angle);
      ctx.globalCompositeOperation = "lighter";
      ctx.lineCap = "round";
      if (!armed) {
        const blink = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(time * 28));
        ctx.strokeStyle = `rgba(255, 68, 85, ${(0.28 + 0.35 * armT) * blink})`;
        ctx.lineWidth = Math.max(0.06, width * 0.6);
        ctx.setLineDash([0.35, 0.25]);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(len, 0);
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        ctx.strokeStyle = "rgba(196, 30, 58, 0.55)";
        ctx.lineWidth = width * 1.35;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(len, 0);
        ctx.stroke();

        ctx.strokeStyle = "rgba(255, 68, 85, 0.9)";
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(len, 0);
        ctx.stroke();
      }
      ctx.restore();

      ctx.save();
      ctx.translate(lh.x, lh.y);
      const pulse = armed
        ? 0.55 + 0.25 * Math.sin(time * 6 + lh.seed)
        : 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(time * 24));
      ctx.globalCompositeOperation = "lighter";
      const g = ctx.createRadialGradient(0, 0, br * 0.2, 0, 0, br * 2.2);
      g.addColorStop(0, `rgba(255,68,85,${pulse})`);
      g.addColorStop(1, "rgba(196,30,58,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, br * 2.2, 0, Math.PI * 2);
      ctx.fill();
      if (!armed) {
        // Contracting arming telegraph ring around the scanner body.
        ctx.strokeStyle = `rgba(255,68,85,${0.4 + 0.5 * armT})`;
        ctx.lineWidth = 0.05;
        ctx.beginPath();
        ctx.arc(0, 0, br * (2.2 - 1.1 * armT), 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = "#280b12";
      ctx.strokeStyle = armed ? PALETTE.redBright : PALETTE.red;
      ctx.lineWidth = 0.07;
      ctx.beginPath();
      ctx.arc(0, 0, br, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = armed ? PALETTE.redBright : PALETTE.red;
      ctx.beginPath();
      ctx.arc(0, 0, br * 0.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawFlares(world: World, time: number): void {
    const { ctx } = this;
    for (const f of world.powers.flares) {
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.globalCompositeOperation = "lighter";
      const flicker = 0.55 + 0.35 * Math.sin(time * 18);
      const g = ctx.createRadialGradient(0, 0, 0.05, 0, 0, 1.1);
      g.addColorStop(0, `rgba(255,200,80,${flicker})`);
      g.addColorStop(1, "rgba(255,80,20,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, 1.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawThunderBolts(world: World): void {
    const { ctx } = this;
    const amp = mutatorPowerAmpScale();
    for (const b of world.powers.thunderBolts) {
      const life = b.kind === "hop" ? POWERS.thunder.hopBoltLifetime : POWERS.thunder.boltLifetime;
      const t = clamp01(b.elapsed / life);
      const fade = 1 - t;
      const dx = b.x2 - b.x1;
      const dy = b.y2 - b.y1;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const segments = Math.max(4, Math.min(14, Math.round(len * 1.4)));
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      if (b.kind === "ray") {
        ctx.strokeStyle = `rgba(140,240,255,${fade * 0.28})`;
        ctx.lineWidth = POWERS.thunder.width * 0.4 * amp * (b.widthScale ?? 1);
        ctx.beginPath();
        ctx.moveTo(b.x1, b.y1);
        ctx.lineTo(b.x2, b.y2);
        ctx.stroke();
      }

      ctx.globalAlpha = fade * 0.95;
      ctx.strokeStyle = PALETTE.thunder;
      ctx.lineWidth = (0.16 * fade + 0.05) * amp;
      ctx.beginPath();
      ctx.moveTo(b.x1, b.y1);
      for (let i = 1; i <= segments; i++) {
        const frac = i / segments;
        const px = b.x1 + dx * frac;
        const py = b.y1 + dy * frac;
        const jag = i === segments ? 0 : Math.sin(b.seed + i * 2.7) * 0.22;
        ctx.lineTo(px + nx * jag, py + ny * jag);
      }
      ctx.stroke();
      ctx.strokeStyle = PALETTE.white;
      ctx.lineWidth = 0.05;
      ctx.globalAlpha = fade * 0.75;
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawRazor(world: World, _time: number): void {
    if (world.powers.razorTimer <= 0) return;
    const { ctx } = this;
    const cfg = POWERS.razor;
    const amp = mutatorPowerAmpScale();
    const orbit = cfg.orbitRadius * amp * (world.powers.razorOrbitScale ?? 1);
    const br = cfg.bladeRadius * amp;
    for (let i = 0; i < 2; i++) {
      // Must use world.time + mutatorPowerAmpScale() matching updateRazor in powers.ts.
      const a = world.time * cfg.spinRate + i * Math.PI;
      const bx = world.ship.x + Math.cos(a) * orbit;
      const by = world.ship.y + Math.sin(a) * orbit;
      ctx.save();
      ctx.translate(bx, by);
      ctx.rotate(a + Math.PI / 2);
      ctx.fillStyle = PALETTE.razor;
      ctx.beginPath();
      ctx.moveTo(0, -br * 1.6);
      ctx.lineTo(br * 0.45, br);
      ctx.lineTo(-br * 0.45, br);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  /** Floating mines: dark spiked orbs with a blinking red core. */
  private drawMines(world: World, time: number): void {
    const { ctx } = this;
    for (const m of world.mines) {
      if (!m.alive) continue;
      const r = MINES.radius;

      // fade in while arming, fade out before despawning
      const armT = clamp01(m.age / MINES.armTime);
      const remaining = m.lifetime - m.age;
      const fadeOut = clamp01(remaining / MINES.fadeOutTime);
      const alpha = Math.min(armT, fadeOut);
      const armed = m.age >= MINES.armTime;

      ctx.save();
      ctx.translate(m.x, m.y);
      ctx.globalAlpha = alpha;
      ctx.rotate(m.seed + time * 0.15);

      // danger halo so mines always read against the dark backdrop
      if (armed) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = alpha * (0.16 + 0.08 * Math.sin(time * 3 + m.seed));
        const hg = ctx.createRadialGradient(0, 0, r, 0, 0, r * 3);
        hg.addColorStop(0, "rgba(255,68,85,0.6)");
        hg.addColorStop(1, "rgba(255,68,85,0)");
        ctx.fillStyle = hg;
        ctx.beginPath();
        ctx.arc(0, 0, r * 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        ctx.globalAlpha = alpha;
      }

      // Naval-mine silhouette in hostile red — nothing gold, so it can't be
      // mistaken for a power pickup (pickups are colored rings with glyphs).
      // Jagged triangular spikes, alternating long/short
      ctx.fillStyle = armed ? "#c41e3a" : "#6a2430";
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = (Math.PI / 5) * i;
        const len = i % 2 === 0 ? 1.65 : 1.35;
        const half = 0.16;
        ctx.moveTo(Math.cos(a - half) * r * 0.85, Math.sin(a - half) * r * 0.85);
        ctx.lineTo(Math.cos(a) * r * len, Math.sin(a) * r * len);
        ctx.lineTo(Math.cos(a + half) * r * 0.85, Math.sin(a + half) * r * 0.85);
        ctx.closePath();
      }
      ctx.fill();

      // dark steel body with a blood-red rim
      const bg = ctx.createRadialGradient(-r * 0.25, r * 0.25, r * 0.1, 0, 0, r);
      bg.addColorStop(0, "#3a2230");
      bg.addColorStop(1, "#160d16");
      ctx.fillStyle = bg;
      ctx.strokeStyle = armed ? "#e6394f" : "#7a3040";
      ctx.lineWidth = 0.07;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // rivet band across the equator (reads mechanical, not collectible)
      ctx.fillStyle = armed ? "#ff8896" : "#8a4a55";
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i + Math.PI / 6;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * r * 0.62, Math.sin(a) * r * 0.62, r * 0.09, 0, Math.PI * 2);
        ctx.fill();
      }

      // blinking eye: dull ember while arming, harsh red strobe when live
      const blink = armed
        ? Math.sin(time * 6 + m.seed) > 0.2
          ? 1
          : 0.35
        : 0.3 + 0.2 * Math.sin(time * 12);
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = alpha * blink;
      const cg = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 0.55);
      cg.addColorStop(0, armed ? "#ff3344" : "#aa4433");
      cg.addColorStop(1, "rgba(255,40,60,0)");
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.55, 0, Math.PI * 2);
      ctx.fill();

      // Ice overlay after the mine sprite, half-opaque, so the mine stays
      // readable instead of disappearing under the crystal.
      if (m.frozen > 0) {
        const thawFlicker = m.frozen < 1 && Math.sin(m.frozen * 30) > 0;
        if (!thawFlicker) {
          ctx.globalCompositeOperation = "source-over";
          ctx.globalAlpha = alpha * 0.5;
          const ice = ctx.createRadialGradient(0, 0, r * 0.15, 0, 0, r * 1.35);
          ice.addColorStop(0, "rgba(223, 250, 255, 0.85)");
          ice.addColorStop(1, "rgba(77, 136, 184, 0)");
          ctx.fillStyle = ice;
          ctx.beginPath();
          ctx.arc(0, 0, r * 1.35, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  /** Guided missiles: bright darts with a short glowing tail. */
  private drawMissiles(world: World, alpha: number): void {
    const { ctx } = this;
    const color = PALETTE.missiles;
    for (const ms of world.powers.missiles) {
      const x = lerp(ms.prevX, ms.x, alpha);
      const y = lerp(ms.prevY, ms.y, alpha);

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(ms.angle);

      // tail glow
      ctx.globalCompositeOperation = "lighter";
      const tg = ctx.createLinearGradient(0, 0, -0.9, 0);
      tg.addColorStop(0, color);
      tg.addColorStop(1, "rgba(168,255,158,0)");
      ctx.strokeStyle = tg;
      ctx.lineWidth = 0.09;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(-0.05, 0);
      ctx.lineTo(-0.9, 0);
      ctx.stroke();

      // dart body
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = "#eaffe6";
      ctx.beginPath();
      ctx.moveTo(0.22, 0);
      ctx.lineTo(-0.12, 0.08);
      ctx.lineTo(-0.12, -0.08);
      ctx.closePath();
      ctx.fill();

      ctx.restore();
    }
  }

  /** Singularities: a dark core, a swirling rim, and a faint pull-radius ring. */
  private drawVortices(world: World, time: number): void {
    if (world.powers.vortices.length === 0) return;
    const { ctx } = this;
    const cfg = POWERS.vortex;
    const color = PALETTE.vortex;

    for (const v of world.powers.vortices) {
      const progress = 1 - v.timer / cfg.pullDuration; // 0 -> 1 toward collapse
      const coreR = 0.5 + progress * 0.5;

      ctx.save();

      // faint pull-radius ring so players read the danger zone
      ctx.globalAlpha = 0.12 + 0.05 * Math.sin(time * 5);
      ctx.strokeStyle = color;
      ctx.lineWidth = 0.05;
      ctx.setLineDash([0.35, 0.3]);
      ctx.beginPath();
      ctx.arc(v.x, v.y, cfg.pullRadius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // dark core swallowing the light
      ctx.globalAlpha = 0.8;
      const core = ctx.createRadialGradient(v.x, v.y, 0, v.x, v.y, coreR);
      core.addColorStop(0, "rgba(6,4,18,0.95)");
      core.addColorStop(0.7, "rgba(30,20,70,0.7)");
      core.addColorStop(1, "rgba(136,119,255,0)");
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(v.x, v.y, coreR, 0, Math.PI * 2);
      ctx.fill();

      // rotating spiral arms, tightening as the collapse nears
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = 0.55 + progress * 0.3;
      ctx.strokeStyle = color;
      ctx.lineWidth = 0.07;
      ctx.lineCap = "round";
      const arms = 3;
      for (let arm = 0; arm < arms; arm++) {
        const base = time * 3 + (Math.PI * 2 * arm) / arms;
        ctx.beginPath();
        const steps = 16;
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const r = coreR * 0.4 + (2.2 - progress * 0.8) * t;
          const a = base + t * 2.6;
          const px = v.x + Math.cos(a) * r;
          const py = v.y + Math.sin(a) * r;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  /** Autocannon tracers: short bright streaks along their flight path. */
  private drawBullets(world: World, alpha: number): void {
    if (world.powers.bullets.length === 0) return;
    const { ctx } = this;
    const color = PALETTE.autocannon;

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    for (const b of world.powers.bullets) {
      const x = lerp(b.prevX, b.x, alpha);
      const y = lerp(b.prevY, b.y, alpha);
      const tailX = x - b.dirX * 0.5;
      const tailY = y - b.dirY * 0.5;

      const tg = ctx.createLinearGradient(x, y, tailX, tailY);
      tg.addColorStop(0, color);
      tg.addColorStop(1, "rgba(232,232,248,0)");
      ctx.strokeStyle = tg;
      ctx.lineWidth = 0.09;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(tailX, tailY);
      ctx.stroke();

      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(x, y, 0.07, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /** Dashed tether from the ship to each magnet-claimed pickup flying in. */
  private drawMagnetField(world: World, time: number): void {
    if (world.phase !== "playing") return;
    const { ctx } = this;
    const s = world.ship;
    for (const p of world.pickups) {
      if (!p.magnetized) continue;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = 0.45 + 0.2 * Math.sin(time * 10);
      ctx.strokeStyle = PALETTE.magnet;
      ctx.lineWidth = 0.06;
      ctx.setLineDash([0.35, 0.3]);
      ctx.lineDashOffset = -time * 3; // dashes flow toward the ship
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(s.x, s.y);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawProjectiles(world: World, alpha: number): void {
    const { ctx } = this;
    for (const proj of world.powers.projectiles) {
      const x = lerp(proj.prevX, proj.x, alpha);
      const y = lerp(proj.prevY, proj.y, alpha);
      const t = clamp01(proj.elapsed / POWERS.pulse.projectileLifetime);
      const fade = 1 - t * t;
      const r = POWERS.pulse.projectileRadius;

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = fade;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, "#fff6d8");
      g.addColorStop(0.35, PALETTE.pulse);
      g.addColorStop(1, "rgba(255,170,51,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  /** Lingering kill zones: a hot disc that stays visibly lethal, then fades. */
  private drawBlasts(world: World, time: number): void {
    if (world.powers.blasts.length === 0) return;
    const { ctx } = this;
    for (const b of world.powers.blasts) {
      const r = blastRadius(b);
      if (r <= 0.01) continue;
      const life = b.expandTime + b.holdTime;
      const fade = 1 - clamp01((b.elapsed - b.expandTime) / Math.max(0.01, b.holdTime)) * 0.6;
      const flicker = 0.85 + 0.15 * Math.sin(time * 18 + b.x * 3.1 + b.y * 1.7);
      const isLethal = b.lethalToShip === true;
      const rimColor = isLethal ? PALETTE.redBright : b.color;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = (isLethal ? 0.34 : 0.28) * fade * flicker * clamp01((life - b.elapsed) / 0.25 + 0.4);
      const g = ctx.createRadialGradient(b.x, b.y, r * 0.1, b.x, b.y, r);
      if (isLethal) {
        g.addColorStop(0, PALETTE.redBright);
        g.addColorStop(0.45, PALETTE.red);
        g.addColorStop(1, "rgba(196,30,58,0)");
      } else {
        g.addColorStop(0, "#ffffff");
        g.addColorStop(0.4, b.color);
        g.addColorStop(1, "rgba(255,120,40,0)");
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(b.x, b.y, r, 0, Math.PI * 2);
      ctx.fill();
      // rim so the lethal edge is readable
      ctx.globalAlpha = (isLethal ? 0.65 : 0.5) * fade * flicker;
      ctx.strokeStyle = rimColor;
      ctx.lineWidth = isLethal ? 0.075 : 0.06;
      ctx.beginPath();
      ctx.arc(b.x, b.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawWaves(world: World, dualRing = false): void {
    const { ctx } = this;
    for (const w of world.powers.waves) {
      const t = clamp01(w.elapsed / w.lifetime);
      // fast expansion that settles (mimics the Unity wave scale curve)
      const expand = 1 - Math.pow(1 - Math.min(1, t / 0.6), 2);
      const radius = Math.max(0.01, w.maxRadius * expand);
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      if (dualRing) {
        // soft outer bloom + crisp main ring + Starlight inner rim (matches drawIntroFx)
        ctx.strokeStyle = w.color;
        ctx.globalAlpha = (1 - t) * 0.28;
        ctx.lineWidth = 0.38 * (1 - t) + 0.1;
        ctx.beginPath();
        ctx.arc(w.x, w.y, radius, 0, Math.PI * 2);
        ctx.stroke();

        ctx.globalAlpha = (1 - t) * 0.85;
        ctx.lineWidth = 0.16 * (1 - t) + 0.04;
        ctx.beginPath();
        ctx.arc(w.x, w.y, radius, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = PALETTE.white;
        ctx.globalAlpha = (1 - t) * 0.65;
        ctx.lineWidth = 0.06 * (1 - t) + 0.02;
        ctx.beginPath();
        ctx.arc(w.x, w.y, Math.max(0.01, radius * 0.9), 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.globalAlpha = (1 - t) * 0.8;
        ctx.strokeStyle = w.color;
        ctx.lineWidth = 0.18 * (1 - t) + 0.04;
        ctx.beginPath();
        ctx.arc(w.x, w.y, radius, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  /** Subtle arena walls — glow brighter near the ship so the boundary reads. */
  private drawArenaBoundary(world: World): void {
    const { ctx } = this;
    const hw = world.viewW / 2;
    const hh = world.viewH / 2;
    const ship = world.ship;
    const baseAlpha = 0.12;
    const maxAlpha = 0.5;
    const glowDist = 4;

    ctx.save();
    ctx.lineWidth = 0.08;
    ctx.lineCap = "round";
    ctx.globalCompositeOperation = "lighter";

    const drawEdge = (x1: number, y1: number, x2: number, y2: number): void => {
      const steps = 18;
      for (let i = 0; i < steps; i++) {
        const t0 = i / steps;
        const t1 = (i + 1) / steps;
        const mx0 = lerp(x1, x2, t0);
        const my0 = lerp(y1, y2, t0);
        const mx1 = lerp(x1, x2, t1);
        const my1 = lerp(y1, y2, t1);
        const midX = (mx0 + mx1) / 2;
        const midY = (my0 + my1) / 2;
        const dist = Math.hypot(midX - ship.x, midY - ship.y);
        const glow = clamp01(1 - dist / glowDist);
        const alpha = baseAlpha + glow * (maxAlpha - baseAlpha);
        ctx.strokeStyle = `rgba(255, 215, 0, ${alpha})`;
        ctx.beginPath();
        ctx.moveTo(mx0, my0);
        ctx.lineTo(mx1, my1);
        ctx.stroke();
      }
    };

    drawEdge(-hw, hh, hw, hh);
    drawEdge(-hw, -hh, hw, -hh);
    drawEdge(-hw, -hh, -hw, hh);
    drawEdge(hw, -hh, hw, hh);
    ctx.restore();
  }

  /** Jagged chain-lightning bolts between arc jump points. */
  private drawArcBolts(world: World): void {
    const { ctx } = this;
    const lifetime = POWERS.arc.boltLifetime;
    for (const bolt of world.powers.arcBolts) {
      const t = clamp01(bolt.elapsed / lifetime);
      const alpha = (1 - t) * 0.95;
      const dx = bolt.toX - bolt.fromX;
      const dy = bolt.toY - bolt.fromY;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const segments = 7;

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = alpha;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = PALETTE.arc;
      ctx.lineWidth = 0.14 * (1 - t) + 0.04;
      ctx.beginPath();
      ctx.moveTo(bolt.fromX, bolt.fromY);
      for (let i = 1; i <= segments; i++) {
        const frac = i / segments;
        const px = bolt.fromX + dx * frac;
        const py = bolt.fromY + dy * frac;
        const jag = i === segments ? 0 : Math.sin(bolt.seed + i * 2.7) * 0.28;
        ctx.lineTo(px + nx * jag, py + ny * jag);
      }
      ctx.stroke();

      ctx.strokeStyle = PALETTE.white;
      ctx.lineWidth = 0.05;
      ctx.globalAlpha = alpha * 0.75;
      ctx.stroke();
      ctx.restore();
    }
  }

  // --- screen-space HUD ---

  private worldToCss(wx: number, wy: number): { x: number; y: number } {
    return {
      x: this.cssW / 2 + wx * this.field.scale,
      y: this.cssH / 2 - wy * this.field.scale,
    };
  }

  private shipOverlapsRect(
    ship: { x: number; y: number },
    rect: { x: number; y: number; w: number; h: number },
  ): boolean {
    const p = this.worldToCss(ship.x, ship.y);
    const r = 0.55 * SHIP.visualScale * this.field.scale;
    return p.x + r > rect.x && p.x - r < rect.x + rect.w && p.y + r > rect.y && p.y - r < rect.y + rect.h;
  }

  private hudAlpha(ship: { x: number; y: number }, rect: { x: number; y: number; w: number; h: number }): number {
    return this.shipOverlapsRect(ship, rect) ? HUD_UNDER_SHIP_ALPHA : 1;
  }

  /** The HUD's texts and boxes for this frame (measures only, paints nothing). */
  private hudFrame(world: World, opts: RenderOpts): HudFrame {
    const { ctx } = this;
    const padTop = 18 + this.safe.top;
    const pad = 18 + this.safe.left;
    const mutators = opts.daily ? getActiveMutators() : [];
    // Rising Gold HUD (ui.hud): same corners, new score block. null = today's HUD.
    const hud = opts.flags.hud;
    const scorePx = this.cssW >= 768 ? SCORE_PX_DESKTOP : SCORE_PX_PHONE;
    const lay = hud ? hudLayout(this.cssW, this.cssH, this.safe, opts.daily, scorePx) : null;

    // every top-HUD text box for this frame (bug 4 collision fixes + pace chip)
    const scoreText = Math.floor(world.score).toLocaleString();
    const chainOn = world.chainCount >= 3 && world.chainTimer > 0;
    const warning = opts.daily ? mutatorWindShiftWarning(world.time) : null;
    const mins = Math.floor(world.time / 60);
    const secs = Math.floor(world.time % 60);
    const timeText = `${mins}:${secs.toString().padStart(2, "0")}`;
    const paceOn = !!(hud && (hud.paceChip || opts.pace?.vs) && opts.daily && world.phase === "playing" && opts.pace);
    const risingPx = lay ? fitScorePx(scoreText.length, lay.scoreMaxW, scorePx) : 28;
    const boxes = hudTextBoxes(
      { w: this.cssW, h: this.cssH },
      this.safe,
      {
        scoreText,
        scorePx: risingPx,
        scoreY: lay ? lay.scoreY : padTop,
        multText: `x${world.multiplier.toFixed(1)}`,
        multY: lay ? lay.multY : padTop + 34,
        chainText: chainOn ? `CHAIN ×${world.chainCount}` : null,
        chainY: lay ? lay.multY + 3 : padTop + 37,
        bar:
          lay && hud && hud.chainBar
            ? { x: lay.pad, y: lay.barY, w: Math.min(120, lay.scoreMaxW), h: lay.barH }
            : null,
        bestText: `BEST ${Math.floor(opts.bestScore).toLocaleString()}`,
        bestY: lay ? lay.bestY : padTop + 60,
        timeText,
        daily: opts.daily,
        subtitle: mutators.length > 0 ? mutators.map((mut) => mut.name).join(" + ") : null,
        warning: warning ? `CURRENT TURNING  ${warning.secondsLeft.toFixed(1)}` : null,
        paceLines: paceOn && opts.pace ? paceLines(opts.pace) : null,
      },
      (text, px, bold) => {
        ctx.font = canvasFont(`${bold ? "700 " : ""}${px}px`);
        return ctx.measureText(text).width;
      },
    );
    const powers = this.powerTimers(world);
    const powerRect = {
      x: 0,
      y: this.cssH - pad - this.safe.bottom - powers.length * 24 - 8,
      w: 230,
      h: powers.length * 24 + 16,
    };
    return { hud, mutators, scorePx, lay, timeText, warning, paceOn, boxes, powers, powerRect };
  }

  /** Active power timers for the bottom-left list. */
  private powerTimers(world: World): HudFrame["powers"] {
    const powers: HudFrame["powers"] = [];
    const p = world.powers;
    if (p.shieldActive) powers.push(["SHIELD", 1, 1, POWER_COLORS.shield]);
    if (p.starshellTimer > 0)
      powers.push([
        "STARSHELL: RAM!",
        p.starshellTimer,
        POWERS.starshell.duration * mutatorStarshellDurationScale(),
        POWER_COLORS.starshell,
      ]);
    if (p.magnetPending > 0 || world.pickups.some((pu) => pu.magnetized))
      powers.push(["MAGNET", 1, 1, POWER_COLORS.magnet]);
    if (p.afterburnerCharge > 0)
      powers.push([
        "AFTERBURNER",
        POWERS.afterburner.chargeTime - p.afterburnerCharge,
        POWERS.afterburner.chargeTime,
        POWER_COLORS.afterburner,
      ]);
    if (p.pulseTimer > 0)
      powers.push(["PULSE", p.pulseTimer, POWERS.pulse.chargeTime, POWER_COLORS.pulse]);
    if (p.ionTimer > 0)
      powers.push(["ION", p.ionTimer, POWERS.ion.chargeTime, POWER_COLORS.ion]);
    if (p.thunderTimer > 0)
      powers.push(["THUNDER", p.thunderTimer, POWERS.thunder.chargeTime, POWER_COLORS.thunder]);
    if (p.autocannonTimer > 0)
      powers.push([
        "AUTOCANNON",
        p.autocannonTimer,
        POWERS.autocannon.duration,
        POWER_COLORS.autocannon,
      ]);
    if (p.meteorTimer > 0)
      powers.push(["METEORS", p.meteorTimer, POWERS.meteors.duration, POWER_COLORS.meteors]);
    if (p.razorTimer > 0)
      powers.push(["RAZOR", p.razorTimer, POWERS.razor.duration, POWER_COLORS.razor]);
    if (p.cloakTimer > 0)
      powers.push(["CLOAK", p.cloakTimer, POWERS.cloak.duration, POWER_COLORS.cloak]);
    if (p.afterburnerGrace > 0 && p.afterburnerDash <= 0)
      powers.push(["DASH GRACE", p.afterburnerGrace, POWERS.afterburner.arrivalInvulnTime, POWER_COLORS.afterburner]);
    return powers;
  }

  private drawHud(world: World, opts: RenderOpts, frame: HudFrame): void {
    const { ctx } = this;
    const { hud, mutators, scorePx, lay, timeText, warning, paceOn, boxes, powers, powerRect } = frame;
    const padTop = 18 + this.safe.top;
    const pad = 18 + this.safe.left;
    const ship = world.ship;
    const playing = world.phase === "playing";
    this.hudFlag = hud;
    const leftRect = lay ? lay.leftRect : { x: 0, y: 0, w: 240, h: padTop + 78 };
    const centerBottom = opts.daily ? padTop + 76 : padTop + 28;
    const centerRect = { x: this.cssW / 2 - 160, y: 0, w: 320, h: centerBottom };
    const pauseRect = {
      x: this.cssW - 72 - this.safe.right,
      y: this.safe.top,
      w: 72,
      h: 72,
    };

    ctx.textBaseline = "top";

    ctx.save();
    if (playing) ctx.globalAlpha = this.hudAlpha(ship, leftRect);

    if (lay && hud) {
      this.drawRisingGoldScore(world, opts, hud, lay, scorePx, boxes);
    } else {
      // score (top-left)
      ctx.textAlign = "left";
      ctx.fillStyle = PALETTE.gold;
      ctx.font = canvasFont("bold 28px");
      ctx.fillText(Math.floor(world.score).toLocaleString(), pad, padTop);

      // multiplier (gold-hot as it climbs toward the cap)
      const m = world.multiplier;
      const heat = clamp01((m - 1) / (SCORING.multiplierMax - 1));
      ctx.font = canvasFont("bold 18px");
      ctx.fillStyle = heat > 0.55 ? PALETTE.gold : m > 1.01 ? PALETTE.redBright : PALETTE.bronze;
      ctx.fillText(`x${m.toFixed(1)}`, pad, padTop + 34);

      // active kill chain
      if (boxes.chain) {
        ctx.fillStyle = PALETTE.goldPale;
        ctx.font = canvasFont("bold 14px");
        ctx.fillText(`CHAIN ×${world.chainCount}`, boxes.chain.x, boxes.chain.y);
      }

      // best (under the score, clear of the pause button top-right)
      ctx.fillStyle = PALETTE.bronze;
      ctx.font = canvasFont("14px");
      ctx.fillText(`BEST ${Math.floor(opts.bestScore).toLocaleString()}`, pad, padTop + 60);
    }
    ctx.restore();

    ctx.save();
    if (playing) ctx.globalAlpha = this.hudAlpha(ship, centerRect);

    // time (top-center)
    ctx.textAlign = "center";
    ctx.fillStyle = PALETTE.goldPale;
    ctx.font = canvasFont("22px");
    ctx.fillText(timeText, this.cssW / 2, padTop);

    // daily runs wear their colors the whole flight
    if (opts.daily) {
      ctx.fillStyle = opts.unranked ? PALETTE.goldPale : PALETTE.gold;
      ctx.font = canvasFont("bold 12px");
      ctx.fillText(
        opts.unranked ? "UNRANKED PRACTICE" : "☀ D A I L Y   P A T R O L",
        this.cssW / 2,
        padTop + 28,
      );
      if (boxes.subtitle) {
        ctx.fillStyle = PALETTE.gold;
        ctx.font = canvasFont("bold 11px");
        ctx.fillText(mutators.map((mut) => mut.name).join(" + "), this.cssW / 2, boxes.subtitle.y);
      }
      if (warning && boxes.warning) {
        ctx.fillStyle = PALETTE.goldPale;
        ctx.font = canvasFont("bold 11px");
        ctx.fillText(`CURRENT TURNING  ${warning.secondsLeft.toFixed(1)}`, this.cssW / 2, boxes.warning.y);
      }
    }
    ctx.restore();

    if (paceOn && boxes.pace && opts.pace) this.drawPaceChip(ship, boxes.pace, paceLines(opts.pace), playing);

    const pauseBtn = typeof document !== "undefined" ? document.getElementById("pause-btn") : null;
    if (pauseBtn instanceof HTMLElement) {
      pauseBtn.style.opacity = playing && this.shipOverlapsRect(ship, pauseRect) ? String(HUD_UNDER_SHIP_ALPHA) : "1";
    }

    // opening mutator banner: name + rule, 2.5 s, fading
    if (opts.daily && mutators.length > 0 && world.time < 2.5 && world.phase === "playing") {
      const fade = world.time >= 1.8 ? clamp01((2.5 - world.time) / 0.7) : 1;
      const cx = this.cssW / 2;
      const line = 22;
      const blockH = mutators.length * line * 2;
      let by = this.cssH * 0.4 - blockH / 2;
      ctx.save();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.globalAlpha = fade;
      for (const mut of mutators) {
        ctx.font = canvasFont("bold 22px");
        ctx.fillStyle = PALETTE.gold;
        ctx.fillText(mut.name, cx, by);
        by += line;
        ctx.font = canvasFont("14px");
        ctx.fillStyle = PALETTE.goldPale;
        ctx.fillText(mut.hudRule, cx, by);
        by += line;
      }
      ctx.restore();
    }

    // active power timers (bottom-left)
    let py = powerRect.y + 8;
    ctx.save();
    if (playing && powers.length > 0) ctx.globalAlpha = this.hudAlpha(ship, powerRect);
    ctx.textAlign = "left";
    ctx.font = canvasFont("13px");
    this.powerBarFrame++;
    for (const [name, remaining, total, color] of powers) {
      const frac = this.powerBarFrac(name, remaining, total);
      ctx.fillStyle = color;
      ctx.fillText(name, pad, py);
      const barAlpha = ctx.globalAlpha;
      ctx.globalAlpha = barAlpha * 0.3;
      ctx.fillRect(pad + 122, py + 3, 80, 7);
      ctx.globalAlpha = barAlpha;
      ctx.fillRect(pad + 122, py + 3, 80 * frac, 7);
      py += 24;
    }
    // a power that is no longer listed has ended: forget its total so the next pickup starts fresh
    for (const [key, e] of this.powerBars) if (e.frame !== this.powerBarFrame) this.powerBars.delete(key);
    ctx.restore();
  }

  /**
   * Bar fill for an active power. The timers are set to the full (scaled)
   * duration at pickup, and the Overdrive form / mutator duration scales change
   * that per run, so dividing by the base duration kept the bar full for the
   * extra time. Instead remember the highest remaining seen since the timer
   * started (a refresh sets the timer higher again and restarts the total).
   * Render side only: it never reads or writes sim state beyond the timer.
   */
  private powerBarFrac(name: string, remaining: number, baseTotal: number): number {
    let e = this.powerBars.get(name);
    if (!e) {
      e = { last: remaining, total: Math.max(remaining, 1e-6), frame: this.powerBarFrame };
      this.powerBars.set(name, e);
    } else {
      // the timer went up: a refresh, so a fresh total
      if (remaining > e.last + 1e-6) e.total = Math.max(remaining, 1e-6);
      e.last = remaining;
      e.frame = this.powerBarFrame;
    }
    void baseTotal; // the base duration is only the old divisor; the observed total replaces it
    return clamp01(remaining / e.total);
  }
  private readonly powerBars = new Map<string, { last: number; total: number; frame: number }>();
  private powerBarFrame = 0;

  /** ui.hud.paceChip: small plate under the pause button, right-aligned. Two lines. */
  private drawPaceChip(ship: { x: number; y: number }, box: HudBox, lines: string[], playing: boolean): void {
    const { ctx } = this;
    ctx.save();
    if (playing) ctx.globalAlpha = this.hudAlpha(ship, box);
    ctx.fillStyle = "rgba(10,8,6,0.55)";
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.fillStyle = PALETTE.gold;
    ctx.fillRect(box.x, box.y, 2, box.h);
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = canvasFont("700 12px");
    for (let i = 0; i < lines.length; i++) {
      ctx.fillStyle = i === 0 ? PALETTE.gold : PALETTE.goldPale;
      ctx.fillText(lines[i], box.x + 8, box.y + 4 + i * 14);
    }
    ctx.restore();
  }

  /** ui.hud score block: one big number, multiplier, chain bar, best. */
  private drawRisingGoldScore(
    world: World,
    opts: RenderOpts,
    hud: HudParams,
    lay: HudLayout,
    scorePx: number,
    boxes: HudTextBoxes,
  ): void {
    const { ctx } = this;
    const text = Math.floor(world.score).toLocaleString();
    const px = fitScorePx(text.length, lay.scoreMaxW, scorePx);
    const hot = world.overdrive.hot;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = canvasFont(`700 ${px}px`);
    ctx.fillStyle = hot ? PALETTE.goldPale : PALETTE.white;
    if (opts.effects === "full") {
      ctx.shadowColor = hot ? PALETTE.gold : "rgba(255,215,0,0.55)";
      ctx.shadowBlur = hot ? 16 : 10;
    }
    ctx.fillText(text, lay.pad, lay.scoreY);
    ctx.shadowBlur = 0;
    ctx.shadowColor = "transparent";

    const m = world.multiplier;
    const heat = clamp01((m - 1) / (SCORING.multiplierMax - 1));
    ctx.font = canvasFont("700 18px");
    ctx.fillStyle = heat > 0.55 ? PALETTE.gold : m > 1.01 ? PALETTE.redBright : PALETTE.bronze;
    ctx.fillText(`x${m.toFixed(1)}`, lay.pad, lay.multY);

    if (hud.chainBar) {
      const barX = lay.pad;
      const barW = Math.min(120, lay.scoreMaxW);
      const fill = chainBarFill(world);
      const flicker = chainBarFlicker(world) && opts.effects === "full";
      const prevA = ctx.globalAlpha;
      ctx.globalAlpha = prevA * 0.25;
      ctx.fillStyle = PALETTE.bronze;
      ctx.fillRect(barX, lay.barY, barW, lay.barH);
      if (fill > 0) {
        ctx.globalAlpha = prevA * (flicker ? (Math.sin(opts.uiTime * 40) > 0 ? 1 : 0.35) : 1);
        ctx.fillStyle = heat > 0.55 ? PALETTE.gold : PALETTE.redBright;
        ctx.fillRect(barX, lay.barY, barW * fill, lay.barH);
      }
      ctx.globalAlpha = prevA;
    }
    if (boxes.chain) {
      ctx.fillStyle = PALETTE.goldPale;
      ctx.font = canvasFont("700 14px");
      ctx.fillText(`CHAIN ×${world.chainCount}`, boxes.chain.x, boxes.chain.y);
    }

    ctx.fillStyle = PALETTE.bronze;
    ctx.font = canvasFont("14px");
    ctx.fillText(`BEST ${Math.floor(opts.bestScore).toLocaleString()}`, lay.pad, lay.bestY);
  }

  /** Red ring over any drone sitting under the top-right pause HUD rect. */
  private drawPauseHudRings(world: World, alpha: number): void {
    if (world.phase !== "playing") return;
    const { ctx } = this;
    const scaleCss = this.field.scale;
    const rectL = this.cssW - 72 - this.safe.right;
    const rectT = this.safe.top;
    const rectR = this.cssW - this.safe.right;
    const rectB = this.safe.top + 72;
    ctx.save();
    ctx.strokeStyle = PALETTE.redBright;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    for (const d of world.drones) {
      if (!d.alive) continue;
      const wx = lerp(d.prevX, d.x, alpha);
      const wy = lerp(d.prevY, d.y, alpha);
      const sx = this.cssW / 2 + wx * scaleCss;
      const sy = this.cssH / 2 - wy * scaleCss;
      if (sx < rectL || sx > rectR || sy < rectT || sy > rectB) continue;
      const bodyR = droneRadius(d) * scaleCss;
      const r = Math.max(bodyR + 12, bodyR * 1.55);
      ctx.lineWidth = 3;
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private canvasLocal(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: clientX - r.left, y: clientY - r.top };
  }

  private drawTouchOverlay(touch: TouchStickView): void {
    const { ctx } = this;
    const origin = this.canvasLocal(touch.originX, touch.originY);
    const stick = this.canvasLocal(touch.stickX, touch.stickY);
    // ui.hud stickFade: dim after a second of continuous use, hide when idle.
    const now = typeof performance !== "undefined" ? performance.now() : 0;
    if (now - this.touchLastDraw > 200) this.touchHeldFrom = now; // a new hold
    this.touchLastDraw = now;
    const idleStick = Math.hypot(stick.x - origin.x, stick.y - origin.y) < 10;
    const fade = stickAlpha((now - this.touchHeldFrom) / 1000, idleStick, this.hudFlag);
    if (fade <= 0) return;
    ctx.save();
    ctx.globalAlpha = 0.25 * fade;
    ctx.strokeStyle = PALETTE.gold;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(origin.x, origin.y, 60, 0, Math.PI * 2);
    ctx.stroke();

    const dx = stick.x - origin.x;
    const dy = stick.y - origin.y;
    const d = Math.hypot(dx, dy);
    const cl = d > 60 ? 60 / d : 1;
    ctx.globalAlpha = 0.5 * fade;
    ctx.fillStyle = PALETTE.gold;
    ctx.beginPath();
    ctx.arc(origin.x + dx * cl, origin.y + dy * cl, 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}
