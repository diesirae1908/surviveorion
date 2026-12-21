#!/usr/bin/env node
/**
 * Boot smoke test for the built Flight Lab page, with no browser: runs the
 * page's own inline script in a Node vm against a small fake DOM, canvas and
 * Web Audio, and traps every network, media and storage API.
 *
 *   node scripts/test-flight-lab-boot.mjs [/path/to/Orion-Flight-Lab.html]
 *
 * Checks: boot to the start screen with the demo drawing; Launch starts a
 * flight; Esc pauses and the sim stands still; hidden tab pauses; a flight
 * ends in the recap with real numbers and is stored under the lab key only;
 * Space inside the guard window or as a key repeat does not retry; a fresh
 * Space does; Restart and Menu work; sound and motion toggles persist;
 * resize to phone sizes; blocked storage falls back to memory; nothing ever
 * touches fetch, XHR, beacons, sockets, Audio files or a non-lab storage key.
 */
import { readFileSync } from "node:fs";
import vm from "node:vm";

const FILE = process.argv[2] ?? "/private/tmp/Orion-Flight-Lab-02.html";
const html = readFileSync(FILE, "utf8");
const script = html.slice(html.lastIndexOf("<script>") + 8, html.lastIndexOf("</script>"));
const markup = html.slice(html.indexOf("<body"), html.lastIndexOf("<script>"));
const ids = [...markup.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);

let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
};

// ---------------------------------------------------------------- fakes ---

function makeEnv({ storageBlocked = false, width = 1456, height = 828, coarse = false, preload = {} } = {}) {
  const trapped = [];
  const storageKeys = new Set();
  const realStore = new Map(Object.entries(preload));
  let now = 1000;
  let rafQueue = [];
  let drawCalls = 0;
  let sourcesStarted = 0;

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
    const store = {};
    return new Proxy(store, {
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
  for (const id of ids) {
    const tag = id === "game" ? "canvas" : /^(launch|pause-btn|resume|restart|home|again|menu|snd|rm)$/.test(id) ? "button" : "div";
    make(tag, id);
  }
  ctxTarget.canvas = elements.get("game");
  // the page's own `hidden` attributes
  for (const m of markup.matchAll(/<\w+\s[^>]*\bid="([^"]+)"[^>]*>/g)) {
    if (/\shidden[\s>]/.test(m[0])) elements.get(m[1]).hidden = true;
  }

  const doc = new (class extends EventTarget_ {})();
  doc.body = make("body", "");
  doc.activeElement = doc.body;
  doc.hidden = false;
  doc.getElementById = (id) => elements.get(id) ?? null;
  doc.createElement = (tag) => make(tag, "");

  const storage = {
    getItem(k) {
      storageKeys.add(k);
      return realStore.has(k) ? realStore.get(k) : null;
    },
    setItem(k, v) {
      storageKeys.add(k);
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
    Date,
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
      if (storageBlocked) throw new Error("SecurityError: storage blocked");
      return storage;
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
    // a focused button's default action
    const a = doc.activeElement;
    if (!ev.defaultPrevented && a instanceof HTMLButtonElement_) {
      if ((type === "keydown" && code === "Enter") || (type === "keyup" && code === "Space")) a.click(0);
    }
    return ev;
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
  return {
    el,
    pump,
    key,
    setHidden,
    resize,
    doc,
    trapped,
    storageKeys,
    realStore,
    get drawCalls() {
      return drawCalls;
    },
    get sourcesStarted() {
      return sourcesStarted;
    },
  };
}

const visible = (e) => e && !e.hidden;
const timeOf = (t) => {
  const m = /^(\d+):(\d\d)$/.exec(t);
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};

// ---------------------------------------------------------------- run 1 ---

// a Flight Lab 01 record from the same day: the changed balance must not
// read it as a rival, and it must survive byte for byte
const V1_RECORD = JSON.stringify({ v: 1, days: { "1999-01-01": { date: "1999-01-01", flights: [{ time: 99, score: 1, kills: 0, grazes: 0, splits: [], focus: 0, baitKills: 0, at: 1 }], taught: true } } });
const env = makeEnv({ preload: { "orion.flightlab.v1": V1_RECORD } });
env.pump(1500);
check("boots to the start screen", visible(env.el("start")) && !visible(env.el("hud")) && !visible(env.el("recap")));
check("Launch has focus", env.doc.activeElement === env.el("launch"));
check("demo draws on the canvas", env.drawCalls > 500, `${env.drawCalls} draw calls`);
check("controls hint names keys and mouse", env.el("controls").children.map((c) => c.textContent).join("").includes("WASD"));
check("no personal target before any flight", env.el("target").hidden === true);
check("start screen carries the FLIGHT LAB 02 cue", /FLIGHT LAB 02/.test(markup) && /Flight Lab 02/.test(html.slice(0, html.indexOf("</title>"))));
check("start screen teaches two shaves for FOCUS", visible(env.el("focus-tip")) && /id="focus-tip"[^>]*>Two close shaves[^<]*<b>FOCUS<\/b>/.test(markup));
check("no audio before a gesture", env.sourcesStarted === 0);

env.el("launch").click();
env.pump(500);
check("Launch starts a flight", visible(env.el("hud")) && !visible(env.el("start")));
check("audio starts after the Launch gesture", env.sourcesStarted > 0, `${env.sourcesStarted} sources`);

// fly right for a second, then pause
env.key("keydown", "KeyD");
env.pump(1000);
env.key("keyup", "KeyD");
env.key("keydown", "Escape");
env.key("keyup", "Escape");
check("Esc pauses", visible(env.el("pause")));
const startedPaused = env.sourcesStarted;
env.pump(3000);
check("score stays quiet while paused", env.sourcesStarted - startedPaused < 60, `${env.sourcesStarted - startedPaused} sources in 3 s`);
env.key("keydown", "Escape");
env.key("keyup", "Escape");
check("Esc resumes", !visible(env.el("pause")) && visible(env.el("hud")));

env.setHidden(true);
check("hidden tab pauses", visible(env.el("pause")));
env.setHidden(false);
env.el("resume").click();
check("Resume button resumes", !visible(env.el("pause")));

// hold Space through the flight: it must not retry once the recap shows
env.key("keydown", "Space");
let waited = 0;
while (!visible(env.el("recap")) && waited < 240_000) {
  env.pump(1000);
  waited += 1000;
}
check("an idle flight ends in the recap", visible(env.el("recap")), `${(waited / 1000).toFixed(0)} s wall`);
const t1 = timeOf(env.el("recap-time").textContent);
check("recap shows a survival time", Number.isFinite(t1) && t1 > 0, env.el("recap-time").textContent);
check("recap shows a score", /^[\d,]+$/.test(env.el("recap-score").textContent), env.el("recap-score").textContent);
check("recap has one takeaway line", env.el("recap-take").textContent.length > 20, env.el("recap-take").textContent);
check("first flight of the day says so", /First flight today/.test(env.el("recap-rival").textContent));
check("Fly Again has focus", env.doc.activeElement === env.el("again"));
const stored = JSON.parse(env.realStore.get("orion.flightlab.v2") ?? "null");
const days = stored ? Object.values(stored.days) : [];
check("the flight is stored under the Flight Lab 02 key", days.length === 1 && days[0].flights.length === 1);
check("Flight Lab 01 records stay untouched", env.realStore.get("orion.flightlab.v1") === V1_RECORD);

env.key("keydown", "Space", { repeat: true });
env.pump(600);
check("a held Space (key repeat) does not retry", visible(env.el("recap")));
env.key("keyup", "Space");
env.key("keydown", "Space");
env.pump(100);
check("a fresh Space retries", visible(env.el("hud")) && !visible(env.el("recap")));
env.key("keyup", "Space");

// second flight: pause, Restart (not recorded), then Menu (not recorded)
env.pump(2000);
env.el("pause-btn").click();
env.el("restart").click();
env.pump(500);
check("Restart flies a fresh flight", visible(env.el("hud")) && !visible(env.el("pause")));
env.el("pause-btn").click();
env.el("home").click();
env.pump(500);
check("Menu returns to the start screen", visible(env.el("start")) && !visible(env.el("hud")));
const stored2 = JSON.parse(env.realStore.get("orion.flightlab.v2") ?? "null");
check("abandoned flights are not recorded", Object.values(stored2.days)[0].flights.length === 1);
check("start screen shows today's target", env.el("target").hidden === false && /Today's best/.test(env.el("target").textContent), env.el("target").textContent);

// quick retry from the recap within the guard window does nothing
env.el("launch").click();
waited = 0;
while (!visible(env.el("recap")) && waited < 240_000) {
  env.pump(50); // fine steps: the click below must land inside the guard
  waited += 50;
}
env.key("keyup", "Space");
env.el("again").click();
check("Fly Again inside 350 ms is ignored", visible(env.el("recap")));
env.pump(400);
env.key("keydown", "Enter");
env.pump(50);
check("Enter flies again after the guard", visible(env.el("hud")));
env.key("keyup", "Enter");

// toggles persist under the lab prefs key
env.el("pause-btn").click();
env.el("home").click();
env.el("snd").click();
env.el("rm").click();
const prefs = JSON.parse(env.realStore.get("orion.flightlab.prefs.v1") ?? "null");
check("sound and motion toggles persist", prefs && prefs.sound === false && prefs.reduced === true, JSON.stringify(prefs));
check("reduced motion flags the page", env.doc.body.classList.contains("reduced"));

for (const [w, h] of [[1280, 650], [390, 740], [740, 360], [320, 568]]) {
  env.resize(w, h);
  env.pump(300);
}
env.el("launch").click();
env.pump(3000);
check("resizes and flies at phone sizes", visible(env.el("hud")));

check("no network or media API was touched", env.trapped.length === 0, env.trapped.join(","));
const foreign = [...env.storageKeys].filter((k) => !k.startsWith("orion.flightlab."));
check("storage touched only lab keys", foreign.length === 0, foreign.join(","));

// ---------------------------------------------------------------- run 2 ---
// storage blocked (private mode): memory fallback, still playable

const env2 = makeEnv({ storageBlocked: true, width: 390, height: 740, coarse: true });
env2.pump(500);
check("blocked storage: boots", visible(env2.el("start")));
check("touch device: touch hint", env2.el("controls").children.map((c) => c.textContent).join("").includes("Drag anywhere"));
env2.el("launch").click();
waited = 0;
while (!visible(env2.el("recap")) && waited < 240_000) {
  env2.pump(1000);
  waited += 1000;
}
check("blocked storage: a flight reaches the recap", visible(env2.el("recap")));
env2.pump(500);
env2.el("menu").click();
check("blocked storage: today's target from memory", /Today's best/.test(env2.el("target").textContent));
check("blocked storage: nothing trapped", env2.trapped.length === 0, env2.trapped.join(","));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
