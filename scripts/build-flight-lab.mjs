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
 *   data: URIs. No CDN, no ES-module imports, no fetch, no media files.
 * - Sandboxes the page at build time: storage reads and writes outside the
 *   Flight Lab 03 prefix "orion.flightlab.v3." are refused (older lab records
 *   and live game keys are never read or written); a write the browser
 *   refuses is kept in memory for the page and still reported as a failure
 *   (the lab shows SESSION ONLY), network APIs are inert, file-based music is
 *   compiled out, and
 *   src/native.ts and src/share.ts are swapped for tiny lab stubs.
 * - Verifies the result (no remote URL, no network call, no module import,
 *   no node_modules input) and refuses to write when a check fails.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "src");
const LAB = path.join(SRC, "flightLab");
const DEFAULT_OUT = "/private/tmp/Orion-Flight-Lab-03.html";

const argOut = process.argv.indexOf("--out");
const OUT = argOut > 0 ? path.resolve(process.argv[argOut + 1] ?? "") : DEFAULT_OUT;
if (OUT.startsWith(ROOT + path.sep)) {
  console.error(`refusing to write inside the repo: ${OUT}`);
  process.exit(1);
}

// esbuild exactly as tsx resolves it (offline, already installed)
const requireHere = createRequire(path.join(ROOT, "package.json"));
const esbuild = createRequire(requireHere.resolve("tsx/cjs"))("esbuild");

const KEY_PREFIX = "orion.flightlab.v3.";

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
      if (!ok(k)) throw new Error("ORION Flight Lab writes only its own v3 keys");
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
  // the lab's score is synthesized; the engine's file music is compiled out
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

const html = readFileSync(path.join(LAB, "lab.html"), "utf8")
  .replace("/*@@CSS@@*/", () => css)
  .replace("<!--@@LOGO@@-->", () => logo)
  .replace("/*@@JS@@*/", () => js);

// ---- verify: offline, self-contained, sandboxed ------------------------------
const problems = [];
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

writeFileSync(OUT, html);
const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
console.log(
  [
    `wrote ${OUT}`,
    `  size ${kb(Buffer.byteLength(html))} (js ${kb(Buffer.byteLength(js))}, css+fonts ${kb(Buffer.byteLength(css))})`,
    `  ${inputs.length} source modules, 0 packages, offline checks passed`,
  ].join("\n"),
);
