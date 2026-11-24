/**
 * Create → read → update → delete check for the main modules, against a running
 * backend on the TEST database. Every record is named "ZZ-TEST-…" and removed at the end.
 *
 *   API_URL=http://127.0.0.1:7000/api node test/api-crud.mjs
 */
import prisma from '../src/config/db.js'
import generateToken from '../src/utils/generateToken.js'

const API = process.env.API_URL || 'http://127.0.0.1:7000/api'
const STAMP = `ZZ-TEST-${Date.now().toString(36)}`
const results = []
const admin = await prisma.user.findFirst({ where: { role: { name: { in: ['admin', 'Admin'] } } }, include: { role: true }, orderBy: { id: 'asc' } })
const token = generateToken(admin, '30m')

async function call(method, path, body) {
  const started = Date.now()
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  })
  let json = null
  try { json = await res.json() } catch { /* empty */ }
  return { status: res.status, json, ms: Date.now() - started }
}
const idOf = (r) => r.json?.data?.id ?? r.json?.id ?? r.json?.data?.data?.id
const msg = (r) => (r.json?.message || r.json?.error || '').toString().slice(0, 140)

async function crud(name, base, { create, update, updateMethod = 'PATCH', getOne = true }) {
  const row = { module: name, steps: [] }
  const step = (label, r, ok) => row.steps.push({ label, status: r.status, ok, note: ok ? '' : msg(r) })
  const c = await call('POST', base, create)
  const id = idOf(c)
  step('create', c, c.status < 300 && id != null)
  if (id != null) {
    if (getOne) { const g = await call('GET', `${base}/${id}`); step('read', g, g.status === 200) }
    const u = await call(updateMethod, `${base}/${id}`, update)
    step('update', u, u.status < 300)
    const d = await call('DELETE', `${base}/${id}`)
    step('delete', d, d.status < 300)
  }
  row.ok = row.steps.every((s) => s.ok)
  results.push(row)
  console.log(`${row.ok ? '✔' : '✘'} ${name.padEnd(28)} ${row.steps.map((s) => `${s.label}:${s.status}${s.ok ? '' : ` (${s.note})`}`).join('  ')}`)
  return id
}

const company = await prisma.companies.findFirst({ where: { is_active: true }, orderBy: { id: 'asc' } })
const accountType = await prisma.account_types.findFirst({ orderBy: { id: 'asc' } })
const category = await prisma.category.findFirst({ orderBy: { id: 'asc' } })

console.log(`Test stamp ${STAMP}\n`)
await crud('Category', '/categories', { create: { name: `${STAMP} cat` }, update: { name: `${STAMP} cat 2` }, getOne: false })
await crud('Table', '/tables', { create: { number: Math.floor(9000 + Math.random() * 900), name: STAMP }, update: { name: `${STAMP} 2` }, getOne: false })
await crud('Customer', '/customers', { create: { name: `${STAMP} customer`, phone: `61${Date.now().toString().slice(-7)}` }, update: { name: `${STAMP} customer 2` }, updateMethod: 'PUT' })
await crud('Vendor', '/vendors', { create: { name: `${STAMP} vendor` }, update: { name: `${STAMP} vendor 2` }, updateMethod: 'PUT' })
await crud('Expense', '/expenses', { create: { title: STAMP, amount: 1, category: 'Other', date: new Date().toISOString(), paymentMethod: 'cash' }, update: { title: `${STAMP} 2`, amount: 2 }, updateMethod: 'PUT', getOne: false })
await crud('Ingredient', '/ingredients', { create: { name: `${STAMP} ing`, unit: 'kg', stockQuantity: 1, costPerUnit: 1 }, update: { name: `${STAMP} ing 2`, unit: 'kg' }, updateMethod: 'PUT' })
await crud('Role', '/roles', { create: { name: `${STAMP} role` }, update: { name: `${STAMP} role 2` }, getOne: false })
await crud('Menu item', '/menu-items', { create: { name: `${STAMP} item`, price: 1.25, tax: 5, categoryId: category.id, isSellable: true }, update: { price: 1.5 }, getOne: false })
await crud('Accounting: bank', '/accounting/banks', { create: { name: `${STAMP} bank` }, update: { city: 'Mogadishu' }, updateMethod: 'PUT' })
await crud('Accounting: payment term', '/accounting/configuration/payment-terms', { create: { name: `${STAMP} term` }, update: { description: 'test' }, updateMethod: 'PUT' })
await crud('Accounting: product category', '/accounting/configuration/product-categories', { create: { name: `${STAMP} pcat` }, update: { name: `${STAMP} pcat 2` }, updateMethod: 'PUT' })
await crud('Accounting: chart of account', '/accounting/chart-of-accounts', { create: { company_id: company.id, code: `Z${Date.now().toString().slice(-6)}`, name: `${STAMP} acct`, account_type_id: accountType.id }, update: { name: `${STAMP} acct 2` }, updateMethod: 'PUT' })

// Manual journal entry: create draft → update → delete (never posted).
{
  const accounts = await prisma.chart_of_accounts.findMany({ where: { company_id: company.id, is_active: true, allow_manual_entry: true }, take: 2, orderBy: { id: 'asc' } })
  const journal = await prisma.journals.findFirst({ where: { company_id: company.id, journal_type: 'general' } })
  const lines = [
    { account_id: accounts[0].id, debit: 1, credit: 0, label: STAMP },
    { account_id: accounts[1].id, debit: 0, credit: 1, label: STAMP },
  ]
  await crud('Accounting: journal (draft)', '/accounting/journal-entries', {
    create: { company_id: company.id, journal_id: journal.id, entry_date: new Date().toISOString(), reference: STAMP, items: lines },
    update: { narration: STAMP, items: lines },
    updateMethod: 'PUT',
  })
}

// Leftovers check: nothing named with the stamp should remain (soft-deleted rows aside).
const leftovers = {
  category: await prisma.category.count({ where: { name: { startsWith: STAMP } } }),
  menuitem: await prisma.menuitem.count({ where: { name: { startsWith: STAMP } } }),
  role: await prisma.role.count({ where: { name: { startsWith: STAMP } } }),
  banks: await prisma.banks.count({ where: { name: { startsWith: STAMP } } }),
  journal: await prisma.journal_entries.count({ where: { reference: STAMP } }),
}
console.log('\nLeftover test rows:', JSON.stringify(leftovers))
const failed = results.filter((r) => !r.ok)
console.log(`${results.length - failed.length}/${results.length} modules passed full CRUD`)
await prisma.$disconnect()
