/**
 * Timezone helpers — All display dates use Africa/Mogadishu (EAT, UTC+3).
 *
 * Rule: NEVER call `.toLocaleString()`, `.toLocaleDateString()`,
 * or `.toLocaleTimeString()` directly on dates in the UI.
 * Always use one of the functions below so the time is correct
 * for staff in Somalia regardless of which timezone the browser is in.
 */

export const TZ = 'Africa/Mogadishu';
/** Alias for TZ — use whichever name you prefer. */
export const APP_TZ = TZ;

export type DateInput = string | number | Date | null | undefined | unknown;

function toDate(value: DateInput): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const d = value instanceof Date ? value : new Date(value as string | number);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Formats a date+time value in EAT.
 * Example output: "24/10/2026, 00:35"
 */
export function formatDateTime(value: DateInput, fallback = '—'): string {
  const d = toDate(value);
  if (!d) return fallback;
  try {
    return d.toLocaleString('en-GB', {
      timeZone: TZ,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return String(value);
  }
}

/**
 * Formats only the date portion in EAT.
 * Example output: "24/10/2026"
 */
export function formatDate(value: DateInput, fallback = '—'): string {
  const d = toDate(value);
  if (!d) return fallback;
  try {
    return d.toLocaleDateString('en-GB', {
      timeZone: TZ,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  } catch {
    return String(value);
  }
}

/**
 * Formats only the time (HH:MM) in EAT.
 * Example output: "00:35"
 */
export function formatTime(value: DateInput, fallback = '—'): string {
  const d = toDate(value);
  if (!d) return fallback;
  try {
    return d.toLocaleTimeString('en-GB', {
      timeZone: TZ,
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return String(value);
  }
}

/**
 * "X mins ago" / "X hrs ago" relative time, using EAT for fallback date.
 * For "today" orders it shows elapsed time; for older orders it shows the date.
 */
export function formatTimeAgo(value: DateInput): string {
  const d = toDate(value);
  if (!d) return 'Just now';
  try {
    const mins = Math.floor((Date.now() - d.getTime()) / 60_000);
    if (mins < 1) return 'Just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return formatDate(d);
  } catch {
    return String(value);
  }
}

/**
 * Show a DATE-only field (like businessDate, dateOfBirth) exactly as stored.
 * Uses UTC so a date stored as "2026-10-23T00:00:00.000Z" shows 23/10/2026.
 */
export function formatBusinessDate(value: DateInput, fallback = '—'): string {
  const d = toDate(value);
  if (!d) return fallback;
  try {
    return d.toLocaleDateString('en-GB', {
      timeZone: 'UTC',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  } catch {
    return String(value);
  }
}

/**
 * Calendar date in Somalia as "YYYY-MM-DD" — for filters, grouping, and chart keys.
 * en-CA locale gives YYYY-MM-DD format.
 */
export function mogadishuDateKey(value: DateInput = new Date()): string {
  const d = toDate(value) ?? new Date();
  return d.toLocaleDateString('en-CA', { timeZone: TZ });
}

/**
 * Hour of the day in Somalia time (0–23), e.g. for "sales by hour" charts.
 */
export function mogadishuHour(value: DateInput): number {
  const d = toDate(value);
  if (!d) return 0;
  return Number(
    d.toLocaleString('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false })
  ) % 24;
}

/**
 * Returns current date/time string in EAT, for "Printed at" headers.
 * Example: "24/10/2026, 00:35"
 */
export function nowInEAT(): string {
  return formatDateTime(new Date());
}
