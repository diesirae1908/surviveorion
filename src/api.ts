// Thin client for the community server. All calls are same-origin `/api/...`
// (vite dev proxy or the production server serving dist/). Failures surface as
// thrown ApiError with a user-readable message.

import type { GameMode } from "./config";
import { apiBase, isAppBinary } from "./native";
import { loadDeviceId } from "./device";
import { loadRunCount, syncDailyAttemptsFromServer } from "./save";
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
  /** Daily filings: the patrol date it was filed on, with that day's count and best. Older servers leave it out. */
  daily?: DailyTodayInfo;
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
    /** How the day stands, when the Daily limit refused a score. Older servers leave it out. */
    readonly daily?: DailyTodayInfo,
  ) {
    super(message);
  }
}

/** A reply's `daily` facts, or undefined when they are absent or not usable as a whole. */
function readDaily(v: unknown): DailyTodayInfo | undefined {
  if (!v || typeof v !== "object") return undefined;
  const { date, used, best } = v as Partial<Record<keyof DailyTodayInfo, unknown>>;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
  // every reply that carries them counts at least one filing
  if (!Number.isInteger(used) || (used as number) < 1) return undefined;
  if (typeof best !== "number" || !Number.isFinite(best) || best < 0) return undefined;
  return { date, used: used as number, best: Math.floor(best) };
}

const TOKEN_KEY = "orion.session";
/**
 * Guest device secret: handed out by the server at guest creation and
 * required to reclaim that callsign later. Keeps guest accounts locked to
 * this device instead of being open honor-system handles.
 */
const GUEST_SECRET_KEY = "orion.guestSecret";

/**
 * Take `value` off the device if it is still the one stored. What cannot be read or removed stays:
 * false then, as it may still be there.
 */
function dropStored(name: string, value: string | null): boolean {
  if (!value) return true;
  try {
    if (localStorage.getItem(name) === value) localStorage.removeItem(name);
    return true;
  } catch {
    return false; // storage unavailable: never erased unchecked
  }
}

/** Codes this client puts on an ApiError itself; the server never sends them. */
export const UNSENT = "CLIENT_UNSENT";
export const UNREADABLE = "CLIENT_UNREADABLE";
export const SUPERSEDED = "CLIENT_SUPERSEDED";

/**
 * What a failed score request proves.
 * - retry: it was definitely not stored and may be sent again for the same pilot
 *   (the per-minute limit, or a request that never left the device).
 * - refused: the server read it and said no, sending it again cannot help.
 * - unsure: it may have been stored (no reply, cut reply, 5xx, spent run token).
 */
export function scoreFailure(e: unknown): "retry" | "refused" | "unsure" {
  if (!(e instanceof ApiError)) return "unsure";
  if (e.code === UNSENT) return "retry";
  if (isDailyCap(e)) return "refused";
  if (e.status < 400 || e.status >= 500 || e.status === 408) return "unsure";
  // request() builds this text when the body carried no reason, so a proxy may have answered
  if (e.message === `request failed (${e.status})`) return "unsure";
  // the Daily cap is also a 429: only this exact reason is temporary
  if (e.status === 429 && e.message === "too many submissions") return "retry";
  if (e.message === "run token already used") return "unsure";
  return "refused";
}

/** The server's words for a Daily filed past the day's ranked attempts. */
export const DAILY_CAP_REASON = "daily attempt limit reached, next patrol at midnight Pacific";

/**
 * The day's ranked attempts were already filed. Other limits are a 429 too, so only the server's
 * code says it, or the exact sentence of a server from before that code.
 */
export function isDailyCap(e: ApiError): boolean {
  return e.status === 429 && (e.code === "DAILY_LIMIT" || e.message === DAILY_CAP_REASON);
}

export class Api {
  private token: string | null = localStorage.getItem(TOKEN_KEY);
  /** Sign-ins and sign-outs on this page. A callsign cannot tell two of them apart. Never stored. */
  private sessions = 0;
  user: UserInfo | null = null;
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

  /** A session is held, even while /api/me has not named its pilot yet. */
  get hasSession(): boolean {
    return !!this.token;
  }

  /** Number of the sign-in held now: a reply to a request from another one may not write here. */
  get session(): number {
    return this.sessions;
  }

  /**
   * The token of the account deleted here, when storage failed to give it up. Until the next
   * sign-in on this page, finding it stored means nobody is signed in. Never stored.
   */
  private deadToken: string | null = null;

  /** False once another tab signed this device in as someone else (or out). */
  get ownsDevice(): boolean {
    const stored = localStorage.getItem(TOKEN_KEY);
    return stored === this.token || (!this.token && !!stored && stored === this.deadToken);
  }

  /** The sign-in whose GET /api/me was applied last, and those reads still out. Never stored. */
  private profiled: number | null = null;
  private readonly profileReads = new Set<{ session: number }>();

  /** The tier and crew fields are this sign-in's own. Until then they can be an earlier pilot's. */
  get profileReady(): boolean {
    return this.profiled === this.sessions;
  }

  /** A GET /api/me for the sign-in held now is still out. */
  get profileLoading(): boolean {
    for (const read of this.profileReads) if (read.session === this.sessions) return true;
    return false;
  }

  /** GET /api/me, counted as out until it settles, whoever is signed in by then. */
  private async readProfile<T>(): Promise<T> {
    const read = { session: this.session };
    this.profileReads.add(read);
    try {
      return await this.request<T>("GET", "/api/me");
    } finally {
      this.profileReads.delete(read);
    }
  }

  /** Apply a GET /api/me the caller checked is for this sign-in. A reply cut short names no pilot and proves nothing. */
  private applyProfile(me: Parameters<Api["applyMeFields"]>[0] & { user?: UserInfo }): void {
    this.applyMeFields(me);
    if (me.user) this.profiled = this.session;
  }

  /** Sessions whose account was deleted here: a late repair of that guest never brings its key back. Never stored. */
  private readonly deletedSessions = new Set<number>();
  /** Deletions still out, with the sign-in and guest key each one ends. Gone with the reply, never stored. */
  private readonly deletions = new Set<{ session: number; token: string | null; key: string | null }>();

  /** Gold Patrol IAP or admin/CREW: Daily launch stays open after the free cap. */
  get goldPatrolUnlimited(): boolean {
    return this.premiumActive || this.tier === "premium" || this.tier === "admin";
  }

  /**
   * `optional`: a background read. Its failure must not mark the server offline, which gates score
   * filing. Nor may the failure of a request from an earlier sign-in. Any reply proves it reachable.
   */
  private async request<T>(method: string, path: string, body?: unknown, optional = false): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (this.token) headers.Authorization = `Bearer ${this.token}`;

    const session = this.session;
    let res: Response;
    try {
      res = await fetch(`${apiBase()}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      this.online = true;
    } catch {
      if (!optional && this.session === session) this.online = false;
      throw new ApiError("can't reach the community server", 0);
    }

    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && this.token && this.session === session) this.onSessionRejected?.();
    if (!res.ok) {
      throw new ApiError(
        data.error ?? `request failed (${res.status})`,
        res.status,
        typeof data.code === "string" ? data.code : undefined,
        readDaily(data.daily),
      );
    }
    return data as T;
  }

  private setSession(token: string, user: UserInfo): void {
    this.deadToken = null;
    this.sessions += 1;
    this.token = token;
    this.user = user;
    localStorage.setItem(TOKEN_KEY, token);
  }

  /** Server-reported today's Daily attempts & best (cross-device sync from GET /api/me). */
  dailyToday: DailyTodayInfo | null = null;

  /** Load server config + restore the saved session if still valid. */
  private applyMeFields(me: {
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
      try {
        // the local day belongs to whoever this device is signed in as now
        if (this.ownsDevice) syncDailyAttemptsFromServer(me.dailyToday, this.user?.callsign, this.session);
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

  async init(): Promise<void> {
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
      const session = this.session;
      try {
        const me = await this.readProfile<{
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
        }>();
        if (this.session !== session) return; // someone signed in meanwhile: not their profile
        this.user = me.user;
        this.pendingFriends = me.pendingFriends ?? 0;
        this.hasPassword = me.hasPassword ?? true;
        this.isGuest = me.guest === true;
        this.joinedAt = me.joinedAt ?? null;
        this.applyProfile(me);
        // another tab may have signed in or out while the profile loaded: its choice stays
        if (me.guest && this.ownsDevice && !localStorage.getItem(GUEST_SECRET_KEY)) {
          try {
            await this.guestSignup(me.user.callsign, me.user.country, undefined, true);
          } catch {
            // 409: locked without this device's secret, renamed or gone. 400: a server from before
            // repairCallsign. Nothing was made or signed out, the next startup asks again.
          }
        }
      } catch (e) {
        if (e instanceof ApiError && e.status === 401 && this.session === session) {
          const stored = this.ownsDevice; // another tab may have signed in meanwhile: its token stays
          this.sessions += 1;
          this.token = null;
          if (stored) localStorage.removeItem(TOKEN_KEY);
        }
      }
    }
  }

  /**
   * Resolves with the sign-in it made (`session`), as do `login` and `googleSignIn`. Another one
   * can replace it while its profile loads: callers with a next step compare it first.
   */
  async register(callsign: string, password: string, country: string): Promise<number> {
    const r = await this.request<{ token: string; user: UserInfo }>("POST", "/api/auth/register", {
      callsign,
      password,
      country,
    });
    this.setSession(r.token, r.user);
    const session = this.session;
    this.hasPassword = true;
    this.isGuest = false;
    await this.refreshClipInbox();
    return session;
  }

  async login(callsign: string, password: string): Promise<number> {
    const r = await this.request<{ token: string; user: UserInfo }>("POST", "/api/auth/login", {
      callsign,
      password,
    });
    this.setSession(r.token, r.user);
    const session = this.session;
    this.hasPassword = true;
    this.isGuest = false;
    await this.refreshClipInbox();
    return session;
  }

  /**
   * Game-over quick save: a callsign creates a real passwordless account,
   * device-locked via a secret the server hands out (kept in localStorage,
   * reclaiming the name later requires it). `existing` is true when the name
   * already existed as this device's guest pilot (scores merge into it).
   * A name owned by another device rejects with a 409.
   *
   * Nothing is stored until the reply is checked: a cut reply rejects as
   * UNREADABLE, and one that lands after the session changed (here or in
   * another tab) or after `stillWanted` turned false rejects as SUPERSEDED.
   *
   * `repair`: startup asking for the first key of the guest signed in here, nobody's press. It
   * names the guest in a field of its own, which the server never takes for a signup.
   */
  async guestSignup(
    callsign: string,
    country: string,
    stillWanted: () => boolean = () => true,
    repair = false,
  ): Promise<{ existing: boolean; pilot: UserInfo }> {
    const token = this.token;
    const deviceToken = localStorage.getItem(TOKEN_KEY);
    const deviceKey = localStorage.getItem(GUEST_SECRET_KEY);
    const session = this.session;
    const reply = await this.request<{
      token?: unknown;
      user?: { callsign?: unknown; country?: unknown } | null;
      existing?: boolean;
      guestSecret?: unknown;
    }>("POST", "/api/auth/guest", repair
      ? { repairCallsign: callsign }
      : { callsign, country, guestSecret: deviceKey ?? undefined });
    const r = reply ?? {};
    const existing = r.existing === true;
    const key = typeof r.guestSecret === "string" && r.guestSecret ? r.guestSecret : null;
    const name = r.user?.callsign;
    // a returning guest keeps the key it already has; a new one is unrecoverable without its key
    if (typeof r.token !== "string" || !r.token || typeof name !== "string" || !name.trim() || (!existing && !key)) {
      throw new ApiError("couldn't save, try again", 0, UNREADABLE);
    }
    // an existing guest gets a first key only with a session of their own: this reply is for the
    // account that asked, so a deletion of it still out ends what the reply brings here too
    const ending = token && existing && key ? [...this.deletions].filter((d) => d.session === session) : [];
    for (const d of ending) d.key = key;
    const keyNow = localStorage.getItem(GUEST_SECRET_KEY);
    if (
      this.token !== token ||
      localStorage.getItem(TOKEN_KEY) !== deviceToken ||
      keyNow !== deviceKey ||
      !stillWanted()
    ) {
      // the server hands a key out once, to a new guest or to an older one that had none:
      // keep it, never over another key and never an older guest's whose own account was deleted
      if (key && deviceKey === null && keyNow === null && !(existing && this.deletedSessions.has(session))) {
        localStorage.setItem(GUEST_SECRET_KEY, key);
      }
      throw new ApiError("couldn't save, try again", 0, SUPERSEDED);
    }
    const pilot: UserInfo = { callsign: name, country: typeof r.user?.country === "string" ? r.user.country : "" };
    this.setSession(r.token, pilot);
    for (const d of ending) {
      d.session = this.session;
      d.token = r.token;
    }
    if (key) localStorage.setItem(GUEST_SECRET_KEY, key);
    this.hasPassword = false;
    this.isGuest = true;
    await this.refreshClipInbox();
    return { existing, pilot };
  }

  async googleSignIn(idToken: string, country: string): Promise<{ session: number; isNew: boolean }> {
    const r = await this.request<{ token: string; user: UserInfo; isNew: boolean }>(
      "POST",
      "/api/auth/google",
      { idToken, country },
    );
    this.setSession(r.token, r.user);
    const session = this.session;
    this.hasPassword = false; // Google accounts sign in via Google, no password
    this.isGuest = false;
    await this.refreshClipInbox();
    return { session, isNew: r.isNew };
  }

  /**
   * Signed out here at once, whatever the server answers: the reply has no follow-up, so it
   * cannot end a sign-in made while it was out. Another tab's newer sign-in stays stored.
   */
  async logout(): Promise<void> {
    const sent = this.request("POST", "/api/auth/logout", undefined, true); // leaves with this token
    this.clearLocalSession(this.ownsDevice);
    try {
      await sent;
    } catch {
      // best effort: the server may keep the old session
    }
  }

  /** `stored`: also drop the device's token, which can be another tab's. */
  private clearLocalSession(stored = true): void {
    this.sessions += 1;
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
    // Last: the page updates on it, and must find nobody signed in. The next screen is the caller's.
    try {
      setCreatorPreview(null, "sign-out");
    } catch {
      // a failed update never breaks a sign-out
    }
  }

  /**
   * In-app account deletion (App Store 5.1.1(v)). Wipes the server row
   * (scores, badges, friends cascade) and, once it answers, the session that
   * asked: here only if still held, on the device only if still its token.
   * A guest's key goes too, if this page owned the device when it asked and
   * the same key is still stored. Any other key stays: it can be an earlier
   * guest's only way back. If that guest's first key arrived while this was
   * out, the sign-in and key that came with it are the ones that go (see
   * guestSignup). True if this ended the page's session.
   */
  async deleteAccount(): Promise<boolean> {
    const asked = this.session;
    const deletion = {
      session: asked,
      token: this.token,
      key: this.isGuest && this.ownsDevice ? localStorage.getItem(GUEST_SECRET_KEY) : null,
    };
    this.deletions.add(deletion);
    try {
      await this.request("DELETE", "/api/me");
    } finally {
      this.deletions.delete(deletion);
    }
    this.deletedSessions.add(asked);
    const { session, token, key } = deletion;
    const ended = this.session === session;
    // each on its own: storage that fails on one keeps neither the other nor the page signed in
    const dropped = dropStored(TOKEN_KEY, token);
    dropStored(GUEST_SECRET_KEY, key);
    if (ended) {
      if (!dropped) this.deadToken = token; // the guest left here still flies on this device's day
      this.clearLocalSession(false);
    }
    return ended;
  }

  /** Re-fetch GET /api/me (after Stripe checkout return, etc.). */
  async refreshAccount(): Promise<void> {
    if (!this.token) return;
    const session = this.session;
    try {
      const me = await this.readProfile<{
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
      }>();
      if (this.session !== session) return; // another pilot signed in meanwhile: not their profile
      this.user = me.user;
      this.pendingFriends = me.pendingFriends ?? 0;
      this.hasPassword = me.hasPassword ?? true;
      this.isGuest = me.guest === true;
      this.joinedAt = me.joinedAt ?? null;
      this.applyProfile(me);
    } catch {
      /* keep prior session */
    }
  }

  /**
   * App shell: native wrote a new session (sign in or out) straight into localStorage and sent
   * `orion-native-session`. Re-read it and refresh the account; no token means signed out.
   */
  async adoptStoredSession(): Promise<void> {
    this.deadToken = null;
    const stored = localStorage.getItem(TOKEN_KEY);
    if (!stored) {
      this.clearLocalSession();
      return;
    }
    if (stored !== this.token) {
      this.sessions += 1;
      this.token = stored;
      this.user = null;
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
    const session = this.session;
    try {
      const me = await this.readProfile<{
        user?: UserInfo;
        clipInbox?: boolean;
        tier?: "free" | "premium" | "admin";
        premiumActive?: boolean;
        premiumSource?: string | null;
        stripeCustomer?: boolean;
        stripeBilling?: boolean;
      }>();
      if (this.session !== session) return; // another pilot signed in meanwhile: not their profile
      this.applyProfile(me);
    } catch {
      if (this.session === session) this.clipInbox = false;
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
    const r = await this.request<{
      tier?: "free" | "premium" | "admin";
      premiumActive?: boolean;
      premiumUntil?: number | null;
      stripeCustomer?: boolean;
    }>("POST", "/api/billing/sync", {});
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

  /** Resolves without writing here if the session changed meanwhile: callers with a next step check it too. */
  async updateProfile(patch: {
    callsign?: string;
    country?: string;
    /** Guest-account upgrade — only accepted while no password is set. */
    password?: string;
    /** Equip a ladder-unlocked trail (`trail: null` = default). */
    cosmetics?: { trail: string | null };
  }): Promise<void> {
    const session = this.session;
    const r = await this.request<{ user: UserInfo; cosmetics?: { trail?: string | null } }>("PATCH", "/api/me", patch);
    if (this.session !== session) return; // signed out or replaced meanwhile: not their profile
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
  async requestRunToken(deviceHash?: string | null): Promise<string | null> {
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
        body: JSON.stringify(body),
      });
      if (!res.ok) return null;
      const r = (await res.json().catch(() => ({}))) as { token?: unknown };
      return typeof r.token === "string" && r.token.length > 0 ? r.token : null;
    } catch {
      return null;
    }
  }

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
    /** Past-day / rehearsal Daily (server gates: premium for past, admin for future). */
    dailyDate?: string;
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
    /** 0-based index of this run, frozen at its result (a later flight moves the live count). */
    runIndex?: number;
  }): Promise<SubmitResult> {
    const session = this.session;
    return this.request<SubmitResult>("POST", "/api/scores", {
      ...run,
      fairnessAware: true,
      deviceId: loadDeviceId(),
      // 0-based index of the run just finished. onGameOver bumps the count first.
      runIndex: run.runIndex ?? Math.max(0, loadRunCount() - 1),
    }).then((r) => {
      if (this.session === session) this.applyOrdersResult(r.orders, run.dailyDate);
      return { ...r, daily: readDaily(r.daily) };
    });
  }

  /**
   * submitScore for a flight a guest chose to save. Tells a request that never left
   * the device (UNSENT) from a lost one, and never passes off a cut reply as saved.
   */
  async fileScore(run: Parameters<Api["submitScore"]>[0]): Promise<SubmitResult> {
    if (navigator.onLine === false) throw new ApiError("can't reach the community server", 0, UNSENT);
    const r = await this.submitScore(run);
    if (!Array.isArray(r.newBadges) || (typeof r.best !== "number" && r.ranked !== false)) {
      throw new ApiError("unreadable reply", 0, UNREADABLE);
    }
    return r;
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
  dailyHistory(from: string, to: string, optional = false): Promise<{ entries: DailyHistoryEntry[] }> {
    return this.request("GET", `/api/me/daily-history?from=${from}&to=${to}`, undefined, optional);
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
    return this.request("GET", `/api/challenge/${encodeURIComponent(code)}`);
  }

  /** Mint (or fetch) the signed-in pilot's link for today. 409 when no daily score yet. */
  mintChallenge(): Promise<ChallengeMintResponse> {
    return this.request("POST", "/api/challenge", {});
  }

  /** Challenge funnel counter. Fire-and-forget; never throws, never blocks the UI. */
  challengeEvent(code: string, step: ChallengeStep): void {
    try {
      void this.request("POST", `/api/challenge/${encodeURIComponent(code)}/event`, { step }).catch(() => {});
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
