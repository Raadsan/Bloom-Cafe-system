// frontend/scripts/pollPosSession.ts
// Simple background script that polls the POS current session every minute.
// Used as a demonstration of a background task in Antigravity.

import { posSessionApi } from '../src/lib/api/restaurant/posSessionApi';

async function poll() {
  try {
    const resp = await posSessionApi.getCurrentSession();
    if (resp.success) {
      console.log(`[POS Poll] Active: ${resp.active}, Session ID: ${resp.data?.id ?? 'none'}`);
    } else {
      console.warn('[POS Poll] Unexpected response:', resp);
    }
  } catch (err: any) {
    console.error('[POS Poll] Error fetching current session:', err?.message || err);
  }
}

// Run once immediately, then set interval (60,000 ms = 1 min).
poll();
setInterval(poll, 60_000);
