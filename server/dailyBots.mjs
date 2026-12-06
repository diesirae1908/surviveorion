// Virtual Daily Patrol board fillers: deterministic per patrol date, no DB rows.
// Generated at board-read time so the combined daily board never looks empty
// early in the patrol day. Bots merge into rankings and gap-to-goal targets but
// never touch wingmates, analytics, or persisted stats.
//
// Melting pot: each day is a shuffled quota of real first names, typos, ALL
// CAPS, lowercase, digit handles, Dofus syllable mashes, two-word sci-fi
// labels, and real-word pairs that do not make sense together.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isNicknameBlocked, BLOCKED_CALLSIGN_PSEUDONYMS } from "./nickname.mjs";
import { patrolDayStartMs } from "./patrolDate.mjs";

/** FNV-1a 32-bit — matches src/math.ts hashString. */
export function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CALLSIGN_RE = /^[A-Za-z0-9_\- ]{3,20}$/;

export const CALLSIGN_STYLES = [
  "normal",
  "typo",
  "caps",
  "lower",
  "digits",
  "dofus",
  "twoWord",
  "nonsense",
  "oneWord",
];

const FIRST_NAMES = [
  { callsign: "Mira", country: "ES" },
  { callsign: "Kenji", country: "JP" },
  { callsign: "Priya", country: "IN" },
  { callsign: "Mateo", country: "MX" },
  { callsign: "Anika", country: "DE" },
  { callsign: "Tomas", country: "PL" },
  { callsign: "Yara", country: "BR" },
  { callsign: "Niko", country: "FI" },
  { callsign: "Aisha", country: "EG" },
  { callsign: "Pavel", country: "CZ" },
  { callsign: "Ren", country: "KR" },
  { callsign: "Hugo", country: "FR" },
  { callsign: "Elise", country: "NL" },
  { callsign: "Omar", country: "EG" },
  { callsign: "Chiara", country: "IT" },
  { callsign: "Wouter", country: "BE" },
  { callsign: "Jonas", country: "SE" },
  { callsign: "Lina", country: "NO" },
  { callsign: "Ines", country: "PT" },
  { callsign: "Thabo", country: "ZA" },
  { callsign: "Jules", country: "FR" },
  { callsign: "Nico", country: "IT" },
  { callsign: "Ravi", country: "IN" },
  { callsign: "Marco", country: "BR" },
  { callsign: "Tess", country: "GB" },
  { callsign: "Kai", country: "US" },
  { callsign: "Lea", country: "FR" },
  { callsign: "Sven", country: "SE" },
  { callsign: "Ivy", country: "GB" },
  { callsign: "Elena", country: "ES" },
  { callsign: "Sofia", country: "IT" },
  { callsign: "Luca", country: "IT" },
  { callsign: "Nora", country: "DE" },
  { callsign: "Amir", country: "EG" },
  { callsign: "Soren", country: "DK" },
  { callsign: "Pia", country: "NO" },
  { callsign: "Theo", country: "FR" },
  { callsign: "Mila", country: "NL" },
  { callsign: "Ryo", country: "JP" },
  { callsign: "Aya", country: "JP" },
  { callsign: "Cleo", country: "GR" },
  { callsign: "Dario", country: "IT" },
  { callsign: "Farid", country: "MA" },
  { callsign: "Hana", country: "CZ" },
  { callsign: "Jade", country: "GB" },
  { callsign: "Koen", country: "NL" },
  { callsign: "Nabil", country: "MA" },
  { callsign: "Oona", country: "FI" },
  { callsign: "Quinn", country: "US" },
  { callsign: "Sami", country: "FI" },
];

const FIRST_NAMES_V2 = [
  ...FIRST_NAMES,
  { callsign: "Bram", country: "NL" },
  { callsign: "Camille", country: "FR" },
  { callsign: "Devon", country: "US" },
  { callsign: "Ewan", country: "GB" },
  { callsign: "Freya", country: "SE" },
  { callsign: "Gael", country: "FR" },
  { callsign: "Ida", country: "NO" },
  { callsign: "Kieran", country: "IE" },
  { callsign: "Lukas", country: "DE" },
  { callsign: "Maia", country: "NZ" },
  { callsign: "Nadia", country: "CA" },
  { callsign: "Oscar", country: "DK" },
  { callsign: "Paloma", country: "ES" },
  { callsign: "Rafael", country: "BR" },
  { callsign: "Sora", country: "JP" },
  { callsign: "Tessa", country: "NL" },
  { callsign: "Uma", country: "IN" },
  { callsign: "Viktor", country: "CZ" },
  { callsign: "Wren", country: "US" },
  { callsign: "Yuki", country: "JP" },
  { callsign: "Zara", country: "GB" },
  { callsign: "Bruno", country: "PT" },
  { callsign: "Celine", country: "BE" },
  { callsign: "Dante", country: "IT" },
  { callsign: "Esme", country: "GB" },
  { callsign: "Felix", country: "DE" },
  { callsign: "Greta", country: "SE" },
  { callsign: "Ilya", country: "FI" },
  { callsign: "Juno", country: "CA" },
  { callsign: "Kamil", country: "PL" },
];

const ONE_WORD = [
  "Driftfox", "Patchwork", "Wardencraft", "Glint", "Beacon", "Onyx",
  "Quill", "Skipper", "Finch", "Lark", "Reef", "Ember", "Nimbus",
  "Keel", "Nova", "Pulse", "Talon", "Vapor", "Dusk", "Yarrow",
  "Byte", "Orca", "Piston", "Wick", "Halo", "Brine", "Cinder",
];

const ONE_WORD_V2 = [
  ...ONE_WORD,
  "Vesper", "Kestrel", "Sable", "Cobalt", "Boreal", "Solstice",
  "Stratos", "Quasar", "Aether", "Flint", "Vector", "Helix",
  "Cairn", "Zephyr", "Spire", "Thistle", "Beryl", "Slate",
  "Crest", "Rift", "Prism", "Gale", "Loom", "Silt",
];

const SCI_LEFT = [
  "Nova", "Quiet", "Pulse", "Kestrel", "Canyon", "Dusk", "Vapor",
  "Yarrow", "Talon", "Rim", "Meteor", "Solar", "Ion", "Drift", "Ash",
];
const SCI_LEFT_V2 = [
  ...SCI_LEFT,
  "Apex", "Zenith", "Orbit", "Star", "Vega", "Flux", "Comet", "Arc", "Lunar", "Chrono",
];
const SCI_RIGHT = [
  "Ranger", "Burn", "Skipper", "Wing", "Drift", "Tracer", "Trace",
  "Dash", "Vector", "Runner", "Courier", "Patch", "Falcon", "Sparrow",
];
const SCI_RIGHT_V2 = [
  ...SCI_RIGHT,
  "Pilot", "Glider", "Hawk", "Scout", "Spark", "Seeker", "Drifter", "Rider", "Chaser", "Liner",
];

const ODD_LEFT = [
  "Velvet", "Humble", "Soft", "Orange", "Bronze", "Paper", "Gentle",
  "Dusty", "Rapid", "Silver", "Frozen", "Modest", "Hollow", "Warm",
  "Lucky", "Crooked", "Honest", "Idle", "Brisk", "Plain",
];
const ODD_LEFT_V2 = [
  ...ODD_LEFT,
  "Crisp", "Quiet", "Tame", "Briny", "Plaid", "Mint", "Rusty", "Cautious", "Fuzzy", "Tiny",
];
const ODD_RIGHT = [
  "Spoon", "Brick", "Ladder", "Anchor", "Potato", "Kettle", "Comet",
  "Hammer", "Piano", "Onion", "Elbow", "Wallet", "Rocket", "Button",
  "Socket", "Pebble", "Magnet", "Harbor", "Blanket", "Turnip",
];
const ODD_RIGHT_V2 = [
  ...ODD_RIGHT,
  "Teapot", "Biscuit", "Crayon", "Trowel", "Canteen", "Compass", "Mitten", "Pretzel", "Lantern", "Acorn",
];

const START = [
  "al", "an", "ar", "az", "el", "en", "er", "ez",
  "il", "ir", "ol", "or", "ul", "ur",
  "xa", "xe", "xi", "za", "zo",
  "ka", "ke", "ko", "ma", "me", "mi",
  "na", "ne", "ra", "re", "ri",
  "sa", "se", "so", "ta", "te", "to",
  "va", "ve", "vo", "ya", "ye",
];

const MID = [
  "al", "el", "il", "ol",
  "an", "en", "in", "on",
  "ar", "er", "or",
  "ix", "ax",
];

const END = [
  "an", "en", "in", "on",
  "el", "il", "ol",
  "ix", "ax", "ox",
  "as", "is", "os",
  "or", "iel", "um",
  "ette", "ine",
];

const SYL = [
  "ka", "zu", "mi", "ro", "ta", "li", "ne", "xo", "ra", "vu",
  "shi", "ko", "na", "ri", "te", "lu", "za", "mo", "ki", "re",
  "ya", "to", "su", "me", "no", "ha", "yo", "xe", "vo",
  "ze", "tha", "lo", "vi", "ry",
];

export const DAILY_BOT_COUNTRIES = [
  "US", "CA", "GB", "FR", "DE", "ES", "IT", "NL", "BE", "SE",
  "NO", "FI", "PL", "CZ", "PT", "IE", "AU", "NZ", "JP", "KR",
  "IN", "BR", "MX", "EG", "ZA", "DK", "GR", "MA",
];

const RESERVED_LIVE = new Set([
  "trip", "jarsco", "luciano", "l33x", "bellend", "haribro", "luciux",
]);

const PSEUDONYM_FOLD = new Set(BLOCKED_CALLSIGN_PSEUDONYMS.map((n) => n.toLowerCase()));

const UGLY = /kkk|sex|cum|fag|nazi|kys|dic|cok|fux|fuk/;

function pick(rng, list) {
  return list[Math.floor(rng() * list.length)];
}

function shuffle(rng, list) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function titlePart(s) {
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

function stylesForCount(rng, count) {
  const bag = [];
  while (bag.length < count) bag.push(...CALLSIGN_STYLES);
  return shuffle(rng, bag).slice(0, count);
}

function pickFirst(rng, expanded = false) {
  return pick(rng, expanded ? FIRST_NAMES_V2 : FIRST_NAMES);
}

function pairFrom(rng, left, right) {
  for (let i = 0; i < 8; i++) {
    const a = pick(rng, left);
    const b = pick(rng, right);
    if (a.toLowerCase() === b.toLowerCase()) continue;
    const name = `${a} ${b}`;
    if (name.length >= 5 && name.length <= 20) return name;
  }
  return `${left[0]} ${right[0]}`;
}

function typoName(rng, raw) {
  if (raw.length < 3) return raw;
  const i = Math.max(1, Math.floor(rng() * raw.length));
  const kind = rng();
  let out;
  if (kind < 0.34) out = raw.slice(0, i) + raw[i] + raw.slice(i);
  else if (kind < 0.67 && i < raw.length - 1) {
    out = raw.slice(0, i) + raw[i + 1] + raw[i] + raw.slice(i + 2);
  } else if (raw.length > 4) {
    out = raw.slice(0, i) + raw.slice(i + 1);
  } else {
    out = raw.slice(0, i) + raw[i] + raw.slice(i);
  }
  return out.length >= 4 ? out : raw.slice(0, i) + raw[i] + raw.slice(i);
}

function rollAnkamaPart(rng) {
  const start = pick(rng, START);
  let mid = pick(rng, MID);
  const startTail = start[start.length - 1];
  if (mid[0] === startTail && "aeiou".includes(startTail)) mid = pick(rng, MID);
  let end = pick(rng, END);
  if (end === mid) end = pick(rng, END);
  return start + mid + end;
}

function rollSyllableMash(rng) {
  const parts = [];
  for (let i = 0; i < 3; i++) {
    let syl = pick(rng, SYL);
    if (syl === parts[parts.length - 1]) syl = pick(rng, SYL);
    parts.push(syl);
  }
  return parts.join("");
}

function rollDofus(rng) {
  if (rng() < 0.18) {
    const a = rollAnkamaPart(rng);
    const b = rollAnkamaPart(rng);
    if (a.length >= 5 && b.length >= 5 && a !== b) {
      const joined = `${titlePart(a)}-${titlePart(b)}`;
      if (joined.length <= 20) return joined;
    }
    return titlePart(a);
  }
  if (rng() < 0.4) return titlePart(rollSyllableMash(rng));
  return titlePart(rollAnkamaPart(rng));
}

function withDigits(rng, base) {
  const n = rng() < 0.55 ? Math.floor(rng() * 10) : 10 + Math.floor(rng() * 90);
  const glue = rng() < 0.2 ? "_" : "";
  const name = `${base}${glue}${n}`;
  return name.length <= 20 ? name : `${base}${n % 10}`;
}

function rollStyle(rng, style, expanded = false) {
  const oneWord = expanded ? ONE_WORD_V2 : ONE_WORD;
  const sciLeft = expanded ? SCI_LEFT_V2 : SCI_LEFT;
  const sciRight = expanded ? SCI_RIGHT_V2 : SCI_RIGHT;
  const oddLeft = expanded ? ODD_LEFT_V2 : ODD_LEFT;
  const oddRight = expanded ? ODD_RIGHT_V2 : ODD_RIGHT;
  if (style === "normal") return pickFirst(rng, expanded).callsign;
  if (style === "typo") {
    const base = rng() < 0.7 ? pickFirst(rng, expanded).callsign : pick(rng, oneWord);
    return typoName(rng, base);
  }
  if (style === "caps") {
    const base = rng() < 0.55 ? pickFirst(rng, expanded).callsign : pick(rng, oneWord);
    return base.toUpperCase();
  }
  if (style === "lower") {
    const base = rng() < 0.55 ? pickFirst(rng, expanded).callsign : pick(rng, oneWord);
    return base.toLowerCase();
  }
  if (style === "digits") {
    const base = rng() < 0.6 ? pickFirst(rng, expanded).callsign : pick(rng, oneWord);
    const folded = rng() < 0.45 ? base.toLowerCase() : base;
    return withDigits(rng, folded);
  }
  if (style === "dofus") return rollDofus(rng);
  if (style === "twoWord") return pairFrom(rng, sciLeft, sciRight);
  if (style === "nonsense") return pairFrom(rng, oddLeft, oddRight);
  if (style === "oneWord") return pick(rng, oneWord);
  return pickFirst(rng, expanded).callsign;
}

function countryForName(name, rng, expanded = false) {
  const folded = name.toLowerCase().replace(/[0-9_ -]/g, "");
  const pool = expanded ? FIRST_NAMES_V2 : FIRST_NAMES;
  const hit = pool.find((p) => p.callsign.toLowerCase() === folded);
  if (hit) return hit.country;
  return pick(rng, DAILY_BOT_COUNTRIES);
}

export function isUsableGamePseudo(name, used) {
  if (typeof name !== "string") return false;
  if (!CALLSIGN_RE.test(name)) return false;
  if (name.length < 3 || name.length > 20) return false;
  if (/(.)\1\1/.test(name)) return false;
  const folded = name.toLowerCase();
  if (used?.has(folded)) return false;
  if (RESERVED_LIVE.has(folded)) return false;
  if (PSEUDONYM_FOLD.has(folded)) return false;
  if (isNicknameBlocked(name)) return false;
  if (UGLY.test(folded)) return false;
  return true;
}

/** Deterministic melting-pot callsign. Mutates `used` with the folded name. */
export function generateGamePseudo(rng, used = new Set(), style, opts = {}) {
  const expanded = opts?.expanded === true;
  const order = style
    ? [style, ...shuffle(rng, CALLSIGN_STYLES.filter((s) => s !== style))]
    : shuffle(rng, CALLSIGN_STYLES.slice());
  for (let attempt = 0; attempt < 64; attempt++) {
    const name = rollStyle(rng, order[attempt % order.length], expanded);
    if (!isUsableGamePseudo(name, used)) continue;
    used.add(name.toLowerCase());
    return name;
  }
  for (let i = 0; i < START.length; i++) {
    const name = titlePart(START[i] + END[i % END.length] + "ix");
    if (isUsableGamePseudo(name, used)) {
      used.add(name.toLowerCase());
      return name;
    }
  }
  throw new Error("callsign generator exhausted unique names");
}

const BOT_MODES = ["desktop", "touch", "tilt"];

// Score-ceiling multipliers mirrored from src/mutators.ts `combinedMedalV2Factor`,
// keyed by mutator NAME from server/mutator-schedule.json. High-scoring days
// scale bots above the legacy 330k cap; hard/starved days scale bots down.
export const MUTATOR_BOT_SCORE_FACTORS = Object.freeze({
  BLACKOUT: 0.909,
  "RED ALERT": 0.952,
  "THE FLOOD": 1.053,
  "GREAT WALL": 0.85,
  "YEAR OF THE SERPENT": 0.8,
  MENAGERIE: 1.053,
  "LANCER DOCTRINE": 1.053,
  WHEELHOUSE: 1.0,
  "HUNTING PARTY": 0.75,
  "DEMOLITION DAY": 1.111,
  TITANFALL: 0.909,
  ARSENAL: 1.176,
  OVERCHARGE: 1.25,
  "CRYO WINTER": 1.111,
  "IRON BARRAGE": 1.053,
  SINGULARITY: 1.176,
  STARFALL: 1.25,
  "THE PIT": 0.833,
  GIANTS: 1.0,
  MINEFIELD: 0.909,
  "SOLAR WIND": 0.909,
  "MAGNETIC FIELD": 1.176,
  "RAM RAID": 0.87,
  "GOLD DASH": 1.176,
  "THE LIGHTHOUSE": 0.952,
  "GRAZE PROTOCOL": 1.25,
  RAZOR: 1.111,
  THUNDER: 1.176,
  CLOAK: 1.111,
  "BAIT SHOT": 1.176,
  ION: 1.176,
  HOWLERS: 1.176,
  "THE PASSAGE": 1.053,
});

let scheduleCache = null;
function loadMutatorSchedule() {
  if (scheduleCache) return scheduleCache;
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(dir, "mutator-schedule.json"),
    path.join(dir, "..", "ios", "App", "App", "Resources", "mutator-schedule.json"),
  ];
  for (const file of candidates) {
    try {
      if (fs.existsSync(file)) {
        scheduleCache = JSON.parse(fs.readFileSync(file, "utf8"));
        return scheduleCache;
      }
    } catch {
      // try next
    }
  }
  scheduleCache = {};
  return scheduleCache;
}

/** Combined mutator score scale for a patrol date from server/mutator-schedule.json. */
export function mutatorScoreFactorForDate(dailyDate) {
  const rows = loadMutatorSchedule()[dailyDate];
  if (!Array.isArray(rows) || rows.length === 0) return 1;
  let factor = 1;
  for (const row of rows) {
    const f = MUTATOR_BOT_SCORE_FACTORS[row?.name];
    if (typeof f === "number" && Number.isFinite(f)) factor *= f;
  }
  return Math.max(0.6, Math.min(1.65, factor));
}

/** Hash-picked bot count for a patrol date (20-40 inclusive). */
export function dailyBotCount(dailyDate) {
  const rng = mulberry32(hashString(`orion-daily-bots-count-${dailyDate}`));
  return 20 + Math.floor(rng() * 21);
}

/** Plausible score curve, slightly shifted per bot/day hash. */
function botScore(rng) {
  const r = rng();
  if (r < 0.55) return Math.floor(3000 + rng() * 57000);
  if (r < 0.82) return Math.floor(60000 + rng() * 90000);
  if (r < 0.96) return Math.floor(150000 + rng() * 130000);
  if (r < 0.995) return Math.floor(280000 + rng() * 20000);
  return Math.floor(300000 + rng() * 30000);
}

/** Realistic survival time (35s..170s) proportional to score on a log scale. */
export function realisticBotTime(score, roll01) {
  const norm = Math.max(
    0,
    Math.min(1, Math.log10(Math.max(3000, score) / 3000) / Math.log10(350000 / 3000)),
  );
  const baseTime = 35 + norm * 125;
  const jitter = (roll01 - 0.5) * 18;
  return Math.max(35, Math.min(170, Math.round(baseTime + jitter)));
}

/** Cache key component for a resolved bots.v2 switch (empty string when OFF). */
export function botsV2CacheTag(botsV2) {
  if (!botsV2 || botsV2.enabled !== true) return "legacy";
  const ver = botsV2.versionId ?? "d";
  const hash = botsV2.hash ?? JSON.stringify(botsV2.params ?? {});
  return `v2:${ver}:${hash}`;
}

const BOT_CACHE_MAX = 28;
const botCache = new Map();

export function clearDailyBotCache() {
  botCache.clear();
}

/**
 * All bots scheduled for a patrol day (including not-yet-arrived). Each bot
 * carries `_submitAt` for merge tie-breaks and time-gating at read time.
 * When `botsV2` is null or disabled, produces 100% byte-identical legacy bots
 * so past archived boards never rewrite retroactively.
 * Cached per (patrolDate, bots.v2 tag) in a bounded Map.
 */
export function allDailyBotsForDate(dailyDate, botsV2 = null) {
  const tag = botsV2CacheTag(botsV2);
  const cacheKey = `${dailyDate}|${tag}`;
  const cached = botCache.get(cacheKey);
  if (cached) return cached;

  const isV2 = botsV2?.enabled === true;
  const params = isV2 && botsV2.params && typeof botsV2.params === "object" ? botsV2.params : {};
  const useExpanded = isV2 && params.expandedNames === true;
  const useScale = isV2 && params.scaleByMutator === true;
  const useRealisticTimes = isV2 && params.realisticTimes === true;
  const tiltRatioPct =
    isV2 && typeof params.tiltRatioPct === "number" && Number.isFinite(params.tiltRatioPct)
      ? Math.max(0, Math.min(50, params.tiltRatioPct))
      : 10;
  const mutFactor = useScale ? mutatorScoreFactorForDate(dailyDate) : 1;

  const count = dailyBotCount(dailyDate);
  const dayStart = patrolDayStartMs(dailyDate);
  const daySpan = 86_400_000;
  const nameRng = mulberry32(hashString(`orion-daily-bots-mix-${dailyDate}`));
  const styles = stylesForCount(nameRng, count);
  const used = new Set();

  const bots = [];
  for (let i = 0; i < count; i++) {
    const botRng = mulberry32(hashString(`orion-daily-bot-${dailyDate}-${i}`));
    const submitFrac = botRng();
    const submitAt = dayStart + Math.floor(submitFrac * (daySpan - 1));
    const callsign = generateGamePseudo(nameRng, used, styles[i], { expanded: useExpanded });
    const country = countryForName(callsign, botRng, useExpanded);
    const rawBest = botScore(botRng);
    const best = useScale ? Math.max(3000, Math.round(rawBest * mutFactor)) : rawBest;
    const timeRoll = botRng();
    const bestTime = useRealisticTimes
      ? realisticBotTime(best, timeRoll)
      : 60 + Math.floor(timeRoll * 420);
    const modeRoll = botRng();
    let mode;
    if (isV2) {
      const pct = modeRoll * 100;
      if (pct < tiltRatioPct) mode = "tilt";
      else mode = pct - tiltRatioPct < (100 - tiltRatioPct) * 0.5 ? "desktop" : "touch";
    } else {
      mode = BOT_MODES[Math.floor(modeRoll * BOT_MODES.length)];
    }
    bots.push({
      userId: `bot:${dailyDate}:${i}`,
      callsign,
      country,
      best,
      runs: 1,
      bestTime,
      mode,
      virtual: true,
      _submitAt: submitAt,
    });
  }
  if (botCache.size >= BOT_CACHE_MAX) {
    const oldest = botCache.keys().next().value;
    botCache.delete(oldest);
  }
  botCache.set(cacheKey, bots);
  return bots;
}

/** Bots whose hash-seeded submit time has passed (patrol day fills in over time). */
export function visibleDailyBots(dailyDate, nowMs = Date.now(), botsV2 = null) {
  return allDailyBotsForDate(dailyDate, botsV2).filter((b) => b._submitAt <= nowMs);
}
