// The Daily Patrol flight (Flight Lab 04c in the real game). One instance per
// page, owned by main.ts. When the run's pinned rules carry
// `overdrive.dailyFlight` (generation 4) and the run is the live Daily Patrol
// or its unranked practice, on the website or in the iPhone app (play page and
// web shell alike), every fixed step goes through the shared
// flight layer (src/flightLab/flightLayer.ts): the engine World ticks exactly
// once, with the red chargers, two-pass FOCUS and the staged rhythm around it.
// Every other run (switch off, archive days, Training, First Flight, Classic,
// Iron Rain) ticks the engine alone, as before.
//
// Determinism: the layer never draws from the engine's seeded streams and
// never changes what the spawner spends for one pilot and not another (see
// Director "shared mode"), so every pilot on a flight day gets one script.
// The sim's stray randomness (drone wobble, meteor targets, crowd evolutions)
// runs on the flight's own sequence, seeded from the patrol date and restarted
// at every launch (FlightLayer, `simRand` in math.ts): the same steering gives
// the same flight, ranked or practice. Particles, audio and ids keep the page's
// Math.random. Presentation (this file) runs outside the sim and never feeds it.
//
// What FOCUS slows: the movement of hostile drones (free drones, scripted
// formation drones, evolutions and their members) and the chargers' whole
// clock (aim, lock, dash). It scales a drone's whole travel in a step, so
// motion caused by a power slows too (a vortex pull, a flare drawing drones in,
// a slam throw, solar wind) while that power's own timer runs at full speed: a
// vortex or flare opened in FOCUS drags drones less far before it ends. The
// cloak's hover is the exception: it is set from the clock, not from travel, so
// it bobs at full pace. FOCUS never slows the pilot, steering, the score and
// survival clock, spawn and formation timers, telegraphs, pickups, powers,
// projectiles, blasts, mines, lighthouses, meteors or the Flood.

import { PALETTE } from "./config";
import { tick } from "./gameState";
import { dailyFlightRules, type RunRules } from "./flags";
import { FlightLayer } from "./flightLab/flightLayer";
import type { LabEvent } from "./flightLab/events";
import { focusCue } from "./flightLab/focusCue";
import { LabSynth } from "./flightLab/labAudio";
import { LabView, type RamView, type ViewFrame } from "./flightLab/labView";
import { CHARGER } from "./flightLab/tuning";
import type { InputState } from "./input";
import type { OverlayFrame, RenderOverlay } from "./render";
import type { World } from "./types";

/** What a launch knows, read once in startRun. */
export interface FlightLaunch {
  /** The run's rules, resolved once at launch (the pin). */
  rules: RunRules;
  patrolDate: string;
  daily: boolean;
  archive: boolean;
  training: boolean;
  firstFlight: boolean;
  gameMode: string;
}

/**
 * Whether a launch flies the patrol flight: the pinned rules carry
 * `overdrive.dailyFlight`, and it is a live Daily Patrol (ranked, or the
 * unranked practice of the same course). The host is not asked: the website and
 * the iPhone app share one board, so they fly one course. Archive days,
 * Training, First Flight, Classic and Iron Rain never do.
 */
export function flightApplies(l: FlightLaunch): boolean {
  return (
    dailyFlightRules(l.rules) &&
    l.daily &&
    !l.archive &&
    !l.training &&
    !l.firstFlight &&
    l.gameMode === "classic"
  );
}

/** Music level through FOCUS (1 = none). */
export const FOCUS_MUSIC_DUCK = 0.6;

/** The one line a page shows on its first counted close pass (never again on that page). */
export const FIRST_PASS_LINE = "Close pass! Now pass close to another drone.";

const BANNER_SECONDS = 1.8;
const PASS_LINE_SECONDS = 2.6;
const PASS_BLUE = "#8fd3ff";
/** Clear space between the flight's words and any HUD box (css px). */
const WORDS_GAP = 4;
/** What the FOCUS label pays to cover those words (in drones): rather them than a charger line. */
const WORDS_WEIGHT = 12;

/** Where a line of words goes: centred on (cx, y), or just under the HUD boxes it would touch there. */
function clearOfHud(cx: number, y: number, w: number, h: number, hud: OverlayFrame["hud"]): number {
  const reach = h / 2 + WORDS_GAP;
  for (let i = 0; i < hud.length; i++) {
    const hit = hud.find((b) => b.x < cx + w / 2 + WORDS_GAP && b.x + b.w > cx - w / 2 - WORDS_GAP && b.y < y + reach && b.y + b.h > y - reach + 0.01);
    if (!hit) break;
    y = hit.y + hit.h + reach;
  }
  return y;
}

/** One line of the flight's words, placed for this frame. */
interface WordLine {
  text: string;
  px: number;
  bold: number;
  color: string;
  alpha: number;
  y: number;
  w: number;
  h: number;
}

const wordFont = (l: { bold: number; px: number }): string => `${l.bold} ${l.px}px "Rajdhani", system-ui, sans-serif`;

/** What the flight needs from the page to be seen and heard (never read by the sim). */
export interface FlightFx {
  particles: {
    burst(x: number, y: number, colors: string[], count: number, speed: number, life: number, size: number): void;
    impactFlash(x: number, y: number, radius?: number, color?: string): void;
  };
  popups: { spawn(x: number, y: number, text: string, color: string, size?: number, lifetime?: number): void };
  audio: { cueOutput(): { ctx: AudioContext; out: AudioNode } | null; setMusicDuck(level: number): void };
  /** Hold the sim for `ms` of wall clock (hit stop): sim time and the score are untouched. */
  holdSim(ms: number): void;
}

export class PatrolFlight {
  private layer: FlightLayer | null = null;
  private readonly view = new LabView();
  private readonly synth = new LabSynth();
  /** The page showed its first-pass line already. */
  private passTaught = false;
  private passLine = 0;
  private banner: { title: string; tone: "attack" | "lull" | "big"; left: number } | null = null;
  /** The field box of the last render (ripples need it), and this frame's draw state. */
  private box: OverlayFrame | null = null;
  private draw = { alpha: 1, uiTime: 0, reduced: false };
  private live = false;
  private pausedLast = false;

  constructor(private readonly fx: FlightFx) {}

  /**
   * A launch: decide once and pin it. Returns true when this run flies the
   * flight. Any earlier flight's layer, cues and duck end here.
   */
  launch(world: World, l: FlightLaunch): boolean {
    this.layer = null;
    this.synth.hush();
    this.view.clear();
    this.banner = null;
    this.passLine = 0;
    this.fx.audio.setMusicDuck(1);
    if (!flightApplies(l)) return false;
    this.layer = new FlightLayer(world, { date: l.patrolDate, shared: true });
    const out = this.fx.audio.cueOutput();
    if (out) this.synth.attach(out.ctx, out.out);
    return true;
  }

  /** True while the run on screen flies the flight. */
  get on(): boolean {
    return this.layer !== null;
  }

  /** The layer of the run on screen (tests), or null. */
  get current(): FlightLayer | null {
    return this.layer;
  }

  /**
   * One fixed step of `world`: through the flight when this run flies it,
   * else the engine tick alone (exactly what every other run does).
   */
  tick(world: World, input: InputState, dt: number): void {
    if (this.layer && this.layer.world === world) this.layer.step(input, dt);
    else tick(world, input, dt);
  }

  /**
   * FOCUS activations of the flight on screen: a number (0 when the pilot
   * never opened one) once the flight ran, null when the run did not fly it.
   * Read it when the flight ends (main.ts keeps it on the result as `focus`).
   */
  focusCount(): number | null {
    return this.layer ? this.layer.focus.activations : null;
  }

  /**
   * The FOCUS label is with the pilot of `world`: the engine's floating graze
   * points stay quiet (still paid). Only for the flight's own world: a flight
   * left in FOCUS must not hush the tutorial or any other run after it.
   */
  quietGraze(world: World): boolean {
    const l = this.layer;
    return !!l && l.world === world && world.phase === "playing" && focusCue(l.focus, world.time) !== null;
  }

  /**
   * Once per frame. `live`: the flight's run is playing or paused (not the
   * menu, a result or another run). Pause (a hidden tab pauses the run)
   * freezes every cue, since nothing here runs on its own clock, and stops
   * any cue still ringing; leaving the flight puts the music back too.
   */
  frame(dt: number, live: boolean, paused: boolean, reduced: boolean): void {
    const l = this.layer;
    const flying = live && !!l;
    if ((this.live && !flying) || (flying && paused && !this.pausedLast)) this.synth.hush();
    this.live = flying;
    this.pausedLast = flying && paused;
    const focusing = flying && !paused && l!.world.phase === "playing" && l!.focus.phase === "active";
    this.fx.audio.setMusicDuck(focusing ? FOCUS_MUSIC_DUCK : 1);
    this.draw.reduced = reduced;
    if (!flying || paused) return;
    const w = l!.world;
    this.view.update(dt, w.ship, w.phase === "playing", l!.focus.phase === "active");
    if (this.banner) {
      this.banner.left -= dt;
      if (this.banner.left <= 0) this.banner = null;
    }
    this.passLine = Math.max(0, this.passLine - dt);
  }

  /** The layers to draw this frame, or null when nothing flies. */
  overlay(alpha: number, uiTime: number): RenderOverlay | null {
    if (!this.layer || !this.live) return null;
    this.draw.alpha = alpha;
    this.draw.uiTime = uiTime;
    return this.layers;
  }

  private readonly layers: RenderOverlay = {
    world: (ctx, of) => {
      const l = this.layer;
      if (!l) return;
      this.box = of;
      const w = l.world;
      this.view.drawWorldLayer(ctx, this.viewFrame(of), l.chargers, l.focus, w.ship, w.phase === "playing", w.drones, this.ramView());
    },
    screen: (ctx, of) => {
      const l = this.layer;
      if (!l) return;
      this.box = of;
      const words = this.layWords(ctx, of);
      const f = this.viewFrame(of);
      // the label stays off the HUD and off this frame's words
      f.hud = [...of.hud, ...words.map((l) => ({ x: (of.cssW - l.w) / 2, y: l.y - l.h / 2, w: l.w, h: l.h, weight: WORDS_WEIGHT }))];
      // no RAM chip: the HUD's own Starshell bar already counts it down
      this.view.drawScreen(ctx, ctx.canvas, f, l.world.phase === "playing" ? l.focus : null, null, null);
      this.drawWords(ctx, of, words);
    },
  };

  private ramView(): RamView | null {
    const l = this.layer!;
    return l.ramLeft > 0 ? { left: l.ramLeft, full: l.ram.full } : null;
  }

  private viewFrame(of: OverlayFrame): ViewFrame {
    return {
      cssW: of.cssW,
      cssH: of.cssH,
      dpr: of.dpr,
      viewW: of.viewW,
      viewH: of.viewH,
      uiTime: this.draw.uiTime,
      alpha: this.draw.alpha,
      reduced: this.draw.reduced,
      safeTop: of.safeTop,
      simTime: this.layer?.world.time ?? 0,
      ox: of.ox,
      oy: of.oy,
    };
  }

  /**
   * Stage titles (no coaching lines) and the page's one first-pass line, under
   * the clock band: at a fifth of the field, or lower where the HUD reaches
   * down to it (short screens, notches, a wind warning, a long mutator name).
   */
  private layWords(ctx: CanvasRenderingContext2D, of: OverlayFrame): WordLine[] {
    const lines: Omit<WordLine, "y" | "w" | "h">[] = [];
    const b = this.banner;
    if (b) {
      const alpha = Math.max(0, Math.min(1, (BANNER_SECONDS - b.left) / 0.15, b.left / 0.5));
      lines.push({ text: b.title, px: 22, bold: 700, color: b.tone === "lull" ? PASS_BLUE : PALETTE.gold, alpha });
    }
    if (this.passLine > 0) lines.push({ text: FIRST_PASS_LINE, px: 15, bold: 600, color: "#e8f6ff", alpha: Math.min(1, this.passLine / 0.4) });
    let y = of.safeTop + Math.max(70, of.cssH * 0.2);
    return lines.map((l) => {
      ctx.font = wordFont(l);
      const w = ctx.measureText(l.text).width;
      const h = l.px * 1.2;
      const at = clearOfHud(of.cssW / 2, y, w, h, of.hud);
      y = at + 30;
      return { ...l, y: at, w, h };
    });
  }

  private drawWords(ctx: CanvasRenderingContext2D, of: OverlayFrame, words: readonly WordLine[]): void {
    if (words.length === 0) return;
    ctx.save();
    ctx.setTransform(of.dpr, 0, 0, of.dpr, of.ox * of.dpr, of.oy * of.dpr);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "rgba(10, 10, 18, 0.85)";
    for (const l of words) {
      ctx.globalAlpha = l.alpha;
      ctx.font = wordFont(l);
      ctx.lineWidth = l.px > 20 ? 4 : 3;
      ctx.strokeText(l.text, of.cssW / 2, l.y);
      ctx.fillStyle = l.color;
      ctx.fillText(l.text, of.cssW / 2, l.y);
    }
    ctx.restore();
  }

  /** Present this step's flight events (after the engine's own). Presentation only. */
  drain(): void {
    const l = this.layer;
    if (!l || l.events.length === 0) return;
    for (const e of l.events) this.present(e, l);
    l.events.length = 0;
  }

  private ripple(x: number, y: number, r: number, strength: number): void {
    if (this.box) this.view.ripple(this.viewFrame(this.box), x, y, r, strength);
  }

  private present(e: LabEvent, l: FlightLayer): void {
    const w = l.world;
    const { particles, popups } = this.fx;
    const synth = this.synth;
    switch (e.type) {
      case "streak":
        this.view.grazeWake();
        if (e.drone) this.view.markDrone(e.drone);
        synth.graze(e.n);
        if (!this.passTaught && e.n === 1 && l.focus.phase === "idle") {
          this.passTaught = true;
          this.passLine = PASS_LINE_SECONDS;
        }
        break;
      case "focusOn":
        particles.burst(w.ship.x, w.ship.y, ["#8fd3ff", "#cfeeff", PALETTE.white], 28, 7, 0.6, 0.12);
        if (this.box) this.view.focusWave(this.viewFrame(this.box), w.ship.x, w.ship.y);
        this.passLine = 0; // the line has done its job: never two instructions at once
        synth.focusOn();
        break;
      case "focusOff":
        if (w.phase !== "playing") break; // ran out during the death moment: nothing to release
        if (this.box) this.view.focusRelease(this.viewFrame(this.box), w.ship.x, w.ship.y);
        synth.focusOff();
        break;
      case "focusReady":
        synth.focusReady();
        break;
      case "chargerWarn":
        synth.chargerWarn();
        break;
      case "chargerWindup":
        synth.chargerWindup(CHARGER.windupTime);
        break;
      case "chargerLock":
        if (e.first && w.phase === "playing") popups.spawn(w.ship.x, w.ship.y - 1.0, "SIDESTEP", PALETTE.white, 0.42, Math.min(1.2, e.lockTime));
        synth.chargerLock();
        break;
      case "chargerDash":
        synth.chargerDash();
        break;
      case "chargerImpact":
        particles.burst(e.x, e.y, [PALETTE.redBright, PALETTE.white], 14, 5, 0.5, 0.1);
        synth.chargerImpact();
        break;
      case "chargerCombo": {
        const size = Math.min(0.75, 0.42 + e.kills * 0.03);
        popups.spawn(e.x, e.y + 0.7, `CHARGER ×${e.kills}`, PALETTE.gold, size, 1.25);
        particles.burst(e.x, e.y, [PALETTE.gold, PALETTE.goldPale, PALETTE.white], 16 + Math.min(24, e.kills * 2), 6, 0.7, 0.13);
        this.ripple(e.x, e.y, Math.min(4, 1.6 + e.kills * 0.2), 1);
        synth.combo(e.kills);
        break;
      }
      case "chargerDown":
        popups.spawn(e.x, e.y + 0.6, `CHARGER DOWN +${e.points.toLocaleString()}`, PALETTE.gold, 0.45, 1.2);
        particles.burst(e.x, e.y, [PALETTE.redBright, PALETTE.gold, PALETTE.white], 36, 8, 0.9, 0.15);
        this.ripple(e.x, e.y, 2.4, 1);
        synth.burst();
        break;
      case "banner":
        // the stage name only: the Daily never coaches run by run
        if (w.phase === "playing") this.banner = { title: e.title, tone: e.tone, left: BANNER_SECONDS };
        break;
      case "reliefDrop":
        particles.burst(e.x, e.y, [PALETTE.gold, PALETTE.white], 14, 3, 0.5, 0.1);
        break;
      case "hitStop":
        this.fx.holdSim(e.ms);
        synth.burst();
        break;
      case "ramHit":
        particles.burst(e.x, e.y, [PALETTE.starshell, PALETTE.white, PALETTE.goldPale], e.charger ? 30 : 12, e.charger ? 7 : 5, 0.45, 0.1);
        particles.impactFlash(e.x, e.y, e.charger ? 1 : 0.6, PALETTE.white);
        if (this.box) this.view.ramHit(this.viewFrame(this.box), e.x, e.y, e.charger);
        synth.ramHit(e.n, e.charger);
        if (e.charger) this.fx.holdSim(50);
        break;
      case "ramTick":
        synth.ramTick(e.left);
        break;
      case "ramOff":
        if (this.box) this.view.ramOff(this.viewFrame(this.box), w.ship.x, w.ship.y);
        if (e.hits >= 3) popups.spawn(w.ship.x, w.ship.y + 1.2, `RAM ×${e.hits}`, PALETTE.starshell, 0.46, 1.1);
        synth.ramOff();
        break;
      default:
        // ramOn (the engine's starshellUp already says RAM THEM!), hint (no
        // teaching toast on the Daily), phase, pair, chargerGone; the lab's
        // rivalry events never come from the Daily flight
        break;
    }
  }
}
