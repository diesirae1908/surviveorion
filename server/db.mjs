// SQLite storage via node:sqlite (built into Node 22.5+, zero dependencies).
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import path from "node:path";
import { parseStamp } from "./rulesetStamp.mjs";

/** Random browser UUID only. Never IP, never account. Hash before storage. */
const DEVICE_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** sha256 hex truncated to 16 chars. Returns null if the raw id is missing or not a UUID. */
export function hashDeviceId(raw) {
  if (typeof raw !== "string" || !DEVICE_ID_RE.test(raw)) return null;
  return crypto.createHash("sha256").update(raw).digest("hex").slice(0, 16);
}

const dir = path.dirname(fileURLToPath(import.meta.url));
export const db = new DatabaseSync(process.env.ORION_DB ?? path.join(dir, "orion.db"));

db.exec(`
  PRAGMA busy_timeout = 5000;
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA cache_size = -16000;
  PRAGMA temp_store = MEMORY;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    callsign TEXT NOT NULL,
    callsign_lower TEXT NOT NULL UNIQUE,
    pass_salt TEXT,
    pass_hash TEXT,
    google_sub TEXT UNIQUE,
    clerk_sub TEXT UNIQUE,
    apple_sub TEXT UNIQUE,
    country TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS scores (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    score INTEGER NOT NULL,
    time_survived REAL NOT NULL,
    kills INTEGER NOT NULL,
    max_multiplier REAL NOT NULL,
    mode TEXT NOT NULL DEFAULT 'desktop',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_scores_user ON scores(user_id, score DESC);

  CREATE TABLE IF NOT EXISTS arenas (
    id INTEGER PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS arena_members (
    arena_id INTEGER NOT NULL REFERENCES arenas(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (arena_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    callsign TEXT,
    email TEXT,
    message TEXT NOT NULL,
    context TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );

  -- Every finished run (signed-in or anonymous), for analytics only:
  -- leaderboards keep reading the scores table.
  CREATE TABLE IF NOT EXISTS runs (
    id INTEGER PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    score INTEGER NOT NULL,
    time_survived REAL NOT NULL,
    kills INTEGER NOT NULL,
    max_multiplier REAL NOT NULL,
    mode TEXT NOT NULL DEFAULT 'desktop',
    platform TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    device_hash TEXT,
    run_index INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_runs_created ON runs(created_at);

  -- Anonymous visit beacons (first-party traffic stats for /admin): one row
  -- per browser session. ip_hash is a truncated SHA-256 — no raw IPs stored.
  -- device_hash is a truncated SHA-256 of a random browser UUID (never the raw id).
  CREATE TABLE IF NOT EXISTS visits (
    id INTEGER PRIMARY KEY,
    ip_hash TEXT NOT NULL,
    country TEXT NOT NULL DEFAULT '',
    ref TEXT NOT NULL DEFAULT '',
    path TEXT NOT NULL DEFAULT '',
    platform TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    device_hash TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_visits_created ON visits(created_at);

  -- Privacy-safe retention: hashed random device id, first/last seen, distinct PT visit days.
  CREATE TABLE IF NOT EXISTS devices (
    device_hash TEXT PRIMARY KEY,
    first_seen INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    visit_days INTEGER NOT NULL DEFAULT 1
  );

  -- Earned badges (see server/badges.mjs for the definitions).
  CREATE TABLE IF NOT EXISTS badges (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    badge_id TEXT NOT NULL,
    earned_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, badge_id)
  );

  -- Friendships: one row per pair, created by the requester. status is
  -- 'pending' until the addressee accepts.
  CREATE TABLE IF NOT EXISTS friends (
    requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    addressee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at INTEGER NOT NULL,
    PRIMARY KEY (requester_id, addressee_id)
  );
  CREATE INDEX IF NOT EXISTS idx_friends_addressee ON friends(addressee_id, status);
`);

// Migration for databases created before Clerk support.
try {
  db.exec(`ALTER TABLE users ADD COLUMN clerk_sub TEXT`);
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_clerk ON users(clerk_sub)`);
} catch {
  // column already exists
}

// Migration for guest device lock: passwordless (guest) accounts carry a
// hashed device secret. Reclaiming a guest callsign requires the matching
// secret. Pre-lock guests (NULL hash) bind a secret only when POST
// /api/auth/guest carries a valid session for that same user id.
try {
  db.exec(`ALTER TABLE users ADD COLUMN guest_secret_hash TEXT`);
} catch {
  // column already exists
}

// Sign in with Apple (native iOS). Additive, same pattern as clerk_sub.
try {
  db.exec(`ALTER TABLE users ADD COLUMN apple_sub TEXT`);
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_apple ON users(apple_sub)`);
} catch {
  // column already exists
}

// Account tier (native Gold Patrol / premium). Additive. role is free|premium|admin.
// premium_until is a StoreKit expiry (ms). Admin allowlist still wins via
// clip-inbox / role='admin' and does not need a receipt.
try {
  db.exec(`ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'free'`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE users ADD COLUMN premium_until INTEGER`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE users ADD COLUMN premium_product_id TEXT`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE users ADD COLUMN premium_transaction_id TEXT`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE users ADD COLUMN stripe_customer_id TEXT`);
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_stripe_customer ON users(stripe_customer_id)`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE users ADD COLUMN premium_source TEXT`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE users ADD COLUMN apple_account_token TEXT`);
} catch {
  // column already exists
}

// One Apple originalTransactionId may unlock Gold Patrol on one Orion
// account. Additive. Reused on renewal for the same user_id.
db.exec(`
  CREATE TABLE IF NOT EXISTS apple_transactions (
    original_transaction_id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    first_seen INTEGER NOT NULL
  );
`);

// Switch registry (OVERDRIVE and friends). Append-only: rows are never updated
// or deleted, a change is a new row. See server/flags.mjs.
db.exec(`
  CREATE TABLE IF NOT EXISTS flag_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    key TEXT NOT NULL,
    effective_from TEXT NOT NULL,
    enabled INTEGER NOT NULL,
    params TEXT NOT NULL,
    params_hash TEXT NOT NULL,
    note TEXT,
    actor TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS flag_versions_key_from ON flag_versions(key, effective_from);

  CREATE TABLE IF NOT EXISTS creator_preview (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    flags TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    actor TEXT NOT NULL,
    note TEXT,
    created_at INTEGER NOT NULL
  );
`);

// Ruleset stamp: which switch set a run was flown under (null = old bundle).
// Additive nullable columns; od_hot / od_fires feed Phase 2 medal tuning.
for (const stmt of [
  `ALTER TABLE scores ADD COLUMN ruleset TEXT`,
  `ALTER TABLE runs ADD COLUMN ruleset TEXT`,
  // Which mutator ids the client says it flew (reporting only, never trusted).
  `ALTER TABLE scores ADD COLUMN mutator TEXT`,
  `ALTER TABLE runs ADD COLUMN mutator TEXT`,
  `ALTER TABLE runs ADD COLUMN od_hot INTEGER`,
  `ALTER TABLE runs ADD COLUMN od_fires INTEGER`,
  `ALTER TABLE flag_versions ADD COLUMN emergency INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE users ADD COLUMN cosmetics TEXT`,
  // 1 = token-verified, 0 = unverified tokenless, NULL = pre-migration or switch off.
  `ALTER TABLE scores ADD COLUMN verified INTEGER`,
  // 1 = ranked score run, 0 = unranked practice or legacy fairness-capped run, NULL = pre-migration/anonymous.
  `ALTER TABLE runs ADD COLUMN ranked INTEGER`,
]) {
  try {
    db.exec(stmt);
  } catch {
    // column already exists
  }
}

// Daily Orders (server credited) + Pilot Ladder. Additive and idempotent.
// order_completions is per-user, so it cascades with the account (App Store
// deletion); merit is the value at award time and is never edited afterwards.
db.exec(`
  CREATE TABLE IF NOT EXISTS order_completions (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    daily_date TEXT NOT NULL,
    order_id TEXT NOT NULL,
    tier INTEGER NOT NULL,
    merit INTEGER NOT NULL,
    params_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, daily_date, order_id)
  );
  CREATE INDEX IF NOT EXISTS order_completions_user ON order_completions(user_id);
  CREATE INDEX IF NOT EXISTS order_completions_date ON order_completions(daily_date);
  CREATE TABLE IF NOT EXISTS order_rejects (
    daily_date TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS order_rejects_date ON order_rejects(daily_date);
`);

// Migration for databases created before tilt controls (per-mode leaderboards).
try {
  db.exec(`ALTER TABLE scores ADD COLUMN mode TEXT NOT NULL DEFAULT 'classic'`);
} catch {
  // column already exists
}

// Migration for Daily Patrol: daily runs carry the UTC date they were flown
// on ('YYYY-MM-DD'); NULL = a normal run. Daily runs still count toward the
// all-time boards — the date column only scopes the daily board.
try {
  db.exec(`ALTER TABLE scores ADD COLUMN daily_date TEXT`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_scores_daily ON scores(daily_date, mode)`);
} catch {
  // column already exists
}

// Migration for game modes (Classic / Iron Rain). game_mode is a separate
// column from mode (platform) — every board is scoped by both. Pre-modes rows
// were all Classic, which the DEFAULT covers.
try {
  db.exec(`ALTER TABLE scores ADD COLUMN game_mode TEXT NOT NULL DEFAULT 'classic'`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_scores_gamemode ON scores(game_mode, mode)`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE runs ADD COLUMN game_mode TEXT NOT NULL DEFAULT 'classic'`);
} catch {
  // column already exists
}

// Privacy-safe retention (OR-21): hashed random device id + run index.
// Additive only. Existing rows stay NULL; requests without a device id keep
// writing the same columns they always did.
try {
  db.exec(`ALTER TABLE visits ADD COLUMN device_hash TEXT`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE runs ADD COLUMN device_hash TEXT`);
} catch {
  // column already exists
}
try {
  db.exec(`ALTER TABLE runs ADD COLUMN run_index INTEGER`);
} catch {
  // column already exists
}
db.exec(`
  CREATE TABLE IF NOT EXISTS devices (
    device_hash TEXT PRIMARY KEY,
    first_seen INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    visit_days INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX IF NOT EXISTS idx_visits_device ON visits(device_hash);
  CREATE INDEX IF NOT EXISTS idx_runs_device ON runs(device_hash);
  CREATE INDEX IF NOT EXISTS idx_runs_index ON runs(run_index);
  CREATE INDEX IF NOT EXISTS idx_devices_first ON devices(first_seen);
  CREATE INDEX IF NOT EXISTS idx_devices_last ON devices(last_seen);
`);

// Web Gold Patrol paywall funnel (OR-paywall-metrics). Additive only.
// patrol_date is the Pacific patrol day key used by admin stats.
// device_hash reuses the OR-21 truncated SHA-256. No PII.
db.exec(`
  CREATE TABLE IF NOT EXISTS paywall_events (
    id INTEGER PRIMARY KEY,
    patrol_date TEXT NOT NULL,
    source TEXT NOT NULL,
    step TEXT NOT NULL,
    signed_in INTEGER NOT NULL DEFAULT 0,
    device_hash TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_paywall_date ON paywall_events(patrol_date);
  CREATE INDEX IF NOT EXISTS idx_paywall_step ON paywall_events(step);
  CREATE TABLE IF NOT EXISTS billing_events (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL,
    patrol_date TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_billing_events_date ON billing_events(patrol_date, kind);
`);

// Challenge links (`ui.challenge`). Additive. The row stores NO score (it is
// read from the pilot's daily rows at request time); the counters are
// admin-only vanity measurement. Deleting the pilot cascades the link away.
db.exec(`
  CREATE TABLE IF NOT EXISTS challenge_links (
    code        TEXT PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    patrol_date TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    shares      INTEGER NOT NULL DEFAULT 0,
    opens       INTEGER NOT NULL DEFAULT 0,
    opens_new   INTEGER NOT NULL DEFAULT 0,
    flights     INTEGER NOT NULL DEFAULT 0,
    beats       INTEGER NOT NULL DEFAULT 0,
    losses      INTEGER NOT NULL DEFAULT 0,
    backs       INTEGER NOT NULL DEFAULT 0,
    UNIQUE (user_id, patrol_date)
  );
  CREATE INDEX IF NOT EXISTS idx_challenge_date ON challenge_links(patrol_date);
`);

// Scale & anti-griefing floor (Slice 1): covering indexes, nonce replay table,
// and short-lived daily attempt ledger (keyed on SHA-256 of callsign_lower,
// auto-pruned after 2 days for Apple deletion privacy compliance).
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_scores_daily_board
    ON scores(daily_date, game_mode, user_id, score DESC, created_at ASC);
  CREATE INDEX IF NOT EXISTS idx_scores_user_daily
    ON scores(user_id, daily_date, game_mode, score DESC);
  CREATE INDEX IF NOT EXISTS idx_scores_mode_board
    ON scores(game_mode, mode, user_id, score DESC);
  DROP INDEX IF EXISTS idx_scores_gamemode;
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
  CREATE INDEX IF NOT EXISTS idx_users_created ON users(created_at);

  CREATE TABLE IF NOT EXISTS run_token_nonces (
    nonce TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_run_token_nonces_expires ON run_token_nonces(expires_at);

  CREATE TABLE IF NOT EXISTS daily_attempt_ledger (
    callsign_hash TEXT NOT NULL,
    daily_date TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER NOT NULL,
    PRIMARY KEY (callsign_hash, daily_date)
  );
  CREATE INDEX IF NOT EXISTS idx_daily_attempt_ledger_expires ON daily_attempt_ledger(expires_at);

  -- scores.safeRetry: which flight a stored Daily score came from, so a retry after a
  -- lost reply finds it. Goes with its score, and expires with the run-token nonces.
  CREATE TABLE IF NOT EXISTS score_receipts (
    retry_key TEXT PRIMARY KEY,
    score_id INTEGER NOT NULL UNIQUE REFERENCES scores(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_score_receipts_expires ON score_receipts(expires_at);
`);

// --- transactions & cache coherence ---

let txDepth = 0;

/**
 * Run a synchronous DB callback inside BEGIN IMMEDIATE ... COMMIT (re-entrant
 * via savepoints). Rolls back cleanly on any thrown error.
 */
export function withTransaction(fn) {
  if (txDepth > 0) {
    const sp = `sp_${txDepth}`;
    db.exec(`SAVEPOINT ${sp}`);
    txDepth++;
    try {
      const out = fn();
      db.exec(`RELEASE SAVEPOINT ${sp}`);
      return out;
    } catch (err) {
      try {
        db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
        db.exec(`RELEASE SAVEPOINT ${sp}`);
      } catch {
        // ignore nested rollback cleanup error
      }
      throw err;
    } finally {
      txDepth--;
    }
  }
  db.exec("BEGIN IMMEDIATE");
  txDepth = 1;
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // ignore rollback cleanup error
    }
    throw err;
  } finally {
    txDepth = 0;
  }
}

let flagVersionsGen = 0;
let scoresWriteGen = 0;

export const getFlagVersionsGen = () => flagVersionsGen;
export const getScoresWriteGen = () => scoresWriteGen;
export const getDbDataVersion = () => db.prepare("PRAGMA data_version").get()?.data_version ?? 0;

// One-time migration to platform-based boards (desktop / touch / tilt). The
// old modes were flight-physics tags ('classic' = inertia, 'tilt' = direct
// control); inertia is a flavor setting now, so old rows are refiled by the
// platform they were played on, using the runs telemetry (same user, same
// score, logged within 2s). Old tilt can't be told apart from touch stick
// retroactively — old phone runs land on the touch board. Guarded by
// user_version because 'tilt' stays a valid mode with a new meaning.
if ((db.prepare("PRAGMA user_version").get()?.user_version ?? 0) < 1) {
  db.exec(`
    UPDATE scores SET mode = CASE WHEN EXISTS (
      SELECT 1 FROM runs r
      WHERE r.user_id = scores.user_id AND r.score = scores.score
        AND ABS(r.created_at - scores.created_at) < 2000 AND r.platform = 'touch'
    ) THEN 'touch' ELSE 'desktop' END
    WHERE mode IN ('classic', 'tilt');

    UPDATE runs SET mode = CASE WHEN platform = 'touch' THEN 'touch' ELSE 'desktop' END
    WHERE mode IN ('classic', 'tilt');

    PRAGMA user_version = 1;
  `);
}

// --- users / sessions ---

export function createUser({
  callsign,
  passSalt = null,
  passHash = null,
  googleSub = null,
  clerkSub = null,
  appleSub = null,
  country = "",
  guestSecretHash = null,
}) {
  const r = db
    .prepare(
      `INSERT INTO users (callsign, callsign_lower, pass_salt, pass_hash, google_sub, clerk_sub, apple_sub, country, guest_secret_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      callsign,
      callsign.toLowerCase(),
      passSalt,
      passHash,
      googleSub,
      clerkSub,
      appleSub,
      country,
      guestSecretHash,
      Date.now(),
    );
  return getUserById(r.lastInsertRowid);
}

export const getUserById = (id) => db.prepare(`SELECT * FROM users WHERE id = ?`).get(id);
export const getUserByCallsign = (callsign) =>
  db.prepare(`SELECT * FROM users WHERE callsign_lower = ?`).get(callsign.toLowerCase());
export const getUserByGoogleSub = (sub) =>
  db.prepare(`SELECT * FROM users WHERE google_sub = ?`).get(sub);
export const getUserByClerkSub = (sub) =>
  db.prepare(`SELECT * FROM users WHERE clerk_sub = ?`).get(sub);
export const getUserByAppleSub = (sub) =>
  db.prepare(`SELECT * FROM users WHERE apple_sub = ?`).get(sub);

export function updateUser(id, { callsign, country, passSalt, passHash }) {
  let publicChanged = false;
  if (callsign !== undefined) {
    db.prepare(`UPDATE users SET callsign = ?, callsign_lower = ? WHERE id = ?`).run(
      callsign,
      callsign.toLowerCase(),
      id,
    );
    publicChanged = true;
  }
  if (country !== undefined) {
    db.prepare(`UPDATE users SET country = ? WHERE id = ?`).run(country, id);
    publicChanged = true;
  }
  if (passSalt !== undefined && passHash !== undefined) {
    db.prepare(`UPDATE users SET pass_salt = ?, pass_hash = ? WHERE id = ?`).run(
      passSalt,
      passHash,
      id,
    );
  }
  if (publicChanged) scoresWriteGen++;
  return getUserById(id);
}

export function setUserPremium(id, { until, productId, transactionId, source }) {
  if (source !== undefined) {
    db.prepare(
      `UPDATE users SET premium_until = ?, premium_product_id = ?, premium_transaction_id = ?, premium_source = ? WHERE id = ?`,
    ).run(until ?? null, productId ?? null, transactionId ?? null, source ?? null, id);
  } else {
    db.prepare(
      `UPDATE users SET premium_until = ?, premium_product_id = ?, premium_transaction_id = ? WHERE id = ?`,
    ).run(until ?? null, productId ?? null, transactionId ?? null, id);
  }
  return getUserById(id);
}

/** Stable UUID for StoreKit appAccountToken. Created once per user. */
export function ensureAppleAccountToken(userId) {
  const user = getUserById(userId);
  if (!user) return null;
  if (user.apple_account_token) return user.apple_account_token;
  const token = crypto.randomUUID();
  db.prepare(
    `UPDATE users SET apple_account_token = ? WHERE id = ? AND apple_account_token IS NULL`,
  ).run(token, userId);
  return getUserById(userId)?.apple_account_token ?? token;
}

/**
 * Bind an Apple originalTransactionId to one user. Same user renewing is ok.
 * A different user gets TRANSACTION_IN_USE.
 */
export function claimAppleOriginalTransaction(originalTransactionId, userId) {
  if (typeof originalTransactionId !== "string" || !originalTransactionId) {
    return { ok: false, code: "MISSING_TRANSACTION" };
  }
  if (!Number.isInteger(userId) && typeof userId !== "number") {
    return { ok: false, code: "MISSING_TRANSACTION" };
  }
  db.prepare(
    `INSERT INTO apple_transactions (original_transaction_id, user_id, first_seen)
     VALUES (?, ?, ?)
     ON CONFLICT(original_transaction_id) DO NOTHING`,
  ).run(originalTransactionId, userId, Date.now());
  const row = db
    .prepare(
      `SELECT user_id AS userId FROM apple_transactions WHERE original_transaction_id = ?`,
    )
    .get(originalTransactionId);
  if (!row) return { ok: false, code: "MISSING_TRANSACTION" };
  if (row.userId !== userId) return { ok: false, code: "TRANSACTION_IN_USE" };
  return { ok: true };
}

export const getUserByStripeCustomerId = (customerId) =>
  db.prepare(`SELECT * FROM users WHERE stripe_customer_id = ?`).get(customerId);

export function setStripeCustomerId(id, customerId) {
  db.prepare(`UPDATE users SET stripe_customer_id = ? WHERE id = ?`).run(customerId ?? null, id);
  return getUserById(id);
}

export function setUserRole(id, role) {
  const next = role === "admin" || role === "premium" ? role : "free";
  db.prepare(`UPDATE users SET role = ? WHERE id = ?`).run(next, id);
  return getUserById(id);
}

/**
 * One-off Render jobs do not mount /data SQLite. Promote named callsigns
 * to CREW (role=admin) on every web-service boot. Idempotent. Does not
 * wipe other accounts. Default: luciux. Override: CREW_CALLSIGNS=a,b
 */
export function ensureCrewCallsigns(env = process.env, logger = console) {
  const raw = env.CREW_CALLSIGNS ?? "luciux";
  const names = String(raw)
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  for (const name of names) {
    const row = db.prepare(`SELECT role FROM users WHERE callsign_lower = ?`).get(name);
    if (!row) continue;
    const role = typeof row.role === "string" ? row.role.toLowerCase() : "";
    if (role === "admin") continue;
    db.prepare(`UPDATE users SET role = 'admin' WHERE callsign_lower = ?`).run(name);
    logger.log(`[orion] promoted ${name} to CREW (role=admin)`);
  }
}

ensureCrewCallsigns();

/** Bind a guest device secret to a pre-migration guest account (one-time). */
export function setGuestSecretHash(id, hash) {
  db.prepare(`UPDATE users SET guest_secret_hash = ? WHERE id = ?`).run(hash, id);
}

const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;

export function createSession(userId, token) {
  db.prepare(`INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)`).run(
    token,
    userId,
    Date.now() + SESSION_TTL_MS,
  );
}

/** A pilot with no password and no linked sign-in: this device's sign-in is the only way in. */
export const isGuestUser = (user) => !user.pass_hash && !user.google_sub && !user.clerk_sub && !user.apple_sub;

/** A guest's session is extended at most this often: one write a day, however much they play. */
const SESSION_EXTEND_EVERY_MS = 24 * 3600 * 1000;
/** After a failed extension no session is extended for this long: a locked database makes each try wait for it. */
const SESSION_EXTEND_BACKOFF_MS = 60_000;
let sessionExtendFailedAt = -Infinity;

/**
 * The user a live session belongs to, or null. A guest's session moves to 30 days from now while they
 * use it, as they have no password to sign back in with. An expired one is never revived, and a
 * registered pilot's keeps the end it was created with.
 */
export function getSessionUser(token) {
  const now = Date.now();
  const row = db
    .prepare(
      `SELECT u.*, s.expires_at AS session_expires_at FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND s.expires_at > ?`,
    )
    .get(token, now);
  if (!row) return null;
  const { session_expires_at: expiresAt, ...user } = row;
  const due = expiresAt <= now + SESSION_TTL_MS - SESSION_EXTEND_EVERY_MS;
  if (due && isGuestUser(user) && Math.abs(now - sessionExtendFailedAt) >= SESSION_EXTEND_BACKOFF_MS) {
    try {
      db.prepare(`UPDATE sessions SET expires_at = ? WHERE token = ? AND expires_at > ?`).run(now + SESSION_TTL_MS, token, now);
    } catch (e) {
      sessionExtendFailedAt = Date.now();
      console.error("guest session not extended:", e?.message ?? e); // still valid: the request goes on
    }
  }
  return user;
}

export const deleteSession = (token) => db.prepare(`DELETE FROM sessions WHERE token = ?`).run(token);

/**
 * App Store in-app deletion: drop the user. Scores, sessions, badges,
 * friends, and owned arenas cascade. Feedback and anonymous run rows
 * keep their analytics but lose the user_id (ON DELETE SET NULL).
 */
export function deleteUser(id) {
  db.prepare(`DELETE FROM users WHERE id = ?`).run(id);
  scoresWriteGen++;
}

// --- challenge links ---

const CHALLENGE_COUNTERS = new Set(["shares", "opens", "opens_new", "flights", "beats", "losses", "backs"]);

/** A pilot's best daily Classic score for a patrol date (0 when none). Same number the combined board shows. */
export const challengeScore = (userId, patrolDate) =>
  db
    .prepare(`SELECT MAX(score) AS best FROM scores WHERE user_id = ? AND daily_date = ? AND game_mode = 'classic'`)
    .get(userId, patrolDate)?.best ?? 0;

/**
 * The pilot's code for a patrol date: existing, else a new one from `makeCode`
 * (retried on the rare primary-key collision). Idempotent per (user, date).
 */
export function mintChallenge(userId, patrolDate, makeCode, at = Date.now()) {
  const find = db.prepare(`SELECT code FROM challenge_links WHERE user_id = ? AND patrol_date = ?`);
  const ins = db.prepare(
    `INSERT OR IGNORE INTO challenge_links (code, user_id, patrol_date, created_at) VALUES (?, ?, ?, ?)`,
  );
  for (let i = 0; i < 8; i++) {
    const existing = find.get(userId, patrolDate);
    if (existing) return existing.code;
    ins.run(makeCode(), userId, patrolDate, at);
  }
  throw new Error("could not mint challenge code");
}

/** Link plus the owner's current callsign, or undefined. */
export function getChallenge(code) {
  const r = db
    .prepare(
      `SELECT c.code, c.user_id AS userId, c.patrol_date AS patrolDate, u.callsign AS callsign
       FROM challenge_links c JOIN users u ON u.id = c.user_id WHERE c.code = ?`,
    )
    .get(code);
  return r ? { ...r } : undefined;
}

/** Increment one counter column (allowlisted). False for an unknown column or code. */
export function bumpChallenge(code, column) {
  if (!CHALLENGE_COUNTERS.has(column)) return false;
  const r = db.prepare(`UPDATE challenge_links SET ${column} = ${column} + 1 WHERE code = ?`).run(code);
  return Number(r.changes) > 0;
}

/** Day report slice: counters summed across that patrol date's links. */
export function challengeDaySummary(dateStr) {
  const r = db
    .prepare(
      `SELECT COUNT(*) AS minted, COALESCE(SUM(shares),0) AS shared, COALESCE(SUM(opens),0) AS opened,
              COALESCE(SUM(opens_new),0) AS openedNew, COALESCE(SUM(flights),0) AS flew,
              COALESCE(SUM(beats),0) AS beat, COALESCE(SUM(losses),0) AS lost, COALESCE(SUM(backs),0) AS back
       FROM challenge_links WHERE patrol_date = ?`,
    )
    .get(dateStr);
  return { ...r };
}

// --- Daily Orders / Pilot Ladder ---

/** Insert a completion; true when it was new (INSERT OR IGNORE keeps the first award). */
export function insertOrderCompletion(userId, { dailyDate, orderId, tier, merit, paramsHash }) {
  const r = db
    .prepare(
      `INSERT OR IGNORE INTO order_completions (user_id, daily_date, order_id, tier, merit, params_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(userId, dailyDate, orderId, tier, merit, paramsHash, Date.now());
  return Number(r.changes) > 0;
}

/** Order ids a pilot completed on a patrol date. */
export const ordersDoneForDay = (userId, dailyDate) =>
  db
    .prepare(`SELECT order_id FROM order_completions WHERE user_id = ? AND daily_date = ? ORDER BY tier, order_id`)
    .all(userId, dailyDate)
    .map((r) => r.order_id);

/** Total Merit for one pilot. */
export const meritForUser = (userId) =>
  Number(
    db.prepare(`SELECT COALESCE(SUM(merit), 0) AS m FROM order_completions WHERE user_id = ?`).get(userId).m,
  );

/** Merit for many pilots in one GROUP BY: Map<userId, merit>. */
export function meritForUsers(ids) {
  const out = new Map();
  const list = [...new Set(ids.filter((i) => Number.isInteger(i)))];
  if (list.length === 0) return out;
  const rows = db
    .prepare(
      `SELECT user_id, SUM(merit) AS m FROM order_completions WHERE user_id IN (${list.map(() => "?").join(",")}) GROUP BY user_id`,
    )
    .all(...list);
  for (const r of rows) out.set(r.user_id, Number(r.m));
  return out;
}

/** Day report: completions per order, distinct pilots, rejected counters. */
export function ordersDayStats(dateStr) {
  const per = db
    .prepare(`SELECT order_id, COUNT(*) AS n FROM order_completions WHERE daily_date = ? GROUP BY order_id ORDER BY order_id`)
    .all(dateStr);
  const pilots = db
    .prepare(`SELECT COUNT(DISTINCT user_id) AS n FROM order_completions WHERE daily_date = ?`)
    .get(dateStr).n;
  const rejected = db.prepare(`SELECT COUNT(*) AS n FROM order_rejects WHERE daily_date = ?`).get(dateStr).n;
  return {
    completions: Object.fromEntries(per.map((r) => [r.order_id, Number(r.n)])),
    pilots: Number(pilots),
    rejected: Number(rejected),
  };
}

export const insertOrderReject = (dailyDate) =>
  db.prepare(`INSERT INTO order_rejects (daily_date, created_at) VALUES (?, ?)`).run(dailyDate, Date.now());

/** Equipped cosmetics ({ trail }) or {}. */
export function getUserCosmetics(userId) {
  const row = db.prepare(`SELECT cosmetics FROM users WHERE id = ?`).get(userId);
  try {
    const v = row?.cosmetics ? JSON.parse(row.cosmetics) : {};
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

export const setUserCosmetics = (userId, cosmetics) =>
  db.prepare(`UPDATE users SET cosmetics = ? WHERE id = ?`).run(JSON.stringify(cosmetics), userId);

/** Drop expired sessions (they're already invisible to reads; this reclaims space). */
export const purgeExpiredSessions = () =>
  db.prepare(`DELETE FROM sessions WHERE expires_at <= ?`).run(Date.now());

// --- run-token nonces & daily attempt ledger (Slice 1 anti-griefing floor) ---

const TWO_DAYS_MS = 2 * 24 * 3600 * 1000;

/**
 * Record a run-token nonce if unseen. Returns true on first use, false on replay.
 */
export function consumeRunTokenNonce(nonce, expiresAt = Date.now() + TWO_DAYS_MS) {
  const r = db
    .prepare(`INSERT OR IGNORE INTO run_token_nonces (nonce, expires_at) VALUES (?, ?)`)
    .run(nonce, expiresAt);
  return Number(r.changes) > 0;
}

/** Drop expired run-token nonces. */
export const purgeExpiredRunTokenNonces = (now = Date.now()) =>
  db.prepare(`DELETE FROM run_token_nonces WHERE expires_at <= ?`).run(now);

// --- score receipts (scores.safeRetry) ---

/** The stored Daily score a flight already filed, or undefined (none, deleted with its account, or expired). */
export const getScoreReceipt = (retryKey, now = Date.now()) =>
  db
    .prepare(
      `SELECT s.user_id AS userId, s.score, s.time_survived AS timeSurvived, s.kills,
              s.max_multiplier AS maxMultiplier, s.mode, s.game_mode AS gameMode, s.daily_date AS dailyDate
       FROM score_receipts r JOIN scores s ON s.id = r.score_id
       WHERE r.retry_key = ? AND r.expires_at > ?`,
    )
    .get(retryKey, now);

/** Call in the transaction that inserted the score. REPLACE only ever meets an expired row not yet swept. */
export const insertScoreReceipt = (retryKey, scoreId, expiresAt) =>
  db
    .prepare(`INSERT OR REPLACE INTO score_receipts (retry_key, score_id, expires_at) VALUES (?, ?, ?)`)
    .run(retryKey, scoreId, expiresAt);

/** Drop expired score receipts. The scores stay. */
export const purgeExpiredScoreReceipts = (now = Date.now()) =>
  db.prepare(`DELETE FROM score_receipts WHERE expires_at <= ?`).run(now);

/** Irreversible SHA-256 hash of callsign_lower for the short-lived attempt ledger. */
export function hashCallsignForLedger(callsign) {
  return crypto
    .createHash("sha256")
    .update(String(callsign ?? "").trim().toLowerCase())
    .digest("hex");
}

/** Recorded daily attempt count for a callsign hash on a patrol date (0 if none or expired). */
export function getDailyAttemptLedgerCount(callsign, dailyDate, now = Date.now()) {
  const hash = hashCallsignForLedger(callsign);
  return (
    db
      .prepare(
        `SELECT count FROM daily_attempt_ledger
         WHERE callsign_hash = ? AND daily_date = ? AND expires_at > ?`,
      )
      .get(hash, dailyDate, now)?.count ?? 0
  );
}

/** Increment the daily attempt ledger for a callsign hash (2-day automatic expiry). */
export function bumpDailyAttemptLedger(callsign, dailyDate, now = Date.now()) {
  const hash = hashCallsignForLedger(callsign);
  const expiresAt = now + TWO_DAYS_MS;
  db.prepare(
    `INSERT INTO daily_attempt_ledger (callsign_hash, daily_date, count, expires_at)
     VALUES (?, ?, 1, ?)
     ON CONFLICT(callsign_hash, daily_date) DO UPDATE SET
       count = CASE WHEN daily_attempt_ledger.expires_at <= ? THEN 1 ELSE daily_attempt_ledger.count + 1 END,
       expires_at = MAX(daily_attempt_ledger.expires_at, excluded.expires_at)`,
  ).run(hash, dailyDate, expiresAt, now);
}

/** Drop expired daily attempt ledger rows (Apple deletion privacy compliance). */
export const purgeExpiredDailyAttemptLedger = (now = Date.now()) =>
  db.prepare(`DELETE FROM daily_attempt_ledger WHERE expires_at <= ?`).run(now);

// --- scores ---

/** Returns the new row's id. */
export function insertScore(
  userId,
  {
    score,
    timeSurvived,
    kills,
    maxMultiplier,
    mode,
    gameMode,
    dailyDate = null,
    ruleset = null,
    mutator = null,
    verified = null,
  },
) {
  const r = db.prepare(
    `INSERT INTO scores (user_id, score, time_survived, kills, max_multiplier, mode, game_mode, daily_date, ruleset, mutator, verified, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    userId,
    score,
    timeSurvived,
    kills,
    maxMultiplier,
    mode ?? "desktop",
    gameMode ?? "classic",
    dailyDate,
    ruleset,
    mutator,
    verified,
    Date.now(),
  );
  scoresWriteGen++;
  return Number(r.lastInsertRowid);
}

export const getUserBest = (userId, mode = "desktop", gameMode = "classic") =>
  db
    .prepare(`SELECT MAX(score) AS best FROM scores WHERE user_id = ? AND mode = ? AND game_mode = ?`)
    .get(userId, mode, gameMode)?.best ?? 0;

/** Daily runs already filed by a user on a given UTC date (server-side attempt budget). */
export const countDailyScores = (userId, dailyDate) =>
  db
    .prepare(`SELECT COUNT(*) AS c FROM scores WHERE user_id = ? AND daily_date = ?`)
    .get(userId, dailyDate).c;

/**
 * How many different patrol days a user has flown. A day counts once, and only if a run was filed around that day:
 * from its UTC midnight (the evening before in Pacific time) to 9 h after the next one (its Pacific end, plus an hour
 * or two for a late finish). So an archive replay filed later, or a rehearsal flown earlier, is no day played.
 */
export const countPatrolDaysFlown = (userId) =>
  db
    .prepare(
      `SELECT COUNT(DISTINCT daily_date) AS c FROM scores WHERE user_id = ?
         AND created_at >= unixepoch(daily_date) * 1000
         AND created_at < (unixepoch(daily_date, '+1 day') + 9 * 3600) * 1000`,
    )
    .get(userId).c;

/** The run a user filed when they had `before` scores on that date, or undefined. Same rows as countDailyScores. */
export const getDailyScoreAt = (userId, dailyDate, before) =>
  db
    .prepare(
      `SELECT score, time_survived AS timeSurvived, kills, max_multiplier AS maxMultiplier, mode, game_mode AS gameMode
       FROM scores WHERE user_id = ? AND daily_date = ? ORDER BY id LIMIT 1 OFFSET ?`,
    )
    .get(userId, dailyDate, before);

/** Best daily-run score for one user on a given UTC date (dailies are Classic). */
export const getUserDailyBest = (userId, mode, dailyDate) =>
  db
    .prepare(
      `SELECT MAX(score) AS best FROM scores WHERE user_id = ? AND mode = ? AND daily_date = ?`,
    )
    .get(userId, mode, dailyDate)?.best ?? 0;

/**
 * Best score per user, ranked. Scoped by board mode (platform) and game mode
 * (Classic / Iron Rain); optional country/arena, or a Daily Patrol date
 * (daily runs only, that UTC day — dailies are always Classic).
 */
export function leaderboard({ country = null, arenaId = null, mode = "desktop", gameMode = "classic", dailyDate = null, limit = 100 }) {
  const joins = arenaId ? `JOIN arena_members am ON am.user_id = u.id AND am.arena_id = ?` : "";
  const daily = dailyDate ? `AND s.daily_date = ?` : "";
  const where = country ? `WHERE u.country = ?` : "";
  const params = [
    mode,
    gameMode,
    ...(dailyDate ? [dailyDate] : []),
    ...(arenaId ? [arenaId] : []),
    ...(country ? [country] : []),
    limit,
  ];
  return db
    .prepare(
      `SELECT u.id AS userId, u.callsign, u.country,
              MAX(s.score) AS best, COUNT(s.id) AS runs,
              MAX(s.time_survived) AS bestTime
       FROM users u
       JOIN scores s ON s.user_id = u.id AND s.mode = ? AND s.game_mode = ? ${daily}
       ${joins} ${where}
       GROUP BY u.id
       ORDER BY best DESC, MIN(s.created_at) ASC
       LIMIT ?`,
    )
    .all(...params);
}

/** 1-based rank of a user's best within a scope (null if no scores). */
export function rankOf(userId, { country = null, arenaId = null, mode = "desktop", gameMode = "classic", dailyDate = null }) {
  const best = dailyDate
    ? getUserDailyBest(userId, mode, dailyDate)
    : getUserBest(userId, mode, gameMode);
  if (!best) return null;
  const joins = arenaId ? `JOIN arena_members am ON am.user_id = u.id AND am.arena_id = ?` : "";
  const daily = dailyDate ? `AND s.daily_date = ?` : "";
  const where = country ? `AND u.country = ?` : "";
  const params = [
    mode,
    gameMode,
    ...(dailyDate ? [dailyDate] : []),
    ...(arenaId ? [arenaId] : []),
    ...(country ? [country] : []),
    best,
  ];
  const row = db
    .prepare(
      `SELECT COUNT(*) AS ahead FROM (
         SELECT u.id, MAX(s.score) AS b FROM users u
         JOIN scores s ON s.user_id = u.id AND s.mode = ? AND s.game_mode = ? ${daily}
         ${joins}
         WHERE 1=1 ${where}
         GROUP BY u.id
       ) WHERE b > ?`,
    )
    .get(...params);
  return (row?.ahead ?? 0) + 1;
}

/**
 * One user's per-UTC-day best score/time/rank across a date range (dailies
 * are always Classic). A date missing from the result had no completed
 * daily run that day from this account, full stop, there is no separate
 * record here of a run being STARTED but not finished (see JOURNAL.md /
 * src/dailyHistory.ts: that distinction only exists client-side, per
 * device). rank is this pilot's rank among every account's best score that
 * date, computed once with a window function rather than one query per day.
 *
 * best/bestTime come from ONE selected run, not independent MAX()es (a
 * MAX(score) run and a MAX(time_survived) run for the same day can be two
 * different runs, which would report a time that never happened alongside
 * that score). Same selection as dailyLeaderboardCombined below: highest
 * score, ties broken by earliest created_at.
 */
export function dailyHistoryForUser(userId, { from, to }) {
  return db
    .prepare(
      `WITH best_runs AS (
         SELECT user_id, daily_date, score AS best, time_survived AS bestTime,
                ROW_NUMBER() OVER (
                  PARTITION BY user_id, daily_date ORDER BY score DESC, created_at ASC
                ) AS rn,
                COUNT(*) OVER (PARTITION BY user_id, daily_date) AS runs
         FROM scores
         WHERE daily_date BETWEEN ? AND ? AND game_mode = 'classic'
       ),
       daily_best AS (
         SELECT user_id, daily_date, best, bestTime, runs
         FROM best_runs
         WHERE rn = 1
       ),
       ranked AS (
         SELECT *, RANK() OVER (PARTITION BY daily_date ORDER BY best DESC) AS rnk
         FROM daily_best
       )
       SELECT daily_date AS date, best, bestTime, runs, rnk AS rank
       FROM ranked
       WHERE user_id = ?
       ORDER BY daily_date ASC`,
    )
    .all(from, to, userId);
}

/**
 * Combined daily leaderboard: one row per pilot, best score across ALL
 * device modes for the UTC day merged into a single ranking (dailies are
 * always Classic). `mode` on each row is the device the pilot's best run
 * that day happened to be played on (ties broken by which came first) —
 * shown as a subtle per-row tag on the daily-only lobby's inline board.
 */
export function dailyLeaderboardCombined({ dailyDate, limit = 100 }) {
  return db
    .prepare(
      `WITH best_runs AS (
         SELECT s.user_id, s.mode, s.score, s.time_survived, s.created_at,
                ROW_NUMBER() OVER (
                  PARTITION BY s.user_id ORDER BY s.score DESC, s.created_at ASC
                ) AS rn,
                COUNT(*) OVER (PARTITION BY s.user_id) AS runs
         FROM scores s
         WHERE s.daily_date = ? AND s.game_mode = 'classic'
       )
       SELECT u.id AS userId, u.callsign, u.country,
              br.score AS best, br.runs AS runs, br.time_survived AS bestTime, br.mode AS mode,
              br.created_at AS _createdAt
       FROM best_runs br
       JOIN users u ON u.id = br.user_id
       WHERE br.rn = 1
       ORDER BY br.score DESC, br.created_at ASC, u.id ASC
       LIMIT ?`,
    )
    .all(dailyDate, limit);
}

/** Best combined daily score for one user on a patrol date (0 if none). */
export const getUserCombinedDailyBest = (userId, dailyDate) =>
  db
    .prepare(
      `SELECT MAX(score) AS best FROM scores
       WHERE user_id = ? AND daily_date = ? AND game_mode = 'classic'`,
    )
    .get(userId, dailyDate)?.best ?? 0;

/**
 * Combined daily rank for one user across all device modes: the "me" row
 * for the merged board (1-based rank, their best score today, and which
 * device it was set on). Uses the covering index idx_scores_daily_board with
 * deterministic tie-break on earliest created_at. Null if no daily run today.
 */
export function dailyRankCombined(userId, dailyDate) {
  const own = db
    .prepare(
      `SELECT score AS best, mode, created_at AS bestCreatedAt
       FROM scores
       WHERE user_id = ? AND daily_date = ? AND game_mode = 'classic'
       ORDER BY score DESC, created_at ASC
       LIMIT 1`,
    )
    .get(userId, dailyDate);
  if (!own || !own.best) return null;
  const { ahead } = db
    .prepare(
      `SELECT COUNT(*) AS ahead FROM (
         SELECT user_id, MAX(score) AS b,
                MIN(CASE WHEN score = ? THEN created_at END) AS tie_at
         FROM scores
         WHERE daily_date = ? AND game_mode = 'classic' AND user_id != ?
         GROUP BY user_id
         HAVING b > ? OR (b = ? AND (tie_at < ? OR (tie_at = ? AND user_id < ?)))
       )`,
    )
    .get(own.best, dailyDate, userId, own.best, own.best, own.bestCreatedAt, own.bestCreatedAt, userId);
  return { rank: ahead + 1, best: own.best, mode: own.mode ?? "desktop" };
}

/**
 * The pilot directly above a user on the world board for a mode —
 * the gap-to-goal target shown on the game-over screen.
 */
export function nextAbove(userId, mode = "desktop", gameMode = "classic") {
  const best = getUserBest(userId, mode, gameMode);
  if (!best) return null;
  return (
    db
      .prepare(
        `SELECT u.callsign, MAX(s.score) AS score
         FROM users u JOIN scores s ON s.user_id = u.id AND s.mode = ? AND s.game_mode = ?
         WHERE u.id != ?
         GROUP BY u.id
         HAVING score > ?
         ORDER BY score ASC
         LIMIT 1`,
      )
      .get(mode, gameMode, userId, best) ?? null
  );
}

/** Nearest wingmate above a user on the world board (friendly rivalry hook). */
export function nextWingmateAbove(userId, mode = "desktop", gameMode = "classic") {
  const best = getUserBest(userId, mode, gameMode);
  if (!best) return null;
  const ids = friendIdsOf(userId);
  if (ids.length === 0) return null;
  const marks = ids.map(() => "?").join(",");
  return (
    db
      .prepare(
        `SELECT u.callsign, MAX(s.score) AS score
         FROM users u JOIN scores s ON s.user_id = u.id AND s.mode = ? AND s.game_mode = ?
         WHERE u.id IN (${marks})
         GROUP BY u.id
         HAVING score > ?
         ORDER BY score ASC
         LIMIT 1`,
      )
      .get(mode, gameMode, ...ids, best) ?? null
  );
}

/**
 * The pilot directly above a user on the COMBINED daily board (every device
 * merged into one ranking for the UTC day), the gap-to-goal target for
 * Daily Patrol score-submit responses. Fixes a 2026-08-18 bug: this used to
 * reuse the world ALL-TIME `nextAbove` for the run's own device, which could
 * (and did, per Lucas's screenshot) name a completely different pilot than
 * the one actually leading TODAY'S BOARD / the combined daily hint. Classic
 * and Iron Rain non-daily runs are untouched and keep calling `nextAbove`.
 */
export function nextAboveCombinedDaily(userId, dailyDate, knownBest = null) {
  const best = knownBest ?? getUserCombinedDailyBest(userId, dailyDate);
  if (!best) return null;
  return (
    db
      .prepare(
        `SELECT u.callsign, sub.score FROM (
           SELECT user_id, MAX(score) AS score
           FROM scores
           WHERE daily_date = ? AND game_mode = 'classic' AND user_id != ?
           GROUP BY user_id
           HAVING score > ?
           ORDER BY score ASC
           LIMIT 1
         ) sub JOIN users u ON u.id = sub.user_id`,
      )
      .get(dailyDate, userId, best) ?? null
  );
}

/** Nearest wingmate above a user on the COMBINED daily board (same fix as
 * nextAboveCombinedDaily, scoped to friends, see its doc comment). */
export function nextWingmateAboveCombinedDaily(userId, dailyDate, knownBest = null) {
  const best = knownBest ?? getUserCombinedDailyBest(userId, dailyDate);
  if (!best) return null;
  const ids = friendIdsOf(userId);
  if (ids.length === 0) return null;
  const marks = ids.map(() => "?").join(",");
  return (
    db
      .prepare(
        `SELECT u.callsign, MAX(s.score) AS score
         FROM users u JOIN scores s ON s.user_id = u.id AND s.daily_date = ? AND s.game_mode = 'classic'
         WHERE u.id IN (${marks})
         GROUP BY u.id
         HAVING score > ?
         ORDER BY score ASC
         LIMIT 1`,
      )
      .get(dailyDate, ...ids, best) ?? null
  );
}

// --- arenas ---

export function createArena(ownerId, name, code) {
  const r = db
    .prepare(`INSERT INTO arenas (code, name, owner_id, created_at) VALUES (?, ?, ?, ?)`)
    .run(code, name, ownerId, Date.now());
  db.prepare(`INSERT INTO arena_members (arena_id, user_id, joined_at) VALUES (?, ?, ?)`).run(
    r.lastInsertRowid,
    ownerId,
    Date.now(),
  );
  return getArenaByCode(code);
}

export const getArenaByCode = (code) =>
  db.prepare(`SELECT * FROM arenas WHERE code = ?`).get(code.toUpperCase());

export function joinArena(arenaId, userId) {
  db.prepare(
    `INSERT OR IGNORE INTO arena_members (arena_id, user_id, joined_at) VALUES (?, ?, ?)`,
  ).run(arenaId, userId, Date.now());
}

export const isArenaMember = (arenaId, userId) =>
  !!db
    .prepare(`SELECT 1 FROM arena_members WHERE arena_id = ? AND user_id = ?`)
    .get(arenaId, userId);

export function userArenas(userId) {
  return db
    .prepare(
      `SELECT a.code, a.name, a.owner_id = ? AS isOwner,
              (SELECT COUNT(*) FROM arena_members m WHERE m.arena_id = a.id) AS members
       FROM arenas a
       JOIN arena_members am ON am.arena_id = a.id AND am.user_id = ?
       ORDER BY am.joined_at DESC`,
    )
    .all(userId, userId);
}

// --- friends ---

/** The friendship row between two users, whichever direction it was created. */
export const getFriendship = (a, b) =>
  db
    .prepare(
      `SELECT * FROM friends
       WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`,
    )
    .get(a, b, b, a) ?? null;

export function requestFriend(fromId, toId) {
  db.prepare(
    `INSERT OR IGNORE INTO friends (requester_id, addressee_id, status, created_at)
     VALUES (?, ?, 'pending', ?)`,
  ).run(fromId, toId, Date.now());
}

/** Accept a pending request sent *to* userId. Returns true if one existed. */
export function acceptFriend(userId, requesterId) {
  const r = db
    .prepare(
      `UPDATE friends SET status = 'accepted'
       WHERE requester_id = ? AND addressee_id = ? AND status = 'pending'`,
    )
    .run(requesterId, userId);
  return r.changes > 0;
}

/** Remove a friendship or request in either direction (decline/cancel/unfriend). */
export function removeFriend(userId, otherId) {
  db.prepare(
    `DELETE FROM friends
     WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`,
  ).run(userId, otherId, otherId, userId);
}

/** Ids of accepted friends. */
export function friendIdsOf(userId) {
  return db
    .prepare(
      `SELECT CASE WHEN requester_id = ? THEN addressee_id ELSE requester_id END AS id
       FROM friends
       WHERE status = 'accepted' AND (requester_id = ? OR addressee_id = ?)`,
    )
    .all(userId, userId, userId)
    .map((r) => r.id);
}

/** Accepted friends with overall best and last-flown time. */
export function friendsOf(userId) {
  return db
    .prepare(
      `SELECT u.callsign, u.country,
              COALESCE((SELECT MAX(score) FROM scores WHERE user_id = u.id), 0) AS best,
              (SELECT MAX(created_at) FROM scores WHERE user_id = u.id) AS lastRunAt
       FROM friends f
       JOIN users u ON u.id = CASE WHEN f.requester_id = ? THEN f.addressee_id ELSE f.requester_id END
       WHERE f.status = 'accepted' AND (f.requester_id = ? OR f.addressee_id = ?)
       ORDER BY lastRunAt DESC NULLS LAST`,
    )
    .all(userId, userId, userId);
}

/** Pending requests: incoming (to accept) and outgoing (sent, waiting). */
export function friendRequests(userId) {
  const incoming = db
    .prepare(
      `SELECT u.callsign, u.country, f.created_at AS createdAt
       FROM friends f JOIN users u ON u.id = f.requester_id
       WHERE f.addressee_id = ? AND f.status = 'pending'
       ORDER BY f.created_at DESC`,
    )
    .all(userId);
  const outgoing = db
    .prepare(
      `SELECT u.callsign, u.country, f.created_at AS createdAt
       FROM friends f JOIN users u ON u.id = f.addressee_id
       WHERE f.requester_id = ? AND f.status = 'pending'
       ORDER BY f.created_at DESC`,
    )
    .all(userId);
  return { incoming, outgoing };
}

export const pendingFriendCount = (userId) =>
  db
    .prepare(`SELECT COUNT(*) AS c FROM friends WHERE addressee_id = ? AND status = 'pending'`)
    .get(userId).c;

/** Today's (or any day's) Daily Patrol board for a pilot and their wingmates. */
export function friendsDailyBoard(userId, dailyDate) {
  const ids = [userId, ...friendIdsOf(userId)];
  const marks = ids.map(() => "?").join(",");
  return db
    .prepare(
      `SELECT u.id AS userId, u.callsign, u.country,
              MAX(s.score) AS best, COUNT(s.id) AS runs,
              MAX(s.time_survived) AS bestTime
       FROM users u
       LEFT JOIN scores s
         ON s.user_id = u.id AND s.daily_date = ? AND s.game_mode = 'classic'
       WHERE u.id IN (${marks})
       GROUP BY u.id
       ORDER BY (MAX(s.score) IS NULL) ASC, MAX(s.score) DESC, MIN(s.created_at) ASC`,
    )
    .all(dailyDate, ...ids);
}

/** Best score per pilot among the user and their friends, ranked. */
export function friendsLeaderboard(userId, mode = "desktop", gameMode = "classic") {
  const ids = [userId, ...friendIdsOf(userId)];
  const marks = ids.map(() => "?").join(",");
  return db
    .prepare(
      `SELECT u.id AS userId, u.callsign, u.country,
              MAX(s.score) AS best, COUNT(s.id) AS runs,
              MAX(s.time_survived) AS bestTime
       FROM users u
       JOIN scores s ON s.user_id = u.id AND s.mode = ? AND s.game_mode = ?
       WHERE u.id IN (${marks})
       GROUP BY u.id
       ORDER BY best DESC, MIN(s.created_at) ASC`,
    )
    .all(mode, gameMode, ...ids);
}

/** Recent runs by friends (activity feed). */
export function friendActivity(userId, limit = 20) {
  const ids = friendIdsOf(userId);
  if (ids.length === 0) return [];
  const marks = ids.map(() => "?").join(",");
  return db
    .prepare(
      `SELECT u.callsign, u.country, s.score, s.time_survived AS timeSurvived,
              s.kills, s.mode, s.created_at AS createdAt
       FROM scores s JOIN users u ON u.id = s.user_id
       WHERE s.user_id IN (${marks})
       ORDER BY s.created_at DESC
       LIMIT ?`,
    )
    .all(...ids, limit);
}

// --- feedback ---

export function addFeedback({ userId = null, callsign = null, email = null, message, context = "" }) {
  db.prepare(
    `INSERT INTO feedback (user_id, callsign, email, message, context, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(userId, callsign, email, message, context, Date.now());
}

export function listFeedback(limit = 100) {
  return db
    .prepare(
      `SELECT id, callsign, email, message, context, created_at AS createdAt
       FROM feedback ORDER BY created_at DESC LIMIT ?`,
    )
    .all(limit);
}

// --- Pacific Time helpers (admin dashboard only) ---
// Lucas reads /admin from Vancouver, so per-day buckets and "today" counters
// use America/Vancouver calendar days, not UTC. SQLite has no named-timezone
// support and this server is zero-dependency, so we compute the CURRENT
// Vancouver UTC offset in Node and shift epochs before date(). Using today's
// offset for a whole 14-day window means rows within an hour of midnight can
// land one day off across a DST switch — fine for a hobby dashboard.
// (Player-facing Daily Patrol rollover uses patrolDateStr() in index.mjs.)

/** Milliseconds America/Vancouver lags behind UTC right now (7h PDT / 8h PST). */
function ptOffsetMs(now = Date.now()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Vancouver",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hour12: false,
  }).formatToParts(new Date(now));
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  const wallAsUtc = Date.UTC(
    get("year"), get("month") - 1, get("day"),
    get("hour") % 24, get("minute"), get("second"),
  );
  return Math.round((now - wallAsUtc) / 60000) * 60000;
}

/** Epoch ms of midnight America/Vancouver on civil date y-mo-d (DST-safe: one refinement step). */
function ptDayStart(y, mo, d) {
  const wall = Date.UTC(y, mo - 1, d, 0, 0, 0);
  const guess = wall + ptOffsetMs(Date.UTC(y, mo - 1, d, 12, 0, 0));
  return wall + ptOffsetMs(guess);
}

/** Epoch ms of the most recent midnight in America/Vancouver. */
function ptMidnightEpoch(now = Date.now()) {
  const [y, mo, d] = ptDateStr(now).split("-").map(Number);
  return ptDayStart(y, mo, d);
}

/**
 * [start, end) epoch ms bounding one Pacific Time calendar day, for the
 * admin dashboard's date selector. `dateStr` is "YYYY-MM-DD"; omitted means
 * today (PT). Returns null on a malformed string so the caller can 400.
 * end is the next civil day's start, so 23h/25h DST days are exact.
 */
export function ptDateBounds(dateStr) {
  const nextDay = (y, mo, d) => {
    const dt = new Date(Date.UTC(y, mo - 1, d + 1));
    return ptDayStart(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  };
  if (!dateStr) {
    const today = ptDateStr(Date.now());
    const [y, mo, d] = today.split("-").map(Number);
    return { start: ptDayStart(y, mo, d), end: nextDay(y, mo, d), dateStr: today };
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return { start: ptDayStart(y, mo, d), end: nextDay(y, mo, d), dateStr };
}

/** YYYY-MM-DD in America/Vancouver for an epoch ms. */
function ptDateStr(ms) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Vancouver" }).format(new Date(ms));
}

function shiftPtDate(dateStr, days) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/**
 * Upsert a hashed device. First visit creates the row (visit_days = 1).
 * Same PT calendar day does not bump visit_days; the next PT day does.
 * `at` is for tests; production always uses Date.now().
 */
export function upsertDevice(deviceHash, at = Date.now()) {
  if (!deviceHash) return;
  const existing = db
    .prepare(`SELECT first_seen, last_seen, visit_days FROM devices WHERE device_hash = ?`)
    .get(deviceHash);
  if (!existing) {
    db.prepare(
      `INSERT INTO devices (device_hash, first_seen, last_seen, visit_days) VALUES (?, ?, ?, 1)`,
    ).run(deviceHash, at, at);
    return;
  }
  const lastSeen = at > existing.last_seen ? at : existing.last_seen;
  const visitDays =
    ptDateStr(at) > ptDateStr(existing.last_seen) ? existing.visit_days + 1 : existing.visit_days;
  db.prepare(`UPDATE devices SET last_seen = ?, visit_days = ? WHERE device_hash = ?`).run(
    lastSeen,
    visitDays,
    deviceHash,
  );
}

export function getDevice(deviceHash) {
  return db
    .prepare(
      `SELECT device_hash AS deviceHash, first_seen AS firstSeen, last_seen AS lastSeen, visit_days AS visitDays
       FROM devices WHERE device_hash = ?`,
    )
    .get(deviceHash);
}

// --- visits (anonymous traffic beacons; admin dashboard only) ---

export function addVisit({
  ipHash,
  country = "",
  ref = "",
  path = "",
  platform = "",
  deviceHash = null,
  at = Date.now(),
}) {
  db.prepare(
    `INSERT INTO visits (ip_hash, country, ref, path, platform, device_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(ipHash, country, ref, path, platform, deviceHash, at);
  if (deviceHash) upsertDevice(deviceHash, at);
}

const PAYWALL_SOURCE_OK = new Set([
  "calendar_unlock",
  "archive_day",
  "guest_activate",
  "wingmates",
  "lobby_upsell",
  "patrol_complete",
  "settings",
  "gameover",
]);
const PAYWALL_STEP_OK = new Set([
  "open",
  "plan_monthly",
  "plan_yearly",
  "auth_prompt",
  "checkout_redirect",
  "checkout_error",
  "dismiss",
]);
const BILLING_KIND_OK = new Set(["checkout_created", "checkout_completed"]);

/** Insert one paywall funnel row. Returns false if source/step is not allowlisted. */
export function addPaywallEvent({
  source,
  step,
  signedIn = false,
  deviceHash = null,
  patrolDate,
  at = Date.now(),
}) {
  if (!PAYWALL_SOURCE_OK.has(source) || !PAYWALL_STEP_OK.has(step)) return false;
  const date = typeof patrolDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(patrolDate)
    ? patrolDate
    : ptDateStr(at);
  db.prepare(
    `INSERT INTO paywall_events (patrol_date, source, step, signed_in, device_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(date, source, step, signedIn ? 1 : 0, deviceHash ?? null, at);
  return true;
}

/** Checkout session created or checkout.session.completed webhook handled. */
export function addBillingEvent(kind, patrolDate, at = Date.now()) {
  if (!BILLING_KIND_OK.has(kind)) return false;
  const date = typeof patrolDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(patrolDate)
    ? patrolDate
    : ptDateStr(at);
  db.prepare(
    `INSERT INTO billing_events (kind, patrol_date, created_at) VALUES (?, ?, ?)`,
  ).run(kind, date, at);
  return true;
}

function emptyPaywallSlice() {
  return {
    byStep: {},
    bySource: {},
    uniqueOpenDevices: 0,
    signedInOpens: 0,
    guestOpens: 0,
    checkoutCreated: 0,
    checkoutCompleted: 0,
  };
}

function paywallSlice(dateWhere, dateParams) {
  const byStepRows = db
    .prepare(
      `SELECT step AS k, COUNT(*) AS c FROM paywall_events WHERE ${dateWhere} GROUP BY step`,
    )
    .all(...dateParams);
  const bySourceRows = db
    .prepare(
      `SELECT source AS k, COUNT(*) AS c FROM paywall_events WHERE ${dateWhere} GROUP BY source`,
    )
    .all(...dateParams);
  const uniqueOpenDevices = db
    .prepare(
      `SELECT COUNT(DISTINCT device_hash) AS c FROM paywall_events
       WHERE ${dateWhere} AND step = 'open' AND device_hash IS NOT NULL`,
    )
    .get(...dateParams).c;
  const signedInOpens = db
    .prepare(
      `SELECT COUNT(*) AS c FROM paywall_events
       WHERE ${dateWhere} AND step = 'open' AND signed_in = 1`,
    )
    .get(...dateParams).c;
  const guestOpens = db
    .prepare(
      `SELECT COUNT(*) AS c FROM paywall_events
       WHERE ${dateWhere} AND step = 'open' AND signed_in = 0`,
    )
    .get(...dateParams).c;
  const checkoutCreated = db
    .prepare(
      `SELECT COUNT(*) AS c FROM billing_events WHERE kind = 'checkout_created' AND ${dateWhere}`,
    )
    .get(...dateParams).c;
  const checkoutCompleted = db
    .prepare(
      `SELECT COUNT(*) AS c FROM billing_events WHERE kind = 'checkout_completed' AND ${dateWhere}`,
    )
    .get(...dateParams).c;
  return {
    byStep: Object.fromEntries(byStepRows.map((r) => [r.k, r.c])),
    bySource: Object.fromEntries(bySourceRows.map((r) => [r.k, r.c])),
    uniqueOpenDevices,
    signedInOpens,
    guestOpens,
    checkoutCreated,
    checkoutCompleted,
  };
}

/** Selected-day / last-7 / all-time paywall funnel for /api/admin/stats. */
export function paywallStatsForDay(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return emptyPaywallSlice();
  return paywallSlice("patrol_date = ?", [dateStr]);
}

export function paywallStatsAllTime() {
  return paywallSlice("1 = 1", []);
}

export function paywallStatsLast7(todayStr) {
  const today = todayStr && /^\d{4}-\d{2}-\d{2}$/.test(todayStr)
    ? todayStr
    : ptDateBounds().dateStr;
  const from = shiftPtDate(today, -6);
  return paywallSlice("patrol_date >= ? AND patrol_date <= ?", [from, today]);
}

/** Traffic overview for the admin dashboard. Days + "today" are Pacific Time. */
export function trafficStats() {
  const now = Date.now();
  const day = 24 * 3600 * 1000;

  const window = (since) =>
    db
      .prepare(
        `SELECT COUNT(*) AS visits, COUNT(DISTINCT ip_hash) AS uniques
         FROM visits WHERE created_at > ?`,
      )
      .get(since);

  // Shift epochs by the current PT offset so date() buckets on Vancouver days.
  const perDay = db
    .prepare(
      `SELECT date((created_at - ?) / 1000, 'unixepoch') AS day,
              COUNT(*) AS visits, COUNT(DISTINCT ip_hash) AS uniques
       FROM visits GROUP BY day ORDER BY day DESC LIMIT 14`,
    )
    .all(ptOffsetMs(now));

  const top = (column, since) =>
    db
      .prepare(
        `SELECT ${column} AS k, COUNT(*) AS visits, COUNT(DISTINCT ip_hash) AS uniques
         FROM visits WHERE created_at > ? AND ${column} != ''
         GROUP BY ${column} ORDER BY visits DESC LIMIT 12`,
      )
      .all(since);

  return {
    today: window(ptMidnightEpoch(now)), // since midnight PT, not rolling 24h
    week: window(now - 7 * day),
    total: window(0),
    perDay,
    countries: top("country", now - 14 * day),
    referrers: top("ref", now - 14 * day),
    platforms: top("platform", now - 14 * day),
    paths: top("path", now - 14 * day),
  };
}

// --- runs (analytics telemetry; leaderboards use the scores table) ---

export function insertRun(
  userId,
  {
    score,
    timeSurvived,
    kills,
    maxMultiplier,
    mode,
    gameMode,
    platform,
    deviceHash = null,
    runIndex = null,
    ruleset = null,
    mutator = null,
    odHot = null,
    odFires = null,
    ranked = null,
    at = Date.now(),
  },
) {
  const rankedVal = ranked === null || ranked === undefined ? null : ranked ? 1 : 0;
  db.prepare(
    `INSERT INTO runs (user_id, score, time_survived, kills, max_multiplier, mode, game_mode, platform, device_hash, run_index, ruleset, mutator, od_hot, od_fires, ranked, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    userId,
    score,
    timeSurvived,
    kills,
    maxMultiplier,
    mode ?? "desktop",
    gameMode ?? "classic",
    platform ?? "",
    deviceHash,
    runIndex,
    ruleset,
    mutator,
    odHot,
    odFires,
    rankedVal,
    at,
  );
  if (deviceHash) upsertDevice(deviceHash, at);
}

// --- switch registry (append-only: insert and read only) ---

export function insertFlagVersion({ key, effectiveFrom, enabled, params, paramsHash, note, actor, createdAt, emergency = false }) {
  const r = db
    .prepare(
      `INSERT INTO flag_versions (key, effective_from, enabled, params, params_hash, note, actor, created_at, emergency)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(key, effectiveFrom, enabled ? 1 : 0, params, paramsHash, note ?? null, actor, createdAt, emergency ? 1 : 0);
  flagVersionsGen++;
  return Number(r.lastInsertRowid);
}

/** Rows oldest first; one key, or every key when omitted. */
export const listFlagVersions = (key) =>
  key
    ? db.prepare(`SELECT * FROM flag_versions WHERE key = ? ORDER BY id`).all(key)
    : db.prepare(`SELECT * FROM flag_versions ORDER BY id`).all();

export function insertCreatorPreview({ flags, expiresAt, actor, note, createdAt }) {
  const r = db
    .prepare(`INSERT INTO creator_preview (flags, expires_at, actor, note, created_at) VALUES (?, ?, ?, ?, ?)`)
    .run(flags, expiresAt, actor, note ?? null, createdAt);
  return Number(r.lastInsertRowid);
}

export const latestCreatorPreview = () =>
  db.prepare(`SELECT * FROM creator_preview ORDER BY id DESC LIMIT 1`).get() ?? null;

/**
 * Ruleset health of the daily scores on `date`. Each stamp is `<id>+g<N>`
 * (see parseStamp). Returns `{ total, legacy, mismatch, stale }`:
 * legacy = NULL ruleset (pre-registry bundle), mismatch = NULL or base id
 * differs from `expectedId`, stale = a non-null stamp whose generation is below
 * `requiredGen` (a bundle that cannot play that day's params). Scores are
 * accepted regardless; this is reporting only.
 */
export function rulesetHealthForDay(date, expectedId, requiredGen = 1) {
  const rows = db
    .prepare(`SELECT ruleset, COUNT(*) AS n FROM scores WHERE daily_date = ? GROUP BY ruleset`)
    .all(date);
  const out = { total: 0, legacy: 0, mismatch: 0, stale: 0 };
  for (const r of rows) {
    out.total += r.n;
    const st = parseStamp(r.ruleset);
    if (!st) {
      out.legacy += r.n;
      out.mismatch += r.n;
      continue;
    }
    if (st.base !== expectedId) out.mismatch += r.n;
    if (st.gen < requiredGen) out.stale += r.n;
  }
  return out;
}

/**
 * Which mutator the daily scores on `date` say they flew, relative to the
 * overlay entry `overlayId` that the schedule can put on that day. Reporting
 * only (the field is client-supplied and never trusted for scoring):
 * flown = the stamp names the overlay entry, other = a stamp naming something
 * else (an older or stale bundle flying the legacy pick), unreported = NULL (a
 * bundle that predates the field, so also an old bundle on an overlay day).
 */
export function mutatorMixForDay(date, overlayId) {
  const rows = db
    .prepare(`SELECT mutator, COUNT(*) AS n FROM scores WHERE daily_date = ? GROUP BY mutator`)
    .all(date);
  const out = { total: 0, flown: 0, other: 0, unreported: 0 };
  for (const r of rows) {
    out.total += r.n;
    if (r.mutator == null) out.unreported += r.n;
    else if (r.mutator.split(",").includes(overlayId)) out.flown += r.n;
    else out.other += r.n;
  }
  return out;
}

/**
 * When the first real Classic score of patrol `date` was submitted, over every
 * stored row (no bots, no board limit, not only each pilot's best). `liveAt` is
 * the first one inside the patrol's own window [start, end). Rows outside it are
 * counted apart: `before` = filed ahead of the patrol (crew rehearsal), `after`
 * = filed once it closed (archive flight or late finish; the table cannot tell
 * which). Submission times only, never launch times. Covered by
 * idx_scores_daily_board, so it reads that one day's index rows.
 */
export function firstDailyScore(date, start, end) {
  const r = db
    .prepare(
      `SELECT COUNT(*) AS total,
              MIN(created_at) AS firstAt,
              MIN(CASE WHEN created_at >= ? AND created_at < ? THEN created_at END) AS liveAt,
              COALESCE(SUM(created_at < ?), 0) AS before,
              COALESCE(SUM(created_at >= ?), 0) AS after
       FROM scores WHERE daily_date = ? AND game_mode = 'classic'`,
    )
    .get(start, end, start, end, date);
  return { ...r, live: r.total - r.before - r.after };
}

/** Back-compat wrapper (counts only the id, ignores the generation suffix). */
export const rulesetMismatchForDay = (date, expectedId) => {
  const { total, legacy, mismatch } = rulesetHealthForDay(date, expectedId, 1);
  return { total, legacy, mismatch };
};

/** Nth-percentile of a runs column (0..1), by sorted offset. */
function runPercentile(column, p, total) {
  if (!total) return 0;
  const offset = Math.min(total - 1, Math.max(0, Math.floor((total - 1) * p)));
  return (
    db.prepare(`SELECT ${column} AS v FROM runs ORDER BY ${column} LIMIT 1 OFFSET ?`).get(offset)
      ?.v ?? 0
  );
}

/** Everything the admin dashboard shows, in one call. */
export function adminStats() {
  const now = Date.now();
  const day = 24 * 3600 * 1000;

  const totals = db
    .prepare(
      `SELECT COUNT(*) AS runs,
              COUNT(DISTINCT user_id) AS signedInPlayers,
              SUM(user_id IS NULL) AS anonRuns,
              AVG(time_survived) AS avgTime,
              MIN(time_survived) AS minTime,
              MAX(time_survived) AS maxTime,
              AVG(score) AS avgScore,
              MIN(score) AS minScore,
              MAX(score) AS maxScore,
              AVG(kills) AS avgKills,
              AVG(max_multiplier) AS avgMaxMultiplier,
              MAX(max_multiplier) AS bestMultiplier
       FROM runs`,
    )
    .get();
  const n = totals.runs ?? 0;

  const bucket = (lo, hi) =>
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM runs WHERE time_survived >= ? AND time_survived < ?`,
      )
      .get(lo, hi).c;

  // Pacific Time days (current PT offset — see the PT helpers above).
  const perDay = db
    .prepare(
      `SELECT date((created_at - ?) / 1000, 'unixepoch') AS day, COUNT(*) AS runs,
              COUNT(DISTINCT user_id) AS players
       FROM runs GROUP BY day ORDER BY day DESC LIMIT 14`,
    )
    .all(ptOffsetMs(now));

  const modeSplit = db
    .prepare(`SELECT mode, COUNT(*) AS runs FROM runs GROUP BY mode`)
    .all();
  const platformSplit = db
    .prepare(`SELECT platform, COUNT(*) AS runs FROM runs GROUP BY platform`)
    .all();
  const gameModeSplit = db
    .prepare(`SELECT game_mode AS gameMode, COUNT(*) AS runs FROM runs GROUP BY game_mode`)
    .all();

  const users = db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(created_at > ?) AS newToday,
              SUM(created_at > ?) AS newThisWeek
       FROM users`,
    )
    .get(ptMidnightEpoch(now), now - 7 * day); // "today" = since midnight PT

  const returning = db
    .prepare(
      `SELECT COUNT(*) AS c FROM (
         SELECT user_id FROM runs WHERE user_id IS NOT NULL
         GROUP BY user_id HAVING COUNT(*) > 1
       )`,
    )
    .get().c;

  const community = {
    feedback: db.prepare(`SELECT COUNT(*) AS c FROM feedback`).get().c,
    feedbackWithEmail: db
      .prepare(`SELECT COUNT(*) AS c FROM feedback WHERE email IS NOT NULL`)
      .get().c,
    arenas: db.prepare(`SELECT COUNT(*) AS c FROM arenas`).get().c,
    badgesAwarded: db.prepare(`SELECT COUNT(*) AS c FROM badges`).get().c,
    badgeCounts: db
      .prepare(`SELECT badge_id AS badge, COUNT(*) AS holders FROM badges GROUP BY badge_id ORDER BY holders DESC`)
      .all(),
  };

  return {
    users: { ...users, returningPlayers: returning },
    traffic: trafficStats(),
    runs: {
      total: n,
      anonymous: totals.anonRuns ?? 0,
      signedInPlayers: totals.signedInPlayers ?? 0,
      perDay,
      modeSplit,
      platformSplit,
      gameModeSplit,
    },
    gameLength: {
      avg: totals.avgTime ?? 0,
      median: runPercentile("time_survived", 0.5, n),
      min: totals.minTime ?? 0,
      max: totals.maxTime ?? 0,
      buckets: {
        "under 30s": bucket(0, 30),
        "30-60s": bucket(30, 60),
        "1-2m": bucket(60, 120),
        "2-5m": bucket(120, 300),
        "5m+": bucket(300, Number.MAX_SAFE_INTEGER),
      },
    },
    score: {
      avg: totals.avgScore ?? 0,
      median: runPercentile("score", 0.5, n),
      p90: runPercentile("score", 0.9, n),
      p99: runPercentile("score", 0.99, n),
      min: totals.minScore ?? 0,
      max: totals.maxScore ?? 0,
    },
    combat: {
      avgKills: totals.avgKills ?? 0,
      killsPerMinute:
        totals.avgTime > 0 ? (totals.avgKills ?? 0) / (totals.avgTime / 60) : 0,
      avgMaxMultiplier: totals.avgMaxMultiplier ?? 0,
      bestMultiplier: totals.bestMultiplier ?? 0,
    },
    community,
    paywall: {
      allTime: paywallStatsAllTime(),
      last7: paywallStatsLast7(ptDateBounds().dateStr),
    },
  };
}

/**
 * Analytics for one Pacific Time calendar day, for the admin dashboard's
 * date selector (`dateStr` "YYYY-MM-DD", omitted = today). Mirrors the
 * runs/traffic slices of adminStats() above but scoped to that single day
 * instead of all-time / rolling windows. Returns null on a bad date string.
 */
export function adminStatsForDay(dateStr, { untilMs } = {}) {
  const bounds = ptDateBounds(dateStr);
  if (!bounds) return null;
  const { start, dateStr: date } = bounds;
  let { end } = bounds;
  if (untilMs != null) {
    const until = Number(untilMs);
    if (Number.isFinite(until)) end = Math.min(end, Math.max(start, until));
  }

  const visits = db
    .prepare(
      `SELECT COUNT(*) AS visits, COUNT(DISTINCT ip_hash) AS uniques
       FROM visits WHERE created_at >= ? AND created_at < ?`,
    )
    .get(start, end);
  const topVisits = (column) =>
    db
      .prepare(
        `SELECT ${column} AS k, COUNT(*) AS visits, COUNT(DISTINCT ip_hash) AS uniques
         FROM visits WHERE created_at >= ? AND created_at < ? AND ${column} != ''
         GROUP BY ${column} ORDER BY visits DESC LIMIT 12`,
      )
      .all(start, end);

  const totals = db
    .prepare(
      `SELECT COUNT(*) AS runs,
              COUNT(DISTINCT user_id) AS signedInPlayers,
              SUM(user_id IS NULL) AS anonRuns,
              AVG(time_survived) AS avgTime,
              MIN(time_survived) AS minTime,
              MAX(time_survived) AS maxTime,
              AVG(score) AS avgScore,
              MIN(score) AS minScore,
              MAX(score) AS maxScore,
              AVG(kills) AS avgKills,
              AVG(max_multiplier) AS avgMaxMultiplier,
              MAX(max_multiplier) AS bestMultiplier,
              SUM(time_survived >= 30 AND od_hot > 0) AS hot30,
              SUM(time_survived >= 30 AND od_hot IS NOT NULL) AS hot30Known,
              SUM(time_survived >= 30 AND od_hot IS NULL) AS hot30Missing
       FROM runs WHERE created_at >= ? AND created_at < ?`,
    )
    .get(start, end);
  const n = totals.runs ?? 0;

  const bucket = (lo, hi) =>
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM runs
         WHERE created_at >= ? AND created_at < ? AND time_survived >= ? AND time_survived < ?`,
      )
      .get(start, end, lo, hi).c;

  const percentile = (column, p) => {
    if (!n) return 0;
    const offset = Math.min(n - 1, Math.max(0, Math.floor((n - 1) * p)));
    return (
      db
        .prepare(
          `SELECT ${column} AS v FROM runs
           WHERE created_at >= ? AND created_at < ? ORDER BY ${column} LIMIT 1 OFFSET ?`,
        )
        .get(start, end, offset)?.v ?? 0
    );
  };

  const split = (column) =>
    db
      .prepare(
        `SELECT ${column} AS k, COUNT(*) AS runs FROM runs
         WHERE created_at >= ? AND created_at < ? GROUP BY ${column}`,
      )
      .all(start, end);

  const newUsers = db
    .prepare(`SELECT COUNT(*) AS c FROM users WHERE created_at >= ? AND created_at < ?`)
    .get(start, end).c;

  const newDevices = db
    .prepare(`SELECT COUNT(*) AS c FROM devices WHERE first_seen >= ? AND first_seen < ?`)
    .get(start, end).c;
  // Who was active on this day comes from the timestamped visits and runs (both
  // feed upsertDevice), never from devices.last_seen: that column only holds the
  // latest activity, so a later visit would erase the device from earlier days.
  // One query over the day's rows answers returning, D1 and D7 together.
  const d1 = ptDateBounds(shiftPtDate(date, -1));
  const d7 = ptDateBounds(shiftPtDate(date, -7));
  const active = db
    .prepare(
      `SELECT COUNT(*) AS devices,
              COALESCE(SUM(d.first_seen >= ? AND d.first_seen < ?), 0) AS d1,
              COALESCE(SUM(d.first_seen >= ? AND d.first_seen < ?), 0) AS d7
       FROM (
         SELECT device_hash FROM visits
         WHERE created_at >= ? AND created_at < ? AND device_hash IS NOT NULL
         UNION
         SELECT device_hash FROM runs
         WHERE created_at >= ? AND created_at < ? AND device_hash IS NOT NULL
       ) a
       JOIN devices d ON d.device_hash = a.device_hash
       WHERE d.first_seen < ?`,
    )
    .get(d1.start, d1.end, d7.start, d7.end, start, end, start, end, start);
  const returningDevices = active.devices;
  // Cohort size: devices first seen on that day. Zero means nobody could return,
  // so the rate has no meaning (the admin page shows n/a, not 0%).
  const cohortSize = (b) =>
    db
      .prepare(`SELECT COUNT(*) AS c FROM devices WHERE first_seen >= ? AND first_seen < ?`)
      .get(b.start, b.end).c;
  const d1Eligible = cohortSize(d1);
  const d7Eligible = cohortSize(d7);

  const firstRunCount = db
    .prepare(
      `SELECT COUNT(*) AS c FROM runs
       WHERE created_at >= ? AND created_at < ? AND run_index = 0`,
    )
    .get(start, end).c;
  const laterRunCount = db
    .prepare(
      `SELECT COUNT(*) AS c FROM runs
       WHERE created_at >= ? AND created_at < ? AND run_index > 0`,
    )
    .get(start, end).c;
  const indexedPercentile = (count, extraWhere, p) => {
    if (!count) return 0;
    const offset = Math.min(count - 1, Math.max(0, Math.floor((count - 1) * p)));
    return (
      db
        .prepare(
          `SELECT time_survived AS v FROM runs
           WHERE created_at >= ? AND created_at < ? AND ${extraWhere}
           ORDER BY time_survived LIMIT 1 OFFSET ?`,
        )
        .get(start, end, offset)?.v ?? 0
    );
  };

  return {
    date,
    traffic: {
      visits: visits.visits ?? 0,
      uniques: visits.uniques ?? 0,
      countries: topVisits("country"),
      referrers: topVisits("ref"),
      platforms: topVisits("platform"),
      paths: topVisits("path"),
    },
    users: { new: newUsers },
    retention: {
      returningDevices,
      newDevices,
      d1Return: d1Eligible ? active.d1 / d1Eligible : 0,
      d7Return: d7Eligible ? active.d7 / d7Eligible : 0,
      d1Eligible,
      d7Eligible,
    },
    runs: {
      total: n,
      anonymous: totals.anonRuns ?? 0,
      signedInPlayers: totals.signedInPlayers ?? 0,
      modeSplit: split("mode").map((r) => ({ mode: r.k, runs: r.runs })),
      platformSplit: split("platform").map((r) => ({ platform: r.k, runs: r.runs })),
      gameModeSplit: split("game_mode").map((r) => ({ gameMode: r.k, runs: r.runs })),
      // Finished runs of 30s or more whose overdrive went hot at least once, out
      // of those that reported the counter. NULL od_hot (an older bundle or a
      // rejected value) is missing, never zero. Runs, not pilots or launches.
      hot30: {
        hot: totals.hot30 ?? 0,
        known: totals.hot30Known ?? 0,
        missing: totals.hot30Missing ?? 0,
      },
    },
    gameLength: {
      avg: totals.avgTime ?? 0,
      median: percentile("time_survived", 0.5),
      firstRunMedian: indexedPercentile(firstRunCount, "run_index = 0", 0.5),
      laterRunMedian: indexedPercentile(laterRunCount, "run_index > 0", 0.5),
      min: totals.minTime ?? 0,
      max: totals.maxTime ?? 0,
      buckets: {
        "under 30s": bucket(0, 30),
        "30-60s": bucket(30, 60),
        "1-2m": bucket(60, 120),
        "2-5m": bucket(120, 300),
        "5m+": bucket(300, Number.MAX_SAFE_INTEGER),
      },
    },
    score: {
      avg: totals.avgScore ?? 0,
      median: percentile("score", 0.5),
      p90: percentile("score", 0.9),
      p99: percentile("score", 0.99),
      min: totals.minScore ?? 0,
      max: totals.maxScore ?? 0,
    },
    combat: {
      avgKills: totals.avgKills ?? 0,
      killsPerMinute:
        totals.avgTime > 0 ? (totals.avgKills ?? 0) / (totals.avgTime / 60) : 0,
      avgMaxMultiplier: totals.avgMaxMultiplier ?? 0,
      bestMultiplier: totals.bestMultiplier ?? 0,
    },
    paywall: paywallStatsForDay(date),
  };
}

// --- badges ---

/** Award a badge; returns true if it was newly earned. */
export function awardBadge(userId, badgeId) {
  const r = db
    .prepare(`INSERT OR IGNORE INTO badges (user_id, badge_id, earned_at) VALUES (?, ?, ?)`)
    .run(userId, badgeId, Date.now());
  return r.changes > 0;
}

export const userBadges = (userId) =>
  db
    .prepare(`SELECT badge_id AS id, earned_at AS earnedAt FROM badges WHERE user_id = ? ORDER BY earned_at`)
    .all(userId);

/** Last N ranked runs, oldest first (profile score-history graph). */
export function scoreHistory(userId, limit = 40) {
  return db
    .prepare(
      `SELECT score, mode, created_at AS createdAt
       FROM scores WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`,
    )
    .all(userId, limit)
    .reverse();
}

/** Career aggregates used by cumulative badges and public profiles. */
export function userCareer(userId) {
  return db
    .prepare(
      `SELECT COUNT(*) AS runs,
              COALESCE(SUM(kills), 0) AS totalKills,
              COALESCE(SUM(time_survived), 0) AS totalTime,
              COALESCE(MAX(time_survived), 0) AS bestTime,
              COALESCE(MAX(kills), 0) AS bestKills,
              COALESCE(MAX(score), 0) AS bestScore,
              COALESCE(MAX(max_multiplier), 0) AS bestMultiplier
       FROM scores WHERE user_id = ?`,
    )
    .get(userId);
}
