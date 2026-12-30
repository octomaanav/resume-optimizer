/**
 * Dates shown in the workspace. These pages render only in the browser, after
 * the workspace loads, so the visitor's own locale and time zone are safe to use.
 */
const STAMP = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
// Day-only values (applied date, offer deadline) are stored as UTC midnight
// from a date box; reading them in UTC keeps them on the day that was picked.
const DAY = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });

/** "Dec 29, 2026, 3:04 PM" */
export function formatListTimestamp(ms: number): string {
  return STAMP.format(new Date(ms));
}

export function formatSavedBannerTime(ms: number): string {
  return formatListTimestamp(ms);
}

/** "Dec 29, 2026", for a value picked in a date box. */
export function formatDay(ms: number): string {
  return DAY.format(new Date(ms));
}
