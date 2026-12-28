import { today, ymdOf } from "@engine/calendar.js";

/**
 * The Breakdown tab's date range from the URL. None given: this year so far,
 * 1 January to today on the user's calendar. `range=all`: every date.
 */
export function breakdownRange(params: URLSearchParams, now: Date = new Date()): {
  from: string; to: string; isDefault: boolean; allTime: boolean;
} {
  if (params.get("range") === "all") return { from: "", to: "", isDefault: false, allTime: true };
  const day = ymdOf(today(now));
  const yearStart = `${day.slice(0, 4)}-01-01`;
  if (!params.has("from") && !params.has("to")) return { from: yearStart, to: day, isDefault: true, allTime: false };
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  return { from, to, isDefault: from === yearStart && to === day, allTime: !from && !to };
}
