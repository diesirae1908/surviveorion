/**
 * Game-over goal line + guest provisional rank. DOM-free.
 * Run: npx tsx scripts/test-gameover-goal.ts
 */
import assert from "node:assert/strict";
import { BOARD_MAX_ROWS, goalLine, goalRivals, goalUsesBoard, guestRankLine, provisionalRank } from "../src/gameOverGoal.ts";
import type { MedalThresholds } from "../src/medals.ts";

const copper45k: MedalThresholds = { copper: 45_000, silver: 100_000, gold: 200_000 };

{
  const r = provisionalRank(100, []);
  assert.equal(r.rank, 1);
  assert.equal(r.total, 1);
}

{
  const board = [
    { callsign: "Ace", score: 100 },
    { callsign: "Bea", score: 50 },
  ];
  const tied = provisionalRank(50, board);
  assert.equal(tied.rank, 3, "ties rank below everyone at or above this score");
  assert.equal(tied.total, 3);
  const mid = provisionalRank(75, board);
  assert.equal(mid.rank, 2);
  assert.equal(mid.total, 3);
  const top = provisionalRank(200, board);
  assert.equal(top.rank, 1);
  assert.equal(top.total, 3);
}

assert.equal(
  guestRankLine({ score: 10, board: [], signedIn: false, refunded: true }),
  null,
  "refunded runs get no rank",
);
assert.equal(
  guestRankLine({ score: 10, board: [], signedIn: true, refunded: false }),
  null,
  "signed-in runs do not use the would-be line",
);
assert.equal(
  guestRankLine({ score: 10, board: [], signedIn: false, refunded: false }),
  null,
  "no opponent: no solo rank, the medal or personal-best goal line stands alone",
);
assert.equal(
  guestRankLine({ score: 10, board: [{ callsign: "Ace", score: 10 }], signedIn: false, refunded: false }),
  "Would be #2 of 2 today",
  "one opponent: rank shown, a tie ranks below",
);

// --- a full board may be cut short: no total, and no place below its last row ---
{
  const full = Array.from({ length: BOARD_MAX_ROWS }, (_, i) => ({ callsign: `P${i}`, score: 1000 - i }));
  const line = (score: number, board = full) => guestRankLine({ score, board, signedIn: false, refunded: false });
  assert.equal(line(2000), "Would be #1 today");
  assert.equal(line(901.5), "Would be #100 today", "still above the last row: the place is known");
  assert.equal(line(901), null, "tied with the last row: the place is unknown");
  assert.equal(line(10, full.slice(1)), "Would be #100 of 100 today", "99 rows: the board is complete");
}

assert.ok(goalUsesBoard(17_999, copper45k) && !goalUsesBoard(18_000, copper45k), "under 40% of copper chases a pilot");

// --- goalRivals: right day only, never yourself ---
{
  const board = {
    date: "2026-12-20",
    entries: [
      { callsign: "Me", score: 900 },
      { callsign: "Chiara", score: 12_340 },
    ],
  };
  const D = board.date;
  assert.deepEqual(goalRivals(null, D, null), [], "no board yet");
  assert.deepEqual(goalRivals(board, "2026-12-21", null), [], "yesterday's board gives no goal after midnight");
  assert.deepEqual(goalRivals(board, "2026-12-19", null), [], "an archive run never chases today's board");
  assert.equal(goalRivals(board, D, null).length, 2, "a guest sees every row");
  assert.equal(
    goalLine(653, copper45k, goalRivals(board, D, "Me"), 900),
    "Next up: Chiara, 12,340",
    "own better run is skipped for the next pilot",
  );
  const solo = { date: D, entries: [{ callsign: "Me", score: 900 }] };
  assert.equal(
    goalLine(653, copper45k, goalRivals(solo, D, "Me"), 900),
    "Beat your best today: 900",
    "alone on the board: personal best, not yourself as a rival",
  );
}

{
  const board = [{ callsign: "Chiara", score: 12_340 }];
  assert.equal(
    goalLine(653, copper45k, board, 653),
    "Next up: Chiara, 12,340",
    "653 vs copper 45k gives a board target",
  );
}

assert.equal(
  goalLine(30_000, copper45k, [{ callsign: "Chiara", score: 12_340 }], 30_000),
  "15,000 pts to COPPER",
  "30k vs copper 45k gives the medal hint",
);

assert.equal(
  goalLine(200_000, copper45k, [], 200_000),
  null,
  "gold earned gives null",
);

assert.equal(
  goalLine(653, copper45k, [], 653),
  "Beat your best today: 653",
  "no one above on the board falls back to own best",
);

console.log("PASS  game-over goal line + provisional rank");
