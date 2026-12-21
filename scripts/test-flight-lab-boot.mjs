#!/usr/bin/env node
/**
 * Boot and flow test for the built Flight Lab 04 page, with no browser: runs
 * the page's own inline script in a Node vm against a small fake DOM, canvas,
 * Web Audio, media element, wall clock and storage, and traps every network
 * API (and `new Audio`).
 *
 *   node scripts/test-flight-lab-boot.mjs [/path/to/Orion-Flight-Lab-04.html]
 *
 * Flows covered on the exact built HTML: the embedded score is byte for byte
 * the shipping public/music files, and it follows the screens (menu after a
 * real gesture, battle on launch, held on pause and a hidden tab, game over on
 * the recap, mute and unmute, one element, denied or throwing playback never
 * stalls a flight); the home (one date line, today's three stage names, one
 * goal sentence from the real Daily, three RUN slots, one gold action, one
 * tactical tip, Sound and Help) and Help (open, close, Esc, keys never launch
 * through it); three scored runs with a
 * lower last score and the right best; the debit on takeoff kept through a
 * reload mid-run; pause, resume and a hidden tab never consuming a run; a
 * deliberate forfeit behind a confirm; repeated and early keys; unscored
 * practice after the cap that never writes; a fourth scored launch refused
 * from every button and from a second tab; day rollover on the home and a
 * flight that crosses midnight; blocked and full storage (session only, still
 * three); isolation from older labs and live keys; toggles; phone sizes.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILE = process.argv[2] ?? "/private/tmp/Orion-Flight-Lab-04.html";
const html = readFileSync(FILE, "utf8");
const script = html.slice(html.lastIndexOf("<script>") + 8, html.lastIndexOf("</script>"));
const markup = html.slice(html.indexOf("<body"), html.lastIndexOf("<script>"));
const ids = [...markup.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
const BUTTONS = /^(launch|pause-btn|resume|restart|home|forfeit|keep|confirm-forfeit|again|menu|snd|rm|help-btn|help-close|see-focus)$/;

const DAILY_KEY = "orion.flightlab.v4.daily";
const PREFS_KEY = "orion.flightlab.v4.prefs";
const OPEN = "\u2013";

// the shipping score, by content: sha256 of each public/music file -> track
const TRACK_FILES = { menu: "empire-of-the-stars.mp3", flight: "empire-of-the-stars-battle.mp3", dead: "imperial-procession.mp3" };
const TRACK_VOLUME = { menu: 0.45, flight: 0.35, dead: 0.4 };
const sha = (buf) => createHash("sha256").update(buf).digest("hex");
const TRACK_BY_SHA = new Map(Object.entries(TRACK_FILES).map(([t, f]) => [sha(readFileSync(path.join(ROOT, "public/music", f))), t]));
const PREFIX = "data:audio/mpeg;base64,";
const trackCache = new Map();
/** Which shipping track a media src carries (null: not one of them, byte for byte). */
function trackOf(src) {
  if (!src) return null;
  if (trackCache.has(src)) return trackCache.get(src);
  const t = src.startsWith(PREFIX) ? (TRACK_BY_SHA.get(sha(Buffer.from(src.slice(PREFIX.length), "base64"))) ?? null) : null;
  trackCache.set(src, t);
  return t;
}
const flush = () => new Promise((r) => setImmediate(r));
// Dec 21, 2026 is on Pacific standard time (UTC-8)
const PT = (d, h, m = 0, s = 0) => Date.UTC(2026, 11, d, h + 8, m, s);

let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
};

// ---------------------------------------------------------------- fakes ---

/**
 * One page load. `store` is the browser's storage (pass the same Map to model
 * a reload or a second tab). `storage`: "ok", "blocked" (access throws) or
 * "full" (reads work, writes throw once `fullAfter` writes went through).
 */
function makeEnv({ storage = "ok", store = new Map(), fullAfter = 0, width = 1456, height = 828, coarse = false, wall = PT(21, 10), media = "allow" } = {}) {
  const trapped = [];
  /** Every media element the page made, and every play() it asked for (by track). */
  const mediaEls = [];
  const plays = [];
  const storageKeys = new Set();
  const realStore = store;
  let writes = 0;
  let now = 1000;
  let wallBase = wall - now;
  let rafQueue = [];
  let drawCalls = 0;
  let sourcesStarted = 0;
  /** Texts drawn on any canvas since the last take (null: not recording). */
  let textLog = null;

  const RealDate = Date;
  const wallNow = () => Math.round(wallBase + now);
  class FakeDate extends RealDate {
    constructor(...a) {
      if (a.length === 0) super(wallNow());
      else super(...a);
    }
    static now() {
      return wallNow();
    }
  }

  class EventTarget_ {
    constructor() {
      this._l = {};
    }
    addEventListener(type, fn, opts) {
      const capture = opts === true || (opts && opts.capture === true);
      (this._l[type] ??= []).push({ fn, capture });
    }
    removeEventListener(type, fn) {
      this._l[type] = (this._l[type] ?? []).filter((l) => l.fn !== fn);
    }
    _fire(type, ev, phase) {
      for (const l of [...(this._l[type] ?? [])]) {
        if (phase === "capture" && !l.capture) continue;
        if (phase === "bubble" && l.capture) continue;
        if (ev._stopped) return;
        l.fn.call(this, ev);
      }
    }
  }

  class HTMLElement_ extends EventTarget_ {
    constructor(tag, id = "") {
      super();
      this.tagName = tag.toUpperCase();
      this.id = id;
      this.hidden = false;
      this.textContent = "";
      this.className = "";
      this.style = {};
      this.attrs = {};
      this.children = [];
      const cls = new Set();
      this.classList = {
        add: (c) => cls.add(c),
        remove: (c) => cls.delete(c),
        toggle: (c, on) => ((on ?? !cls.has(c)) ? cls.add(c) : cls.delete(c)),
        contains: (c) => cls.has(c),
      };
      this.isContentEditable = false;
      this.width = 300;
      this.height = 150;
    }
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    }
    getAttribute(k) {
      return this.attrs[k] ?? null;
    }
    appendChild(c) {
      this.children.push(c);
      return c;
    }
    remove() {}
    querySelector() {
      return (this._lbl ??= new HTMLElement_("span"));
    }
    closest(sel) {
      return sel.includes("button") && this.tagName === "BUTTON" ? this : null;
    }
    focus() {
      doc.activeElement = this;
    }
    blur() {
      if (doc.activeElement === this) doc.activeElement = doc.body;
    }
    click(detail = 1) {
      const ev = { type: "click", detail, target: this, preventDefault() {}, stopPropagation() { this._stopped = true; } };
      this._fire("click", ev, "bubble");
    }
    get clientWidth() {
      return parseFloat(this.style.width) || 0;
    }
    get clientHeight() {
      return parseFloat(this.style.height) || 0;
    }
    setPointerCapture() {}
    getContext() {
      return ctx2d;
    }
  }
  class HTMLButtonElement_ extends HTMLElement_ {}
  class HTMLInputElement_ extends HTMLElement_ {}
  class HTMLTextAreaElement_ extends HTMLElement_ {}
  class HTMLSelectElement_ extends HTMLElement_ {}
  class HTMLCanvasElement_ extends HTMLElement_ {}

  const param = () => ({
    value: 0,
    setValueAtTime() { return this; },
    setTargetAtTime() { return this; },
    linearRampToValueAtTime() { return this; },
    exponentialRampToValueAtTime() { return this; },
    cancelScheduledValues() { return this; },
  });
  const gradient = { addColorStop() {} };
  const ctxTarget = {
    canvas: null,
    fillText: (t) => {
      drawCalls++;
      if (textLog) textLog.push(String(t));
    },
    strokeText: () => {
      drawCalls++;
    },
    measureText: (t) => ({ width: String(t).length * 7, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 3 }),
    createRadialGradient: () => gradient,
    createLinearGradient: () => gradient,
    createConicGradient: () => gradient,
    createPattern: () => ({}),
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    createImageData: () => ({ data: new Uint8ClampedArray(4) }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    isPointInPath: () => false,
  };
  const ctx2d = new Proxy(ctxTarget, {
    get(t, p) {
      if (p in t) return t[p];
      return () => {
        drawCalls++;
      };
    },
    set(t, p, v) {
      t[p] = v;
      return true;
    },
  });

  function audioNode() {
    const s = {};
    return new Proxy(s, {
      get(t, p) {
        if (p in t) return t[p];
        if (p === "connect") return (n) => n;
        if (p === "disconnect") return () => {};
        if (p === "start") return () => sourcesStarted++;
        if (p === "stop") return () => {};
        if (p === "then") return undefined;
        t[p] = param();
        return t[p];
      },
      set(t, p, v) {
        t[p] = v;
        return true;
      },
    });
  }
  class FakeAudioContext {
    constructor() {
      this.state = "running";
      this.sampleRate = 48000;
      this.destination = audioNode();
    }
    get currentTime() {
      return now / 1000;
    }
    resume() {
      this.state = "running";
      return Promise.resolve();
    }
    suspend() {
      this.state = "suspended";
      return Promise.resolve();
    }
    createBuffer(_c, len) {
      return { getChannelData: () => new Float32Array(len), length: len };
    }
  }
  for (const m of ["createGain", "createOscillator", "createBufferSource", "createBiquadFilter", "createDynamicsCompressor", "createStereoPanner", "createWaveShaper", "createDelay", "createConstantSource"]) {
    FakeAudioContext.prototype[m] = function () {
      return audioNode();
    };
  }

  const elements = new Map();
  const make = (tag, id) => {
    const El = tag === "button" ? HTMLButtonElement_ : tag === "canvas" ? HTMLCanvasElement_ : HTMLElement_;
    const el = new El(tag, id);
    if (id) elements.set(id, el);
    return el;
  };
  for (const id of ids) make(id === "game" ? "canvas" : BUTTONS.test(id) ? "button" : "div", id);
  ctxTarget.canvas = elements.get("game");
  for (const m of markup.matchAll(/<\w+\s[^>]*\bid="([^"]+)"[^>]*>/g)) {
    if (/\shidden[\s>]/.test(m[0])) elements.get(m[1]).hidden = true;
  }

  const doc = new (class extends EventTarget_ {})();
  doc.body = make("body", "");
  doc.activeElement = doc.body;
  doc.hidden = false;
  doc.getElementById = (id) => elements.get(id) ?? null;
  /** A media element with the browser's behaviour that matters here: a new src loads from 0, play may be refused. */
  class FakeMedia extends HTMLElement_ {
    constructor() {
      super("audio");
      this._src = "";
      this.loop = false;
      this.volume = 1;
      this.muted = false;
      this.currentTime = 0;
      this.preload = "";
      this.paused = true;
    }
    get src() {
      return this._src;
    }
    set src(v) {
      this._src = String(v);
      this.currentTime = 0;
      this.paused = true;
    }
    get track() {
      return trackOf(this._src);
    }
    play() {
      plays.push(this.track);
      if (media === "throw") throw new Error("play threw");
      if (media === "deny") {
        const err = new Error("NotAllowedError");
        err.name = "NotAllowedError";
        return Promise.reject(err);
      }
      this.paused = false;
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
  }
  doc.createElement = (tag) => {
    if (String(tag).toLowerCase() !== "audio") return make(tag, "");
    const m = new FakeMedia();
    mediaEls.push(m);
    return m;
  };

  const ls = {
    getItem(k) {
      storageKeys.add(k);
      return realStore.has(k) ? realStore.get(k) : null;
    },
    setItem(k, v) {
      storageKeys.add(k);
      if (storage === "full" && writes >= fullAfter) throw new Error("QuotaExceededError");
      writes++;
      realStore.set(k, String(v));
    },
    removeItem(k) {
      storageKeys.add(k);
      realStore.delete(k);
    },
  };
  const trap = (name) =>
    function () {
      trapped.push(name);
      throw new Error(`${name} must never be called`);
    };

  const win = new (class extends EventTarget_ {})();
  Object.assign(win, {
    document: doc,
    innerWidth: width,
    innerHeight: height,
    devicePixelRatio: 2,
    visualViewport: undefined,
    navigator: { userAgent: "node-smoke", maxTouchPoints: coarse ? 5 : 0, sendBeacon: trap("sendBeacon") },
    performance: { now: () => now },
    requestAnimationFrame: (cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    },
    cancelAnimationFrame() {},
    setTimeout: (fn) => {
      fn();
      return 0;
    },
    clearTimeout() {},
    getComputedStyle: () => ({ paddingTop: "0px", paddingRight: "0px", paddingBottom: "0px", paddingLeft: "0px", opacity: "1" }),
    matchMedia: (q) => ({ matches: coarse && q.includes("coarse"), media: q, addEventListener() {}, removeEventListener() {} }),
    HTMLElement: HTMLElement_,
    HTMLButtonElement: HTMLButtonElement_,
    HTMLInputElement: HTMLInputElement_,
    HTMLTextAreaElement: HTMLTextAreaElement_,
    HTMLSelectElement: HTMLSelectElement_,
    HTMLCanvasElement: HTMLCanvasElement_,
    AudioContext: FakeAudioContext,
    fetch: trap("fetch"),
    XMLHttpRequest: trap("XMLHttpRequest"),
    WebSocket: trap("WebSocket"),
    EventSource: trap("EventSource"),
    Audio: trap("Audio"),
    Image: trap("Image"),
    structuredClone,
    queueMicrotask,
    Intl,
    Math,
    Date: FakeDate,
    JSON,
    console,
    Promise,
    Float32Array,
    Uint8ClampedArray,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Object,
    Array,
    Number,
    String,
    Boolean,
    Error,
    Symbol,
    Proxy,
    Reflect,
  });
  Object.defineProperty(win, "localStorage", {
    get() {
      if (storage === "blocked") throw new Error("SecurityError: storage blocked");
      return ls;
    },
  });
  win.window = win;
  win.self = win;
  win.globalThis = win;

  const context = vm.createContext(win);
  vm.runInContext(script, context, { filename: "flight-lab.js" });

  const el = (id) => elements.get(id);
  const pump = (ms) => {
    const frames = Math.round(ms / (1000 / 60));
    for (let i = 0; i < frames; i++) {
      now += 1000 / 60;
      const q = rafQueue;
      rafQueue = [];
      for (const cb of q) cb(now);
    }
  };
  const key = (type, code, { repeat = false } = {}) => {
    const ev = {
      type,
      code,
      key: code,
      repeat,
      target: doc.activeElement,
      defaultPrevented: false,
      _stopped: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {
        this._stopped = true;
      },
    };
    doc._fire(type, ev, "capture");
    if (!ev._stopped) doc._fire(type, ev, "bubble");
    if (!ev._stopped) win._fire(type, ev, "bubble");
    // a focused button's own default action, as a browser does it
    const a = doc.activeElement;
    if (!ev.defaultPrevented && a instanceof HTMLButtonElement_) {
      if ((type === "keydown" && code === "Enter") || (type === "keyup" && code === "Space")) a.click(0);
    }
    return ev;
  };
  const press = (code) => {
    key("keydown", code);
    key("keyup", code);
  };
  const setHidden = (h) => {
    doc.hidden = h;
    doc._fire("visibilitychange", { type: "visibilitychange" }, "bubble");
  };
  const resize = (w, h) => {
    win.innerWidth = w;
    win.innerHeight = h;
    win._fire("resize", { type: "resize" }, "bubble");
  };
  /** A real gesture that is not a button press (a tap on the backdrop). */
  const gesture = () => {
    const ev = { type: "pointerdown", target: doc.body, pointerId: 9, clientX: 1, clientY: 1, button: 0, _stopped: false, preventDefault() {}, stopPropagation() { this._stopped = true; } };
    doc._fire("pointerdown", ev, "capture");
  };
  return {
    el,
    pump,
    key,
    press,
    setHidden,
    resize,
    gesture,
    mediaEls,
    plays,
    /** The page's one media element (null before the score first plays). */
    get media() {
      return mediaEls[0] ?? null;
    },
    /** The track heard right now (null when silent). */
    get heard() {
      const m = mediaEls[0];
      return m && !m.paused && !m.muted ? m.track : null;
    },
    doc,
    trapped,
    storageKeys,
    realStore,
    setWall: (ms) => {
      wallBase = ms - now;
    },
    get drawCalls() {
      return drawCalls;
    },
    /** Start (or stop) keeping every text the page draws. */
    recordTexts: (on) => {
      textLog = on ? [] : null;
    },
    /** The texts drawn since the last take. */
    takeTexts: () => {
      const t = textLog ?? [];
      if (textLog) textLog = [];
      return t;
    },
    get sourcesStarted() {
      return sourcesStarted;
    },
  };
}

const visible = (e) => e && !e.hidden;
const text = (env, id) => env.el(id).textContent;
const cls = (env, id) => env.el(id).className;
const pts = (s) => Number(String(s).replace(/,/g, ""));
const fmt = (n) => n.toLocaleString("en-US");
const daily = (env) => JSON.parse(env.realStore.get(DAILY_KEY) ?? "null");
const attemptsOf = (env, date) => daily(env)?.days?.[date]?.attempts ?? [];
const slotTexts = (env, prefix = "slot") => [1, 2, 3].map((n) => text(env, `${prefix}-${n}-v`));
/** The home's course line (stage names), goal sentence (with its tone) and tip. */
const STAGE_NAMES = ["CROSSFIRE", "STAMPEDE", "THE NET"];
const stages = (env) => [1, 2, 3].map((n) => text(env, `stage-${n}`));
const goal = (env) => `${text(env, "home-goal-lead")} ${text(env, "home-goal-aim")}`;
const goalTone = (env) => cls(env, "home-goal-aim").replace(/^goal-aim\s*/, "");
const tip = (env) => text(env, "home-tip");
const DESK_TIP = "Drag or use arrows to dodge.";
const TOUCH_TIP = "Drag anywhere to dodge.";
const CHARGER_TIP = "Dodge when the red line turns solid.";
const FOCUS_TIP = "Fly close past two drones to slow the swarm.";
const RESET_TIP = /^Next daily in \d+h \d\dm\.$/;

/** Keys held over time, per strategy (ms since takeoff). */
const STRATEGIES = {
  idle: () => [],
  right: () => ["KeyD"],
  up: () => ["KeyW"],
  zig: (t) => (Math.floor(t / 700) % 2 ? ["KeyA"] : ["KeyD"]),
  box: (t) => [["KeyW"], ["KeyD"], ["KeyS"], ["KeyA"]][Math.floor(t / 900) % 4],
};
function flyToRecap(env, strategy = "idle", step = 100, limit = 240_000) {
  let held = [];
  let t = 0;
  while (!visible(env.el("recap")) && t < limit) {
    const want = STRATEGIES[strategy](t);
    for (const k of held) if (!want.includes(k)) env.key("keyup", k);
    for (const k of want) if (!held.includes(k)) env.key("keydown", k);
    held = want;
    env.pump(step);
    t += step;
  }
  for (const k of held) env.key("keyup", k);
  return t;
}

// ------------------------------------------------- probe: strategy scores ---
// Each strategy flies the same seeded course, so its score is fixed for the
// date: fly each once (scored, then practice) to order the real test's runs.

const probe = makeEnv();
probe.pump(800);
const probeScores = {};
for (const s of Object.keys(STRATEGIES)) {
  probe.el("launch").click();
  flyToRecap(probe, s);
  probeScores[s] = pts(text(probe, "recap-score"));
  probe.pump(500);
  probe.el("menu").click();
  probe.pump(500);
}
const distinct = Object.entries(probeScores)
  .filter(([, v], i, all) => all.findIndex(([, w]) => w === v) === i)
  .sort((a, b) => b[1] - a[1]);
check("probe: strategies give at least three different scores", distinct.length >= 3, JSON.stringify(probeScores));
// order: middle, highest, lowest (the final shot scores lowest)
const plan = [distinct[1][0], distinct[0][0], distinct[distinct.length - 1][0]];

// ---------------------------------------------- A: the full local Daily ---

const V1 = JSON.stringify({ v: 1, days: { "2026-12-21": { date: "2026-12-21", flights: [{ time: 99, score: 999999, kills: 0, grazes: 0, splits: [], focus: 0, baitKills: 0, at: 1 }], taught: true } } });
const V2 = JSON.stringify({ v: 2, days: { "2026-12-21": { date: "2026-12-21", flights: [{ time: 80, score: 888888, kills: 0, grazes: 0, splits: [], focus: 0, baitKills: 0, at: 1 }], taught: true } } });
const OLD_PREFS = JSON.stringify({ sound: false, reduced: true });
const V3 = JSON.stringify({ v: 3, days: { "2026-12-21": { date: "2026-12-21", attempts: [{ id: "x", n: 1, status: "done", at: 1, result: { time: 70, score: 777777, kills: 0, grazes: 0, splits: [], focus: 0, baitKills: 0, at: 1 } }], taught: true } } });
const V3_PREFS = JSON.stringify({ sound: false, reduced: true });
const LIVE = JSON.stringify({ callsign: "PILOT" });
const shared = new Map([
  ["orion.flightlab.v1", V1],
  ["orion.flightlab.v2", V2],
  ["orion.flightlab.prefs.v1", OLD_PREFS],
  ["orion.flightlab.v3.daily", V3],
  ["orion.flightlab.v3.prefs", V3_PREFS],
  ["orion.settings", LIVE],
]);

// the embedded score, straight from the page bytes (indexOf, no regex over base64)
{
  const found = [];
  for (let i = html.indexOf(PREFIX); i >= 0; i = html.indexOf(PREFIX, i + 1)) {
    const end = Math.min(...['"', "'", "`"].map((q) => html.indexOf(q, i)).filter((n) => n > i));
    const src = html.slice(i, end);
    if (src.length > PREFIX.length) found.push(trackOf(src));
  }
  check("the page embeds the three shipping tracks byte for byte, once each", found.length === 3 && ["menu", "flight", "dead"].every((t) => found.includes(t)), found.join(","));
  check("media is allowed from embedded data only", /media-src data:;/.test(html) && /default-src 'none'/.test(html) && !/media-src[^;]*(https?:|blob:)/.test(html));
}

const A = makeEnv({ store: shared });
A.pump(1500);
check("boots to the home screen", visible(A.el("start")) && !visible(A.el("hud")) && !visible(A.el("recap")));
check("home shows today's date, once, as a local daily", text(A, "day-title") === "DEC 21 · LOCAL DAILY", text(A, "day-title"));
check("three open slots (dashes), run 1 next, no best yet (older lab scores ignored)", slotTexts(A).join("|") === [OPEN, OPEN, OPEN].join("|") && /\bnext\b/.test(cls(A, "slot-1")) && ![1, 2, 3].some((n) => /\bbest\b/.test(cls(A, `slot-${n}`))));
check("the one gold action names the run", text(A, "launch") === "LAUNCH · 1/3", text(A, "launch"));
check("its spoken name says what it does", A.el("launch").getAttribute("aria-label") === "Launch scored run 1 of 3.", A.el("launch").getAttribute("aria-label"));
check("Launch has focus", A.doc.activeElement === A.el("launch"));
check("03's wordy blocks stay gone (no intro, goal or best card, day course, final, focus tip or local note ids)", !["goal", "day-best", "day-course", "final", "focus-tip", "local-note"].some((id) => ids.includes(id)));
check("Help holds the course identity", /^Today's course: [A-Z ]+ · [A-Z ]+ · [A-Z ]+\.$/.test(text(A, "help-course")), text(A, "help-course"));
check(
  "home names today's three stages in launch order, the same course as Help",
  stages(A).every((s) => STAGE_NAMES.includes(s)) && new Set(stages(A)).size === 3 && text(A, "help-course") === `Today's course: ${stages(A).join(" · ")}.`,
  stages(A).join(" › "),
);
{
  const line = /<p id="stage-line"[^]*?<\/p>/.exec(markup)?.[0] ?? "";
  const seps = [...line.matchAll(/<span class="sep" aria-hidden="true">›<\/span>/g)].length;
  check("course line: under the date, two quiet arrows, no second LOCAL DAILY", seps === 2 && !/LOCAL|DAILY/.test(line) && markup.indexOf('id="day-title"') < markup.indexOf('id="stage-line"') && markup.indexOf('id="stage-line"') < markup.indexOf("</header>"), line.slice(0, 80));
}
check("home order: goal over the slots, the tip right under Launch", markup.indexOf('id="home-goal"') < markup.indexOf('id="slot-1"') && markup.indexOf('id="slot-3"') < markup.indexOf('id="launch"') && /id="launch"[^]*?<\/button>\s*<p id="home-tip"/.test(markup));
check("home slots are labelled RUN 1, RUN 2, RUN 3", [1, 2, 3].every((n) => new RegExp(`id="slot-${n}"[^>]*><span class="slot-n" aria-hidden="true">RUN ${n}<`).test(markup)));
check("fresh day: three runs, the best counts", goal(A) === "Three runs. Your best score counts." && goalTone(A) === "fresh", goal(A));
check("fresh day on a desktop: a controls tip", tip(A) === DESK_TIP, tip(A));
check("LOCAL and OFFLINE labels, not a ranked board", /LOCAL DAILY · OFFLINE/.test(markup) && /Not Orion's ranked Daily Patrol/.test(markup) && !/LEADERBOARD/i.test(markup));
check("page title says Flight Lab 04", /Flight Lab 04/.test(html.slice(0, html.indexOf("</title>"))) && /FLIGHT LAB 04/.test(markup));
check("Help teaches FOCUS in plain words and the Ram", /id="help"[\s\S]*close past two different drones within 2\.6 s[\s\S]*RAM/.test(markup));
check("demo draws on the canvas", A.drawCalls > 500, `${A.drawCalls} draw calls`);
check("no audio before a gesture", A.sourcesStarted === 0 && A.plays.length === 0);
check("prefs come from the v4 key only (older lab prefs ignored)", A.el("snd").getAttribute("aria-pressed") === "true");

// Help: opens over the home, closes by button and Esc, keys never launch through it
A.el("help-btn").click();
check("Help opens with focus on Back", visible(A.el("help")) && A.doc.activeElement === A.el("help-close"));
A.doc.activeElement = A.doc.body;
A.press("Enter");
A.press("Space");
A.pump(100);
check("Space and Enter with Help open launch nothing", visible(A.el("help")) && visible(A.el("start")) && !daily(A));
A.key("keydown", "Escape");
A.key("keyup", "Escape");
check("Esc closes Help back to the home", !visible(A.el("help")) && visible(A.el("start")) && A.doc.activeElement === A.el("launch"));
A.el("help-btn").click();
A.el("help-close").click();
check("Back closes Help, focus on the gold action", !visible(A.el("help")) && A.doc.activeElement === A.el("launch") && !daily(A));
A.pump(400);

// the score: the menu theme after a real gesture
A.gesture();
check("a real gesture starts the menu theme (looping, 0.45)", A.heard === "menu" && A.media.loop && Math.abs(A.media.volume - TRACK_VOLUME.menu) < 1e-9, `${A.heard} ${A.media?.volume}`);

// run 1
A.el("launch").click();
A.pump(300);
check("Launch starts run 1", visible(A.el("hud")) && !visible(A.el("start")));
check("HUD shows mode and attempt", text(A, "hud-mode") === "RUN 1/3 · LOCAL DAILY" && /\bdaily\b/.test(cls(A, "hud-mode")), text(A, "hud-mode"));
let at = attemptsOf(A, "2026-12-21");
check("run 1 is debited on takeoff", at.length === 1 && at[0].status === "flying" && at[0].n === 1, JSON.stringify(at));
check("the battle theme plays from the launch press, at 0.35", A.heard === "flight" && Math.abs(A.media.volume - TRACK_VOLUME.flight) < 0.02, `${A.heard} ${A.media?.volume}`);
A.media.currentTime = 42;

A.key("keydown", "Escape");
A.key("keyup", "Escape");
check("Esc pauses", visible(A.el("pause")));
check("the score holds on the pause card", A.heard === null && A.media.paused);
check("scored pause offers a forfeit, not Restart or Menu", visible(A.el("forfeit")) && !visible(A.el("practice-row")) && text(A, "forfeit") === "FORFEIT RUN 1");
check("pause says pausing never uses a run", /PAUSING NEVER USES A RUN/.test(text(A, "pause-sub")), text(A, "pause-sub"));
A.pump(400);
A.el("restart").click();
A.el("home").click();
A.pump(400);
check("hidden Restart and Menu do nothing on a scored run", visible(A.el("pause")) && attemptsOf(A, "2026-12-21").length === 1);
const startedPaused = A.sourcesStarted;
A.pump(3000);
check("score stays quiet while paused", A.sourcesStarted - startedPaused < 60);
A.key("keydown", "Escape");
A.key("keyup", "Escape");
check("Esc resumes", !visible(A.el("pause")) && visible(A.el("hud")));
check("the battle theme resumes where it was (no restart)", A.heard === "flight" && A.media.currentTime === 42);
A.setHidden(true);
check("hidden tab pauses", visible(A.el("pause")));
check("a hidden tab holds the score", A.heard === null);
A.setHidden(false);
check("the tab coming back keeps the pause card quiet", A.heard === null && visible(A.el("pause")));
A.pump(400);
A.el("resume").click();
check("Resume resumes", !visible(A.el("pause")));
check("and the score with it", A.heard === "flight" && A.media.currentTime === 42);
check("pause, resume and a hidden tab use no run", attemptsOf(A, "2026-12-21").length === 1);

// hold Space through the flight: it must not relaunch when the recap shows
A.key("keydown", "Space");
flyToRecap(A, plan[0]);
check("run 1 ends in the recap", visible(A.el("recap")));
check("the recap plays the game-over theme", A.heard === "dead" && A.media.currentTime === 0);
const s1 = pts(text(A, "recap-score"));
check("recap leads with the score", Number.isFinite(s1) && /^[\d,]+$/.test(text(A, "recap-score")), text(A, "recap-score"));
check("recap shows survival as secondary", /^\d+:\d\d$/.test(text(A, "recap-time")));
check("recap kicker names run 1", text(A, "recap-kicker") === "RUN 1 OF 3 · LOCAL DAILY", text(A, "recap-kicker"));
check("first score: on the board, runs left", /^On the board: [\d,]+\. 2 runs left\.$/.test(text(A, "recap-gap")), text(A, "recap-gap"));
check("recap slots: run 1 scored, current and best", text(A, "rslot-1-v") === text(A, "recap-score") && /current/.test(cls(A, "rslot-1")) && /best/.test(cls(A, "rslot-1")));
check("recap main button: run 2, focused", text(A, "again") === "LAUNCH · 2/3" && A.doc.activeElement === A.el("again"));
check("recap has one takeaway line", text(A, "recap-take").length > 20, text(A, "recap-take"));
at = attemptsOf(A, "2026-12-21");
check("run 1 result attached to its slot", at.length === 1 && at[0].status === "done" && at[0].result.score === s1);
A.key("keydown", "Space", { repeat: true });
A.pump(600);
check("a held Space (key repeat) does not launch", visible(A.el("recap")));
A.key("keyup", "Space");
check("a key held from the flight does not launch on release", visible(A.el("recap")) && attemptsOf(A, "2026-12-21").length === 1);
A.key("keydown", "Space");
A.pump(50);
check("a fresh Space launches run 2", visible(A.el("hud")) && text(A, "hud-mode") === "RUN 2/3 · LOCAL DAILY");
check("retry: the battle theme again, from the top", A.heard === "flight" && A.media.currentTime === 0);
A.key("keyup", "Space");
check("run 2 debited", attemptsOf(A, "2026-12-21").length === 2);

// run 2, then presses inside the guard do nothing
flyToRecap(A, plan[1], 50);
const s2 = pts(text(A, "recap-score"));
A.el("again").click();
A.press("Enter");
check("a press inside 350 ms of the recap is ignored", visible(A.el("recap")) && attemptsOf(A, "2026-12-21").length === 2);
const best12 = Math.max(s1, s2);
const bestRun12 = s2 > s1 ? 2 : 1;
check("run 2 gap compares against the best", s2 > s1 ? /^New best: \+/.test(text(A, "recap-gap")) : /short of your best|Tied your best/.test(text(A, "recap-gap")), text(A, "recap-gap"));
check("recap main button: final shot", text(A, "again") === "FINAL SHOT · 3/3", text(A, "again"));
A.pump(400);
A.el("menu").click();
A.pump(400);
check("home plays the menu theme again", A.heard === "menu");
check(
  "home after run 2 shows the final shot, its target spoken",
  text(A, "launch") === "FINAL SHOT · 3/3" && A.el("launch").getAttribute("aria-label") === `Launch scored run 3 of 3, your final shot today. Best so far ${fmt(best12)}.`,
  `${text(A, "launch")} / ${A.el("launch").getAttribute("aria-label")}`,
);
check("home slots: two scores, the best highlighted, one dash", slotTexts(A).join("|") === `${fmt(s1)}|${fmt(s2)}|${OPEN}` && /\bbest\b/.test(cls(A, `slot-${bestRun12}`)), slotTexts(A).join("|"));
check("last run with a best: the best is the target", goal(A) === `Last run. Beat ${fmt(best12)}.` && goalTone(A) === "target", goal(A));
check("last run: the FOCUS tip", tip(A) === FOCUS_TIP, tip(A));
check("one media element carried every track", A.mediaEls.length === 1, `${A.mediaEls.length}`);

// a second tab on the same storage flies run 3 while this home still offers it
const B = makeEnv({ store: shared });
B.pump(800);
check("second tab sees runs 1 and 2", text(B, "launch") === "FINAL SHOT · 3/3");
B.el("launch").click();
B.pump(300);
check("second tab took run 3 with the final-shot cue", attemptsOf(B, "2026-12-21").length === 3 && /last-shot/.test(cls(B, "hud-mode")) && text(B, "banner-title") === "FINAL SHOT");
A.el("launch").click();
A.pump(300);
check("stale home: the press refreshes and launches nothing", visible(A.el("start")) && attemptsOf(A, "2026-12-21").length === 3 && text(A, "launch") === "PRACTICE", text(A, "launch"));
check("refreshed home shows the run in flight elsewhere", text(A, "slot-3-v") === "Unfinished", text(A, "slot-3-v"));
flyToRecap(B, plan[2]);
const s3 = pts(text(B, "recap-score"));
check("the final shot scores lower than the best", s3 < best12, `${s1} / ${s2} / ${s3}`);
check("final recap kicker", text(B, "recap-kicker") === "FINAL SHOT · RUN 3 OF 3", text(B, "recap-kicker"));
check("second tab: its own Launch press started the score, the recap plays game over", B.plays[0] === "flight" && B.heard === "dead" && B.mediaEls.length === 1, B.plays.join(","));
check("final summary: winning run and the reset", new RegExp(`^Daily complete\\. Best ${fmt(best12)} from run ${bestRun12}\\. Next daily in \\d+h \\d\\dm\\.$`).test(text(B, "recap-final")), text(B, "recap-final"));
check("final recap: gap to the best", text(B, "recap-gap") === `${fmt(best12 - s3)} short of your best ${fmt(best12)}.`, text(B, "recap-gap"));
check("final recap offers practice with focus on Home", text(B, "again") === "PRACTICE" && B.doc.activeElement === B.el("menu"));
B.doc.activeElement = B.doc.body;
B.pump(400);
B.press("Space");
B.pump(100);
check("Space on no button after the final run does not start practice", visible(B.el("recap")));
const after3 = A.realStore.get(DAILY_KEY);
const d3 = daily(A).days["2026-12-21"].attempts;
check("three results kept, the lower last one beside the best", d3.map((a) => a.result?.score).join(",") === [s1, s2, s3].join(","), d3.map((a) => a.result?.score).join(","));

// back in the first tab: the home follows within a second
A.pump(1200);
check("first tab home: daily complete, practice offered, three scores", text(A, "launch") === "PRACTICE" && slotTexts(A).join("|") === [s1, s2, s3].map(fmt).join("|"), slotTexts(A).join("|"));
check("winning slot marked best", /\bbest\b/.test(cls(A, `slot-${bestRun12}`)) && !/\bbest\b/.test(cls(A, "slot-3")));
check("Help names the next reset once the daily is done", /\. Next daily in \d+h \d\dm\.$/.test(text(A, "help-course")), text(A, "help-course"));
check("daily done: the real best, practice said unscored", goal(A) === `Best today ${fmt(best12)}. Practice is unscored.` && goalTone(A) === "done", goal(A));
check("daily done: the tip is the next reset", RESET_TIP.test(tip(A)), tip(A));

// practice: unlimited, unscored, never written
A.el("launch").click();
A.pump(300);
check("after three runs the main button flies practice", text(A, "hud-mode") === "PRACTICE · UNSCORED" && /practice/.test(cls(A, "hud-mode")));
check("practice is not a fourth run", attemptsOf(A, "2026-12-21").length === 3);
A.el("pause-btn").click();
check("practice pause keeps Restart and Menu, no forfeit", visible(A.el("practice-row")) && !visible(A.el("forfeit")));
A.pump(400);
A.el("restart").click();
A.pump(300);
check("practice Restart flies practice again", visible(A.el("hud")) && text(A, "hud-mode") === "PRACTICE · UNSCORED");
flyToRecap(A, "right");
check("practice recap is labelled unscored", text(A, "recap-kicker") === "PRACTICE · UNSCORED" && /Practice: not saved\.$/.test(text(A, "recap-gap")), text(A, "recap-gap"));
check("practice again button", text(A, "again") === "PRACTICE AGAIN");
check("practice never writes the Daily", A.realStore.get(DAILY_KEY) === after3);
A.pump(400);
A.press("Enter");
A.pump(100);
check("Enter flies practice again, still unscored", text(A, "hud-mode") === "PRACTICE · UNSCORED" && A.realStore.get(DAILY_KEY) === after3);
A.el("pause-btn").click();
A.pump(400);
A.el("home").click();
A.pump(300);
check("no button launches a fourth scored run", attemptsOf(A, "2026-12-21").length === 3 && text(A, "launch") === "PRACTICE");
check("after practice the home goal is unchanged: practice set no best", goal(A) === `Best today ${fmt(best12)}. Practice is unscored.` && RESET_TIP.test(tip(A)), goal(A));

// toggles persist under the v4 prefs key only; Sound mutes and unmutes the score
check("home: the menu theme is heard before muting", A.heard === "menu");
A.el("snd").click();
check("Sound off pauses and mutes the score", A.heard === null && A.media.paused && A.el("snd").getAttribute("aria-pressed") === "false");
A.el("help-btn").click();
A.el("rm").click();
A.el("help-close").click();
const prefs = JSON.parse(A.realStore.get(PREFS_KEY) ?? "null");
check("sound and motion toggles persist (v4 key)", prefs && prefs.sound === false && prefs.reduced === true, JSON.stringify(prefs));
check("reduced motion flags the page", A.doc.body.classList.contains("reduced"));
A.el("snd").click();
check("Sound on brings the menu theme back", A.heard === "menu" && A.el("snd").getAttribute("aria-pressed") === "true");

for (const [w, h] of [[1456, 828], [728, 490], [667, 375], [535, 855], [390, 740], [360, 576]]) {
  A.resize(w, h);
  A.pump(300);
}
A.pump(400);
A.el("launch").click();
A.pump(2000);
check("resizes and flies at phone sizes", visible(A.el("hud")));
check("still one media element, never two tracks at once", A.mediaEls.length === 1 && A.heard === "flight");

check(
  "older labs (01, 02, 03) and live keys untouched",
  shared.get("orion.flightlab.v1") === V1 &&
    shared.get("orion.flightlab.v2") === V2 &&
    shared.get("orion.flightlab.prefs.v1") === OLD_PREFS &&
    shared.get("orion.flightlab.v3.daily") === V3 &&
    shared.get("orion.flightlab.v3.prefs") === V3_PREFS &&
    shared.get("orion.settings") === LIVE,
);
const foreign = [...A.storageKeys, ...B.storageKeys].filter((k) => !k.startsWith("orion.flightlab.v4."));
check("storage touched only Flight Lab 04 keys", foreign.length === 0, foreign.join(","));
check("no network API (or new Audio) was touched", A.trapped.length === 0 && B.trapped.length === 0 && probe.trapped.length === 0, [...A.trapped, ...B.trapped].join(","));
check("every track the page played is a shipping file", [...A.plays, ...probe.plays].every((t) => t !== null), [...new Set(A.plays)].join(","));

// ------------------------------------- C: reload mid-run keeps the debit ---

const cStore = new Map();
const C = makeEnv({ store: cStore });
C.pump(800);
C.el("launch").click();
C.pump(2500);
const C2 = makeEnv({ store: cStore }); // the page reloads mid-flight
C2.pump(800);
check("reload: run 1 stays used as Unfinished", text(C2, "slot-1-v") === "Unfinished" && /flying/.test(cls(C2, "slot-1")));
check("reload: the next launch is run 2", text(C2, "launch") === "LAUNCH · 2/3" && C2.el("launch").getAttribute("aria-label") === "Launch scored run 2 of 3.", text(C2, "launch"));
check("an unfinished run is no best: two runs left, set a first score", goal(C2) === "Two runs left. Set your first score." && goalTone(C2) === "fresh", goal(C2));
check("after one attempt: the charger tip", tip(C2) === CHARGER_TIP, tip(C2));
C2.press("Enter");
C2.pump(300);
check("reload: Enter launches run 2", text(C2, "hud-mode") === "RUN 2/3 · LOCAL DAILY" && attemptsOf(C2, "2026-12-21").length === 2);

// deliberate forfeit, behind a confirm
C2.key("keydown", "Escape");
C2.key("keyup", "Escape");
C2.pump(400);
C2.el("forfeit").click();
check("forfeit asks to confirm, Keep Flying focused", visible(C2.el("confirm-card")) && !visible(C2.el("pause-card")) && C2.doc.activeElement === C2.el("keep"));
check("confirm names the run", text(C2, "confirm-title") === "FORFEIT RUN 2?", text(C2, "confirm-title"));
C2.el("confirm-forfeit").click();
check("a confirm inside 350 ms is ignored", visible(C2.el("confirm-card")) && attemptsOf(C2, "2026-12-21")[1].status === "flying");
C2.pump(400);
C2.press("Enter"); // Enter on the focused Keep Flying
check("Enter on Keep Flying goes back", !visible(C2.el("confirm-card")) && visible(C2.el("pause-card")));
C2.pump(400);
C2.el("forfeit").click();
C2.key("keydown", "Escape");
C2.key("keyup", "Escape");
check("Esc backs out of the confirm", !visible(C2.el("confirm-card")) && visible(C2.el("pause")));
C2.pump(400);
C2.el("forfeit").click();
C2.pump(400);
C2.el("confirm-forfeit").click();
C2.pump(300);
check("confirmed forfeit goes home", visible(C2.el("start")));
check("forfeit keeps the slot used, no score", text(C2, "slot-2-v") === "Forfeit" && attemptsOf(C2, "2026-12-21")[1].status === "forfeit" && attemptsOf(C2, "2026-12-21").length === 2);
check("after a forfeit the final shot is next", text(C2, "launch") === "FINAL SHOT · 3/3" && slotTexts(C2)[2] === OPEN, text(C2, "launch"));
check("last run with no best: set your score, the FOCUS tip", goal(C2) === "Last run. Set your score." && goalTone(C2) === "fresh" && tip(C2) === FOCUS_TIP, `${goal(C2)} / ${tip(C2)}`);

// --------------------------------------------- D: rollover and midnight ---

const D = makeEnv({ wall: PT(21, 23, 59, 58) });
D.pump(800);
check("home before midnight shows Dec 21", text(D, "day-title") === "DEC 21 · LOCAL DAILY");
D.pump(2500);
check("home rolls over to Dec 22 by itself", text(D, "day-title") === "DEC 22 · LOCAL DAILY" && visible(D.el("start")), text(D, "day-title"));
check("rollover launches nothing", !daily(D));

const E = makeEnv({ wall: PT(21, 23, 59, 55) });
E.pump(800);
E.el("launch").click();
E.pump(300);
flyToRecap(E, "idle");
const eScore = pts(text(E, "recap-score"));
const e21 = attemptsOf(E, "2026-12-21");
check("a flight across midnight stays on its launch date", e21.length === 1 && e21[0].status === "done" && e21[0].result.score === eScore && attemptsOf(E, "2026-12-22").length === 0);
check("after midnight the recap button goes home", text(E, "again") === "HOME · NEW DAY", text(E, "again"));
E.pump(400);
E.press("Enter");
E.pump(300);
check("home shows the new day, nothing launched", visible(E.el("start")) && text(E, "day-title") === "DEC 22 · LOCAL DAILY" && text(E, "launch") === "LAUNCH · 1/3" && attemptsOf(E, "2026-12-22").length === 0);

// a stale home press across midnight: refresh, no launch
const F = makeEnv({ wall: PT(21, 23, 59, 59) });
F.pump(400);
F.setWall(PT(22, 0, 0, 1));
F.el("launch").click();
F.pump(100);
check("a press across midnight refreshes the home and launches nothing", visible(F.el("start")) && text(F, "day-title") === "DEC 22 · LOCAL DAILY" && !daily(F));

// ------------------------------------------------ G, H: storage failures ---

function flyOut(env, label, from) {
  for (let n = from; n <= 3; n++) {
    env.el("launch").click();
    env.pump(300);
    check(`${label}: run ${n} flies scored`, text(env, "hud-mode") === `RUN ${n}/3 · LOCAL DAILY`, text(env, "hud-mode"));
    flyToRecap(env, "idle");
    env.pump(500);
    env.el("menu").click();
    env.pump(500);
  }
  env.el("launch").click();
  env.pump(300);
  check(`${label}: the next press is practice`, text(env, "hud-mode") === "PRACTICE · UNSCORED", text(env, "hud-mode"));
  env.el("pause-btn").click();
  env.pump(400);
  env.el("home").click();
  env.pump(300);
}

const G = makeEnv({ storage: "blocked", width: 390, height: 740, coarse: true });
G.pump(800);
check("blocked storage: boots with the session-only note", visible(G.el("start")) && visible(G.el("session-note")));
check("blocked storage: the note is one small chip on the date line, Help explains it", /<p class="day-line">[^]*?id="session-note"[^>]*>SESSION ONLY</.test(markup) && visible(G.el("help-session")));
check("first view without storage: still the same one gold action", text(G, "launch") === "LAUNCH · 1/3" && slotTexts(G).join("|") === [OPEN, OPEN, OPEN].join("|"));
check("touch device: touch hint", G.el("controls").children.map((c) => c.textContent).join("").includes("Drag anywhere"));
check("touch device: the home tip is the touch one", tip(G) === TOUCH_TIP, tip(G));
G.el("launch").click();
G.pump(300);
check("blocked storage: HUD shows SESSION ONLY", visible(G.el("session-chip")));
G.el("pause-btn").click();
G.pump(400);
G.el("forfeit").click();
G.pump(400);
G.el("confirm-forfeit").click();
G.pump(400);
check("one forfeit, no best (Lucas's 535x855 case): two runs left, set a first score", visible(G.el("start")) && goal(G) === "Two runs left. Set your first score." && goalTone(G) === "fresh", goal(G));
check("one forfeit: the forfeit is not a best, the charger tip", ![1, 2, 3].some((n) => /\bbest\b/.test(cls(G, `slot-${n}`))) && tip(G) === CHARGER_TIP, tip(G));
flyOut(G, "blocked storage", 2);
check("blocked storage: slots kept in the session", slotTexts(G)[0] === "Forfeit" && slotTexts(G).slice(1).every((t) => /^[\d,]+$/.test(t)) && text(G, "launch") === "PRACTICE", slotTexts(G).join("|"));
{
  const gBest = Math.max(...slotTexts(G).slice(1).map(pts));
  check("blocked storage: done, the real best (never the forfeit)", goal(G) === `Best today ${fmt(gBest)}. Practice is unscored.` && RESET_TIP.test(tip(G)), goal(G));
}
check("blocked storage: nothing trapped", G.trapped.length === 0);

// full storage: the first writes land, later ones are refused (a stale stored copy must not reopen a slot)
const hStore = new Map();
const H = makeEnv({ storage: "full", store: hStore, fullAfter: 3 });
H.pump(800);
check("full storage: no session note while writes land", !visible(H.el("session-note")));
flyOut(H, "full storage", 1);
check("full storage: session-only note after a refused write", visible(H.el("session-note")));
check("full storage: still exactly three runs", slotTexts(H).every((t) => /^[\d,]+$/.test(t)) && text(H, "launch") === "PRACTICE", slotTexts(H).join("|"));
const hStored = JSON.parse(hStore.get(DAILY_KEY) ?? "null");
check("full storage: the stored copy is older, and the page did not trust it", (hStored?.days?.["2026-12-21"]?.attempts?.length ?? 0) < 3);

// ------------------------------------------- K: the home goal, from data ---
// A real first score is the target; a stored 0 is a real best; forfeits and
// an unfinished run are never one.

{
  const K = makeEnv();
  K.pump(800);
  K.el("launch").click();
  K.pump(300);
  flyToRecap(K, "idle");
  const kScore = pts(text(K, "recap-score"));
  K.pump(500);
  K.el("menu").click();
  K.pump(300);
  check("after a scored run 1: two runs left, beat that score", goal(K) === `Two runs left. Beat ${fmt(kScore)}.` && goalTone(K) === "target" && tip(K) === CHARGER_TIP, `${goal(K)} / ${tip(K)}`);
}
const seeded = (attempts) => new Map([[DAILY_KEY, JSON.stringify({ v: 3, days: { "2026-12-21": { date: "2026-12-21", attempts, taught: false } } })]]);
const doneRun = (n, score) => ({ id: `k${n}`, n, status: "done", launchedAt: n, endedAt: n, result: { time: 20, score, kills: 0, grazes: 0, splits: [], focus: 0, baitKills: 0, at: n } });
const forfeitRun = (n) => ({ id: `k${n}`, n, status: "forfeit", launchedAt: n, endedAt: n });
const flyingRun = (n) => ({ id: `k${n}`, n, status: "flying", launchedAt: n });
{
  const K2 = makeEnv({ store: seeded([doneRun(1, 10603)]) });
  K2.pump(800);
  check("a best of 10,603 with two runs left: beat it", goal(K2) === "Two runs left. Beat 10,603." && goalTone(K2) === "target", goal(K2));
  const K3 = makeEnv({ store: seeded([doneRun(1, 10603), forfeitRun(2)]) });
  K3.pump(800);
  check("a forfeit after a best keeps the best as the target", goal(K3) === "Last run. Beat 10,603." && /\bbest\b/.test(cls(K3, "slot-1")) && !/\bbest\b/.test(cls(K3, "slot-2")), goal(K3));
  const K4 = makeEnv({ store: seeded([doneRun(1, 0), forfeitRun(2)]) });
  K4.pump(800);
  check("a score of 0 is a real best, not 'no score'", goal(K4) === "Last run. Beat 0." && goalTone(K4) === "target" && /\bbest\b/.test(cls(K4, "slot-1")), goal(K4));
  const K5 = makeEnv({ store: seeded([doneRun(1, 0), forfeitRun(2), forfeitRun(3)]) });
  K5.pump(800);
  check("done with a best of 0: shows it", goal(K5) === "Best today 0. Practice is unscored." && text(K5, "launch") === "PRACTICE", goal(K5));
  const K6 = makeEnv({ store: seeded([forfeitRun(1), flyingRun(2), forfeitRun(3)]) });
  K6.pump(800);
  check("done with forfeits and an unfinished run: no score today", goal(K6) === "No score today. Practice is unscored." && goalTone(K6) === "done" && RESET_TIP.test(tip(K6)) && text(K6, "launch") === "PRACTICE", `${goal(K6)} / ${tip(K6)}`);
  check("the course line never changes with the runs", [K2, K3, K4, K5, K6].every((k) => stages(k).join("|") === stages(A).join("|")));
}


// ----------------------------------------- FOCUS cues (Flight Lab 04c) ---
// The label over the pilot from REAL grazes in the built page, on Sam's two
// QA repros (Dec 21 daily): 535x855 up from 2.0 to 2.58 s, and 704x440 right
// from 4.0 to 4.57 s. Times are flight seconds (60 frames a second from Launch).

const GRAZE_TOAST = "Close pass! Now pass close to another drone.";
const CUE = /^(FOCUS \d\/\d|SLOW MOTION \d\.\d)$/;
const GRAZE_POP = /^\+\d+$/;
const focusTimes = [];
for (const [W, H, code, from, to] of [
  [535, 855, "KeyW", 2.0, 2.58],
  [704, 440, "KeyD", 4.0, 4.57],
]) {
  const F = makeEnv({ width: W, height: H });
  F.pump(800);
  F.recordTexts(true);
  F.pump(20000);
  const demoTexts = F.takeTexts();
  check(`${W}x${H}: the home demo shows no FOCUS words`, !demoTexts.some((t) => /FOCUS|SLOW MOTION/.test(t)), `${demoTexts.length} texts`);
  F.el("launch").click();
  F.takeTexts();
  const frames = [];
  let keyState = 0;
  let pausedTexts = null;
  let resumedLater = null;
  const FRAME = 1000 / 60;
  for (let i = 1; i <= 60 * 14 && !visible(F.el("recap")); i++) {
    const t = (i - 1) / 60;
    if (keyState === 0 && t >= from - 1e-9) {
      F.key("keydown", code);
      keyState = 1;
    } else if (keyState === 1 && t >= to - 1e-9) {
      F.key("keyup", code);
      keyState = 2;
    }
    F.pump(FRAME);
    const texts = F.takeTexts();
    const cue = texts.find((x) => CUE.test(x)) ?? null;
    frames.push({ t: i / 60, cue, pops: texts.filter((x) => GRAZE_POP.test(x)), toast: F.el("toast").classList.contains("on") ? text(F, "toast") : "" });
    // pause once, 1 s into SLOW MOTION: the label must be a still frame
    const slowFor = frames.filter((f) => /^SLOW MOTION/.test(f.cue ?? "")).length;
    if (W === 535 && pausedTexts === null && slowFor === 60) {
      F.key("keydown", "Escape");
      F.key("keyup", "Escape");
      F.takeTexts();
      pausedTexts = [];
      for (let k = 0; k < 120; k++) {
        F.pump(FRAME);
        pausedTexts.push(F.takeTexts().filter((x) => CUE.test(x)).join("|"));
      }
      check("pause in SLOW MOTION: the card shows and the label holds still", visible(F.el("pause")) && new Set(pausedTexts).size === 1 && /^SLOW MOTION \d\.\d$/.test(pausedTexts[0]), `${new Set(pausedTexts).size} distinct: ${pausedTexts[0]}`);
      F.pump(400);
      F.el("resume").click();
      resumedLater = pausedTexts[0];
    }
  }
  const first1 = frames.find((f) => f.cue === "FOCUS 1/2");
  const trig = frames.find((f) => f.cue === "FOCUS 2/2");
  const slow = frames.filter((f) => /^SLOW MOTION/.test(f.cue ?? ""));
  const lastSlow = slow[slow.length - 1];
  focusTimes.push(`${W}x${H}: FOCUS 1/2 at ${first1?.t.toFixed(2)} s, FOCUS 2/2 at ${trig?.t.toFixed(2)} s, SLOW MOTION ${slow[0]?.t.toFixed(2)} to ${lastSlow?.t.toFixed(2)} s`);
  check(`${W}x${H}: a real graze shows FOCUS 1/2 over the pilot`, !!first1 && first1.t > to && first1.t < to + 2, first1 ? `${first1.t.toFixed(2)} s` : "never");
  check(`${W}x${H}: the second graze turns it into FOCUS 2/2, then SLOW MOTION`, !!trig && trig.t > first1.t && trig.t - first1.t < 2.6 && !!slow[0] && slow[0].t - trig.t < 0.6, trig ? `${trig.t.toFixed(2)} s` : "never");
  const slowWall = lastSlow && slow[0] ? lastSlow.t - slow[0].t : 0;
  check(`${W}x${H}: SLOW MOTION stays up for the real FOCUS (about 3.5 s after 2/2)`, slowWall > 3.3 && slowWall < 4.2, `${slowWall.toFixed(2)} s`);
  const secs = slow.map((f) => Number(f.cue.split(" ").pop()));
  check(`${W}x${H}: the seconds left only count down`, secs.every((v, i) => i === 0 || v <= secs[i - 1]), `${secs[0]} .. ${secs[secs.length - 1]}`);
  const covered = frames.filter((f) => f.cue && f.pops.length > 0);
  check(`${W}x${H}: no floating graze points while the FOCUS label shows`, covered.length === 0, covered.map((f) => `${f.t.toFixed(2)} ${f.pops.join(",")}`).slice(0, 4).join("; "));
  check(`${W}x${H}: the first close pass gets one short line, gone once FOCUS opens`, !!first1 && first1.toast === GRAZE_TOAST && !!trig && trig.toast !== GRAZE_TOAST, `${first1?.toast} / ${trig?.toast}`);
  if (W === 535) check("after Resume the label counts on from where it held", resumedLater !== null && slow.some((f) => f.cue !== resumedLater && Number(f.cue.split(" ").pop()) < Number(resumedLater.split(" ").pop())));
  // fly on to the end: no FOCUS words on the recap or the home
  let guard = 0;
  while (!visible(F.el("recap")) && guard++ < 6000) F.pump(FRAME);
  F.takeTexts();
  F.pump(1500);
  const after = F.takeTexts();
  check(`${W}x${H}: after the crash no FOCUS label is drawn`, visible(F.el("recap")) && !after.some((x) => CUE.test(x)));
}
console.log(`  FOCUS timing for Sam: ${focusTimes.join(" | ")}`);

// ------------------------------- Help: "See FOCUS" (Flight Lab 04c) ---

{
  const X = makeEnv({ store: new Map() });
  X.pump(1500);
  X.el("help-btn").click();
  check("Help: See FOCUS is offered, the example canvas stays hidden until asked", visible(X.el("see-focus")) && !visible(X.el("focus-ex")) && text(X, "see-focus") === "SEE FOCUS");
  const writesBefore = X.realStore.size;
  const playsBefore = X.plays.length;
  const startedBefore = X.sourcesStarted;
  X.recordTexts(true);
  X.el("see-focus").click();
  check("See FOCUS shows the example and turns into Replay", visible(X.el("focus-ex")) && text(X, "see-focus") === "REPLAY FOCUS" && visible(X.el("help")));
  const seen = new Set();
  for (let i = 0; i < 60 * 10; i++) {
    X.pump(1000 / 60);
    for (const t of X.takeTexts()) seen.add(t);
  }
  const want = ["EXAMPLE · BEFORE", "FOCUS 1/2", "FOCUS 2/2", "EXAMPLE · FOCUS", "EXAMPLE · AFTER"];
  check("the example plays the real cues: before, FOCUS 1/2, 2/2, SLOW MOTION, after", want.every((w) => seen.has(w)) && [...seen].some((t) => /^SLOW MOTION \d\.\d$/.test(t)), want.filter((w) => !seen.has(w)).join(",") || "all");
  check("the example uses no run, writes nothing and plays no sound", !daily(X) && X.realStore.size === writesBefore && X.plays.length === playsBefore && X.sourcesStarted === startedBefore && text(X, "launch") === "LAUNCH · 1/3");
  // keys on the Replay button replay it; they never launch through Help
  X.el("see-focus").focus();
  X.press("Enter");
  X.press("Space");
  X.pump(500);
  check("Enter or Space on Replay replays it and launches nothing", visible(X.el("help")) && visible(X.el("start")) && !daily(X) && !visible(X.el("hud")));
  X.key("keydown", "Escape");
  X.key("keyup", "Escape");
  X.takeTexts();
  X.pump(1000);
  const closed = X.takeTexts();
  check("Esc closes Help, the example stops and resets", !visible(X.el("help")) && !visible(X.el("focus-ex")) && text(X, "see-focus") === "SEE FOCUS" && !closed.some((t) => /^EXAMPLE/.test(t)) && X.doc.activeElement === X.el("launch"));
  X.recordTexts(false);
  // three-run integrity after the example: three scored runs, then practice
  for (let n = 1; n <= 3; n++) {
    X.pump(600);
    if (n === 1) X.el("launch").click();
    else X.el("again").click();
    X.pump(300);
    flyToRecap(X, "idle");
  }
  const xa = attemptsOf(X, "2026-12-21");
  check("after the example: exactly three scored runs, all filed, then practice", xa.length === 3 && xa.every((a) => a.status === "done") && text(X, "again") === "PRACTICE", `${xa.length} ${xa.map((a) => a.status).join(",")} ${text(X, "again")}`);
  check("nothing trapped in the example flow", X.trapped.length === 0);
}

// ------------------------------------- I, J: refused or failing playback ---
// A refused play (autoplay policy) or a throwing one never holds up a launch,
// a frame or the recap, and is retried only on a later real gesture.

for (const policy of ["deny", "throw"]) {
  const M = makeEnv({ media: policy });
  M.pump(800);
  M.gesture();
  await flush();
  const afterGesture = M.plays.length;
  M.el("launch").click();
  M.pump(300);
  await flush();
  check(`${policy} playback: the launch still flies`, visible(M.el("hud")) && text(M, "hud-mode") === "RUN 1/3 · LOCAL DAILY" && attemptsOf(M, "2026-12-21").length === 1);
  const atLaunch = M.plays.length;
  M.pump(5000);
  await flush();
  check(`${policy} playback: no retry loop while flying`, M.plays.length === atLaunch, `${afterGesture} then ${atLaunch} then ${M.plays.length}`);
  flyToRecap(M, "idle");
  await flush();
  check(`${policy} playback: the flight ends in the recap with a score`, visible(M.el("recap")) && /^[\d,]+$/.test(text(M, "recap-score")));
  M.pump(500);
  M.el("menu").click();
  M.pump(300);
  M.gesture();
  await flush();
  check(`${policy} playback: a later gesture tries once more, nothing else`, visible(M.el("start")) && M.plays.length <= atLaunch + 2 && M.heard === null, `${M.plays.length}`);
  check(`${policy} playback: nothing trapped, one element`, M.trapped.length === 0 && M.mediaEls.length <= 1);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
