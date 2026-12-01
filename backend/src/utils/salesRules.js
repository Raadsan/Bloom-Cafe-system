/**
 * Single source of truth for "what counts as a sale".
 *
 * A sale is an order that was SERVED (or completed) AND whose payment is PAID.
 * Every report, the POS session totals and the accounting posting use these
 * helpers so the numbers always agree with each other.
 *
 *   served + paid        -> sale (reports + accounting)
 *   served + not paid    -> NOT a sale (shown as "unpaid served" warning)
 *   paid + not served    -> NOT a sale yet (still in the kitchen)
 *   cancelled            -> never a sale (posted journal is reversed)
 */

export const SALE_ORDER_STATUSES = ['served', 'completed']
export const OPEN_ORDER_STATUSES = ['unpaid', 'pending', 'paid', 'preparing', 'ready', 'held']
export const ALL_ORDER_STATUSES = [...OPEN_ORDER_STATUSES, ...SALE_ORDER_STATUSES, 'cancelled']
export const PAID_PAYMENT_STATUS = 'paid'

/**
 * Rounds to cents, half away from zero, ignoring binary float noise.
 * 4.725 is stored as 4.72499999999999964 – the old `+ EPSILON` trick rounded
 * it down to 4.72 while 0.225 went up to 0.23, so totals and tax disagreed by a
 * cent and journal entries failed to reconcile. Trimming to 12 significant
 * digits first restores the intended decimal value.
 */
export const roundMoney = (value) => {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  const cents = Math.round(Math.abs(Number(n.toPrecision(12))) * 100 + 1e-6)
  return (Math.sign(n) * cents) / 100 || 0
}

/** Same rounding, as integer cents. */
export const toCents = (value) => Math.round(roundMoney(value) * 100)

/** Prisma `where` for orders that are real sales. Pass extra filters (date, session…). */
export function saleOrderWhere(extra = {}) {
  return {
    ...extra,
    status: { in: SALE_ORDER_STATUSES },
    payment: { is: { status: PAID_PAYMENT_STATUS } },
  }
}

/** Prisma `where` for payments that belong to real sales. */
export function salePaymentWhere(orderExtra = {}) {
  return {
    status: PAID_PAYMENT_STATUS,
    order: { is: { ...orderExtra, status: { in: SALE_ORDER_STATUSES } } },
  }
}

export function isSaleOrder(order) {
  return SALE_ORDER_STATUSES.includes(String(order?.status || '').toLowerCase())
    && String(order?.payment?.status || '').toLowerCase() === PAID_PAYMENT_STATUS
}

export function isPaid(order) {
  return String(order?.payment?.status || '').toLowerCase() === PAID_PAYMENT_STATUS
}

/**
 * Rounds order money so that `subTotal - discountAmount + taxAmount === total`
 * holds exactly to the cent. The discount can never exceed the subtotal.
 */
export function computeOrderTotals({ subTotal, taxAmount, discountAmount = 0 }) {
  const sub = Math.max(0, roundMoney(subTotal))
  const tax = Math.max(0, roundMoney(taxAmount))
  const discount = Math.min(sub, Math.max(0, roundMoney(discountAmount)))
  const total = roundMoney(sub - discount + tax)
  return { subTotal: sub, taxAmount: tax, discountAmount: discount, total }
}
