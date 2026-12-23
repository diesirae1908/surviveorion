/**
 * Flexible 16:10 to 16:9 playfield, contained in the canvas.
 * Run: npx tsx scripts/test-play-viewport.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  FIELD_ASPECT_MAX,
  FIELD_ASPECT_MIN,
  FIELD_LONG,
  FIELD_LONG_MAX,
  FIELD_SHORT,
  fieldLayout,
  fieldWorldSize,
  playViewport,
} from "../src/playView.ts";
import { SHIP } from "../src/config.ts";

const approx = (got: number, want: number, label: string, eps = 1e-6): void => {
  assert.ok(Math.abs(got - want) < eps, `${label}: ${got} !~ ${want}`);
};

const wide = playViewport(2560, 1080);
assert.deepEqual(wide, { w: 2560, h: 1080 }, "canvas fills the window; field letterboxes inside");

const laptop = playViewport(1440, 900);
assert.deepEqual(laptop, { w: 1440, h: 900 });

const phonePortrait = playViewport(390, 844);
assert.deepEqual(phonePortrait, { w: 390, h: 844 });

const phoneLandscape = playViewport(844, 390);
assert.deepEqual(phoneLandscape, { w: 844, h: 390 });

assert.equal(FIELD_ASPECT_MIN, 1.6);
assert.equal(FIELD_ASPECT_MAX, 16 / 9);
assert.equal(FIELD_LONG, 16);
approx(FIELD_LONG_MAX, 160 / 9, "FIELD_LONG_MAX");

const deskWorld = fieldWorldSize(1440, 900);
assert.deepEqual(deskWorld, { w: FIELD_LONG, h: FIELD_SHORT }, "16:10 fills at 16x10");

const fhdWorld = fieldWorldSize(1920, 1080);
approx(fhdWorld.w, FIELD_LONG_MAX, "1920x1080 world.w");
assert.equal(fhdWorld.h, FIELD_SHORT);

const wide169 = fieldWorldSize(1600, 900);
approx(wide169.w, FIELD_LONG_MAX, "1600x900 world.w");
assert.equal(wide169.h, FIELD_SHORT);

const ultraWorld = fieldWorldSize(2560, 1080);
approx(ultraWorld.w, FIELD_LONG_MAX, "ultrawide clamps at 16:9");
assert.equal(ultraWorld.h, FIELD_SHORT);

const lucasWorld = fieldWorldSize(1024, 581);
approx(lucasWorld.h, FIELD_SHORT, "1024x581 short axis");
approx(lucasWorld.w, FIELD_SHORT * (1024 / 581), "1024x581 long axis follows window");

assert.deepEqual(fieldWorldSize(768, 1024), { w: FIELD_SHORT, h: FIELD_LONG }, "iPad 4:3 portrait stays 10x16");
assert.deepEqual(fieldWorldSize(1100, 1100), { w: FIELD_LONG, h: FIELD_SHORT }, "square is landscape-ish 16:10");

const phoneP = fieldWorldSize(390, 844);
assert.equal(phoneP.w, FIELD_SHORT);
approx(phoneP.h, FIELD_LONG_MAX, "tall portrait clamps at 16:9");

const phoneL = fieldWorldSize(844, 390);
approx(phoneL.w, FIELD_LONG_MAX, "phone landscape clamps at 16:9");
assert.equal(phoneL.h, FIELD_SHORT);

const desk = fieldLayout(1440, 900, deskWorld.w, deskWorld.h);
assert.equal(desk.scale, 90);
assert.equal(desk.ox, 0);
assert.equal(desk.oy, 0);
assert.equal(desk.fieldCssW, 1440);
assert.equal(desk.fieldCssH, 900);

const fill169 = fieldLayout(1600, 900, wide169.w, wide169.h);
approx(fill169.scale, 90, "1600x900 px/unit");
approx(fill169.ox, 0, "1600x900 no side bars");
approx(fill169.oy, 0, "1600x900 no top bars");

const fhd = fieldLayout(1920, 1080, fhdWorld.w, fhdWorld.h);
approx(fhd.scale, 108, "1920x1080 px/unit (short axis)");
approx(fhd.ox, 0, "1920x1080 no side bars");
approx(fhd.oy, 0, "1920x1080 no top bars");

const ultra = fieldLayout(2560, 1080, ultraWorld.w, ultraWorld.h);
approx(ultra.scale, 108, "ultrawide px/unit driven by short axis");
approx(ultra.oy, 0, "ultrawide no top bars");
approx(ultra.fieldCssH, 1080, "ultrawide field height fills");
approx(ultra.fieldCssW, 1080 * FIELD_ASPECT_MAX, "ultrawide field width is 16:9");
approx(ultra.ox, (2560 - ultra.fieldCssW) / 2, "ultrawide side bars are the excess");
assert.ok(ultra.ox > 1, "ultrawide has visible side bars");

const lucas = fieldLayout(1024, 581, lucasWorld.w, lucasWorld.h);
approx(lucas.ox, 0, "Lucas 1024x581 fills (inside 16:10..16:9)");
approx(lucas.oy, 0, "Lucas 1024x581 no top bars");

const portrait = fieldLayout(390, 844, phoneP.w, phoneP.h);
approx(portrait.scale, 39, "portrait px/unit");
approx(portrait.ox, 0, "portrait no side bars");
assert.ok(portrait.oy > 1, "tall portrait has top/bottom bars past 16:9");

const landPhone = fieldLayout(844, 390, phoneL.w, phoneL.h);
approx(landPhone.scale, 39, "phone landscape px/unit");
approx(landPhone.oy, 0, "phone landscape no top bars");
assert.ok(landPhone.ox > 1, "phone landscape has side bars past 16:9");

const ipadWorld = fieldWorldSize(768, 1024);
const ipad = fieldLayout(768, 1024, ipadWorld.w, ipadWorld.h);
assert.equal(ipad.scale, 64);
assert.equal(ipad.ox, 64);
assert.equal(ipad.oy, 0);

assert.equal(SHIP.wallInset, 0.42);

// --- the HUD's safe area: the real renderer, and the script the app's play page is really sent ---
// Only layout is stood in for: the probe's padding resolves var() and env() as a browser would.
const read = (f: string): string => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const SIDES = ["top", "right", "bottom", "left"] as const;
type Insets = Record<(typeof SIDES)[number], number>;
const NONE: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
const ISLAND: Insets = { top: 62, right: 0, bottom: 34, left: 0 };
const ISLAND_SIDE: Insets = { top: 0, right: 62, bottom: 20, left: 62 };

const sheet = new Map([...read("src/style.css").matchAll(/^\s*(--safe-\w+):\s*(.+);$/gm)].map((m) => [m[1], m[2]]));
assert.equal(sheet.size, 4, "style.css sets --safe-* once per side");
let env = NONE;
const inline = new Map<string, string>();
const resolve = (value: string): string => {
  const call = /^(var|env)\(([\w-]+)(?:,\s*(.+))?\)$/.exec(value.trim());
  if (!call) return value.trim();
  const [, fn, name, fallback = "0px"] = call;
  if (fn === "env") {
    const side = SIDES.find((s) => name === `safe-area-inset-${s}`);
    return side ? `${env[side]}px` : resolve(fallback);
  }
  return resolve(inline.get(name) ?? sheet.get(name) ?? fallback);
};
/** Splits a padding on the spaces between its values, not on those inside them. */
const values = (padding: string): string[] => padding.match(/(?:[^\s()]|\((?:[^()]|\([^()]*\))*\))+/g) ?? [];

const g = globalThis as any;
g.document = {
  createElement: () => ({ style: { cssText: "" }, remove() {} }),
  body: { appendChild() {} },
  documentElement: { style: { setProperty: (k: string, v: string) => void inline.set(k, v) } },
};
g.getComputedStyle = (el: { style: { cssText: string } }) => {
  const [t, r, b, l] = values(/padding:([^;]+);/.exec(el.style.cssText)![1]).map(resolve);
  return { paddingTop: t, paddingRight: r, paddingBottom: b, paddingLeft: l };
};
let onResize = (): void => {};
g.window = { devicePixelRatio: 3, dispatchEvent: (e: Event) => (e.type === "resize" && onResize(), true) };

const { Renderer } = await import("../src/render.ts");
const { createWorld } = await import("../src/gameState.ts");
const open = (w: number, h: number) => {
  Object.assign(g.window, { innerWidth: w, innerHeight: h, __orionViewport: undefined });
  inline.clear();
  const canvas = { style: {} as Record<string, string>, width: 0, height: 0, getContext: () => ({ font: "", measureText: (t: string) => ({ width: t.length * 8 }) }) };
  const r = new Renderer(canvas as any) as any;
  onResize = () => r.resize();
  const hud = () => r.hudFrame(createWorld(r.viewW, r.viewH), { daily: true, bestScore: 0, pace: null, flags: { hud: null } }).boxes;
  /** The bottom-left power list, with one power running. */
  const timers = () => {
    const world = createWorld(r.viewW, r.viewH);
    world.powers.pulseTimer = 1;
    return r.hudFrame(world, { daily: true, bestScore: 0, pace: null, flags: { hud: null } }).powerRect;
  };
  /** Everything the flight is played on and steered by. */
  const board = () => structuredClone({ field: r.field, viewW: r.viewW, viewH: r.viewH, width: canvas.width, height: canvas.height, style: canvas.style });
  return { r, hud, timers, board };
};
/** `syncViewport` in WebPlay.swift, with the numbers Swift would write into it. */
const swift = read("ios/App/App/WebPlay.swift");
const script = /private func syncViewport\(\) \{[\s\S]*?let js = """\n([\s\S]*?)"""/.exec(swift)![1];
const fromNative = (w: number, h: number, safe: Insets): void => {
  const sent: Record<string, number> = { w, h, ...safe };
  new Function(script.replace(/\\\((\w+)\)/g, (_, k: string) => String(sent[k])))();
};

{
  env = NONE; // what WebKit answers while the app's page loads
  const page = open(402, 874);
  const bare = page.board();
  fromNative(402, 874, ISLAND);
  assert.deepEqual(page.r.safe, ISLAND, "app launch: the HUD gets the phone's insets while env() still reads 0");
  assert.ok(page.hud().time.y >= ISLAND.top, "app launch: the clock is under the Dynamic Island, not behind it");
  assert.equal(page.hud().pause.y, ISLAND.top, "app launch: the kept-clear pause corner is where the pause button is");
  assert.deepEqual(page.board(), bare, "app launch: same field, size, position and steering box as without insets");
  env = ISLAND;
  onResize();
  assert.deepEqual(page.r.safe, ISLAND, "env() catching up is not added on top");
  env = ISLAND_SIDE;
  fromNative(874, 402, ISLAND_SIDE);
  assert.deepEqual(page.r.safe, ISLAND_SIDE, "app rotation: nothing kept from portrait");
  assert.equal(page.board().style.width, "874px");
  const list = page.timers();
  assert.equal(list.y + list.h, 402 - ISLAND_SIDE.bottom - 10, "sideways: the power list sits on the bottom inset, the side inset does not lift it");
  assert.ok(list.x + list.w >= ISLAND_SIDE.left + 18 + 122 + 80, "sideways: the list fades for a ship under any part of its bars");
  fromNative(402, 874, ISLAND);
  assert.deepEqual(page.r.safe, ISLAND, "and back");
}
for (const [w, h, insets] of [[1440, 900, NONE], [390, 844, NONE], [844, 390, ISLAND_SIDE], [402, 874, ISLAND]] as const) {
  env = insets;
  const page = open(w, h);
  assert.deepEqual(page.r.safe, insets, `website ${w}x${h}: the browser's own insets, as before`);
  env = NONE;
  onResize();
  assert.deepEqual(page.r.safe, NONE, `website ${w}x${h}: and it follows them`);
}
assert.match(swift, /override func viewSafeAreaInsetsDidChange\(\) \{\s*super\.viewSafeAreaInsetsDidChange\(\)\s*syncViewport\(\)/, "native sends insets that change without a layout");
assert.match(swift, /viewDidLayoutSubviews\(\) \{\s*super\.viewDidLayoutSubviews\(\)\s*syncViewport\(\)/);
assert.match(swift, /didFinish navigation: WKNavigation!\) \{\s*syncViewport\(\)/, "and once the page is there to hear them");

console.log("PASS  HUD safe area: app launch, rotation and website insets, on an unchanged field");
console.log("PASS  field aspect [16:10, 16:9], black-bar contain, 1440x900 fills");
