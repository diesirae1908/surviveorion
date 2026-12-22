/**
 * Game updates feed: flat JSON Sam appends, popup once per new id.
 * Same-origin `/updates.json` only (no cross-origin fetch, CORS stays put).
 */

export const UPDATES_URL = "/updates.json";
export const LAST_SEEN_UPDATE_KEY = "orion.lastSeenUpdateId";

export interface GameUpdate {
  id: string;
  date: string;
  title: string;
  body: string[];
  link: string | null;
}

export function parseUpdates(raw: unknown): GameUpdate[] {
  if (!raw || typeof raw !== "object") return [];
  const list = (raw as { updates?: unknown }).updates;
  if (!Array.isArray(list)) return [];
  const out: GameUpdate[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.id !== "string" || rec.id.length === 0) continue;
    if (typeof rec.date !== "string" || rec.date.length === 0) continue;
    if (typeof rec.title !== "string" || rec.title.length === 0) continue;
    if (!Array.isArray(rec.body) || !rec.body.every((b) => typeof b === "string")) continue;
    const link = rec.link == null ? null : typeof rec.link === "string" ? rec.link : null;
    out.push({
      id: rec.id,
      date: rec.date,
      title: rec.title,
      body: rec.body,
      link,
    });
  }
  return out;
}

/** Newest entry is first in the file (Sam appends at the top). */
export function latestUpdate(updates: GameUpdate[]): GameUpdate | null {
  return updates[0] ?? null;
}

export function loadLastSeenUpdateId(): string | null {
  try {
    return localStorage.getItem(LAST_SEEN_UPDATE_KEY);
  } catch {
    return null;
  }
}

export function saveLastSeenUpdateId(id: string): void {
  try {
    localStorage.setItem(LAST_SEEN_UPDATE_KEY, id);
  } catch {
    // private mode
  }
}

export function hasUnreadUpdate(latestId: string | null, lastSeen: string | null): boolean {
  return latestId != null && latestId !== lastSeen;
}

/**
 * Auto FIELD UPDATE popup. Fresh profiles (never seen an id, zero runs)
 * skip the modal; the caller still writes lastSeen so the bell has no pill.
 */
export function shouldAutoShowUpdate(
  latestId: string | null,
  lastSeen: string | null,
  runCount: number,
): boolean {
  if (latestId == null) return false;
  if (lastSeen === null && runCount === 0) return false;
  return hasUnreadUpdate(latestId, lastSeen);
}

export async function fetchUpdates(url = UPDATES_URL): Promise<GameUpdate[]> {
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) return [];
  return parseUpdates(await res.json());
}

// --- entries tied to features ---
//
// `upcoming` sits beside `updates` in the same file. Older bundles read `updates` only, so they never
// see these and the newest entry they can open stays what it was. A newer page lists an upcoming
// entry only while every feature it names is on for this page, and never opens it by itself: the
// unread dot is all it gets. Publishing it for everyone later means moving it into `updates`.
// Only the newest entry is ever shown, under the one read marker: on the same date the first entry in
// `upcoming` wins, so list the one expected to come on last first.

/** Feature names an upcoming entry can require. Unknown names keep it hidden. */
export type UpdateFeature = "dayReport" | "creatorContact" | "dailyFlight";
const KNOWN_FEATURES: readonly string[] = ["dayReport", "creatorContact", "dailyFlight"];

export interface GatedUpdate extends GameUpdate {
  requires: string[];
}

export function parseUpcoming(raw: unknown): GatedUpdate[] {
  if (!raw || typeof raw !== "object") return [];
  const list = (raw as { upcoming?: unknown }).upcoming;
  if (!Array.isArray(list)) return [];
  const out: GatedUpdate[] = [];
  for (const item of list) {
    const [entry] = parseUpdates({ updates: [item] });
    const requires = (item as { requires?: unknown })?.requires;
    if (!entry || !Array.isArray(requires) || requires.length === 0 || !requires.every((r) => typeof r === "string")) continue;
    out.push({ ...entry, requires: requires as string[] });
  }
  return out;
}

export interface UpdateFeed {
  /** Newest first: the plain feed plus the upcoming entries that are on here. */
  list: GameUpdate[];
  latest: GameUpdate | null;
  /** The latest entry is an upcoming one: a dot, never a popup. */
  quiet: boolean;
  /** Every upcoming entry in the file, on or not, by id, with its date. */
  upcoming: Map<string, string>;
}

export function selectFeed(raw: unknown, on: (feature: UpdateFeature) => boolean): UpdateFeed {
  const plain = parseUpdates(raw);
  const gated = parseUpcoming(raw);
  const active = gated.filter((u) => u.requires.every((r) => KNOWN_FEATURES.includes(r) && on(r as UpdateFeature)));
  // newest first; on the same date an upcoming entry is the newer one
  const list: GameUpdate[] = [...active.map(({ requires: _r, ...u }) => u), ...plain].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const latest = list[0] ?? null;
  return {
    list,
    latest,
    quiet: !!latest && active.some((u) => u.id === latest.id),
    upcoming: new Map(gated.map((u) => [u.id, u.date])),
  };
}

/**
 * Unread in this feed. Having read an upcoming entry also covers plain entries up to its date, so
 * turning a feature back off never brings an older entry back as news (or as a popup).
 */
export function feedUnread(feed: UpdateFeed, lastSeen: string | null): boolean {
  const latest = feed.latest;
  if (!latest || !hasUnreadUpdate(latest.id, lastSeen)) return false;
  // an upcoming entry that just came on is news, whatever its date
  if (feed.quiet) return true;
  const seenDate = lastSeen !== null ? feed.upcoming.get(lastSeen) : undefined;
  return seenDate === undefined || latest.date > seenDate;
}

/** The automatic popup: never for an upcoming entry, otherwise the old rule. */
export function feedAutoShow(feed: UpdateFeed, lastSeen: string | null, runCount: number): boolean {
  if (feed.quiet || !feed.latest || !feedUnread(feed, lastSeen)) return false;
  return shouldAutoShowUpdate(feed.latest.id, lastSeen, runCount);
}

export async function fetchUpdateFeed(on: (feature: UpdateFeature) => boolean, url = UPDATES_URL): Promise<UpdateFeed> {
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) throw new Error(`updates ${res.status}`);
  return selectFeed(await res.json(), on);
}
