/**
 * ORION Flight Lab entry: an unranked, offline build of the real game with
 * six prototype mechanics layered on top. It boots only from the lab's own
 * page (scripts/build-flight-lab.mjs), shares no code path with the shipping
 * entry, and never reaches the network, accounts, boards or the game's own
 * saved settings. Its records live under one lab-only storage key.
 */
import registry from "../../server/flags-registry.json";
import { AudioSystem } from "../audio";
import { FIXED_DT, PALETTE, POWERS, POWER_COLORS, POWER_HINTS, POWER_NAMES } from "../config";
import * as feel from "../feel";
import type { ClientFlags } from "../flags";
import * as deathFx from "../fx/deathFx";
import * as overdriveFx from "../fx/overdriveFx";
import { resizeWorld } from "../gameState";
import { isControlTarget } from "../input";
import { patrolDateStr } from "../patrolDate";
import { Particles } from "../particles";
import { Popups } from "../popups";
import { Renderer } from "../render";
import type { FxContext, World } from "../types";
import { Demo } from "./demo";
import type { LabEvent, RhythmPhase } from "./events";
import { LabSynth, type MusicIntensity } from "./labAudio";
import { LabInput } from "./labInput";
import { LabRun } from "./labSim";
import { LabUi } from "./labUi";
import { LabView, type ViewFrame } from "./labView";
import { bestScore, bestTime, cueLead, defaultLabStore, fmtTime, loadDay, saveDay, takeaway } from "./rivalry";
import { CHARGER, FOCUS, LAB_PREFS_KEY } from "./tuning";

type LabState = "menu" | "playing" | "paused" | "recap";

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
audio.musicEnabled = false; // the lab plays only its own synthesized score
audio.setAudioParams(LAB_FLAGS.audio);
const synth = new LabSynth();
const input = new LabInput(canvas);
const view = new LabView();
const ui = new LabUi();
const store = defaultLabStore();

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
const savePrefs = (): void => store.set(LAB_PREFS_KEY, JSON.stringify({ sound: prefs.sound, reduced: prefs.reduced }));

let state: LabState = "menu";
let demo = new Demo(renderer.viewW, renderer.viewH);
let run: LabRun | null = null;
let date = patrolDateStr();
let uiTime = 0;
let accumulator = 0;
let demoAccumulator = 0;
let simHoldUntil = 0;
let recapAt = 0;
let last = performance.now();
let audioCtx: AudioContext | null = null;
let focusExplained = false;
let grazeExplained = false;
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
}

function suspendAudio(): void {
  audio.setThrustLevel(0);
  if (audioCtx && audioCtx.state === "running") void audioCtx.suspend().catch(() => {});
}

function resumeAudio(): void {
  if (audioCtx && audioCtx.state !== "running") void audioCtx.resume().catch(() => {});
}

const INTENSITY: Record<RhythmPhase, MusicIntensity> = {
  launch: 1,
  learn: 2,
  staged: 3,
  lull: 0,
  intense: 3,
  pressure: 2,
  relief: 0,
};

// ------------------------------------------------------------- presenting ---

/**
 * Engine events: the shipping presentation (feel, Overdrive fx, death moment)
 * plus the main game's particles and sounds for the events the lab can meet,
 * and bounded distortion rings on big blasts. `quiet` = the start-screen demo:
 * no sound, no hit stop.
 */
function presentEngine(w: World, quiet: boolean): void {
  if (w.events.length === 0) return;
  const ctx = fxContext(w, quiet);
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
    feel.onEvent(e, ctx);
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
      view.grazeWake();
      if (say) {
        synth.graze(e.n);
        if (!grazeExplained && e.n === 1 && e.n < FOCUS.needed && !ui.toastBusy) {
          grazeExplained = true;
          ui.toast("Close shave! One more, past a different drone, triggers FOCUS.", 3.5);
        }
      }
      break;
    case "focusOn":
      popups.spawn(w.ship.x, w.ship.y + 1.2, "FOCUS", "#8fd3ff", 0.62, 1.3);
      particles.burst(w.ship.x, w.ship.y, ["#8fd3ff", "#cfeeff", PALETTE.white], 28, 7, 0.6, 0.12);
      view.focusWave(f, w.ship.x, w.ship.y);
      if (say) {
        synth.focusOn();
        if (!focusExplained) {
          focusExplained = true;
          ui.toast("FOCUS: two close shaves slow the whole swarm. You keep full speed.", 4.5);
        }
      }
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
      view.splitChip(`${fmtTime(e.at)}  ${sign}${Math.abs(e.delta).toLocaleString()} vs last flight`, ahead ? PALETTE.gold : PALETTE.redBright);
      if (say) synth.splitCue(ahead);
      break;
    }
    case "rivalCue":
      if (say) synth.rivalCue();
      break;
    case "rivalPassed":
      if (e.kind === "best") {
        popups.spawn(w.ship.x, w.ship.y + 1.4, "NEW BEST TODAY", PALETTE.gold, 0.6, 1.6);
        particles.burst(w.ship.x, w.ship.y, [PALETTE.gold, PALETTE.goldPale, PALETTE.white], 36, 6, 0.9, 0.14);
        if (say) synth.newBest();
      } else {
        popups.spawn(w.ship.x, w.ship.y + 1.3, "PAST YOUR LAST FLIGHT", PALETTE.goldPale, 0.36, 1.2);
        if (say) synth.rivalCue();
      }
      break;
  }
}

// ---------------------------------------------------------------- flow ---

function refreshTarget(): void {
  const day = loadDay(store, date);
  const best = bestTime(day);
  if (best <= 0) {
    ui.setTarget(null);
    return;
  }
  ui.setTarget(`Today's best ${fmtTime(best)} · ${bestScore(day).toLocaleString()} pts. Beat it.`);
}

function launch(): void {
  ensureAudio();
  synth.uiTap();
  date = patrolDateStr();
  const day = loadDay(store, date);
  run = new LabRun({ viewW: renderer.viewW, viewH: renderer.viewH, date, records: day });
  particles.clear();
  popups.clear();
  view.clear();
  feel.resetKillPopBudget();
  accumulator = 0;
  simHoldUntil = 0;
  state = "playing";
  ui.showHud();
  input.release();
  input.enabled = true;
  resumeAudio();
  synth.setPaused(false);
  synth.setPlaying(true);
  synth.setState(INTENSITY.launch, false, false);
  last = performance.now();
}

function pause(): void {
  if (state !== "playing") return;
  state = "paused";
  input.enabled = false;
  input.release();
  synth.setPaused(true);
  audio.setThrustLevel(0);
  ui.showPause();
}

function resume(): void {
  if (state !== "paused") return;
  state = "playing";
  ui.hidePause();
  input.release();
  input.enabled = true;
  resumeAudio();
  synth.setPaused(false);
  accumulator = 0;
  last = performance.now();
}

function goMenu(): void {
  state = "menu";
  input.enabled = false;
  input.release();
  run = null;
  particles.clear();
  popups.clear();
  view.clear();
  synth.setPlaying(false);
  synth.setPaused(false);
  audio.setThrustLevel(0);
  demo = new Demo(renderer.viewW, renderer.viewH);
  refreshTarget();
  ui.showStart();
}

function endFlight(r: LabRun): void {
  state = "recap";
  input.enabled = false;
  input.release();
  audio.setThrustLevel(0);
  const stats = r.recap();
  // re-read: another tab may have flown since this flight launched
  const day = loadDay(store, r.opts.date);
  const firstOfDay = day.flights.length === 0;
  day.flights.push(r.record(Date.now()));
  if (stats.bestBait >= 3) day.taught = true;
  saveDay(store, day);
  synth.setState(0, false, false);
  ui.showRecap({
    stats,
    bestTime: bestTime(day),
    newBest: stats.newBestTime,
    firstOfDay,
    takeaway: takeaway(stats),
  });
  recapAt = uiTime;
  heldAtRecap = new Set(heldKeys);
}

/** Fly Again: only from a fresh press, never a key still held from the flight. */
function flyAgain(): void {
  if (state !== "recap" || uiTime - recapAt < 0.35) return;
  launch();
}

// ---------------------------------------------------------------- input ---

const heldKeys = new Set<string>();
let heldAtRecap = new Set<string>();

document.addEventListener(
  "keydown",
  (e) => {
    const activation = e.code === "Space" || e.code === "Enter" || e.code === "NumpadEnter";
    if (activation && e.repeat) {
      // a held key never re-clicks Launch, Fly Again or Resume
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (state === "recap" && activation && document.activeElement !== ui.menuBtn) {
      e.preventDefault();
      e.stopPropagation();
      if (!heldAtRecap.has(e.code)) flyAgain();
    } else if (state === "menu" && activation && !isControlTarget(e.target)) {
      e.preventDefault();
      launch();
    }
    heldKeys.add(e.code);
  },
  true,
);
document.addEventListener("keyup", (e) => {
  heldKeys.delete(e.code);
  heldAtRecap.delete(e.code);
});
window.addEventListener("blur", () => {
  heldKeys.clear();
  if (state === "playing") pause();
});

input.base.onPause = () => {
  if (state === "playing") pause();
  else if (state === "paused") resume();
};

const tap = (el: HTMLElement, fn: () => void): void => {
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    fn();
  });
};
tap(ui.launchBtn, () => {
  if (state === "menu") launch();
});
tap(ui.pauseBtn, pause);
tap(ui.resumeBtn, resume);
tap(ui.restartBtn, () => {
  if (state === "paused") launch(); // an abandoned flight is never recorded
});
tap(ui.homeBtn, () => {
  if (state === "paused") goMenu();
});
tap(ui.againBtn, flyAgain);
tap(ui.menuBtn, () => {
  if (state === "recap") goMenu();
});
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
  } else {
    resumeAudio();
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
        presentEngine(run.world, false);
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
    const phase = run.director?.phase ?? "launch";
    synth.setState(INTENSITY[phase], run.focus.phase === "active", w.overdrive.hot);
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
    if (!frozen) view.update(dt, w.ship, w.phase === "playing");
    renderer.render(w, particles, popups, {
      alpha,
      uiTime,
      shakeEnabled: !reduced && state === "playing",
      showHud: flying,
      showShip: true,
      bestScore: run ? bestScore(run.rival.day) : 0,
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
    // the start-screen demo shows the graze pips and the FOCUS ring too (it teaches two shaves)
    view.drawWorld(ctx2d, f, active.chargers, state === "recap" ? null : active.focus, w.ship, w.phase === "playing");
    const target = flying && run ? run.rival.target(w.time) : null;
    const marker = target
      ? { label: target.kind === "best" ? "TODAY'S BEST" : "LAST FLIGHT", at: target.at, now: w.time, lead: cueLead(target.at) }
      : null;
    view.drawScreen(ctx2d, canvas, f, flying ? active.focus : null, marker);
  }

  synth.update();
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- boot ---

measureSafeTop();
ui.setControls(isTouch());
ui.setSound(prefs.sound);
ui.setReduced(reduced);
refreshTarget();
ui.showStart();
document.body.classList.remove("booting");
requestAnimationFrame(frame);
