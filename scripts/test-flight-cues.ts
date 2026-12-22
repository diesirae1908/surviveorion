/**
 * Where the Daily flight's words and FOCUS label land on the real screen: the
 * shipping Renderer, PatrolFlight and LabView, painting on a recording canvas at
 * real window sizes.
 *
 *  - stage titles and the first-pass line never touch the HUD (mutator name, wind
 *    warning, score block, pace chip, power timers), with notches and letterboxes;
 *  - the FOCUS label leaves the ship's own column when both spots there are taken
 *    and a spot beside it is clear, and stays put when nothing is clearly better;
 *  - scripted serpents and swarms curve the same way for every pilot.
 *
 * Text widths are an estimate (half an em per letter, a little wider than the real
 * font) and heights the full line box, so a pass here is on the safe side. The look
 * still needs a real browser.
 *
 *   node --import "$NODE_PATH/tsx/dist/loader.mjs" scripts/test-flight-cues.ts
 */
import { FIXED_DT, SHIP, SPAWNER } from "../src/config";
import { updateDrones, updateSpawner } from "../src/enemies";
import { clientFlagsSnapshot, rulesFromDefaults, type RunRules } from "../src/flags";
import { autopilot } from "../src/flightLab/autopilot";
import { spawnCharger } from "../src/flightLab/charger";
import { labRng } from "../src/flightLab/director";
import { CUE_LINE_WEIGHT, cuePenalty, placeCue, placeCueAround, type CueBox, type CueCircle, type CueSegment } from "../src/flightLab/focusCue";
import { LabView } from "../src/flightLab/labView";
import { CHARGER } from "../src/flightLab/tuning";
import { createWorld } from "../src/gameState";
import { hashString, rand, setRunSeed, simRand, withSimRandom } from "../src/math";
import { getMutatorsForDateStr, mutatorViewScale, mutatorWindShiftWarning, setActiveMutators, setOverlayGate } from "../src/mutators";
import { FIRST_PASS_LINE, PatrolFlight } from "../src/patrolFlight";
import { fieldLayout, fieldWorldSize } from "../src/playView";
import { Particles } from "../src/particles";
import { Popups } from "../src/popups";
import { Renderer, type RenderOpts } from "../src/render";
import type { Drone, World } from "../src/types";

let failures = 0;
let passes = 0;
function check(name: string, ok: unknown, detail: unknown = ""): void {
  if (ok) passes++;
  else failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || detail === "" ? "" : `  (${typeof detail === "string" ? detail : JSON.stringify(detail)})`}`);
}
const note = (s: string): void => console.log(`NOTE  ${s}`);

// ---------------------------------------------------------------- a canvas that remembers where text went
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Painted extends Box {
  text: string;
}
const hits = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

class Recorder {
  texts: Painted[] = [];
  private m = [1, 0, 0, 1, 0, 0];
  private readonly state: Record<string, any> = { font: "10px x", textAlign: "start", textBaseline: "alphabetic", globalAlpha: 1 };
  private readonly stack: { m: number[]; state: Record<string, any> }[] = [];
  readonly ctx: CanvasRenderingContext2D;
  constructor(canvas: object) {
    const px = (): number => Number(/(\d+(?:\.\d+)?)px/.exec(this.state.font)?.[1] ?? 10);
    const mul = (a: number, b: number, c: number, d: number, e: number, f: number): void => {
      const [A, B, C, D, E, F] = this.m;
      this.m = [A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d, A * e + C * f + E, B * e + D * f + F];
    };
    const width = (t: string): number => String(t).length * px() * 0.5;
    const calls: Record<string, unknown> = {
      canvas,
      save: () => void this.stack.push({ m: [...this.m], state: { ...this.state } }),
      restore: () => {
        const s = this.stack.pop();
        if (!s) return;
        this.m = s.m;
        Object.assign(this.state, s.state);
      },
      setTransform: (...a: number[]) => void (this.m = a),
      translate: (x: number, y: number) => mul(1, 0, 0, 1, x, y),
      scale: (x: number, y: number) => mul(x, 0, 0, y, 0, 0),
      rotate: (r: number) => mul(Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0),
      measureText: (t: string) => ({ width: width(t) }),
      createRadialGradient: () => ({ addColorStop() {} }),
      createLinearGradient: () => ({ addColorStop() {} }),
      fillText: (t: string, x: number, y: number) => {
        if (this.state.globalAlpha <= 0.05) return;
        const w = width(t);
        const h = px() * 1.2;
        const left = this.state.textAlign === "center" ? x - w / 2 : this.state.textAlign === "right" ? x - w : x;
        const top = this.state.textBaseline === "middle" ? y - h / 2 : this.state.textBaseline === "top" ? y : y - h * 0.8;
        const [a, b, c, d, e, f] = this.m;
        const at = (u: number, v: number): [number, number] => [a * u + c * v + e, b * u + d * v + f];
        const [p, q] = [at(left, top), at(left + w, top + h)];
        this.texts.push({ text: String(t), x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), w: Math.abs(q[0] - p[0]), h: Math.abs(q[1] - p[1]) });
      },
    };
    this.ctx = new Proxy(calls, {
      get: (t, p) => (p in t ? t[p as string] : p in this.state ? this.state[p as string] : () => undefined),
      set: (_t, p, v) => ((this.state[p as string] = v), true),
    }) as unknown as CanvasRenderingContext2D;
  }
}

// ---------------------------------------------------------------- one screen
interface Safe {
  top: number;
  right: number;
  bottom: number;
  left: number;
}
const FLAT: Safe = { top: 0, right: 0, bottom: 0, left: 0 };
interface Screen {
  w: World;
  pf: PatrolFlight;
  paint(over?: Partial<RenderOpts>): Painted[];
  label(): CueBox | null;
  /** The field's css scale and centre. */
  scale: number;
  css(x: number, y: number): { x: number; y: number };
}
const g = globalThis as any;

function screen(date: string, cssW: number, cssH: number, safe = FLAT): Screen {
  const canvas: any = { style: {}, width: 0, height: 0 };
  const rec = new Recorder(canvas);
  canvas.getContext = () => rec.ctx;
  g.window = { innerWidth: cssW, innerHeight: cssH, devicePixelRatio: 1, __orionSafeInsets: safe };
  g.document = { getElementById: () => null, createElement: () => ({ ...canvas, getContext: () => new Recorder(canvas).ctx }) };
  g.HTMLElement ??= class {};
  Math.random = labRng(101);
  const renderer = new Renderer(canvas);
  setActiveMutators(getMutatorsForDateStr(date), date);
  const rules: RunRules = structuredClone(rulesFromDefaults({ overdrive: true }));
  rules.overdrive!.dailyFlight = true;
  const size = fieldWorldSize(cssW, cssH);
  const zoom = mutatorViewScale();
  setRunSeed(hashString(`orion-daily-${date}`));
  const w = createWorld(size.w * zoom, size.h * zoom, false, 0, "classic", true, false, rules);
  const particles = new Particles();
  const popups = new Popups();
  const pf = new PatrolFlight({ particles, popups, audio: { cueOutput: () => null, setMusicDuck: () => {} }, holdSim: () => {} });
  if (!pf.launch(w, { rules, patrolDate: date, daily: true, archive: false, training: false, firstFlight: false, appBuild: false, gameMode: "classic" })) throw new Error("the flight is off");
  pf.frame(0, true, false, false);
  const { scale, ox, oy } = fieldLayout(cssW, cssH, size.w, size.h);
  return {
    w,
    pf,
    scale,
    css: (x, y) => ({ x: cssW / 2 + x * scale, y: cssH / 2 - y * scale }),
    label: () => {
      const b: CueBox | undefined = (pf as any).view.lastCue?.box;
      return b ? { ...b, x: b.x + ox, y: b.y + oy } : null; // field box to canvas
    },
    paint(over = {}) {
      rec.texts = [];
      renderer.render(w, particles, popups, {
        alpha: 1, uiTime: w.time, shakeEnabled: false, showHud: true, showShip: true, bestScore: 10603, daily: true, unranked: false,
        touch: null, fx: null, flags: clientFlagsSnapshot(), effects: "full", pace: null, cosmetics: { trail: null }, overlay: pf.overlay(1, w.time), ...over,
      });
      return rec.texts;
    },
  };
}
/** Fly on with the skimming autopilot, never dying, one frame per step. */
function flyOn(s: Screen, until: (s: Screen) => boolean, most = 90): boolean {
  for (let i = 0; i < Math.round(most / FIXED_DT); i++) {
    s.w.ship.shieldIFrames = 1e9;
    s.pf.tick(s.w, autopilot({ world: s.w, chargers: s.pf.current!.chargers }, 8, { skim: true }), FIXED_DT);
    s.w.events.length = 0;
    s.pf.drain();
    s.pf.frame(FIXED_DT, true, false, false);
    if (until(s)) return true;
  }
  return false;
}

const SIZES: [number, number][] = [[740, 360], [320, 568], [390, 740], [1120, 754]];
const DAY = "2026-12-22"; // WHEELHOUSE
setOverlayGate((_, id) => id === "twin-orbs");

// ---------------------------------------------------------------- the PM's frame: BREATHE at 42 s
/** Where these words have always gone: a fifth down the letterboxed field. */
const usual = (cssW: number, cssH: number): number => {
  const size = fieldWorldSize(cssW, cssH);
  const f = fieldLayout(cssW, cssH, size.w, size.h);
  return f.oy + Math.max(70, f.fieldCssH * 0.2);
};
for (const [cw, ch] of SIZES) {
  const s = screen(DAY, cw, ch);
  flyOn(s, (x) => x.w.time > 42.25);
  const texts = s.paint();
  const word = texts.find((t) => t.text === "BREATHE");
  const name = texts.find((t) => t.text === "WHEELHOUSE");
  const under = word ? texts.filter((t) => t !== word && !/^(FOCUS|SLOW)/.test(t.text) && hits(word, t)).map((t) => t.text) : [];
  check(`${cw}x${ch}: BREATHE at 42 s is clear of WHEELHOUSE and the rest of the HUD`, word && name && under.length === 0, { word, name, under });
  if (word) {
    const y = word.y + word.h / 2;
    if (ch >= 568) check(`${cw}x${ch}: BREATHE keeps its usual height`, Math.abs(y - usual(cw, ch)) < 0.01, [y, usual(cw, ch)]);
    else check(`${cw}x${ch}: BREATHE stays in the top third, off the middle of the field`, word.y + word.h < ch / 3, word);
  }
}

// ---------------------------------------------------------------- every HUD band, both lines at once
{
  const windDay = Array.from({ length: 400 }, (_, k) => new Date(Date.UTC(2026, 7, 10 + k)).toISOString().slice(0, 10)).find((d) => getMutatorsForDateStr(d).some((m) => /WIND/.test(m.name)))!;
  setOverlayGate(() => true);
  const pairDay = Array.from({ length: 400 }, (_, k) => new Date(Date.UTC(2026, 7, 10 + k)).toISOString().slice(0, 10)).filter((d) => getMutatorsForDateStr(d).length > 1)
    .sort((a, b) => getMutatorsForDateStr(b).map((m) => m.name).join(" + ").length - getMutatorsForDateStr(a).map((m) => m.name).join(" + ").length)[0];
  const notched = (w: number, h: number): Safe => (h > w ? { top: 59, right: 0, bottom: 34, left: 0 } : { top: 0, right: 59, bottom: 21, left: 59 });
  const bad: string[] = [];
  const jumps: string[] = [];
  let frames = 0;
  let lowest = 0;
  for (const [cw, ch] of [...SIZES, [844, 390], [390, 844], [568, 320], [2000, 600], [600, 1400]] as [number, number][]) {
    for (const safe of [FLAT, notched(cw, ch)]) {
      for (const date of [DAY, windDay, pairDay]) {
        const s = screen(date, cw, ch, safe);
        const spots = new Map<string, number>();
        for (const warned of date === windDay ? [false, true] : [false]) {
          // the first moment with (or without) a wind warning, past the opening banner
          for (s.w.time = 5; (mutatorWindShiftWarning(s.w.time) !== null) !== warned && s.w.time < 120; ) s.w.time += 0.25;
          for (const rising of [false, true]) {
            Object.assign(s.w, { score: 1234567, multiplier: 9.9, chainCount: 12, chainTimer: 1 });
            Object.assign(s.pf as any, { banner: { title: "TWIN CHARGERS", tone: "attack", left: 1 }, passLine: 2 });
            const flags = { ...clientFlagsSnapshot(), ...(rising ? { hud: { ...(clientFlagsSnapshot().hud ?? {}), chainBar: true, paceChip: true } } : { hud: null }) } as RenderOpts["flags"];
            const texts = s.paint({ flags });
            frames++;
            for (const line of ["TWIN CHARGERS", FIRST_PASS_LINE]) {
              const at = texts.find((t) => t.text === line)!;
              const under = texts.filter((t) => t !== at && hits(at, t)).map((t) => t.text);
              const where = `${cw}x${ch} ${date === DAY ? "wheelhouse" : date === windDay ? `wind${warned ? " warning" : ""}` : "pair"}${safe === FLAT ? "" : " notch"}${rising ? " rising" : ""}`;
              if (under.length > 0) bad.push(`${where}: ${line} on ${under.join(", ")}`);
              lowest = Math.max(lowest, (at.y + at.h) / ch);
              const key = `${line}|${rising}`;
              if (spots.has(key) && spots.get(key) !== at.y) jumps.push(`${where}: ${spots.get(key)} to ${at.y}`);
              spots.set(key, at.y);
            }
            if (warned && !texts.some((t) => t.text.startsWith("CURRENT TURNING"))) bad.push(`${cw}x${ch}: no wind warning was up`);
          }
        }
      }
    }
  }
  check("words: the stage title and the first-pass line touch no HUD text, at every size, notch, mutator band and HUD style", bad.length === 0 && frames === 9 * 2 * 4 * 2, bad.length ? `${bad.length}: ${bad.slice(0, 3).join("; ")}` : frames);
  check("words: a wind warning starting under a title does not move it", jumps.length === 0, jumps.slice(0, 3).join("; "));
  check("words: even both lines together stay above the middle of the screen", lowest < 0.5, lowest.toFixed(3));
  setOverlayGate((_, id) => id === "twin-orbs");
}

// ---------------------------------------------------------------- the FOCUS label: geometry
{
  const B = { left: 6, top: 46, right: 314, bottom: 562 };
  const [W, H, GAP] = [150, 32, 41];
  const place = (x: number, y: number, c: CueCircle[], s: CueSegment[], hud: Box[] = [], prev: number | null = null, since = Infinity): CueBox => placeCueAround(x, y, W, H, GAP, B, c, s, hud, prev, since);
  const score = (b: Box, c: CueCircle[], s: CueSegment[]): number => cuePenalty(b.x, b.y, b.w, b.h, c, s, CUE_LINE_WEIGHT);
  const distance = (b: Box, x: number, y: number): number => Math.hypot(Math.max(b.x - x, 0, x - b.x - b.w), Math.max(b.y - y, 0, y - b.y - b.h));

  // a charger line running down the left edge through the pilot
  const line: CueSegment = { x0: 34, y0: 0, x1: 34, y1: 568, hw: 24 };
  const old = placeCue(30, 300, W, H, GAP, B, [], [line], null);
  const now = place(30, 300, [], [line]);
  check("label: a charger line through both spots at the left edge: it moves beside the ship, off the line", score(old, [], [line]) > 0 && score(now, [], [line]) === 0, { old, now });
  check("label: it stays the usual distance from the ship, on screen", distance(now, 30, 300) >= GAP - 1 && distance(now, 30, 300) < GAP * 1.3 && now.x >= B.left && now.x + W <= B.right, { now, d: distance(now, 30, 300) });
  check("label: and stays there on the next frames", place(31, 302, [], [line], [], now.slot!).slot === now.slot);
  check("label: once the line is gone it does not jump back", place(31, 302, [], [], [], now.slot!).slot === now.slot);

  // the PM's landscape frame: no room above, a pair of drones below
  const L = { left: 6, top: 46, right: 634, bottom: 354 };
  const pair: CueCircle[] = [{ x: 290, y: 175, r: 12 }, { x: 330, y: 180, r: 12 }];
  const beside = placeCueAround(320, 110, W, H, 47, L, pair, [], [], null);
  check("label: no room above and a pair of drones below: it goes beside", score(beside, pair, []) === 0 && score(placeCue(320, 110, W, H, 47, L, pair, [], null), pair, []) === 2, beside);

  // one distant drone is not worth a move out of the column
  const one = place(160, 300, [{ x: 160, y: 240, r: 12 }, { x: 160, y: 360, r: 12 }], []);
  check("label: one drone each way is not enough to leave the ship's column", !one.slot || Math.abs(one.x + W / 2 - 160) < 0.01, one);

  // a crowd everywhere: the usual spot, and it holds still while the crowd stirs
  const crowd = (k: number): CueCircle[] => Array.from({ length: 400 }, (_, i) => ({ x: (i % 20) * 17 + Math.sin(k + i) * 2, y: Math.floor(i / 20) * 29 + Math.cos(k + i) * 2, r: 13 }));
  let prev: CueBox = place(160, 300, crowd(0), []);
  let moves = 0;
  let since = Infinity;
  for (let k = 1; k < 240; k++) {
    const b = place(160, 300, crowd(k / 10), [], [], prev.slot!, since);
    since += FIXED_DT;
    if (b.slot !== prev.slot) (moves++, (since = 0));
    prev = b;
  }
  check("label: a crowd on every side: on screen, off the ship, and no more than two moves in 4 s", moves <= 2 && distance(prev, 160, 300) >= GAP - 1 && prev.x >= B.left && prev.y >= B.top, { moves, prev });
  const drones: CueCircle[] = Array.from({ length: 12 }, (_, i) => ({ x: 60 + i * 20, y: 375, r: 12 }));
  const across: CueSegment = { x0: 0, y0: 236, x1: 320, y1: 236, hw: 20 };
  const sides: CueCircle[] = Array.from({ length: 16 }, (_, i) => ({ x: i * 21, y: 300, r: 14 }));
  const forced = place(160, 300, [...drones, ...sides], [across]);
  check("label: with something everywhere, it covers drones before a charger line", score(forced, [], [across]) === 0, forced);
  const start = place(30, 300, [], []).slot!;
  const after = (t: number, c: CueCircle[], l: CueSegment[]): number => place(30, 300, c, l, [], start, t).slot!;
  const three: CueCircle[] = [240, 245, 250].map((y) => ({ x: 60, y, r: 8 }));
  check("label: it rests after a move: a third of a second under a charger line, a second under drones", after(0.3, [], [line]) === start && after(0.4, [], [line]) !== start && after(0.9, three, []) === start && after(1.1, three, []) !== start);
  const hud = { x: 0, y: 0, w: 320, h: 230 };
  check("label: never on a HUD box when another spot is free", !hits(place(160, 300, [], [], [hud]), hud) && !hits(place(160, 300, [{ x: 160, y: 360, r: 12 }, { x: 180, y: 360, r: 12 }], [], [hud]), hud));
}

// ---------------------------------------------------------------- the FOCUS label: real frames
{
  // a locked charger down the left edge, through the real view
  const s = screen(DAY, 320, 568);
  const layer = s.pf.current!;
  s.w.drones.length = 0;
  s.w.time = 30;
  Object.assign(s.w.ship, { x: -s.w.viewW / 2 + 0.9, y: 0, prevX: -s.w.viewW / 2 + 0.9, prevY: 0 });
  Object.assign(layer.focus, { phase: "active", elapsed: 1, activations: 1 });
  const c = spawnCharger(layer.chargers, s.w, { angle: Math.PI / 2, dashes: 1, warn: 0 }, layer.chargerStats);
  const x = s.w.ship.x;
  Object.assign(c, { phase: "locked", x, prevX: x, y: 7, prevY: 7, pathX0: x, pathY0: 7, pathX1: x, pathY1: -9, aimX: 0, aimY: -1 });
  const texts = s.paint();
  const box = s.label();
  const half = (CHARGER.hitRadius + SHIP.radius) * s.scale;
  const lane: Box = { x: s.css(x, 0).x - half, y: 0, w: half * 2, h: 568 };
  check("320x568: SLOW MOTION at the left edge leaves the charger's lane clear", !!box && texts.some((t) => t.text.startsWith("SLOW MOTION")) && !hits(box, lane), { box, lane });
}
// ---------------------------------------------------------------- "×4 ON THE LINE": whole, on the field, off the charger
{
  const R = CHARGER.bodyRadius;
  for (const [cw, ch] of [[320, 568], [740, 360], [390, 844]] as [number, number][]) {
    const s = screen(DAY, cw, ch);
    s.w.drones.length = 0;
    s.w.time = 30;
    Object.assign(s.w.ship, { x: 0, y: 0, prevX: 0, prevY: 0 });
    const layer = s.pf.current!;
    const c = spawnCharger(layer.chargers, s.w, { angle: 0, dashes: 1, warn: 0 }, layer.chargerStats);
    const size = fieldWorldSize(cw, ch);
    const f = fieldLayout(cw, ch, size.w, size.h);
    const [hx, hy] = [size.w / 2, size.h / 2];
    /** A charger locked at (x, y) aiming at `deg` (0 right, 90 up) with `n` drones on its line: the count as painted, and where it goes with room on every side. */
    const count = (x: number, y: number, deg: number, n = 4): { at: Painted; usual: Box; body: { x: number; y: number } } => {
      const [ux, uy] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
      Object.assign(c, { phase: "locked", x, prevX: x, y, prevY: y, pathX0: x, pathY0: y, pathX1: x + ux * 20, pathY1: y + uy * 20, aimX: ux, aimY: uy, cue: false });
      s.w.drones = Array.from({ length: n }, (_, k) => {
        const [dx, dy] = [x + ux * (2 + k), y + uy * (2 + k)];
        return { x: dx, y: dy, prevX: dx, prevY: dy, scale: 0.9, alive: true, allied: false } as Drone;
      });
      layer.focus.phase = "idle";
      const at = s.paint({ showShip: false }).find((t) => t.text === `×${n} ON THE LINE`)!;
      const a = s.css(x + ux * 1.3, y + uy * 1.3);
      return { at, usual: { x: a.x - at.w / 2, y: a.y - 18 - at.h / 2, w: at.w, h: at.h }, body: s.css(x, y) };
    };
    const STROKE = 1.5; // half of the outline around the letters
    const inField = (b: Box, m = STROKE): boolean => b.x - m >= f.ox && b.x + b.w + m <= f.ox + f.fieldCssW && b.y - m >= f.oy && b.y + b.h + m <= f.oy + f.fieldCssH;
    const onBody = (b: Box, p: { x: number; y: number }): boolean => Math.hypot(Math.max(b.x - p.x, 0, p.x - b.x - b.w), Math.max(b.y - p.y, 0, p.y - b.y - b.h)) < R * 1.45 * s.scale;
    const moved = (r: { at: Painted; usual: Box }): number => Math.hypot(r.at.x - r.usual.x, r.at.y - r.usual.y);
    const E = 0.45;
    const spots: [string, number, number, number][] = [
      ["left wall, aiming up", -hx + E, 0, 90],
      ["left wall, aiming down", -hx + E, 0, 270],
      ["left wall, aiming right", -hx + E, 0, 0],
      ["right wall, aiming up", hx - E, 0, 90],
      ["right wall, aiming down", hx - E, 0, 270],
      ["right wall, aiming left", hx - E, 0, 180],
      ["top, aiming down", 0, hy - E, 270],
      ["top, aiming right", 0, hy - E, 0],
      ["top, aiming up", 0, hy - E, 90],
      ["bottom, aiming up", 0, -hy + E, 90],
      ["bottom, aiming left", 0, -hy + E, 180],
      ["bottom, aiming down", 0, -hy + E, 270],
      ["top left corner, aiming right", -hx + E, hy - E, 0],
      ["bottom right corner, aiming left", hx - E, -hy + E, 180],
    ];
    for (const [where, x, y, deg] of spots) {
      const r = count(x, y, deg);
      check(`${cw}x${ch}: the count is whole at the ${where}`, inField(r.at), r);
      check(`${cw}x${ch}: ... and off the charger, unless it never had to move`, moved(r) < 0.01 || !onBody(r.at, r.body), r);
    }
    for (const deg of [0, 90, 180, 270]) {
      const r = count(0, 0, deg);
      check(`${cw}x${ch}: mid-field, aiming ${deg}: exactly where it always was`, moved(r) < 0.01, r);
    }
    // everywhere a charger can lock, every way it can aim, short and long counts
    const bad: string[] = [];
    let kept = 0;
    let shifted = 0;
    let far = 0;
    for (const n of [2, 12]) {
      for (let i = 0; i <= 8; i++) {
        for (let j = 0; j <= 8; j++) {
          for (let deg = 0; deg < 360; deg += 15) {
            const r = count((hx - E) * (i / 4 - 1), (hy - E) * (j / 4 - 1), deg, n);
            const m = moved(r);
            if (m < 0.01) kept++;
            else shifted++;
            far = Math.max(far, m);
            if (!inField(r.at)) bad.push(`cut at ${i},${j} ${deg}`);
            if (m >= 0.01 && onBody(r.at, r.body)) bad.push(`on the charger at ${i},${j} ${deg}`);
            if (m >= 0.01 && inField(r.usual, STROKE + 4)) bad.push(`moved for nothing at ${i},${j} ${deg}`);
          }
        }
      }
    }
    check(`${cw}x${ch}: whole, off the charger and moved only when it must, over 3888 locks`, bad.length === 0 && kept + shifted === 2 * 81 * 24 && kept > shifted, { bad: bad.length, first: bad.slice(0, 3), kept, shifted });
    check(`${cw}x${ch}: and never far from its charger's line`, far < 130, far);
  }
}
interface LabelRun {
  frames: number;
  onLine: number;
  drones: number;
  moves: number;
  shown: number;
  onHud: number;
}
/** Every FOCUS label of a 90 s flight at one size: what it covered, and how often it moved. */
function labels(cw: number, ch: number): { now: LabelRun; old: LabelRun } {
  const s = screen(DAY, cw, ch);
  const zero = (): LabelRun => ({ frames: 0, onLine: 0, drones: 0, moves: 0, shown: 0, onHud: 0 });
  const out = { now: zero(), old: zero() };
  let last: string | null = null;
  let oldBelow: boolean | null = null;
  const lab = new LabView();
  const blank = new Recorder({}).ctx;
  const size = fieldWorldSize(cw, ch);
  const f = fieldLayout(cw, ch, size.w, size.h);
  flyOn(s, () => {
    // the picture is needed only while a label is up, but the view must see it end
    const cue = s.pf.quietGraze(s.w);
    if (!cue && last === null) return false;
    const texts = s.paint();
    const b = s.label();
    if (!b) {
      last = null;
      oldBelow = null;
      lab.clear();
      return false;
    }
    const circles: CueCircle[] = s.w.drones.filter((d) => d.alive && !d.allied).map((d) => ({ ...s.css(d.x, d.y), r: 0.42 * d.scale * s.scale }));
    const segments: CueSegment[] = s.pf.current!.chargers.filter((c) => c.phase === "locked" || c.phase === "dash").map((c) => {
      const [p, q] = [s.css(c.pathX0, c.pathY0), s.css(c.pathX1, c.pathY1)];
      return { x0: p.x, y0: p.y, x1: q.x, y1: q.y, hw: (CHARGER.hitRadius + SHIP.radius) * s.scale };
    });
    // the lab's own view of the same frame: over or under only, blind to the HUD
    const layer = s.pf.current!;
    const frame = { cssW: f.fieldCssW, cssH: f.fieldCssH, dpr: 1, viewW: size.w, viewH: size.h, uiTime: 0, alpha: 1, reduced: false, safeTop: 0, simTime: s.w.time };
    lab.update(FIXED_DT, s.w.ship, true, false);
    lab.drawWorldLayer(blank, frame, layer.chargers, layer.focus, s.w.ship, true, s.w.drones);
    lab.drawScreen(blank, {} as HTMLCanvasElement, frame, layer.focus, null);
    const l = lab.lastCue!.box;
    const o = { ...l, x: l.x + f.ox, y: l.y + f.oy };
    const tally = (r: LabelRun, box: Box, moved: boolean): void => {
      r.frames++;
      if (cuePenalty(box.x, box.y, box.w, box.h, [], segments) > 0) r.onLine++;
      r.drones += cuePenalty(box.x, box.y, box.w, box.h, circles, []);
      if (moved) r.moves++;
      if (texts.some((t) => !/^(FOCUS|SLOW|\+|SIDESTEP|CHARGER)/.test(t.text) && /WHEELHOUSE|P A T R O L|BEST|^\d+:\d\d$|BREATHE/.test(t.text) && hits(box, t))) {
        r.onHud++;
      }
    };
    if (last === null) out.now.shown++;
    tally(out.now, b, last !== null && last !== String(b.slot));
    tally(out.old, o, oldBelow !== null && o.below !== oldBelow);
    oldBelow = o.below;
    last = String(b.slot);
    return false;
  });
  return out;
}
for (const [cw, ch] of [[320, 568], [740, 360]] as [number, number][]) {
  const { now, old } = labels(cw, ch);
  const show = (r: LabelRun): string => `${r.onLine} on a charger line, ${(r.drones / r.frames).toFixed(2)} drones under it, ${r.moves} moves, ${r.onHud} on the HUD`;
  note(`${cw}x${ch}, 90 s, ${now.frames} label frames in ${now.shown} labels: now ${show(now)}; before ${show(old)}`);
  check(`${cw}x${ch}: over a real flight the label covers charger lines and drones less than before`, now.frames > 200 && now.onLine <= old.onLine && now.drones < old.drones && now.onLine + now.drones < old.onLine + old.drones, { now, old });
  check(`${cw}x${ch}: it never sits on the HUD, and moves less than once a second`, now.onHud === 0 && now.moves < now.frames * FIXED_DT, now);
}

// ---------------------------------------------------------------- scripted serpents and swarms
{
  type Kind = "serpent" | "swarm";
  /** One late formation of `kind` in a world whose sim sequence has already spent `spent` draws, and its drones' paths while scripted. */
  const paths = (kind: Kind, spent: number, flight: boolean): { path: string[]; homing: string[]; drones: number; draws: string } => {
    Math.random = labRng(7);
    setActiveMutators([], DAY);
    const rules: RunRules = structuredClone(rulesFromDefaults({ overdrive: true }));
    rules.overdrive!.dailyFlight = flight;
    for (let seed = 1; ; seed++) {
      setRunSeed(seed);
      const w = createWorld(17.8, 10, false, 0, "classic", true, false, rules);
      w.drones.length = 0;
      if (flight) w.flightCourse = true;
      const sim = labRng(99);
      for (let i = 0; i < spent; i++) sim();
      return withSimRandom(sim, () => {
        // walk the day's formations until one of the wanted kind lands
        for (let n = 0; n < 400; n++) {
          w.time = 200;
          w.drones.length = 0;
          w.events.length = 0;
          w.formationTimer = w.nextFormationDelay;
          updateSpawner(w, FIXED_DT);
          if (w.events.some((e) => e.type === "formation" && e.kind === kind)) break;
        }
        const made: Drone[] = w.drones.filter((d) => d.scriptMode);
        const draws = `${rand()}|${simRand()}`;
        const [path, homing]: string[][] = [[], []];
        for (let i = 0; i < Math.round(40 / FIXED_DT); i++) {
          w.time += FIXED_DT;
          updateDrones(w, FIXED_DT);
          // the whole formation still on its script: its shape is the course
          const scripted = made.every((d) => d.scriptMode);
          if (i % 6 === 0) (scripted ? path : homing).push(made.map((d) => `${d.x.toFixed(9)},${d.y.toFixed(9)}`).join(" "));
        }
        return { path, homing, drones: made.length, draws };
      });
    }
  };
  for (const kind of ["serpent", "swarm"] as Kind[]) {
    const [a, b] = [paths(kind, 0, true), paths(kind, 4, true)];
    const shared = Math.min(a.path.length, b.path.length);
    check(`${kind}: another pilot's drone count before it does not bend its scripted path`, a.drones >= 6 && shared >= 5 && a.path.join() === b.path.join(), { drones: a.drones, samples: [a.path.length, b.path.length], first: a.path.findIndex((p, i) => p !== b.path[i]) });
    check(`${kind}: it still wanders, and homes with each drone's own wobble once released`, a.homing.length > 0 && a.homing.join() !== b.homing.join(), { homing: [a.homing.length, b.homing.length], path: a.path.length });
    check(`${kind}: the course's own draws are untouched`, a.draws.split("|")[0] === paths(kind, 0, false).draws.split("|")[0] && a.draws === paths(kind, 0, false).draws, [a.draws, paths(kind, 0, false).draws]);
    const [c, d] = [paths(kind, 0, false), paths(kind, 4, false)];
    check(`${kind}: with the switch off the old wander stays`, c.path.join() !== d.path.join());
    // still a curve: members change heading while on their script
    const xs = a.path.map((p) => p.split(" ")[0].split(",").map(Number));
    const turn = Math.abs(Math.atan2(xs[2][1] - xs[0][1], xs[2][0] - xs[0][0]) - Math.atan2(xs.at(-1)![1] - xs.at(-3)![1], xs.at(-1)![0] - xs.at(-3)![0]));
    check(`${kind}: the path is still a curve`, turn > 0.01, turn);
  }
  check("scripted formations: the cap the partial-field cases use is still 550", SPAWNER.maxDrones === 550, SPAWNER.maxDrones);
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures > 0 ? 1 : 0);
