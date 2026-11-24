/**
 * Calls every GET endpoint of the API as an admin and reports status, timing and
 * whether data came back. Read-only: only GET requests are sent.
 *
 *   node test/api-smoke.mjs <routes.json> [API_URL]
 *
 * routes.json is a list of { method, path } (generated from the route files).
 */
import fs from 'fs'
import prisma from '../src/config/db.js'
import generateToken from '../src/utils/generateToken.js'

const [routesFile, apiArg] = process.argv.slice(2)
const ORIGIN = (apiArg || 'http://127.0.0.1:7000').replace(/\/api\/?$/, '')
const routes = JSON.parse(fs.readFileSync(routesFile, 'utf8')).filter((r) => r.method === 'GET')

const admin = await prisma.user.findFirst({ where: { role: { name: { in: ['admin', 'Admin'] } } }, include: { role: true }, orderBy: { id: 'asc' } })
const token = generateToken(admin, '30m')
const company = await prisma.companies.findFirst({ where: { is_active: true }, orderBy: { id: 'asc' } })
const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10)
const monthStart = `${today.slice(0, 7)}-01`

// Values for path params that are not a plain `:id` of the parent list.
const first = async (model, where = {}) => (await prisma[model].findFirst({ where, select: { id: true }, orderBy: { id: 'desc' } }))?.id
const named = {
  orderId: await first('order', { payment: { isNot: null } }),
  tableId: await first('table'),
  categoryId: await first('category'),
  menuItemId: await first('menuitem'),
  userId: admin.id,
  roleId: admin.roleId,
  qrCode: (await prisma.table.findFirst({ where: { qrCode: { not: null } }, select: { qrCode: true } }).catch(() => null))?.qrCode || 'none',
  customerId: await first('customers'),
  vendorId: await first('vendors'),
  sessionId: await first('pos_session'),
}

const query = new URLSearchParams({
  company_id: String(company?.id || 1),
  start_date: monthStart, end_date: today,
  startDate: monthStart, endDate: today,
  date: today, page: '1', limit: '5',
}).toString()

async function get(path) {
  const started = Date.now()
  try {
    const res = await fetch(`${ORIGIN}${path}${path.includes('?') ? '&' : '?'}${query}`, { headers: { Authorization: `Bearer ${token}` } })
    const text = await res.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* not json */ }
    return { status: res.status, ms: Date.now() - started, json, text }
  } catch (error) {
    return { status: 0, ms: Date.now() - started, json: null, text: String(error.message) }
  }
}

function firstId(json) {
  const seen = new Set()
  const visit = (v, depth = 0) => {
    if (!v || typeof v !== 'object' || depth > 4 || seen.has(v)) return null
    seen.add(v)
    if (Array.isArray(v)) {
      for (const item of v) if (item && typeof item === 'object' && item.id != null) return item.id
      return null
    }
    for (const key of ['data', 'items', 'rows', 'results', 'list']) {
      const found = visit(v[key], depth + 1)
      if (found != null) return found
    }
    for (const val of Object.values(v)) {
      const found = visit(val, depth + 1)
      if (found != null) return found
    }
    return null
  }
  return visit(json)
}

function hasData(json) {
  if (json == null) return false
  const d = json.data !== undefined ? json.data : json
  if (Array.isArray(d)) return d.length > 0
  if (d && typeof d === 'object') return Object.keys(d).length > 0
  return d != null && d !== ''
}

const listCache = new Map()
async function resolve(path) {
  const parts = path.split('/')
  for (let i = 0; i < parts.length; i++) {
    if (!parts[i].startsWith(':')) continue
    const name = parts[i].slice(1)
    let value = named[name]
    if (name === 'id' || value == null) {
      const parent = parts.slice(0, i).join('/')
      if (!listCache.has(parent)) listCache.set(parent, firstId((await get(parent)).json))
      value = listCache.get(parent)
    }
    if (value == null) return null
    parts[i] = encodeURIComponent(value)
  }
  return parts.join('/')
}

const rows = []
for (const route of routes) {
  if (route.path.startsWith('/uploads') || route.path === '/') continue
  const path = await resolve(route.path)
  if (!path) { rows.push({ route: route.path, status: 'SKIP', note: 'no record to use for path param' }); continue }
  const r = await get(path)
  const message = r.json?.message || r.json?.error || (r.json ? '' : r.text.slice(0, 80))
  rows.push({ route: route.path, url: path, status: r.status, ms: r.ms, data: hasData(r.json), note: r.status >= 400 ? String(message).slice(0, 140) : '' })
}

const bad = rows.filter((r) => r.status === 0 || r.status >= 500)
const client = rows.filter((r) => r.status >= 400 && r.status < 500)
const slow = rows.filter((r) => r.ms > 3000)
const empty = rows.filter((r) => r.status === 200 && !r.data)
console.log(JSON.stringify({ total: rows.length, ok: rows.filter((r) => r.status === 200).length, serverErrors: bad.length, clientErrors: client.length, slow: slow.length, emptyOk: empty.length }))
fs.writeFileSync(routesFile.replace(/\.json$/, '.results.json'), JSON.stringify(rows, null, 1))
for (const r of [...bad, ...client]) console.log(`${r.status}\t${r.ms}ms\t${r.url || r.route}\t${r.note}`)
console.log('--- slow (>3s)'); for (const r of slow) console.log(`${r.ms}ms\t${r.url}`)
console.log('--- 200 but empty'); for (const r of empty) console.log(`${r.url}`)
console.log('--- skipped'); for (const r of rows.filter((x) => x.status === 'SKIP')) console.log(r.route)
await prisma.$disconnect()
