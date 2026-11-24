/**
 * Restaurant ↔ Accounting data repair.
 *
 *   node scripts/repair-accounting.mjs                      # DRY RUN – only reports, writes nothing
 *   node scripts/repair-accounting.mjs --apply              # fix journal periods + post pending/failed sales
 *   node scripts/repair-accounting.mjs --apply --serve-paid-before=2026-10-01
 *        # also marks old orders that were PAID but left "pending/preparing/ready"
 *        # (before that date) as served, so they count as sales and get posted.
 *
 * Rule used everywhere: sale = served/completed + payment paid (src/utils/salesRules.js).
 */
import prisma from '../src/config/db.js'
import { processCompletedPOSOrder } from '../src/modules/accounting/services/posOrderAccounting.service.js'
import { SALE_ORDER_STATUSES, saleOrderWhere } from '../src/utils/salesRules.js'

const args = process.argv.slice(2)
const APPLY = args.includes('--apply')
const servePaidBefore = (args.find((a) => a.startsWith('--serve-paid-before=')) || '').split('=')[1] || null
if (servePaidBefore && !/^\d{4}-\d{2}-\d{2}$/.test(servePaidBefore)) {
  console.error('--serve-paid-before must be YYYY-MM-DD')
  process.exit(1)
}

const money = (n) => Number(n || 0).toFixed(2)
const log = (...m) => console.log(...m)

async function fixJournalPeriods() {
  const wrong = await prisma.$queryRaw`
    SELECT je.id, je.entry_number, DATE_FORMAT(je.entry_date, '%Y-%m-%d') AS entry_date, je.company_id,
           (SELECT fp2.id FROM fiscal_periods fp2 JOIN fiscal_years fy ON fy.id = fp2.fiscal_year_id
             WHERE fy.company_id = je.company_id AND je.entry_date BETWEEN fp2.start_date AND fp2.end_date
             ORDER BY fp2.period_number LIMIT 1) AS correct_period_id,
           (SELECT fp2.state FROM fiscal_periods fp2 JOIN fiscal_years fy ON fy.id = fp2.fiscal_year_id
             WHERE fy.company_id = je.company_id AND je.entry_date BETWEEN fp2.start_date AND fp2.end_date
             ORDER BY fp2.period_number LIMIT 1) AS correct_period_state
    FROM journal_entries je JOIN fiscal_periods fp ON fp.id = je.fiscal_period_id
    WHERE je.entry_date < fp.start_date OR je.entry_date > fp.end_date`
  const fixable = wrong.filter((r) => r.correct_period_id && r.correct_period_state === 'open')
  log(`\n[1] Journal entries outside their fiscal period: ${wrong.length} (fixable: ${fixable.length})`)
  for (const r of wrong.filter((x) => !fixable.includes(x))) {
    log(`    ! ${r.entry_number} (${r.entry_date}) – no OPEN period covers this date, fix manually`)
  }
  if (APPLY && fixable.length) {
    for (const r of fixable) {
      await prisma.journal_entries.update({ where: { id: r.id }, data: { fiscal_period_id: Number(r.correct_period_id) } })
    }
    log(`    ✓ moved ${fixable.length} entries to the period that matches their date`)
  }
}

async function servePaidPendingOrders() {
  const where = {
    status: { notIn: [...SALE_ORDER_STATUSES, 'cancelled'] },
    payment: { is: { status: 'paid' } },
    ...(servePaidBefore ? { businessDate: { lt: new Date(`${servePaidBefore}T00:00:00.000Z`) } } : {}),
  }
  const agg = await prisma.order.aggregate({ where, _count: { id: true }, _sum: { total: true } })
  log(`\n[2] Paid but not served${servePaidBefore ? ` (before ${servePaidBefore})` : ''}: ${agg._count.id} orders, $${money(agg._sum.total)}`)
  if (!servePaidBefore) {
    log('    (not changed – pass --serve-paid-before=YYYY-MM-DD to mark these old orders as served)')
    return
  }
  if (APPLY && agg._count.id) {
    const res = await prisma.order.updateMany({ where, data: { status: 'served' } })
    log(`    ✓ marked ${res.count} orders as served`)
  }
}

async function postPendingSales() {
  const where = saleOrderWhere({ accountingStatus: { in: ['pending', 'failed'] } })
  const orders = await prisma.order.findMany({ where, select: { id: true, total: true, accountingStatus: true }, orderBy: { id: 'asc' } })
  const total = orders.reduce((s, o) => s + Number(o.total || 0), 0)
  log(`\n[3] Sales (served + paid) not in accounting: ${orders.length} orders, $${money(total)}`)
  if (!APPLY || !orders.length) return

  const errors = new Map()
  let posted = 0
  for (const o of orders) {
    try {
      const r = await processCompletedPOSOrder(o.id)
      if (['posted', 'already_posted', 'zero_total'].includes(r.status)) posted += 1
    } catch (e) {
      const key = String(e?.message || e).replace(/\s+/g, ' ').slice(0, 140)
      errors.set(key, (errors.get(key) || 0) + 1)
    }
  }
  log(`    ✓ posted ${posted}, failed ${orders.length - posted}`)
  for (const [message, count] of errors) log(`    ! ${count}× ${message}`)
}

async function summary() {
  const [sales, posted] = await Promise.all([
    prisma.order.aggregate({ where: saleOrderWhere(), _count: { id: true }, _sum: { total: true } }),
    prisma.order.aggregate({ where: saleOrderWhere({ accountingStatus: { in: ['posted', 'skipped'] } }), _count: { id: true }, _sum: { total: true } }),
  ])
  log(`\n[=] Sales total: ${sales._count.id} orders $${money(sales._sum.total)} | in accounting: ${posted._count.id} orders $${money(posted._sum.total)}`)
}

log(APPLY ? '=== APPLY MODE – changes will be written ===' : '=== DRY RUN – nothing will be written (add --apply) ===')
try {
  await fixJournalPeriods()
  await servePaidPendingOrders()
  await postPendingSales()
  await summary()
} catch (error) {
  console.error('Repair failed:', error)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
