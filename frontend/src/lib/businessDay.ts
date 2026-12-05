/**
 * Cafe clock is East Africa Time (UTC+3).
 * Normal calendar day without cutoffs.
 *
 * The frontend syncs to the SERVER's clock so that even if the browser
 * is in a different timezone (e.g. UTC+8), the business date always
 * matches the server's EAT date.
 */

import { mogadishuDateKey } from "@/lib/tz";

const BUSINESS_TZ_OFFSET_MINUTES = -180;
/** Business day ends at 04:00 AM. */
const DAY_CUTOFF_MS = 4 * 60 * 60 * 1000;

// ── Server clock sync ────────────────────────────────────────────
// We fetch /api/server-time once and cache the offset between
// the browser's clock and the server's clock.
let _serverOffsetMs: number | null = null;
let _syncPromise: Promise<void> | null = null;
let _serverBusinessDate: string | null = null;

function getApiBase(): string {
  if (typeof window !== "undefined" && process.env.NEXT_PUBLIC_API_URL) {
    return process.env.NEXT_PUBLIC_API_URL;
  }
  if (typeof window !== "undefined") {
    return `${window.location.protocol}//${window.location.hostname}:7000/api`;
  }
  return "http://127.0.0.1:7000/api";
}

/** Fetches the server time once and caches the offset. */
export async function syncServerTime(): Promise<void> {
  if (_serverOffsetMs !== null) return;
  if (_syncPromise) return _syncPromise;

  _syncPromise = (async () => {
    try {
      const before = Date.now();
      const resp = await fetch(`${getApiBase()}/server-time`);
      const rtt = Date.now() - before;
      if (resp.ok) {
        const data = await resp.json();
        const serverMs = new Date(data.serverTime).getTime() + rtt / 2;
        _serverOffsetMs = serverMs - Date.now();
        _serverBusinessDate = data.businessDate || null;
      }
    } catch {
      // Network error — fall back to local clock
      _serverOffsetMs = null;
    }
  })();

  return _syncPromise;
}

/** Returns a Date adjusted to the server's clock. */
export function getServerNow(): Date {
  if (_serverOffsetMs !== null) {
    return new Date(Date.now() + _serverOffsetMs);
  }
  return new Date();
}

/**
 * Returns the cached business date from the server sync,
 * or computes it from the (adjusted) instant using Somalia timezone.
 */
export function businessDateKey(instant?: Date): string {
  // If no instant was given and we have a cached server business date, use it
  if (!instant && _serverBusinessDate) {
    return _serverBusinessDate;
  }
  const now = instant || getServerNow();
  // The business day ends at 04:00 AM (same as the server and POS sessions):
  // 00:00–03:59 still belongs to the previous day.
  return mogadishuDateKey(new Date(now.getTime() - DAY_CUTOFF_MS));
}

export function addBusinessDays(key: string, days: number): string {
  const [year, month, day] = key.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

/** Local noon of a date key, for calendar math in presets. */
export function dateFromBusinessKey(key: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day, 12, 0, 0, 0);
}

export function formatLocalKey(date: Date): string {
  return mogadishuDateKey(date);
}

/**
 * Forces a re-sync with the server clock.
 * Call this periodically or after long idle periods.
 */
export function invalidateServerTimeCache(): void {
  _serverOffsetMs = null;
  _serverBusinessDate = null;
  _syncPromise = null;
}
