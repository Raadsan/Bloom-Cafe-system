/**
 * Times the read APIs (reports, dashboard, accounting, lists) by calling each
 * controller directly against the configured database – no HTTP or auth needed.
 * Usage:  node scripts/api-timing.mjs [filter]
 * Prints cold (1st call) and warm (2nd call) time and response size for each.
 */
import prisma from '../src/config/db.js'

const M = '../src/modules'
const today = new Date().toISOString().slice(0, 10)
const monthStart = `${today.slice(0, 8)}01`
const admin = { id: 1, role: 'admin', roleId: 1 }

const cases = [
  // restaurant reports / dashboard
  ['reports/dashboard-init', `${M}/restaurant/reporting/report/report.controller.js`, 'getDashboardInit', {}],
  ['reports/summary', `${M}/restaurant/reporting/report/report.controller.js`, 'getDashboardSummary', {}],
  ['reports/weekly', `${M}/restaurant/reporting/report/report.controller.js`, 'getWeeklyAnalytics', {}],
  ['reports/top-items', `${M}/restaurant/reporting/report/report.controller.js`, 'getTopSellingItems', { limit: '100' }],
  ['reports/daily', `${M}/restaurant/reporting/report/report.controller.js`, 'getDailyReport', {}],
  ['reports/monthly', `${M}/restaurant/reporting/report/report.controller.js`, 'getMonthlyReport', {}],
  ['reports/finance', `${M}/restaurant/reporting/report/report.controller.js`, 'getFinanceReport', {}],
  ['reports/orders (all time)', `${M}/restaurant/reporting/report/report.controller.js`, 'getOrdersReport', {}],
  ['reports/orders (month)', `${M}/restaurant/reporting/report/report.controller.js`, 'getOrdersReport', { startDate: monthStart, endDate: today }],
  ['reports/clients', `${M}/restaurant/reporting/report/report.controller.js`, 'getClientsReport', {}],
  ['reports/reconciliation', `${M}/restaurant/reporting/report/reconciliation.controller.js`, 'getReconciliationReport', {}],
  ['reports/sessions-list', `${M}/restaurant/reporting/report/report.controller.js`, 'getSessionsList', {}],
  ['orders/all', `${M}/restaurant/sales/order/order.controller.js`, 'getAllOrders', { limit: '80' }],
  ['orders/counts', `${M}/restaurant/sales/order/order.controller.js`, 'getOrderQueueCounts', {}],
  ['pos-sessions', `${M}/restaurant/sales/posSession/posSession.controller.js`, 'getAllSessions', {}],
  // accounting reports
  ['acc/dashboard-summary', `${M}/accounting/reports/accountingReport.controller.js`, 'getDashboardSummary', { company_id: '1' }],
  ['acc/general-ledger', `${M}/accounting/reports/accountingReport.controller.js`, 'getGeneralLedger', { company_id: '1' }],
  ['acc/trial-balance', `${M}/accounting/reports/accountingReport.controller.js`, 'getTrialBalance', { company_id: '1' }],
  ['acc/profit-and-loss', `${M}/accounting/reports/accountingReport.controller.js`, 'getProfitAndLoss', { company_id: '1' }],
  ['acc/balance-sheet', `${M}/accounting/reports/accountingReport.controller.js`, 'getBalanceSheet', { company_id: '1' }],
  ['acc/cash-flow', `${M}/accounting/reports/accountingReport.controller.js`, 'getCashFlow', { company_id: '1' }],
  ['acc/journal-report', `${M}/accounting/reports/accountingReport.controller.js`, 'getJournalReport', { company_id: '1' }],
]

for (const p of [
  'banking/bankAccounts/bankAccount', 'banking/banks/bank', 'catalog/products/product',
  'configuration/accountTypes/accountType', 'configuration/companies/company', 'configuration/currencies/currency',
  'configuration/paymentMethods/paymentMethod', 'configuration/paymentTerms/paymentTerm',
  'configuration/productCategories/productCategory', 'configuration/taxes/tax',
  'ledger/chartOfAccounts/chartOfAccount', 'ledger/fiscalPeriods/fiscalPeriod', 'ledger/fiscalYears/fiscalYear',
  'ledger/journalEntries/journalEntry', 'ledger/journals/journal', 'payables/vendorBills/vendorBill',
  'payables/vendorPayments/vendorPayment', 'receivables/creditNotes/creditNote',
  'receivables/customerInvoices/customerInvoice', 'receivables/customerReceipts/customerReceipt',
]) {
  cases.push([`acc/${p.split('/').pop()} list`, `${M}/accounting/${p}.controller.js`, 'getAll', { company_id: '1' }])
}

const TIMEOUT_MS = 60000

async function run(mod, fn, query) {
  let resolveBody
  const done = new Promise((r) => { resolveBody = r })
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this },
    set() { return this }, setHeader() { return this },
    json(body) { resolveBody({ code: this.statusCode, body }); return this },
    send(body) { resolveBody({ code: this.statusCode, body }); return this },
  }
  const t = Date.now()
  Promise.resolve()
    .then(() => mod[fn]({ query: { ...query }, params: {}, user: admin, headers: {} }, res, (e) => resolveBody({ code: 500, body: String(e) })))
    .catch((e) => resolveBody({ code: 'throw', body: String(e?.message || e) }))
  // never let one stuck API block the rest of the run
  const out = await Promise.race([done, new Promise((r) => setTimeout(() => r({ code: 'TIMEOUT', body: null }), TIMEOUT_MS))])
  return { ms: Date.now() - t, code: out.code, kb: Math.round(JSON.stringify(out.body ?? '').length / 1024) }
}

const filter = process.argv[2]
await prisma.$queryRaw`SELECT 1`
const t0 = Date.now(); await prisma.$queryRaw`SELECT 1`
console.log(`DB round trip: ${Date.now() - t0} ms\n`)
console.log('API'.padEnd(34), 'cold ms'.padStart(8), 'warm ms'.padStart(8), 'KB'.padStart(7), ' status')
for (const [name, path, fn, query] of cases) {
  if (filter && !name.includes(filter)) continue
  try {
    const mod = await import(path)
    if (typeof mod[fn] !== 'function') { console.log(name.padEnd(34), 'missing export', fn); continue }
    const a = await run(mod, fn, query)
    const b = await run(mod, fn, query)
    const flag = Math.max(a.ms, b.ms) > 2000 ? '  <-- SLOW' : ''
    console.log(name.padEnd(34), String(a.ms).padStart(8), String(b.ms).padStart(8), String(a.kb).padStart(7), ` ${a.code}${flag}`)
  } catch (e) {
    console.log(name.padEnd(34), 'ERROR', e.message.slice(0, 80))
  }
}
await prisma.$disconnect()
process.exit(0)
