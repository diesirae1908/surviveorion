/**
 * The real community server as a child process on a fresh SQLite file, with its clock
 * driven from the test (a preload patches Date in the child; the server code is untouched).
 * Synthetic pilots only. Used by test-safe-retry-server.mjs and test-result-board.ts.
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "../..");

/** One temp folder and database; `start` runs a server on it, as many times as the test needs. */
export function scoreLab() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "orion-retry-"));
  const dbPath = path.join(tmp, "orion.db");
  const admin = crypto.randomBytes(16).toString("hex");
  const running = new Set();

  async function start({ now, secret = "" }) {
    const clockFile = path.join(tmp, `clock-${now}.mjs`);
    fs.writeFileSync(
      clockFile,
      `import { Server } from "node:http";
const listen = Server.prototype.listen;
Server.prototype.listen = function (port, ready) { return listen.call(this, port, "127.0.0.1", ready); };
const Real = Date; let now = ${now};
globalThis.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } };
process.on("message", (m) => { now = m.now; process.send({ ok: m.now }); });
process.channel?.unref();`,
    );
    const port = await new Promise((resolve) => {
      const s = net.createServer();
      s.listen(0, "127.0.0.1", () => {
        const p = s.address().port;
        s.close(() => resolve(p));
      });
    });
    const child = spawn(process.execPath, ["--import", pathToFileURL(clockFile).href, path.join(root, "server", "index.mjs")], {
      env: { PATH: process.env.PATH, ORION_DB: dbPath, PORT: String(port), ORION_ADMIN_KEY: admin, ORION_RUN_SECRET: secret, ORION_FLAGS_SAME_DAY: "1" },
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    let log = "";
    child.stderr.on("data", (c) => (log += c));
    await new Promise((resolve, reject) => {
      child.stdout.on("data", (c) => String(c).includes("Orion server on") && resolve());
      child.once("exit", (code) => reject(new Error(`server exited ${code}: ${log}`)));
    });
    /** node:http, so a test that replaces fetch can still reach the server. */
    const call = (method, url, body, bearer) =>
      new Promise((resolve, reject) => {
        const req = http.request(
          { host: "127.0.0.1", port, method, path: url, headers: { "Content-Type": "application/json", ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) } },
          (res) => {
            let text = "";
            res.setEncoding("utf8");
            res.on("data", (c) => (text += c));
            res.on("end", () => resolve({ status: res.statusCode, body: text ? JSON.parse(text) : {} }));
          },
        );
        req.on("error", reject);
        req.end(body === undefined ? undefined : JSON.stringify(body));
      });
    const server = {
      call,
      at: (ms) =>
        new Promise((resolve) => {
          child.once("message", resolve);
          child.send({ now: ms });
        }),
      setFlag: async (key, enabled, effectiveFrom, params = {}) => {
        const r = await call("POST", "/api/admin/flags", { key, enabled, effectiveFrom, params, note: "test" }, admin);
        if (r.status !== 200) throw new Error(`${key}: ${JSON.stringify(r)}`);
      },
      stop: () =>
        new Promise((resolve) => {
          running.delete(server);
          child.once("exit", resolve);
          child.kill();
        }),
    };
    running.add(server);
    return server;
  }

  const sql = (q, ...a) => {
    const db = new DatabaseSync(dbPath);
    try {
      db.exec("PRAGMA busy_timeout = 5000");
      return /^\s*select/i.test(q) ? db.prepare(q).all(...a) : db.prepare(q).run(...a);
    } finally {
      db.close();
    }
  };

  /** Stops what this lab started and removes its own temp folder. */
  const close = async () => {
    await Promise.all([...running].map((s) => s.stop()));
    fs.rmSync(tmp, { recursive: true, force: true });
  };
  return { start, sql, close };
}
