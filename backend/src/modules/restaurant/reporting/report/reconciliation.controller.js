import prisma from '../../../../config/db.js'
import { addDays, businessDateKey, dateFromKey } from '../../../../utils/businessDay.js'
import { SALE_ORDER_STATUSES, roundMoney, saleOrderWhere } from '../../../../utils/salesRules.js'
import { processCompletedPOSOrder } from '../../../accounting/services/posOrderAccounting.service.js'
import { clearReportCache } from './report.controller.js'

/**
 * Restaurant ↔ Accounting reconciliation.
 *
 * Restaurant side : sale orders (served/completed + paid), by businessDate.
 * Accounting side : posted `pos_order` journal entries that were not reversed, by entry_date.
 * Every order that is in one side but not the other is listed with the reason.
 */

const ISSUE_LIMIT = 300
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/

function resolveRange(query) {
  const today = businessDateKey(new Date())
  const from = DATE_KEY.test(String(query.startDate || '')) ? query.startDate : `${today.slice(0, 7)}-01`
  const to = DATE_KEY.test(String(query.endDate || '')) ? query.endDate : today
  return from <= to ? { from, to } : { from: to, to: from }
}

const num = (value) => roundMoney(Number(value) || 0)

const orderIssueSelect = {
  id: true,
  orderNumber: true,
  businessDate: true,
  status: true,
  total: true,
  orderType: true,
  customerName: true,
  accountingStatus: true,
  accountingError: true,
  payment: { select: { method: true, providerName: true, status: true } },
}

function toIssueRow(order) {
  return {
    id: order.id,
    orderNumber: order.orderNumber || `#${order.id}`,
    date: order.businessDate ? new Date(order.businessDate).toISOString().slice(0, 10) : null,
    status: order.status,
    paymentStatus: order.payment?.status || 'unpaid',
    paymentMethod: order.payment?.providerName || order.payment?.method || null,
    total: num(order.total),
    accountingStatus: order.accountingStatus,
    error: order.accountingError ? String(order.accountingError).replace(/\s+/g, ' ').trim().slice(0, 300) : null,
  }
}

async function buildReconciliation({ from, to }) {
  const range = { gte: dateFromKey(from), lte: dateFromKey(to) }
  const saleWhere = saleOrderWhere({ businessDate: range })

  const [restaurantDays, accountingDays, reversals, failed, notPosted, unpaidServed, paidNotServed, outsidePeriod] = await Promise.all([
    prisma.$queryRaw`
      SELECT DATE_FORMAT(o.businessDate, '%Y-%m-%d') AS day,
             COUNT(*) AS orders,
             SUM(o.subTotal) AS subTotal, SUM(o.discountAmount) AS discount,
             SUM(o.taxAmount) AS tax, SUM(o.total) AS total
      FROM \`order\` o JOIN payment p ON p.orderId = o.id
      WHERE o.status IN (${SALE_ORDER_STATUSES[0]}, ${SALE_ORDER_STATUSES[1]}) AND p.status = 'paid'
        AND o.businessDate BETWEEN ${from} AND ${to}
      GROUP BY day ORDER BY day`,
    prisma.$queryRaw`
      SELECT DATE_FORMAT(je.entry_date, '%Y-%m-%d') AS day,
             COUNT(DISTINCT je.id) AS entries,
             SUM(CASE WHEN ji.sequence = 10 THEN ji.debit ELSE 0 END) AS settlement,
             SUM(CASE WHEN ji.sequence = 20 THEN ji.credit ELSE 0 END) AS revenue,
             SUM(CASE WHEN ji.sequence = 30 THEN ji.credit ELSE 0 END) AS tax
      FROM journal_entries je JOIN journal_items ji ON ji.entry_id = je.id
      WHERE je.source_type = 'pos_order' AND je.state = 'posted'
        AND je.entry_date BETWEEN ${from} AND ${to}
        AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.reversed_entry_id = je.id AND r.state = 'posted')
      GROUP BY day ORDER BY day`,
    prisma.$queryRaw`
      SELECT COUNT(*) AS entries, COALESCE(SUM(ji.credit), 0) AS amount
      FROM journal_entries r
      JOIN journal_entries je ON je.id = r.reversed_entry_id AND je.source_type = 'pos_order'
      JOIN journal_items ji ON ji.entry_id = r.id AND ji.sequence = 10
      WHERE r.state = 'posted' AND je.entry_date BETWEEN ${from} AND ${to}`,
    prisma.order.findMany({ where: { ...saleWhere, accountingStatus: 'failed' }, select: orderIssueSelect, orderBy: { id: 'desc' }, take: ISSUE_LIMIT }),
    prisma.order.findMany({ where: { ...saleWhere, accountingStatus: 'pending' }, select: orderIssueSelect, orderBy: { id: 'desc' }, take: ISSUE_LIMIT }),
    prisma.order.findMany({
      where: {
        businessDate: range,
        status: { in: SALE_ORDER_STATUSES },
        OR: [{ payment: { is: null } }, { payment: { is: { status: { not: 'paid' } } } }],
      },
      select: orderIssueSelect, orderBy: { id: 'desc' }, take: ISSUE_LIMIT,
    }),
    prisma.order.findMany({
      where: { businessDate: range, status: { notIn: [...SALE_ORDER_STATUSES, 'cancelled'] }, payment: { is: { status: 'paid' } } },
      select: orderIssueSelect, orderBy: { id: 'desc' }, take: ISSUE_LIMIT,
    }),
    prisma.$queryRaw`
      SELECT COUNT(*) AS n FROM journal_entries je JOIN fiscal_periods fp ON fp.id = je.fiscal_period_id
      WHERE je.source_type = 'pos_order' AND je.entry_date BETWEEN ${from} AND ${to}
        AND (je.entry_date < fp.start_date OR je.entry_date > fp.end_date)`,
  ])

  // Merge both sides day by day (every calendar day in the range is shown).
  const restaurantByDay = new Map(restaurantDays.map((r) => [r.day, r]))
  const accountingByDay = new Map(accountingDays.map((r) => [r.day, r]))
  const days = []
  for (let key = from; key <= to; key = addDays(key, 1)) {
    const r = restaurantByDay.get(key)
    const a = accountingByDay.get(key)
    if (!r && !a) continue
    const restaurantTotal = num(r?.total)
    const accountingTotal = num(a?.settlement)
    days.push({
      date: key,
      orders: Number(r?.orders || 0),
      restaurantTotal,
      restaurantTax: num(r?.tax),
      entries: Number(a?.entries || 0),
      accountingTotal,
      accountingTax: num(a?.tax),
      gap: num(restaurantTotal - accountingTotal),
    })
  }

  const sum = (rows, field) => num(rows.reduce((acc, row) => acc + (Number(row[field]) || 0), 0))
  const sumTotals = (rows) => num(rows.reduce((acc, row) => acc + (Number(row.total) || 0), 0))
  const restaurant = {
    orders: restaurantDays.reduce((acc, r) => acc + Number(r.orders || 0), 0),
    subTotal: sum(restaurantDays, 'subTotal'),
    discount: sum(restaurantDays, 'discount'),
    tax: sum(restaurantDays, 'tax'),
    total: sum(restaurantDays, 'total'),
  }
  const accounting = {
    entries: accountingDays.reduce((acc, r) => acc + Number(r.entries || 0), 0),
    settlement: sum(accountingDays, 'settlement'),
    revenue: sum(accountingDays, 'revenue'),
    tax: sum(accountingDays, 'tax'),
    reversedEntries: Number(reversals[0]?.entries || 0),
    reversedAmount: num(reversals[0]?.amount),
  }
  const gap = num(restaurant.total - accounting.settlement)

  return {
    range: { from, to },
    status: Math.abs(gap) < 0.01 && !failed.length && !notPosted.length ? 'balanced' : 'attention',
    summary: { restaurant, accounting, gap },
    days,
    issues: {
      failed: { count: failed.length, amount: sumTotals(failed), rows: failed.map(toIssueRow) },
      notPosted: { count: notPosted.length, amount: sumTotals(notPosted), rows: notPosted.map(toIssueRow) },
      unpaidServed: { count: unpaidServed.length, amount: sumTotals(unpaidServed), rows: unpaidServed.map(toIssueRow) },
      paidNotServed: { count: paidNotServed.length, amount: sumTotals(paidNotServed), rows: paidNotServed.map(toIssueRow) },
      journalOutsidePeriod: Number(outsidePeriod[0]?.n || 0),
    },
  }
}

// GET /api/reports/reconciliation?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD
export const getReconciliationReport = async (req, res) => {
  try {
    const data = await buildReconciliation(resolveRange(req.query))
    return res.status(200).json({ success: true, data })
  } catch (error) {
    console.error('Reconciliation report error:', error)
    return res.status(500).json({ success: false, message: 'Failed to build reconciliation report' })
  }
}

// POST /api/reports/reconciliation/post-pending  { startDate, endDate }
// Posts every sale order in the range that is not yet in accounting (failed or pending).
export const postPendingSalesToAccounting = async (req, res) => {
  try {
    const { from, to } = resolveRange(req.body || {})
    const orders = await prisma.order.findMany({
      where: saleOrderWhere({
        businessDate: { gte: dateFromKey(from), lte: dateFromKey(to) },
        accountingStatus: { in: ['pending', 'failed'] },
      }),
      select: { id: true },
      orderBy: { id: 'asc' },
      take: 1000,
    })

    const result = { attempted: orders.length, posted: 0, failed: 0, errors: [] }
    for (const { id } of orders) {
      try {
        const outcome = await processCompletedPOSOrder(id)
        if (['posted', 'already_posted', 'zero_total'].includes(outcome.status)) result.posted += 1
      } catch (error) {
        result.failed += 1
        if (result.errors.length < 20) result.errors.push({ id, message: String(error?.message || error).slice(0, 200) })
      }
    }
    clearReportCache()
    return res.status(200).json({ success: true, data: result })
  } catch (error) {
    console.error('Post pending sales error:', error)
    return res.status(500).json({ success: false, message: 'Failed to post pending sales' })
  }
}
