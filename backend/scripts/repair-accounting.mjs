/**
 * Restaurant ↔ Accounting data repair.
 *
 *   node scripts/repair-accounting.mjs                      # DRY RUN – only reports, writes nothing
 *   node scripts/repair-accounting.mjs --apply              # fix journal periods + post pending/failed sales
 *   node scripts/repair-accounting.mjs --apply --serve-paid-before=2026-10-01
 *        # also marks old orders that were PAID but left "pending/preparing/ready"
 *        # (before that date) as served, so they count as sales and get posted.
 *
 * Steps: [1] journal periods, [2] paid-not-served (opt-in), [3] post pending/failed
 * sales, [4] make every posted order's amounts equal its journal entry (backup first).
 *
 * Rule used everywhere: sale = served/completed + payment paid (src/utils/salesRules.js).
 */
import prisma from '../src/config/db.js'
import { processCompletedPOSOrder } from '../src/modules/accounting/services/posOrderAccounting.service.js'
import { SALE_ORDER_STATUSES, saleOrderWhere, roundMoney, toCents } from '../src/utils/salesRules.js'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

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
      await prisma.journal_entries.update({ where: { id: Number(r.id) }, data: { fiscal_period_id: Number(r.correct_period_id) } })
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

/**
 * Older orders were saved with sub-cent amounts (4.725) and their journal was
 * posted with rounded cents, so "sum of orders" (reports) and "sum of journals"
 * (accounting) drifted apart. A posted journal is the book of record, so the
 * order row (and its payment) is set to exactly what the journal booked.
 * The old values are written to scripts/backups/ first, so this can be undone.
 */
async function alignPostedOrdersWithJournals() {
  const rows = await prisma.$queryRaw`
    SELECT o.id, o.subTotal, o.discountAmount, o.taxAmount, o.total,
           p.id AS paymentId, p.amount AS paymentAmount,
           je.dr, je.taxCr
    FROM \`order\` o
    LEFT JOIN payment p ON p.orderId = o.id
    JOIN (SELECT e.id, SUM(i.debit) AS dr, SUM(CASE WHEN i.sequence = 30 THEN i.credit ELSE 0 END) AS taxCr
          FROM journal_entries e JOIN journal_items i ON i.entry_id = e.id
          WHERE e.source_type = 'pos_order' AND e.state = 'posted'
          GROUP BY e.id) je ON je.id = o.journalEntryId`
  const changes = []
  for (const r of rows) {
    const total = roundMoney(r.dr)
    const tax = roundMoney(r.taxCr)
    const discount = roundMoney(r.discountAmount)
    const subTotal = roundMoney(total - tax + discount)
    const same = (a, b) => toCents(a) === toCents(b) && Number(a) === Number(b)
    const payFix = r.paymentId != null && Math.abs(Number(r.paymentAmount) - total) < 0.02 && Number(r.paymentAmount) !== total
    if (same(r.total, total) && same(r.taxAmount, tax) && same(r.subTotal, subTotal) && same(r.discountAmount, discount) && !payFix) continue
    changes.push({ id: Number(r.id), paymentId: r.paymentId == null ? null : Number(r.paymentId), payFix,
      old: { subTotal: r.subTotal, discountAmount: r.discountAmount, taxAmount: r.taxAmount, total: r.total, paymentAmount: r.paymentAmount },
      new: { subTotal, discountAmount: discount, taxAmount: tax, total } })
  }
  const drift = changes.reduce((s, c) => s + (c.new.total - Number(c.old.total)), 0)
  log(`\n[4] Posted orders whose amounts differ from their journal entry: ${changes.length} (report total changes by $${money(drift)})`)
  if (!APPLY || !changes.length) return

  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'backups')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `order-money-before-align-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
  fs.writeFileSync(file, JSON.stringify(changes.map(({ id, paymentId, old }) => ({ id, paymentId, ...old })), null, 1))
  log(`    backup of old values: ${file}`)

  // One UPDATE … CASE statement per batch: one round trip to the remote DB
  // instead of hundreds. All values are numbers computed above.
  const caseOf = (rows, idOf, valueOf) =>
    `CASE id ${rows.map((c) => `WHEN ${Number(idOf(c))} THEN ${Number(valueOf(c))}`).join(' ')} END`
  const withRetry = async (fn) => {
    for (let attempt = 1; ; attempt++) {
      try { return await fn() } catch (e) {
        if (attempt >= 4) throw e
        log(`    … connection problem, retry ${attempt}/3: ${String(e.message).split('\n').filter(Boolean).pop()}`)
        await new Promise((r) => setTimeout(r, 2000 * attempt))
      }
    }
  }
  // Rows locked by another connection (e.g. a stuck transaction) are SKIPPED,
  // not waited on – run the script again later to finish them.
  let done = 0
  let skipped = 0
  for (let i = 0; i < changes.length; i += 200) {
    const batch = changes.slice(i, i + 200)
    const r = await withRetry(() => prisma.$transaction(async (tx) => {
      const ids = (rows) => new Set(rows.map((r) => Number(r.id)))
      const freeOrders = ids(await tx.$queryRawUnsafe(
        `SELECT id FROM \`order\` WHERE id IN (${batch.map((c) => c.id).join(',')}) FOR UPDATE SKIP LOCKED`))
      const payIds = batch.filter((c) => c.payFix).map((c) => c.paymentId)
      const freePays = payIds.length ? ids(await tx.$queryRawUnsafe(
        `SELECT id FROM payment WHERE id IN (${payIds.join(',')}) FOR UPDATE SKIP LOCKED`)) : new Set()
      const chunk = batch.filter((c) => freeOrders.has(c.id) && (!c.payFix || freePays.has(c.paymentId)))
      if (!chunk.length) return { done: 0, skipped: batch.length }
      await tx.$executeRawUnsafe(
        `UPDATE \`order\` SET
           subTotal = ${caseOf(chunk, (c) => c.id, (c) => c.new.subTotal)},
           discountAmount = ${caseOf(chunk, (c) => c.id, (c) => c.new.discountAmount)},
           taxAmount = ${caseOf(chunk, (c) => c.id, (c) => c.new.taxAmount)},
           total = ${caseOf(chunk, (c) => c.id, (c) => c.new.total)}
         WHERE id IN (${chunk.map((c) => c.id).join(',')})`)
      const pays = chunk.filter((c) => c.payFix)
      if (pays.length) {
        await tx.$executeRawUnsafe(
          `UPDATE payment SET amount = ${caseOf(pays, (c) => c.paymentId, (c) => c.new.total)}
           WHERE id IN (${pays.map((c) => c.paymentId).join(',')})`)
      }
      return { done: chunk.length, skipped: batch.length - chunk.length }
    }, { maxWait: 20000, timeout: 60000 }))
    done += r.done
    skipped += r.skipped
  }
  log(`    ✓ aligned ${done} orders with their journal entries`)
  if (skipped) log(`    ! skipped ${skipped} orders locked by another connection – run again later to finish them`)
}

async function postPendingSales() {
  // pending/failed, plus "posted" rows that never got a journal entry
  const where = saleOrderWhere({
    OR: [
      { accountingStatus: { in: ['pending', 'failed'] } },
      { accountingStatus: 'posted', journalEntryId: null },
    ],
  })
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
  await alignPostedOrdersWithJournals()
  await summary()
} catch (error) {
  console.error('Repair failed:', error)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
