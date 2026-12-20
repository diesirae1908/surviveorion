// Thin client for the community server. All calls are same-origin `/api/...`
// (vite dev proxy or the production server serving dist/). Failures surface as
// thrown ApiError with a user-readable message.

import type { GameMode } from "./config";
import { apiBase, isAppBinary } from "./native";
import { loadDeviceId } from "./device";
import { keepGuestFlights, loadRunCount, syncDailyAttemptsFromServer, type EarlyFlights } from "./save";
import { setCreatorPreview, setRemoteFeatures } from "./flags";
import { setOrdersSession } from "./orders";
import type { ChallengeMintResponse, ChallengeResolveResponse, ChallengeStep } from "./challenge";

export const PAYWALL_SOURCES = [
  "calendar_unlock",
  "archive_day",
  "guest_activate",
  "wingmates",
  "lobby_upsell",
  "patrol_complete",
  "settings",
  "gameover",
] as const;
export type PaywallSource = (typeof PAYWALL_SOURCES)[number];

export const PAYWALL_STEPS = [
  "open",
  "plan_monthly",
  "plan_yearly",
  "auth_prompt",
  "checkout_redirect",
  "checkout_error",
  "dismiss",
] as const;
export type PaywallStep = (typeof PAYWALL_STEPS)[number];

export interface UserInfo {
  callsign: string;
  country: string;
}

/**
 * Platform a run was played on — each has its own leaderboards.
 * desktop = keyboard/mouse, touch = phone virtual stick, tilt = phone tilt.
 * (Inertia is a settings flavor, not a board.)
 */
export type BoardMode = "desktop" | "touch" | "tilt";

export interface LeaderboardEntry {
  userId: number;
  callsign: string;
  country: string;
  best: number;
  runs: number;
  bestTime: number;
  /** Pilot Ladder tier chip; absent for bots and while the `orders` switch is off. */
  ladder?: { tier: number };
}

export interface LeaderboardResponse {
  entries: LeaderboardEntry[];
  me: { rank: number; best: number } | null;
}

/** One row of the combined daily board — every device merged into one ranking. */
export interface DailyCombinedEntry extends LeaderboardEntry {
  /** Device the pilot's best run today was played on. */
  mode: BoardMode;
  /** Daily Patrol ghost score: not a real account. */
  virtual?: boolean;
}

export interface DailyCombinedResponse {
  date: string;
  entries: DailyCombinedEntry[];
  me: { rank: number; best: number; mode: BoardMode } | null;
}

export interface ArenaInfo {
  code: string;
  name: string;
  isOwner?: number;
  members?: number;
}

/** Pilot Ladder summary. `tier` indexes LADDER (0 = Ensign). */
export interface LadderInfo {
  tier: number;
  merit: number;
}

/** Orders fields of GET /api/me; all absent while the `orders` switch is off. */
export interface MeOrders {
  ladder: LadderInfo;
  cosmetics: { trail?: string | null };
  ordersToday: { date: string; done: string[] } | null;
}

export interface DailyTodayInfo {
  date: string;
  used: number;
  best: number;
  /** Scores stored for this account on `date`. Absent from older servers. */
  filed?: number;
}

export interface SubmitResult {
  best: number;
  worldRank: number | null;
  countryRank: number | null;
  /** False when a legacy-compat capped submission was accepted as unranked telemetry. */
  ranked?: boolean;
  /** Badge ids earned by this run (see src/badges.ts for display data). */
  newBadges?: string[];
  /** Pilot directly above on the world board (gap-to-goal messaging). */
  nextAbove?: { callsign: string; score: number } | null;
  /** Nearest wingmate above on the world board, if any. */
  nextWingmate?: { callsign: string; score: number } | null;
  /** Rank on today's Daily Patrol board (daily runs only). */
  dailyRank?: number | null;
  /** Scores this pilot now has on that patrol (daily runs only). */
  filed?: number;
  /** Daily Orders result, present only while the `orders` switch is on for the date. */
  orders?: { done: string[]; new: string[]; ladder: LadderInfo & { tierUp: boolean } };
}

/** Viewer's relationship with a pilot (null = viewing yourself / signed out). */
export type Friendship = "none" | "friends" | "outgoing" | "incoming" | null;

/** Public pilot profile (GET /api/players/:callsign). */
export interface PlayerProfile {
  callsign: string;
  country: string;
  joinedAt: number;
  best: Record<BoardMode, number>;
  rank: Record<BoardMode, number | null>;
  /** Pilot Ladder tier, present only while the `orders` switch is on. */
  ladder?: { tier: number };
  runs: number;
  totalKills: number;
  totalTime: number;
  bestTime: number;
  /** Single-run career bests (badge progress display). */
  bestKills: number;
  bestScore: number;
  bestMultiplier: number;
  history: Array<{ score: number; mode: BoardMode; createdAt: number }>;
  badges: Array<{ id: string; earnedAt: number }>;
  friendship: Friendship;
  /** Iron Rain bests/ranks — null until the pilot has flown Iron Rain. */
  ironRain: {
    best: Record<BoardMode, number>;
    rank: Record<BoardMode, number | null>;
  } | null;
}

export interface FriendInfo {
  callsign: string;
  country: string;
  best: number;
  lastRunAt: number | null;
}

export interface FriendRequest {
  callsign: string;
  country: string;
  createdAt: number;
}

export interface FriendsResponse {
  friends: FriendInfo[];
  incoming: FriendRequest[];
  outgoing: FriendRequest[];
}

export interface FriendActivityEntry {
  callsign: string;
  country: string;
  score: number;
  timeSurvived: number;
  kills: number;
  mode: BoardMode;
  createdAt: number;
}

/** One UTC day's confirmed result from GET /api/me/daily-history. */
export interface DailyHistoryEntry {
  date: string;
  best: number;
  bestTime: number;
  runs: number;
  rank: number | null;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    /** A conditional save refused for its count or a closed patrol: how many scores the pilot really has there. */
    readonly filed?: number,
    /** With `filed`: the server checked the place this run asked for, and no copy of it was stored. */
    readonly unfiled = false,
  ) {
    super(message);
  }

  /**
   * A score submit the server refused without storing anything. No reply, a 5xx and a 400 prove
   * nothing: the server also answers 400 when it fails after the score is stored. Nor does a 404 to
   * a conditional save: the network can repeat it, and a newer server may have stored the first copy.
   */
  refused(conditional: boolean): boolean {
    return [401, 403, 405, 409, 413, 422, 429].includes(this.status) || (this.status === 404 && !conditional);
  }
}

/**
 * A count no patrol reaches. A Daily sent with it is never stored: the server answers with the real
 * count. Guessing 0 instead could not tell an identical earlier run from a copy of this one.
 */
export const COUNT_UNKNOWN = Number.MAX_SAFE_INTEGER;

const TOKEN_KEY = "orion.session";
/**
 * Guest device secret: handed out by the server at guest creation and
 * required to reclaim that callsign later. Keeps guest accounts locked to
 * this device instead of being open honor-system handles.
 */
const GUEST_SECRET_KEY = "orion.guestSecret";

/** One sign-in on this page, in memory only. Compare by identity. A callsign can change hands. */
export interface SignIn {
  /** The account /api/me confirmed while this sign-in was current. A flight can still read it after the session has gone. */
  account?: { callsign: string; country: string; joinedAt: number; guest: boolean };
  /** The server refused the token before any account was confirmed, and nothing had replaced it: nobody was signed in. */
  refused?: boolean;
  /** Daily flights launched before anyone's name could go on them. They wait here and not on the day all tabs share. */
  early?: EarlyFlights;
  /** The account choice that made it (see Api.choice). None for a session found at startup or sent by the app. */
  choice?: object;
  /** Its choice was still the latest once its profile had been asked for, so the page went on with this pilot. */
  settled?: boolean;
  /** The startup repair of a guest's secret renewed this earlier sign-in: the same pilot, nobody's choice. */
  renews?: SignIn;
  /** The server has deleted its account. */
  deleted?: boolean;
}

/** Whether `then` is still who is signed in. The same callsign signed in again is another sign-in. */
export const sameSignIn = (now: SignIn, then: SignIn): boolean => now === then || now.renews === then;

export class Api {
  private token: string | null = localStorage.getItem(TOKEN_KEY);
  user: UserInfo | null = null;
  /** Replaced on sign-in and sign-out. */
  signIn: SignIn = {};
  /**
   * The latest account choice on this page: a sign-in, a guest save, a sign-out, a deletion or a session
   * from the app. Replaced when it is made, in memory only, compare by identity. A sign-in whose reply comes
   * after a newer choice is dropped, also when the newer one failed. What the page does by itself (startup,
   * refreshes, a refused token) is no choice, so `signIn` can change without it.
   */
  choice: object = {};
  /** The last choice sent from a login form, until its reply and its profile have come. */
  private entering: object | null = null;
  /** The sign-in whose token the server last refused: it is over, so the app clearing it is nobody's choice. */
  private rejected: SignIn | null = null;
  googleClientId = "";
  /** Incoming friend requests awaiting an answer (menu badge). */
  pendingFriends = 0;
  /** Account creation time (ms), null until a signed-in /api/me resolves.
   * Bounds how far back the patrol history calendar can honestly say
   * "missed" for this pilot (see src/dailyHistory.ts). */
  joinedAt: number | null = null;
  /** False for guest accounts until they set one from the profile screen. */
  hasPassword = true;
  /** True for passwordless/unlinked guest accounts (no password, Google, Apple, or Clerk). */
  isGuest = false;
  /** Lucas-only clip inbox + future-day rehearsal. Set from GET /api/me. */
  clipInbox = false;
  tier: "free" | "premium" | "admin" = "free";
  premiumActive = false;
  premiumSource: string | null = null;
  /** Server has Stripe keys + price ids (web checkout available). */
  stripeBilling = false;
  /** Signed-in pilot has a Stripe customer id (portal entry). */
  stripeCustomer = false;
  billingDisplay: {
    monthly: { plan: string; displayAmount: string; interval: string };
    yearly: { plan: string; displayAmount: string; interval: string };
  } | null = null;
  /** false once a request fails to reach the server at all. */
  online = true;

  /** The server rejected a held token (401). Set by the app shell to tell Swift; unset on the website. */
  onSessionRejected: (() => void) | null = null;

  get signedIn(): boolean {
    return !!this.token && !!this.user;
  }

  /** A session is held, also while its profile has not loaded (`signedIn` is still false then). */
  get holdsSession(): boolean {
    return !!this.token;
  }

  /** A session is held but /api/me has not confirmed its account, so nothing says how many attempts it has left. */
  get accountPending(): boolean {
    return !!this.token && this.joinedAt === null;
  }

  /** The latest choice is a login, new pilot or Google sign-in that is not over yet. Sending it again would only compete with it. */
  get choosing(): boolean {
    return this.entering === this.choice;
  }

  /** Another tab has signed in or out since: the device's session, and the day record all tabs share, are no longer this page's. */
  get sessionReplaced(): boolean {
    return localStorage.getItem(TOKEN_KEY) !== this.token;
  }

  /** Gold Patrol IAP or admin/CREW: Daily launch stays open after the free cap. */
  get goldPatrolUnlimited(): boolean {
    return this.premiumActive || this.tier === "premium" || this.tier === "admin";
  }

  /**
   * `optional`: a background request whose failure must not mark the server offline (that gates launch and score submission).
   * `whole`: a success whose body was cut off counts as a lost reply.
   */
  private async request<T>(method: string, path: string, body?: unknown, optional = false, whole = false): Promise<T> {
    const viewer = this.signIn;
    const headers: Record<string, string> = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (this.token) headers.Authorization = `Bearer ${this.token}`;

    let res: Response;
    try {
      res = await fetch(`${apiBase()}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      // Any reply proves the server can be reached, whoever is signed in by now (a sign-out replaces the
      // sign-in before its own reply). A failure says so only for the current sign-in.
      this.online = true;
    } catch {
      if (!optional && viewer === this.signIn) this.online = false;
      throw new ApiError("can't reach the community server", 0);
    }

    const data = await res.json().catch(() => {
      if (whole && res.ok) throw new ApiError("the reply was cut off", 0);
      return {};
    });
    if (res.status === 401 && this.token && viewer === this.signIn) {
      this.rejected = viewer;
      this.onSessionRejected?.();
    }
    if (!res.ok) {
      throw new ApiError(
        data.error ?? `request failed (${res.status})`,
        res.status,
        typeof data.code === "string" ? data.code : undefined,
        typeof data.filed === "number" ? data.filed : undefined,
        data.unfiled === true,
      );
    }
    return data as T;
  }

  /**
   * A new sign-in. A guest's early flights follow whoever signs in on this page, another session's do not.
   * A pilot overtaken by a newer choice before the page went on with them leaves the guest's to the next one.
   */
  private nextSignIn(): SignIn {
    const { early, choice, settled } = this.signIn;
    const overtaken = !!choice && !settled && !early?.day;
    if (early) delete early.confirmed; // proof for the sign-in that filed it, never for the next one
    return this.token && !overtaken ? {} : { early };
  }

  private setSession(token: string, user: UserInfo, choice?: object): void {
    this.signIn = { ...this.nextSignIn(), choice };
    this.token = token;
    this.user = user;
    this.joinedAt = null; // the previous account's, until /api/me answers for this one
    this.dailyToday = null;
    localStorage.setItem(TOKEN_KEY, token);
  }

  /**
   * /api/me refused a token that never named an account on this page. Nobody was signed in, so a
   * flight launched meanwhile is a guest's, unless another session has taken this one's place.
   */
  private dropRefused(signIn: SignIn, e: unknown): void {
    if (signIn !== this.signIn || !(e instanceof ApiError) || e.status !== 401) return;
    const replaced = this.sessionReplaced;
    const guest = !this.user && !replaced;
    if (guest) signIn.refused = true;
    this.signIn = guest ? { ...signIn } : {};
    this.token = null;
    if (!replaced) localStorage.removeItem(TOKEN_KEY);
    try {
      if (guest && signIn.early) keepGuestFlights(signIn.early);
    } catch {
      // private mode / storage unavailable
    }
  }

  /** Server-reported today's Daily attempts & best (cross-device sync from GET /api/me). */
  dailyToday: DailyTodayInfo | null = null;

  /** The last stored-score count the server gave, with its sign-in and patrol. Dropped when a save ends unclear. */
  private filed: { signIn: object; date: string; count: number } | null = null;

  private noteFiled(date: string | undefined, count: number | undefined): void {
    if (date && count !== undefined) this.filed = { signIn: this.signIn, date, count };
  }

  /** Scores this pilot is known to have on a patrol, or COUNT_UNKNOWN. */
  filedOn(date: string): number {
    return this.filed?.signIn === this.signIn && this.filed.date === date ? this.filed.count : COUNT_UNKNOWN;
  }

  /** Apply account fields after the caller checks that the sign-in is still current. */
  private applyMeFields(me: {
    joinedAt?: number;
    clipInbox?: boolean;
    tier?: "free" | "premium" | "admin";
    premiumActive?: boolean;
    premiumSource?: string | null;
    stripeCustomer?: boolean;
    stripeBilling?: boolean;
    creatorPreview?: unknown;
    ladder?: LadderInfo;
    cosmetics?: { trail?: string | null };
    ordersToday?: { date: string; done: string[] };
    dailyToday?: DailyTodayInfo;
  }): void {
    if (me.joinedAt !== undefined) this.joinedAt = me.joinedAt;
    if (this.user && this.joinedAt !== null) {
      const { callsign, country } = this.user;
      this.signIn.account = { callsign, country, joinedAt: this.joinedAt, guest: this.isGuest };
    }
    this.clipInbox = !!me.clipInbox;
    // Switch registry creator preview: only the allowlisted account ever gets one.
    try {
      setCreatorPreview(me.creatorPreview ?? null);
    } catch {
      // never break /api/me handling
    }
    this.tier = me.tier ?? (this.clipInbox ? "admin" : "free");
    this.premiumActive = !!me.premiumActive || this.clipInbox;
    this.premiumSource = me.premiumSource ?? null;
    this.stripeCustomer = !!me.stripeCustomer;
    if (me.stripeBilling !== undefined) this.stripeBilling = !!me.stripeBilling;
    if (me.dailyToday && typeof me.dailyToday.date === "string") {
      this.dailyToday = me.dailyToday;
      this.noteFiled(me.dailyToday.date, me.dailyToday.filed);
      try {
        syncDailyAttemptsFromServer(me.dailyToday, this.user?.callsign, me.joinedAt, !this.sessionReplaced, this.signIn.early);
      } catch {
        // private mode / storage unavailable
      }
    }
    this.setMeOrders(me.ladder
      ? { ladder: me.ladder, cosmetics: me.cosmetics ?? {}, ordersToday: me.ordersToday ?? null }
      : null);
  }

  /** Daily Orders / Pilot Ladder account fields; null signed out or while `orders` is off. */
  me: MeOrders | null = null;

  /** Fold a score response's orders block into the cached account fields. */
  private applyOrdersResult(o: SubmitResult["orders"], dailyDate?: string): void {
    if (!o || !this.me) return;
    const date = this.me.ordersToday?.date ?? dailyDate ?? null;
    this.setMeOrders({
      ...this.me,
      ladder: { tier: o.ladder.tier, merit: o.ladder.merit },
      ordersToday: date ? { date, done: o.done } : this.me.ordersToday,
    });
  }

  private setMeOrders(next: MeOrders | null): void {
    this.me = next;
    setOrdersSession(
      next
        ? { signedIn: true, date: next.ordersToday?.date ?? null, done: next.ordersToday?.done ?? [], tier: next.ladder.tier }
        : { signedIn: !!this.token && !!this.user },
    );
  }

  /** The startup load. Null before it begins, and once a check has stopped waiting for it. */
  private starting: Promise<void> | null = null;
  private confirming: { signIn: SignIn; done: Promise<boolean> } | null = null;

  init(): Promise<void> {
    return (this.starting = this.load());
  }

  /**
   * Make sure a held session's account is known: wait for the startup load, then ask /api/me once
   * if that did not confirm it. Calls made meanwhile share the answer. False when the account is
   * still not confirmed, at the latest after `limitMs`.
   */
  confirmAccount(limitMs = 8000): Promise<boolean> {
    if (!this.accountPending) return Promise.resolve(true);
    const signIn = this.signIn;
    if (this.confirming?.signIn === signIn) return this.confirming.done;
    let late = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async (): Promise<void> => {
      await this.starting;
      if (!late && signIn === this.signIn && this.accountPending) await this.refreshAccount();
    };
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        late = true;
        this.starting = null; // a startup request that hangs must not hold up the next check
        resolve();
      }, limitMs);
    });
    const done = Promise.race([ask(), limit]).then(() => {
      clearTimeout(timer);
      if (this.confirming?.signIn === signIn) this.confirming = null;
      return !this.accountPending;
    });
    this.confirming = { signIn, done };
    return done;
  }

  private async load(): Promise<void> {
    try {
      const cfg = await this.request<{
        googleClientId: string;
        billing?: {
          stripeCheckout: boolean;
          monthly: { plan: string; displayAmount: string; interval: string };
          yearly: { plan: string; displayAmount: string; interval: string };
        };
        features?: unknown;
      }>("GET", "/api/config");
      this.googleClientId = cfg.googleClientId;
      try {
        setRemoteFeatures(cfg.features);
      } catch {
        // bad features payload must never break boot
      }
      if (cfg.billing?.stripeCheckout) {
        this.stripeBilling = true;
        this.billingDisplay = {
          monthly: cfg.billing.monthly,
          yearly: cfg.billing.yearly,
        };
      }
    } catch {
      return; // server offline — community features hidden
    }
    if (this.token) {
      const signIn = this.signIn;
      try {
        const me = await this.request<{
          user: UserInfo;
          pendingFriends?: number;
          hasPassword?: boolean;
          guest?: boolean;
          joinedAt?: number;
          clipInbox?: boolean;
          tier?: "free" | "premium" | "admin";
          premiumActive?: boolean;
          premiumSource?: string | null;
          stripeCustomer?: boolean;
          stripeBilling?: boolean;
        }>("GET", "/api/me");
        if (signIn !== this.signIn) return;
        this.user = me.user;
        this.pendingFriends = me.pendingFriends ?? 0;
        this.hasPassword = me.hasPassword ?? true;
        this.isGuest = me.guest === true;
        this.joinedAt = me.joinedAt ?? null;
        this.applyMeFields(me);
        // only while the device's session is still this page's: another tab's sign-in, renewal or sign-out stands
        if (me.guest && !localStorage.getItem(GUEST_SECRET_KEY) && !this.sessionReplaced) {
          try {
            await this.guestSignup(me.user.callsign, me.user.country, "repair");
          } catch {
            // 409: already locked without this device's secret. Session still works.
          }
        }
      } catch (e) {
        this.dropRefused(signIn, e);
      }
    }
  }

  /**
   * Password, new pilot and Google. The choice is made here, before the first wait. The caller compares
   * `choice` and `signIn.choice` with it when this resolves: a newer choice may be waiting, or have won.
   */
  private async enter<T extends { token: string; user: UserInfo }>(path: string, body: unknown, hasPassword: boolean): Promise<T> {
    const choice = (this.choice = this.entering = {});
    try {
      const r = await this.request<T>("POST", path, body);
      if (choice !== this.choice) throw new ApiError("a newer sign-in took its place", 409, "PILOT_CHANGED");
      this.setSession(r.token, r.user, choice);
      this.hasPassword = hasPassword;
      this.isGuest = false;
      await this.profileFor(choice);
      return r;
    } finally {
      if (this.entering === choice) this.entering = null;
    }
  }

  /** Load what /api/me adds to the sign-in just made, and note whether its choice is still the latest. */
  private async profileFor(choice: object | undefined): Promise<void> {
    const signIn = this.signIn;
    await this.refreshClipInbox();
    if (choice === this.choice) signIn.settled = true;
  }

  async register(callsign: string, password: string, country: string): Promise<void> {
    await this.enter("/api/auth/register", { callsign, password, country }, true);
  }

  async login(callsign: string, password: string): Promise<void> {
    await this.enter("/api/auth/login", { callsign, password }, true);
  }

  /**
   * Game-over quick save: a callsign creates a real passwordless account,
   * device-locked via a secret the server hands out (kept in localStorage,
   * reclaiming the name later requires it). Returns true when the name
   * already existed as this device's guest pilot (scores merge into it).
   * A name owned by another device rejects with a 409. "repair" is the startup load
   * getting a missing secret for the guest already signed in: nobody's choice. It only
   * reopens that existing guest with its session, so a renamed or deleted one gets a refusal.
   * The reply can carry the only copy of the secret, so it is kept while a newer
   * sign-in is still waiting. The caller then gets PILOT_CHANGED and files nothing.
   * A repair that ends after the guest has signed out signs nobody in, but its secret is
   * the only way back into that account: it is kept unless the device holds another one.
   * Another tab changing the device's session or secret meanwhile is a newer choice too.
   */
  async guestSignup(callsign: string, country: string, mode: "save" | "reopen" | "repair" = "save"): Promise<boolean> {
    const repair = mode === "repair";
    const choice = repair ? undefined : (this.choice = {});
    const viewer = this.signIn;
    // what the device held when the repair left, for the reply to compare
    const sent = repair ? { session: localStorage.getItem(TOKEN_KEY), key: localStorage.getItem(GUEST_SECRET_KEY) } : null;
    const r = await this.request<{
      token: string;
      user: UserInfo;
      existing?: boolean;
      guestSecret?: string;
    }>("POST", "/api/auth/guest", repair ? { reopenCallsign: callsign, country } : {
      ...(mode === "reopen" ? { reopenCallsign: callsign } : { callsign }),
      country,
      guestSecret: localStorage.getItem(GUEST_SECRET_KEY) ?? undefined,
    });
    // a reopen replaces a session that was refused: the app ending that one meanwhile changes no pilot
    const ended = mode === "reopen" && choice === this.choice && !this.token;
    const moved = !!sent && (localStorage.getItem(TOKEN_KEY) !== sent.session || localStorage.getItem(GUEST_SECRET_KEY) !== sent.key);
    if ((viewer !== this.signIn && !ended) || moved) {
      if (sent && r.existing && r.guestSecret && !viewer.deleted && !sent.key && !localStorage.getItem(GUEST_SECRET_KEY)) {
        localStorage.setItem(GUEST_SECRET_KEY, r.guestSecret);
      }
      throw new ApiError("pilot changed while saving", 409, "PILOT_CHANGED");
    }
    // a repair or reopen never makes a guest: a reply for a new account is not this pilot's, so it is refused
    if (mode !== "save" && !r.existing) {
      throw new ApiError("could not reopen this guest pilot", 409);
    }
    this.setSession(r.token, r.user, choice);
    if (mode === "repair") this.signIn.renews = viewer;
    const guestSession = this.signIn;
    if (r.guestSecret) localStorage.setItem(GUEST_SECRET_KEY, r.guestSecret);
    this.hasPassword = false;
    this.isGuest = true;
    await this.profileFor(choice);
    if (guestSession !== this.signIn || (choice && choice !== this.choice)) {
      throw new ApiError("pilot changed while saving", 409, "PILOT_CHANGED");
    }
    return !!r.existing;
  }

  async googleSignIn(idToken: string, country: string): Promise<boolean> {
    // Google accounts sign in via Google, no password
    const r = await this.enter<{ token: string; user: UserInfo; isNew: boolean }>("/api/auth/google", { idToken, country }, false);
    return r.isNew;
  }

  /**
   * Signed out here at once. The request goes out first, with the old token, and its reply changes nothing.
   * A session another tab has stored since is not this page's to end.
   */
  async logout(): Promise<void> {
    this.choice = {};
    const told = this.request("POST", "/api/auth/logout");
    this.clearLocalSession(!this.sessionReplaced);
    await told.catch(() => {}); // best effort
  }

  /** `stored`: also end the session the device keeps for the next page. */
  private clearLocalSession(stored = true): void {
    // Closing native Settings without signing in keeps the current guest form valid.
    if (this.token || this.user) this.signIn = {};
    this.token = null;
    this.user = null;
    this.clipInbox = false;
    this.tier = "free";
    this.premiumActive = false;
    this.premiumSource = null;
    this.stripeCustomer = false;
    this.hasPassword = true;
    this.isGuest = false;
    this.joinedAt = null;
    this.pendingFriends = 0;
    this.dailyToday = null;
    this.setMeOrders(null);
    if (stored) localStorage.removeItem(TOKEN_KEY);
  }

  /**
   * In-app account deletion (App Store 5.1.1(v)). Wipes the server row
   * (scores, badges, friends cascade), then the local session and guest secret.
   * A pilot who signed in while the server worked keeps theirs.
   */
  async deleteAccount(): Promise<void> {
    const choice = (this.choice = {});
    const signIn = this.signIn;
    const secret = this.isGuest ? localStorage.getItem(GUEST_SECRET_KEY) : null;
    await this.request("DELETE", "/api/me");
    signIn.deleted = true;
    const replaced = this.sessionReplaced; // by another tab
    // with no newer choice the session is still this account's, also if the startup repair renewed it
    const own = choice === this.choice || signIn === this.signIn;
    if (own) this.clearLocalSession(!replaced);
    if ((own && !replaced) || (secret && localStorage.getItem(GUEST_SECRET_KEY) === secret)) {
      localStorage.removeItem(GUEST_SECRET_KEY);
    }
  }

  /** Re-fetch GET /api/me (after Stripe checkout return, etc.). */
  async refreshAccount(): Promise<void> {
    if (!this.token) return;
    const signIn = this.signIn;
    try {
      const me = await this.request<{
        user: UserInfo;
        pendingFriends?: number;
        hasPassword?: boolean;
        guest?: boolean;
        joinedAt?: number;
        clipInbox?: boolean;
        tier?: "free" | "premium" | "admin";
        premiumActive?: boolean;
        premiumSource?: string | null;
        stripeCustomer?: boolean;
        stripeBilling?: boolean;
      }>("GET", "/api/me");
      if (signIn !== this.signIn) return;
      this.user = me.user;
      this.pendingFriends = me.pendingFriends ?? 0;
      this.hasPassword = me.hasPassword ?? true;
      this.isGuest = me.guest === true;
      this.joinedAt = me.joinedAt ?? null;
      this.applyMeFields(me);
    } catch (e) {
      // a confirmed account keeps its session; one never confirmed is dropped, as at startup
      if (!this.user) this.dropRefused(signIn, e);
    }
  }

  /**
   * App shell: native wrote a new session (sign in or out) straight into localStorage and sent
   * `orion-native-session`. Re-read it and refresh the account; no token means signed out.
   */
  async adoptStoredSession(): Promise<void> {
    const stored = localStorage.getItem(TOKEN_KEY);
    if (!stored) {
      // Settings closed by a guest ends nothing, and a refused session had ended already
      if ((this.token || this.user) && this.rejected !== this.signIn) this.choice = {};
      this.clearLocalSession();
      return;
    }
    if (stored !== this.token) {
      this.choice = {};
      this.signIn = this.nextSignIn();
      this.token = stored;
      this.user = null;
      this.joinedAt = null;
      this.dailyToday = null;
    }
    await this.refreshAccount();
  }

  async refreshClipInbox(): Promise<void> {
    if (!this.token) {
      this.clipInbox = false;
      setCreatorPreview(null);
      this.tier = "free";
      this.premiumActive = false;
      this.premiumSource = null;
      this.stripeCustomer = false;
      this.setMeOrders(null);
      return;
    }
    const signIn = this.signIn;
    try {
      const me = await this.request<{
        joinedAt?: number;
        clipInbox?: boolean;
        tier?: "free" | "premium" | "admin";
        premiumActive?: boolean;
        premiumSource?: string | null;
        stripeCustomer?: boolean;
        stripeBilling?: boolean;
      }>("GET", "/api/me");
      if (signIn === this.signIn) this.applyMeFields(me);
    } catch {
      if (signIn === this.signIn) this.clipInbox = false;
    }
  }

  async startStripeCheckout(plan: "monthly" | "yearly"): Promise<string> {
    // App Store 3.1.1: no Stripe checkout is ever minted inside the app binary.
    if (isAppBinary()) throw new ApiError("Not available in the app", 403);
    const r = await this.request<{ url: string }>("POST", "/api/billing/checkout", { price: plan });
    return r.url;
  }

  async openStripePortal(): Promise<string> {
    // The app manages billing through the native Manage Gold screen, never a web portal link.
    if (isAppBinary()) throw new ApiError("Not available in the app", 403);
    const r = await this.request<{ url: string }>("POST", "/api/billing/portal");
    return r.url;
  }

  async syncStripeBilling(): Promise<void> {
    const viewer = this.signIn;
    const r = await this.request<{
      tier?: "free" | "premium" | "admin";
      premiumActive?: boolean;
      premiumUntil?: number | null;
      stripeCustomer?: boolean;
    }>("POST", "/api/billing/sync", {});
    if (viewer !== this.signIn) return;
    this.applyMeFields({
      tier: r.tier,
      premiumActive: r.premiumActive,
      stripeCustomer: r.stripeCustomer,
    });
  }

  async uploadClipInbox(video: Blob, sidecar: object, basename: string, ext: string): Promise<void> {
    const fd = new FormData();
    fd.append("basename", basename);
    fd.append(
      "sidecar",
      new Blob([JSON.stringify(sidecar)], { type: "application/json" }),
      `${basename}.json`,
    );
    fd.append("video", video, `${basename}.${ext}`);
    const headers: Record<string, string> = {};
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    let res: Response;
    try {
      res = await fetch(`${apiBase()}/api/clip-inbox`, { method: "POST", headers, body: fd });
      this.online = true;
    } catch {
      this.online = false;
      throw new ApiError("can't reach the community server", 0);
    }
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new ApiError(data.error ?? `request failed (${res.status})`, res.status);
  }

  async updateProfile(patch: {
    callsign?: string;
    country?: string;
    /** Guest-account upgrade — only accepted while no password is set. */
    password?: string;
    /** Equip a ladder-unlocked trail (`trail: null` = default). */
    cosmetics?: { trail: string | null };
  }): Promise<void> {
    const viewer = this.signIn;
    const r = await this.request<{ user: UserInfo; cosmetics?: { trail?: string | null } }>("PATCH", "/api/me", patch);
    if (!sameSignIn(this.signIn, viewer)) return;
    this.user = r.user;
    if (r.cosmetics && this.me) this.me = { ...this.me, cosmetics: r.cosmetics };
    if (patch.password !== undefined) {
      this.hasPassword = true;
      this.isGuest = false;
    }
  }

  /**
   * Request a server-signed run token asynchronously at run launch. Never
   * throws and never blocks launch; returns null offline or when unconfigured.
   */
  async requestRunToken(deviceHash?: string | null, liveDaily?: string): Promise<string | null> {
    if (!this.online) return null;
    try {
      const raw = deviceHash ?? loadDeviceId();
      const body =
        raw && /^[0-9a-f]{16}$/i.test(raw)
          ? { deviceHash: raw }
          : raw
            ? { deviceId: raw }
            : {};
      // Fetch directly so a transient launch-time network blip never flips
      // `this.online = false` and silently drops the finished score submit.
      const res = await fetch(`${apiBase()}/api/run-token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // liveDaily: this launch is today's ranked Daily (never an archive pick). The
        // server signs it only when it agrees on the date (see daily.lateFinish).
        body: JSON.stringify(liveDaily ? { ...body, liveDaily } : body),
      });
      if (!res.ok) return null;
      const r = (await res.json().catch(() => ({}))) as { token?: unknown };
      return typeof r.token === "string" && r.token.length > 0 ? r.token : null;
    } catch {
      return null;
    }
  }

  /**
   * With `filedBefore` the server files the Daily only if the pilot still has that many scores on
   * its patrol, else 409 DAILY_COUNT_CHANGED with nothing stored. COUNT_UNKNOWN
   * only asks for that number. An older server answers 404: never send a Daily without
   * `filedBefore` instead, it could count twice.
   */
  submitScore(run: {
    score: number;
    timeSurvived: number;
    kills: number;
    maxMultiplier: number;
    mode: BoardMode;
    /** Which board the run files on (classic / ironrain). */
    gameMode: GameMode;
    platform: string;
    /** true for Daily Patrol runs (server files on `dailyDate` or today). */
    daily?: boolean;
    /** Patrol date the run was flown on (server gates: premium for past, admin for future). */
    dailyDate?: string;
    /** Launched as that day's ranked Daily, not picked from the archive. Never grants anything by itself. */
    liveLaunch?: boolean;
    /** Switch set the run was flown under ("base" or overdrive@id#hash). */
    ruleset?: string;
    /** Mutator ids this bundle flew ("a" or "a,b"). Reporting only; older servers ignore it. */
    mutator?: string;
    odHot?: number;
    odFires?: number;
    /** Run-side counters the server may use to credit Daily Orders (WS-O1). Ignored by older servers. */
    orderStats?: { grazes: number };
    /** Server-signed run token requested asynchronously on run launch. */
    runToken?: string;
    /** scores.safeRetry: random id of this flight, only when it has no run token. */
    retryKey?: string;
  }, filedBefore?: number): Promise<SubmitResult> {
    const viewer = this.signIn;
    return this.request<SubmitResult>("POST", filedBefore === undefined ? "/api/scores" : "/api/scores/conditional", {
      ...run,
      filedBefore,
      fairnessAware: true,
      deviceId: loadDeviceId(),
      // 0-based index of the run just finished. onGameOver bumps the count first.
      runIndex: Math.max(0, loadRunCount() - 1),
    }, false, true).then((r) => {
      if (viewer === this.signIn) {
        this.applyOrdersResult(r.orders, run.dailyDate);
        this.noteFiled(run.dailyDate, r.filed);
      }
      return r;
    }, (e) => {
      // For the next launch: a refusal can carry the real count, an unclear end leaves it in doubt.
      if (viewer === this.signIn && run.dailyDate) {
        if (e instanceof ApiError && e.refused(filedBefore !== undefined)) this.noteFiled(run.dailyDate, e.filed);
        else this.filed = null;
      }
      throw e;
    });
  }

  /** Anonymous run telemetry (analytics only — signed-in runs go via submitScore). */
  logRun(run: {
    score: number;
    timeSurvived: number;
    kills: number;
    maxMultiplier: number;
    mode: BoardMode;
    gameMode: GameMode;
    platform: string;
    daily?: boolean;
    /** False for unranked practice replays after the daily cap. */
    ranked?: boolean;
    ruleset?: string;
    /** Mutator ids this bundle flew ("a" or "a,b"). Reporting only; older servers ignore it. */
    mutator?: string;
    odHot?: number;
    odFires?: number;
    /** Run-side counters the server may use to credit Daily Orders (WS-O1). Ignored by older servers. */
    orderStats?: { grazes: number };
  }): Promise<{ ok: boolean }> {
    return this.request("POST", "/api/runs", {
      ...run,
      deviceId: loadDeviceId(),
      runIndex: Math.max(0, loadRunCount() - 1),
    });
  }

  playerProfile(callsign: string): Promise<PlayerProfile> {
    return this.request("GET", `/api/players/${encodeURIComponent(callsign)}`);
  }

  worldLeaderboard(
    country?: string,
    mode: BoardMode = "desktop",
    gameMode: GameMode = "classic",
  ): Promise<LeaderboardResponse> {
    const q = new URLSearchParams({ mode, gameMode });
    if (country) q.set("country", country);
    return this.request<LeaderboardResponse>("GET", `/api/leaderboard/world?${q}`);
  }

  /** One pilot's own completed-run record for a bounded date range (the
   * patrol history calendar, a month at a time). Signed-in only. */
  dailyHistory(from: string, to: string): Promise<{ entries: DailyHistoryEntry[] }> {
    return this.request("GET", `/api/me/daily-history?from=${from}&to=${to}`);
  }

  /** Today's Daily Patrol board (shared-seed runs, resets at midnight PT). */
  dailyLeaderboard(mode: BoardMode = "desktop"): Promise<LeaderboardResponse & { date: string }> {
    return this.request("GET", `/api/leaderboard/daily?mode=${mode}`);
  }

  /**
   * Combined daily board: every device merged into one ranking (the
   * daily-only lobby's inline leaderboard).
   */
  dailyLeaderboardCombined(limit = 50, optional = false): Promise<DailyCombinedResponse> {
    return this.request("GET", `/api/leaderboard/daily?mode=all&limit=${limit}`, undefined, optional);
  }

  createArena(name: string): Promise<{ arena: ArenaInfo }> {
    return this.request("POST", "/api/arenas", { name });
  }

  joinArena(code: string): Promise<{ arena: ArenaInfo }> {
    return this.request("POST", "/api/arenas/join", { code });
  }

  myArenas(): Promise<{ arenas: ArenaInfo[] }> {
    return this.request("GET", "/api/arenas");
  }

  arenaLeaderboard(
    code: string,
    mode: BoardMode = "desktop",
    gameMode: GameMode = "classic",
  ): Promise<LeaderboardResponse & { arena: ArenaInfo }> {
    return this.request("GET", `/api/arenas/${code}/leaderboard?mode=${mode}&gameMode=${gameMode}`);
  }

  // --- friends ---

  myFriends(): Promise<FriendsResponse> {
    return this.request("GET", "/api/friends");
  }

  requestFriend(callsign: string): Promise<{ status: "pending" | "accepted" }> {
    return this.request("POST", "/api/friends/request", { callsign });
  }

  async acceptFriend(callsign: string): Promise<void> {
    await this.request("POST", "/api/friends/accept", { callsign });
    this.pendingFriends = Math.max(0, this.pendingFriends - 1);
  }

  /** Decline an incoming request, cancel an outgoing one, or unfriend. */
  async removeFriend(callsign: string): Promise<void> {
    await this.request("POST", "/api/friends/remove", { callsign });
  }

  friendsLeaderboard(
    mode: BoardMode = "desktop",
    gameMode: GameMode = "classic",
  ): Promise<LeaderboardResponse> {
    return this.request("GET", `/api/friends/leaderboard?mode=${mode}&gameMode=${gameMode}`);
  }

  friendActivity(): Promise<{ activity: FriendActivityEntry[] }> {
    return this.request("GET", "/api/friends/activity");
  }

  /**
   * Anonymous visit beacon: one per browser session, fired at boot. Powers
   * the private Traffic section on /admin — first-party, cookie-less, and
   * fire-and-forget (never blocks or breaks the game).
   */
  logVisit(path: "daily" | "fullgame", country: string): void {
    try {
      if (sessionStorage.getItem("orion.visitLogged")) return;
      sessionStorage.setItem("orion.visitLogged", "1");
    } catch {
      // storage blocked (private mode) — still log the visit, just undeduped
    }
    void this.request("POST", "/api/visit", {
      path,
      country,
      ref: document.referrer,
      platform: "ontouchstart" in window ? "touch" : "desktop",
      deviceId: loadDeviceId(),
      runIndex: loadRunCount(),
    }).catch(() => {});
  }

  /**
   * Web Gold Patrol paywall funnel. Fire-and-forget; never blocks the UI.
   * Native / Capacitor callers must skip this (see main.ts).
   */
  logPaywallEvent(source: PaywallSource, step: PaywallStep): void {
    void this.request("POST", "/api/paywall", {
      source,
      step,
      deviceId: loadDeviceId(),
    }).catch(() => {});
  }

  /** Challenge links. Resolve a friend's code (anonymous read; 404 means unknown or no score). */
  resolveChallenge(code: string): Promise<ChallengeResolveResponse> {
    return this.request("GET", `/api/challenge/${encodeURIComponent(code)}`, undefined, true);
  }

  /** Mint (or fetch) the signed-in pilot's link for today. 409 when no daily score yet. */
  mintChallenge(): Promise<ChallengeMintResponse> {
    return this.request("POST", "/api/challenge", {}, true);
  }

  /** Challenge funnel counter. Fire-and-forget; never throws, never blocks the UI. */
  challengeEvent(code: string, step: ChallengeStep): void {
    try {
      void this.request("POST", `/api/challenge/${encodeURIComponent(code)}/event`, { step }, true).catch(() => {});
    } catch {
      /* vanity counter */
    }
  }

  /** Player feedback; email is optional (follow-ups / rewards). */
  sendFeedback(message: string, email: string): Promise<{ ok: boolean }> {
    // device context helps reproduce bugs without asking the player
    const context =
      `${navigator.userAgent} | ${window.screen.width}x${window.screen.height}` +
      ` | touch:${"ontouchstart" in window}`;
    return this.request("POST", "/api/feedback", { message, email, context });
  }
}
