import { fmtTime, type RecapStats } from "./rivalry";

/** DOM side of the Flight Lab: start screen, HUD chrome, pause and recap. */
const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`flight lab: missing #${id}`);
  return el as T;
};

export interface RecapView {
  stats: RecapStats;
  /** Today's best survival after this flight (includes it), 0 = none. */
  bestTime: number;
  /** This flight beat a real earlier best today. */
  newBest: boolean;
  /** First flight of the day on this device. */
  firstOfDay: boolean;
  takeaway: string;
}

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
  readonly againBtn = $<HTMLButtonElement>("again");
  readonly menuBtn = $<HTMLButtonElement>("menu");
  readonly soundBtn = $<HTMLButtonElement>("snd");
  readonly motionBtn = $<HTMLButtonElement>("rm");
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

  setTarget(text: string | null): void {
    const el = $("target");
    el.hidden = text === null;
    el.textContent = text ?? "";
  }

  setSound(on: boolean): void {
    this.soundBtn.setAttribute("aria-pressed", String(on));
    this.soundBtn.querySelector(".lbl")!.textContent = on ? "Sound" : "Muted";
    this.soundBtn.setAttribute("aria-label", on ? "Sound on" : "Sound off");
  }

  setReduced(on: boolean): void {
    this.motionBtn.setAttribute("aria-pressed", String(on));
    this.motionBtn.setAttribute("aria-label", on ? "Reduced motion on" : "Reduced motion off");
    document.body.classList.toggle("reduced", on);
  }

  showStart(): void {
    this.hideAll();
    this.start.hidden = false;
    this.launchBtn.focus({ preventScroll: true });
  }

  showHud(): void {
    this.hideAll();
    this.hud.hidden = false;
    (document.activeElement as HTMLElement | null)?.blur?.();
  }

  showPause(): void {
    this.pause.hidden = false;
    this.resumeBtn.focus({ preventScroll: true });
  }

  hidePause(): void {
    this.pause.hidden = true;
    (document.activeElement as HTMLElement | null)?.blur?.();
  }

  hideAll(): void {
    this.start.hidden = true;
    this.hud.hidden = true;
    this.pause.hidden = true;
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
    kicker.textContent = v.newBest ? "NEW BEST TODAY · UNRANKED" : "FLIGHT OVER · UNRANKED";
    kicker.classList.toggle("best", v.newBest);
    $("recap-time").textContent = fmtTime(s.time);
    $("recap-score").textContent = s.score.toLocaleString();
    $("st-kills").textContent = String(s.kills);
    $("st-bait").textContent = String(s.baitKills);
    $("st-focus").textContent = String(s.focus);
    $("recap-take").textContent = v.takeaway;
    const rival = $("recap-rival");
    if (v.firstOfDay) {
      rival.hidden = false;
      rival.textContent = "First flight today. Your next one races this time.";
    } else if (v.bestTime > 0 && !v.newBest) {
      rival.hidden = false;
      rival.textContent = `Today's best ${fmtTime(v.bestTime)}`;
    } else {
      rival.hidden = true;
    }
    this.againBtn.focus({ preventScroll: true });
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
