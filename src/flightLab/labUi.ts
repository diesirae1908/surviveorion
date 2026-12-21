import { fmtPts, fmtTime, type RecapStats } from "./rivalry";

/** DOM side of the Flight Lab: home (the local Daily), help, HUD chrome, pause, forfeit and recap. */
const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`flight lab: missing #${id}`);
  return el as T;
};

export type SlotState = "open" | "next" | "flying" | "done" | "forfeit";

export interface SlotView {
  n: number;
  state: SlotState;
  /** Score, "Forfeit", "Unfinished" or OPEN_SLOT (a dash). */
  text: string;
  /** The winning run so far. */
  best: boolean;
  /** The run this recap is about. */
  current: boolean;
}

/** What an open slot shows: a dash, no words. */
export const OPEN_SLOT = "–";

/** The home's one goal sentence: the situation, then what to do about it. */
export interface HomeGoal {
  /** "Three runs.", "Two runs left.", "Last run.", "Best today 10,603." */
  lead: string;
  /** "Your best score counts.", "Beat 10,603.", "Practice is unscored." */
  aim: string;
  /** fresh: no score yet; target: a real best to beat; done: the Daily is spent. */
  tone: "fresh" | "target" | "done";
}

/**
 * The first view (Flight Lab 04b): the logo, the date line, today's three
 * stage names, one goal sentence over three RUN slots, one gold button and
 * one short tactical tip. The full how-to, the local limits and settings
 * live in Help.
 */
export interface HomeView {
  /** "DEC 21 · LOCAL DAILY". */
  day: string;
  /** Today's three staged attacks in launch order, e.g. CROSSFIRE, STAMPEDE, THE NET. */
  stages: string[];
  goal: HomeGoal;
  /** One tactical hint for the next launch (or the next reset once the Daily is spent). */
  tip: string;
  slots: SlotView[];
  launchLabel: string;
  launchAria: string;
  sessionOnly: boolean;
  /** Help panel: today's course and, after three runs, when the next Daily starts. */
  course: string;
  reset: string | null;
}

export interface RecapView {
  kicker: string;
  tone: "daily" | "best" | "practice" | "final";
  stats: RecapStats;
  gap: string;
  gapUp: boolean;
  splits: string | null;
  slots: SlotView[];
  takeaway: string;
  final: string | null;
  primaryLabel: string;
  primaryAria: string;
  /** Which button takes the keyboard focus (never a mode change by accident). */
  focus: "primary" | "home";
  hint: string;
}

export type HudTone = "daily" | "last-shot" | "practice";

export class LabUi {
  readonly start = $("start");
  readonly hud = $("hud");
  readonly pause = $("pause");
  readonly recap = $("recap");
  readonly launchBtn = $<HTMLButtonElement>("launch");
  readonly pauseBtn = $<HTMLButtonElement>("pause-btn");
  readonly resumeBtn = $<HTMLButtonElement>("resume");
  readonly restartBtn = $<HTMLButtonElement>("restart");
  readonly homeBtn = $<HTMLButtonElement>("home");
  readonly forfeitBtn = $<HTMLButtonElement>("forfeit");
  readonly keepBtn = $<HTMLButtonElement>("keep");
  readonly confirmBtn = $<HTMLButtonElement>("confirm-forfeit");
  readonly againBtn = $<HTMLButtonElement>("again");
  readonly menuBtn = $<HTMLButtonElement>("menu");
  readonly soundBtn = $<HTMLButtonElement>("snd");
  readonly motionBtn = $<HTMLButtonElement>("rm");
  readonly helpBtn = $<HTMLButtonElement>("help-btn");
  readonly helpCloseBtn = $<HTMLButtonElement>("help-close");
  readonly help = $("help");
  /** Help's "See FOCUS" example: its button and its small canvas. */
  readonly seeFocusBtn = $<HTMLButtonElement>("see-focus");
  readonly focusExCanvas = $<HTMLCanvasElement>("focus-ex");
  private pauseCard = $("pause-card");
  private confirmCard = $("confirm-card");
  private banner = $("banner");
  private toastEl = $("toast");
  private bannerTimer = 0;
  private toastTimer = 0;

  /** Truthful control hints for the device in hand. */
  setControls(touch: boolean): void {
    const el = $("controls");
    el.textContent = "";
    const add = (text: string, kbd = false): void => {
      const n = document.createElement(kbd ? "kbd" : "span");
      n.textContent = text;
      el.appendChild(n);
    };
    if (touch) {
      add("Drag anywhere to fly. Your thumb is the stick.");
    } else {
      add("Fly with ");
      add("WASD", true);
      add(" or ");
      add("Arrows", true);
      add(", or drag with the mouse or trackpad. ");
      add("Esc", true);
      add(" pauses.");
    }
  }

  setSound(on: boolean): void {
    this.soundBtn.setAttribute("aria-pressed", String(on));
    this.soundBtn.setAttribute("aria-label", on ? "Sound on" : "Sound off");
    this.soundBtn.classList.toggle("off", !on);
  }

  setReduced(on: boolean): void {
    this.motionBtn.setAttribute("aria-pressed", String(on));
    this.motionBtn.setAttribute("aria-label", on ? "Reduced motion on" : "Reduced motion off");
    document.body.classList.toggle("reduced", on);
  }

  private slots(prefix: string, slots: SlotView[]): void {
    for (const s of slots) {
      const li = $(`${prefix}-${s.n}`);
      li.className = `slot ${s.state}${s.best ? " best" : ""}${s.current ? " current" : ""}`;
      $(`${prefix}-${s.n}-v`).textContent = s.text;
      const said = s.text === OPEN_SLOT ? "open" : s.text;
      const what = s.best ? `${said}, today's best` : said;
      li.setAttribute("aria-label", `Run ${s.n}: ${what}`);
    }
  }

  /** Fill the home screen with today's Daily (no focus change). */
  renderHome(v: HomeView): void {
    $("day-title").textContent = v.day;
    v.stages.forEach((s, i) => {
      $(`stage-${i + 1}`).textContent = s;
    });
    $("home-goal-lead").textContent = v.goal.lead;
    const aim = $("home-goal-aim");
    aim.textContent = v.goal.aim;
    aim.className = `goal-aim ${v.goal.tone}`;
    $("home-tip").textContent = v.tip;
    this.slots("slot", v.slots);
    this.launchBtn.textContent = v.launchLabel;
    this.launchBtn.setAttribute("aria-label", v.launchAria);
    $("session-note").hidden = !v.sessionOnly;
    $("help-session").hidden = !v.sessionOnly;
    $("help-course").textContent = v.reset ? `${v.course}. ${v.reset}` : `${v.course}.`;
  }

  showStart(): void {
    this.hideAll();
    this.start.hidden = false;
    this.launchBtn.focus({ preventScroll: true });
  }

  get helpOpen(): boolean {
    return !this.help.hidden;
  }

  /** Help over the home: how to fly, the local limits and settings. */
  showHelp(): void {
    this.help.hidden = false;
    this.helpCloseBtn.focus({ preventScroll: true });
  }

  /** The example canvas shown (played at least once) and the button's label. */
  showExample(on: boolean): void {
    this.focusExCanvas.hidden = !on;
    this.seeFocusBtn.textContent = on ? "REPLAY FOCUS" : "SEE FOCUS";
    this.seeFocusBtn.setAttribute("aria-label", on ? "Replay the FOCUS example. No run is used." : "See an example of FOCUS. No run is used.");
  }

  /** Back to the home, focus on its one action. */
  hideHelp(): void {
    this.help.hidden = true;
    this.showExample(false);
    if (!this.start.hidden) this.launchBtn.focus({ preventScroll: true });
  }

  showHud(mode: string, tone: HudTone, sessionOnly: boolean): void {
    this.hideAll();
    this.hud.hidden = false;
    const tag = $("hud-mode");
    tag.textContent = mode;
    tag.className = `hud-tag ${tone}`;
    $("session-chip").hidden = !sessionOnly;
    (document.activeElement as HTMLElement | null)?.blur?.();
  }

  /** Pause card: a scored run offers only Resume and a deliberate forfeit; practice keeps Restart and Menu. */
  showPause(sub: string, scored: boolean, n: number): void {
    this.pause.hidden = false;
    this.pauseCard.hidden = false;
    this.confirmCard.hidden = true;
    $("pause-sub").textContent = sub;
    $("practice-row").hidden = scored;
    this.forfeitBtn.hidden = !scored;
    this.forfeitBtn.textContent = `FORFEIT RUN ${n}`;
    this.resumeBtn.focus({ preventScroll: true });
  }

  showConfirm(n: number): void {
    this.pauseCard.hidden = true;
    this.confirmCard.hidden = false;
    $("confirm-title").textContent = `FORFEIT RUN ${n}?`;
    $("confirm-body").textContent = `Run ${n} stays used and scores nothing. Your other runs are kept.`;
    this.keepBtn.focus({ preventScroll: true });
  }

  hideConfirm(): void {
    this.confirmCard.hidden = true;
    this.pauseCard.hidden = false;
    this.resumeBtn.focus({ preventScroll: true });
  }

  get confirming(): boolean {
    return !this.pause.hidden && !this.confirmCard.hidden;
  }

  hidePause(): void {
    this.pause.hidden = true;
    this.confirmCard.hidden = true;
    (document.activeElement as HTMLElement | null)?.blur?.();
  }

  hideAll(): void {
    this.start.hidden = true;
    this.help.hidden = true;
    this.showExample(false);
    this.hud.hidden = true;
    this.pause.hidden = true;
    this.confirmCard.hidden = true;
    this.recap.hidden = true;
    this.banner.classList.remove("on");
    this.toastEl.classList.remove("on");
  }

  showRecap(v: RecapView): void {
    const s = v.stats;
    this.pause.hidden = true;
    this.hud.hidden = true;
    this.recap.hidden = false;
    const kicker = $("recap-kicker");
    kicker.textContent = v.kicker;
    kicker.className = `kicker-sm ${v.tone}`;
    $("recap-score").textContent = fmtPts(s.score);
    $("recap-time").textContent = fmtTime(s.time);
    const gap = $("recap-gap");
    gap.textContent = v.gap;
    gap.classList.toggle("up", v.gapUp);
    const splits = $("recap-splits");
    splits.hidden = v.splits === null;
    splits.textContent = v.splits ?? "";
    $("st-kills").textContent = String(s.kills);
    $("st-bait").textContent = String(s.baitKills);
    $("st-focus").textContent = String(s.focus);
    this.slots("rslot", v.slots);
    $("recap-take").textContent = v.takeaway;
    const final = $("recap-final");
    final.hidden = v.final === null;
    final.textContent = v.final ?? "";
    this.setRecapPrimary(v.primaryLabel, v.primaryAria, v.hint);
    (v.focus === "home" ? this.menuBtn : this.againBtn).focus({ preventScroll: true });
  }

  /** Relabel the recap's main button in place (a date change turns it into Home). */
  setRecapPrimary(label: string, aria: string, hint: string): void {
    this.againBtn.textContent = label;
    this.againBtn.setAttribute("aria-label", aria);
    $("again-hint").textContent = hint;
  }

  /** Beat name: big, brief, never in the way (pointer-events: none). */
  showBanner(title: string, sub: string, tone: "attack" | "lull" | "big", seconds = 2.2): void {
    $("banner-title").textContent = title;
    $("banner-sub").textContent = sub;
    this.banner.className = `banner ${tone} on`;
    this.bannerTimer = seconds;
  }

  /** A toast is still on screen (lesser tips wait their turn). */
  get toastBusy(): boolean {
    return this.toastTimer > 0;
  }

  /** Take a toast down at once, only if it still shows `text`. */
  hideToast(text: string): void {
    if (this.toastTimer <= 0 || this.toastEl.textContent !== text) return;
    this.toastTimer = 0;
    this.toastEl.classList.remove("on");
  }

  toast(text: string, seconds = 5): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.add("on");
    this.toastTimer = seconds;
  }

  /** Wall-clock countdowns for transient chrome (paused flights freeze them). */
  update(dt: number): void {
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) this.banner.classList.remove("on");
    }
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.classList.remove("on");
    }
  }
}
