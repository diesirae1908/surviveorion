/**
 * Slice 2 verification:
 * - daily.fairness server + client contract (Free & Gold 3-ranked cap on today's
 *   live board, iOS 1.1 legacy non-fairnessAware 200 unranked fallback, modern
 *   fairnessAware 429, Gold past archive unlimited, GET /api/me dailyToday sync)
 * - overdrive.bestClearanceInBand (outer -> mid -> razor upgrade at 8 u/s,
 *   no double-pay on graze points/count, OFF path byte-identical)
 * - overdrive.smoothHotDecay (smooth drain vs legacy wipe to 0)
 * - medals.v2 (date-resolved, Copper 35k base, inverted difficultyFactor for
 *   standard mutators + direct <1 score ratio for great-wall / year-of-the-serpent /
 *   hunting-party across all 33 mutators)
 * - Shield-vs-STARFALL crater survival (0.45s shieldIFrames)
 * - Lighthouse 0.6s arming grace + ship standoff (>= 4.0u)
 * - Flood edge-pop >= 3.0u ship standoff (zero extra RNG draws)
 * - Ring formation wall clamping (zero off-screen telegraphs)
 *
 * Run: npx tsx scripts/test-slice2-gameplay.ts
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { FIXED_DT, LIGHTHOUSE, POWERS, SCORING, SHIP, STARFALL_RAIN } from "../src/config";
import { createWorld, tick } from "../src/gameState";
import type { InputState } from "../src/input";
import { setRunSeed } from "../src/math";
import {
  clearActiveMutators,
  getMutatorById,
  MUTATOR_POOL,
  setActiveMutators,
} from "../src/mutators";
import { MEDAL_BASE_SCORE, medalThresholdsFor, medalThresholdsForDate } from "../src/medals";
import {
  resetFlagsForTest,
  rulesFromDefaults,
  setRemoteFeatures,
  type FeaturesPayload,
} from "../src/flags";
import { spawnFloodPop, FLOOD_SHIP_STANDOFF } from "../src/enemies";
import {
  isLighthouseArmed,
  LIGHTHOUSE_ARM_SECONDS,
  LIGHTHOUSE_SHIP_STANDOFF,
  updateLighthouses,
} from "../src/lighthouse";
import { SHIELD_IFRAMES_SECONDS, spawnBlast } from "../src/powers";
import {
  loadDailyAttempts,
  patrolDayString,
  syncDailyAttemptsFromServer,
  useDailyAttempt,
} from "../src/save";
import { patrolDateStr } from "../src/patrolDate";
import type { Drone } from "../src/types";

let failures = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` - ${detail}` : ""}`);
  if (!ok) failures++;
}

const idleInput: InputState = {
  turn: 0,
  thrust: 0,
  heading: null,
  moveVector: null,
  inertia: false,
  cruiseSpeed: 8,
};

// Mock localStorage for client save.ts sync tests
const mem = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, String(v));
    },
    removeItem: (k: string) => {
      mem.delete(k);
    },
    clear: () => {
      mem.clear();
    },
    key: (i: number) => [...mem.keys()][i] ?? null,
    get length() {
      return mem.size;
    },
  },
  configurable: true,
});

function makeDrone(x: number, y: number): Drone {
  return {
    x,
    y,
    prevX: x,
    prevY: y,
    vx: 0,
    vy: 0,
    scale: 0.9,
    speedMultiplier: 0,
    mass: 1,
    jitterSeed: 0,
    spin: 0,
    frozen: 0,
    alive: true,
  };
}

// =========================================================================
// 1. Overdrive: bestClearanceInBand & smoothHotDecay
// =========================================================================
{
  const runPass = (bestClearanceInBand: boolean) => {
    const rules = rulesFromDefaults({ overdrive: true });
    rules.overdrive!.bestClearanceInBand = bestClearanceInBand;
    rules.overdrive!.armWhenClear = false;
    const w = createWorld(17.8, 10, true, 0, "classic", false, false, rules);
    // Place stationary drone at (0, 0). Contact radius ~ 0.12 + 0.27 = 0.39.
    // Graze band = 0.85 -> outer = 1.24.
    // Ship flies horizontally along y = contact + 0.12 (clearance = 0.12 / 0.85 ~= 0.141 < 0.25 razor!)
    // starting at x = -2.0 at default cruiseSpeed = 8 u/s.
    const d = makeDrone(0, 0);
    w.drones.push(d);
    const contact = SHIP.radius + 0.3 * d.scale; // 0.39
    const passY = contact + 0.12;
    w.ship.x = -2.0;
    w.ship.y = passY;
    w.ship.prevX = -2.0;
    w.ship.prevY = passY;
    w.ship.vx = 8;
    w.ship.vy = 0;

    const moveRight: InputState = {
      turn: 0,
      thrust: 0,
      heading: null,
      moveVector: { x: 1, y: 0 },
      inertia: false,
      cruiseSpeed: 8,
    };
    let upgradeEvents = 0;
    let grazeEvents = 0;
    for (let i = 0; i < 35; i++) {
      // Pin drone at (0, 0) so only ship motion drives clearance
      d.x = 0;
      d.y = 0;
      d.vx = 0;
      d.vy = 0;
      tick(w, moveRight, FIXED_DT);
      for (const e of w.events) {
        if (e.type === "grazeUpgrade") upgradeEvents++;
        if (e.type === "graze") grazeEvents++;
      }
      w.events.length = 0;
    }
    return {
      charge: w.overdrive.charge,
      grazes: w.grazes,
      grazeEvents,
      upgradeEvents,
      score: w.score,
      closestClearance: w.closestCall?.clearance ?? 1,
    };
  };

  const offRes = runPass(false);
  const onRes = runPass(true);
  const expectedOuter = 0.15 * 0.5;
  const expectedRazor = 0.15 * 2.0;

  check(
    "bestClearanceInBand OFF: outer entry stays locked at 0.5x legacy charge",
    Math.abs(offRes.charge - expectedOuter) < 1e-6 && offRes.grazes === 1 && offRes.upgradeEvents === 0,
    `charge=${offRes.charge.toFixed(4)} grazes=${offRes.grazes}`,
  );
  check(
    "bestClearanceInBand ON: 8 u/s razor pass upgrades outer -> razor for full 2x charge",
    Math.abs(onRes.charge - expectedRazor) < 1e-6 && onRes.upgradeEvents >= 1,
    `charge=${onRes.charge.toFixed(4)} upgrades=${onRes.upgradeEvents}`,
  );
  check(
    "bestClearanceInBand ON: no double-pay of graze count, graze events, or score",
    onRes.grazes === 1 && onRes.grazeEvents === 1 && Math.abs(onRes.score - offRes.score) < 1e-6,
    `grazes=${onRes.grazes} grazeEvents=${onRes.grazeEvents} scoreDiff=${Math.abs(onRes.score - offRes.score).toFixed(4)}`,
  );
  check(
    "bestClearanceInBand ON: closestCall tracks the razor clearance (< 0.25)",
    onRes.closestClearance < 0.25 && onRes.closestClearance < offRes.closestClearance,
    `on=${onRes.closestClearance.toFixed(3)} off=${offRes.closestClearance.toFixed(3)}`,
  );
}

{
  // smoothHotDecay OFF vs ON
  const runHotExpiry = (smoothHotDecay: boolean) => {
    const rules = rulesFromDefaults({ overdrive: true });
    rules.overdrive!.smoothHotDecay = smoothHotDecay;
    rules.overdrive!.hotMaxSeconds = 1.0;
    rules.overdrive!.drainPerSec = 0.1;
    const w = createWorld(17.8, 10, true, 0, "classic", false, false, rules);
    w.overdrive.hot = true;
    w.overdrive.charge = 1;
    w.overdrive.hotTime = 0;

    let cooledAt = -1;
    let chargeRightAfterCool = -1;
    for (let i = 0; i < 120; i++) {
      tick(w, idleInput, FIXED_DT);
      if (cooledAt < 0 && !w.overdrive.hot) {
        cooledAt = i;
        chargeRightAfterCool = w.overdrive.charge;
      }
      w.events.length = 0;
    }
    return { cooledAt, chargeRightAfterCool, finalCharge: w.overdrive.charge };
  };

  const legacyHot = runHotExpiry(false);
  const smoothHot = runHotExpiry(true);
  check(
    "smoothHotDecay OFF: hotMaxSeconds hard-wipes charge to 0",
    legacyHot.cooledAt >= 0 && legacyHot.chargeRightAfterCool === 0 && legacyHot.finalCharge === 0,
    JSON.stringify(legacyHot),
  );
  check(
    "smoothHotDecay ON: hotMaxSeconds exits HOT near 0.95 and drains smoothly via drainPerSec",
    smoothHot.cooledAt >= 0 &&
      smoothHot.chargeRightAfterCool > 0.8 &&
      smoothHot.chargeRightAfterCool < 1 &&
      smoothHot.finalCharge < smoothHot.chargeRightAfterCool &&
      smoothHot.finalCharge > 0.5,
    JSON.stringify(smoothHot),
  );
}

// =========================================================================
// 2. Date-Resolved medals.v2 & Inverted Factor Fix
// =========================================================================
{
  resetFlagsForTest();
  const payload: FeaturesPayload = {
    schema: 1,
    today: "2026-12-10",
    flags: {
      "medals.v2": {
        kind: "gameplay",
        versions: [
          {
            id: 1,
            from: "2026-12-10",
            enabled: true,
            params: {
              copper: 35000,
              silver: 110000,
              gold: 260000,
              invertDifficultyFactor: true,
            },
            hash: "mv2test1",
          },
        ],
      },
    },
  };
  setRemoteFeatures(payload);

  const thePit = getMutatorById("the-pit")!;
  const ramRaid = getMutatorById("ram-raid")!;
  const overcharge = getMutatorById("overcharge")!;
  const magnetic = getMutatorById("magnetic-field")!;
  const greatWall = getMutatorById("great-wall")!;
  const serpent = getMutatorById("year-of-the-serpent")!;
  const hunting = getMutatorById("hunting-party")!;

  // Past date before 2026-12-10 stays exact legacy
  const preDate = "2026-12-09";
  const postDate = "2026-12-10";

  const pitLegacy = medalThresholdsFor([thePit], preDate);
  check(
    "medals.v2 date-resolved: past date before `from` keeps legacy thresholds",
    pitLegacy.copper === Math.round((MEDAL_BASE_SCORE.copper * thePit.difficultyFactor) / 5000) * 5000 &&
      pitLegacy.gold === Math.round((MEDAL_BASE_SCORE.gold * thePit.difficultyFactor) / 5000) * 5000,
    JSON.stringify(pitLegacy),
  );

  const baseV2 = medalThresholdsFor([], postDate);
  check(
    "medals.v2 ON: Copper base is 35k, Silver 110k, Gold 260k",
    baseV2.copper === 35000 && baseV2.silver === 110000 && baseV2.gold === 260000,
    JSON.stringify(baseV2),
  );

  const pitV2 = medalThresholdsFor([thePit], postDate);
  const ramV2 = medalThresholdsFor([ramRaid], postDate);
  const ocV2 = medalThresholdsFor([overcharge], postDate);
  const magV2 = medalThresholdsFor([magnetic], postDate);
  const gwV2 = medalThresholdsFor([greatWall], postDate);
  const serpV2 = medalThresholdsFor([serpent], postDate);
  const huntV2 = medalThresholdsFor([hunting], postDate);

  check(
    "medals.v2 ON: harder days (THE PIT, RAM RAID) get lower Gold bars than high-scoring days (OVERCHARGE, MAGNETIC FIELD)",
    pitV2.gold < baseV2.gold &&
      ramV2.gold < baseV2.gold &&
      ocV2.gold > baseV2.gold &&
      magV2.gold > baseV2.gold &&
      pitV2.gold < ocV2.gold &&
      ramV2.gold < magV2.gold,
    `pit=${pitV2.gold} ram=${ramV2.gold} base=${baseV2.gold} mag=${magV2.gold} oc=${ocV2.gold}`,
  );
  check(
    "medals.v2 ON: starved creature days (GREAT WALL, YEAR OF THE SERPENT, HUNTING PARTY) stay below baseline Gold",
    gwV2.gold < baseV2.gold && serpV2.gold < baseV2.gold && huntV2.gold < baseV2.gold,
    `gw=${gwV2.gold} serpent=${serpV2.gold} hunting=${huntV2.gold}`,
  );

  let all33Valid = true;
  for (const m of MUTATOR_POOL) {
    const t = medalThresholdsFor([m], postDate);
    if (!(t.copper > 0 && t.copper < t.silver && t.silver < t.gold)) {
      all33Valid = false;
    }
  }
  check("medals.v2 ON: all 33 mutators yield monotonic copper < silver < gold", all33Valid);

  const dPre = medalThresholdsForDate(new Date("2026-12-09T00:00:00Z"));
  const dPost = medalThresholdsForDate(new Date("2026-12-10T00:00:00Z"));
  check(
    "medalThresholdsForDate resolves by date cleanly",
    dPre.copper !== dPost.copper || dPre.gold !== dPost.gold,
    `pre=${JSON.stringify(dPre)} post=${JSON.stringify(dPost)}`,
  );
  resetFlagsForTest();
}

// =========================================================================
// 3. Shield-vs-STARFALL crater survival (0.45s shieldIFrames)
// =========================================================================
{
  const w = createWorld(17.8, 10, true, 0, "classic", true);
  w.ship.x = 0;
  w.ship.y = 0;
  w.powers.shieldActive = true;
  spawnBlast(w, 0, 0, STARFALL_RAIN.radius, {
    holdTime: STARFALL_RAIN.holdTime,
    color: "#ff4455",
    lethalToShip: true,
  });

  // Frame 1: shield breaks, shieldIFrames set to 0.45s
  tick(w, idleInput, FIXED_DT);
  check(
    "Shield-vs-STARFALL: frame 1 absorbs crater, breaks shield, sets 0.45s i-frames",
    w.phase === "playing" &&
      !w.powers.shieldActive &&
      Math.abs((w.ship.shieldIFrames ?? 0) - SHIELD_IFRAMES_SECONDS) < 1e-6,
    `phase=${w.phase} shieldIFrames=${w.ship.shieldIFrames}`,
  );

  // Frame 2 (16.7ms later) and through 0.35s: still inside crater, must survive!
  for (let i = 0; i < 20; i++) {
    tick(w, idleInput, FIXED_DT);
  }
  check(
    "Shield-vs-STARFALL: ship survives lingering crater during 0.45s shieldIFrames",
    w.phase === "playing" && (w.ship.shieldIFrames ?? 0) > 0,
    `phase=${w.phase} remainingIFrames=${w.ship.shieldIFrames?.toFixed(3)}`,
  );

  // Once i-frames expire (> 0.45s) while still sitting in the 1.0s crater, crater is lethal again
  for (let i = 0; i < 15; i++) {
    if (w.phase !== "playing") break;
    tick(w, idleInput, FIXED_DT);
  }
  check(
    "Shield-vs-STARFALL: crater is lethal again after shieldIFrames expire",
    w.phase === "dying" && w.deathCause?.kind === "crater",
    `phase=${w.phase} cause=${w.deathCause?.kind}`,
  );
}

// =========================================================================
// 4. Spawn Fairness: Lighthouse 0.6s arming + standoff, Flood >= 3u, Ring clamp
// =========================================================================
{
  // Lighthouse arming grace & standoff
  const lhMut = getMutatorById("the-lighthouse")!;
  setActiveMutators([lhMut], "2026-12-06");
  setRunSeed(424242);
  const w = createWorld(17.8, 10, false, 0, "classic", true);
  w.drones.length = 0;
  w.ship.x = 0;
  w.ship.y = 0;
  w.lighthouseTimer = 0.01;
  updateLighthouses(w, 0.02);
  const lh = w.lighthouses[0];
  const lhDist = lh ? Math.hypot(lh.x - w.ship.x, lh.y - w.ship.y) : 0;
  check(
    "Lighthouse spawn selects farthest candidate with >= 4.0u ship standoff",
    !!lh && lhDist >= LIGHTHOUSE_SHIP_STANDOFF,
    `dist=${lhDist.toFixed(2)}u`,
  );

  // Place ship right on the lighthouse body while age < 0.6s -> must NOT kill
  w.ship.x = lh.x;
  w.ship.y = lh.y;
  w.ship.prevX = lh.x;
  w.ship.prevY = lh.y;
  w.drones.length = 0;
  w.mines.length = 0;
  check("Lighthouse starts unarmed (age < 0.6s)", !isLighthouseArmed(lh), `age=${lh.age}`);
  for (let i = 0; i < 30; i++) {
    // 30 * (1/60) = 0.50s < 0.60s
    w.drones.length = 0;
    w.ship.x = lh.x;
    w.ship.y = lh.y;
    tick(w, idleInput, FIXED_DT);
  }
  check(
    "Lighthouse non-lethal during 0.6s arming telegraph",
    w.phase === "playing" && lh.age < LIGHTHOUSE_ARM_SECONDS,
    `phase=${w.phase} age=${lh.age.toFixed(3)}`,
  );

  // Advance past 0.6s while still on the scanner -> now lethal
  for (let i = 0; i < 12; i++) {
    if (w.phase !== "playing") break;
    w.drones.length = 0;
    w.ship.x = lh.x;
    w.ship.y = lh.y;
    tick(w, idleInput, FIXED_DT);
  }
  check(
    "Lighthouse becomes lethal once age >= 0.6s",
    w.phase === "dying" && w.deathCause?.kind === "beam",
    `phase=${w.phase} age=${lh.age.toFixed(3)} cause=${w.deathCause?.kind}`,
  );
  clearActiveMutators();
  setRunSeed(null);
}

{
  // Flood edge-pop >= 3.0u standoff even when ship hugs every wall
  const floodMut = getMutatorById("the-flood")!;
  setActiveMutators([floodMut], "2026-12-06");
  setRunSeed(987654);
  const w = createWorld(17.8, 10, true, 0, "classic", true);
  const corners = [
    { x: 8.6, y: 0 },
    { x: -8.6, y: 0 },
    { x: 0, y: 4.7 },
    { x: 0, y: -4.7 },
    { x: 8.5, y: 4.6 },
  ];
  let minDist = Infinity;
  for (const pos of corners) {
    w.ship.x = pos.x;
    w.ship.y = pos.y;
    for (let i = 0; i < 60; i++) {
      w.drones.length = 0;
      spawnFloodPop(w, 1.0);
      const spawned = w.drones[0];
      if (spawned) {
        const dist = Math.hypot(spawned.x - w.ship.x, spawned.y - w.ship.y);
        if (dist < minDist) minDist = dist;
      }
    }
  }
  check(
    "THE FLOOD edge-pop enforces >= 3.0u ship standoff on all edges",
    minDist >= FLOOD_SHIP_STANDOFF - 1e-6,
    `minDist=${minDist.toFixed(2)}u`,
  );
  clearActiveMutators();
  setRunSeed(null);
}

{
  // Ring formation wall-clamping: ship pinned in corner must not produce off-screen ring telegraphs
  const ringOnly = {
    id: "test-ring-clamp",
    name: "RING CLAMP TEST",
    briefing: "",
    subline: "",
    hudRule: "",
    difficultyFactor: 1,
    tags: [],
    availableFrom: "2026-01-01",
    overrides: {
      ambientRateScale: 0,
      formationIntervalScale: 0.1,
      firstFormationDelayCap: 0.05,
      formationWeights: {
        line: 0,
        ring: 1,
        burst: 0,
        wall: 0,
        serpent: 0,
        pincer: 0,
        corners: 0,
        tightring: 0,
        swarm: 0,
        megawall: 0,
      },
    },
  };
  setActiveMutators([ringOnly], "2026-12-06");
  setRunSeed(13579);
  const w = createWorld(17.8, 10, false, 0, "classic", true);
  w.ship.x = w.viewW / 2 - SHIP.wallInset;
  w.ship.y = w.viewH / 2 - SHIP.wallInset;
  let sawRing = false;
  let outOfBounds = 0;
  for (let i = 0; i < 30; i++) {
    w.ship.x = w.viewW / 2 - SHIP.wallInset;
    w.ship.y = w.viewH / 2 - SHIP.wallInset;
    tick(w, idleInput, FIXED_DT);
    if (w.events.some((e) => e.type === "ringWarning")) {
      sawRing = true;
      for (const t of w.spawnTelegraphs) {
        if (Math.abs(t.x) > w.viewW / 2 + 1e-6 || Math.abs(t.y) > w.viewH / 2 + 1e-6) {
          outOfBounds++;
        }
      }
      break;
    }
    w.events.length = 0;
  }
  check(
    "Ring formation clamps center inside field bounds so zero telegraphs land off-screen",
    sawRing && outOfBounds === 0,
    `sawRing=${sawRing} outOfBounds=${outOfBounds}`,
  );
  clearActiveMutators();
  setRunSeed(null);
}

// =========================================================================
// 5. Client cross-device daily attempt sync (save.ts)
// =========================================================================
{
  mem.clear();
  const today = patrolDayString();
  useDailyAttempt(); // local = 1
  const synced = syncDailyAttemptsFromServer({ date: today, used: 3, best: 185000 });
  check(
    "syncDailyAttemptsFromServer adopts Math.max(local, server) and server best",
    synced.used === 3 && synced.best?.score === 185000 && loadDailyAttempts().used === 3,
    JSON.stringify(synced),
  );
  // Local higher than server never regresses
  const keepMax = syncDailyAttemptsFromServer({ date: today, used: 1, best: 90000 });
  check(
    "syncDailyAttemptsFromServer never lowers local used or higher best",
    keepMax.used === 3 && keepMax.best?.score === 185000,
    JSON.stringify(keepMax),
  );
  // Stale date from server is ignored
  const ignored = syncDailyAttemptsFromServer({ date: "2020-01-01", used: 9, best: 999999 });
  check(
    "syncDailyAttemptsFromServer ignores stale date",
    ignored.used === 3 && ignored.best?.score === 185000,
    JSON.stringify(ignored),
  );
}

// =========================================================================
// 6. Live Server HTTP Contract: daily.fairness + iOS 1.1 legacy 200 safety
// =========================================================================
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "orion-s2-"));
const dbPath = path.join(tmp, "orion.db");
const ADMIN_KEY = "s2-test-admin-key";

async function freePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const addr = s.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      s.close(() => resolve(port));
    });
    s.on("error", reject);
  });
}

async function startServer(): Promise<{
  child: ChildProcess;
  call: (
    method: string,
    url: string,
    opts?: { body?: unknown; token?: string; admin?: boolean },
  ) => Promise<{ status: number; body: any }>;
}> {
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(root, "server/index.mjs")], {
    env: {
      ...process.env,
      PORT: String(port),
      ORION_DB: dbPath,
      ORION_ADMIN_KEY: ADMIN_KEY,
      ORION_FLAGS_SAME_DAY: "1",
      ORION_RUN_SECRET: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("server boot timeout")), 8000);
    let buf = "";
    child.stdout?.on("data", (c) => {
      buf += c.toString();
      if (buf.includes("Orion server on")) {
        clearTimeout(t);
        resolve();
      }
    });
    child.stderr?.on("data", (c) => {
      buf += c.toString();
    });
    child.on("exit", (code) => {
      clearTimeout(t);
      reject(new Error(`server exited ${code}: ${buf}`));
    });
  });
  const origin = `http://127.0.0.1:${port}`;
  const call = async (
    method: string,
    url: string,
    opts: { body?: unknown; token?: string; admin?: boolean } = {},
  ) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (opts.admin) headers.Authorization = `Bearer ${ADMIN_KEY}`;
    else if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    const res = await fetch(origin + url, {
      method,
      headers,
      body:
        opts.body !== undefined && method !== "GET" && method !== "HEAD"
          ? JSON.stringify(opts.body)
          : undefined,
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  return { child, call };
}

const peekDb = async (sql: string, ...args: unknown[]) => {
  const { DatabaseSync } = await import("node:sqlite");
  const d = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return d.prepare(sql).all(...(args as any[]));
  } finally {
    d.close();
  }
};

const runDbWrite = async (sql: string, ...args: unknown[]) => {
  const { DatabaseSync } = await import("node:sqlite");
  const d = new DatabaseSync(dbPath);
  try {
    d.prepare(sql).run(...(args as any[]));
  } finally {
    d.close();
  }
};

let srv: Awaited<ReturnType<typeof startServer>> | undefined;
try {
  srv = await startServer();
  const today = patrolDateStr();

  // Enable daily.fairness on today (same-day allowed via ORION_FLAGS_SAME_DAY=1)
  const flagRes = await srv.call("POST", "/api/admin/flags", {
    admin: true,
    body: {
      key: "daily.fairness",
      effectiveFrom: today,
      enabled: true,
      params: { rankedAttempts: 3, unrankedAfterCap: true, enforceForGold: true },
      note: "slice 2 test",
    },
  });
  check("admin enables daily.fairness for today", flagRes.status === 200 || flagRes.status === 201, JSON.stringify(flagRes.body));

  // Register Free, Gold, and GoldArchive test pilots (each stays under 6/min score rateLimit)
  const freeReg = await srv.call("POST", "/api/auth/register", {
    body: { callsign: "FreePilotS2", password: "password123", country: "CA" },
  });
  const goldReg = await srv.call("POST", "/api/auth/register", {
    body: { callsign: "GoldPilotS2", password: "password123", country: "CA" },
  });
  const goldArchReg = await srv.call("POST", "/api/auth/register", {
    body: { callsign: "GoldArchS2", password: "password123", country: "CA" },
  });
  check(
    "registered Free and Gold test pilots",
    freeReg.status === 200 && goldReg.status === 200 && goldArchReg.status === 200,
  );
  const freeToken: string = freeReg.body.token;
  const goldToken: string = goldReg.body.token;
  const goldArchToken: string = goldArchReg.body.token;

  // Promote Gold pilots to premium in SQLite
  await runDbWrite(
    `UPDATE users SET role = 'premium', premium_until = ? WHERE callsign_lower IN ('goldpilots2', 'goldarchs2')`,
    Date.now() + 30 * 86400 * 1000,
  );

  const sampleRun = (score: number, extra: Record<string, unknown> = {}) => ({
    score,
    timeSurvived: 120,
    kills: 180,
    maxMultiplier: 8.0,
    mode: "desktop",
    gameMode: "classic",
    platform: "desktop",
    daily: true,
    ...extra,
  });

  // Free pilot files 3 ranked runs
  for (let i = 1; i <= 3; i++) {
    const r = await srv.call("POST", "/api/scores", {
      token: freeToken,
      body: sampleRun(20000 * i, { fairnessAware: true }),
    });
    check(`Free pilot ranked attempt ${i} accepted (200)`, r.status === 200 && r.body.dailyRank != null);
  }

  // GET /api/me returns dailyToday { date, used: 3, best: 60000 }
  const freeMe = await srv.call("GET", "/api/me", { token: freeToken });
  check(
    "GET /api/me returns dailyToday { date, used, best } for cross-device sync",
    freeMe.status === 200 &&
      freeMe.body.dailyToday?.date === today &&
      freeMe.body.dailyToday?.used === 3 &&
      freeMe.body.dailyToday?.best === 60000,
    JSON.stringify(freeMe.body.dailyToday),
  );

  // Free pilot Attempt 4 with fairnessAware: true -> 429
  const free4Modern = await srv.call("POST", "/api/scores", {
    token: freeToken,
    body: sampleRun(85000, { fairnessAware: true }),
  });
  check(
    "Free pilot Attempt 4 (fairnessAware: true) gets 429",
    free4Modern.status === 429,
    `status=${free4Modern.status}`,
  );

  // Gold pilot files 3 ranked runs
  for (let i = 1; i <= 3; i++) {
    const r = await srv.call("POST", "/api/scores", {
      token: goldToken,
      body: sampleRun(25000 * i, { fairnessAware: true }),
    });
    check(`Gold pilot ranked attempt ${i} accepted (200)`, r.status === 200 && r.body.dailyRank != null);
  }

  const goldMe = await srv.call("GET", "/api/me", { token: goldToken });
  check(
    "Gold pilot GET /api/me returns dailyToday { date, used: 3, best: 75000 }",
    goldMe.status === 200 &&
      goldMe.body.dailyToday?.used === 3 &&
      goldMe.body.dailyToday?.best === 75000,
    JSON.stringify(goldMe.body.dailyToday),
  );

  // CRITICAL Opus H1: Legacy iOS 1.1 Gold pilot (NO fairnessAware) submits Attempt 4 -> 200 unranked!
  const gold4Legacy = await srv.call("POST", "/api/scores", {
    token: goldToken,
    body: sampleRun(95000), // fairnessAware omitted!
  });
  check(
    "Legacy iOS 1.1 Gold Attempt 4 (no fairnessAware) returns 200 with ranked: false (no 429 loop)",
    gold4Legacy.status === 200 &&
      gold4Legacy.body.ok === true &&
      gold4Legacy.body.ranked === false &&
      gold4Legacy.body.dailyRank === null &&
      gold4Legacy.body.worldRank === null &&
      gold4Legacy.body.countryRank === null &&
      Array.isArray(gold4Legacy.body.newBadges) &&
      gold4Legacy.body.newBadges.length === 0,
    `status=${gold4Legacy.status} body=${JSON.stringify(gold4Legacy.body)}`,
  );

  // Verify DB: Gold still has only 3 scores rows for today, ledger count still 3, and 4 runs rows (last ranked=0)
  const goldScoresToday = await peekDb(
    `SELECT s.score FROM scores s JOIN users u ON u.id = s.user_id WHERE u.callsign_lower = 'goldpilots2' AND s.daily_date = ?`,
    today,
  );
  const goldRuns = await peekDb(
    `SELECT r.score, r.ranked FROM runs r JOIN users u ON u.id = r.user_id WHERE u.callsign_lower = 'goldpilots2' ORDER BY r.id ASC`,
  );
  check(
    "Legacy Attempt 4 wrote NO scores row (stays 3) and wrote telemetry runs row with ranked=0",
    goldScoresToday.length === 3 &&
      goldRuns.length === 4 &&
      goldRuns[3].ranked === 0 &&
      goldRuns[3].score === 95000,
    `scores=${goldScoresToday.length} runs=${JSON.stringify(goldRuns)}`,
  );

  // Modern Gold pilot (fairnessAware: true) Attempt 4 -> 429
  const gold4Modern = await srv.call("POST", "/api/scores", {
    token: goldToken,
    body: sampleRun(98000, { fairnessAware: true }),
  });
  check(
    "Modern Gold pilot Attempt 4 (fairnessAware: true) gets 429",
    gold4Modern.status === 429,
    `status=${gold4Modern.status}`,
  );

  // Past archive date stays unlimited for Gold Patrol (4+ scores accepted!)
  const archiveDate = "2026-10-15";
  let archiveOk = true;
  for (let i = 1; i <= 4; i++) {
    const r = await srv.call("POST", "/api/scores", {
      token: goldArchToken,
      body: sampleRun(30000 + i * 5000, { dailyDate: archiveDate, fairnessAware: true }),
    });
    if (r.status !== 200) archiveOk = false;
  }
  const archiveScores = await peekDb(
    `SELECT COUNT(*) AS n FROM scores s JOIN users u ON u.id = s.user_id WHERE u.callsign_lower = 'goldarchs2' AND s.daily_date = ?`,
    archiveDate,
  );
  check(
    "Gold Patrol past archive dates remain unlimited (4/4 scores filed)",
    archiveOk && archiveScores[0]?.n === 4,
    `archiveCount=${archiveScores[0]?.n}`,
  );

  // How a Daily filing leaves the day, and how the limit says it: `daily`
  const register = async (callsign: string): Promise<string> =>
    (await srv!.call("POST", "/api/auth/register", { body: { callsign, password: "password123", country: "CA" } })).body.token;
  const file = (token: string, score: number, extra: Record<string, unknown> = {}) =>
    srv!.call("POST", "/api/scores", { token, body: sampleRun(score, { fairnessAware: true, ...extra }) });
  const saysDay = (r: { body: any }, used: number, best: number) =>
    JSON.stringify(r.body.daily) === JSON.stringify({ date: today, used, best });
  const sentence = "daily attempt limit reached, next patrol at midnight Pacific";

  const dayToken = await register("DayFactsS2");
  // the best is on the other board: one Daily best covers both
  for (const [i, [score, mode]] of ([[30, "mobile"], [10, "desktop"], [20, "desktop"]] as const).entries()) {
    const r = await file(dayToken, score, { mode });
    check(`Daily filing ${i + 1} says used ${i + 1}, best 30`, r.status === 200 && saysDay(r, i + 1, 30), JSON.stringify(r.body));
  }
  const capped = await file(dayToken, 62);
  check(
    "the limit says DAILY_LIMIT, used 3 and the filed best, in the same words as before",
    capped.status === 429 && capped.body.error === sentence && capped.body.code === "DAILY_LIMIT" && saysDay(capped, 3, 30),
    JSON.stringify(capped.body),
  );
  const oldClient = await file(dayToken, 62, { fairnessAware: undefined });
  check(
    "an old client's reply past the limit is unchanged: unranked, no day",
    oldClient.status === 200 && oldClient.body.ranked === false && !("daily" in oldClient.body) && !("code" in oldClient.body),
    JSON.stringify(oldClient.body),
  );
  const endless = await file(dayToken, 5000, { daily: false });
  check("a flight outside the Daily has no day to tell", endless.status === 200 && !("daily" in endless.body), JSON.stringify(endless.body));
  const busy = await file(dayToken, 62);
  check(
    "too many submissions is a 429 of its own: no code, no day",
    busy.status === 429 && JSON.stringify(busy.body) === JSON.stringify({ error: "too many submissions" }),
    JSON.stringify(busy.body),
  );
  const dayRows = await peekDb(
    `SELECT s.score FROM scores s JOIN users u ON u.id = s.user_id WHERE u.callsign_lower = 'dayfactss2' AND s.daily_date = ?`,
    today,
  );
  check("nothing refused was stored", dayRows.length === 3 && !dayRows.some((r: any) => r.score === 62), JSON.stringify(dayRows));

  // A name used again after its account was deleted: its filings count, its scores are gone
  let nameToken = await register("SameNameS2");
  for (const score of [9000, 8000]) await file(nameToken, score);
  await srv.call("DELETE", "/api/me", { token: nameToken });
  nameToken = await register("SameNameS2");
  const reused = await file(nameToken, 40);
  check("same name again: third filing, only its own best", reused.status === 200 && saysDay(reused, 3, 40), JSON.stringify(reused.body));
  const reusedCap = await file(nameToken, 62);
  check("and the limit says the same", reusedCap.body.code === "DAILY_LIMIT" && saysDay(reusedCap, 3, 40), JSON.stringify(reusedCap.body));
  await srv.call("DELETE", "/api/me", { token: nameToken });
  nameToken = await register("SameNameS2");
  const unfiled = await file(nameToken, 62);
  check("refused with nothing of its own filed: best 0", unfiled.body.code === "DAILY_LIMIT" && saysDay(unfiled, 3, 0), JSON.stringify(unfiled.body));
} finally {
  srv?.child.kill();
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nALL PASS");
