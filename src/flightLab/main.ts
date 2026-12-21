/**
 * ORION Flight Lab 04 entry: an offline build of the real game with the lab
 * mechanics on top and a local Daily (three scored runs per Pacific date,
 * best score wins, then unlimited unscored practice). It boots only from the
 * lab's own page (scripts/build-flight-lab.mjs), shares no code path with the
 * shipping entry, and never reaches the network, accounts, boards or the
 * game's own saved settings. Its records live under `orion.flightlab.v4.`
 * keys on this device only: not Orion's ranked Daily Patrol. Its score is
 * Orion's original music, embedded in the page (labMusic.ts).
 */
import registry from "../../server/flags-registry.json";
import { AudioSystem } from "../audio";
import { FIXED_DT, PALETTE, POWERS, POWER_COLORS, POWER_HINTS, POWER_NAMES } from "../config";
import * as feel from "../feel";
import type { ClientFlags } from "../flags";
import * as deathFx from "../fx/deathFx";
import * as overdriveFx from "../fx/overdriveFx";
import { resizeWorld } from "../gameState";
import { patrolDateStr } from "../patrolDate";
import { Particles } from "../particles";
import { Popups } from "../popups";
import { Renderer } from "../render";
import type { FxContext, World } from "../types";
import {
  type Attempt,
  type DailyDay,
  DailyBook,
  counted,
  dayLabel,
  launchesLeft,
  recordsFor,
  resetIn,
  winningRun,
} from "./daily";
import { Demo } from "./demo";
import { type StagedKind, planForDay } from "./director";
import type { LabEvent } from "./events";
import { focusCue } from "./focusCue";
import { FocusExample } from "./focusExample";
import { LabSynth } from "./labAudio";
import { LabInput } from "./labInput";
import { LabMusic, type MediaLike } from "./labMusic";
import { LabRun } from "./labSim";
import { type HomeGoal, type HomeView, LabUi, OPEN_SLOT, type RecapView, type SlotView } from "./labUi";
import { LabView, type RamView, type ScoreMarker, type ViewFrame } from "./labView";
import { type RecapStats, defaultLabStore, fmtPts, fmtTime, takeaway } from "./rivalry";
import { CHARGER, DAILY, LAB_PREFS_KEY } from "./tuning";

type LabState = "menu" | "playing" | "paused" | "recap";

/** What the main button of a screen does: a scored run, practice, or (after a date change) home. */
type PrimaryMode = "scored" | "practice" | "home";

/** The flight in the air: its launch date (a flight that crosses midnight stays on it) and slot. */
interface Flight {
  date: string;
  /** The debited Daily attempt, or null for unscored practice. */
  attempt: Attempt | null;
}

// ---------------------------------------------------------------- flags ---

/**
 * Presentation switches for the lab, built in memory from the registry's
 * own default params (the live flag service is never asked). The engine's
 * hit-stop and streak particles are on; the sky stays off for the clean
 * dark field.
 */
const REG = registry as unknown as { flags: Record<string, { default: { params: Record<string, unknown> } }> };
const params = <T>(key: string, extra: Record<string, unknown> = {}): T =>
  ({ ...REG.flags[key].default.params, ...extra }) as T;
const LAB_FLAGS: ClientFlags = {
  overdriveFx: params("ui.overdriveFx"),
  hud: params("ui.hud", { hitStop: true, streakParticles: true, sky: false, edgeRadar: false, paceChip: false }),
  result: params("ui.result"),
  lobby: null,
  challenge: null,
  audio: params("ui.audio"),
  funnel: null,
};

// ---------------------------------------------------------------- setup ---

const canvas = document.getElementById("game") as HTMLCanvasElement;
const ctx2d = canvas.getContext("2d")!;
const renderer = new Renderer(canvas);
const particles = new Particles();
const popups = new Popups();
const audio = new AudioSystem();
audio.musicEnabled = false; // the engine never loads music files here: LabMusic plays the embedded score
audio.setAudioParams(LAB_FLAGS.audio);
const synth = new LabSynth();
const music = new LabMusic(() => document.createElement("audio") as unknown as MediaLike);
const input = new LabInput(canvas);
const view = new LabView();
const ui = new LabUi();
const store = defaultLabStore();
/** Help's FOCUS example (plays only when asked, never a run). */
const example = new FocusExample();

interface Prefs {
  sound: boolean;
  reduced: boolean | null;
}
function loadPrefs(): Prefs {
  try {
    const raw = store.get(LAB_PREFS_KEY);
    const p = raw ? (JSON.parse(raw) as Partial<Prefs>) : {};
    return { sound: p.sound !== false, reduced: typeof p.reduced === "boolean" ? p.reduced : null };
  } catch {
    return { sound: true, reduced: null };
  }
}
const prefs = loadPrefs();
const systemReduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
let reduced = prefs.reduced ?? systemReduced;
const savePrefs = (): void => {
  store.set(LAB_PREFS_KEY, JSON.stringify({ sound: prefs.sound, reduced: prefs.reduced }));
};
const book = new DailyBook(store);

let state: LabState = "menu";
let demo = new Demo(renderer.viewW, renderer.viewH);
let run: LabRun | null = null;
let flight: Flight | null = null;
/** The patrol date the home screen shows (a press re-checks it before any launch). */
let homeDate = patrolDateStr();
/** What the home's main button showed when it was last drawn. */
let homeMode: PrimaryMode = "scored";
/** What the recap's main button currently shows. */
let recapMode: PrimaryMode = "scored";
/** When the current screen (home, pause, forfeit, recap) appeared: presses before the guard are ignored. */
let screenAt = 0;
let clockCheckAt = 0;
let uiTime = 0;
let accumulator = 0;
let demoAccumulator = 0;
let simHoldUntil = 0;
let last = performance.now();
let audioCtx: AudioContext | null = null;
let grazeExplained = false;
/** The one short in-flight line about a close pass (first one of the page only). */
const GRAZE_TOAST = "Close pass! Now pass close to another drone.";
let safeTop = 0;

function measureSafeTop(): void {
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top);";
  document.body.appendChild(probe);
  safeTop = parseFloat(getComputedStyle(probe).paddingTop) || 0;
  probe.remove();
}

const isTouch = (): boolean =>
  input.touchUsed || (typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches);

/** Hold sim ticks for `ms` of wall clock (sim time stands still: fair and deterministic). */
function holdSim(ms: number): void {
  if (state !== "playing") return;
  simHoldUntil = Math.max(simHoldUntil, uiTime + ms / 1000);
}

const effects = (): "full" | "lite" => (reduced ? "lite" : "full");

function fxContext(w: World, quiet: boolean): FxContext {
  return {
    world: w,
    particles,
    popups,
    audio,
    holdSim: quiet ? () => {} : holdSim,
    flags: LAB_FLAGS,
    effects: effects(),
  };
}

// ---------------------------------------------------------------- audio ---

/** Audio starts only inside the Launch gesture, on one shared context. */
function ensureAudio(): void {
  if (audioCtx) {
    void audioCtx.resume().catch(() => {});
    return;
  }
  const Ctor =
    (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return;
  try {
    audioCtx = new Ctor();
  } catch {
    return;
  }
  audio.unlock(audioCtx);
  synth.attach(audioCtx);
  applySound();
}

function applySound(): void {
  audio.setSound(prefs.sound);
  synth.setMuted(!prefs.sound);
  music.setMuted(!prefs.sound);
}

function suspendAudio(): void {
  audio.setThrustLevel(0);
  if (audioCtx && audioCtx.state === "running") void audioCtx.suspend().catch(() => {});
}

function resumeAudio(): void {
  if (audioCtx && audioCtx.state !== "running") void audioCtx.resume().catch(() => {});
}

/** Buttons whose press starts a flight: they choose the flight track themselves. */
const launchesFlight = (el: Element | null): boolean => el === ui.launchBtn || el === ui.againBtn || el === ui.restartBtn;

/**
 * A real gesture (pointer, touch or key) lets the score start: the menu
 * theme on the home, or a track a refused play left waiting. A press that
 * launches a flight is left to the launch, which starts the battle theme in
 * the same gesture (no menu blip first). Registered before every other
 * listener so it always runs inside the gesture.
 */
function onGesture(e: Event): void {
  if (e.type === "keydown") {
    const k = e as KeyboardEvent;
    if (k.repeat || k.code === "Escape") return;
    if (isActivation(k.code) && state !== "playing") {
      const t = document.activeElement;
      if (!t || !buttons.has(t as HTMLElement) || launchesFlight(t)) return;
    }
  } else {
    const t = e.target as Element | null;
    const b = t && typeof t.closest === "function" ? t.closest("button") : null;
    if (b && launchesFlight(b)) return;
  }
  music.gesture();
}
for (const type of ["pointerdown", "touchend", "keydown"]) document.addEventListener(type, onGesture, true);

// ------------------------------------------------------------- presenting ---

/** A popups sink: the engine's graze "+N" goes nowhere while the FOCUS label shows. */
const NO_POPUPS = { spawn: () => {} } as unknown as Popups;

/**
 * The FOCUS label is on screen for this flight (FOCUS 1/2, 2/2 or SLOW MOTION).
 * While it is, the engine's floating graze points are not drawn (lab only):
 * they sat on the pilot and on the label. The points are still paid.
 */
const focusCueShows = (r: LabRun | null): boolean =>
  r !== null && r.world.phase === "playing" && focusCue(r.focus, r.world.time) !== null;

/**
 * Engine events: the shipping presentation (feel, Overdrive fx, death moment)
 * plus the main game's particles and sounds for the events the lab can meet,
 * and bounded distortion rings on big blasts. `quiet` = the start-screen demo:
 * no sound, no hit stop. `quietGraze`: the FOCUS label shows, so a graze keeps
 * its spark, sound and score but not its floating "+N".
 */
function presentEngine(w: World, quiet: boolean, quietGraze = false): void {
  if (w.events.length === 0) return;
  const ctx = fxContext(w, quiet);
  const grazeCtx: FxContext = quietGraze ? { ...ctx, popups: NO_POPUPS } : ctx;
  const frameView = viewFrame(w, 1);
  if (quiet) {
    for (const e of w.events) {
      if (e.type === "droneKilled") particles.burst(e.x, e.y, [PALETTE.redBright, PALETTE.gold], 10, 4, 0.45, 0.1);
      else if (e.type === "droneSpawn") particles.burst(e.x, e.y, [PALETTE.redBright, PALETTE.redDark], 8, 2.5, 0.35, 0.08);
      else if (e.type === "death") particles.burst(e.x, e.y, [PALETTE.gold, PALETTE.redBright, PALETTE.white], 40, 8, 1, 0.16);
    }
    w.events.length = 0;
    return;
  }
  feel.primeFire(w.events);
  for (const e of w.events) {
    overdriveFx.onEvent(e, ctx);
    feel.onEvent(e, e.type === "graze" ? grazeCtx : ctx);
    deathFx.onEvent(e, ctx);
    switch (e.type) {
      case "droneKilled":
        synth.chainTick(w.chainCount);
        break;
      case "graze":
        view.grazeWake();
        break;
      case "mineExploded":
        particles.burst(e.x, e.y, ["#ff8844", PALETTE.gold, PALETTE.redBright], 26, 7, 0.8, 0.15);
        particles.impactFlash(e.x, e.y, 0.85, PALETTE.white);
        view.ripple(frameView, e.x, e.y, 2.2, 0.8);
        audio.mineBoom();
        break;
      case "pickup":
        particles.burst(e.x, e.y, [POWER_COLORS[e.power], PALETTE.white], 12, 3.5, 0.5, 0.1);
        if (!feel.pickupLabelSuppressed(w.events, e.power, ctx) && !feel.firePopQuiet(ctx)) {
          popups.spawn(e.x, e.y, POWER_NAMES[e.power].toUpperCase(), POWER_COLORS[e.power], 0.32);
          popups.spawn(e.x, e.y - 0.55, POWER_HINTS[e.power], POWER_COLORS[e.power], 0.22, 1.7);
        }
        audio.pickup();
        break;
      case "pickupExpire":
        particles.burst(e.x, e.y, [PALETTE.bronze], 8, 2, 0.35, 0.08);
        break;
      case "shieldUp":
        audio.shieldUp();
        break;
      case "starshellUp":
        particles.burst(w.ship.x, w.ship.y, [PALETTE.starshell, PALETTE.goldPale, PALETTE.white], 20, 5, 0.6, 0.12);
        if (!feel.firePopQuiet(ctx)) popups.spawn(w.ship.x, w.ship.y + 1.3, "RAM THEM!", PALETTE.starshell, 0.5, 1.4);
        audio.starshellUp();
        break;
      case "shieldDetonate":
        particles.burst(e.x, e.y, [PALETTE.shield, PALETTE.white], 30, 8, 0.8, 0.14);
        view.ripple(frameView, e.x, e.y, 1.8, 0.7);
        audio.shieldDetonate();
        break;
      case "shockwave":
        particles.burst(e.x, e.y, [PALETTE.gold, PALETTE.goldPale], 26, 8, 0.7, 0.14);
        particles.impactFlash(e.x, e.y, 0.9, PALETTE.white);
        view.ripple(frameView, e.x, e.y, POWERS.shockwave.waveMaxRadius, 1.2);
        audio.shockwave();
        break;
      case "pulseCharge":
        audio.pulseCharge(POWERS.pulse.chargeTime);
        break;
      case "pulseFire":
        particles.burst(e.x, e.y, [PALETTE.pulse, PALETTE.white], 10, 4, 0.4, 0.1);
        view.ripple(frameView, e.x, e.y, 2.4, 0.8);
        audio.pulseFire();
        break;
      case "afterburnerCharge":
        audio.pulseCharge(POWERS.afterburner.chargeTime);
        break;
      case "dash":
        audio.dash();
        break;
      case "dashGrace":
        popups.spawn(w.ship.x, w.ship.y + 1.3, "UNTOUCHABLE", PALETTE.afterburner, 0.38, 1.0);
        break;
      case "freeze":
        particles.burst(e.x, e.y, [PALETTE.freeze, PALETTE.white], 24, 6, 0.7, 0.12);
        view.ripple(frameView, e.x, e.y, 2.6, 0.6);
        audio.freeze();
        break;
      case "missilesFire":
        audio.missilesFire();
        break;
      case "missileBlast":
        particles.burst(e.x, e.y, [PALETTE.missiles, PALETTE.gold, "#ff9966"], 14, 4.5, 0.5, 0.11);
        audio.missileBlast();
        break;
      case "assembly": {
        const label = { lance: "LANCE", wheel: "WHEEL", hunter: "HUNTER", bomb: "BOMB" }[e.kind];
        popups.spawn(e.x, e.y, label, PALETTE.redBright, 0.4, 1.0);
        audio.assemblyForm();
        break;
      }
      case "assemblyBurst":
        particles.burst(
          e.x,
          e.y,
          e.kind === "bomb" ? ["#ffee55", PALETTE.gold, PALETTE.white] : [PALETTE.redBright, "#ffaa33", PALETTE.white],
          e.kind === "bomb" ? 40 : 22,
          e.kind === "bomb" ? 8 : 5,
          0.7,
          0.13,
        );
        if (e.kind === "bomb") view.ripple(frameView, e.x, e.y, 2.4, 0.9);
        audio.mineBoom();
        break;
      case "autocannonFire":
        audio.autocannonFire();
        break;
      case "vortexOpen":
        particles.burst(e.x, e.y, [PALETTE.vortex, "#c4b8ff"], 14, 3, 0.5, 0.1);
        audio.vortexOpen();
        break;
      case "vortexCollapse":
        particles.burst(e.x, e.y, [PALETTE.vortex, PALETTE.white, "#c4b8ff"], 32, 8, 0.85, 0.15);
        particles.impactFlash(e.x, e.y, 1.0, PALETTE.white);
        view.ripple(frameView, e.x, e.y, 3, 1.2);
        audio.vortexCollapse();
        break;
      case "arcZap":
        particles.burst(e.x, e.y, [PALETTE.arc, PALETTE.white, "#c8f0ff"], 14, 5, 0.55, 0.1);
        audio.arcZap();
        break;
      case "arcFizzle":
        particles.burst(e.x, e.y, [PALETTE.arc, "#a8d8ff"], 10, 3, 0.35, 0.08);
        audio.arcFizzle();
        break;
      case "chainBonus":
        if (!feel.firePopQuiet(ctx)) feel.countPop(ctx, "chain", e.count, e.x, e.y);
        audio.chainBonus();
        break;
      case "pulseMultiKill":
        if (!feel.firePopQuiet(ctx)) feel.countPop(ctx, "pulse", e.hits, e.x, e.y);
        audio.chainBonus();
        break;
      case "droneSpawn":
        particles.burst(e.x, e.y, [PALETTE.redBright, PALETTE.redDark], 8, 2.5, 0.35, 0.08);
        break;
      case "ringWarning":
        audio.ringWarning();
        break;
      case "razorUp":
        if (!feel.firePopQuiet(ctx)) popups.spawn(w.ship.x, w.ship.y + 1.2, "RAZOR", PALETTE.razor, 0.5, 1.1);
        audio.starshellUp();
        break;
      case "thunderCharge":
        audio.pulseCharge(POWERS.thunder.chargeTime);
        break;
      case "thunderFire":
        audio.thunderRay();
        break;
      case "thunderHop":
        audio.thunderHop();
        break;
      case "cloakUp":
        if (!feel.firePopQuiet(ctx)) popups.spawn(w.ship.x, w.ship.y + 1.2, "CLOAK", PALETTE.cloak, 0.5, 1.1);
        audio.shieldUp();
        break;
      case "cloakDown":
        audio.shockwave();
        break;
      case "ionCharge":
        audio.pulseCharge(POWERS.ion.chargeTime);
        break;
      case "ionPulse":
        particles.burst(e.x, e.y, [PALETTE.ion, PALETTE.white], 14, 5, 0.5, 0.1);
        view.ripple(frameView, e.x, e.y, 2.6, 0.8);
        audio.shockwave();
        break;
      case "howlersUp":
        if (!feel.firePopQuiet(ctx)) popups.spawn(w.ship.x, w.ship.y + 1.2, "HOWLERS", PALETTE.howlers, 0.5, 1.1);
        audio.assemblyForm();
        break;
      case "death":
        particles.burst(e.x, e.y, [PALETTE.gold, PALETTE.redBright, PALETTE.white], 60, 9, 1.2, 0.18);
        audio.death();
        break;
      default:
        break;
    }
  }
  w.events.length = 0;
}

/** Lab events: the charger, FOCUS, rhythm beats, hit stop and the rivalry. */
function presentLab(r: LabRun, quiet: boolean): void {
  if (r.events.length === 0) return;
  const w = r.world;
  const f = viewFrame(w, 1);
  const say = !quiet;
  for (const e of r.events) presentLabEvent(e, r, f, say);
  r.events.length = 0;
}

function presentLabEvent(e: LabEvent, r: LabRun, f: ViewFrame, say: boolean): void {
  const w = r.world;
  switch (e.type) {
    case "streak":
      // the label over the pilot (FOCUS 1/2) comes from the real state; the
      // drone just passed gets a short blue mark so the link is obvious
      view.grazeWake();
      if (e.drone) view.markDrone(e.drone);
      if (say) {
        synth.graze(e.n);
        if (!grazeExplained && e.n === 1 && r.focus.phase === "idle" && !ui.toastBusy) {
          grazeExplained = true;
          ui.toast(GRAZE_TOAST, 2.6);
        }
      }
      break;
    case "focusOn":
      // FOCUS 2/2 then SLOW MOTION over the pilot: no extra popup or toast
      particles.burst(w.ship.x, w.ship.y, ["#8fd3ff", "#cfeeff", PALETTE.white], 28, 7, 0.6, 0.12);
      view.focusWave(f, w.ship.x, w.ship.y);
      ui.hideToast(GRAZE_TOAST); // the first line has done its job: never two instructions at once
      if (say) synth.focusOn();
      break;
    case "focusOff":
      if (w.phase !== "playing") break; // ran out during the death moment: nothing to release
      view.focusRelease(f, w.ship.x, w.ship.y);
      if (say) synth.focusOff();
      break;
    case "focusReady":
      if (say) synth.focusReady();
      break;
    case "chargerWarn":
      if (say) synth.chargerWarn();
      break;
    case "chargerWindup":
      if (say) synth.chargerWindup(CHARGER.windupTime);
      break;
    case "chargerLock":
      if (e.first && w.phase === "playing") popups.spawn(w.ship.x, w.ship.y - 1.0, "SIDESTEP", PALETTE.white, 0.42, Math.min(1.2, e.lockTime));
      if (say) synth.chargerLock();
      break;
    case "chargerDash":
      if (say) synth.chargerDash();
      break;
    case "chargerImpact":
      particles.burst(e.x, e.y, [PALETTE.redBright, PALETTE.white], 14, 5, 0.5, 0.1);
      if (say) synth.chargerImpact();
      break;
    case "chargerCombo": {
      const size = Math.min(0.75, 0.42 + e.kills * 0.03);
      popups.spawn(e.x, e.y + 0.7, `CHARGER ×${e.kills}`, PALETTE.gold, size, 1.25);
      particles.burst(e.x, e.y, [PALETTE.gold, PALETTE.goldPale, PALETTE.white], 16 + Math.min(24, e.kills * 2), 6, 0.7, 0.13);
      view.ripple(f, e.x, e.y, Math.min(4, 1.6 + e.kills * 0.2), 1);
      if (say) synth.combo(e.kills);
      break;
    }
    case "chargerDown":
      popups.spawn(e.x, e.y + 0.6, `CHARGER DOWN +${e.points.toLocaleString()}`, PALETTE.gold, 0.45, 1.2);
      particles.burst(e.x, e.y, [PALETTE.redBright, PALETTE.gold, PALETTE.white], 36, 8, 0.9, 0.15);
      view.ripple(f, e.x, e.y, 2.4, 1);
      if (say) synth.burst();
      break;
    case "chargerGone":
      break;
    case "hint":
      if (say) ui.toast(e.text, 6);
      break;
    case "banner":
      if (say) ui.showBanner(e.title, e.sub, e.tone);
      break;
    case "phase":
    case "pair":
      break;
    case "reliefDrop":
      particles.burst(e.x, e.y, [PALETTE.gold, PALETTE.white], 14, 3, 0.5, 0.1);
      break;
    case "hitStop":
      if (say) {
        holdSim(e.ms);
        synth.burst();
      }
      break;
    case "split": {
      const ahead = e.delta >= 0;
      const sign = ahead ? "+" : "-";
      view.splitChip(`${fmtTime(e.at)}  ${sign}${fmtPts(Math.abs(e.delta))} vs best run`, ahead ? PALETTE.gold : PALETTE.redBright);
      if (say) synth.splitCue(ahead);
      break;
    }
    case "rivalCue":
      if (say) synth.rivalCue();
      break;
    case "ramOn":
      break; // the engine's starshellUp already shows RAM THEM! with its own sound
    case "ramHit":
      // short, bright, at the contact point: the ram landed
      particles.burst(e.x, e.y, [PALETTE.starshell, PALETTE.white, PALETTE.goldPale], e.charger ? 30 : 12, e.charger ? 7 : 5, 0.45, 0.1);
      particles.impactFlash(e.x, e.y, e.charger ? 1 : 0.6, PALETTE.white);
      view.ramHit(f, e.x, e.y, e.charger);
      if (say) {
        synth.ramHit(e.n, e.charger);
        if (e.charger) holdSim(50);
      }
      break;
    case "ramTick":
      if (say) synth.ramTick(e.left);
      break;
    case "ramOff":
      view.ramOff(f, w.ship.x, w.ship.y);
      if (e.hits >= 3) popups.spawn(w.ship.x, w.ship.y + 1.2, `RAM ×${e.hits}`, PALETTE.starshell, 0.46, 1.1);
      if (say) synth.ramOff();
      break;
    case "rivalPassed":
      if (!e.practice) {
        popups.spawn(w.ship.x, w.ship.y + 1.4, "NEW BEST TODAY", PALETTE.gold, 0.6, 1.6);
        particles.burst(w.ship.x, w.ship.y, [PALETTE.gold, PALETTE.goldPale, PALETTE.white], 36, 6, 0.9, 0.14);
        if (say) synth.newBest();
      } else {
        // practice never claims a best: a muted, blue note only
        popups.spawn(w.ship.x, w.ship.y + 1.3, "ABOVE DAILY BEST · PRACTICE", PRACTICE_BLUE, 0.34, 1.3);
        if (say) synth.rivalCue();
      }
      break;
  }
}

// ---------------------------------------------------------------- flow ---

const PRACTICE_BLUE = "#8fd3ff";
const RUNS = DAILY.attempts;
const STAGED_TITLE: Record<StagedKind, string> = { crossfire: "CROSSFIRE", net: "THE NET", stampede: "STAMPEDE" };
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Today's three staged attacks, in flying order (the home's course line and Help). */
function courseStages(date: string): string[] {
  const p = planForDay(date);
  return [p.staged, p.staged2, p.intenseStaged].map((k) => STAGED_TITLE[k]);
}

/** Today's course identity in a sentence (Help). */
function courseLine(date: string): string {
  return `Today's course: ${courseStages(date).join(" · ")}`;
}

const COUNT_WORD = ["No", "One", "Two", "Three", "Four", "Five"];
const countWord = (n: number): string => COUNT_WORD[n] ?? String(n);

/**
 * The home's goal sentence, from the real Daily: a fresh day, runs left with
 * no score yet (a forfeit or an unfinished run is never a best), a real best
 * to beat (0 included), or the spent Daily with its best or no score.
 */
function homeGoal(day: DailyDay): HomeGoal {
  const left = launchesLeft(day);
  const win = winningRun(day);
  const best = win ? fmtPts(win.result!.score) : null;
  if (left === 0) {
    return { lead: best !== null ? `Best today ${best}.` : "No score today.", aim: "Practice is unscored.", tone: "done" };
  }
  if (left === RUNS) return { lead: `${countWord(RUNS)} runs.`, aim: "Your best score counts.", tone: "fresh" };
  const runs = left === 1 ? "Last run." : `${countWord(left)} runs left.`;
  if (best !== null) return { lead: runs, aim: `Beat ${best}.`, tone: "target" };
  return { lead: runs, aim: left === 1 ? "Set your score." : "Set your first score.", tone: "fresh" };
}

/** One tactical hint for the next launch: controls first, then the charger, then FOCUS; the reset once spent. */
function homeTip(left: number, touch: boolean, reset: string | null): string {
  if (left === 0) return reset ?? "";
  if (left === RUNS) return touch ? "Drag anywhere to dodge." : "Drag or use arrows to dodge.";
  if (left === 1) return "Fly close past two drones to slow the swarm.";
  return "Dodge when the red line turns solid.";
}

/** Slot labels of a date: scores, forfeits, an unfinished (reloaded or quit) run, open slots (a dash). */
function slotViews(day: DailyDay, currentId: string | null): SlotView[] {
  const used = counted(day);
  const win = winningRun(day);
  const out: SlotView[] = [];
  for (let n = 1; n <= RUNS; n++) {
    const a = used[n - 1];
    if (!a) {
      out.push({ n, state: n === used.length + 1 ? "next" : "open", text: OPEN_SLOT, best: false, current: false });
      continue;
    }
    const text = a.status === "done" ? fmtPts(a.result!.score) : a.status === "forfeit" ? "Forfeit" : "Unfinished";
    out.push({ n, state: a.status === "flying" ? "flying" : a.status, text, best: a === win, current: a.id === currentId });
  }
  return out;
}

const scoredLabel = (n: number): string => (n === RUNS ? `FINAL SHOT · ${n}/${RUNS}` : `LAUNCH · ${n}/${RUNS}`);
const PRACTICE_LABEL = "PRACTICE";
const PRACTICE_ARIA = "Fly unscored practice on today's course. Nothing is saved.";

/** The main button's spoken name: the run, the target to beat, what practice means. */
function scoredAria(n: number, day: DailyDay): string {
  const win = winningRun(day);
  const target = win ? ` Best so far ${fmtPts(win.result!.score)}.` : "";
  return `Launch scored run ${n} of ${RUNS}${n === RUNS ? ", your final shot today" : ""}.${target}`;
}

function homeView(date: string): HomeView {
  const day = book.read(date);
  const left = launchesLeft(day);
  const n = RUNS - left + 1;
  const reset = left > 0 ? null : `Next daily in ${resetIn(Date.now())}.`;
  return {
    day: `${dayLabel(date).toUpperCase()} · LOCAL DAILY`,
    stages: courseStages(date),
    goal: homeGoal(day),
    tip: homeTip(left, isTouch(), reset),
    slots: slotViews(day, null),
    launchLabel: left > 0 ? scoredLabel(n) : PRACTICE_LABEL,
    launchAria: left > 0 ? scoredAria(n, day) : PRACTICE_ARIA,
    sessionOnly: !book.persistent,
    course: courseLine(date),
    reset,
  };
}

/** Redraw the home for the date it shows (or a new date after midnight). */
function renderHome(): void {
  const v = homeView(homeDate);
  homeMode = launchesLeft(book.read(homeDate)) > 0 ? "scored" : "practice";
  ui.renderHome(v);
}

const ready = (): boolean => uiTime - screenAt >= DAILY.pressGuard;
const markScreen = (): void => {
  screenAt = uiTime;
};

/** Start a flight that is already debited (scored) or unscored practice. */
function startFlight(date: string, attempt: Attempt | null, day: DailyDay): void {
  ensureAudio();
  synth.hush();
  synth.uiTap();
  // the battle theme from its first bar, inside the launch gesture
  music.setHeld(false);
  music.play("flight");
  music.gesture();
  flight = { date, attempt };
  run = new LabRun({
    viewW: renderer.viewW,
    viewH: renderer.viewH,
    date,
    records: recordsFor(day, attempt?.id),
    practice: attempt === null,
  });
  particles.clear();
  popups.clear();
  view.clear();
  feel.resetKillPopBudget();
  accumulator = 0;
  simHoldUntil = 0;
  state = "playing";
  if (attempt) {
    const finalShot = attempt.n === RUNS;
    ui.showHud(`RUN ${attempt.n}/${RUNS} · LOCAL DAILY`, finalShot ? "last-shot" : "daily", !book.persistent);
    if (finalShot) ui.showBanner("FINAL SHOT", "Run 3 of 3. Your best score counts.", "big", 2.6);
  } else {
    ui.showHud("PRACTICE · UNSCORED", "practice", !book.persistent);
    ui.showBanner("PRACTICE", "Unscored. Same course, nothing saved.", "lull", 2.4);
  }
  input.release();
  input.enabled = true;
  resumeAudio();
  last = performance.now();
}

/**
 * The one way into a flight. `expected` is what the pressed button showed:
 * if the Daily changed since (a new date, a run flown in another tab), the
 * screen refreshes instead and nothing launches. A scored run is debited on
 * takeoff; a fourth scored launch is refused by the book itself.
 */
function launchAs(expected: PrimaryMode, shownDate: string): boolean {
  const date = patrolDateStr();
  if (date !== shownDate || expected === "home") return false;
  const day = book.read(date);
  const mode: PrimaryMode = launchesLeft(day) > 0 ? "scored" : "practice";
  if (mode !== expected) return false;
  if (mode === "practice") {
    startFlight(date, null, day);
    return true;
  }
  const res = book.launch(date);
  if (!res.ok) return false;
  startFlight(date, res.attempt, res.day);
  return true;
}

function launchFromHome(): void {
  if (state !== "menu" || ui.helpOpen) return;
  if (!ready()) {
    music.gesture(); // too early to launch, but a real press: the home theme may start
    return;
  }
  if (launchAs(homeMode, homeDate)) return;
  music.gesture();
  // the Daily moved under this screen: show it as it is now, launch nothing
  homeDate = patrolDateStr();
  renderHome();
  markScreen();
  ui.toast("Today's Daily changed. Check it, then launch.", 3);
}

function pause(): void {
  if (state !== "playing") return;
  state = "paused";
  input.enabled = false;
  input.release();
  music.setHeld(true);
  audio.setThrustLevel(0);
  const a = flight?.attempt ?? null;
  ui.showPause(a ? `RUN ${a.n} OF ${RUNS} · PAUSING NEVER USES A RUN` : "PRACTICE · UNSCORED", a !== null, a?.n ?? 0);
  markScreen();
}

function resume(): void {
  if (state !== "paused") return;
  state = "playing";
  ui.hidePause();
  input.release();
  input.enabled = true;
  resumeAudio();
  music.setHeld(false);
  accumulator = 0;
  last = performance.now();
}

function askForfeit(): void {
  const a = flight?.attempt;
  if (state !== "paused" || !a || ui.confirming || !ready()) return;
  ui.showConfirm(a.n);
  markScreen();
}

function keepFlying(): void {
  if (state !== "paused" || !ui.confirming) return;
  ui.hideConfirm();
  markScreen();
}

/** Deliberate forfeit, confirmed: the slot stays used and scores nothing. */
function confirmForfeit(): void {
  const f = flight;
  if (state !== "paused" || !ui.confirming || !f?.attempt || !ready()) return;
  book.forfeit(f.date, f.attempt.id);
  goHome();
}

function goHome(): void {
  state = "menu";
  input.enabled = false;
  input.release();
  run = null;
  flight = null;
  particles.clear();
  popups.clear();
  view.clear();
  synth.hush();
  audio.setThrustLevel(0);
  music.setHeld(false);
  music.play("menu");
  demo = new Demo(renderer.viewW, renderer.viewH);
  homeDate = patrolDateStr();
  renderHome();
  ui.showStart();
  markScreen();
}

/** Score-first line under the big number: the gap to the best, never a made-up figure. */
function gapLine(s: RecapStats, f: Flight, left: number): { text: string; up: boolean } {
  const prev = s.prevBestScore;
  if (!f.attempt) {
    if (prev <= 0) return { text: "Practice: unscored, nothing saved.", up: false };
    if (s.score > prev) return { text: `${fmtPts(s.score - prev)} above your daily best. Practice: not saved.`, up: true };
    return { text: `${fmtPts(prev - s.score)} short of your daily best ${fmtPts(prev)}. Practice: not saved.`, up: false };
  }
  const runsLeft = left > 0 ? ` ${plural(left, "run", "runs")} left.` : "";
  if (prev <= 0) return { text: `On the board: ${fmtPts(s.score)}.${runsLeft}`, up: s.score > 0 };
  if (s.score > prev) return { text: `New best: +${fmtPts(s.score - prev)} over ${fmtPts(prev)}.${runsLeft}`, up: true };
  if (s.score === prev) return { text: `Tied your best ${fmtPts(prev)}. The earlier run keeps it.${runsLeft}`, up: false };
  return { text: `${fmtPts(prev - s.score)} short of your best ${fmtPts(prev)}.${runsLeft}`, up: false };
}

function splitsLine(s: RecapStats): string | null {
  if (s.vsBest.length === 0) return null;
  const parts = s.vsBest.map((v) => `${fmtTime(v.at)} ${v.delta >= 0 ? "+" : "-"}${fmtPts(Math.abs(v.delta))}`);
  return `vs best run: ${parts.join(" · ")}`;
}

function endFlight(r: LabRun): void {
  const f = flight!;
  state = "recap";
  input.enabled = false;
  input.release();
  audio.setThrustLevel(0);
  music.setDuck(false);
  music.play("dead"); // the game's own game-over theme, from its start
  const stats = r.recap();
  let day: DailyDay;
  let closedElsewhere = false;
  if (f.attempt) {
    // the result attaches to its own slot on its launch date, once
    const res = book.finish(f.date, f.attempt.id, r.record(Date.now()), stats.bestBait >= 3);
    day = res.day;
    closedElsewhere = !res.applied;
  } else {
    day = book.read(f.date); // practice reads, never writes
  }
  const left = launchesLeft(day);
  const win = winningRun(day);
  const isWin = f.attempt !== null && win?.id === f.attempt.id;
  const gap = gapLine(stats, f, left);
  let kicker: string;
  let tone: RecapView["tone"];
  if (!f.attempt) {
    kicker = "PRACTICE · UNSCORED";
    tone = "practice";
  } else if (isWin && stats.prevBestScore > 0 && stats.score > stats.prevBestScore) {
    kicker = `NEW BEST · RUN ${f.attempt.n} OF ${RUNS}`;
    tone = "best";
  } else {
    kicker = f.attempt.n === RUNS ? `FINAL SHOT · RUN ${RUNS} OF ${RUNS}` : `RUN ${f.attempt.n} OF ${RUNS} · LOCAL DAILY`;
    tone = left === 0 ? "final" : "daily";
  }
  let final: string | null = null;
  if (left === 0) {
    const reset = `Next daily in ${resetIn(Date.now())}.`;
    final = win ? `Daily complete. Best ${fmtPts(win.result!.score)} from run ${win.n}. ${reset}` : `Daily complete. No score today. ${reset}`;
  }
  const rv: RecapView = {
    kicker,
    tone,
    stats,
    gap: closedElsewhere ? "This run was already closed in another tab: nothing new was saved." : gap.text,
    gapUp: !closedElsewhere && gap.up,
    splits: splitsLine(stats),
    slots: slotViews(day, f.attempt?.id ?? null),
    takeaway: takeaway(stats),
    final,
    ...recapPrimary(f, day),
  };
  ui.showRecap(rv);
  markScreen();
}

/** The recap's main button: next scored run, practice (focus stays on Home), or Home on a new date. */
function recapPrimary(f: Flight, day: DailyDay): Pick<RecapView, "primaryLabel" | "primaryAria" | "focus" | "hint"> {
  if (patrolDateStr() !== f.date) {
    recapMode = "home";
    return { primaryLabel: "HOME · NEW DAY", primaryAria: "A new daily started. Go home to see it.", focus: "primary", hint: "A new daily is ready." };
  }
  const left = launchesLeft(day);
  if (left > 0) {
    const n = RUNS - left + 1;
    recapMode = "scored";
    return { primaryLabel: scoredLabel(n), primaryAria: scoredAria(n, day), focus: "primary", hint: "Space or Enter: next run" };
  }
  recapMode = "practice";
  if (!f.attempt) {
    return { primaryLabel: "PRACTICE AGAIN", primaryAria: PRACTICE_ARIA, focus: "primary", hint: "Space or Enter: practice again" };
  }
  return { primaryLabel: PRACTICE_LABEL, primaryAria: PRACTICE_ARIA, focus: "home", hint: "Practice flies today's course and saves nothing." };
}

function refreshRecapPrimary(): void {
  if (!flight) return;
  const p = recapPrimary(flight, book.read(flight.date));
  ui.setRecapPrimary(p.primaryLabel, p.primaryAria, p.hint);
}

/** The recap's main button, pressed: only ever what it showed. */
function recapGo(): void {
  if (state !== "recap" || !flight) return;
  if (!ready()) {
    music.gesture(); // a real press: a refused recap theme may start
    return;
  }
  if (recapMode === "home") {
    goHome();
    return;
  }
  if (launchAs(recapMode, flight.date)) return;
  music.gesture();
  refreshRecapPrimary();
  markScreen();
}

/** Keyboard on the recap with no button focused: only the same kind of run as the one just flown. */
function recapKey(): void {
  if (!flight) return;
  const same: PrimaryMode = flight.attempt ? "scored" : "practice";
  if (recapMode === same) recapGo();
}

/** Once a second: a new date or a moved countdown refreshes what is on screen. */
function clockTick(): void {
  if (uiTime - clockCheckAt < 1) return;
  clockCheckAt = uiTime;
  if (state === "menu") {
    const today = patrolDateStr();
    if (today !== homeDate) {
      homeDate = today;
      markScreen(); // the button just changed under the pointer: no press carries over
    }
    renderHome();
  } else if (state === "recap" && flight && recapMode !== "home" && patrolDateStr() !== flight.date) {
    refreshRecapPrimary();
    markScreen();
  }
}

// ---------------------------------------------------------------- input ---

const isActivation = (code: string): boolean => code === "Space" || code === "Enter" || code === "NumpadEnter";

/**
 * Space and Enter outside a flight act once, on the key going down, through
 * the same guarded handlers as a click: a key repeat never acts, a key held
 * since before the screen appeared never acts (it would need a fresh
 * keydown), and the browser's own keyup click is cancelled so nothing fires
 * twice. With no button focused, home launches what its button shows and the
 * recap only repeats the same kind of run.
 */
document.addEventListener(
  "keydown",
  (e) => {
    if (!isActivation(e.code)) return;
    if (e.repeat) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (state === "playing") return;
    e.preventDefault();
    e.stopPropagation();
    const t = (e.target ?? document.activeElement) as HTMLElement | null;
    const btn = t && buttons.has(t) ? (t as HTMLButtonElement) : null;
    if (btn) {
      if (!btn.hidden) btn.click();
    } else if (state === "menu") {
      if (!ui.helpOpen) launchFromHome(); // with Help open only its focused buttons act
    } else if (state === "recap") {
      recapKey();
    }
  },
  true,
);
document.addEventListener(
  "keyup",
  (e) => {
    if (isActivation(e.code) && state !== "playing") e.preventDefault();
  },
  true,
);
window.addEventListener("blur", () => {
  if (state === "playing") pause();
});

input.base.onPause = () => {
  if (state === "menu" && ui.helpOpen) closeHelp();
  else if (state === "playing") pause();
  else if (state === "paused" && ui.confirming) keepFlying();
  else if (state === "paused") resume();
};

const tap = (el: HTMLElement, fn: () => void): void => {
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    fn();
  });
};
tap(ui.launchBtn, launchFromHome);
tap(ui.pauseBtn, pause);
tap(ui.resumeBtn, () => {
  if (!ui.confirming) resume();
});
// practice only: a scored run's pause card hides these and offers a deliberate forfeit instead
tap(ui.restartBtn, () => {
  if (state !== "paused" || !flight || flight.attempt || !ready()) return;
  const date = patrolDateStr();
  if (date !== flight.date) {
    goHome(); // a new day: the home shows it, nothing launches by itself
    return;
  }
  if (!launchAs("practice", date)) goHome();
});
tap(ui.homeBtn, () => {
  if (state === "paused" && flight && !flight.attempt) goHome();
});
tap(ui.forfeitBtn, askForfeit);
tap(ui.keepBtn, keepFlying);
tap(ui.confirmBtn, confirmForfeit);
tap(ui.againBtn, recapGo);
tap(ui.menuBtn, () => {
  if (state === "recap" && ready()) goHome();
});
function openHelp(): void {
  if (state !== "menu" || ui.helpOpen) return;
  renderHome();
  example.reset();
  ui.showHelp();
}

function closeHelp(): void {
  if (!ui.helpOpen) return;
  example.reset();
  ui.hideHelp();
  markScreen(); // the key or tap that closed Help never launches as well
}
tap(ui.helpBtn, openHelp);
tap(ui.helpCloseBtn, closeHelp);

/** Help's "See FOCUS": play (or replay) the example. Nothing else changes. */
function playExample(): void {
  if (state !== "menu" || !ui.helpOpen) return;
  example.start();
  ui.showExample(true);
}
tap(ui.seeFocusBtn, playExample);

/** Draw the example canvas at its css size (device pixels for the backing store). */
function drawExample(): void {
  const c = ui.focusExCanvas;
  const cssW = c.clientWidth || 320;
  const cssH = c.clientHeight || Math.round((cssW * 4.5) / 12);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const bw = Math.round(cssW * dpr);
  const bh = Math.round(cssH * dpr);
  if (c.width !== bw) c.width = bw;
  if (c.height !== bh) c.height = bh;
  const g = c.getContext("2d");
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  example.draw(g, cssW, cssH, reduced);
}

const buttons = new Set<HTMLElement>([
  ui.helpBtn,
  ui.helpCloseBtn,
  ui.seeFocusBtn,
  ui.launchBtn,
  ui.pauseBtn,
  ui.resumeBtn,
  ui.restartBtn,
  ui.homeBtn,
  ui.forfeitBtn,
  ui.keepBtn,
  ui.confirmBtn,
  ui.againBtn,
  ui.menuBtn,
  ui.soundBtn,
  ui.motionBtn,
]);
tap(ui.soundBtn, () => {
  prefs.sound = !prefs.sound;
  savePrefs();
  ui.setSound(prefs.sound);
  applySound();
});
tap(ui.motionBtn, () => {
  reduced = !reduced;
  prefs.reduced = reduced;
  savePrefs();
  ui.setReduced(reduced);
  if (reduced) view.clear();
});

canvas.addEventListener("contextmenu", (e) => e.preventDefault());
// the first real touch switches the control hint to the truthful one
window.addEventListener(
  "touchstart",
  () => {
    if (state === "menu") ui.setControls(true);
  },
  { passive: true },
);

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (state === "playing") pause();
    suspendAudio();
    music.setHidden(true);
  } else {
    resumeAudio();
    music.setHidden(false); // a paused flight stays held until Resume
    last = performance.now();
  }
});

function handleResize(): void {
  renderer.resize();
  measureSafeTop();
  view.clear();
  demo.resize(renderer.viewW, renderer.viewH);
  if (run) resizeWorld(run.world, renderer.viewW, renderer.viewH);
}
window.addEventListener("resize", handleResize);
window.visualViewport?.addEventListener("resize", handleResize);
window.addEventListener("orientationchange", () => setTimeout(handleResize, 100));

// ---------------------------------------------------------------- frame ---

function viewFrame(w: World, alpha: number): ViewFrame {
  const cssW = parseFloat(canvas.style.width) || canvas.clientWidth || 1;
  const cssH = parseFloat(canvas.style.height) || canvas.clientHeight || 1;
  return {
    cssW,
    cssH,
    dpr: canvas.width / cssW,
    viewW: w.viewW,
    viewH: w.viewH,
    uiTime,
    alpha,
    reduced,
    safeTop,
    simTime: w.time,
  };
}

function frame(now: number): void {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  uiTime += dt;
  const frozen = state === "paused";

  if (state === "menu") {
    demoAccumulator += dt;
    let n = 0;
    while (demoAccumulator >= FIXED_DT && n++ < 8) {
      demo.step();
      presentEngine(demo.run.world, true);
      presentLab(demo.run, true);
      demoAccumulator -= FIXED_DT;
    }
  } else if (state === "playing" && run) {
    if (uiTime < simHoldUntil) {
      accumulator = 0; // hit stop: no ticks, no banked catch-up
    } else {
      accumulator += dt;
      while (accumulator >= FIXED_DT) {
        run.step(input.sample());
        presentEngine(run.world, false, focusCueShows(run));
        presentLab(run, false);
        accumulator -= FIXED_DT;
        if (uiTime < simHoldUntil) {
          accumulator = 0;
          break;
        }
      }
    }
    const w = run.world;
    audio.setThrustLevel(w.phase === "playing" ? w.ship.thrusting : 0);
    music.setDuck(run.focus.phase === "active" && w.phase === "playing");
    if (w.phase === "dead") endFlight(run);
  }

  if (!frozen) {
    particles.update(dt);
    popups.update(dt);
    ui.update(dt);
  }

  const active = state === "menu" ? demo.run : run;
  if (active) {
    const w = active.world;
    const flying = state === "playing" || state === "paused";
    const alpha = state === "playing" ? accumulator / FIXED_DT : 1;
    if (!frozen) view.update(dt, w.ship, w.phase === "playing", state !== "recap" && active.focus.phase === "active");
    renderer.render(w, particles, popups, {
      alpha,
      uiTime,
      shakeEnabled: !reduced && state === "playing",
      showHud: flying,
      showShip: true,
      bestScore: run ? run.rival.prevBestScore : 0,
      daily: false,
      unranked: true,
      touch: state === "playing" ? input.stickView() : null,
      fx: null,
      flags: LAB_FLAGS,
      effects: effects(),
      pace: null,
      cosmetics: { trail: null },
    });
    const f = viewFrame(w, alpha);
    // Ram: the real Starshell timer, drawn on the pilot and under the clock while flying
    const ram: RamView | null = flying && run && run.ramLeft > 0 ? { left: run.ramLeft, full: run.ram.full } : null;
    // the start-screen demo shows the graze pips and the FOCUS ring too (it teaches two shaves)
    view.drawWorld(ctx2d, f, active.chargers, state === "recap" ? null : active.focus, w.ship, w.phase === "playing", w.drones, ram);
    // score target: today's best Daily score, shown once this flight is within reach of it
    const target = flying && run ? run.rival.target(w.score) : null;
    const marker: ScoreMarker | null = target
      ? { text: `${run!.rival.practice ? "DAILY BEST" : "TODAY'S BEST"} ${fmtPts(target.best)}`, k: target.k }
      : null;
    view.drawScreen(ctx2d, canvas, f, flying ? active.focus : null, marker, ram);
  }

  // Help's example: only while Help is open and once asked for
  if (state === "menu" && ui.helpOpen && example.shown) {
    example.update(dt);
    drawExample();
  }

  clockTick();
  music.update(dt);
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- boot ---

measureSafeTop();
ui.setControls(isTouch());
ui.setSound(prefs.sound);
ui.setReduced(reduced);
music.setMuted(!prefs.sound);
music.play("menu"); // waits for the first real gesture: no autoplay assumption
renderHome();
ui.showStart();
document.body.classList.remove("booting");
requestAnimationFrame(frame);
