// Share card: rows always inside the frame and above the footer; the logo slot
// is drawn (image, or canvas-path fallback when the SVG will not load).
import assert from "node:assert/strict";
import {
  MEDAL_WORD_COLOR,
  buildShareText,
  shareLastLine,
  SHARE_URL,
  effectiveShareFormat,
  useShareV2,
  SHARE_ROW_PITCH_MIN,
  SHARE_ROWS_BOTTOM_MAX,
  drawShareCard,
  shareRowLayout,
  type ShareStats,
} from "../src/share";
import {
  CARD_W,
  SHARE_MARGIN,
  STORY_HEIGHT,
  STORY_SAFE,
  drawShareCardV2,
  fitTextTo,
  fitTracePoints,
  shareCardV2Model,
  type ShareCardFormat,
} from "../src/shareCardV2";
import { DAILY_ATTEMPTS_KEY, loadDailyAttempts, patrolDayString, withServerDay } from "../src/save";

for (let n = 1; n <= 6; n++) {
  const l = shareRowLayout(n);
  assert.equal(l.ys.length, n, `${n} rows`);
  assert.ok(l.bottom <= SHARE_ROWS_BOTTOM_MAX, `${n} rows end at ${l.bottom}, past ${SHARE_ROWS_BOTTOM_MAX}`);
  assert.ok(l.bottom < 966 - 28, `${n} rows clear the footer`);
  assert.ok(l.bottom < 1024, `${n} rows inside the frame`);
  if (n > 1) assert.ok(l.pitch >= SHARE_ROW_PITCH_MIN, `${n} rows keep a readable pitch (${l.pitch})`);
  for (let i = 1; i < n; i++) assert.ok(l.ys[i] > l.ys[i - 1], "rows ascend");
}

// recording context
function fakeCtx() {
  const calls: Array<{ fn: string; args: unknown[] }> = [];
  const rec = (fn: string) => (...args: unknown[]) => {
    calls.push({ fn, args });
    return fn.startsWith("create") ? { addColorStop() {} } : undefined;
  };
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (t, k: string) => (k in t ? t[k] : rec(k)),
    set: (t, k: string, v) => ((t[k] = v), true),
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

const full: ShareStats = {
  dayNumber: 108,
  score: 61204,
  time: 47,
  maxMultiplier: 9,
  rank: 14,
  attempt: 1,
  mutatorNames: ["BLACKOUT", "GIANTS"],
  medal: "silver",
};
const img = {} as CanvasImageSource;

// 6 rows: every fillText row baseline plus descender stays above the max
{
  const { ctx, calls } = fakeCtx();
  drawShareCard(ctx, full, { medalImg: img, markImg: img });
  const ys = calls.filter((c) => c.fn === "fillText").map((c) => c.args[2] as number);
  const rowYs = ys.filter((y) => y >= 360 && y < 940);
  assert.ok(Math.max(...rowYs) <= SHARE_ROWS_BOTTOM_MAX, "drawn rows end above the footer");
  // logo image drawn in the slot (x 112, y 126)
  const logo = calls.find((c) => c.fn === "drawImage" && c.args[1] === 112 && c.args[2] === 126);
  assert.ok(logo, "logo image drawn in the empty slot");
}

// fallback: no image -> ring arcs + core drawn with paths, no drawImage for the mark
{
  const { ctx, calls } = fakeCtx();
  drawShareCard(ctx, { ...full, medal: null, rank: null, mutatorNames: undefined }, { medalImg: null, markImg: null });
  assert.equal(calls.filter((c) => c.fn === "drawImage").length, 0, "no image calls on fallback");
  assert.ok(calls.filter((c) => c.fn === "arc").length >= 5, "four ring segments and the core drawn");
  assert.ok(calls.some((c) => c.fn === "fill"), "core filled");
}

// --- medal word colors (v1 nit): silver and copper are not gold ---
{
  assert.equal(MEDAL_WORD_COLOR.silver, "#d7d7d7");
  assert.equal(MEDAL_WORD_COLOR.copper, "#cd7f32");
  for (const tier of ["gold", "silver", "copper"] as const) {
    // fillStyle is assigned, not called: record it through a setter
    const styles: unknown[] = [];
    const sctx = new Proxy({} as Record<string, unknown>, {
      get: (t, k: string) => (k in t ? t[k] : () => ({ addColorStop() {} })),
      set: (t, k: string, v) => (k === "fillStyle" && styles.push(v), (t[k] = v), true),
    }) as unknown as CanvasRenderingContext2D;
    drawShareCard(sctx, { ...full, medal: tier }, { medalImg: null, markImg: null });
    assert.ok(styles.includes(MEDAL_WORD_COLOR[tier]), `v1 medal row uses the ${tier} color`);
  }
}

// --- v2 model: every box inside the frame and the story safe zones ---
function track(n: number, spread = 1): Array<[number, number]> {
  return Array.from({ length: n }, (_, i) => [500 + Math.sin(i / 9) * 300 * spread, 900 - (i / n) * 800 * spread] as [number, number]);
}
function withTrace(base: ShareStats, n = 120): ShareStats {
  const pts = track(n);
  const death = pts[pts.length - 1];
  return {
    ...base,
    trace: { points: pts, death, project: (x: number, y: number) => [x, y] },
    kills: 41,
    grazes: 12,
    causeLabel: "Rammed by a Lancer at 1:12",
  };
}
const longNames = ["RED ALERT", "BLACKOUT + GIANTS + HOWLERS + SKYFALL", "A".repeat(80)];
const variants: ShareStats[] = [];
for (const rank of [null, 3, 12345]) {
  for (const medal of [null, "gold", "silver", "copper"] as const) {
    for (const names of [undefined, ...longNames.map((n) => [n])]) {
      for (const score of [0, 999, 129848, 1129848, 12345678]) {
        variants.push({
          ...full,
          rank,
          medal,
          mutatorNames: names,
          score,
          time: 3599,
          maxMultiplier: 12.5,
          preview: score === 999,
        });
      }
    }
  }
}
for (const fmt of ["square", "story"] as ShareCardFormat[]) {
  const h = fmt === "story" ? STORY_HEIGHT : CARD_W;
  for (const v of variants) {
    for (const stats of [withTrace(v), { ...v, kills: 3 }, { ...withTrace(v), causeLabel: undefined }]) {
      const m = shareCardV2Model(stats, fmt);
      assert.equal(m.w, CARD_W);
      assert.equal(m.h, h);
      for (const b of m.boxes) {
        assert.ok(b.x >= SHARE_MARGIN - 1, `${fmt} ${b.id} left ${b.x}`);
        assert.ok(b.x + b.w <= CARD_W - SHARE_MARGIN + 1, `${fmt} ${b.id} right ${b.x + b.w} (${stats.score}, ${stats.rank})`);
        assert.ok(b.y >= m.contentTop - 1, `${fmt} ${b.id} top ${b.y}`);
        assert.ok(b.y + b.h <= m.contentBottom + 1, `${fmt} ${b.id} bottom ${b.y + b.h}`);
        if (fmt === "story") {
          assert.ok(b.y >= STORY_SAFE.top, `story ${b.id} in the top ${STORY_SAFE.top} zone`);
          assert.ok(b.y + b.h <= STORY_HEIGHT - STORY_SAFE.bottom, `story ${b.id} in the bottom ${STORY_SAFE.bottom} zone`);
        }
      }
      // the stats row never runs into the footer
      const lastCol = m.stats[m.stats.length - 1].value;
      const colEnd = lastCol.x + lastCol.text.length * lastCol.size * 0.56;
      assert.ok(colEnd < m.footer.x - m.footer.text.length * m.footer.size * 0.56, `${fmt} stats clear the footer`);
      // trace points all inside the trace box, death among them
      if (m.trace.points) {
        const b = m.trace.box;
        for (const [x, y] of m.trace.points) {
          assert.ok(x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h, `${fmt} trace point inside the art box`);
        }
        assert.ok(m.trace.death, "death mark kept");
      } else {
        assert.ok(m.trace.markBox, "lobby share draws the big mark");
      }
      // score hero is the biggest text
      assert.ok(m.score.size >= 80, "score stays a hero");
    }
  }
}

// trace fit: uniform scale, centered, tiny flights are not blown up
{
  const box = { x: 72, y: 200, w: 936, h: 500 };
  const out = fitTracePoints([[0, 0], [100, 0], [100, 50]], box);
  const xs = out.map((p) => p[0]);
  const ys = out.map((p) => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  assert.ok(Math.abs(cx - (box.x + box.w / 2)) < 0.01, "centered");
  assert.ok(Math.max(...xs) - Math.min(...xs) <= 100 * 2.2 + 0.01, "scale capped");
  assert.ok(Math.min(...ys) >= box.y && Math.max(...ys) <= box.y + box.h);
  const dot = fitTracePoints([[5, 5], [5, 5]], box);
  assert.ok(Number.isFinite(dot[0][0]) && Number.isFinite(dot[0][1]), "degenerate trace is finite");
}
assert.ok(fitTextTo("X".repeat(200), 26, 0, 500).endsWith("…"));
assert.equal(fitTextTo("SHORT", 26, 0, 500), "SHORT");

// without a trace: the lobby share gets the big ORION mark, no trace points
{
  const m = shareCardV2Model(full, "square");
  assert.equal(m.trace.points, null);
  assert.ok(m.trace.markBox && m.trace.markBox.w >= 300, "big mark");
  const { ctx, calls } = fakeCtx();
  drawShareCardV2(ctx, m, { medalImg: img, markImg: img, markFallback: () => {} });
  assert.ok(calls.filter((c) => c.fn === "drawImage").length >= 3, "mark x2 and medal drawn");
}

// drawing with a trace runs against a recording context, with and without images
for (const fmt of ["square", "story"] as ShareCardFormat[]) {
  const m = shareCardV2Model(withTrace(full), fmt);
  const a = fakeCtx();
  drawShareCardV2(a.ctx, m, { medalImg: img, markImg: img, markFallback: () => {} });
  assert.ok(a.calls.some((c) => c.fn === "quadraticCurveTo"), "trace curve drawn");
  assert.ok(a.calls.some((c) => c.fn === "fillText" && c.args[0] === "61,204"), "hero score drawn");
  let fell = 0;
  const b = fakeCtx();
  drawShareCardV2(b.ctx, m, { medalImg: null, markImg: null, markFallback: () => void fell++ });
  assert.equal(fell, 1, "mark fallback used once");
}

// --- switches: off = today's card; stories need shareV2 and stories ---
{
  assert.equal(useShareV2(full), false, "no params: v1");
  assert.equal(useShareV2({ ...full, resultParams: null }), false);
  assert.equal(useShareV2({ ...full, resultParams: { shareV2: false } }), false);
  assert.equal(useShareV2({ ...full, resultParams: { shareV2: true } }), true);
  assert.equal(effectiveShareFormat(full, "story"), "square", "story falls back to square with no params");
  assert.equal(effectiveShareFormat({ ...full, resultParams: { shareV2: true } }, "story"), "square", "stories off");
  assert.equal(effectiveShareFormat({ ...full, resultParams: { stories: true } }, "story"), "square", "stories alone is not enough");
  assert.equal(effectiveShareFormat({ ...full, resultParams: { shareV2: true, stories: true } }, "story"), "story");
  assert.equal(effectiveShareFormat({ ...full, resultParams: { shareV2: true, stories: true } }, "square"), "square");
}

// --- attempt line: left out when the attempt is unknown (0) or the run was a preview ---
{
  const attemptLines = (s: ShareStats) => buildShareText(s).split("\n").filter((l) => /attempt/.test(l));
  assert.deepEqual(attemptLines(full), ["attempt 1/3"]);
  assert.deepEqual(attemptLines({ ...full, attempt: 9, maxAttempts: 5 }), ["attempt 5/5"], "never past the cap");
  assert.deepEqual(attemptLines({ ...full, preview: true }), []);
  const unknown = buildShareText({ ...full, attempt: 0 });
  assert.equal(unknown, buildShareText(full).replace("attempt 1/3\n", ""), "only that line goes");
}

// --- time 0 = a best this device never measured: no time, no peak, in the text and on both cards ---
{
  const unknown: ShareStats = { ...full, time: 0, maxMultiplier: 1, attempt: 0 };
  // a real flight with a ×1.0 peak, and one that was refused (attempt 0): both keep their details
  const real: ShareStats[] = [{ ...full, maxMultiplier: 1 }, { ...full, maxMultiplier: 1, attempt: 0, rank: null, medal: null }];
  const v1 = (s: ShareStats): unknown[] => {
    const { ctx, calls } = fakeCtx();
    drawShareCard(ctx, s, { medalImg: img, markImg: img });
    return calls.filter((c) => c.fn === "fillText").map((c) => c.args[0]);
  };
  assert.ok(!/⏱|0:00|peak/.test(buildShareText(unknown)), "text: no time or peak");
  assert.ok(buildShareText(unknown).includes("61,204 pts  ·  🏆 #14 today"), "text: score and rank stay");
  const drawn = v1(unknown);
  for (const gone of ["SURVIVED", "0:00", "PEAK", "×1.0"]) assert.ok(!drawn.includes(gone), `v1: no ${gone}`);
  for (const kept of ["SCORE", "61,204", "RANK", "#14 today", "MEDAL"]) assert.ok(drawn.includes(kept), `v1: ${kept} stays`);
  for (const s of real) {
    assert.ok(/⏱ 0:47 .*×1\.0 peak/.test(buildShareText(s)), "text: real details stay");
    for (const kept of ["SURVIVED", "0:47", "PEAK", "×1.0"]) assert.ok(v1(s).includes(kept), `v1: real ${kept} stays`);
  }
  for (const fmt of ["square", "story"] as ShareCardFormat[]) {
    const labels = (s: ShareStats) => shareCardV2Model(s, fmt).stats.map((c) => `${c.label.text} ${c.value.text}`);
    assert.deepEqual(labels(unknown), ["RANK #14"], `v2 ${fmt}: only the rank`);
    assert.deepEqual(labels({ ...unknown, rank: null }), [], `v2 ${fmt}: nothing made up`);
    for (const s of real) assert.deepEqual(labels(s).slice(0, 2), ["SURVIVED 0:47", "PEAK ×1.0"], `v2 ${fmt}: real details stay`);
    for (const rank of [14, null]) {
      const m = shareCardV2Model({ ...unknown, rank }, fmt);
      assert.deepEqual({ rule: m.rule, score: m.score, footer: m.footer }, (({ rule, score, footer }) => ({ rule, score, footer }))(shareCardV2Model({ ...full, rank }, fmt)), `v2 ${fmt}: the rest does not move`);
      const { ctx, calls } = fakeCtx();
      drawShareCardV2(ctx, m, { medalImg: img, markImg: img, markFallback: () => {} });
      assert.ok(!calls.some((c) => c.fn === "fillText" && /SURVIVED|PEAK|0:00|×/.test(String(c.args[0]))), `v2 ${fmt}: not drawn`);
    }
  }
}

// --- challenge link (ui.challenge): absent fields = today's output, byte for byte ---
{
  const lines = buildShareText(full).split("\n");
  assert.equal(lines[lines.length - 1], SHARE_URL, "no challengeUrl: plain last line");
  assert.equal(buildShareText({ ...full, challengeUrl: null, versus: null }), buildShareText(full), "null fields = absent");
  assert.equal(
    buildShareText({ ...full, versus: { callsign: "GLINT", delta: 5, targetScore: 9 } }),
    buildShareText(full),
    "versus without a link changes no text",
  );
  const url = "https://surviveorion.com/c/7KQ2MXA";
  assert.equal(shareLastLine({ ...full, challengeUrl: url }), `Beat it: ${url}`);
  const win = { callsign: "GLINT", delta: 12480, targetScore: 1463185 };
  const lose = { callsign: "GLINT", delta: -1204, targetScore: 1463185 };
  assert.equal(shareLastLine({ ...full, challengeUrl: url, versus: win }), `Beat GLINT's 1,463,185. Your move: ${url}`);
  assert.equal(shareLastLine({ ...full, challengeUrl: url, versus: lose }), `GLINT is 1,204 ahead. Beat me: ${url}`);
  assert.equal(
    shareLastLine({ ...full, challengeUrl: url, versus: { callsign: "GLINT", delta: 0, targetScore: 9 } }),
    `Dead even with GLINT. Beat me: ${url}`,
    "tie reads Dead even, from the single COPY table",
  );
  const t = buildShareText({ ...full, challengeUrl: url });
  assert.ok(!t.includes(`\n${SHARE_URL}`), "challenge line replaces the plain URL");
  assert.equal(t.split("\n").slice(0, -1).join("\n"), buildShareText(full).split("\n").slice(0, -1).join("\n"), "card lines unchanged");
  assert.ok(!/[–—!]/.test(t), "no dashes or exclamation marks");

  for (const fmt of ["square", "story"] as ShareCardFormat[]) {
    const base = withTrace(full);
    const a = JSON.stringify(shareCardV2Model(base, fmt));
    assert.equal(JSON.stringify(shareCardV2Model({ ...base, challengeUrl: url }, fmt)), a, `${fmt} model unchanged by url alone`);
    assert.ok(!("versus" in shareCardV2Model(base, fmt)), "no versus key when absent");
    const h = fmt === "story" ? STORY_HEIGHT : CARD_W;
    for (const v of [win, lose, { callsign: "X".repeat(60), delta: 1234567890, targetScore: 5 }]) {
      for (const stats of [base, { ...base, causeLabel: undefined }, { ...base, medal: null as null }]) {
        const m = shareCardV2Model({ ...stats, versus: v }, fmt);
        assert.ok(m.versus, "versus row present");
        assert.ok(m.versus.text.startsWith("VS "), "reads VS NAME");
        assert.ok(m.versus.text.includes(v.delta >= 0 ? "+" : "-"), "signed gap");
        assert.equal(m.h, h);
        for (const b of m.boxes) {
          assert.ok(b.x >= SHARE_MARGIN - 1 && b.x + b.w <= CARD_W - SHARE_MARGIN + 1, `${fmt} ${b.id} inside margins`);
          assert.ok(b.y >= m.contentTop - 1 && b.y + b.h <= m.contentBottom + 1, `${fmt} ${b.id} inside content`);
          if (fmt === "story") assert.ok(b.y >= STORY_SAFE.top && b.y + b.h <= STORY_HEIGHT - STORY_SAFE.bottom, `story ${b.id} safe`);
        }
        const vb = m.boxes.find((b) => b.id === "versus")!;
        const sb = m.boxes.find((b) => b.id === "score")!;
        assert.ok(vb.y >= sb.y + sb.h - 1, "versus sits below the score");
        assert.ok(vb.y + vb.h <= m.rule.y, "versus above the stats rule");
        const d = fakeCtx();
        drawShareCardV2(d.ctx, m, { medalImg: img, markImg: img, markFallback: () => {} });
        assert.ok(d.calls.some((c) => c.fn === "fillText" && c.args[0] === m.versus!.text), "versus row drawn");
      }
    }
  }
  // v1 card ignores versus
  const c1 = fakeCtx();
  drawShareCard(c1.ctx, full, { medalImg: img, markImg: img });
  const c2 = fakeCtx();
  drawShareCard(c2.ctx, { ...full, versus: { callsign: "GLINT", delta: 5, targetScore: 9 } }, { medalImg: img, markImg: img });
  assert.deepEqual(c2.calls, c1.calls, "v1 card draws identically with versus");
}

// --- Slice 3: Share Card V2 callsign + chamfered Hull Line outer frame ---
{
  for (const fmt of ["square", "story"] as ShareCardFormat[]) {
    const base = withTrace(full);
    const noCs = shareCardV2Model(base, fmt);
    assert.ok(!("callsign" in noCs), `${fmt}: no callsign key when absent`);
    assert.ok(noCs.frame.w > 0 && noCs.frame.h > 0 && noCs.frame.chamfer === 24, `${fmt}: chamfered outer frame geometry present`);
    assert.ok(noCs.frame.x < SHARE_MARGIN && noCs.frame.x + noCs.frame.w > CARD_W - SHARE_MARGIN, `${fmt}: outer frame wraps content margins`);

    for (const cs of ["NovaFox", "A".repeat(40)]) {
      const m = shareCardV2Model({ ...base, callsign: cs }, fmt);
      assert.ok(m.callsign, `${fmt}: callsign present`);
      assert.equal(m.callsign.align, "right");
      for (const b of m.boxes) {
        assert.ok(b.x >= SHARE_MARGIN - 1 && b.x + b.w <= CARD_W - SHARE_MARGIN + 1, `${fmt} ${b.id} with callsign inside margins`);
        assert.ok(b.y >= m.contentTop - 1 && b.y + b.h <= m.contentBottom + 1, `${fmt} ${b.id} with callsign inside content`);
        if (fmt === "story") assert.ok(b.y >= STORY_SAFE.top && b.y + b.h <= STORY_HEIGHT - STORY_SAFE.bottom, `story ${b.id} with callsign safe`);
      }
      const wmBox = m.boxes.find((b) => b.id === "wordmark")!;
      const csBox = m.boxes.find((b) => b.id === "callsign")!;
      assert.ok(csBox.x >= wmBox.x + wmBox.w, `${fmt}: callsign clears wordmark`);

      const d = fakeCtx();
      drawShareCardV2(d.ctx, m, { medalImg: img, markImg: img, markFallback: () => {} });
      assert.ok(d.calls.some((c) => c.fn === "fillText" && c.args[0] === m.callsign!.text), `${fmt}: callsign drawn`);
      // Outer frame draws closed chamfer polygon + gold corner accents (at least 2 stroke calls beyond trace)
      const strokeCount = d.calls.filter((c) => c.fn === "stroke").length;
      assert.ok(strokeCount >= 2, `${fmt}: outer frame and gold corner accents stroked`);
    }
  }
}

// --- a best learned from the profile is points only: nothing of the 260 it replaces goes with the 420 ---
{
  const here = { score: 260, time: 25, maxMultiplier: 2, rank: 2, attempt: 1 };
  const day = { date: "2026-12-18", used: 1, best: here };
  const raised = withServerDay(day, { used: 3, best: 420 }).best!;
  // no attempt is known for points alone (release-save-decisions, D2: 0 = unknown, left out of the share); QA took the count, 3
  assert.deepEqual(raised, { score: 420, time: 0, maxMultiplier: 1, rank: null, attempt: 0 });
  for (const best of [260, 200]) assert.deepEqual(withServerDay(day, { used: 3, best }).best, here, "an equal or better local best keeps its own");

  const url = "https://surviveorion.com";
  const known = { ...raised, time: 25, attempt: 1 };
  assert.equal(buildShareText({ ...raised, dayNumber: 158 }), `ORION Patrol #158\n420 pts\n${url}`);
  assert.equal(buildShareText({ ...raised, dayNumber: 158, rank: 7 }), `ORION Patrol #158\n420 pts  ·  🏆 #7 today\n${url}`);
  assert.equal(buildShareText({ ...known, dayNumber: 158 }), `ORION Patrol #158\n⏱ 0:25  ·  420 pts  ·  ×1.0 peak\nattempt 1/3\n${url}`, "a real ×1 shows");

  const rows = (s: ShareStats): unknown[] => {
    const { ctx, calls } = fakeCtx();
    drawShareCard(ctx, s, { medalImg: img, markImg: img });
    return calls.filter((c) => c.fn === "fillText").map((c) => c.args[0]).slice(2, -1);
  };
  assert.deepEqual(rows({ ...raised, dayNumber: 158 }), ["SCORE", "420"]);
  assert.deepEqual(rows({ ...known, dayNumber: 158 }), ["SCORE", "420", "SURVIVED", "0:25", "PEAK", "×1.0"]);
  for (const fmt of ["square", "story"] as ShareCardFormat[]) {
    const labels = (s: ShareStats): string[] => shareCardV2Model(s, fmt).stats.map((c) => c.label.text);
    assert.deepEqual(labels({ ...raised, dayNumber: 158 }), [], `${fmt}: no stats`);
    assert.deepEqual(labels({ ...raised, dayNumber: 158, rank: 7 }), ["RANK"], `${fmt}: rank alone`);
    assert.deepEqual(labels({ ...known, dayNumber: 158 }), ["SURVIVED", "PEAK"], fmt);
  }

  // The app saves the day through Swift, which leaves a nil rank out of the JSON.
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  let stored = "";
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k: string) => (k === DAILY_ATTEMPTS_KEY ? stored : null), setItem: () => assert.fail("a read never writes") },
  });
  try {
    const today = { date: patrolDayString(), used: 3, owner: "orbit", ownerSince: 1234000 };
    const read = (best?: object | null) => {
      stored = JSON.stringify({ ...today, best });
      return loadDailyAttempts();
    };
    for (const best of [raised, { ...known, rank: null }]) {
      const back = read({ ...best, rank: undefined });
      assert.ok(!stored.includes("rank"), "the fixture has no rank key");
      assert.deepEqual(back, { ...today, best }, "a rank left out reads as none");
      const s = { ...back.best!, dayNumber: 158 };
      assert.ok(!buildShareText(s).includes("today"));
      assert.ok(!rows(s).includes("RANK"));
      for (const fmt of ["square", "story"] as ShareCardFormat[]) {
        assert.ok(!shareCardV2Model(s, fmt).stats.some((c) => c.label.text === "RANK"), fmt);
      }
    }
    for (const best of [raised, here]) assert.deepEqual(read(best), { ...today, best }, "a null or numbered rank stays");
    for (const best of [undefined, null]) assert.deepEqual(read(best), { ...today, best: null }, "no best stays none");
  } finally {
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
}

console.log("PASS test-share-card");
