/**
 * Read-only accounting health check (same rules as scripts/accounting-checks.sql).
 * Usage: node scripts/accounting-health.mjs
 * Every "problem" line should be 0; the totals at the end must be equal on both sides.
 */
import prisma from '../src/config/db.js'

const q = (sql) => prisma.$queryRawUnsafe(sql)
const n = (v) => Number(v || 0)
const SALE = `o.status IN ('served','completed') AND p.status = 'paid'`

const checks = [
  ['Sales not posted to accounting (pending/failed)', `SELECT COUNT(*) c FROM \`order\` o JOIN payment p ON p.orderId=o.id WHERE ${SALE} AND o.total > 0 AND (o.accountingStatus IN ('pending','failed') OR (o.accountingStatus='posted' AND o.journalEntryId IS NULL))`],
  ['Orders with accounting status "failed"', `SELECT COUNT(*) c FROM \`order\` o WHERE o.accountingStatus='failed'`],
  ['Journal entries where debit ≠ credit', `SELECT COUNT(*) c FROM (SELECT e.id FROM journal_entries e JOIN journal_items i ON i.entry_id=e.id GROUP BY e.id HAVING ROUND(SUM(i.debit),2) <> ROUND(SUM(i.credit),2)) x`],
  ['Posted orders whose amount ≠ their journal', `SELECT COUNT(*) c FROM \`order\` o JOIN (SELECT e.id, SUM(i.debit) dr, SUM(CASE WHEN i.sequence=30 THEN i.credit ELSE 0 END) tx FROM journal_entries e JOIN journal_items i ON i.entry_id=e.id WHERE e.source_type='pos_order' GROUP BY e.id) je ON je.id=o.journalEntryId WHERE CAST(o.total AS DECIMAL(14,6)) <> CAST(je.dr AS DECIMAL(14,6)) OR CAST(o.taxAmount AS DECIMAL(14,6)) <> CAST(je.tx AS DECIMAL(14,6))`],
  ['Orders posted more than once', `SELECT COUNT(*) c FROM (SELECT source_id FROM journal_entries WHERE source_type='pos_order' GROUP BY source_id HAVING COUNT(*)>1) x`],
  ['Sales whose own numbers don\'t add up', `SELECT COUNT(*) c FROM \`order\` o JOIN payment p ON p.orderId=o.id WHERE ${SALE} AND ABS(o.subTotal - o.discountAmount + o.taxAmount - o.total) > 0.01`],
  ['Paid amount ≠ order total (needs a person to check)', `SELECT COUNT(*) c FROM \`order\` o JOIN payment p ON p.orderId=o.id WHERE ${SALE} AND ABS(p.amount - o.total) >= 0.01`],
  ['Journal entries outside their fiscal period', `SELECT COUNT(*) c FROM journal_entries e JOIN fiscal_periods fp ON fp.id=e.fiscal_period_id WHERE e.entry_date < fp.start_date OR e.entry_date > fp.end_date`],
  ['Draft (unposted) journal entries', `SELECT COUNT(*) c FROM journal_entries e WHERE e.state='draft'`],
  ['Paid orders never marked served (not counted as sales)', `SELECT COUNT(*) c FROM \`order\` o JOIN payment p ON p.orderId=o.id WHERE p.status='paid' AND o.status NOT IN ('served','completed','cancelled')`],
]

console.log('Accounting health check\n')
for (const [label, sql] of checks) {
  try {
    const [row] = await q(sql)
    const c = n(row.c)
    console.log(`${c === 0 ? '  OK ' : ' !!  '} ${String(c).padStart(5)}  ${label}`)
  } catch (e) {
    console.log(`  ?? error  ${label}: ${e.message.split('\n').pop()}`)
  }
}

const [t] = await q(`
  SELECT COUNT(*) orders, ROUND(SUM(o.total),2) sales, ROUND(SUM(o.taxAmount),2) vat,
         ROUND(SUM(je.dr),2) acc_sales, ROUND(SUM(je.tx),2) acc_vat
  FROM \`order\` o JOIN payment p ON p.orderId=o.id
  LEFT JOIN (SELECT e.id, SUM(i.debit) dr, SUM(CASE WHEN i.sequence=30 THEN i.credit ELSE 0 END) tx
             FROM journal_entries e JOIN journal_items i ON i.entry_id=e.id
             WHERE e.source_type='pos_order' AND e.state='posted' GROUP BY e.id) je ON je.id=o.journalEntryId
  WHERE ${SALE}`)
console.log(`\nSales (restaurant):  ${n(t.orders)} orders, $${n(t.sales).toFixed(2)}, VAT $${n(t.vat).toFixed(2)}`)
console.log(`Sales (accounting):  $${n(t.acc_sales).toFixed(2)}, VAT $${n(t.acc_vat).toFixed(2)}`)
console.log(n(t.sales).toFixed(2) === n(t.acc_sales).toFixed(2) ? '=> sales match' : '=> SALES DIFFER')
await prisma.$disconnect()
