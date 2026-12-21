/**
 * Flight Lab build only: stands in for src/share.ts (share sheet, links,
 * clipboard). The engine's clip sidecar only needs the patrol day number,
 * computed exactly as the shipping module does.
 */
import { patrolDateStr } from "../../patrolDate";

const DAILY_EPOCH_UTC = Date.UTC(2026, 6, 14);
const MS_PER_DAY = 86_400_000;

export function dailyNumber(date = new Date()): number {
  const [y, m, d] = patrolDateStr(date).split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - DAILY_EPOCH_UTC) / MS_PER_DAY) + 1;
}
