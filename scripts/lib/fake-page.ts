// Runs the real client (src/main.ts and everything it imports) on a small fake page, so a
// test can press keys, tap buttons and read the result screen without a browser.
//
// It covers structure, focus, events, timers and storage. It has no layout: anything about
// size or visibility still needs a real browser.
//
// Each Page gets its own globals, clock and module state. Two pages that share a `storage`
// are two tabs of one browser.

import { fileURLToPath } from "node:url";
import { build } from "vite";

type Listener = { fn: (e: any) => void; once: boolean; capture: boolean };

class FakeEvent {
  defaultPrevented = false;
  stopped = false;
  /** stopImmediatePropagation: the other listeners on the same target do not run either. */
  halted = false;
  target: any = null;
  currentTarget: any = null;
  bubbles: boolean;
  type: string;
  detail: unknown;
  constructor(type: string, init: Record<string, unknown> = {}) {
    Object.assign(this, init);
    this.type = type;
    this.bubbles = init.bubbles === true;
    this.detail = init.detail;
  }
  preventDefault(): void {
    this.defaultPrevented = true;
  }
  stopPropagation(): void {
    this.stopped = true;
  }
  stopImmediatePropagation(): void {
    this.stopped = this.halted = true;
  }
}

class FakeTarget {
  listeners = new Map<string, Listener[]>();
  addEventListener(type: string, fn: any, opts?: any): void {
    if (!fn) return;
    const list = this.listeners.get(type) ?? [];
    list.push({ fn: typeof fn === "function" ? fn : (e) => fn.handleEvent(e), once: !!opts?.once, capture: opts === true || !!opts?.capture });
    this.listeners.set(type, list);
  }
  removeEventListener(type: string, fn: any): void {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((l) => l.fn !== fn));
  }
  /** `phase`: only the capture or only the bubble listeners. On the event's own target both run. */
  fire(e: FakeEvent, phase?: "capture" | "bubble"): void {
    e.currentTarget = this;
    for (const l of [...(this.listeners.get(e.type) ?? [])]) {
      if (phase && l.capture !== (phase === "capture")) continue;
      if (l.once) this.removeEventListener(e.type, l.fn);
      l.fn(e);
      if (e.halted) return;
    }
    if (phase === "capture") return;
    const inline = (this as any)[`on${e.type}`];
    if (typeof inline === "function") inline.call(this, e);
  }
  dispatchEvent(e: FakeEvent): boolean {
    e.target ??= this;
    this.fire(e);
    return !e.defaultPrevented;
  }
}

class FakeNode extends FakeTarget {
  childNodes: FakeNode[] = [];
  parentNode: FakeElement | null = null;
  constructor(public ownerDocument: FakeDocument) {
    super();
  }
  get parentElement(): FakeElement | null {
    return this.parentNode;
  }
  get isConnected(): boolean {
    let n: FakeNode | null = this;
    while (n) {
      if (n === this.ownerDocument.documentElement) return true;
      n = n.parentNode;
    }
    return false;
  }
  get textContent(): string {
    return this.childNodes.map((c) => c.textContent).join("");
  }
  set textContent(_v: string) {}
  remove(): void {
    const p = this.parentNode;
    if (!p) return;
    p.childNodes.splice(p.childNodes.indexOf(this), 1);
    this.parentNode = null;
  }
}

class FakeText extends FakeNode {
  constructor(doc: FakeDocument, public data: string) {
    super(doc);
  }
  override get textContent(): string {
    return this.data;
  }
  override set textContent(v: string) {
    this.data = v;
  }
}

const VOID = new Set(["br", "img", "input", "hr", "meta", "link", "source"]);
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " ", "#39": "'", middot: "·" };
const decode = (s: string): string => s.replace(/&(#?\w+);/g, (all, k) => ENTITIES[k] ?? all);

/** Canvas and audio, which only need to not fail: calls return more of the same, numbers read as 10. */
function anything(): any {
  const fn = function () {};
  const store: Record<PropertyKey, unknown> = {};
  const p: any = new Proxy(fn, {
    get(_t, k) {
      if (k in store) return store[k];
      if (k === Symbol.toPrimitive) return () => 10;
      if (k === "width" || k === "height") return 10;
      if (k === "data") return new Uint8ClampedArray(4);
      if (k === "then") return undefined;
      return p;
    },
    set(_t, k, v) {
      store[k] = v;
      return true;
    },
    apply: () => p,
    construct: () => p,
  });
  return p;
}

export class FakeElement extends FakeNode {
  attrs = new Map<string, string>();
  style: any = new Proxy({} as Record<string, unknown>, {
    get: (t, k: string) =>
      k === "setProperty"
        ? (n: string, v: string) => void (t[n] = v)
        : k === "removeProperty"
          ? (n: string) => void delete t[n]
          : k === "getPropertyValue"
            ? (n: string) => t[n] ?? ""
            : (t[k] ?? ""),
  });
  value = "";
  checked = false;
  readOnly = false;
  scrollTop = 0;
  scrollLeft = 0;
  clientWidth = 400;
  clientHeight = 800;
  offsetWidth = 100;
  offsetHeight = 40;
  scrollHeight = 800;
  scrollWidth = 400;
  width = 400;
  height = 800;
  [key: string]: any;

  constructor(doc: FakeDocument, public localName: string) {
    super(doc);
    const reflect = (prop: string, attr: string, kind: "text" | "flag"): void => {
      Object.defineProperty(this, prop, {
        configurable: true,
        get: () => (kind === "flag" ? this.attrs.has(attr) : (this.attrs.get(attr) ?? "")),
        set: (v) => {
          if (kind === "text") this.attrs.set(attr, String(v));
          else if (v) this.attrs.set(attr, "");
          else this.attrs.delete(attr);
        },
      });
    };
    for (const p of ["id", "type", "href", "src", "title", "placeholder", "name", "rel", "target"]) reflect(p, p, "text");
    reflect("className", "class", "text");
    reflect("disabled", "disabled", "flag");
    reflect("hidden", "hidden", "flag");
    reflect("inert", "inert", "flag");
    // tabIndex: only a set value matters here (what may take focus)
    Object.defineProperty(this, "tabIndex", {
      get: () => Number(this.attrs.get("tabindex") ?? (/^(button|input|select|textarea)$/.test(localName) || (localName === "a" && this.attrs.has("href")) ? 0 : -1)),
      set: (v) => void this.attrs.set("tabindex", String(v)),
    });
  }

  get tagName(): string {
    return this.localName.toUpperCase();
  }
  get nodeName(): string {
    return this.tagName;
  }
  get children(): FakeElement[] {
    return this.childNodes.filter((c): c is FakeElement => c instanceof FakeElement);
  }
  get firstChild(): FakeNode | null {
    return this.childNodes[0] ?? null;
  }
  get lastChild(): FakeNode | null {
    return this.childNodes.at(-1) ?? null;
  }
  get firstElementChild(): FakeElement | null {
    return this.children[0] ?? null;
  }
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
  get childElementCount(): number {
    return this.children.length;
  }
  get nextSibling(): FakeNode | null {
    const all = this.parentNode?.childNodes ?? [];
    return all[all.indexOf(this) + 1] ?? null;
  }
  get nextElementSibling(): FakeElement | null {
    const all = this.parentNode?.children ?? [];
    return all[all.indexOf(this) + 1] ?? null;
  }
  get options(): FakeElement[] {
    return this.querySelectorAll("option");
  }
  get classList() {
    const read = (): string[] => this.className.split(/\s+/).filter(Boolean);
    const write = (l: string[]): void => void (this.className = [...new Set(l)].join(" "));
    return {
      add: (...c: string[]) => write([...read(), ...c]),
      remove: (...c: string[]) => write(read().filter((x) => !c.includes(x))),
      contains: (c: string) => read().includes(c),
      toggle: (c: string, on = !read().includes(c)) => {
        write(on ? [...read(), c] : read().filter((x) => x !== c));
        return on;
      },
    };
  }
  get dataset(): Record<string, string> {
    const attr = (k: PropertyKey): string => `data-${String(k).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
    return new Proxy({}, {
      get: (_t, k) => this.attrs.get(attr(k)),
      set: (_t, k, v) => (this.attrs.set(attr(k), String(v)), true),
      deleteProperty: (_t, k) => (this.attrs.delete(attr(k)), true),
    });
  }
  getAttribute(n: string): string | null {
    return this.attrs.get(n) ?? null;
  }
  setAttribute(n: string, v: string): void {
    this.attrs.set(n, String(v));
  }
  removeAttribute(n: string): void {
    this.attrs.delete(n);
  }
  hasAttribute(n: string): boolean {
    return this.attrs.has(n);
  }
  toggleAttribute(n: string, on = !this.attrs.has(n)): void {
    if (on) this.attrs.set(n, "");
    else this.attrs.delete(n);
  }

  override get textContent(): string {
    return super.textContent;
  }
  override set textContent(v: string) {
    this.empty();
    if (v !== "") this.appendChild(new FakeText(this.ownerDocument, String(v)));
  }
  get innerText(): string {
    return this.textContent;
  }
  set innerText(v: string) {
    this.textContent = v;
  }
  get innerHTML(): string {
    return this.childNodes
      .map((c) => (c instanceof FakeElement ? c.outerHTML : c.textContent.replace(/&/g, "&amp;").replace(/</g, "&lt;")))
      .join("");
  }
  get outerHTML(): string {
    const attrs = [...this.attrs].map(([k, v]) => ` ${k}="${v}"`).join("");
    return `<${this.localName}${attrs}>${this.innerHTML}</${this.localName}>`;
  }
  set innerHTML(html: string) {
    this.empty();
    this.parse(String(html));
  }
  insertAdjacentHTML(where: string, html: string): void {
    const box = new FakeElement(this.ownerDocument, "div");
    box.parse(html);
    const kids = [...box.childNodes];
    if (where === "beforeend") kids.forEach((k) => this.appendChild(k));
    else if (where === "afterbegin") this.prepend(...kids);
    else if (where === "beforebegin") kids.forEach((k) => this.parentNode!.insertBefore(k, this));
    else kids.reverse().forEach((k) => this.parentNode!.insertBefore(k, this.nextSibling));
  }
  insertAdjacentElement(where: string, el: FakeElement): void {
    if (where === "beforeend") this.appendChild(el);
    else if (where === "afterbegin") this.prepend(el);
    else this.parentNode!.insertBefore(el, where === "beforebegin" ? this : this.nextSibling);
  }
  private empty(): void {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
  }
  private parse(html: string): void {
    const stack: FakeElement[] = [this];
    const re = /<!--[\s\S]*?-->|<\/([\w-]+)\s*>|<([\w-]+)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|[^<]+|</g;
    for (const m of html.matchAll(re)) {
      const top = stack.at(-1)!;
      if (m[1]) {
        const at = stack.map((e) => e.localName).lastIndexOf(m[1]!.toLowerCase());
        if (at > 0) stack.length = at;
      } else if (m[2]) {
        const el = this.ownerDocument.createElement(m[2]);
        for (const a of (m[3] ?? "").matchAll(/([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
          el.attrs.set(a[1]!, decode(a[2] ?? a[3] ?? a[4] ?? ""));
        }
        if (el.attrs.has("value")) el.value = el.attrs.get("value")!;
        top.appendChild(el);
        if (!m[4] && !VOID.has(el.localName)) stack.push(el);
      } else if (!m[0].startsWith("<!--")) {
        top.appendChild(new FakeText(this.ownerDocument, decode(m[0])));
      }
    }
  }

  private adopt(c: FakeNode | string): FakeNode {
    const n = typeof c === "string" ? new FakeText(this.ownerDocument, c) : c;
    n.remove();
    n.parentNode = this;
    return n;
  }
  appendChild<T extends FakeNode>(c: T): T {
    this.childNodes.push(this.adopt(c));
    return c;
  }
  append(...c: (FakeNode | string)[]): void {
    for (const x of c) this.childNodes.push(this.adopt(x));
  }
  prepend(...c: (FakeNode | string)[]): void {
    const kids = c.map((x) => this.adopt(x));
    this.childNodes.unshift(...kids);
  }
  insertBefore<T extends FakeNode>(c: T, before: FakeNode | null): T {
    const n = this.adopt(c);
    const at = before ? this.childNodes.indexOf(before) : -1;
    this.childNodes.splice(at < 0 ? this.childNodes.length : at, 0, n);
    return c;
  }
  removeChild(c: FakeNode): void {
    c.remove();
  }
  replaceChildren(...c: (FakeNode | string)[]): void {
    this.empty();
    this.append(...c);
  }
  replaceWith(...c: (FakeNode | string)[]): void {
    const p = this.parentNode!;
    const next = this.nextSibling;
    this.remove();
    for (const x of c) p.insertBefore(typeof x === "string" ? new FakeText(this.ownerDocument, x) : x, next);
  }
  after(...c: FakeNode[]): void {
    const next = this.nextSibling;
    for (const x of c) this.parentNode!.insertBefore(x, next);
  }
  before(...c: FakeNode[]): void {
    for (const x of c) this.parentNode!.insertBefore(x, this);
  }
  contains(n: FakeNode | null): boolean {
    for (; n; n = n.parentNode) if (n === this) return true;
    return false;
  }

  matches(selector: string): boolean {
    return selector.split(",").some((s) => {
      const parts = s.trim().split(/\s+(?![^[]*\])/);
      const last = parts.pop()!;
      if (!this.matchesOne(last)) return false;
      let up = this.parentNode;
      for (const p of parts.reverse()) {
        while (up && !up.matchesOne(p)) up = up.parentNode;
        if (!up) return false;
        up = up.parentNode;
      }
      return true;
    });
  }
  private matchesOne(s: string): boolean {
    let rest = s;
    const tag = /^[\w-]+/.exec(rest)?.[0];
    if (tag) {
      if (tag !== this.localName) return false;
      rest = rest.slice(tag.length);
    }
    while (rest) {
      const m = /^([.#])([\w-]+)|^\[([\w-]+)(?:=["']?([^"'\]]*)["']?)?\]/.exec(rest);
      if (!m) throw new Error(`fake page: selector not supported: ${s}`);
      if (m[1] === "." && !this.classList.contains(m[2]!)) return false;
      if (m[1] === "#" && this.id !== m[2]) return false;
      if (m[3] && (!this.attrs.has(m[3]) || (m[4] !== undefined && this.attrs.get(m[3]) !== m[4]))) return false;
      rest = rest.slice(m[0].length);
    }
    return true;
  }
  closest(selector: string): FakeElement | null {
    let e: FakeElement | null = this;
    while (e && !e.matches(selector)) e = e.parentNode;
    return e;
  }
  querySelectorAll(selector: string): FakeElement[] {
    const out: FakeElement[] = [];
    const walk = (n: FakeElement): void => {
      for (const c of n.children) {
        if (c.matches(selector)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  /** Captures from the window down, then bubbles to the document and the window, like the real thing. */
  override dispatchEvent(e: FakeEvent): boolean {
    e.target = this;
    const path: FakeTarget[] = [];
    for (let n: FakeElement | null = this; n; n = n.parentNode) path.push(n);
    if (this.isConnected) path.push(this.ownerDocument, this.ownerDocument.defaultView);
    for (const t of path.slice(1).reverse()) {
      t.fire(e, "capture");
      if (e.stopped) return !e.defaultPrevented;
    }
    for (const t of e.bubbles ? path : path.slice(0, 1)) {
      t.fire(e, t === this ? undefined : "bubble");
      if (e.stopped) break;
    }
    return !e.defaultPrevented;
  }
  /** Disabled controls swallow clicks, as in a browser. */
  click(): void {
    if (!this.disabled) this.dispatchEvent(new FakeEvent("click", { bubbles: true }));
  }
  focus(): void {
    if (this.isConnected && !this.disabled && !this.closest("[inert]") && this.tabIndex >= -1 && (this.attrs.has("tabindex") || this.tabIndex === 0)) {
      this.ownerDocument.focused = this;
    }
  }
  blur(): void {
    if (this.ownerDocument.focused === this) this.ownerDocument.focused = null;
  }
  select(): void {}
  scrollIntoView(): void {}
  scrollTo(): void {}
  setPointerCapture(): void {}
  load(): void {}
  pause(): void {}
  play(): Promise<void> {
    return Promise.resolve();
  }
  animate(): any {
    return { finished: Promise.resolve(), cancel() {}, addEventListener() {} };
  }
  getBoundingClientRect() {
    return { x: 0, y: 0, left: 0, top: 0, right: 100, bottom: 40, width: 100, height: 40 };
  }
  getContext(): any {
    return (this.ctx ??= anything());
  }
  toDataURL(): string {
    return "data:,";
  }
  toBlob(cb: (b: Blob) => void): void {
    cb(new Blob(["x"]));
  }
}

class FakeInput extends FakeElement {}
class FakeSelect extends FakeElement {}
class FakeTextArea extends FakeElement {}

class FakeDocument extends FakeTarget {
  documentElement: FakeElement;
  head: FakeElement;
  body: FakeElement;
  focused: FakeElement | null = null;
  defaultView!: FakeTarget;
  hidden = false;
  visibilityState = "visible";
  title = "";
  referrer = "";
  cookie = "";
  fonts = { load: () => Promise.resolve([]), ready: Promise.resolve() };
  constructor() {
    super();
    this.documentElement = new FakeElement(this, "html");
    this.head = this.documentElement.appendChild(new FakeElement(this, "head"));
    this.body = this.documentElement.appendChild(new FakeElement(this, "body"));
  }
  /** The body once the focused element is gone, disabled or inert: that is what makes lost focus dangerous. */
  get activeElement(): FakeElement {
    const f = this.focused;
    // for good: enabling or uncovering it later does not bring the focus back
    if (f && !(f.isConnected && !f.disabled && !f.closest("[inert]"))) this.focused = null;
    return this.focused ?? this.body;
  }
  createElement(tag: string): FakeElement {
    const t = tag.toLowerCase();
    const C = t === "input" ? FakeInput : t === "select" ? FakeSelect : t === "textarea" ? FakeTextArea : FakeElement;
    return new C(this, t);
  }
  createElementNS(_ns: string, tag: string): FakeElement {
    return this.createElement(tag);
  }
  createTextNode(s: string): FakeText {
    return new FakeText(this, s);
  }
  createDocumentFragment(): FakeElement {
    return this.createElement("div");
  }
  getElementById(id: string): FakeElement | null {
    return this.documentElement.querySelector(`#${id}`);
  }
  querySelector(s: string): FakeElement | null {
    return this.documentElement.querySelector(s);
  }
  querySelectorAll(s: string): FakeElement[] {
    return this.documentElement.querySelectorAll(s);
  }
}

export class FakeStorage {
  map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  key(i: number): string | null {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, String(v));
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
}

let bundle: Promise<string> | null = null;
/** The client as one script, built in memory. */
function clientCode(): Promise<string> {
  bundle ??= (async () => {
    const root = fileURLToPath(new URL("../..", import.meta.url));
    const out = (await build({
      root,
      configFile: false,
      envFile: false,
      publicDir: false,
      logLevel: "error",
      define: { "import.meta.env.DEV": "true", "import.meta.env.BASE_URL": '"/"' },
      plugins: [
        {
          // Test-only, in this in-memory build alone: the page's own Api, so a case can make a real sign-in
          // through the actual client (as another form or the app would) where no form on screen can.
          name: "fake-page-api",
          enforce: "pre",
          transform(source: string, id: string) {
            return id.endsWith("/src/main.ts") ? `${source}\n;(window as unknown as { __orionApi?: unknown }).__orionApi = api;\n` : null;
          },
        },
      ],
      build: {
        write: false,
        minify: false,
        modulePreload: false,
        lib: { entry: `${root}src/main.ts`, formats: ["iife"], name: "orion" },
      },
    })) as any;
    const chunk = (Array.isArray(out) ? out[0] : out).output.find((o: any) => o.type === "chunk" && o.isEntry);
    return chunk.code as string;
  })();
  return bundle;
}

const breathe = (): Promise<void> => new Promise((r) => setImmediate(r));
/** Let every reply that can arrive now arrive. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 12; i++) await breathe();
}

export interface PageOptions {
  /** Page time at load. */
  now: number;
  fetch: (url: string, init: any) => Promise<Response>;
  storage?: FakeStorage;
  search?: string;
  /** "localhost" opens the preview switches. */
  host?: string;
  /** Receives what the page posts to the app around it. Absent: a website, no app. */
  native?: (message: any) => void;
}

export class Page {
  readonly window: any = new FakeTarget();
  readonly document = new FakeDocument();
  readonly storage: FakeStorage;
  readonly errors: unknown[] = [];
  now: number;
  private started: number;
  private ids = 1;
  private timers = new Map<number, { at: number; fn: () => void; every?: number }>();
  private frames: ((t: number) => void)[] = [];

  private constructor(opts: PageOptions) {
    this.now = this.started = opts.now;
    this.storage = opts.storage ?? new FakeStorage();
  }

  static async open(opts: PageOptions): Promise<Page> {
    const page = new Page(opts);
    const code = await clientCode();
    page.start(code, opts);
    await settle();
    return page;
  }

  private start(code: string, opts: PageOptions): void {
    const { document, window } = this;
    document.defaultView = window;
    const canvas = document.createElement("canvas");
    canvas.id = "game";
    const ui = document.createElement("div");
    ui.id = "ui";
    document.body.append(canvas, ui);

    const host = opts.host ?? "orion.test";
    const self = this;
    class PageDate extends Date {
      constructor(...a: any[]) {
        super(...((a.length ? a : [self.now]) as [number]));
      }
      static override now(): number {
        return self.now;
      }
    }
    const later = (fn: () => void, ms = 0, every?: number): number => {
      const id = this.ids++;
      this.timers.set(id, { at: this.now + Math.max(0, ms), fn, every });
      return id;
    };
    const media = { matches: false, addEventListener() {}, removeEventListener() {}, addListener() {} };
    const globals: Record<string, unknown> = {
      document,
      localStorage: this.storage,
      sessionStorage: new FakeStorage(),
      navigator: { userAgent: "Mozilla/5.0 (Macintosh) Chrome/140", language: "en-CA", languages: ["en-CA"], maxTouchPoints: 0, onLine: true, vibrate: () => true },
      location: {
        href: `http://${host}/${opts.search ?? ""}`,
        origin: `http://${host}`,
        protocol: "http:",
        host,
        hostname: host,
        pathname: "/",
        search: opts.search ?? "",
        hash: "",
        assign() {},
        reload() {},
      },
      history: {
        length: 1,
        state: null,
        pushState() {},
        replaceState() {},
        back: () => void later(() => window.dispatchEvent(new FakeEvent("popstate"))),
      },
      performance: { now: () => this.now - this.started, mark() {}, measure() {} },
      Date: PageDate,
      setTimeout: (fn: () => void, ms?: number) => later(fn, ms),
      clearTimeout: (id: number) => void this.timers.delete(id),
      setInterval: (fn: () => void, ms = 0) => later(fn, ms, Math.max(1, ms)),
      clearInterval: (id: number) => void this.timers.delete(id),
      requestAnimationFrame: (fn: (t: number) => void) => this.frames.push(fn),
      cancelAnimationFrame() {},
      fetch: opts.fetch,
      matchMedia: () => media,
      getComputedStyle: () => new Proxy({}, { get: (_t, k) => (k === "getPropertyValue" ? () => "0" : "0px") }),
      alert() {},
      confirm: () => true,
      open: () => null,
      Event: FakeEvent,
      KeyboardEvent: FakeEvent,
      CustomEvent: FakeEvent,
      Node: FakeNode,
      Element: FakeElement,
      HTMLElement: FakeElement,
      HTMLInputElement: FakeInput,
      HTMLSelectElement: FakeSelect,
      HTMLTextAreaElement: FakeTextArea,
      Image: class extends FakeElement {
        constructor() {
          super(document, "img");
          // no files here: every picture fails to load, as it would offline
          setImmediate(() => this.dispatchEvent(new FakeEvent("error")));
        }
      },
      Audio: class extends FakeElement {
        constructor() {
          super(document, "audio");
        }
      },
      AudioContext: anything(),
      webkitAudioContext: undefined,
      MediaRecorder: undefined,
      // the app's share sends its picture along; here there is none to read
      FileReader: class {
        result = "data:,";
        onload: (() => void) | null = null;
        readAsDataURL() {
          queueMicrotask(() => this.onload?.());
        }
      },
      // nothing scrolls here, so nothing ever comes into view
      IntersectionObserver: class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
      innerWidth: 1200,
      innerHeight: 800,
      devicePixelRatio: 1,
      visualViewport: undefined,
      screen: { width: 1200, height: 800 },
    };
    Object.assign(window, globals);
    if (opts.native) window.webkit = { messageHandlers: { orion: { postMessage: opts.native } } };
    const names = ["window", "self", "globalThis", ...Object.keys(globals)];
    const run = new Function(...names, `${code}\n`);
    run(window, window, window, ...Object.values(globals));
  }

  /** Let time pass: timers, frames and replies, in small steps. */
  async run(ms: number): Promise<void> {
    const end = this.now + ms;
    while (this.now < end) {
      this.now = Math.min(end, this.now + 50);
      for (const [id, t] of [...this.timers]) {
        if (t.at > this.now || !this.timers.has(id)) continue;
        if (t.every) t.at = this.now + t.every;
        else this.timers.delete(id);
        t.fn();
      }
      for (const fn of this.frames.splice(0)) fn(this.now - this.started);
      await breathe();
    }
    await settle();
  }

  $(selector: string): FakeElement | null {
    return this.document.querySelector(selector);
  }
  /** Visible text under a selector, spaces collapsed. */
  text(selector = "#ui"): string {
    return (this.$(selector)?.textContent ?? "").replace(/\s+/g, " ").trim();
  }
  button(label: RegExp, within = "#ui"): FakeElement | null {
    return this.$(within)?.querySelectorAll("button").find((b) => label.test(b.textContent.trim())) ?? null;
  }
  /** Mouse press: focuses the button as Chrome does, then clicks. */
  tap(label: RegExp, within = "#ui"): void {
    const b = this.button(label, within);
    if (!b) throw new Error(`no button ${label} in: ${this.text(within)}`);
    b.focus();
    b.click();
  }
  type(el: FakeElement, value: string): void {
    el.focus();
    el.value = value;
    el.dispatchEvent(new FakeEvent("input", { bubbles: true }));
  }

  /**
   * One key on whatever has focus, with Chrome's own button activation: Enter clicks on every
   * keydown (repeats too), Space on release, and neither if the keydown was prevented.
   * `hold` sends that many repeats.
   */
  key(code: "Enter" | "Space", hold = 0): void {
    let go = this.keydown(code, false);
    for (let i = 0; i < hold; i++) go = this.keydown(code, true) && go;
    const el = this.document.activeElement;
    const up = el.dispatchEvent(new FakeEvent("keyup", { code, key: code === "Space" ? " " : code, bubbles: true }));
    if (go && up && code === "Space" && el.localName === "button") el.click();
  }
  /** Any other key, once, on whatever has focus. Nothing happens by default. True unless the page prevented it. */
  press(code: string, init: Record<string, unknown> = {}): boolean {
    const go = this.document.activeElement.dispatchEvent(new FakeEvent("keydown", { code, key: code, bubbles: true, ...init }));
    this.document.activeElement.dispatchEvent(new FakeEvent("keyup", { code, key: code, bubbles: true }));
    return go;
  }
  /** A keydown alone; `repeat` is a key still held from before. */
  keydown(code: "Enter" | "Space", repeat: boolean): boolean {
    const el = this.document.activeElement;
    const go = el.dispatchEvent(new FakeEvent("keydown", { code, key: code === "Space" ? " " : code, repeat, bubbles: true }));
    if (go && code === "Enter" && el.localName === "button") el.click();
    if (go && code === "Enter" && el.localName === "textarea") el.value += "\n";
    return go;
  }
}
