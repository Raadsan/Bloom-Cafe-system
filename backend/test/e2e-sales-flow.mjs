/**
 * End-to-end check of POS → Orders → Payments → Accounting → Reports → Shift.
 * Runs against a RUNNING backend and the database in .env.
 *
 *   PORT=7055 node server.js            # in one terminal
 *   API_URL=http://127.0.0.1:7055/api node test/e2e-sales-flow.mjs
 *
 * Creates a few small orders tagged customerName "E2E-TEST" (one is cancelled
 * and reversed). Signs in by minting a short-lived token for an active admin.
 */
import prisma from '../src/config/db.js'
import generateToken from '../src/utils/generateToken.js'
import { businessDateKey } from '../src/utils/businessDay.js'

const API = process.env.API_URL || 'http://127.0.0.1:7055/api'
const TAG = 'E2E-TEST'
const results = []
let token

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail })
  console.log(`${ok ? '  ✔' : '  ✘'} ${name}${detail ? `  — ${detail}` : ''}`)
}

async function call(method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  })
  let json = null
  try { json = await res.json() } catch { /* empty body */ }
  return { status: res.status, json }
}

const getOrder = (id) => prisma.order.findUnique({ where: { id }, include: { payment: true, journalEntry: { include: { journal_items: true } } } })
const balanced = (entry) => {
  const d = entry.journal_items.reduce((s, i) => s + Number(i.debit), 0)
  const c = entry.journal_items.reduce((s, i) => s + Number(i.credit), 0)
  return Math.abs(d - c) < 0.005
}

async function main() {
  const today = businessDateKey(new Date())
  console.log(`API ${API} · business date ${today}\n`)

  // ── Setup ────────────────────────────────────────────────────────────────
  const admin = await prisma.user.findFirst({ where: { role: { name: { in: ['admin', 'Admin'] } } }, include: { role: true }, orderBy: { id: 'asc' } })
  if (!admin) throw new Error('No admin user found')
  token = generateToken(admin, '30m')
  const item = await prisma.menuitem.findFirst({ where: { isAvailable: true, isSellable: true, isComposite: false, price: { gt: 0 } }, orderBy: { id: 'asc' } })
  if (!item) throw new Error('No sellable menu item found')
  console.log(`Admin #${admin.id}, item "${item.name}" $${item.price} (tax ${item.tax}%)\n`)

  console.log('Shift / session')
  let current = await call('GET', '/pos-sessions/current')
  check('GET /pos-sessions/current', current.status === 200, `active=${current.json?.active}`)
  let openedByTest = false
  if (!current.json?.active) {
    const opened = await call('POST', '/pos-sessions/open', { openingCash: 10, notes: TAG })
    check('Open shift', opened.status === 201, `session #${opened.json?.data?.id}`)
    openedByTest = true
    current = await call('GET', '/pos-sessions/current')
  }
  const sessionId = current.json?.data?.id
  const before = current.json?.data?.liveStats

  // ── 1. POS checkout (cash): served + paid → posted ──────────────────────────
  console.log('\n1. POS checkout, cash')
  const checkout = await call('POST', '/orders/pos-checkout', {
    type: 'takeaway', customerName: TAG, items: [{ menuItemId: item.id, quantity: 2 }], paymentMethod: 'cash', discountAmount: 0.5,
  })
  check('Checkout accepted', checkout.status === 201, `HTTP ${checkout.status} ${checkout.json?.message || ''}`)
  const o1 = await getOrder(checkout.json?.data?.id)
  check('Order is served + paid', o1?.status === 'served' && o1?.payment?.status === 'paid')
  check('Order totals reconcile to the cent', o1 && Math.round((o1.subTotal - o1.discountAmount + o1.taxAmount) * 100) === Math.round(o1.total * 100), o1 && `${o1.subTotal} - ${o1.discountAmount} + ${o1.taxAmount} = ${o1.total}`)
  check('Posted to accounting', o1?.accountingStatus === 'posted' && o1?.journalEntry, o1?.accountingError || o1?.journalEntry?.entry_number)
  if (o1?.journalEntry) {
    check('Journal entry balanced', balanced(o1.journalEntry))
    check('Journal debit = order total', Math.abs(Number(o1.journalEntry.journal_items.find((i) => i.sequence === 10)?.debit) - o1.total) < 0.005)
    check('Journal on the order business date', o1.journalEntry.entry_date.toISOString().slice(0, 10) === o1.businessDate.toISOString().slice(0, 10))
  }
  check('Order linked to the shift', o1?.sessionId === sessionId)

  // ── 2. Order served WITHOUT payment → not a sale, not posted ───────────────
  console.log('\n2. Served but not paid')
  const created = await call('POST', '/orders', { type: 'dine-in', customerName: TAG, items: [{ menuItemId: item.id, quantity: 1 }] })
  check('Order created (pending)', created.status === 201 && created.json?.data?.status === 'pending', `HTTP ${created.status}`)
  const o2id = created.json?.data?.id
  const served = await call('PATCH', `/orders/${o2id}/status`, { status: 'served' })
  check('Marked served', served.status === 200)
  let o2 = await getOrder(o2id)
  check('Unpaid served order NOT posted', o2?.accountingStatus === 'pending' && !o2?.journalEntryId)
  const rec1 = await call('GET', `/reports/reconciliation?startDate=${today}&endDate=${today}`)
  check('Reconciliation lists it under "served – not paid"', rec1.json?.data?.issues?.unpaidServed?.rows?.some((r) => r.id === o2id))

  // ── 3. Pay it → now a sale → posted ────────────────────────────────────────
  console.log('\n3. Take the payment')
  const paid = await call('POST', '/payments', { orderId: o2id, method: 'cash' })
  check('Payment recorded', paid.status === 200, `HTTP ${paid.status} ${paid.json?.message || ''}`)
  o2 = await getOrder(o2id)
  check('Now served + paid and posted', o2?.payment?.status === 'paid' && o2?.accountingStatus === 'posted', o2?.accountingError || '')
  if (o2?.journalEntry) check('Journal entry balanced', balanced(o2.journalEntry))

  // ── 4. Guards on financial records ─────────────────────────────────────────
  console.log('\n4. Guards')
  const edit = await call('PUT', `/orders/${o2id}`, { items: [{ menuItemId: item.id, quantity: 5 }] })
  check('Editing a paid order is blocked (409)', edit.status === 409)
  const del = await call('DELETE', `/orders/${o2id}`)
  check('Deleting a paid order is blocked (409)', del.status === 409)
  const badStatus = await call('PATCH', `/orders/${o2id}/status`, { status: 'banana' })
  check('Invalid status rejected (400)', badStatus.status === 400)
  const payDel = await call('DELETE', `/payments/${o2.payment.id}`)
  check('Deleting a posted payment is blocked (409)', payDel.status === 409)
  const unpay = await call('PATCH', `/payments/${o2.payment.id}/status`, { status: 'pending' })
  check('Un-paying a posted payment is blocked (409)', unpay.status === 409)

  // ── 5. Cancel a paid & posted order → refunded + reversed ─────────────────
  console.log('\n5. Cancel paid order')
  const cancel = await call('PATCH', `/orders/${o1.id}/status`, { status: 'cancelled' })
  check('Cancelled', cancel.status === 200)
  const o1c = await getOrder(o1.id)
  check('Payment refunded', o1c?.payment?.status === 'refunded')
  check('Accounting reversed', o1c?.accountingStatus === 'reversed')
  const reversal = await prisma.journal_entries.findFirst({ where: { reversed_entry_id: o1.journalEntryId }, include: { journal_items: true } })
  check('Reversal entry exists and balances', reversal && balanced(reversal), reversal?.entry_number)
  const reopen = await call('PATCH', `/orders/${o1.id}/status`, { status: 'served' })
  check('Cancelled order cannot be re-opened (400)', reopen.status === 400)

  // ── 6. Reports read the same numbers ───────────────────────────────────────
  console.log('\n6. Reports')
  const rec = await call('GET', `/reports/reconciliation?startDate=${today}&endDate=${today}`)
  const recData = rec.json?.data
  check('Reconciliation report', rec.status === 200, recData && `restaurant $${recData.summary.restaurant.total} vs accounting $${recData.summary.accounting.settlement}, gap $${recData.summary.gap}`)
  const daily = await call('GET', `/reports/daily?date=${today}`)
  check('Daily report (used by POS orders/payments pages)', daily.status === 200, `revenue $${daily.json?.data?.summary?.totalRevenue}`)
  const dailyOrders = daily.json?.data?.orders || []
  check('Daily: cancelled order not counted as sale', dailyOrders.find((o) => o.id === o1.id)?.isSale === false)
  check('Daily: paid served order counted', dailyOrders.find((o) => o.id === o2id)?.isSale === true)
  const summary = await call('GET', `/reports/summary?startDate=${today}&endDate=${today}`)
  check('Dashboard summary', summary.status === 200, `revenue $${summary.json?.data?.totalRevenue ?? summary.json?.totalRevenue}`)
  if (recData && daily.json?.data) {
    check('Daily revenue = reconciliation restaurant total', Math.abs(daily.json.data.summary.totalRevenue - recData.summary.restaurant.total) < 0.01)
  }
  for (const path of ['/reports/monthly', '/reports/top-items', '/reports/table-performance', `/reports/orders?startDate=${today}&endDate=${today}`, `/reports/finance?startDate=${today}&endDate=${today}`, '/reports/clients', '/reports/revenue', '/reports/weekly']) {
    const r = await call('GET', path)
    check(`GET ${path.split('?')[0]}`, r.status === 200, r.status === 200 ? '' : `HTTP ${r.status} ${r.json?.message || ''}`)
  }

  // ── 7. Shift totals follow the same rule ──────────────────────────────────
  console.log('\n7. Shift totals')
  const after = (await call('GET', '/pos-sessions/current')).json?.data?.liveStats
  check('Shift stats returned', Boolean(after))
  if (before && after) {
    check('Shift sales grew by exactly the paid served order', Math.abs((after.totalSales - before.totalSales) - o2.total) < 0.01, `+$${(after.totalSales - before.totalSales).toFixed(2)} (expected $${o2.total})`)
    check('Expected cash = opening + cash collected', Math.abs(after.expectedCashInDrawer - (after.openingCash + after.totalCash)) < 0.01)
  }
  const detail = await call('GET', `/pos-sessions/${sessionId}`)
  check('Shift detail uses same totals as current', detail.status === 200 && Math.abs(detail.json.data.liveStats.totalSales - after.totalSales) < 0.01)
  if (openedByTest) {
    const closed = await call('POST', '/pos-sessions/close', { sessionId, notes: TAG })
    check('Close shift', closed.status === 200, `sales $${closed.json?.summary?.totalSales}, expected cash $${closed.json?.summary?.expectedCashInDrawer}`)
  }

  const failed = results.filter((r) => !r.ok)
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
  if (failed.length) process.exitCode = 1
}

main()
  .catch((error) => { console.error('E2E aborted:', error); process.exitCode = 1 })
  .finally(() => prisma.$disconnect())
