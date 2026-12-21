#!/usr/bin/env node
/**
 * Build the ORION Flight Lab as ONE self-contained, double-clickable HTML file.
 *
 *   node scripts/build-flight-lab.mjs [--out /abs/path.html]
 *
 * - Bundles src/flightLab/main.ts (the real engine plus the lab layer) as a
 *   classic IIFE with the esbuild that tsx already ships (no install, no
 *   Vite, nothing written into dist/ or the repo).
 * - Inlines the lab CSS, the brand logo SVG and both Rajdhani weights as
 *   data: URIs. No CDN, no ES-module imports, no fetch.
 * - Embeds Orion's original score (Flight Lab 04): the full bytes of three
 *   public/music files, exactly the ones src/audio.ts plays (menu, game bed,
 *   game over), as data:audio/mpeg;base64 strings in place of the
 *   __ORION_TRACK_*__ placeholders in src/flightLab/labMusic.ts. The CSP
 *   allows media from data: only. The page is verified BEFORE the audio goes
 *   in, so no regex ever scans the base64; the audio is then checked byte for
 *   byte against its source file.
 * - Sandboxes the page at build time: storage reads and writes outside the
 *   Flight Lab 04 prefix "orion.flightlab.v4." are refused (older lab records
 *   and live game keys are never read or written); a write the browser
 *   refuses is kept in memory for the page and still reported as a failure
 *   (the lab shows SESSION ONLY), network APIs are inert, the engine's
 *   file-based music is compiled out (the lab plays the embedded score), and
 *   src/native.ts and src/share.ts are swapped for tiny lab stubs.
 * - Verifies the result (no remote URL, no network call, no module import,
 *   no node_modules input) and refuses to write when a check fails.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "src");
const LAB = path.join(SRC, "flightLab");
const DEFAULT_OUT = "/private/tmp/Orion-Flight-Lab-04.html";

const argOut = process.argv.indexOf("--out");
const OUT = argOut > 0 ? path.resolve(process.argv[argOut + 1] ?? "") : DEFAULT_OUT;
if (OUT.startsWith(ROOT + path.sep)) {
  console.error(`refusing to write inside the repo: ${OUT}`);
  process.exit(1);
}
// earlier labs are records: never overwrite them
if (/Orion-Flight-Lab-0[123](?:[^0-9]|$)/.test(path.basename(OUT)) || /Orion-Flight-Lab-verified\.html$/.test(OUT)) {
  console.error(`refusing to overwrite an earlier Flight Lab build: ${OUT}`);
  process.exit(1);
}

/** Placeholder in labMusic.ts -> the shipping file it stands for (src/audio.ts, src/mutators.ts). */
const TRACKS = [
  { token: "__ORION_TRACK_MENU__", file: "empire-of-the-stars.mp3" },
  { token: "__ORION_TRACK_FLIGHT__", file: "empire-of-the-stars-battle.mp3" },
  { token: "__ORION_TRACK_DEAD__", file: "imperial-procession.mp3" },
];
const AUDIO_PREFIX = "data:audio/mpeg;base64,";

// esbuild exactly as tsx resolves it (offline, already installed)
const requireHere = createRequire(path.join(ROOT, "package.json"));
const esbuild = createRequire(requireHere.resolve("tsx/cjs"))("esbuild");

const KEY_PREFIX = "orion.flightlab.v4.";

/** Prepended to the bundle: the only storage and network the page can touch. */
const SANDBOX = `
var __flightLabStorage = (function () {
  var mem = Object.create(null);
  var real = null;
  try { real = window.localStorage; } catch (e) { real = null; }
  function ok(k) { return typeof k === "string" && k.indexOf(${JSON.stringify(KEY_PREFIX)}) === 0; }
  return {
    getItem: function (k) {
      if (!ok(k)) return null;
      if (k in mem) return mem[k];
      try { return real ? real.getItem(k) : null; } catch (e) { return null; }
    },
    setItem: function (k, v) {
      if (!ok(k)) throw new Error("ORION Flight Lab writes only its own v4 keys");
      try { if (real) { real.setItem(k, String(v)); delete mem[k]; return; } } catch (e) {}
      // refused, full or blocked: this page keeps the value, and the caller hears it failed
      mem[k] = String(v);
      throw new Error("ORION Flight Lab storage refused the write");
    },
    removeItem: function (k) {
      if (!ok(k)) return;
      delete mem[k];
      try { if (real) real.removeItem(k); } catch (e) {}
    },
    clear: function () {},
    key: function () { return null; },
    length: 0
  };
})();
function __flightLabOffline() { return Promise.reject(new Error("ORION Flight Lab is offline")); }
`;

const ENV = {
  DEV: false,
  PROD: true,
  MODE: "flightlab",
  BASE_URL: "./",
};
const DEFINE = {
  "import.meta": JSON.stringify({ env: ENV }),
  "import.meta.env": JSON.stringify(ENV),
  "import.meta.env.DEV": "false",
  "import.meta.env.PROD": "true",
  "import.meta.env.BASE_URL": '"./"',
  localStorage: "__flightLabStorage",
  "window.localStorage": "__flightLabStorage",
  "globalThis.localStorage": "__flightLabStorage",
  sessionStorage: "__flightLabStorage",
  "window.sessionStorage": "__flightLabStorage",
  fetch: "__flightLabOffline",
  "window.fetch": "__flightLabOffline",
  "globalThis.fetch": "__flightLabOffline",
  XMLHttpRequest: "undefined",
  WebSocket: "undefined",
  EventSource: "undefined",
  "navigator.sendBeacon": "undefined",
  // the engine's file music (new Audio(url)) is compiled out; the lab plays
  // the embedded score through one element of its own (labMusic.ts)
  Audio: "undefined",
};

const STUBS = {
  [path.join(SRC, "native")]: path.join(LAB, "stubs", "native.ts"),
  [path.join(SRC, "share")]: path.join(LAB, "stubs", "share.ts"),
};

const labStubs = {
  name: "flight-lab-stubs",
  setup(build) {
    build.onResolve({ filter: /^\.\.?\// }, (args) => {
      const abs = path.resolve(args.resolveDir, args.path).replace(/\.ts$/, "");
      const stub = STUBS[abs];
      return stub ? { path: stub } : undefined;
    });
    // anything from node_modules would be a dependency the page cannot carry
    build.onResolve({ filter: /^[^./]/ }, (args) => ({
      errors: [{ text: `flight lab bundles no packages (asked for "${args.path}" from ${path.relative(ROOT, args.importer)})` }],
    }));
  },
};

const result = await esbuild.build({
  absWorkingDir: ROOT,
  entryPoints: [path.join(LAB, "main.ts")],
  bundle: true,
  write: false,
  format: "iife",
  platform: "browser",
  target: ["es2020"],
  minify: true,
  legalComments: "none",
  charset: "utf8",
  metafile: true,
  logLevel: "warning",
  banner: { js: SANDBOX },
  define: DEFINE,
  plugins: [labStubs],
  loader: { ".json": "json" },
});

let js = result.outputFiles[0].text;
const inputs = Object.keys(result.metafile.inputs);

// ---- assemble the page ----------------------------------------------------
const font = (file) => readFileSync(path.join(ROOT, "public", "fonts", file)).toString("base64");
const fonts = [400, 700]
  .map(
    (w) =>
      `@font-face{font-family:"Rajdhani";font-style:normal;font-weight:${w};font-display:block;` +
      `src:url(data:font/ttf;base64,${font(`Rajdhani-${w}.ttf`)}) format("truetype");}`,
  )
  .join("\n");
const css = readFileSync(path.join(LAB, "lab.css"), "utf8").replace("/*@@FONTS@@*/", () => fonts);
const logo = readFileSync(path.join(ROOT, "brand", "assets", "logo", "orion-logo-horizontal.svg"), "utf8")
  .replace(/<\?xml[^>]*>\s*/, "")
  .replace("<svg ", '<svg class="logo-svg" aria-hidden="true" focusable="false" ')
  .replace(/\s*role="img"/, "")
  .replace(/\s*aria-label="[^"]*"/, "")
  .replace(/<title>[\s\S]*?<\/title>\s*/, "");

// script text may never close its own tag or open an HTML comment
js = js.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");

// the page without its audio: every check below scans this, never the base64
const html = readFileSync(path.join(LAB, "lab.html"), "utf8")
  .replace("/*@@CSS@@*/", () => css)
  .replace("<!--@@LOGO@@-->", () => logo)
  .replace("/*@@JS@@*/", () => js);

// ---- verify: offline, self-contained, sandboxed ------------------------------
const problems = [];
// Content Security Policy: media from embedded data only, nothing remote at all
const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html)?.[1] ?? "";
const directives = new Map(csp.split(";").map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map(([k, ...v]) => [k, v.join(" ")]));
const wantCsp = { "default-src": "'none'", "media-src": "data:", "connect-src": "'none'", "worker-src": "'none'", "frame-src": "'none'", "object-src": "'none'", "base-uri": "'none'" };
for (const [k, v] of Object.entries(wantCsp)) if (directives.get(k) !== v) problems.push(`CSP ${k} must be ${v} (is ${directives.get(k) ?? "missing"})`);
// before the embed, "data:audio" may only be the bare prefix labMusic.ts checks sources against
let prefixOnly = 0;
for (let i = html.indexOf("data:audio"); i >= 0; i = html.indexOf("data:audio", i + 1)) {
  if (['"', "'", "`"].some((q) => html.startsWith(AUDIO_PREFIX + q, i))) prefixOnly++;
  else problems.push("audio data before the embed step");
}
for (const t of TRACKS) {
  const at = html.indexOf(t.token);
  if (at < 0 || html.indexOf(t.token, at + 1) >= 0) problems.push(`track placeholder ${t.token} must appear exactly once`);
  else if (at < html.lastIndexOf("<script>")) problems.push(`track placeholder ${t.token} outside the script`);
}
const allowedUrls = new Set(["http://www.w3.org/2000/svg", "http://www.w3.org/1999/xlink"]);
for (const m of html.matchAll(/(?:https?|wss?|ftp):\/\/[^\s"'`)<>\\]*/gi)) {
  if (!allowedUrls.has(m[0])) problems.push(`remote URL: ${m[0].slice(0, 80)}`);
}
const banned = [
  [/\bfetch\s*\(/, "fetch("],
  [/XMLHttpRequest/, "XMLHttpRequest"],
  [/sendBeacon/, "sendBeacon"],
  [/new\s+WebSocket/, "WebSocket"],
  [/new\s+EventSource/, "EventSource"],
  [/\bimport\s*\(/, "dynamic import("],
  [/importScripts/, "importScripts"],
  [/serviceWorker/, "serviceWorker"],
  [/indexedDB/, "indexedDB"],
  [/new\s+Audio\s*\(/, "new Audio("],
  [/sessionStorage/, "sessionStorage"],
  [/<script[^>]+src=/i, "external script"],
  [/<link[^>]+href=/i, "external stylesheet"],
  [/@import/, "CSS @import"],
];
for (const [re, label] of banned) if (re.test(html)) problems.push(`banned: ${label}`);
// localStorage may appear only once: inside the sandbox banner
const lsCount = (html.match(/localStorage/g) ?? []).length;
if (lsCount !== 1) problems.push(`localStorage outside the sandbox (${lsCount} mentions)`);
for (const m of html.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) {
  if (!m[2].startsWith("data:") && !m[2].startsWith("#")) problems.push(`non-inline url(): ${m[2].slice(0, 60)}`);
}
for (const m of html.matchAll(/\s(?:src|href)\s*=\s*["']([^"']*)["']/gi)) {
  if (!m[1].startsWith("data:") && !m[1].startsWith("#")) problems.push(`external src/href: ${m[1].slice(0, 60)}`);
}
const pkgInputs = inputs.filter((f) => f.includes("node_modules"));
if (pkgInputs.length) problems.push(`package inputs: ${pkgInputs.join(", ")}`);
for (const real of ["src/native.ts", "src/share.ts", "src/api.ts", "src/main.ts"]) {
  if (inputs.includes(real)) problems.push(`shipping module bundled: ${real}`);
}
for (const marker of ["/*@@", "<!--@@"]) if (html.includes(marker)) problems.push(`unfilled placeholder ${marker}`);
// the page must say what it is: a local, offline Daily with unscored practice (no implied live board)
for (const label of ["LOCAL DAILY", "PRACTICE · UNSCORED", "OFFLINE", "Not Orion's ranked Daily Patrol"]) {
  if (!html.includes(label)) problems.push(`missing label: ${label}`);
}
if (/LEADERBOARD|GLOBAL RANK|WORLD RANK/i.test(html.slice(html.indexOf("<body"), html.lastIndexOf("<script>")))) {
  problems.push("markup implies a live leaderboard");
}

if (problems.length) {
  console.error("flight lab build refused:\n  " + problems.join("\n  "));
  process.exit(1);
}

// ---- embed the original score (after every check above; plain string splices) ----
const sha = (buf) => createHash("sha256").update(buf).digest("hex");
let page = html;
const embedded = [];
for (const t of TRACKS) {
  const bytes = readFileSync(path.join(ROOT, "public", "music", t.file));
  const b64 = bytes.toString("base64");
  // integrity: the text decodes back to exactly the source file
  if (!Buffer.from(b64, "base64").equals(bytes)) problems.push(`base64 round trip failed for ${t.file}`);
  const at = page.indexOf(t.token);
  page = page.slice(0, at) + AUDIO_PREFIX + b64 + page.slice(at + t.token.length);
  embedded.push({ ...t, bytes: bytes.length, b64: b64.length, sha256: sha(bytes) });
}
const expected = Buffer.byteLength(html) + embedded.reduce((n, e) => n + AUDIO_PREFIX.length + e.b64 - e.token.length, 0);
if (Buffer.byteLength(page) !== expected) problems.push("page size after the embed does not add up");
let audioCount = 0;
for (let i = page.indexOf(AUDIO_PREFIX); i >= 0; i = page.indexOf(AUDIO_PREFIX, i + 1)) audioCount++;
if (audioCount !== TRACKS.length + prefixOnly) problems.push(`expected ${TRACKS.length} embedded tracks, found ${audioCount - prefixOnly}`);
for (const t of TRACKS) if (page.includes(t.token)) problems.push(`placeholder left: ${t.token}`);
if (problems.length) {
  console.error("flight lab build refused:\n  " + problems.join("\n  "));
  process.exit(1);
}

writeFileSync(OUT, page);
const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
console.log(
  [
    `wrote ${OUT}`,
    `  size ${kb(Buffer.byteLength(page))} (js ${kb(Buffer.byteLength(js))}, css+fonts ${kb(Buffer.byteLength(css))}, score ${kb(embedded.reduce((n, e) => n + e.b64, 0))})`,
    ...embedded.map((e) => `  ${e.file}: ${e.bytes} bytes, sha256 ${e.sha256}`),
    `  sha256 ${sha(page)}`,
    `  ${inputs.length} source modules, 0 packages, offline checks passed`,
  ].join("\n"),
);
