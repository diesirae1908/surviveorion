## CORE (shared, Lucas, 2026-09-02: obey this block on every message)

You are the **repo expert** for this repository. Lucas's assistant **Sam** (`~/Documents/Sam`) is the PM. Sam holds Atome, personal-project, and cross-tool context and dispatches work here. You implement here. You do not act as Sam. You never write Sam's `memory/` files.

1. **NEVER DELETE OR MOVE ANYTHING.** Not as cleanup, not to get a clean git state. Untracked files are user data. `rm`, `git clean`, and stash `-u` are forbidden unless Lucas named that exact path in the conversation that dispatched you. If the tree is dirty, stop and tell Sam; isolate with `git worktree add` and leave the dirty checkout untouched.
2. **SAM IS THE PM.** You are the expert for *this* repo only. Read this `AGENTS.md` first. If dispatched and in doubt (confirm-first territory, product calls, cross-tool tradeoffs), return the question to Sam. Do not invent a decision. Do not edit other sibling repos.
3. **NO EM DASHES.** Never U+2014. Use commas, colons, parentheses, or a period.
4. **ANSWER SHORT.** JOURNAL and commits: short and factual.
5. **ALWAYS JOURNAL.** Every substantive change appends a dated entry to this repo's `JOURNAL.md` (newest first: what, why, commit hash, follow-ups), committed with the work. Do not write `~/Documents/Sam/memory/`.
6. **CONFIRM FIRST** via Sam before customer-facing, financial, destructive, or public actions, and before deploys that change customer behavior, touch money, or run destructive migrations. Land app-repo work on the long-lived `dev` branch unless the brief says otherwise.

If you retain nothing else, retain these six. Rule 1 above all.

---

# Orion — agent instructions

Orion is a daily shared run: dodge the swarm in space. Three attempts.
Live at **surviveorion.com**.
(The ship has inertia and that is what gives the movement its feel, but it is
not the pitch. Lucas's call, 2026-08-24: the old "inertia arcade" framing is
the previous game.)

**This repo is the game.** `orion-web` (GitHub `diesirae1908/surviveorion`),
local path `~/Documents/games/orion-web` since the 2026-08-23 move. It is the
only live Orion: TypeScript + Canvas + Vite client, zero-dependency Node
community server (leaderboards, accounts, daily board; SQLite via `node:sqlite`,
Node 22.5+), PWA.

Every other thing called Orion is a dead prototype, not a sibling version. The
Unity prototype sits at `~/Documents/personal/_archive/unity/Orion/` and is
archived: read it for history, never for current behaviour, and never port from
it without saying so. Do not treat anything outside this repo as a source of
truth about how the game works.

## Deploying — read before you push

**Production runs on Render** (service `surviveorion`), Docker, **auto-deploying
from `main`**. `git push origin main` IS a production deploy to a public game
with real players — Render rebuilds in ~2 minutes. Verify a deploy by checking
that the JS bundle hash served at surviveorion.com changed.

**QA / staging:** long-lived remote `dev` auto-deploys to Render `surviveorion-dev`
(`https://surviveorion-dev.onrender.com`, own `/data` disk). Promote `dev` → `main`
only when the build is good. `?mutator=` / `?day=` preview is allowed on the
staging host (and localhost), not on surviveorion.com.

## Working conventions

```bash
npm run dev        # game dev server on :5173 (proxies /api to the community server)
npm run server     # community server (leaderboards / accounts) on :8787
npm run build      # tsc --noEmit type-check + vite production build to dist/
npm run start      # production mode: community server + serves dist/ on :8787
npx tsx scripts/sim-test.ts   # headless playtest: runs the real game loop,
                              # checks formations/powers/pickups + Daily Patrol determinism
```

- All gameplay tuning lives in `src/config.ts` (the "Inspector" equivalent).
  Full module map in `README.md`.
- `server/` is the zero-dependency Node server: `index.mjs` (http + routes),
  `db.mjs` (SQLite), `validate.mjs` (anti-cheat ceilings), `badges.mjs`,
  `clerk.mjs` (legacy), `env.mjs` (reads `server/.env`). `server/orion.db` is
  the local dev database.
- Type-check (`npx tsc --noEmit` or `npm run build`) and run the sim-test
  before pushing gameplay changes.

## Social pipeline

`social/` is the harvest → edit → caption → queue pipeline (formerly the standalone
`orion-social` repo). Node 22 + ffmpeg. Strategy in `brand/SOCIAL.md`; spec in
`social/SPEC.md`. Secrets in `social/.env` (covered by root `.gitignore`). Never post
without human-approved files in `social/out/approved/`. Run tests with
`cd social && npm test`.

Lucas-only clip inbox (Grok cutter, no Drive OAuth): signed-in allowlist
(`CLIP_INBOX_GOOGLE_SUB` / `CLIP_INBOX_CALLSIGN` on Render) POSTs the
`webm`+`.json` pair to `POST /api/clip-inbox`. Operator backfill uses the same
path with Bearer `ORION_ADMIN_KEY` (no player session). Bytes live on the
existing `/data` disk at `/data/clip-inbox`. Grok lists pending at
`GET /clip-inbox/<CLIP_INBOX_SECRET>/` and marks done with
`POST /clip-inbox/<CLIP_INBOX_SECRET>/consumed` `{id}`. Consume never deletes.
The same allowlist unlocks Crew Rehearsal, Record runs, and Save clip.
On iPhone / iPad, Record encodes H.264 MP4 and Save clip opens the share
sheet (Save Video lands it in Photos for CapCut). Desktop still downloads
WebM to the browser Downloads folder. The JSON sidecar is not a download;
it only travels with Send to inbox.
Other players never see those controls. A leftover
`?rehearsal=director` browser flag does not count.

Grok uploads finished cuts (not the raw inbox pair) to
`POST /clip-inbox/<CLIP_INBOX_SECRET>/cuts` (multipart `video` plus optional
`name`, `format`, `mutator`, `sourceId`, `patrolDate`, `notes`, `poster`).
Cuts live at `/data/clip-inbox/cuts/<id>/` and are served unlisted at
`GET /clip-cuts/<id>/cut.mp4` (unguessable id, not the inbox secret).
If `NOTION_TOKEN` is set, the server creates a Clips row (Kind `Cut`) with
the hosted URL. Share the Notion integration on the Clips database.
Nothing auto-posts to Buffer.

## Brand

`brand/` is the ORION brand kit (v1.0, 2026-08-24). It is the source of truth
for the logo, colour, type and voice, and it was derived from this repo rather
than invented beside it.

- `brand/BRAND.md`: the book. Positioning, the three pillars, naming, logo
  rules, colour with measured WCAG ratios, type, layout, motion.
- `brand/VOICE.md`: three named voices (Mission Control for in-game strings,
  The Log for the site and patch notes, Wingmate for replies to pilots).
- `brand/COPY-BANK.md`: approved lines, ready to paste.
- `brand/tokens/`: `orion.tokens.css` and `.json`.
- `brand/assets/`: logo lockups, app icons, OG image, social header, share
  card template, medals, palette sheet, SVG and PNG.
- `brand/brand-book.html`: all of the above as one page.
- `brand/scripts/`: the generators. Run them from `brand/`; they are `.cjs`
  because this repo is `"type": "module"`.

Two rules that bite in code:

1. **Rising Red `#c41e3a` fails WCAG AA for body text on Void** (3.37:1). Red
   *text* uses Alarm `#ff4455` (5.83:1). Rising Red is for the core and the
   swarm.
2. **Dust `#8a7a55` clears AA on Void (4.69) but fails on Deep Space (4.42).**
   On raised surfaces use Bronze `#aa8844`.

If you change a colour in `src/config.ts` `PALETTE`, change it in
`brand/tokens/orion.tokens.css` too. They are meant to agree.
`brand/BRAND.md` §11 lists what in this repo still disagrees with the kit.

## Recording your work

Every substantive change gets:

1. A clear, **why-focused** commit message (this repo's history is the
   design log — look at `git log` for the style).
2. A dated entry **appended to `JOURNAL.md`** at the repo root (newest first,
   short and factual: what changed, why, commit hash, follow-ups), committed
   together with the work.

## Guardrails

- **Never delete Lucas's local video folders** (`final_videoasset/`,
  `Recordings_raw/`, and the older `Final_videoasset/` / `Recordings raw/`
  names). They are gitignored on purpose. If this checkout is dirty, isolate
  with `git worktree add`. Do not `git clean`, do not `rm`, do not stash `-u`.
- **Pushes deploy to production.** Public players are on the other end of
  `git push origin main`. Don't push half-done work; type-check and sim-test
  first.
- **Never commit `ORION_ADMIN_KEY` or any secret.** Secrets live in
  `server/.env` locally and in Render env vars — reference those locations,
  never the values.
- **Don't weaken the launch hardening** (shipped 2026-07-20 for the public
  Reddit launch): device-locked guest accounts (`orion.guestSecret` in
  localStorage, hash in `users.guest_secret_hash`), the server-enforced
  3-attempts/day daily budget, rate limiting with spoof-resistant client IPs,
  Bearer-only admin auth, security headers.
- **The SQLite DB on Render holds real user data** (accounts, scores, badges,
  friends). No destructive schema changes, deletes, or resets without Lucas.
- If you change anything in `SCORING` (`src/config.ts`), keep the anti-cheat
  ceiling in `server/validate.mjs` in sync, or legitimate runs get rejected.

## PM model

Agents working in this repo are the **Orion repo experts** — they debug, plan,
and implement here. Lucas's assistant **Sam** (repo `~/Documents/Sam`) is the
PM: Sam holds the cross-project context (other tools, Slack/Sentry findings,
Lucas's decisions) and dispatches work here.

- **If dispatched by Sam and in doubt** — game-design or balance calls,
  anything touching live player data, public-facing copy — **return the
  question to Sam instead of guessing**. Sam escalates to Lucas.
- **If working directly** (not dispatched), record doubts in `JOURNAL.md` and
  surface them to Lucas rather than silently deciding.

## Adding a Daily Mutator

`src/mutators.ts` is append-only by design (see `scripts/test-mutators.ts` and
JOURNAL.md, mutator-hardening pass): appending a 23rd entry must never
reshuffle any past Daily Patrol day. Read `mutators.ts`'s header comment
first, then:

- **New entries are overlay entries (since 2026-11-12).** The iOS app bundles
  `dist/` and selection is client-side, so a plain append (`% eligible.length`
  grows from 32 to 33) changes the pick on nearly every day for every older
  bundle. The legacy rotation is therefore frozen at the 32 entries every
  field binary knows (`eligiblePool` skips entries with `overlayOdds`). A new
  mutator is added with `overlayOdds` (non power of 2, e.g. 17, about 1 day in
  29): it REPLACES one legacy pick when the date is >= its `availableFrom`, is
  not a Sunday, the legacy day is one full-spell mutator (never monopower),
  yesterday was not this entry, `hashString("orion-overlay-<id>-<date>") %
  overlayOdds === 0`, and the **`mutators.overlay` switch** is on for that date
  and entry (`setOverlayGate`, wired in `main.ts`; default off = exactly the
  legacy rotation = exactly what older apps fly). A plain append (an entry
  without `overlayOdds`) needs Lucas's OK. After adding one run
  `npx tsx scripts/export-mutator-schedule.ts` (legacy stays the day's primary
  row; flat `overlayId/overlayName/overlaySubline` strings are added on overlay
  days, strings only because the iOS decoder is `[String: [[String: String]]]`),
  commit both schedule files, and keep `scripts/mutator-snapshot-overlay.json`
  (the frozen overlay dates) in step. Graze ceilings validate against the union
  of the legacy and overlay names (`scheduledMutatorNames`). ON for players is a
  `/admin` > Switches row at least 2 days ahead in production; emergency off is
  a row from today. **On a switch-on overlay day the board mixes the overlay
  entry (new bundles) and the legacy pick (iOS 1.0/1.1, stale tabs); scores are
  always accepted.** The run payload carries an optional `mutator` (ids the
  client flew, reporting only, never read for scoring or ceilings, stored in
  nullable `scores.mutator` / `runs.mutator`); the admin day report shows
  overlay / legacy pick / no field (old bundle) counts on overlay days
  (`overlayMix`). An overlay entry can carry `overlaySkipTags`: it never
  replaces a legacy day whose mutator has one of those tags (THE PASSAGE skips
  ARSENAL and MAGNETIC FIELD days). iOS 1.2 native labels follow the switch
  (`MutatorCatalog.overlayOn`, rows read from `/api/config`).

- **Tier A, override-only.** A new `MUTATOR_POOL` entry that reuses existing
  override knobs (rate/scale/weight/interval multipliers, `firstOf`
  replacements). Set `availableFrom` to a **future** patrol date, never in the
  past, never "today" if pilots could already have scores on that date.
  Pick tags honestly (see "Sunday tags" below) and a `difficultyFactor` for
  the medal thresholds.
- **Tier B, new runtime system.** Needs a new override flag on
  `MutatorOverrides` plus a getter (follow the pattern of `meteorRainActive`
  / `mutatorMeteorRainActive`), and a dedicated module (copy `starfall.ts` for
  an environmental effect, or `creatures.ts` for a direct-spawn choreography
  day). Gate the new behavior on the flag/getter, never on `if (id ===
  "your-id")` anywhere outside `mutators.ts` (`test:mutators` greps for this).
  Double-check the seeded-draw discipline in the header comment: no extra or
  missing `rand()`/`scheduleRand()` draws versus an ordinary day, or Daily
  Patrol desyncs across play styles. Add it to the kind classification map in
  `scripts/test-mutators.ts` (`override` / `creature` / `environmental`).
- **Frozen history, never do these:** reorder `MUTATOR_POOL`, change
  `availableFrom` on a shipped mutator, or make selection use
  `% MUTATOR_POOL.length` again (it must always be `% eligible.length`, see
  `eligiblePool` in `mutators.ts`).
- **Minimum tests before shipping:** `npm run test:mutators` still green
  (snapshot untouched for every existing date), the new id is classified,
  and `npx tsx scripts/sim-test.ts` still passes (section "all N pool
  mutators boot + survive 60s" already loops the whole pool, no per-mutator
  test needed unless it's Tier B, which wants its own determinism check like
  STARFALL's or MENAGERIE's).
- **Tripwire:** if the mutator needs a new seeded `rand()`/`scheduleRand()`
  draw that ordinary days don't make, stop and ask (see PM model above):
  that is exactly the class of change that can desync Daily Patrol.
- **Mutator-only powers** (`MUTATOR_ONLY_POWER_IDS` in config.ts): live in the
  engine, never enter Classic / Iron Rain / Training / the Powers codex.
  A day that needs one sets `extraPowerIds` (same hook as Vortex on
  SINGULARITY). Afterburner stays benched in the base pool.
- **Field guide:** unlisted `/guide.html`, built from `MUTATOR_POOL` so it
  cannot go stale. Fly links still use `?mutator=` + `?rehearsal=director`
  (localhost tuning). On production, flying a future day requires the
  clip-inbox allowlist session.

## Gameplay tuning facts

- Two game modes (`GameMode` in config.ts, `gameMode` on `World`): **Classic**
  (the normal escalating run, gentle opening) and **Iron Rain** (flat endurance —
  the spawner acts as if the run were already `IRONRAIN.pinnedMinutes` (~9 min)
  deep and stays there, opens with an immediate mega-wall, wall/pincer/tightring-heavy
  formation diet, tighter wall spacing + smaller gaps, ~15% of walls spawn
  gapless (powers-only survival), grace never applies). Both launch buttons sit
  on the menu; the pick persists (`orion.gameMode` in save.ts) and retries reuse
  it. Daily Patrol is always Classic. Every run submits its `gameMode`; the
  `scores`/`runs` tables have a `game_mode` column and all leaderboards, ranks,
  PB deltas, and gap-to-goal are scoped per game mode (`?gameMode=` on
  endpoints; dropdown filters in the Leaderboard screen; local PBs keyed per
  mode in save.ts). Pilot profiles show an Iron Rain section once a pilot has
  Iron Rain runs.
- Powers: Shield (no timer — persists until it absorbs a hit, a banked extra life),
  Shockwave, Pulse Shot, Magnet (one-shot grab — yanks the nearest power
  pickup straight to the ship, or stays armed and claims the next drop if the
  board is empty; `magnetPending` on `PowersState`, `magnetized` on `Pickup`),
  Afterburner, Cryo Field, Missile Swarm,
  Starshell (invulnerable ram-kill shell), Arc Lightning (chain-jumps through
  nearby enemies), Autocannon (ship turret auto-firing at the nearest enemy),
  Meteor Storm (explosions raining on drone clusters), Vortex (singularity that
  pulls drones in, eats + scores whatever reaches the core, then collapses —
  the ship is invulnerable while any vortex is open).
  Afterburner and Vortex are currently benched (`BENCHED_POWER_IDS` in
  config.ts — code intact, just out of the drop pool and codex; vortex too
  strong, afterburner's control-stealing dash too risky to pick up).
  Shockwave, Missile Swarm impacts, and Meteor Storm strikes all leave
  lingering blasts (`blasts` on `PowersState`, `spawnBlast` in powers.ts) that
  stay lethal for ~1s after detonation.
  No power is time-gated (`POWER_MIN_MINUTES` is empty — everything can spawn from minute zero).
  Pickup spawn frequency is weighted (`POWER_SPAWN_WEIGHTS`) and speeds up with difficulty,
  and skill kills pay more: pulse kills 2x points (+ multi-kill bonus), frozen-drone kills
  1.5x points and 2x multiplier gain (frozen drones also puff up 1.5x —
  `DRONE.frozenScale` — so they're easier to see and shatter). Drones are all one size (`SPAWNER.scaleClamp` pinned to 0.9 —
  smaller ones were invisible on phones; widen the clamp to restore the old
  runt-to-bruiser spread and its size-speed link). The arena has hard walls
  (no screen wrap).
- Difficulty escalates forever (no plateau): Classic opens gently on purpose
  (5-drone burst, first formation slightly delayed, density ramps in 2.5 min —
  Iron Rain exists to skip the warm-up); drones shamble zombie-slow
  (`DRONE.baseSpeed` 0.85, near-flat speed ramp so Iron Rain's pinned depth
  stays slow) while spawn density
  runs Tilt to Live-high (`spawnsPerSecond` up to 4.0 + late growth,
  `maxDrones` 550) — the
  threat is the crowd, and play is about finding the way out, not out-running
  drones (`escalate` in `math.ts`). Ambient drones arrive in packs of 1-3
  around one anchor (`SPAWNER.clumpMax`/`clumpRadius` — same average rate,
  just grouped into blobs with lanes between). Scripted formations (walls/serpents/swarms) carry
  higher `speedScale`s so sweeps keep marching pace over the slow baseline.
  All scoring scales with uncapped linear danger pay
  (`SCORING.dangerPerMinute`).
- Graze rewards (`SCORING.graze*`, detection in gameState.ts): shaving past a
  live drone within `grazeBand` beyond contact pays points, bumps the
  multiplier, and resets its decay delay — threading tight gaps is a scoring
  strategy. Per-drone cooldown stops orbiting one drone; no graze while truly
  invulnerable (starshell/dash/vortex) — a banked shield still grazes since
  contact would cost the extra life.
- Drone evolutions ("assemblies", `ASSEMBLY` in config.ts, system in
  enemies.ts): when the crowd thickens, free ambient drones fuse into a
  creature with its own movement style — **lance** (broadside bar, flies
  straight and fast, bounces off arena walls, then shatters back into
  drones), **wheel** (spinning ring that rolls straight and rebounds like a
  ball), **hunter** (vee that tracks the ship with a limited turn rate —
  outfly it, don't outrun it), **bomb** (tight slab that drifts, strobes
  faster as its fuse burns, then detonates its members outward as fast
  shrapnel). Each kind glows its own color; bursts emit an `assemblyBurst`
  event. Fires on the seeded schedule timer AND via a crowd-pressure valve
  (`crowdTrigger` free drones → an extra evolution, Math.random-only so
  Daily Patrol determinism holds); event timing/kind ride the seeded
  schedule stream (fixed draws), member selection is position-based.
- Formations are weighted (`SPAWNER.formations.weights`) with late-game unlocks
  (`minMinutes`): line/ring/burst from the start, then wall (dot wall with escape
  gaps sweeping the arena), swarm (loose school drifting across as a blob),
  serpent (dotted train with a wandering head), tight ring (smaller, denser
  closing circle), corner cross (all four corners at once), mega wall (slow
  3-row-thick wall with one narrow gap), pincer (two converging walls).
  Walls/swarms/serpents use scripted drone movement (`scriptMode` on `Drone` in
  `enemies.ts`) before releasing to normal homing. Total drones are soft-capped
  (`SPAWNER.maxDrones`).
- Power drops have bad-luck protection (`powerSpawnCounts` on `World`,
  demotion in `pickups.ts` `rollPowerId`): every power in the roster shows up
  within a normal run instead of the common ones hogging the drops.
- Pickups drift slowly (`PICKUPS.driftSpeed`, soft wall bounces), one is
  dealt at launch, drops land every ~6-10s (a bit faster late; dailies run the
  whole schedule at 0.7x intervals — `dailyIntervalScale` — since they have no
  refill floor), the board caps
  at 3 live pickups (`maxActive`), and a refill floor (`minActive` 1) hurries
  a drop in only when the arena is dry. Daily Patrol drops are FULLY scripted
  so every pilot sees the identical board: no refill floor, no cap discard
  (every scheduled drop lands even past `maxActive`), and placement takes the
  first seeded candidate instead of filtering by ship distance — anything
  collection- or position-dependent would desync the shared run. Mines get
  the same daily treatment in `trySpawnMine` (no cap, no ship/spacing
  filters). The sim-test determinism check compares drop kinds AND positions
  across two different play styles. Spawn weights follow a pecking order:
  pulse > shield > freeze > magnet > shockwave > the rest.
- THE PASSAGE (`twin-orbs`, the first overlay Daily Mutator, Tier B flag
  `pickupPairs` read via `mutatorPickupPairs()`, never by id): every drop is a
  pair of two different powers 2.4 units apart on one `y` (`PICKUPS.pair`:
  `spacing`, `lifetime` 15 s, `blinkFrom` 3 s). The primary keeps today's
  seeded draws, time and position (same 25 `rand` + 2 `scheduleRand`; its kind
  follows the pair-shifted demotion, identical for every pilot); on a same-tick
  overlap the primary wins; the partner costs ZERO stream
  draws: its power is a date-hash roll (`takeTwinPairKey`, `orion-twin-<date>-<seq>`,
  same weights and demotion, spawnable pool only, minus the primary) and its
  position is a fixed offset toward the field center. Pairs hold still (the
  drift draw is consumed, not applied). Taking one orb vanishes the other the
  same tick (`pickupVanish`, never a `pickup` event, so nothing that counts
  pickups counts it); untouched pairs fade (`pickupExpire`); a magnetized orb
  never expires; a magnet claim is a choice (one orb per pair, also for the
  OVERDRIVE `maxPull` form). Rules live in `src/pickupPairs.ts` (post-draw,
  player-side only). Never add a draw inside collect, vanish or expire. Sim-test
  section 10a proves the pair script is identical for pilots taking left, right
  or nothing, and that formations, mines and primary positions equal a plain
  daily on the same seed.
- Retention loop: the death cinematic is skippable (tap/key after 0.5s),
  retries use a 0.5s quick warp (Space/Enter on game over also retries), a
  mid-run NEW RECORD celebration fires when the local best is passed, and the
  game-over screen leads with survival time plus peak multiplier, a
  PB-time delta, and gap-to-goal ("N points to pass X", wingmate preferred —
  `nextAbove`/`nextWingmate` in the score-submit response). Unsigned players
  get an inline "enter a name to save your score" prompt in the rank-line slot
  (`POST /api/auth/guest` creates a real passwordless account, then the normal
  score submit runs; a password can be added later from the profile).
- New-pilot grace: a player's first ~3 runs on a device (`orion.runCount` in
  localStorage) soften the opening (half burst, later first formation, gentler
  first-minute ramp) via `grace` on `World`. Scoring untouched; never applies
  to Daily Patrol or Iron Rain.
- Daily Patrol: gameplay RNG is seedable (`setRunSeed` in `math.ts`) with two
  independent streams so every pilot gets the same run script no matter how
  they fly: `scheduleRand` decides what spawns and when (formation kinds +
  intervals, power rolls + pickup intervals, mine intervals) and `rand` places
  things (positions, directions, gaps — always a fixed number of draws per
  event so ship position/kills can't desync it). Player-triggered randomness
  (power effects) and cosmetics stay on `Math.random`. `scripts/sim-test.ts`
  has a regression check (two seeded runs played differently must produce the
  identical formation/power/mine script). Daily runs seed from the patrol date
  (midnight America/Los_Angeles), submit with `daily: true`
  (server stamps `daily_date` on `scores`), rank on `GET /api/leaderboard/daily`
  (a tab in the Leaderboard screen, formerly "World Arena") and still count
  all-time. Menu button shows today's leader.
- Site split ("Orion Daily" is the front door): **the root of
  surviveorion.com is the daily-only game**; the full arcade game (Classic,
  Iron Rain, arenas, wingmates, pilot login) lives at **`/fullgame`**
  (`FULL_GAME`/`DAILY_ONLY` in main.ts; `?fullgame=1` works anywhere, same
  build/deploy — the server SPA-fallbacks unknown paths to index.html). The
  daily side boots straight to a minimal Daily Patrol lobby — Launch /
  Training Ground / How to play / Powers, today's board, a profile chip
  (sign in / callsign, country, wingmates) plus a Feedback
  footer link (the /fullgame door is unlisted — URL only — since the public
  Reddit launch; no cinematic; unsigned players can still get on
  the board via the game-over guest pseudo prompt), caps dailies at 3
  attempts per Pacific day (`orion.dailyAttempts` in save.ts client-side, and
  the server independently rejects a 4th daily score per account per patrol day —
  spent at run start; a death inside the first 15s —
  `DAILY_FREE_DEATH_SECONDS` — refunds the attempt and the run doesn't count
  as a daily), adds a free unscored Training Ground (`training` on
  `World`, `TRAINING` in config.ts — capped slow trickle, no
  formations/assemblies/mines, never submits), and a Wordle-style share card
  (`src/share.ts`: native sheet on phones, clipboard on desktop).
- Locked badges on the own-profile grid show live progress ("47 / 100") from
  career aggregates (`bestKills`/`bestScore`/`bestMultiplier` etc. on the
  players endpoint); progress definitions live in `src/badges.ts`.
- Headless playtest: `npx tsx scripts/sim-test.ts` runs the real game
  loop for minutes of sim time and checks formations, powers, and pickup variety.
- If you change anything in `SCORING` (config.ts), keep the anti-cheat ceiling in
  `server/validate.mjs` in sync, or legitimate runs will be rejected.
- Direct control (no inertia) is the default flight model everywhere; classic
  inertia thrust-and-drift is a settings opt-in. Phone tilt (`TILT` in
  config.ts, sensor in `src/tilt.ts`) is offered as a choice on Launch
  (touch devices with a motion sensor; retries keep the pick). iOS motion
  permission is only ever requested from that in-context Tilt pick (a real
  click) — never at boot; Safari caches a denial for the whole session, so an
  out-of-context prompt permanently wedges tilt. There is no
  boost — one flight speed (`DIRECT_CRUISE` by the Direct speed setting), and
  the phone virtual stick spawns anywhere on the screen. Every run is
  tagged by platform: `desktop` (keyboard), `touch` (phone virtual stick), or
  `tilt` (phone tilt — phone only by construction), and all leaderboards rank
  the three separately (`mode` column in scores, `?mode=` on leaderboard
  endpoints; UI labels in `MODE_LABEL` in community.ts: Desktop / Phone /
  Phone tilt). The Inertia setting is flavor only and never affects which
  board a run lands on.
- The Starshell rams with the whole drawn shell (`POWERS.starshell.killRadius`),
  not the ship hull radius.
- Boot flow (fullgame side): tap-to-enter gate (unlocks audio) → ~5s canvas
  cinematic intro (`drawIntroFx` in render.ts, score in `audio.intro`) → menu.
  The menu has a
  "How to play" tutorial (`src/tutorial.ts`): a sandbox world
  (`createWorld(..., sandbox=true)` — no spawner/mines/timed pickups) with
  scripted beats (fly → frozen drone exhibit → they hunt → shockwave → goal);
  each beat's message pauses the world until tapped (`Tutorial.waiting`).
- Badges: milestone awards evaluated server-side on score submission
  (`server/badges.mjs` has the checks, `src/badges.ts` the display data —
  keep the ids in sync). Shown on pilot profiles; every leaderboard row opens
  a public pilot record (`GET /api/players/:callsign`) with world ranks, a
  score-history sparkline, and wingmate actions.
- Wingmates (friends): mutual-accept friend list (`friends` table,
  `/api/friends/*` endpoints), with a squadron leaderboard (you + friends,
  per mode), a recent-flights feed, and a menu-button dot for pending
  requests (`pendingFriends` on `GET /api/me`).
- Analytics: every finished run (anonymous included) is logged to the `runs`
  table (`POST /api/runs` for signed-out players), and every page load fires
  a cookie-less visit beacon (`POST /api/visit`, one per browser session:
  hashed IP, country via cf-ipcountry or locale guess, referrer hostname,
  daily/fullgame, touch/desktop → `visits` table). `/admin` on the community
  server is the traffic + stats + feedback dashboard (Bearer `ORION_ADMIN_KEY`
  only, no `?key=` param), served from `server/admin.html`. The date picker
  only scopes the Selected day report; All time / rolling sits below and
  ignores it. The public daily board on that report splits real scores from
  filler bots (virtual, not visits, not runs). Crash reports arrive via
  `/api/feedback` with a `[crash]` prefix and show up there too.

## Switch registry: emergency off

Every gameplay switch (`overdrive` and later) can be turned off at any time, without a deploy.

- **Normal path:** `/admin` > Switches. Gameplay rows must start at least 1 patrol day ahead (runbook: 2 days for production). Turning ON the same day is refused (staging `ORION_FLAGS_SAME_DAY=1` lifts it).
- **Emergency off:** in the switch card write a reason in the note field, then press "Emergency off today" (or save a row with enabled off and effective from today). The row is stored with `emergency = 1`, labelled EMERGENCY OFF in Switches, and the day report shows a red banner. New runs pick it up when `/api/config` is next fetched (next page load or session); a run in progress keeps its rules.
- **That day's board mixes rules:** scores flown before the cut carry the old `ruleset`, so they count in the day report's `rulesetMismatch` (expected). Boards are not rewritten; decide any fix-up by hand.
- **Turn back on:** add a normal row for tomorrow or later (enabled on, at least 1 day ahead). Rows are append-only: never edit or delete.
- Creator preview (`/admin` > Creator preview) is separate: it only affects the allowlisted account, for 1 to 12 hours, and its runs are unscored.

### Switch registry: the ten switches and the generation rule

- Switches (`server/flags-registry.json`, the single source; tests assert the exact key list, so adding one means updating `EXPECTED_KEYS` in `test-flags.ts`, `test-flag-parity.ts`, `test-server-flags.mjs`):
  - `overdrive`: gameplay, the only one that enters the ruleset.
  - `ui.overdriveFx`: client, overdrive visual effects.
  - `ui.hud`: client, in-run HUD layer (pace chip and friends).
  - `ui.result`: client, result screen layer.
  - `ui.lobby`: client, web lobby v3 layer, never on native play.
  - `ui.challenge`: client, web only, never in the ruleset. Challenge links (`/c/<code>`): mint, lobby banner, pace target, result line, send-back, link-preview meta (sub-switches default true). Off: no new requests, no banner, `/c/<code>` serves the plain page, mint/resolve return `{active:false}`, events write nothing. Never active in the native app. Emergency off is a row from today like any client switch.
  - `orders`: gameplay kind = date-bound (scheduling rule only), area `meta`.
  - `app.shell`: client, App Store build boots into web lobby v3 (details below).
  - `app.review`: client, allows the App Store rating prompt (details below).
  - `mutators.overlay`: gameplay, area `gameplay`, never in the ruleset, no `capsSince`. Params `entries: { "<overlay id>": { on } }` (per-entry on/off; a second overlay mutator is a param, not a new key). Off or no row = the legacy Daily rotation (what older apps fly); on = overlay entries replace their sparse weekday picks (see "Adding a Daily Mutator"). Lead rule as any gameplay row (2 days ahead in production); emergency off is a row from today, and a run in progress keeps its rules.
  - `board.realOnly`: gameplay kind = date-bound (scheduling rule only), no params, never in the ruleset. On = no filler bots for that patrol date in the board, signed-in rank, nearest target or admin day report; overrides `bots.v2`. Single decision point: `virtualRowsPolicy` in `server/dailyBoard.mjs` (never call `visibleDailyBots` elsewhere). Read-time only, server side: no score row is written, and creator preview or `?flags=` does not change it. **Emergency off today puts the fillers back on today's live board at once** (shown ranks can drop), and it can only come back on from tomorrow.
  - `daily.lateFinish`: client kind (same-day on and off), area `ops`, never in the ruleset. Param `submitGraceSeconds` 0..600 (120). On = a Daily launched before midnight Pacific and filed after it lands on its own patrol's board, with that day's ranked cap (Free and Gold). Proof is the run token's `ld` claim, signed only for a live launch of that day; it needs `anticheat` on with `runToken` and `ORION_RUN_SECRET`, the same device, an unused nonce, the patrol that just closed, and a launch younger than `maxRankedSeconds + submitGraceSeconds` (`lateFinishAllowed`, `server/tier.mjs`). No Daily Orders credit. Off = free pilots get 403 `PATROL_EXPIRED` and the result says not ranked; Gold files through its past-day access, still capped. The client always sends the launch date (`runPatrolDate`, read once in `startRun`): never go back to leaving `dailyDate` out.
  - `scores.safeRetry` is a same-day client switch under `ops`, off by default and outside the ruleset. It links an accepted Daily score to a verified launch nonce or a random, per-flight key held in client memory. A matching retry by the same account returns current standing without another attempt. A conflict returns 422 `RUN_ALREADY_FILED`. Receipts are removed with their scores and expire after three days, with a daily sweep. The server checks the switch on every submit. The switch only decides whether a Retry of a saved score can show its rank. Filing once does not depend on it. Leave this off for players pending privacy review and Lucas's approval.
  - **Daily saves are conditional, switch on or off.** The page files through `POST /api/scores/conditional` with `filedBefore`, the number of scores it believes the account has on that patrol. Under the write lock the server looks for a receipt (switch on), then compares that number with the stored scores, never with `daily_attempt_ledger`. A mismatch is 409 `DAILY_COUNT_CHANGED` with the real `filed` and nothing written. `filed` also comes with `/api/me` `dailyToday` and every Daily answer. `activeFlight` in `main.ts` freezes the number at the first send. A copy of a send can only ever be stored in the one place its number names (the account's scores on that patrol, by `scores.id`). So a mismatch also carries `unfiled`: true when a run with other numbers holds that place, which proves no copy of this one was or will be stored. The page then corrects the number once and sends again for the same sign-in, even after a lost reply. If the place holds the same numbers, the run may already be saved or the network may have sent it twice: the result says "not confirmed" with no Retry. A number above the server's (a restored database) proves nothing and is never corrected down, even on a first refusal: a copy still on its way could file later. The result says "not confirmed" and stops. A refusal because the patrol is closed (`PATROL_EXPIRED`, `PREMIUM_REQUIRED`, `RUN_TOKEN_EXPIRED`, `CREW_REQUIRED`) carries `filed` and `unfiled` too, on this route only. There an empty place also proves no copy was stored. The page says "not ranked" only with that proof, or when it was only asking for the count. Otherwise it says "not confirmed", because the network can save a run before midnight and repeat it after. The `filed` in a refusal is kept for the next launch. When the page has no count (no profile, an archived patrol, or an earlier save that ended unclear) it sends `COUNT_UNKNOWN`, which no patrol reaches: nothing is stored, the server answers with the real count, and the one correction is not used. **Rollout and rollback:** deploy the server before any app bundle that uses this route, and do not roll the server back behind it. An older server answers 404. The page never sends a Daily through plain `POST /api/scores` instead, because the network can repeat that one and the 404 itself may hide a copy a newer server stored. It says "not confirmed" and keeps Retry with the same frozen request, which files once when the route is back. Until then that page cannot save a Daily, and closing it loses the run. Plain `POST /api/scores` stays as it was for older clients and runs that are not Dailies. Never add a resend that skips `activeFlight`, never correct the number after a lost reply without `unfiled`, never match runs by score to call one saved, and never guess a count.
- Env vars: `ORION_PUBLIC_ORIGIN` (public origin for checkout URLs and challenge link/OG URLs; set to `https://surviveorion-dev.onrender.com` on staging, defaults to production) and `ORION_DIST` (path to the built `dist/`, resolved to absolute; defaults to `../dist`).
- **Host predicate** (`src/native.ts`): `appHost()` is `web | play | shell`; `isAppBinary()` is play or shell. Every billing and platform gate reads it, never `isNativeApp()` or `IS_NATIVE_PLAY` alone (`test-app-host.ts` guards this). `?shell=N` counts only with a native bridge, so a pasted `?shell=1` on the website is still the website. Gold entries go through `openGoldPatrol` (StoreKit in the app, Stripe on the web); Stripe checkout and portal refuse inside the app. App-only flags are read with `appFlags()` (`src/flags.ts`), never through `ClientFlags`. The shell decision is the pure `shellDecision` in `src/appShell.ts`; the rating prompt rule is `src/reviewPrompt.ts`.
- `app.shell` (client, default off; params `minShell` 1..99, `briefing`, `pilotTab`, `stories`): an App Store build boots into the web lobby v3 only when this AND `ui.lobby` are on and the build's shell protocol is >= `minShell`; off = native SwiftUI Home (iOS 1.1 behaviour). Params AND-combine with the `ui.lobby` / `ui.result` params. Never reachable on the website. Client switch: rows may start today, emergency off is a row from today.
- `app.review` (client, default off; params `minSessions` 2..20, `minRunSeconds` 30..300, `onMedal`, `onPersonalBest`): allows the App Store rating prompt after a good run; off = never asked.
- `POST /api/billing/checkout` returns 403 `{code: "APP_CHECKOUT"}` when the request Origin is an app shell origin (`isAppOrigin` in `server/cors.mjs`: capacitor/ionic/localhost shells). Stripe checkout is never minted for the App Store binary (guideline 3.1.1). The portal is unaffected.
- **Only `overdrive` enters the ruleset** (`rulesetId`). `orders` is gameplay-kind only for its scheduling rule (rows start a patrol day ahead, 2 days in production). An emergency off on any key but `overdrive` does not flag the day's board (`emergencyOffOn` matches `overdrive` only; `emergencyRowsOn` lists all keys for the Switches list).
- **New params are always no-op by default** and read only when present (`=== true`, `?? 1`). Turning one on in production is a new row written after the bundle that knows it is deployed (`materializeParams` drops unknown keys); production rows written earlier hold none of them and must behave like before (fixture `old-row-930b7b4`).
- **`capsSince` (bundle generation).** `capsSince: { "<key>": { "<dotted.path>": <gen> } }` at the top of the registry; an unlisted path is generation 1. Rule: a new gameplay param whose non-default value needs new engine code gets `since = current max + 1`. A bundle stamps `<rulesetId>+g<ENGINE_GEN>` on submitted runs (`ENGINE_GEN` = max `capsSince` value, computed in `src/flags.ts`, never hand-written; `base` stays `base`). `server/flags.mjs` `requiredGen(date)` is the generation that day's `overdrive` row needs; the admin day report shows `staleBundle` (stamp generation too low), `rulesetLegacy` (no stamp) and `rulesetMismatch` (wrong base id). Scores are always accepted; before scheduling a generation-2 row in production look at a recent day's `staleBundle`.
- Saving a row in `/admin` > Switches shows what the bounds clamped (`Clamped: forms.missiles.count 99 -> 18`) and which params need a newer bundle.
- Local personal state (best score/time, run count, attempt refund) is written only when `shouldRecordLocalBest(rules, previewActive)` is true: a preview run (`?flags=`, creator preview, `?mutator=`) touches none of it.
