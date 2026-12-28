/**
 * A launch that waits for the motion sensor: whose it is, and which controls it flies on.
 *
 * Offline. Lifts the real launch and tilt functions out of main.ts (it boots the game on import, see
 * test-archive-isolation.ts) and runs them over the real TiltControl, the real control picker, Confirm
 * and Pause screens, and real button presses. The permission dialog, sensor, clock, account and lobby are
 * stand-ins, so this says nothing about a real iPhone.
 * Run: npx tsx scripts/test-tilt-launch.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { transformWithOxc } from "vite";

const g = globalThis as any;
const noop = (): void => {};

// --- clock: nothing waits for real ---
let now = 0;
let timers: { at: number; f: () => void }[] = [];
g.setTimeout = (f: () => void, ms = 0) => {
  const t = { at: now + ms, f };
  timers.push(t);
  return t;
};
g.clearTimeout = (t: unknown) => void (timers = timers.filter((x) => x !== t));
const flush = async (): Promise<void> => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};
async function pass(ms: number): Promise<void> {
  const end = now + ms;
  for (;;) {
    await flush();
    const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
    if (!next) break;
    timers = timers.filter((t) => t !== next);
    now = next.at;
    next.f();
  }
  now = end;
}

// --- minimal DOM ---
class El {
  id = "";
  className = "";
  textContent = "";
  title = "";
  type = "";
  disabled = false;
  style: any = { setProperty: noop };
  parent: El | null = null;
  dataset: any = {};
  children: El[] = [];
  clicks: ((e?: any) => void)[] = [];
  #html = "";
  classList = {
    add: (...c: string[]) => void (this.className = [this.className, ...c].join(" ").trim()),
    contains: (c: string) => this.className.split(" ").includes(c),
    toggle: () => false,
  };
  get innerHTML(): string {
    return this.#html;
  }
  set innerHTML(v: string) {
    this.#html = v;
    this.children = [];
  }
  get lastElementChild(): El | null {
    return this.children.at(-1) ?? null;
  }
  get firstChild(): El | null {
    return this.children[0] ?? null;
  }
  appendChild(c: El): El {
    c.parent = this;
    this.children.push(c);
    return c;
  }
  append(...c: El[]): void {
    c.forEach((e) => this.appendChild(e));
  }
  remove(): void {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
  }
  focus(): void {}
  setAttribute(): void {}
  toggleAttribute(): void {}
  addEventListener(type: string, f: (e?: any) => void): void {
    if (type === "click") this.clicks.push(f);
  }
  all(): El[] {
    return this.children.flatMap((c) => [c, ...c.all()]);
  }
  contains(e: El): boolean {
    return this.all().includes(e);
  }
  /** By the last class of the selector, enough for the lobby and its news mark. */
  querySelectorAll(selector: string): El[] {
    return this.all().filter((e) => e.classList.contains(selector.split(".").at(-1)!));
  }
  querySelector(selector: string): El | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}
const heard = new Map<string, Set<(e: any) => void>>();
const tell = (type: string, e: any): void => [...(heard.get(type) ?? [])].forEach((f) => f(e));
let touch = true;
g.HTMLElement = El;
g.document = { createElement: () => new El(), getElementById: () => null, body: new El(), querySelector: () => null };
g.window = {
  innerWidth: 390, innerHeight: 800, location: { search: "", hostname: "x" },
  matchMedia: (q: string) => ({ matches: q === `(pointer: ${touch ? "coarse" : "fine"})` }),
  addEventListener: (type: string, f: (e: any) => void) => void (heard.get(type) ?? heard.set(type, new Set()).get(type)!).add(f),
  removeEventListener: (type: string, f: (e: any) => void) => void heard.get(type)?.delete(f),
  setTimeout: g.setTimeout, clearTimeout: g.clearTimeout,
};
g.location = g.window.location;
g.localStorage = { getItem: () => null, setItem: noop, removeItem: noop };

const { TiltControl } = await import("../src/tilt");
const { Input } = await import("../src/input");
const { Ui } = await import("../src/ui");
const { shouldShowControlModal } = await import("../src/funnel");

const main = (await transformWithOxc(fs.readFileSync(new URL("../src/main.ts", import.meta.url), "utf8"), "main.ts")).code;
const LIFTED = [
  "beginLaunch", "launchOnTilt", "clearedToLaunch", "doLaunch", "holdLaunch", "checkBudget", "budgetUnchecked", "dailyLaunchBlocked",
  "enableTilt", "failTiltToStick", "setStickMode", "currentPilot", "launchPilot", "knownPilot", "pilotStillOn", "showMenu", "refreshLobby", "playArchiveDay",
  "launchWithFlags", "repaintMenu", "loadChallengeTarget", "bootShellHost", "shellRepaint",
  "scoreGoesFirst", "answerReplaced", "settleNativeAuth",
  // the merged menu, archive, briefing and preview steps behind them (real code, over the state in page())
  "openMenu", "syncLobbyPilot", "readLobby", "readLobbyForNewPilot", "mutatorIds", "setWebArchive", "webArchiveAllowed", "archiveGold",
  "briefingOutdated", "previewChoiceOver", "settleBriefed", "cancelLaunch", "briefingHoldsBudget",
];
const js = [...new Set(LIFTED)].map((name) => { // a probe may add a name that is already here
  const fn = main.match(new RegExp(`^(?:async )?function ${name}\\([\\s\\S]*?^}`, "m"));
  if (!fn) throw new Error(`main.ts no longer has ${name}()`);
  return fn[0];
}).join("\n");
/** The callbacks main.ts gives the lobby and Pause. */
const callback = (name: string): string => {
  const m = main.match(new RegExp(`^\\t${name}: (.*[^{,]|[\\s\\S]*?^\\t}),?$`, "m")); // on one line, or a block
  if (!m) throw new Error(`main.ts no longer has ${name}`);
  return `${name}: ${m[1]}`;
};
const callbacks = ["onDaily", "onControlModeChange", "launchPending"].map(callback).join(",\n");
/** What main.ts does when the switch rows change the day's mutators. */
// the merged listener takes the change's reason (a sign-out's own next screen paints)
const newRows = main.match(/^onFlagsChange\((\((?:reason)?\) => \{\n\tconst before = getMutatorsForDateStr[\s\S]*?^\})\);/m)?.[1];
if (!newRows) throw new Error("main.ts no longer repaints when the switch rows change the day");
/** What main.ts does when the account changes on a community screen. */
const authHook = main.match(/new CommunityUi\([^]*?showMenu, (\(\) => \{[^]*?^\})\);/m)?.[1];
if (!authHook) throw new Error("main.ts no longer passes onAuthChange to CommunityUi");

type Flags = typeof import("../src/flags");
let copies = 0;
/** The real switch rows of a page that has just opened: none yet, so the first launch waits for them. */
const unloaded = (): Promise<Flags> => import(`../src/flags.ts?copy=${++copies}`);

type Env = Record<string, any>;
interface Opts {
  /** The saved choice. */
  mode?: "tilt" | "stick";
  /** Show CHOOSE YOUR CONTROLS on every launch (the default), or fly straight away on the saved choice. */
  picker?: boolean;
  who?: "pilot" | "guest" | "unconfirmed";
  native?: boolean;
  /** What the browser has for this site: not asked yet, or the player's earlier answer. */
  site?: "prompt" | "granted" | "denied";
  /** The switch rows, still to come (see `unloaded`). Left out: they are in. */
  flags?: Flags;
}

/** A fresh page. The permission dialog stays up until `answer`, and the sensor is silent until `lean`. */
function page(o: Opts = {}) {
  heard.clear();
  timers = [];
  touch = true;
  let site = o.site ?? "prompt";
  let gesture = false;
  const dialogs: ((v: string) => void)[] = [];
  /** Whether a tap was behind each request to the browser. */
  const asked: boolean[] = [];
  const posted: string[] = [];
  g.DeviceOrientationEvent = o.native ? undefined : {
    requestPermission: async () => {
      asked.push(gesture);
      if (site !== "prompt") return site;
      if (!gesture) throw new DOMException("needs a user gesture to prompt", "NotAllowedError");
      return new Promise<string>((r) => dialogs.push(r));
    },
  };
  g.window.webkit = o.native ? { messageHandlers: { orion: { postMessage: (m: any) => posted.push(m.type) } } } : undefined;

  let confirm: (known: boolean) => void = noop;
  const api: Env = {
    online: true, signIn: {}, joinedAt: 1, user: { callsign: "Ace", country: "CA" }, holdsSession: true, signedIn: true, isGuest: false, accountPending: false,
    confirmAccount: () => new Promise<boolean>((r) => (confirm = r)),
    profileReady: true, goldPatrolUnlimited: true, // the Gold profile isGoldPatrol() below says it is (the merged archive gate reads it)
  };
  const signIn = (callsign: string | null): void =>
    void Object.assign(api, { signIn: {}, joinedAt: callsign ? callsign.length : null, user: callsign ? { callsign, country: "CA" } : null, holdsSession: !!callsign, signedIn: !!callsign, accountPending: false });
  if (o.who === "guest") signIn(null);
  if (o.who === "unconfirmed") Object.assign(api, { joinedAt: null, user: null, signedIn: false, accountPending: true });

  const root = new El();
  g.document.getElementById = (id: string) => (id === "ui" ? root : (root.all().find((e) => e.id === id) ?? null));
  const ui: any = Object.create(Ui.prototype);
  const toasts: string[] = [];
  const canvas = { addEventListener: noop } as any;
  g.document.addEventListener = noop;
  const input = new Input(canvas);
  const flown: { on: string; daily: boolean; training: boolean; firstFlight: boolean; unranked: boolean; day: string | null }[] = [];
  const env: Env = {
    ui, api, input, TiltControl, shouldShowControlModal,
    controls: { mode: o.mode ?? "tilt", tiltPromptSeen: true }, saved: [] as string[], saveControlPrefs: (c: any) => env.saved.push(c.mode),
    state: "menu", finishedRun: null, launchCheck: null, pendingNativeAuth: null, shellSignedOutPosted: false, applyCreatorAccess: noop, tiltAsk: null, briefingOpen: false, webArchiveDate: null, calendarMonth: null,
    pendingDaily: false, pendingTraining: false, pendingFirstFlight: false, pendingUnranked: false, pendingGameMode: "classic",
    DAILY_ONLY: true, PREVIEW_ACTIVE: false, PREVIEW_FLAGS: {}, PHONE_LANDING: false, NATIVE_AUTO: null, NATIVE_ARCHIVE: false, IS_NATIVE_PLAY: !!o.native,
    left: 3, rankedAttemptsLeft: () => env.left, unrankedDailyUnlocked: () => env.left === 0, unlimitedDailyRuns: () => false, isArchiveRun: () => !!env.webArchiveDate,
    patrolDateStr: () => "2026-12-18", isGoldPatrol: () => true,
    isAppBinary: () => !!o.native, isShellHost: () => false, shellState: { on: false }, isTouchDevice: () => touch,
    clientFlagsSnapshot: () => ({ funnel: { skipControlModalAfterFirst: !o.picker } }),
    activeChallengeTarget: () => null, loadChallengeContext: () => null, sessionStorage: {}, arrivalChallengeCode: null, shouldSkipFirstFlightForChallenge: () => false,
    newcomer: false, shouldStartFirstFlight: () => env.newcomer, loadRunCount: () => 5, loadFirstFlightDone: () => true, saveGameMode: noop,
    ensureSessionRecording: noop, refreshPreviewActive: noop, flagsNeedWait: () => false, briefing: { shouldShow: () => false }, buildBriefingContext: () => ({}),
    recheckChallengeViewer: async () => {}, currentChallengeBanner: () => null, challengeRecheck: null, prefetchChallengeMint: noop, dailyLobbyInfo: () => ({}),
    fillDailyBoard: noop, fillLobbyWeek: noop, maybeShowPatrolComplete: noop, maybeAskForReview: noop, maybeShowCreatorNote: noop,
    // merged state: the menu in front and its pilot, the briefing shown and the preview choice
    menuFront: false, lobbyPilot: null, lobbyReadFor: null, briefed: null, pendingPreview: false,
    syncPreview: noop, dropOutdatedBriefing: noop, nativeGold: () => false, menuCommunity: () => ({}),
    currentPatrolDateStr: () => "2026-12-18", todaysMutators: () => [], // the patrol the briefing below shows
    home: 0, day: "legacy", getMutatorsForDateStr: () => [{ id: env.day }], invalidateOverlayCache: () => void (env.day = env.nextDay ?? env.day),
    ...(o.flags && { flagsNeedWait: o.flags.flagsNeedWait, flagsReady: o.flags.flagsReady }),
    quitToMenu: () => {
      env.webArchiveDate = null;
      env.pendingUnranked = false;
      if (o.native) return void env.home++;
      env.state = "menu";
      call.showMenu();
    },
    doLaunchAfterBriefing: () => {
      env.state = "launching";
      flown.push({ on: input.tiltActive ? "tilt" : env.controls.mode, daily: env.pendingDaily && !env.pendingTraining, training: env.pendingTraining, firstFlight: env.pendingFirstFlight, unranked: env.pendingUnranked, day: env.webArchiveDate });
    },
  };
  input.controlMode = env.controls.mode;
  const scope = new Proxy(env, {
    has: (_t, k) => typeof k === "string" && !(k in globalThis && !(k in env)),
    get: (t, k) => {
      if (typeof k === "symbol") return undefined;
      if (!(k in t)) throw new Error(`test needs a stand-in for "${k}" (new dependency in main.ts)`);
      return t[k];
    },
  });
  const { cb, newRows: onRows, ...call } = new Function("scope", `with (scope) { ${js}\nreturn { ${LIFTED.join(", ")}, newRows: ${newRows}, onAuthChange: ${authHook}, cb: { ${callbacks} } }; }`)(scope) as Record<string, any>;
  o.flags?.onFlagsChange(onRows);
  Object.assign(ui, {
    root, pauseBtn: new El(), overlays: [], clear: () => (root.innerHTML = ""), toast: (s: string) => toasts.push(s), hideToast: noop, setChallengeBanner: noop,
    toggleRow: () => new El(), senseButton: () => new El(), lobbyUpdatesGen: 0, lobbyInfo: { online: true, maxAttempts: 3, attemptsLeft: 3 },
    showDailyLobby: () => {
      root.innerHTML = "";
      root.appendChild(Object.assign(new El(), { className: "daily-lobby" }));
    },
    cb: {
      ...cb, getControls: () => ({ mode: env.controls.mode, tiltSupported: TiltControl.supported() }), restartOffer: () => "free",
      onResume: () => {
        env.state = "playing";
        ui.hideAll();
      },
    },
  });
  if (!o.native) call.showMenu();
  else env.state = "gate";

  /** Run `f` as a real tap does: the browser counts the gesture only until it returns. */
  const tap = (f: () => void): void => {
    gesture = true;
    try {
      f();
    } finally {
      gesture = false;
    }
  };
  const find = (label: string): El | undefined => root.all().find((e) => e.clicks.length > 0 && e.textContent.startsWith(label));
  const t = {
    env, api, ui, input, call, flown, asked, posted, toasts, signIn,
    sees: (label: string): boolean => !!find(label),
    tap: async (label: string, times = 1): Promise<void> => {
      const b = find(label);
      assert.ok(b, `no "${label}" button`);
      for (let i = 0; i < times; i++) tap(() => b.clicks.forEach((f) => f({ stopPropagation: noop })));
      await flush();
    },
    fly: async (...a: unknown[]): Promise<void> => {
      tap(() => (a.length ? call.beginLaunch(...a) : cb.onDaily()));
      await flush();
    },
    act: async (f: () => void): Promise<void> => {
      tap(f);
      await flush();
    },
    /** The player answers the dialog (or Swift does). The browser remembers. */
    answer: async (v: "granted" | "denied"): Promise<void> => {
      if (o.native) tell("orion-native-motion", { detail: { granted: v === "granted" } });
      else {
        assert.ok(dialogs.length, "the permission dialog is up");
        site = v;
        dialogs.splice(0).forEach((r) => r(v));
      }
      await flush();
    },
    lean: async (beta = 10): Promise<void> => {
      tell(o.native ? "oriontilt" : "deviceorientation", o.native ? { detail: { beta, gamma: 0 } } : { beta, gamma: 0 });
      await pass(50);
    },
    account: async (known: boolean): Promise<void> => {
      if (known) Object.assign(api, { accountPending: false, user: { callsign: "Ace", country: "CA" }, joinedAt: 1, signedIn: true });
      confirm(known);
      await flush();
    },
    /** The switch rows arrive, or the 1.5 s run out without them. */
    rows: async (how: "arrive" | "time out"): Promise<void> => {
      if (how === "arrive") o.flags!.setRemoteFeatures({ schema: 1, flags: {} });
      else await pass(1500);
      await flush();
      assert.equal(o.flags!.flagsNeedWait(), false);
    },
    elsewhere: (): void => {
      root.innerHTML = "";
      root.appendChild(new El());
    },
    /** One flight, as described, and no other by the time everything pending has answered. */
    flew: async (want: Env): Promise<void> => {
      await pass(30_000);
      assert.equal(flown.length, 1, `one launch, not ${flown.length}`);
      for (const [k, v] of Object.entries(want)) assert.equal((flown[0] as Env)[k], v, k);
    },
    /** No launch, the saved choice as it was, and a sensor that cannot take the steering over. */
    nothing: async (): Promise<void> => {
      const mode = o.mode ?? "tilt";
      await t.lean(40);
      await pass(30_000);
      assert.deepEqual([flown.length, env.controls.mode, input.controlMode, env.saved.filter((m: string) => m !== mode)], [0, mode, mode, []]);
      assert.ok(!input.tiltActive && !input.tilt.on, "sensor off");
      assert.deepEqual(toasts.filter((s) => /stick/.test(s)), []);
    },
  };
  return t;
}
type Page = ReturnType<typeof page>;

let failures = 0;
async function test(name: string, f: () => Promise<void>): Promise<void> {
  try {
    await f();
    console.log(`PASS  ${name}`);
  } catch (e) {
    failures++;
    console.log(`FAIL  ${name}: ${e instanceof Error ? e.message : e}`);
  }
}

// --- what must not change ---

await test("saved tilt: the dialog opens from the tap, and Yes flies once on tilt", async () => {
  const t = page();
  await t.fly();
  assert.deepEqual([t.asked, t.flown.length], [[true], 0]);
  await t.answer("granted");
  assert.equal(t.flown.length, 0, "no reading yet");
  await t.lean();
  await t.flew({ on: "tilt", daily: true });
});

await test("saved tilt: No flies on the stick and says why, and so does a sensor with no data", async () => {
  const t = page();
  await t.fly();
  await t.answer("denied");
  await t.flew({ on: "stick", daily: true });
  assert.match(t.toasts.at(-1)!, /Motion access is blocked/);
  const silent = page();
  await silent.fly();
  await silent.answer("granted");
  await silent.flew({ on: "stick" });
  assert.match(silent.toasts.at(-1)!, /No motion data/);
  assert.ok(!silent.input.tilt.on);
});

await test("saved tilt, a site already refused: the tap flies on the stick at once", async () => {
  const t = page({ site: "denied" });
  await t.fly();
  await t.flew({ on: "stick" });
});

await test("control picker: touch flies at once, tilt asks from Confirm", async () => {
  const s = page({ picker: true, mode: "stick" });
  await s.fly();
  assert.equal(s.flown.length, 0);
  await s.tap("Touch");
  await s.flew({ on: "stick" });
  assert.equal(s.asked.length, 0);
  const t = page({ picker: true, mode: "stick" });
  await t.fly();
  await t.tap("Tilt");
  assert.equal(t.asked.length, 0);
  await t.tap("Confirm");
  assert.deepEqual(t.asked, [true]);
  await t.answer("granted");
  await t.lean();
  await t.flew({ on: "tilt" });
  assert.deepEqual(t.env.controls.tiltNeutral, { beta: 10, gamma: 0 });
});

await test("stick, keyboard, training, unlocked practice and the cap launch or refuse at once, with no motion request", async () => {
  for (const [name, args, left, want] of [
    ["stick", [true], 3, { daily: true }], ["training", [false, "classic", true], 3, { training: true }],
    ["practice", [true, "classic", false, true], 0, { unranked: true }], ["spent", [true], 0, null], ["keyboard", [true], 3, { daily: true }],
  ] as const) {
    for (const mode of name === "spent" || name === "keyboard" ? (["tilt", "stick"] as const) : (["stick"] as const)) {
      const t = page({ mode });
      t.env.left = left;
      if (name === "keyboard") touch = false;
      await t.fly(...args);
      await t.fly(...args);
      assert.equal(t.asked.length, 0, name);
      if (want) await t.flew(want);
      else assert.equal(t.flown.length, 0, name);
    }
  }
});

await test("a guest's First Flight starts on saved tilt, as training", async () => {
  const t = page({ who: "guest" });
  t.env.newcomer = true;
  await t.fly();
  await t.answer("granted");
  await t.lean();
  await t.flew({ on: "tilt", firstFlight: true, training: true, daily: false });
});

await test("training and practice on saved tilt wait for the sensor, then keep what was asked for", async () => {
  for (const [args, left, want] of [[[false, "classic", true], 3, { training: true }], [[true, "classic", false, true], 0, { unranked: true }]] as const) {
    const t = page();
    t.env.left = left;
    await t.fly(...args);
    await t.answer("granted");
    await t.lean();
    await t.flew({ on: "tilt", ...want });
  }
});

// --- the account check outlives the tap ---

await test("account check, then the browser wants a tap: Confirm gives it, and the flight is on tilt", async () => {
  const t = page({ who: "unconfirmed" });
  await t.fly();
  assert.equal(t.asked.length, 0, "nothing asked while the count is unknown");
  await t.account(true);
  assert.deepEqual([t.flown.length, t.env.saved, t.sees("Confirm")], [0, [], true]);
  await t.tap("Confirm", 3);
  assert.deepEqual(t.asked, [false, true, true, true]);
  await t.answer("granted");
  await t.lean();
  await t.flew({ on: "tilt", daily: true });
  assert.ok(!t.env.saved.includes("stick"));
});

await test("account check, then Confirm: Cancel goes back to the lobby and keeps tilt, No flies on the stick", async () => {
  const t = page({ who: "unconfirmed" });
  await t.fly();
  await t.account(true);
  await t.tap("Cancel");
  assert.ok(t.ui.lobbyInFront());
  await t.nothing();
  const no = page({ who: "unconfirmed" });
  await no.fly();
  await no.account(true);
  await no.tap("Confirm");
  await no.answer("denied");
  await no.flew({ on: "stick" });
});

await test("account check with access already given: no extra tap; already refused: the stick", async () => {
  for (const [site, on] of [["granted", "tilt"], ["denied", "stick"]] as const) {
    const t = page({ who: "unconfirmed", site });
    await t.fly();
    await t.account(true);
    assert.ok(!t.sees("Confirm"));
    await t.lean();
    await t.flew({ on });
  }
});

await test("a browser that rejects even a real tap flies on the stick, it does not ask for taps for ever", async () => {
  const t = page({ who: "unconfirmed" });
  g.DeviceOrientationEvent.requestPermission = async () => {
    throw new DOMException("not here", "NotAllowedError");
  };
  await t.fly();
  await t.account(true);
  await t.tap("Confirm");
  await t.flew({ on: "stick" });
});

await test("no motion request when the check fails or finds nothing left", async () => {
  for (const known of [false, true]) {
    const t = page({ who: "unconfirmed" });
    await t.fly();
    t.env.left = 0;
    await t.account(known);
    assert.equal(t.asked.length, 0);
    await t.nothing();
  }
});

await test("the control picker left open: Confirm asks nothing once the flights are spent, and checks an unknown account first", async () => {
  const spent = page({ picker: true });
  await spent.fly();
  await spent.tap("Tilt");
  spent.env.left = 0;
  await spent.tap("Confirm");
  assert.equal(spent.asked.length, 0);
  assert.ok(spent.ui.lobbyInFront());
  await spent.nothing();
  const t = page({ picker: true, mode: "stick" });
  await t.fly();
  await t.tap("Tilt");
  Object.assign(t.api, { accountPending: true });
  await t.tap("Confirm");
  assert.equal(t.asked.length, 0);
  await t.account(true);
  await t.tap("Confirm");
  await t.answer("granted");
  await t.lean();
  await t.flew({ on: "tilt" });
});

// --- the player moves on while the dialog is up or the sensor warms up ---

const LEAVING: Record<string, (t: Page) => unknown> = {
  "another pilot": (t) => t.signIn("Somebody"),
  "signed out": (t) => t.signIn(null),
  "another screen": (t) => t.elsewhere(),
  "a flight under way": (t) => (t.env.state = "playing"),
  "the tutorial": (t) => (t.env.state = "tutorial"),
};
for (const picker of [false, true]) {
  for (const when of ["dialog", "refusal", "warm-up"]) {
    await test(`${picker ? "picker" : "saved tilt"}, ${when}: a launch left behind never flies and leaves the controls alone`, async () => {
      for (const [how, leave] of Object.entries(LEAVING)) {
        const t = page({ picker, mode: picker ? "stick" : "tilt" });
        await t.fly();
        if (picker) {
          await t.tap("Tilt");
          await t.tap("Confirm");
        }
        if (when === "warm-up") await t.answer("granted");
        leave(t);
        if (when !== "warm-up") await t.answer(when === "dialog" ? "granted" : "denied");
        await t.nothing().catch((e) => assert.fail(`${how}: ${e.message}`));
      }
    });
  }
}

await test("a guest who signs in while the dialog is up has not pressed launch as that pilot", async () => {
  const t = page({ who: "guest" });
  await t.fly();
  t.signIn("Newcomer");
  await t.answer("granted");
  await t.nothing();
});

await test("a lobby repaint while the dialog is up is not leaving it", async () => {
  const t = page();
  await t.fly();
  t.call.showMenu();
  await t.answer("granted");
  t.call.showMenu();
  await t.lean();
  await t.flew({ on: "tilt" });
});

await test("after a dropped launch the next press works, on tilt, from a fresh angle", async () => {
  const t = page();
  await t.fly();
  await t.answer("granted");
  t.elsewhere();
  await t.lean(60);
  t.call.showMenu();
  await t.fly();
  assert.equal(t.flown.length, 0);
  await t.lean(25);
  await t.flew({ on: "tilt" });
  assert.equal(t.env.controls.tiltNeutral.beta, 25);
});

// --- one launch, the latest ---

await test("repeated taps fly once, on the dialog and during the warm-up", async () => {
  for (const picker of [false, true]) {
    const t = page({ picker });
    await t.fly();
    if (picker) await t.tap("Tilt");
    const again = (): Promise<void> => (picker ? t.tap("Confirm", 3) : t.fly());
    await again();
    await again();
    await t.answer("granted");
    await again();
    await t.lean();
    await t.flew({ on: "tilt" });
  }
});

await test("a second tap during the warm-up, then leaving, still turns the sensor off", async () => {
  const t = page();
  await t.fly();
  await t.answer("granted");
  await t.fly();
  t.elsewhere();
  await t.nothing();
});

await test("a newer press owns the launch: Daily left for Training flies Training only", async () => {
  const t = page();
  await t.fly();
  await t.fly(false, "classic", true);
  await t.answer("granted");
  await t.lean();
  await t.flew({ training: true, daily: false });
});

await test("picker: Cancel, then touch: one stick flight, and the late Yes does not turn tilt on", async () => {
  const t = page({ picker: true, mode: "stick" });
  await t.fly();
  await t.tap("Tilt");
  await t.tap("Confirm");
  await t.tap("Cancel");
  await t.tap("Touch");
  await t.answer("granted");
  await t.lean();
  t.env.state = "playing";
  await t.lean(40);
  await t.flew({ on: "stick" });
  assert.ok(!t.input.tiltActive && !t.input.tilt.on && t.env.controls.mode === "stick");
});

await test("an archive day left waiting does not redirect the next Daily", async () => {
  for (const late of [false, true]) {
    const t = page();
    await t.act(() => t.call.playArchiveDay("2026-12-10"));
    t.elsewhere();
    if (!late) await t.answer("granted");
    t.call.showMenu();
    await t.fly();
    if (late) await t.answer("granted");
    await t.lean();
    await t.flew({ on: "tilt", day: null });
  }
  const kept = page();
  await kept.act(() => kept.call.playArchiveDay("2026-12-10"));
  await kept.answer("granted");
  await kept.lean();
  await kept.flew({ day: "2026-12-10" });
});

// --- changing the controls from Pause and Settings ---

const paused = async (o: Opts = {}): Promise<Page> => {
  const t = page({ mode: "stick", ...o });
  t.env.state = "paused";
  t.ui.showPause();
  await t.tap("Switch to tilt");
  await t.tap("Confirm", 2);
  return t;
};

await test("Pause: Switch to tilt works, and No goes back to Pause on the stick", async () => {
  const t = await paused();
  await t.answer("granted");
  await t.lean();
  assert.ok(t.input.tiltActive && t.sees("Switch to touch"));
  const no = await paused();
  await no.answer("denied");
  assert.ok(no.sees("Switch to tilt") && no.env.controls.mode === "stick");
  assert.equal(no.toasts.length, 1);
});

await test("Pause: Cancel and Resume before the answer keep the stick, and Pause does not come back over the flight", async () => {
  for (const when of ["dialog", "warm-up"]) {
    for (const resume of [false, true]) {
      const t = await paused();
      if (when === "warm-up") await t.answer("granted");
      await t.tap("Cancel");
      if (resume) await t.tap("Resume");
      if (when === "dialog") await t.answer("granted");
      await t.nothing();
      assert.equal(t.sees("Resume"), !resume);
    }
  }
});

await test("Settings: the choice holds after leaving the screen, but never lands in a flight", async () => {
  for (const flying of [false, true]) {
    const t = page({ mode: "stick" });
    await t.act(() => void t.ui.cb.onControlModeChange("tilt"));
    t.call.showMenu();
    if (flying) t.env.state = "playing";
    await t.answer("granted");
    if (flying) await t.nothing();
    else {
      await t.lean();
      assert.deepEqual([t.env.controls.mode, t.input.tiltActive, t.flown.length], ["tilt", true, 0]);
    }
  }
});

await test("Settings: Tilt, then Stick before the answer, stays on the stick", async () => {
  const t = page({ mode: "stick" });
  await t.act(() => void t.ui.cb.onControlModeChange("tilt"));
  await t.act(() => void t.ui.cb.onControlModeChange("stick"));
  await t.answer("granted");
  await t.nothing();
});

// --- the app: Core Motion through the Swift bridge ---

await test("app: the boot launch asks Swift, needs no tap, and flies on tilt", async () => {
  for (const who of ["pilot", "unconfirmed"] as const) {
    const t = page({ native: true, who });
    t.call.beginLaunch(true);
    await flush();
    if (who === "unconfirmed") await t.account(true);
    assert.deepEqual([t.posted, t.sees("Confirm")], [["requestMotion"], false]);
    await t.answer("granted");
    await t.lean();
    await t.flew({ on: "tilt" });
    assert.ok(!t.posted.includes("stopMotion"));
  }
});

await test("app: no answer in 20 seconds flies on the stick", async () => {
  const t = page({ native: true });
  t.call.beginLaunch(true);
  await t.flew({ on: "stick" });
});

await test("app: a launch whose pilot has gone stops Core Motion and goes back to Home", async () => {
  const t = page({ native: true });
  t.call.beginLaunch(true);
  await flush();
  t.signIn("Somebody");
  await t.answer("granted");
  await t.nothing();
  assert.deepEqual([t.posted, t.env.home], [["requestMotion", "stopMotion"], 1]);
});

await test("app: a second Confirm while the sensor starts does not wait for an answer Swift will not repeat", async () => {
  const t = page({ native: true, picker: true, mode: "stick" });
  t.call.beginLaunch(true);
  await t.tap("Tilt");
  await t.tap("Confirm");
  await t.answer("granted");
  await t.tap("Confirm");
  await t.lean();
  assert.equal(t.flown.length, 1);
  await t.flew({ on: "tilt" });
  assert.deepEqual(t.posted, ["requestMotion"]);
});

// --- the first launch of a page waits for the switch rows, on any controls ---

for (const how of ["arrive", "time out"] as const) {
  const late = async (o: Opts = {}): Promise<Page> => page({ mode: "stick", flags: await unloaded(), ...o });
  /** Press, and check that the launch does wait. */
  const press = async (o: Opts = {}, ...a: unknown[]): Promise<Page> => {
    const t = await late(o);
    await t.fly(...a);
    assert.equal(t.flown.length, 0, "waiting for the rows");
    return t;
  };

  await test(`rows ${how}: pilot, guest, First Flight, training, practice, archive and keyboard each fly once, as asked`, async () => {
    for (const [name, o, args, left, want] of [
      ["pilot", {}, [], 3, { daily: true }], ["guest", { who: "guest" }, [], 3, { daily: true }],
      ["first", { who: "guest" }, [], 3, { firstFlight: true, training: true, daily: false }],
      ["training", {}, [false, "classic", true], 3, { training: true, daily: false }],
      ["practice", {}, [true, "classic", false, true], 0, { unranked: true }],
      ["keyboard", {}, [], 3, { daily: true }],
    ] as [string, Opts, unknown[], number, Env][]) {
      const t = await late(o);
      Object.assign(t.env, { left, newcomer: name === "first" });
      if (name === "keyboard") touch = false;
      await t.fly(...args);
      assert.equal(t.flown.length, 0, name);
      await t.rows(how);
      await t.flew({ on: "stick", ...want });
    }
    const day = await late();
    await day.act(() => day.call.playArchiveDay("2026-12-10"));
    await day.rows(how);
    await day.flew({ day: "2026-12-10" });
  });

  await test(`rows ${how}: a launch left behind never flies`, async () => {
    for (const who of ["pilot", "guest"] as const) {
      for (const [name, leave] of Object.entries(LEAVING)) {
        if (who === "guest" && name === "signed out") continue; // still the same guest
        const t = await press({ who });
        leave(t);
        await t.rows(how);
        await t.nothing().catch((e) => assert.fail(`${who}, ${name}: ${e.message}`));
      }
    }
  });

  await test(`rows ${how}: away and back to the lobby is leaving it, and the next press flies`, async () => {
    const t = await press();
    t.elsewhere();
    t.call.showMenu();
    await t.rows(how);
    await t.nothing();
    await t.fly();
    await t.flew({ daily: true });
  });

  await test(`rows ${how}: the attempts run out meanwhile: nothing flies`, async () => {
    const t = await press();
    t.env.left = 0;
    await t.rows(how);
    await t.nothing();
  });

  await test(`rows ${how}: a lobby repaint is not leaving it, also one that covers the control picker`, async () => {
    const lobby = await press();
    lobby.call.refreshLobby();
    lobby.env.nextDay = "overlay";
    lobby.call.repaintMenu();
    await lobby.rows(how);
    await lobby.flew({ daily: true });
    const picker = await late({ picker: true });
    picker.env.nextDay = "overlay";
    await picker.fly();
    await picker.tap("Touch");
    if (how === "time out") picker.call.repaintMenu(); // the startup load ended without rows
    await picker.rows(how);
    assert.ok(picker.ui.lobbyInFront(), "the repaint did cover the picker");
    await picker.flew({ on: "stick", daily: true });
  });

  await test(`rows ${how}: a repaint does not bring back a launch already left, or another pilot's`, async () => {
    for (const leave of [(t: Page) => t.elsewhere(), (t: Page) => t.signIn("Somebody")]) {
      const t = await press();
      leave(t);
      t.env.nextDay = "overlay";
      t.call.repaintMenu();
      await t.rows(how);
      await t.nothing();
    }
  });

  await test(`rows ${how}: the latest press owns the launch`, async () => {
    const twice = await press();
    await twice.fly();
    await twice.rows(how);
    await twice.flew({ daily: true });
    const training = await press();
    await training.fly(false, "classic", true);
    await training.rows(how);
    await training.flew({ training: true, daily: false });
    const daily = await press({}, false, "classic", true);
    await daily.fly();
    await daily.rows(how);
    await daily.flew({ training: false, daily: true });
    // the second press opens the picker: the first must not launch from under it
    const choosing = await press({ picker: true }, false, "classic", true);
    await choosing.tap("Touch");
    await choosing.fly();
    await choosing.rows(how);
    assert.ok(choosing.flown.length === 0 && choosing.sees("Touch"));
    await choosing.tap("Touch");
    await choosing.flew({ training: false, daily: true });
  });

  await test(`rows ${how}: another pilot's own press is theirs`, async () => {
    const t = await press();
    t.signIn("Somebody");
    await t.fly();
    await t.rows(how);
    await t.flew({ daily: true });
  });

  await test(`rows ${how}: Fly again keeps its result, and leaving the result cancels it`, async () => {
    for (const left of [false, true]) {
      const t = await late();
      Object.assign(t.env, { state: "gameover", pendingDaily: true });
      t.elsewhere();
      await t.act(() => t.call.doLaunch(true));
      if (left) t.env.quitToMenu();
      await t.rows(how);
      if (left) await t.nothing();
      else await t.flew({ daily: true });
    }
  });

  await test(`rows ${how}: the account check comes first, then the rows, and leaving during either cancels`, async () => {
    for (const leave of ["never", "account", "rows"]) {
      const t = await press({ who: "unconfirmed" });
      if (leave === "account") t.signIn("Somebody");
      await t.account(leave !== "account");
      assert.equal(t.flown.length, 0);
      if (leave === "rows") t.signIn("Somebody");
      if (leave !== "account") await t.rows(how); // dropped at the account check, it never waits for the rows
      if (leave === "never") await t.flew({ daily: true });
      else await t.nothing();
    }
  });

  await test(`rows ${how}: a session still loading at the press is the same pilot once it is named`, async () => {
    const t = await press({ who: "unconfirmed" }, false, "classic", true);
    await t.account(true);
    await t.rows(how);
    await t.flew({ training: true });
  });

  await test(`rows ${how}: after the motion dialog, the flight is on tilt, or dropped if the pilot or screen changed`, async () => {
    for (const leave of [null, (t: Page) => t.signIn("Somebody"), (t: Page) => t.elsewhere()]) {
      const t = await press({ mode: "tilt" });
      await t.answer("granted");
      await t.lean();
      assert.equal(t.flown.length, 0);
      leave?.(t);
      await t.rows(how);
      if (!leave) await t.flew({ on: "tilt", daily: true });
      else {
        await pass(30_000);
        assert.equal(t.flown.length, 0);
      }
    }
  });

  await test(`rows ${how}: touch left for tilt does not fly under the motion dialog`, async () => {
    const t = await late({ picker: true });
    await t.fly();
    await t.tap("Touch");
    await t.tap("Tilt");
    await t.tap("Confirm");
    await t.rows(how);
    assert.equal(t.flown.length, 0);
    await t.answer("granted");
    await t.lean();
    await t.flew({ on: "tilt" });
  });

  await test(`rows ${how}: an archive day keeps its date if the controls are chosen again, and loses it once left`, async () => {
    const again = await late({ picker: true });
    await again.act(() => again.call.playArchiveDay("2026-12-10"));
    await again.tap("Touch");
    await again.tap("Tilt");
    await again.rows(how);
    await again.tap("Cancel");
    await again.tap("Touch");
    await again.flew({ day: "2026-12-10" });
    const gone = await late();
    await gone.act(() => gone.call.playArchiveDay("2026-12-10"));
    gone.elsewhere();
    gone.call.showMenu();
    await gone.rows(how);
    assert.equal(gone.env.webArchiveDate, null);
    await gone.fly();
    await gone.flew({ day: null });
  });

  await test(`rows ${how}: app, with and without the automatic stick: flies, or goes back to Home if the pilot has gone`, async () => {
    for (const auto of ["stick", null]) {
      for (const how2 of ["stay", "pilot", "key"]) {
        const t = await late({ native: true });
        t.env.NATIVE_AUTO = auto;
        t.call.beginLaunch(true);
        await flush();
        assert.equal(t.flown.length, 0);
        if (how2 === "pilot") t.signIn("Somebody");
        if (how2 === "key") t.env.state = "menu"; // a key on the blank page
        await t.rows(how);
        if (how2 === "stay") await t.flew({ on: "stick" });
        else await t.nothing();
        assert.equal(t.env.home, how2 === "stay" ? 0 : 1, `${auto}, ${how2}`);
      }
    }
  });

  await test(`rows ${how}: app, a dropped touch launch leaves the open picker alone`, async () => {
    const t = await late({ native: true, picker: true });
    t.call.beginLaunch(true);
    await t.tap("Touch");
    await t.tap("Tilt");
    await t.rows(how);
    assert.deepEqual([t.flown.length, t.env.home, t.sees("Confirm")], [0, 0, true]);
  });
}

await test("an archive day keeps its date if the tilt dialog is answered after Cancel", async () => {
  const t = page({ picker: true, mode: "stick" });
  await t.act(() => t.call.playArchiveDay("2026-12-10"));
  await t.tap("Tilt");
  await t.tap("Confirm");
  await t.tap("Cancel");
  await t.answer("granted");
  await t.tap("Touch");
  await t.flew({ on: "stick", day: "2026-12-10" });
});

// --- the mission briefing (the real one) and a lobby that repaints by itself under it ---

const briefing = await import("../src/lobby/briefing");
const BRIEFING = {
  mode: "daily", allowed: true, params: { briefing: true }, funnel: { briefingMs: 1400 }, effects: "full",
  mutators: [], patrolDate: "2026-12-18", patrolNumber: 1, playStamp: noop,
};
/** Press, with the briefing due: it is up, not yet ready to launch. */
async function briefed(o: Opts = {}): Promise<Page> {
  const t = page({ mode: "stick", ...o });
  Object.assign(t.env, { briefing, buildBriefingContext: () => BRIEFING, audio: { unlock: noop } });
  await t.fly();
  assert.ok(t.env.briefingOpen && t.sees("LAUNCH"));
  return t;
}
const REPAINTS: Record<string, (t: Page) => unknown> = {
  "the startup load": (t) => t.call.repaintMenu(),
  "a challenge answer": (t) => {
    Object.assign(t.env, { challengeAllowed: () => true, loadChallengeContext: () => "code", readChallenge: async () => true, ownsChallenge: () => false, fireChallengeEvent: noop });
    return t.call.loadChallengeTarget();
  },
  "any other lobby repaint": (t) => t.call.showMenu(),
};
for (const [name, repaint] of Object.entries(REPAINTS)) {
  for (const when of ["opening", "ready"]) {
    await test(`briefing ${when}: ${name} leaves it up, Launch flies once, Back goes to the lobby and the next press flies`, async () => {
      for (const back of [false, true]) {
        const t = await briefed();
        if (when === "ready") await pass(1400);
        await repaint(t);
        await pass(1400);
        assert.ok(t.env.briefingOpen && t.sees("LAUNCH"), "still up");
        if (back) {
          await t.tap("\u2039 BACK");
          assert.deepEqual([t.flown.length, t.env.briefingOpen, t.env.launchCheck, t.ui.lobbyInFront()], [0, false, null, true]);
          await t.fly();
          await pass(1400);
        }
        await t.tap("LAUNCH");
        await t.flew({ daily: true });
      }
    });
  }
}

await test("briefing: another pilot signs in and the lobby repaints: Launch goes back to their lobby, and their press flies", async () => {
  const t = await briefed({ who: "guest" });
  t.signIn("Somebody");
  t.call.showMenu();
  await pass(1400);
  await t.tap("LAUNCH");
  assert.deepEqual([t.flown.length, t.env.launchCheck, t.ui.lobbyInFront()], [0, null, true]);
  await t.fly();
  await pass(1400);
  await t.tap("LAUNCH");
  await t.flew({ daily: true });
});

// --- news opens by itself on the lobby, but never over a launch ---

/** Read the news feed on this lobby; `land` is its answer arriving. Returns what has been marked as read. */
function feed(t: Page, newcomer = false): { land: () => Promise<void>; read: () => string | null; pill: El } {
  const store = new Map(newcomer ? [] : [["orion.runCount", "5"]]);
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: noop };
  let arrive: (r: any) => void = noop;
  g.fetch = () => new Promise((r) => (arrive = r));
  const pill = Object.assign(new El(), { className: "update-pill", hidden: true });
  t.ui.frontScreen().appendChild(pill);
  t.ui.bootLobbyUpdates();
  return {
    pill,
    read: () => store.get("orion.lastSeenUpdateId") ?? null,
    land: async () => {
      arrive({ ok: true, json: async () => ({ updates: [{ id: "news", date: "2026-12-18", title: "News", body: ["News"] }] }) });
      await flush();
      assert.equal(t.ui.lobbyFeed?.latest?.id, "news"); // the feed the lobby read (latestLobbyUpdate before the gated entries)
    },
  };
}

await test("news: with no launch under way it opens by itself, and GOT IT marks it read", async () => {
  const t = page({ mode: "stick" });
  const news = feed(t);
  await news.land();
  await t.tap("GOT IT");
  assert.equal(news.read(), "news");
  await t.fly();
  await t.flew({ daily: true });
});

for (const when of ["account", "rows", "motion", "briefing", "warp"] as const) {
  await test(`news during the launch (${when}): the launch goes on, the news stays unread, and the bell still opens it`, async () => {
    const t = page({ mode: when === "motion" ? "tilt" : "stick", who: when === "account" ? "unconfirmed" : "pilot", ...(when === "rows" && { flags: await unloaded() }) });
    if (when === "briefing") Object.assign(t.env, { briefing, buildBriefingContext: () => BRIEFING, audio: { unlock: noop } });
    const news = feed(t);
    await t.fly();
    assert.equal(t.flown.length, when === "warp" ? 1 : 0);
    await news.land();
    assert.deepEqual([t.sees("GOT IT"), news.read(), (news.pill as any).hidden], [false, null, false]);
    if (when === "account") await t.account(true);
    if (when === "rows") await t.rows("arrive");
    if (when === "motion") {
      await t.answer("granted");
      await t.lean();
    }
    if (when === "briefing") {
      await pass(1400);
      await t.tap("LAUNCH");
    }
    await t.flew({ daily: true });
    t.ui.openLatestFieldUpdate();
    await t.tap("GOT IT");
    assert.equal(news.read(), "news");
  });
}

await test("news held back by a launch that is then cancelled opens on the next lobby", async () => {
  const t = page({ mode: "stick" });
  Object.assign(t.env, { briefing, buildBriefingContext: () => BRIEFING, audio: { unlock: noop } });
  const held = feed(t);
  await t.fly();
  await held.land();
  assert.deepEqual([t.sees("GOT IT"), held.read()], [false, null]);
  await t.tap("\u2039 BACK");
  const next = feed(t); // the lobby painted by Back reads the feed again
  await next.land();
  assert.deepEqual([t.sees("GOT IT"), next.read()], [true, null]);
});

await test("news: a first visit still marks it read and shows nothing, with a launch under way or not", async () => {
  for (const flying of [false, true]) {
    const t = page({ mode: "stick", who: "guest" });
    const news = feed(t, true);
    if (flying) await t.fly();
    await news.land();
    assert.deepEqual([t.sees("GOT IT"), news.read()], [false, "news"]);
  }
});

// --- a sign-in, or another account reply, that comes after its screen was left ---

const { CommunityUi } = await import("../src/community");
const { parseSessionEvent, parseTierEvent, shellForceRequested } = await import("../src/appShell");
g.HTMLElement = El;
g.HTMLInputElement = g.HTMLTextAreaElement = g.HTMLSelectElement = class extends El {};

/** The page with the real community screens and the hook main.ts gives them. Every account request waits for `reply`. */
async function crew(o: Opts & { google?: boolean } = {}) {
  const t = page({ mode: "stick", who: "guest", ...o });
  const { api, env, ui, call } = t;
  g.localStorage = { getItem: () => null, setItem: noop, removeItem: noop }; // the briefing is due on every page
  Object.assign(env, { briefing, buildBriefingContext: () => BRIEFING, audio: { unlock: noop } });
  const waiting: { what: string; done: (v?: unknown) => void }[] = [];
  const ask = (what: string) => () => new Promise<any>((done) => waiting.push({ what, done }));
  const nobody = { entries: [], me: null, friends: [], incoming: [], outgoing: [], activity: [] };
  const read = async (): Promise<any> => nobody;
  Object.assign(api, {
    googleClientId: o.google ? "id" : "", pendingFriends: 0, hasPassword: true, stripeBilling: false,
    login: ask("login"), register: ask("register"), googleSignIn: ask("google"), updateProfile: ask("profile"), logout: ask("logout"),
    deleteAccount: ask("delete"), requestFriend: ask("friend"), createArena: ask("arena"), joinArena: ask("join"),
    friendsLeaderboard: read, myFriends: read, friendActivity: read, worldLeaderboard: read, arenaLeaderboard: async () => ({ ...nobody, arena: { name: "Arena" } }),
    myArenas: async () => ({ arenas: [] }), playerProfile: async (callsign: string) => ({ callsign, country: "", friendship: "none", badges: [] }),
  });
  /** Normally the browser tells the page it went back before anything else happens. `slowBack` keeps that for `pop`. */
  let slowBack = false;
  g.history = { pushState: noop, back: () => slowBack || tell("popstate", {}) };
  const community: any = new CommunityUi(ui.root, api as any, call.showMenu, call.onAuthChange);
  env.community = community;
  let credential: (r: { credential: string }) => void = noop;
  community.loadGoogle = async () => ({ accounts: { id: { initialize: (c: any) => (credential = c.callback), renderButton: noop } } });
  const c = {
    ...t, community,
    waiting,
    /** The heading of the screen in front, or what else is there. */
    title: (): string => {
      const front = ui.frontScreen();
      if (!front) return "flight";
      if (front.classList.contains("briefing")) return "BRIEFING";
      return ui.lobbyInFront() ? "LOBBY" : (front.all().find((e: El) => e.classList.contains("heading"))?.innerHTML ?? "?");
    },
    /** The button that sends the form, not the tab with the same name. */
    submit: async (): Promise<void> => {
      const b = ui.root.all().find((e: El) => e.className === "primary" && e.clicks.length);
      b.clicks.forEach((f: () => void) => f());
      await flush();
    },
    google: async (): Promise<void> => {
      await flush();
      credential({ credential: "x" });
      await flush();
    },
    /** The oldest request waiting under this name is answered. A sign-in changes the session first, as the Api does. */
    reply: async (what: string, v?: unknown, pilot: string | null = "Other"): Promise<void> => {
      const i = waiting.findIndex((w) => w.what === what);
      assert.ok(i >= 0, `nothing asked for "${what}"`);
      if (["login", "register", "google"].includes(what)) t.signIn(pilot);
      if (["logout", "delete"].includes(what)) t.signIn(null);
      waiting.splice(i, 1)[0].done(v);
      await flush();
    },
    slowBack: (on: boolean): void => void (slowBack = on),
    pop: async (): Promise<void> => {
      tell("popstate", {});
      await flush();
    },
    launchButton: async (): Promise<void> => {
      await t.tap("LAUNCH");
    },
    /** The warp ends: the game clears the screens. */
    inFlight: (): void => {
      env.state = "playing";
      ui.hideAll();
    },
  };
  return c;
}
type Crew = Awaited<ReturnType<typeof crew>>;

/** Every way to sign in from the lobby's WINGMATES, up to the request. `ends` on its own is where it leads. */
const SIGN_INS: Record<string, { google?: boolean; start: (c: Crew) => Promise<void>; answer: (c: Crew) => Promise<void>; ends: string }> = {
  password: {
    start: async (c) => (c.community.showFriends(), c.submit()),
    answer: (c) => c.reply("login"), ends: "WINGMATES",
  },
  register: {
    start: async (c) => (c.community.showFriends(), await c.tap("New pilot"), c.submit()),
    answer: (c) => c.reply("register"), ends: "WINGMATES",
  },
  "Google, known pilot": {
    google: true, start: async (c) => (c.community.showFriends(), c.google()),
    answer: (c) => c.reply("google", false), ends: "WINGMATES",
  },
  "Google, new pilot": {
    google: true, start: async (c) => (c.community.showFriends(), c.google()),
    answer: (c) => c.reply("google", true), ends: "WHERE DO YOU FLY FROM?",
  },
};

for (const [how, s] of Object.entries(SIGN_INS)) {
  const started = async (): Promise<Crew> => {
    const c = await crew({ google: s.google });
    await s.start(c);
    assert.deepEqual([c.title(), c.waiting.length], ["PILOT LOGIN", 1]);
    return c;
  };

  await test(`sign-in (${how}): the pilot who waits goes on to the screen asked for, and can then fly`, async () => {
    const c = await started();
    await s.answer(c);
    assert.deepEqual([c.title(), c.api.user.callsign], [s.ends, "Other"]);
    if (s.ends !== "WINGMATES") await c.tap("Skip");
    assert.equal(c.title(), "WINGMATES");
    await c.tap("Back");
    assert.equal(c.title(), "LOBBY");
    await c.fly();
    await pass(1400);
    await c.launchButton();
    await c.flew({ daily: true });
  });

  await test(`sign-in (${how}): after Back the lobby stays, now with the new pilot`, async () => {
    for (const from of ["menu", "gameover"]) { // a sign-in opened from the result leaves that state behind
      const c = await started();
      c.env.state = from;
      await c.tap("Back");
      const lobby = c.ui.frontScreen();
      await s.answer(c);
      assert.deepEqual([c.title(), c.api.user.callsign, c.flown.length], ["LOBBY", "Other", 0]);
      assert.notEqual(c.ui.frontScreen(), lobby, "painted again");
    }
  });

  for (const when of ["opening", "ready"]) {
    await test(`sign-in (${how}): briefing ${when}, it stays, its launch does not cross to the new pilot, and the next press flies`, async () => {
      for (const exit of ["LAUNCH", "\u2039 BACK"]) {
        const c = await started();
        await c.tap("Back");
        await c.fly();
        if (when === "ready") await pass(1400);
        const front = c.ui.frontScreen();
        await s.answer(c);
        await pass(1400);
        assert.deepEqual([c.title(), c.ui.frontScreen() === front, c.api.user.callsign], ["BRIEFING", true, "Other"]);
        await c.tap(exit);
        assert.deepEqual([c.title(), c.env.briefingOpen, c.env.launchCheck, c.flown.length], ["LOBBY", false, null, 0]);
        await c.fly();
        await pass(1400);
        await c.launchButton();
        await c.flew({ daily: true });
      }
    });
  }

  await test(`sign-in (${how}): nothing is painted over the warp or the flight`, async () => {
    for (const when of ["warp", "flight"]) {
      const c = await started();
      await c.tap("Back");
      await c.fly();
      await pass(1400);
      await c.launchButton();
      if (when === "flight") c.inFlight();
      const shown = [...c.ui.root.children];
      await s.answer(c);
      assert.deepEqual([c.ui.root.children, c.flown.length, c.api.user.callsign], [shown, 1, "Other"]);
      if (when === "flight") assert.equal(c.title(), "flight");
    }
  });

  await test(`sign-in (${how}): a newer screen stays, also the same login opened again`, async () => {
    for (const next of ["LEADERBOARD", "PILOT LOGIN"]) {
      const c = await started();
      await c.tap("Back");
      if (next === "LEADERBOARD") c.community.showWorldArena();
      else c.community.showFriends();
      const front = c.ui.frontScreen();
      await s.answer(c);
      assert.deepEqual([c.title(), c.ui.frontScreen() === front], [next, true]);
      await c.tap("Back");
      assert.equal(c.title(), "LOBBY");
    }
  });

  await test(`sign-in (${how}): the reply between Back and the browser going back opens nothing`, async () => {
    const c = await started();
    c.slowBack(true);
    await c.tap("Back");
    await s.answer(c);
    assert.equal(c.title(), "PILOT LOGIN");
    c.slowBack(false);
    await c.pop();
    assert.equal(c.title(), "LOBBY");
    c.community.showFriends();
    assert.equal(c.title(), "WINGMATES", "the next visit is as usual");
  });
}

await test("sign-in: the login opened again still works, and the first reply does not move it", async () => {
  const c = await crew();
  await SIGN_INS.password.start(c);
  await c.tap("Back");
  await SIGN_INS.password.start(c);
  await c.reply("login", undefined, "First");
  assert.equal(c.title(), "PILOT LOGIN");
  await c.reply("login", undefined, "Second");
  assert.deepEqual([c.title(), c.api.user.callsign], ["WINGMATES", "Second"]);
});

await test("country: Confirm goes on once, and a Confirm answered after Skip opens nothing over the lobby, the briefing or the flight", async () => {
  for (const where of ["wait", "LOBBY", "BRIEFING", "flight"]) {
    const c = await crew({ google: true });
    c.community.showFriends();
    await c.google();
    await c.reply("google", true);
    await c.tap("Confirm");
    if (where !== "wait") {
      await c.tap("Skip");
      await c.tap("Back");
    }
    if (where === "BRIEFING" || where === "flight") await c.fly();
    if (where === "flight") {
      await pass(1400);
      await c.launchButton();
      c.inFlight();
    }
    await c.reply("profile");
    assert.equal(c.title(), where === "wait" ? "WINGMATES" : where);
  }
});

await test("secure your account: the follow-up runs for the pilot who waits, never after Back", async () => {
  for (const left of [false, true]) {
    const c = await crew({ who: "pilot" });
    let went = 0;
    c.community.showRecoverableUpgrade(() => went++, c.call.showMenu);
    await c.submit();
    if (left) await c.tap("Back");
    await c.reply("profile");
    assert.deepEqual([went, c.title()], left ? [0, "LOBBY"] : [1, "SECURE YOUR ACCOUNT"]);
  }
});

/** `atOnce`: the press itself leaves for `ends` without waiting for the reply (sign-out is immediate). */
const ACCOUNT_ACTIONS: Record<string, { open: (c: Crew) => unknown; press: string; what: string; ends: string; v?: unknown; atOnce?: boolean }> = {
  "save the profile": { open: (c) => c.community.showProfile(), press: "Save", what: "profile", ends: "LOBBY" },
  "sign out": { open: (c) => c.community.showProfile(), press: "Sign out", what: "logout", ends: "LOBBY", atOnce: true },
  "delete the account": { open: (c) => c.community.showProfile(), press: "Delete account", what: "delete", ends: "LOBBY" },
  "add a wingmate": { open: (c) => c.community.showPilot("Bea", c.call.showMenu), press: "✦ Add wingmate", what: "friend", ends: "PILOT RECORD" },
  "create an arena": { open: (c) => c.community.showArenas(), press: "Create", what: "arena", ends: "ARENA", v: { arena: { code: "ABC123" } } },
  "join an arena": { open: (c) => c.community.showArenas(), press: "Join", what: "join", ends: "ARENA", v: { arena: { code: "ABC123" } } },
};
for (const [name, a] of Object.entries(ACCOUNT_ACTIONS)) {
  await test(`${name}: goes on as before, but a late reply stays out of a newer screen, the briefing and the flight`, async () => {
    g.window.confirm = () => true;
    for (const where of ["wait", "LEADERBOARD", "BRIEFING", "flight"]) {
      const c = await crew({ who: "pilot" });
      a.open(c);
      await flush();
      await c.tap(a.press);
      // sign-out is already in the lobby, with its logout still out: no Back to press
      if (a.atOnce) assert.equal(c.title().toUpperCase(), a.ends, "left at once");
      else if (where !== "wait") await c.tap("Back");
      if (where === "LEADERBOARD") c.community.showWorldArena();
      if (where === "BRIEFING" || where === "flight") await c.fly();
      if (where === "flight") {
        await pass(1400);
        await c.launchButton();
        c.inFlight();
      }
      const front = c.ui.frontScreen();
      await c.reply(a.what, a.v);
      if (where === "wait") assert.equal(c.title().toUpperCase(), a.ends);
      else assert.deepEqual([c.title(), c.ui.frontScreen() === front], [where, true]);
    }
  });
}

// --- the app: sign-in happens in native Settings, and the account loads after it has closed ---

async function shellCrew() {
  const c = await crew();
  const loads: (() => void)[] = [];
  Object.assign(c.env, {
    isShellHost: () => true, isAppBinary: () => true, shellState: { on: false }, SHELL_FLAGS_WAIT_MS: 1, flagsReady: async () => {}, decideShell: () => ({ on: true }),
    parseSessionEvent, parseTierEvent, shellForceRequested, location: g.window.location, syncLobbyFlags: noop, setNativeGold: noop, exportNativeSession: noop,
    postShell: (m: any) => c.posted.push(m.type),
  });
  c.api.refreshAccount = async () => {};
  c.api.adoptStoredSession = () => {
    Object.assign(c.api, { signIn: {}, joinedAt: null, user: null, holdsSession: true, signedIn: false, accountPending: true });
    return new Promise<void>((r) => loads.push(r));
  };
  await c.call.bootShellHost();
  assert.deepEqual([c.title(), c.posted], ["LOBBY", ["shellReady"]]);
  return {
    ...c,
    /** Settings closes on a new session, in the order Swift sends it. Its account is still loading. */
    signedIn: async (): Promise<void> => {
      tell("orion-native-session", { detail: { signedIn: true } });
      tell("shellSettingsClosed", {});
      await flush();
    },
    loaded: async (): Promise<void> => {
      await c.account(true);
      loads.splice(0).forEach((f) => f());
      await flush();
    },
  };
}

await test("app: Wingmates opens once after a native sign-in, also if the lobby repaints or shows news meanwhile", async () => {
  for (const meanwhile of ["nothing", "tier", "refresh", "news"]) {
    const c = await shellCrew();
    c.community.showFriends();
    assert.equal(c.posted.at(-1), "openSettings");
    const during = async (): Promise<void> => {
      if (meanwhile === "tier") tell("orion-native-tier", { detail: { gold: true } });
      if (meanwhile === "refresh") c.call.refreshLobby();
      if (meanwhile === "news") c.ui.root.appendChild(new El());
      await flush();
    };
    await during();
    await c.signedIn();
    await during();
    await c.loaded();
    assert.equal(c.title(), "WINGMATES", meanwhile);
    await c.tap("Back");
    await c.signedIn();
    await c.loaded();
    assert.equal(c.title(), "LOBBY", "a later session event opens nothing");
  }
});

await test("app: a sign-in asked for on another screen still goes on if the page repaints the lobby over it", async () => {
  const c = await shellCrew();
  c.community.showWorldArena();
  let went = 0;
  c.community.showAuth(() => went++);
  tell("orion-native-tier", { detail: { gold: true } });
  await flush();
  assert.equal(c.title(), "LOBBY");
  await c.signedIn();
  await c.loaded();
  assert.equal(went, 1);
});

await test("app: the account that loads after the pilot moved on opens nothing", async () => {
  for (const where of ["LEADERBOARD", "LOBBY", "BRIEFING", "cancelled briefing", "flight", "flown", "asked again"]) {
    const c = await shellCrew();
    let went = 0;
    c.community.showAuth(() => went++);
    await c.signedIn();
    if (where === "LEADERBOARD" || where === "LOBBY") c.community.showWorldArena();
    if (where === "LOBBY") await c.tap("Back"); // there and back is leaving it
    if (["BRIEFING", "cancelled briefing", "flight", "flown"].includes(where)) {
      await c.fly();
      await c.account(true); // the launch asks for the account itself
      assert.equal(c.title(), "BRIEFING");
    }
    if (where === "cancelled briefing") await c.tap("\u2039 BACK");
    if (where === "flight" || where === "flown") {
      await pass(1400);
      await c.launchButton();
      c.inFlight();
    }
    if (where === "flown") c.env.quitToMenu();
    if (where === "asked again") c.community.showAuth(() => (went += 10));
    const front = c.ui.frontScreen();
    const starts = c.flown.length;
    await c.loaded();
    const title = { "cancelled briefing": "LOBBY", flown: "LOBBY", "asked again": "LOBBY" }[where] ?? where;
    assert.deepEqual([went, c.title(), c.flown.length], [0, title, starts], where);
    if (title !== "LOBBY") assert.equal(c.ui.frontScreen(), front, where);
    if (where === "BRIEFING") {
      await pass(1400);
      await c.launchButton();
      await c.flew({ daily: true }); // pressed as this pilot
    }
    if (where === "asked again") {
      await c.signedIn();
      await c.loaded();
      assert.equal(went, 10, "the newer request has its own answer");
    }
  }
});

await test("app: closing Settings without signing in forgets the request", async () => {
  const c = await shellCrew();
  let went = 0;
  c.community.showAuth(() => went++);
  tell("shellSettingsClosed", {});
  assert.equal(c.env.pendingNativeAuth, null);
  await c.signedIn();
  await c.loaded();
  assert.deepEqual([went, c.title()], [0, "LOBBY"]);
});

console.log(failures ? `\n${failures} failed` : "\nAll tilt launch checks passed");
process.exit(failures ? 1 : 0);
