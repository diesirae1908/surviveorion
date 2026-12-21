/**
 * Flight Lab 04 score: Orion's original music, the same files and volumes as
 * the shipping game (src/audio.ts, src/mutators.ts DEFAULT_GAME_TRACK), played
 * from bytes embedded in the page at build time. Nothing is fetched.
 *
 *   menu   empire-of-the-stars.mp3         (after the first real gesture)
 *   flight empire-of-the-stars-battle.mp3  (from the launch press, from 0)
 *   dead   imperial-procession.mp3         (the recap after a crash)
 *
 * One media element carries every track, so two tracks can never overlap and
 * the element a gesture unlocked (iOS) stays unlocked for later switches.
 * Every call is fire and forget: a refused, failed or missing playback never
 * throws, never waits and never holds up a launch or a frame. A refused play
 * is retried only on the next real gesture, never in a loop.
 */
export type Track = "menu" | "flight" | "dead";

/** The slice of HTMLMediaElement the score uses (a test double implements it). */
export interface MediaLike {
  src: string;
  loop: boolean;
  volume: number;
  muted: boolean;
  currentTime: number;
  preload: string;
  play(): Promise<void> | void;
  pause(): void;
  addEventListener?(type: string, fn: () => void): void;
}

/** Placeholders the lab build swaps for `data:audio/mpeg;base64,...` (scripts/build-flight-lab.mjs). */
export const TRACK_SOURCES: Record<Track, string> = {
  menu: "__ORION_TRACK_MENU__",
  flight: "__ORION_TRACK_FLIGHT__",
  dead: "__ORION_TRACK_DEAD__",
};

/** The shipping files behind each lab track (the build embeds exactly these). */
export const TRACK_FILES: Record<Track, string> = {
  menu: "empire-of-the-stars.mp3",
  flight: "empire-of-the-stars-battle.mp3",
  dead: "imperial-procession.mp3",
};

/** Volumes as src/audio.ts sets them (menu 0.45, game bed 0.35, game over 0.4). */
export const TRACK_VOLUME: Record<Track, number> = { menu: 0.45, flight: 0.35, dead: 0.4 };

/** FOCUS ducks the score to this share: heard under the bass drop, never cut. */
export const FOCUS_DUCK = 0.6;

const DATA_PREFIX = "data:audio/mpeg;base64,";

/** True for a source the build filled in (an unbuilt placeholder is never played). */
export const isEmbedded = (src: string): boolean => src.startsWith(DATA_PREFIX) && src.length > DATA_PREFIX.length;

export class LabMusic {
  private el: MediaLike | null = null;
  private made = false;
  /** Track whose bytes are on the element. */
  private loaded: Track | null = null;
  /** Track the screen wants. */
  private desired: Track | null = null;
  private restart = false;
  /** A real gesture has happened (no autoplay assumption before it). */
  private allowed = false;
  /** The last play() was refused: only a new gesture retries it. */
  private blocked = false;
  /** Asked to play and not paused since (our own intent, not the element's). */
  private active = false;
  private muted = false;
  private held = false;
  private hidden = false;
  private duck = 1;
  private gain = 1;
  private token = 0;
  private readonly failed = new Set<Track>();

  constructor(
    private readonly make: () => MediaLike | null,
    private readonly sources: Record<Track, string> = TRACK_SOURCES,
  ) {}

  /** What is on the element and whether the score means to be heard (tests, diagnostics). */
  get state(): { loaded: Track | null; desired: Track | null; active: boolean; blocked: boolean; allowed: boolean } {
    return { loaded: this.loaded, desired: this.desired, active: this.active, blocked: this.blocked, allowed: this.allowed };
  }

  /** A real user gesture: from now on the score may start, and a refused play is retried once. */
  gesture(): void {
    this.allowed = true;
    if (this.blocked) {
      this.blocked = false;
      this.active = false;
    }
    this.sync();
  }

  /** Ask for a track. `fromStart` restarts it even if it is already the one playing. */
  play(track: Track, fromStart = true): void {
    if (this.desired !== track) this.active = false;
    this.desired = track;
    if (fromStart) {
      this.restart = true;
      this.active = false;
    }
    this.sync();
  }

  /** Sound off pauses the score (and mutes the element); sound on resumes it where it was. */
  setMuted(m: boolean): void {
    this.muted = m;
    if (m) this.blocked = false;
    this.sync();
  }

  /** The pause card: the score holds its place. */
  setHeld(h: boolean): void {
    this.held = h;
    this.sync();
  }

  /** A hidden tab: the score holds its place until the page is seen again. */
  setHidden(h: boolean): void {
    this.hidden = h;
    this.sync();
  }

  /** FOCUS: duck toward FOCUS_DUCK while it is on (smoothed in `update`). */
  setDuck(on: boolean): void {
    this.duck = on ? FOCUS_DUCK : 1;
  }

  /** Per frame: ease the volume toward the track level times the duck. */
  update(dt: number): void {
    const el = this.el;
    if (!el || !this.loaded) return;
    const k = 1 - Math.exp(-dt / (this.duck < this.gain ? 0.08 : 0.35));
    this.gain += (this.duck - this.gain) * k;
    this.setVolume(el, this.loaded);
  }

  private setVolume(el: MediaLike, track: Track): void {
    try {
      el.volume = Math.max(0, Math.min(1, TRACK_VOLUME[track] * this.gain));
    } catch {
      // some browsers keep media volume read-only (iOS): the mute and pause still work
    }
  }

  private element(): MediaLike | null {
    if (this.made) return this.el;
    this.made = true;
    if (!Object.values(this.sources).some(isEmbedded)) return null; // unbuilt: no score at all
    try {
      const el = this.make();
      if (!el) return null;
      el.preload = "auto";
      el.addEventListener?.("error", () => {
        // this track cannot decode here: keep the game going without it
        if (this.loaded) this.failed.add(this.loaded);
        this.active = false;
      });
      this.el = el;
    } catch {
      this.el = null;
    }
    return this.el;
  }

  private stop(el: MediaLike): void {
    this.token++;
    this.active = false;
    try {
      el.pause();
    } catch {
      // nothing to stop
    }
  }

  private sync(): void {
    const want = this.desired;
    const audible = want !== null && this.allowed && !this.muted && !this.held && !this.hidden;
    if (!audible || want === null || this.failed.has(want) || !isEmbedded(this.sources[want])) {
      const el = this.el;
      if (el) {
        try {
          el.muted = this.muted;
        } catch {
          // ignore
        }
        if (this.active) this.stop(el);
      }
      return;
    }
    if (this.blocked) return; // refused: wait for the next real gesture
    const el = this.element();
    if (!el) return;
    if (this.active && this.loaded === want && !this.restart) return;
    try {
      if (this.loaded !== want) {
        this.stop(el);
        el.src = this.sources[want];
        this.loaded = want;
      } else if (this.restart) {
        el.currentTime = 0;
      }
      el.loop = true;
      el.muted = false;
      this.setVolume(el, want);
    } catch {
      this.failed.add(want);
      return;
    }
    this.restart = false;
    this.active = true;
    const token = ++this.token;
    let p: Promise<void> | void;
    try {
      p = el.play();
    } catch {
      this.refused(token, null);
      return;
    }
    if (p && typeof (p as Promise<void>).then === "function") {
      (p as Promise<void>).then(
        () => {},
        (err: unknown) => this.refused(token, err),
      );
    }
  }

  private refused(token: number, err: unknown): void {
    if (token !== this.token) return; // superseded by a newer request: nothing to do
    const name = (err as { name?: string } | null)?.name;
    if (name === "AbortError") return; // a newer load replaced it
    this.active = false;
    if (name === "NotSupportedError" && this.loaded) this.failed.add(this.loaded);
    else this.blocked = true;
  }
}
