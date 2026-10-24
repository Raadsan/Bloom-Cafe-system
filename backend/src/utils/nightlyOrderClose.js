/**
 * Nightly order close has been completely removed as requested.
 * Orders now remain open until explicitly processed or served by staff,
 * and dates/times are standard normal calendar timestamps.
 */

export async function runNightlyOrderClose() {
  return { closed: 0, orders: [] }
}

export function startNightlyOrderCloseScheduler() {
  // Disabled
}

export function stopNightlyOrderCloseScheduler() {
  // Disabled
}
