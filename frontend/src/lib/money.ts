/**
 * Rounds money to cents, half away from zero, ignoring binary float noise.
 * Same rule as the backend (backend/src/utils/salesRules.js → roundMoney):
 * 4.725 is stored as 4.72499999…, so `toFixed(2)` alone shows 4.72 while the
 * server charges 4.73. Trimming to 12 significant digits first fixes that.
 */
export function roundMoney(value: number | string | null | undefined): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const cents = Math.round(Math.abs(Number(n.toPrecision(12))) * 100 + 1e-6);
  return (Math.sign(n) * cents) / 100 || 0;
}

/** "4.73" — rounded the same way the server rounds. */
export function formatMoney(value: number | string | null | undefined): string {
  return roundMoney(value).toFixed(2);
}
