/**
 * Game-over goal line and guest provisional rank. Pure, DOM-free.
 * M counts the same rows TODAY'S BOARD shows (bots too, unless `board.realOnly` is on).
 */

import { nextMedalHint, type MedalThresholds } from "./medals";

export interface GoalBoardEntry {
  callsign: string;
  score: number;
}

export function fmtPts(n: number): string {
  return Math.floor(n).toLocaleString("en-US");
}

/**
 * Guest rank on the combined daily board (bots included). The run is not
 * on the board yet, so total is board length + 1. Ties rank below: anyone
 * with an equal or higher score sits above this guest.
 */
export function provisionalRank(
  score: number,
  boardEntries: GoalBoardEntry[],
): { rank: number; total: number } {
  const betterOrTied = boardEntries.filter((e) => e.score >= score).length;
  return { rank: betterOrTied + 1, total: boardEntries.length + 1 };
}

/** Combined board as fetched, with the patrol date the server says it is for. */
export interface DatedGoalBoard {
  date: string;
  entries: GoalBoardEntry[];
}

/**
 * Rows to chase on `patrolDate`: none when the board is for another date (kept
 * over midnight, or an archive run), and never the pilot's own row.
 */
export function goalRivals(
  board: DatedGoalBoard | null,
  patrolDate: string,
  ownCallsign: string | null,
): GoalBoardEntry[] {
  if (!board || board.date !== patrolDate) return [];
  return ownCallsign === null ? board.entries : board.entries.filter((e) => e.callsign !== ownCallsign);
}

/** Most rows the server returns for one board (limit clamp on `GET /api/leaderboard/daily`). */
export const BOARD_MAX_ROWS = 100;

/**
 * Unsigned, non-refunded daily: "Would be #N of M today". Else null. Also null
 * with nobody else on the board: "#1 of 1" says nothing, and the medal or
 * personal-best goal line is already on the screen.
 * A full board may be cut short: the total is then unknown and left out, and a
 * score below every row has no known place, so no line.
 */
export function guestRankLine(opts: {
  score: number;
  board: GoalBoardEntry[];
  signedIn: boolean;
  refunded: boolean;
}): string | null {
  if (opts.signedIn || opts.refunded || opts.board.length === 0) return null;
  const { rank, total } = provisionalRank(opts.score, opts.board);
  if (opts.board.length >= BOARD_MAX_ROWS) {
    return rank > opts.board.length ? null : `Would be #${rank} today`;
  }
  return `Would be #${rank} of ${total} today`;
}

/** True while the goal line names a pilot to chase instead of the next medal. */
export function goalUsesBoard(score: number, thresholds: MedalThresholds): boolean {
  return score < thresholds.gold && score < 0.4 * thresholds.copper;
}

/**
 * Reachable first goal. Far below copper (under 40% of the threshold):
 * nearest board name above you, or "Beat your best today". Otherwise the
 * existing next-medal hint. Null once GOLD is earned.
 */
export function goalLine(
  score: number,
  thresholds: MedalThresholds,
  board: GoalBoardEntry[],
  ownBestToday: number,
): string | null {
  if (score >= thresholds.gold) return null;
  if (goalUsesBoard(score, thresholds)) {
    let nearest: GoalBoardEntry | null = null;
    for (const row of board) {
      if (row.score <= score) continue;
      if (!nearest || row.score < nearest.score) nearest = row;
    }
    if (nearest) return `Next up: ${nearest.callsign}, ${fmtPts(nearest.score)}`;
    return `Beat your best today: ${fmtPts(ownBestToday)}`;
  }
  return nextMedalHint(score, thresholds);
}
