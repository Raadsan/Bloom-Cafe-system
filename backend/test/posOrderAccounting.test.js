import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildPOSJournalPlan, POSAccountingError, resolveOrderMoney, isTransientDbError } from '../src/modules/accounting/services/posOrderAccounting.service.js'
import { computeOrderTotals, isSaleOrder, saleOrderWhere, roundMoney } from '../src/utils/salesRules.js'
import { computeSessionStats } from '../src/modules/restaurant/sales/posSession/posSession.controller.js'

const accounts = { settlementAccountId: 1, revenueAccountId: 2, taxAccountId: 3, currencyId: 1 }
const balance = (plan) => ({
  debit: plan.items.reduce((s, i) => s + i.debit, 0),
  credit: plan.items.reduce((s, i) => s + i.credit, 0),
})

test('journal plan: Dr settlement = total, Cr revenue + tax, balanced', () => {
  const plan = buildPOSJournalPlan({ order: { id: 1, subTotal: 10, discountAmount: 1, taxAmount: 0.45, total: 9.45 }, ...accounts })
  assert.equal(plan.items[0].debit, 9.45)
  assert.equal(plan.items[1].credit, 9)
  assert.equal(plan.items[2].credit, 0.45)
  const { debit, credit } = balance(plan)
  assert.ok(Math.abs(debit - credit) < 0.005)
})

test('journal plan: 1-cent rounding drift from old orders still balances (4.50 + 0.23 vs 4.72)', () => {
  const plan = buildPOSJournalPlan({ order: { id: 2, subTotal: 4.5, discountAmount: 0, taxAmount: 0.23, total: 4.72 }, ...accounts })
  assert.equal(plan.items[0].debit, 4.72)
  assert.equal(plan.items[1].credit, 4.49)
  const { debit, credit } = balance(plan)
  assert.ok(Math.abs(debit - credit) < 0.005)
})

test('journal plan: real mismatches are still rejected', () => {
  assert.throws(
    () => buildPOSJournalPlan({ order: { id: 3, subTotal: 10, discountAmount: 0, taxAmount: 0.5, total: 9 }, ...accounts }),
    POSAccountingError
  )
})

test('journal plan: taxed order needs a tax account', () => {
  assert.throws(
    () => buildPOSJournalPlan({ order: { id: 4, subTotal: 10, discountAmount: 0, taxAmount: 0.5, total: 10.5 }, ...accounts, taxAccountId: null }),
    /Sales Tax Payable/
  )
})

test('order totals: rounded to the cent and always reconcile', () => {
  const t = computeOrderTotals({ subTotal: 4.5, taxAmount: 0.225, discountAmount: 0 })
  assert.deepEqual(t, { subTotal: 4.5, taxAmount: 0.23, discountAmount: 0, total: 4.73 })
  assert.equal(Math.round((t.subTotal - t.discountAmount + t.taxAmount) * 100), Math.round(t.total * 100))
})

test('order totals: discount can never exceed the subtotal', () => {
  const t = computeOrderTotals({ subTotal: 5, taxAmount: 0.25, discountAmount: 50 })
  assert.equal(t.discountAmount, 5)
  assert.equal(t.total, 0.25)
})

test('sale rule: only served/completed + paid is a sale', () => {
  assert.equal(isSaleOrder({ status: 'served', payment: { status: 'paid' } }), true)
  assert.equal(isSaleOrder({ status: 'completed', payment: { status: 'paid' } }), true)
  assert.equal(isSaleOrder({ status: 'served', payment: null }), false)
  assert.equal(isSaleOrder({ status: 'served', payment: { status: 'pending' } }), false)
  assert.equal(isSaleOrder({ status: 'pending', payment: { status: 'paid' } }), false)
  assert.equal(isSaleOrder({ status: 'paid', payment: { status: 'paid' } }), false)
  assert.equal(isSaleOrder({ status: 'cancelled', payment: { status: 'paid' } }), false)
  assert.deepEqual(saleOrderWhere({ sessionId: 5 }), {
    sessionId: 5,
    status: { in: ['served', 'completed'] },
    payment: { is: { status: 'paid' } },
  })
})

test('shift totals: unpaid orders are not cash, cancelled are ignored', () => {
  const stats = computeSessionStats(
    [
      { status: 'served', total: 10, payment: { status: 'paid', method: 'cash' } },
      { status: 'served', total: 5, payment: { status: 'paid', method: 'evc_plus' } },
      { status: 'preparing', total: 4, payment: { status: 'paid', method: 'cash' } },
      { status: 'served', total: 3, payment: { status: 'pending', method: 'cash' } },
      { status: 'served', total: 2, payment: null },
      { status: 'cancelled', total: 100, payment: { status: 'refunded', method: 'cash' } },
    ],
    20
  )
  assert.equal(stats.totalOrders, 5)
  assert.equal(stats.totalSales, 15) // served + paid only
  assert.equal(stats.totalCollected, 19) // every paid payment, incl. kitchen order
  assert.equal(stats.totalCash, 14)
  assert.equal(stats.totalElectronic, 5)
  assert.equal(stats.totalUnpaid, 5)
  assert.equal(stats.unpaidServedCount, 2)
  assert.equal(stats.expectedCashInDrawer, 34)
})

test('roundMoney: half-up on decimal value, not on float noise', () => {
  assert.equal(roundMoney(4.725), 4.73)   // stored as 4.72499999…
  assert.equal(roundMoney(0.225), 0.23)
  assert.equal(roundMoney(6.404999999999999), 6.41)
  assert.equal(roundMoney(0.1 + 0.2), 0.3)
  assert.equal(roundMoney(-4.725), -4.73)
  assert.equal(roundMoney('abc'), 0)
})

test('order money: stale subTotal is rebuilt from the line items', () => {
  // order #1160: items 14.40 + 0.72 tax = 15.12, but subTotal was left at 14.25
  const money = resolveOrderMoney({
    subTotal: 14.25, discountAmount: 0, taxAmount: 0.7125, total: 15.12,
    orderitem: [{ unitPrice: 7.2, quantity: 2, tax: 5 }],
  })
  assert.equal(money.repaired, true)
  assert.equal(money.subTotal, 14.4)
  assert.equal(money.taxAmount, 0.72)
  assert.equal(money.total, 15.12)
})

test('order money: a consistent order is left alone', () => {
  const money = resolveOrderMoney({ subTotal: 4.5, discountAmount: 0, taxAmount: 0.225, total: 4.725, orderitem: [] })
  assert.deepEqual(money, { subTotal: 4.5, discountAmount: 0, taxAmount: 0.23, total: 4.73, repaired: false })
})

test('transient DB errors are retried, data errors are not', () => {
  assert.equal(isTransientDbError({ code: 'P2028', message: 'Transaction already closed' }), true)
  assert.equal(isTransientDbError({ message: "Can't reach database server at x" }), true)
  assert.equal(isTransientDbError(new POSAccountingError('No open fiscal period')), false)
  assert.equal(isTransientDbError({ code: 'P2002', message: 'Unique constraint' }), false)
})
