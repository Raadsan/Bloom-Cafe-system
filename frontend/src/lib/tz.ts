/**
 * Timezone helpers — All display dates use Africa/Mogadishu (EAT, UTC+3).
 *
 * Rule: NEVER call `.toLocaleString()`, `.toLocaleDateString()`,
 * or `.toLocaleTimeString()` directly on dates in the UI.
 * Always use one of the functions below so the time is correct
 * for staff in Somalia regardless of which timezone the browser is in.
 */

export const TZ = 'Africa/Mogadishu';

/**
 * Formats a date+time value in EAT.
 * Example output: "24/10/2026, 00:35"
 */
export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  try {
    return new Date(value).toLocaleString('en-GB', {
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
export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '—';
  try {
    return new Date(value).toLocaleDateString('en-GB', { timeZone: TZ });
  } catch {
    return String(value);
  }
}

/**
 * Formats only the time (HH:MM) in EAT.
 * Example output: "00:35"
 */
export function formatTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  try {
    return new Date(value).toLocaleTimeString('en-GB', {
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
export function formatTimeAgo(value: string | Date | null | undefined): string {
  if (!value) return 'Just now';
  try {
    const diff = Date.now() - new Date(value).getTime();
    const mins = Math.floor(diff / 60_000);
    if (mins < 1) return 'Just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return formatDate(value);
  } catch {
    return String(value);
  }
}

/**
 * Returns current date/time string in EAT, for "Printed at" headers.
 * Example: "24/10/2026, 00:35"
 */
export function nowInEAT(): string {
  return formatDateTime(new Date());
}
