/**
 * Slice 3 (Visual Spectacle, Game Feel & Audio Essentials) unit tests.
 * Pure Node test, no DOM required. Run: npx tsx scripts/test-juice.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AudioSystem, needsAudioResume } from "../src/audio";
import { DEFAULT_GOLDEN_RIBBON, TRAIL_COSMETICS, resolveShipTrail } from "../src/cosmetics";
import { getMutatorById } from "../src/mutators";
import { PARTICLE_CAP, Particles } from "../src/particles";
import { MICRO_SHAKE_MAX_PX, getDroneStamps, lerpAngleShort, microShakePx } from "../src/render";
import { effectiveScreenShake, hasSavedScreenShake, loadSettings } from "../src/save";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string): string => fs.readFileSync(path.join(root, rel), "utf8");

// --- 1. Fixed ring-buffer Particles (cap 320, zero splice(), streak/shard/flash kinds) ---
{
  const src = read("src/particles.ts");
  assert.ok(!src.includes(".splice("), "Particles has zero splice() calls");
  assert.equal(PARTICLE_CAP, 320, "PARTICLE_CAP is 320");

  const ps = new Particles();
  ps.burst(0, 0, ["#ffd700"], 200, 5, 1.0, 0.1, "streak");
  ps.burst(1, 1, ["#9fe8ff"], 200, 4, 1.0, 0.1, "shard");
  ps.impactFlash(2, 2, 0.5, "#fff7e0");
  assert.equal(ps.count, PARTICLE_CAP, "ring buffer never exceeds cap 320");

  const kinds = ps.activeKinds();
  assert.ok(kinds.includes("streak"), "stores streak particles");
  assert.ok(kinds.includes("shard"), "stores shard particles");
  assert.ok(kinds.includes("flash"), "stores flash particles");

  // Recording context verifies streakMode ON draws strokes (streaks), polygons (shards), and flash discs,
  // while streakMode OFF falls back strictly to legacy circles and skips flashes.
  const makeRec = () => {
    const ops: string[] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (t, k: string) => (k in t ? t[k] : (..._a: unknown[]) => void ops.push(k)),
      set: (t, k: string, v) => ((t[k] = v), true),
    }) as unknown as CanvasRenderingContext2D;
    return { ctx, ops };
  };

  const p2 = new Particles();
  p2.burst(0, 0, ["#ffd700"], 3, 6, 0.5, 0.1, "streak");
  p2.burst(0, 0, ["#9fe8ff"], 2, 4, 0.5, 0.1, "shard");
  p2.impactFlash(0, 0, 0.4, "#fff7e0");

  const onRec = makeRec();
  p2.draw(onRec.ctx, undefined, true);
  assert.ok(onRec.ops.includes("stroke"), "streakMode ON strokes spark streaks");
  assert.ok(onRec.ops.includes("lineTo"), "streakMode ON draws shard polygons and streak segments");
  assert.ok(onRec.ops.includes("arc"), "streakMode ON draws impact flash disc");

  const offRec = makeRec();
  p2.draw(offRec.ctx, undefined, false);
  assert.ok(!offRec.ops.includes("stroke"), "streakMode OFF does not stroke streaks");
  assert.ok(!offRec.ops.includes("lineTo"), "streakMode OFF uses legacy circles only");
  assert.equal(offRec.ops.filter((o) => o === "arc").length, 5, "streakMode OFF skips flash disc and draws 5 circles");

  // Flash expires in ~2 frames (0.04s), leaving the 5 burst particles
  p2.update(0.05);
  assert.equal(p2.count, 5, "impact flash expires in 2 frames");
  p2.update(1.0);
  assert.equal(p2.count, 0, "all particles expire cleanly");
}

// --- 2. Default Golden Flight Ribbon resolution + shortest-arc ship angle lerp ---
{
  assert.equal(DEFAULT_GOLDEN_RIBBON.life, 0.38);
  assert.equal(DEFAULT_GOLDEN_RIBBON.width, 0.13);
  assert.equal(DEFAULT_GOLDEN_RIBBON.style, "ribbon");
  assert.equal(resolveShipTrail(null, false), null, "defaultRibbon OFF: Hull Gold draws no extra wake");
  assert.equal(resolveShipTrail(null, true), DEFAULT_GOLDEN_RIBBON, "defaultRibbon ON: Hull Gold draws Golden Flight Ribbon");
  assert.equal(resolveShipTrail(TRAIL_COSMETICS.flare, true), TRAIL_COSMETICS.flare, "equipped ladder trail wins over default ribbon");
  assert.equal(resolveShipTrail(TRAIL_COSMETICS.comet, false), TRAIL_COSMETICS.comet, "equipped ladder trail draws even with defaultRibbon OFF");
  // Ladder ribbons remain richer than default Golden Flight Ribbon
  assert.ok(TRAIL_COSMETICS.flare.life > DEFAULT_GOLDEN_RIBBON.life && TRAIL_COSMETICS.flare.width > DEFAULT_GOLDEN_RIBBON.width);

  // Shortest-arc lerp across +/- PI boundary (from +3.10 to -3.10 is +0.083 rad, not -6.20 rad)
  const mid = lerpAngleShort(3.1, -3.1, 0.5);
  assert.ok(Math.abs(Math.abs(mid) - Math.PI) < 0.05, `lerpAngleShort crosses +/-PI cleanly (got ${mid})`);
}

// --- 3. Micro-shake curve + fresh-profile default honoring explicit false ---
{
  assert.equal(MICRO_SHAKE_MAX_PX, 3.5);
  assert.equal(microShakePx(0), 0);
  assert.equal(microShakePx(0.005), 0);
  assert.ok(microShakePx(0.35) < microShakePx(0.7) * 0.5, "squared trauma softens mid-level shakes");
  assert.ok(Math.abs(microShakePx(0.7) - 3.5) < 1e-9 && Math.abs(microShakePx(2.0) - 3.5) < 1e-9, "microShakePx caps at 3.5px");

  // Fake localStorage for save.ts tests
  const store = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };

  // Fresh profile: defaults false when flag OFF, true when flag ON
  assert.equal(hasSavedScreenShake(), false);
  assert.equal(loadSettings({ microShakeDefault: false }).screenShake, false);
  assert.equal(loadSettings({ microShakeDefault: true }).screenShake, true);
  assert.equal(effectiveScreenShake({ screenShake: false }, false, true), true);

  // Explicitly saved false is strictly honored even when microShakeDefault is ON
  store.set("orion.settings", JSON.stringify({ sound: true, screenShake: false }));
  assert.equal(hasSavedScreenShake(), true);
  assert.equal(loadSettings({ microShakeDefault: true }).screenShake, false, "saved screenShake:false strictly honored");
  assert.equal(effectiveScreenShake({ screenShake: false }, true, true), false);

  // Saved settings without screenShake key still get default when flag ON
  store.set("orion.settings", JSON.stringify({ sound: true }));
  assert.equal(hasSavedScreenShake(), false);
  assert.equal(loadSettings({ microShakeDefault: true }).screenShake, true);
}

// --- 4. Offscreen drone stamps headless guard + on-brand assembly halos ---
{
  assert.equal(getDroneStamps(), null, "getDroneStamps returns null safely in Node (no document)");
  const renderSrc = read("src/render.ts");
  assert.ok(!renderSrc.includes("#cc77ff"), "off-brand purple wheel halo removed");
  assert.ok(!renderSrc.includes("#ffaa33"), "off-brand orange lance halo removed");
}

// --- 5. AudioContext "interrupted" resume + ui.audio essentials ---
{
  assert.equal(needsAudioResume("suspended"), true);
  assert.equal(needsAudioResume("interrupted"), true);
  assert.equal(needsAudioResume("running"), false);
  assert.equal(needsAudioResume("closed"), false);
  assert.equal(needsAudioResume(undefined), false);

  function makeFakeAudioCtx(initialState: string) {
    let time = 1.0;
    const log = {
      resumes: 0,
      compressors: 0,
      buffersCreated: 0,
      bufferSources: 0,
      biquadFilters: 0,
      linearRamps: 0,
      connections: [] as Array<[string, string]>,
    };
    const mkParam = () => ({
      value: 0,
      setValueAtTime() {},
      linearRampToValueAtTime() {
        log.linearRamps++;
      },
      exponentialRampToValueAtTime() {},
      setTargetAtTime() {},
    });
    const mkNode = (tag: string) => ({
      tag,
      gain: mkParam(),
      frequency: mkParam(),
      Q: mkParam(),
      threshold: mkParam(),
      knee: mkParam(),
      ratio: mkParam(),
      attack: mkParam(),
      release: mkParam(),
      type: "",
      buffer: null as unknown,
      loop: false,
      connect(dest: { tag?: string }) {
        log.connections.push([tag, dest?.tag ?? "dest"]);
        return dest;
      },
      disconnect() {},
      start() {},
      stop() {},
    });
    const ctx = {
      state: initialState,
      sampleRate: 48000,
      get currentTime() {
        return time;
      },
      setCurrentTime(t: number) {
        time = t;
      },
      destination: mkNode("destination"),
      resume() {
        log.resumes++;
        ctx.state = "running";
        return Promise.resolve();
      },
      createGain: () => mkNode("gain"),
      createDynamicsCompressor: () => {
        log.compressors++;
        return mkNode("compressor");
      },
      createMediaStreamDestination: () => ({ ...mkNode("capture"), stream: {} }),
      createBuffer: (_ch: number, len: number, sr: number) => {
        log.buffersCreated++;
        const buf = new Float32Array(len);
        return { duration: len / sr, getChannelData: () => buf };
      },
      createBufferSource: () => {
        log.bufferSources++;
        return mkNode("bufferSource");
      },
      createBiquadFilter: () => {
        log.biquadFilters++;
        return mkNode("biquad");
      },
      createOscillator: () => mkNode("osc"),
    };
    return { ctx: ctx as unknown as AudioContext & { state: string; setCurrentTime(t: number): void }, log };
  }

  // Test iOS "interrupted" resume + ui.audio ON (compressor, sharedNoise, killVoiceLimit, filteredSynths)
  const audio = new AudioSystem();
  audio.setAudioParams({ compressor: true, sharedNoise: true, killVoiceLimit: 4, filteredSynths: true });
  const fake = makeFakeAudioCtx("interrupted");
  audio.unlock(fake.ctx);
  assert.equal(fake.log.resumes, 1, "unlock resumes interrupted AudioContext");
  assert.equal(fake.log.compressors, 1, "compressor node created");
  assert.ok(fake.log.connections.some(([a, b]) => a === "compressor" && b === "gain"), "compressor wired ahead of master");

  // Re-enter interrupted state (phone call / backgrounding) -> resume() recovers it
  fake.ctx.state = "interrupted";
  audio.resume();
  assert.equal(fake.log.resumes, 2, "resume() recovers interrupted AudioContext");

  // Shared noise + killVoiceLimit: 20 droneKill() calls in same instant emit only 4 voices and create 0 extra buffers
  const buffersAfterUnlock = fake.log.buffersCreated;
  const sourcesBefore = fake.log.bufferSources;
  for (let i = 0; i < 20; i++) audio.droneKill();
  assert.equal(fake.log.bufferSources - sourcesBefore, 4, "killVoiceLimit caps 20 simultaneous kills to 4 voices");
  assert.equal(fake.log.buffersCreated, buffersAfterUnlock, "sharedNoise reuses pre-generated buffer with zero per-kill allocations");

  // After 100ms window passes, voices are allowed again
  fake.ctx.setCurrentTime(1.15);
  audio.droneKill();
  assert.equal(fake.log.bufferSources - sourcesBefore, 5, "killVoiceLimit reopens after 100ms window");

  // Filtered synths: sawtooth tone adds lowpass BiquadFilterNode + 3ms linear attack ramp
  const filtersBefore = fake.log.biquadFilters;
  const rampsBefore = fake.log.linearRamps;
  audio.pulseFire(); // sawtooth + noiseBurst
  assert.ok(fake.log.biquadFilters - filtersBefore >= 2, "filteredSynths routes sawtooth through lowpass BiquadFilterNode");
  assert.ok(fake.log.linearRamps > rampsBefore, "filteredSynths applies 3ms attack ramp");
}

// --- 6. Brand & copy cleanup guards ---
{
  const lobbyCss = read("src/styles/lobby.css");
  assert.ok(!lobbyCss.includes("v3-drift"), "lobby v3 animated nebula removed");
  assert.ok(!lobbyCss.includes("rgba(196, 30, 58, 0.3)"), "lobby v3 crimson nebula blob removed");

  const resultCss = read("src/styles/result.css");
  assert.ok(!resultCss.includes("--orion-power-pulse"), ".rv-hot no longer uses off-brand pulse orange");

  const gw = getMutatorById("great-wall")!;
  assert.ok(!/\benemy\b/i.test(gw.briefing), "GREAT WALL briefing avoids banned 'enemy'");
  assert.ok(/\bswarm\b/i.test(gw.briefing), "GREAT WALL briefing uses 'swarm'");
}

console.log("PASS test-juice");
