import { Prisma } from '@prisma/client'
import prisma from '../../../../config/db.js'
import { createResponseCache } from '../../../../utils/responseCache.js'
import { addDays, businessDateKey, dateFromKey, businessWindow, formatDateKey } from '../../../../utils/businessDay.js'
import { OPEN_ORDER_STATUSES, SALE_ORDER_STATUSES, isSaleOrder, saleOrderWhere, salePaymentWhere } from '../../../../utils/salesRules.js'

const reportCache = createResponseCache(90 * 1000)

/** Selling price is the 2-decimal VAT-inclusive price. Totals stay in cents so rows add up. */
function lineSalesCents(unitPrice, quantity, taxRate) {
  const qty = Number(quantity) || 0
  const netUnit = Number(unitPrice) || 0
  const rate = Math.max(0, Number(taxRate) || 0)
  const sellingCents = Math.round(netUnit * (1 + rate / 100) * 100)
  const netCents = Math.round(netUnit * 100)
  const totalCents = Math.round(sellingCents * qty)
  const netTotalCents = Math.round(netCents * qty)
  return {
    unitSelling: sellingCents / 100,
    totalCents,
    netCents: netTotalCents,
    vatCents: totalCents - netTotalCents,
  }
}

function centsToMoney(cents) {
  return Math.round(cents) / 100
}

/**
 * Rounds raw money values to cents so that the rounded values add up exactly
 * to `targetCents` (largest-remainder method). Returns an array of cents.
 */
function allocateCents(rawValues, targetCents) {
  const scaled = rawValues.map((v) => v * 100)
  const floors = scaled.map((v) => Math.floor(v + 1e-9))
  let remaining = targetCents - floors.reduce((s, v) => s + v, 0)
  const order = scaled
    .map((v, i) => ({ i, frac: v - floors[i] }))
    .sort((a, b) => b.frac - a.frac)
  const step = remaining >= 0 ? 1 : -1
  for (let k = 0; remaining !== 0 && order.length; k++) {
    const { i } = order[step > 0 ? k % order.length : order.length - 1 - (k % order.length)]
    floors[i] += step
    remaining -= step
  }
  return floors
}
const WEEKLY_TTL_MS = 2 * 60 * 1000
// Every report uses the shared sale rule: served/completed + payment paid (utils/salesRules.js).
const byBusinessDate = (dateRange) => (dateRange ? { businessDate: dateRange } : {})

function reportCacheKey(prefix, query = {}) {
  const parts = [prefix]
  for (const key of Object.keys(query).sort()) {
    if (query[key] != null && query[key] !== '') parts.push(`${key}=${query[key]}`)
  }
  return parts.join(':')
}

export const clearReportCache = () => {
  reportCache.clear()
}

async function fetchDashboardSummaryData(query) {
  const dateRange = parseDateRange(query)
  const from = dateRange?.gte || null
  const to = dateRange?.lte || null

  // One round trip instead of eight (the database is remote: every query costs ~0.2–0.3 s).
  // Sale = served/completed + paid; same numbers as the separate Prisma queries it replaces.
  const [row] = await prisma.$queryRaw`
    SELECT
      SUM(s.isSale) AS saleCount,
      SUM(CASE WHEN s.isSale = 1 THEN s.total ELSE 0 END) AS saleTotal,
      SUM(CASE WHEN s.isSale = 1 THEN s.subTotal ELSE 0 END) AS saleSubTotal,
      SUM(CASE WHEN s.isSale = 1 THEN s.taxAmount ELSE 0 END) AS saleTax,
      SUM(CASE WHEN s.isSale = 1 THEN s.discountAmount ELSE 0 END) AS saleDiscount,
      SUM(CASE WHEN s.isSale = 1 THEN s.payAmount ELSE 0 END) AS paidAmount,
      SUM(s.status IN ('unpaid','pending','paid','preparing','ready','held')) AS openCount,
      SUM(s.status = 'cancelled') AS cancelledCount,
      SUM(s.status IN ('served','completed') AND s.isSale = 0) AS unpaidServedCount,
      (SELECT COUNT(*) FROM customers) AS customerCount,
      (SELECT COUNT(*) FROM \`table\`) AS tableCount
    FROM (
      SELECT o.status, o.total, o.subTotal, o.taxAmount, o.discountAmount, p.amount AS payAmount,
             (o.status IN ('served','completed') AND COALESCE(p.status = 'paid', 0)) AS isSale
      FROM \`order\` o LEFT JOIN payment p ON p.orderId = o.id
      WHERE (${from} IS NULL OR o.businessDate >= ${from}) AND (${to} IS NULL OR o.businessDate <= ${to})
    ) s`

  const n = (v) => Number(v || 0)
  const orderStats = {
    _count: { id: n(row?.saleCount) },
    _sum: { total: n(row?.saleTotal), subTotal: n(row?.saleSubTotal), taxAmount: n(row?.saleTax), discountAmount: n(row?.saleDiscount) },
  }
  const totalCustomers = n(row?.customerCount)
  const totalTables = n(row?.tableCount)
  const paidPaymentsAgg = { _sum: { amount: n(row?.paidAmount) } }
  const paidPaymentsCount = n(row?.saleCount)
  const pendingOrdersCount = n(row?.openCount)
  const cancelledOrdersCount = n(row?.cancelledCount)
  const unpaidServedCount = n(row?.unpaidServedCount)

  const totalOrders = orderStats._count.id || 0
  const totalRevenue = Number((orderStats._sum.total || 0).toFixed(2))
  const totalVat = Number((orderStats._sum.taxAmount || 0).toFixed(2))
  const totalSubTotal = Number((orderStats._sum.subTotal || 0).toFixed(2))
  const totalDiscount = Number((orderStats._sum.discountAmount || 0).toFixed(2))

  return {
    totalOrders,
    totalCustomers,
    totalTables,
    totalPaidPayments: paidPaymentsCount,
    totalPendingPayments: pendingOrdersCount, // backward compatibility for UI
    totalPendingOrders: pendingOrdersCount,
    totalCancelledOrders: cancelledOrdersCount,
    totalUnpaidServedOrders: unpaidServedCount,
    totalPaidRevenue: Number((paidPaymentsAgg._sum.amount || 0).toFixed(2)),
    totalRevenue, // Exactly matches order total sales
    totalVat,
    totalSubTotal,
    totalDiscount,
  }
}

async function fetchWeeklyAnalyticsData() {
  const endKey = businessDateKey(new Date())
  const startKey = addDays(endKey, -6)
  const dayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  const buckets = []

  for (let i = 0; i < 7; i++) {
    const key = addDays(startKey, i)
    const [year, month, day] = key.split('-').map(Number)
    const labelDate = new Date(Date.UTC(year, month - 1, day))
    buckets.push({
      key,
      name: dayLabels[labelDate.getUTCDay()],
      revenue: 0,
      orders: 0,
    })
  }

  const orders = await prisma.order.findMany({
    where: saleOrderWhere({ businessDate: { gte: dateFromKey(startKey), lte: dateFromKey(endKey) } }),
    select: {
      total: true,
      businessDate: true,
    },
  })

  for (const order of orders) {
    const key = order.businessDate
      ? new Date(order.businessDate).toISOString().split('T')[0]
      : null
    const bucket = buckets.find((b) => b.key === key)
    if (!bucket) continue

    bucket.revenue += Number(order.total) || 0
    bucket.orders += 1
  }

  buckets.forEach((bucket) => {
    bucket.revenue = Number(bucket.revenue.toFixed(2))
    delete bucket.key
  })

  return buckets
}

async function fetchRecentOrdersForDashboard() {
  return prisma.order.findMany({
    take: 10,
    orderBy: { createdAt: 'desc' },
    include: {
      table: { select: { id: true, number: true } },
      user: {
        select: {
          id: true,
          fullName: true,
          role: { select: { id: true, name: true } },
        },
      },
      orderitem: {
        include: {
          menuitem: { select: { id: true, name: true, price: true } },
        },
      },
    },
  })
}

/**
 * All-time sales grouped by weekday (Mon..Sun) for the main dashboard, which shows
 * all data – the 7-day window above is empty whenever there were no shifts that week.
 */
async function fetchAllTimeWeekdayData() {
  const rows = await prisma.$queryRaw`
    SELECT DAYOFWEEK(o.businessDate) AS dow, COUNT(*) AS orders, SUM(o.total) AS revenue
    FROM \`order\` o JOIN payment p ON p.orderId = o.id
    WHERE o.status IN ('served','completed') AND p.status = 'paid' AND o.businessDate IS NOT NULL
    GROUP BY DAYOFWEEK(o.businessDate)`
  // MySQL DAYOFWEEK: 1 = Sunday … 7 = Saturday
  const names = { 2: 'Mon', 3: 'Tue', 4: 'Wed', 5: 'Thu', 6: 'Fri', 7: 'Sat', 1: 'Sun' }
  return [2, 3, 4, 5, 6, 7, 1].map((dow) => {
    const row = rows.find((r) => Number(r.dow) === dow)
    return {
      name: names[dow],
      revenue: Number((Number(row?.revenue) || 0).toFixed(2)),
      orders: Number(row?.orders || 0),
    }
  })
}

async function fetchDashboardInitData() {
  const [summary, weekly, recentOrders] = await Promise.all([
    fetchDashboardSummaryData({}),
    fetchAllTimeWeekdayData(),
    fetchRecentOrdersForDashboard(),
  ])
  return { summary, weekly, recentOrders }
}

export async function warmReportCaches() {
  await Promise.all([
    reportCache.get(reportCacheKey('summary', {}), () => fetchDashboardSummaryData({}), 90 * 1000),
    reportCache.get('weekly', () => fetchWeeklyAnalyticsData(), WEEKLY_TTL_MS),
    reportCache.get('dashboard-init', () => fetchDashboardInitData(), 90 * 1000),
  ]).catch(() => {})
}

function dateKeyFromQuery(value) {
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (match) return `${match[1]}-${match[2]}-${match[3]}`
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return null
  return businessDateKey(parsed)
}

const parseDateRange = (query = {}) => {
  const { startDate, endDate } = query
  if (!startDate && !endDate) return null

  const range = {}
  if (startDate) {
    const key = dateKeyFromQuery(startDate)
    if (key) range.gte = dateFromKey(key)
  }
  if (endDate) {
    const key = dateKeyFromQuery(endDate)
    if (key) range.lte = dateFromKey(key)
  }
  return Object.keys(range).length ? range : null
}

const currentBusinessDate = () => dateFromKey(businessDateKey(new Date()))

const getStartOfMonth = () => {
  const [year, month] = businessDateKey(new Date()).split('-')
  return dateFromKey(`${year}-${month}-01`)
}

const getEndOfMonth = () => {
  const [year, month] = businessDateKey(new Date()).split('-').map(Number)
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return dateFromKey(`${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`)
}

// DASHBOARD INIT — summary + weekly chart + recent orders in one round trip
export const getDashboardInit = async (req, res) => {
  try {
    const role = req.user?.role?.toLowerCase()
    if (role !== 'admin' && role !== 'manager') {
      return res.status(403).json({ success: false, message: 'Access denied' })
    }

    const data = await reportCache.get(
      'dashboard-init',
      () => fetchDashboardInitData(),
      90 * 1000
    )

    return res.status(200).json({ success: true, data })
  } catch (error) {
    console.error('Get Dashboard Init Error:', error)
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch dashboard data',
      error: error.message,
    })
  }
}

// DASHBOARD SUMMARY
export const getDashboardSummary = async (req, res) => {
  try {
    const key = reportCacheKey('summary', req.query)
    const data = await reportCache.get(key, () => fetchDashboardSummaryData(req.query), 90 * 1000)

    return res.status(200).json({
      success: true,
      data,
    })
  } catch (error) {
    console.error('Get Dashboard Summary Error:', error)
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch dashboard summary',
      error: error.message
    })
  }
}

// REVENUE REPORT
export const getRevenueReport = async (req, res) => {
  try {
    const dateRange = parseDateRange(req.query)

    const payments = await prisma.payment.findMany({
      where: salePaymentWhere(byBusinessDate(dateRange)),
      orderBy: {
        paidAt: 'desc'
      },
      include: {
        order: {
          include: {
            table: true,
            customer: true
          }
        }
      }
    })

    const totalRevenue = payments.reduce((sum, payment) => sum + payment.amount, 0)

    const revenueByMethodMap = {}

    for (const payment of payments) {
      const key = payment.method || 'unknown'

      if (!revenueByMethodMap[key]) {
        revenueByMethodMap[key] = {
          method: key,
          totalAmount: 0,
          count: 0
        }
      }

      revenueByMethodMap[key].totalAmount += payment.amount
      revenueByMethodMap[key].count += 1
    }

    return res.status(200).json({
      success: true,
      data: {
        totalRevenue,
        totalPaidTransactions: payments.length,
        revenueByMethod: Object.values(revenueByMethodMap),
        payments
      }
    })
  } catch (error) {
    console.error('Get Revenue Report Error:', error)
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch revenue report',
      error: error.message
    })
  }
}

// BEST SELLING ITEMS
export const getTopSellingItems = async (req, res) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 500)
    const dateRange = parseDateRange(req.query)
    const from = dateRange?.gte || null
    const to = dateRange?.lte || null

    // One joined aggregate (Prisma's relation filter on groupBy ran as slow subqueries).
    // Same sale rule as every report: served/completed + paid, by business date.
    const data = await reportCache.get(reportCacheKey('top-items', { limit, from: from?.toISOString(), to: to?.toISOString() }), async () => {
      const rows = await prisma.$queryRaw`
        SELECT mi.id AS menuItemId, mi.name, c.name AS category, SUM(oi.quantity) AS qty
        FROM orderitem oi
        JOIN \`order\` o ON o.id = oi.orderId
        JOIN payment p ON p.orderId = o.id
        JOIN menuitem mi ON mi.id = oi.menuItemId
        LEFT JOIN category c ON c.id = mi.categoryId
        WHERE mi.isSellable = 1
          AND o.status IN ('served','completed') AND p.status = 'paid'
          AND (${from} IS NULL OR o.businessDate >= ${from})
          AND (${to} IS NULL OR o.businessDate <= ${to})
        GROUP BY mi.id, mi.name, c.name
        ORDER BY qty DESC
        LIMIT ${limit}`
      return rows.map((row) => ({
        menuItemId: Number(row.menuItemId),
        name: row.name || 'Unknown Item',
        category: row.category || null,
        totalQuantitySold: Number(row.qty || 0),
      }))
    }, 90 * 1000)

    return res.status(200).json({ success: true, count: data.length, data })
  } catch (error) {
    console.error('Get Top Selling Items Error:', error)
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch top selling items',
      error: error.message
    })
  }
}

// TABLE PERFORMANCE REPORT
export const getTablePerformanceReport = async (req, res) => {
  try {
    const dateRange = parseDateRange(req.query)

    const groupedOrders = await prisma.order.groupBy({
      by: ['tableId'],
      _count: {
        id: true
      },
      _sum: {
        total: true
      },
      where: saleOrderWhere({ ...byBusinessDate(dateRange), tableId: { not: null } }),
      orderBy: {
        _sum: {
          total: 'desc'
        }
      }
    })

    const tableIds = groupedOrders.map(item => item.tableId)

    const tables = await prisma.table.findMany({
      where: {
        id: {
          in: tableIds
        }
      }
    })

    const result = groupedOrders.map(item => {
      const table = tables.find(t => t.id === item.tableId)

      return {
        tableId: item.tableId,
        tableNumber: table?.number || null,
        tableName: table?.name || null,
        totalOrders: item._count.id || 0,
        totalRevenue: item._sum.total || 0
      }
    })

    return res.status(200).json({
      success: true,
      count: result.length,
      data: result
    })
  } catch (error) {
    console.error('Get Table Performance Report Error:', error)
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch table performance report',
      error: error.message
    })
  }
}

// DAILY REPORT
function formatPaymentMethodLabel(method, providerName) {
  if (providerName) {
    const p = String(providerName).trim()
    if (p.toLowerCase() === 'evc' || p.toLowerCase() === 'evc_plus') return 'EVC Plus'
    if (p.toLowerCase() === 'edahab') return 'eDahab'
    if (p.toLowerCase() === 'premier' || p.toLowerCase() === 'premier_wallet') return 'Premier Wallet'
    return p
  }
  if (!method) return 'Cash'
  const m = String(method).toLowerCase()
  if (m === 'waafi' || m === 'evc_plus') return 'EVC Plus'
  if (m === 'edahab') return 'eDahab'
  if (m === 'premier_wallet') return 'Premier Wallet'
  if (m === 'card') return 'Credit / Debit Card'
  if (m === 'cash') return 'Cash'
  return m.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
}

/**
 * Orders for the daily report in the same shape the old Prisma `include` returned
 * (table, customer, user, payment, orderitem → menuitem → category), but loaded with
 * two parallel joined queries instead of one round trip per relation (~7 × 0.3 s).
 * Either the orders of one shift (sessionId) or of one business day.
 */
async function loadDailyOrders({ sessionId, day, window, userId }) {
  const scope = sessionId
    ? Prisma.sql`o.sessionId = ${sessionId}`
    : Prisma.sql`(o.businessDate = ${day} OR (o.createdAt >= ${window.gte} AND o.createdAt <= ${window.lte}))`
  const mine = userId ? Prisma.sql`AND o.userId = ${userId}` : Prisma.empty

  const [rows, items] = await Promise.all([
    prisma.$queryRaw`
      SELECT o.id, o.orderNumber, o.createdAt, o.status, o.orderType, o.customerName, o.customerPhone,
             o.subTotal, o.taxAmount, o.discountAmount, o.total, o.accountingStatus,
             t.number AS tableNumber, c.name AS customerFullName, c.phone AS customerPhoneNo,
             u.id AS userId, u.fullName AS userFullName, u.username AS userUsername,
             p.id AS paymentId, p.method AS payMethod, p.providerName AS payProvider, p.status AS payStatus, p.amount AS payAmount
      FROM \`order\` o
      LEFT JOIN \`table\` t ON t.id = o.tableId
      LEFT JOIN customers c ON c.id = o.customerId
      LEFT JOIN \`user\` u ON u.id = o.userId
      LEFT JOIN payment p ON p.orderId = o.id
      WHERE ${scope} ${mine}
      ORDER BY o.createdAt DESC`,
    prisma.$queryRaw`
      SELECT oi.orderId, oi.menuItemId, oi.quantity, oi.unitPrice, mi.name AS itemName, mi.imageUrl AS itemImage, cat.name AS categoryName
      FROM orderitem oi
      JOIN \`order\` o ON o.id = oi.orderId
      LEFT JOIN menuitem mi ON mi.id = oi.menuItemId
      LEFT JOIN category cat ON cat.id = mi.categoryId
      WHERE ${scope} ${mine}`,
  ])

  const itemsByOrder = new Map()
  for (const it of items) {
    const list = itemsByOrder.get(it.orderId) || []
    list.push({
      menuItemId: it.menuItemId,
      quantity: Number(it.quantity),
      unitPrice: Number(it.unitPrice),
      menuitem: it.itemName != null
        ? { name: it.itemName, imageUrl: it.itemImage ?? null, category: it.categoryName != null ? { name: it.categoryName } : null }
        : null,
    })
    itemsByOrder.set(it.orderId, list)
  }

  return rows.map((r) => ({
    id: r.id,
    orderNumber: r.orderNumber,
    createdAt: r.createdAt,
    status: r.status,
    orderType: r.orderType,
    customerName: r.customerName,
    customerPhone: r.customerPhone,
    subTotal: Number(r.subTotal),
    taxAmount: Number(r.taxAmount),
    discountAmount: Number(r.discountAmount),
    total: Number(r.total),
    accountingStatus: r.accountingStatus,
    table: r.tableNumber != null ? { number: r.tableNumber } : null,
    customer: r.customerFullName != null ? { fullName: r.customerFullName, phone: r.customerPhoneNo } : null,
    user: r.userId != null ? { id: r.userId, fullName: r.userFullName, username: r.userUsername } : null,
    payment: r.paymentId != null
      ? { method: r.payMethod, providerName: r.payProvider, status: r.payStatus, amount: Number(r.payAmount) }
      : null,
    orderitem: itemsByOrder.get(r.id) || [],
  }))
}

// DAILY REPORT (TODAY'S REPORT - Comprehensive Sales & Wixii la gatay)
export const getDailyReport = async (req, res) => {
  try {
    const sessionId = req.query.sessionId ? Number(req.query.sessionId) : null
    const queryDate = req.query.date ? String(req.query.date).trim() : null
    const day = queryDate && /^\d{4}-\d{2}-\d{2}$/.test(queryDate)
      ? dateFromKey(queryDate)
      : currentBusinessDate()
    const targetDateKey = (queryDate && /^\d{4}-\d{2}-\d{2}$/.test(queryDate))
      ? queryDate
      : (formatDateKey(day) || businessDateKey(new Date()))

    // If filtering by session, look up the session to use its time window
    let sessionInfo = null
    if (sessionId) {
      sessionInfo = await prisma.pos_session.findUnique({ where: { id: sessionId } })
    }

    // POS cashiers (or any caller asking ?mine=true) only see the orders they took.
    const dailyRole = String(req.user?.role || '').toLowerCase()
    const onlyUserId = req.user?.id && (req.query.mine === 'true' || ['pos', 'cashier'].includes(dailyRole))
      ? req.user.id
      : null

    const orders = await loadDailyOrders({
      sessionId: sessionId && sessionInfo ? sessionId : null,
      day,
      window: businessWindow(targetDateKey, targetDateKey),
      userId: onlyUserId,
    })

    // Sale = served/completed + paid. Served-but-unpaid orders are listed separately, never counted as revenue.
    const completedOrders = orders.filter(isSaleOrder)
    const unpaidServedOrders = orders.filter(o => SALE_ORDER_STATUSES.includes(o.status) && !isSaleOrder(o))
    const cancelledOrders = orders.filter(o => o.status === 'cancelled')
    const pendingOrders = orders.filter(o => OPEN_ORDER_STATUSES.includes(o.status))

    const totalOrders = orders.length
    const totalCompleted = completedOrders.length
    const totalCancelled = cancelledOrders.length
    const totalPending = pendingOrders.length

    const totalRevenue = completedOrders.reduce((sum, o) => sum + (Number(o.total) || 0), 0)
    const totalSubTotal = completedOrders.reduce((sum, o) => sum + (Number(o.subTotal) || 0), 0)
    const totalTax = completedOrders.reduce((sum, o) => sum + (Number(o.taxAmount) || 0), 0)
    const totalDiscount = completedOrders.reduce((sum, o) => sum + (Number(o.discountAmount) || 0), 0)
    const averageOrderValue = totalCompleted > 0 ? (totalRevenue / totalCompleted) : 0

    // Wixii la gatay (All items sold today)
    const itemsMap = new Map()
    const categoryMap = new Map()
    let totalItemsSold = 0

    for (const order of completedOrders) {
      for (const item of (order.orderitem || [])) {
        const qty = Number(item.quantity) || 0
        const price = Number(item.unitPrice) || 0
        const itemRev = qty * price
        totalItemsSold += qty

        const mId = item.menuItemId
        const mName = item.menuitem?.name || `Item #${mId}`
        const catName = item.menuitem?.category?.name || 'Uncategorized'
        const imgUrl = item.menuitem?.imageUrl || null

        // By item
        if (!itemsMap.has(mId)) {
          itemsMap.set(mId, {
            menuItemId: mId,
            name: mName,
            categoryName: catName,
            unitPrice: price,
            quantity: 0,
            revenue: 0,
            imageUrl: imgUrl
          })
        }
        const existingItem = itemsMap.get(mId)
        existingItem.quantity += qty
        existingItem.revenue += itemRev

        // By category
        if (!categoryMap.has(catName)) {
          categoryMap.set(catName, {
            categoryName: catName,
            itemsSold: 0,
            revenue: 0
          })
        }
        const existingCat = categoryMap.get(catName)
        existingCat.itemsSold += qty
        existingCat.revenue += itemRev
      }
    }

    const itemsSold = Array.from(itemsMap.values()).sort((a, b) => b.quantity - a.quantity)
    const categoryBreakdown = Array.from(categoryMap.values()).map(cat => ({
      ...cat,
      percentage: totalRevenue > 0 ? Number(((cat.revenue / totalRevenue) * 100).toFixed(1)) : 0
    })).sort((a, b) => b.revenue - a.revenue)

    // Payment methods breakdown
    const paymentMap = new Map()
    for (const order of completedOrders) {
      const p = order.payment
      const method = p?.method || 'cash'
      const provider = p?.providerName || method
      const key = `${method}_${provider}`
      if (!paymentMap.has(key)) {
        paymentMap.set(key, {
          method,
          providerName: p?.providerName || null,
          label: formatPaymentMethodLabel(method, p?.providerName),
          count: 0,
          amount: 0
        })
      }
      const existingP = paymentMap.get(key)
      existingP.count += 1
      existingP.amount += Number(order.total) || 0
    }
    const paymentMethods = Array.from(paymentMap.values()).sort((a, b) => b.amount - a.amount)

    // Order types breakdown (dine-in, takeaway, delivery)
    const orderTypesMap = new Map()
    for (const order of completedOrders) {
      const type = order.orderType || 'dine-in'
      if (!orderTypesMap.has(type)) {
        orderTypesMap.set(type, {
          type,
          label: type.charAt(0).toUpperCase() + type.slice(1).replace('-', ' '),
          count: 0,
          amount: 0
        })
      }
      const existingT = orderTypesMap.get(type)
      existingT.count += 1
      existingT.amount += Number(order.total) || 0
    }
    const orderTypes = Array.from(orderTypesMap.values()).sort((a, b) => b.amount - a.amount)

    // Hourly breakdown (06:00 to 23:00)
    const hoursMap = new Map()
    for (let h = 6; h <= 23; h++) {
      const hh = String(h).padStart(2, '0') + ':00'
      hoursMap.set(hh, { hour: hh, orders: 0, revenue: 0 })
    }
    for (const order of completedOrders) {
      const createdAt = new Date(order.createdAt)
      const eatHour = (createdAt.getUTCHours() + 3) % 24
      const hh = String(eatHour).padStart(2, '0') + ':00'
      if (hoursMap.has(hh)) {
        const item = hoursMap.get(hh)
        item.orders += 1
        item.revenue += Number(order.total) || 0
      }
    }
    const hourlyBreakdown = Array.from(hoursMap.values())

    // Orders list
    const ordersList = orders.map(o => ({
      id: o.id,
      orderNumber: o.orderNumber || `#${o.id}`,
      createdAt: o.createdAt,
      time: new Date(o.createdAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Mogadishu' }),
      status: o.status,
      orderType: o.orderType || 'dine-in',
      customerName: o.customerName || o.customer?.fullName || 'Walk-in Customer',
      customerPhone: o.customerPhone || o.customer?.phone || null,
      tableNumber: o.table?.number || null,
      serverName: o.user?.fullName || o.user?.username || null,
      subTotal: o.subTotal,
      taxAmount: o.taxAmount,
      discountAmount: o.discountAmount,
      total: o.total,
      paymentMethod: o.payment?.method || null,
      paymentStatus: o.payment?.status || 'unpaid',
      isSale: isSaleOrder(o),
      accountingStatus: o.accountingStatus,
      paymentProvider: o.payment?.providerName || null,
      itemCount: (o.orderitem || []).reduce((acc, it) => acc + (Number(it.quantity) || 0), 0),
      itemsSummary: (o.orderitem || []).map(it => `${it.quantity}x ${it.menuitem?.name || 'Item'}`).join(', ')
    }))

    return res.status(200).json({
      success: true,
      data: {
        reportType: 'daily',
        date: targetDateKey,
        sessionId: sessionId || null,
        session: sessionInfo ? {
          id: sessionInfo.id,
          sessionDate: sessionInfo.sessionDate,
          startTime: sessionInfo.startTime,
          endTime: sessionInfo.endTime,
          status: sessionInfo.status,
        } : null,
        summary: {
          totalOrders,
          completedOrders: totalCompleted,
          cancelledOrders: totalCancelled,
          pendingOrders: totalPending,
          unpaidServedOrders: unpaidServedOrders.length,
          unpaidServedAmount: Number(unpaidServedOrders.reduce((sum, o) => sum + (Number(o.total) || 0), 0).toFixed(2)),
          totalRevenue: Number(totalRevenue.toFixed(2)),
          totalSubTotal: Number(totalSubTotal.toFixed(2)),
          totalTax: Number(totalTax.toFixed(2)),
          totalDiscount: Number(totalDiscount.toFixed(2)),
          averageOrderValue: Number(averageOrderValue.toFixed(2)),
          totalItemsSold
        },
        itemsSold,
        categoryBreakdown,
        paymentMethods,
        orderTypes,
        hourlyBreakdown,
        orders: ordersList
      }
    })
  } catch (error) {
    console.error('Get Daily Report Error:', error)
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch daily report',
      error: error.message
    })
  }
}

// SESSIONS LIST — used by frontend filter dropdowns
export const getSessionsList = async (req, res) => {
  try {
    const sessions = await prisma.pos_session.findMany({
      orderBy: { startTime: 'desc' },
      take: 200,
      select: {
        id: true,
        sessionDate: true,
        startTime: true,
        endTime: true,
        status: true,
        openedBy: { select: { fullName: true, username: true } },
      },
    })
    return res.status(200).json({ success: true, data: sessions })
  } catch (error) {
    console.error('getSessionsList Error:', error)
    return res.status(500).json({ success: false, message: error.message })
  }
}

// MONTHLY REPORT
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const money2 = (v) => Math.round((Number(v) || 0) * 100) / 100

/**
 * GET /api/reports/monthly?year=2026&month=11
 * Year overview (one row per month: sales, VAT, discount, net, orders, cancelled,
 * plus accounting income/expenses/net profit) and a full breakdown of one month
 * (by day, payment method, order type, category, top items, staff).
 * Same sale rule as every other report: served/completed + paid, by business date.
 * Everything is aggregated in SQL so it stays fast as orders grow.
 */
export const getMonthlyReport = async (req, res) => {
  try {
    const todayKey = businessDateKey(new Date())
    const year = /^\d{4}$/.test(String(req.query.year || '')) ? Number(req.query.year) : Number(todayKey.slice(0, 4))
    const requestedMonth = Number(req.query.month)
    const month = requestedMonth >= 1 && requestedMonth <= 12
      ? requestedMonth
      : (year === Number(todayKey.slice(0, 4)) ? Number(todayKey.slice(5, 7)) : 12)

    const cacheKey = `monthly:${year}:${month}`
    const data = await reportCache.get(cacheKey, async () => {
      const yearStart = new Date(Date.UTC(year, 0, 1))
      const yearEnd = new Date(Date.UTC(year + 1, 0, 1))
      const monthStart = new Date(Date.UTC(year, month - 1, 1))
      const monthEnd = new Date(Date.UTC(year, month, 1))

      const [salesByMonth, cancelledByMonth, accountingByMonth, byDay, byPayment, byType, byCategory, topItems, byStaff] = await Promise.all([
        prisma.$queryRaw`
          SELECT MONTH(o.businessDate) AS m, COUNT(*) AS orders, SUM(o.total) AS gross, SUM(o.taxAmount) AS vat,
                 SUM(o.discountAmount) AS discount
          FROM \`order\` o JOIN payment p ON p.orderId = o.id
          WHERE o.status IN ('served','completed') AND p.status = 'paid'
            AND o.businessDate >= ${yearStart} AND o.businessDate < ${yearEnd}
          GROUP BY MONTH(o.businessDate)`,
        prisma.$queryRaw`
          SELECT MONTH(o.businessDate) AS m, COUNT(*) AS n, SUM(o.total) AS amount
          FROM \`order\` o
          WHERE o.status = 'cancelled' AND o.businessDate >= ${yearStart} AND o.businessDate < ${yearEnd}
          GROUP BY MONTH(o.businessDate)`,
        prisma.$queryRaw`
          SELECT MONTH(e.entry_date) AS m, at.internal_group AS grp,
                 SUM(CASE WHEN at.normal_balance = 'credit' THEN i.credit - i.debit ELSE i.debit - i.credit END) AS amount
          FROM journal_items i
          JOIN journal_entries e ON e.id = i.entry_id AND e.state = 'posted'
          JOIN chart_of_accounts c ON c.id = i.account_id
          JOIN account_types at ON at.id = c.account_type_id
          WHERE at.internal_group IN ('income','expense') AND e.entry_date >= ${yearStart} AND e.entry_date < ${yearEnd}
          GROUP BY MONTH(e.entry_date), at.internal_group`,
        prisma.$queryRaw`
          SELECT DATE_FORMAT(o.businessDate, '%Y-%m-%d') AS d, COUNT(*) AS orders, SUM(o.total) AS gross, SUM(o.taxAmount) AS vat
          FROM \`order\` o JOIN payment p ON p.orderId = o.id
          WHERE o.status IN ('served','completed') AND p.status = 'paid'
            AND o.businessDate >= ${monthStart} AND o.businessDate < ${monthEnd}
          GROUP BY d ORDER BY d`,
        prisma.$queryRaw`
          SELECT COALESCE(NULLIF(p.providerName, ''), p.method, 'cash') AS label, COUNT(*) AS orders, SUM(o.total) AS amount
          FROM \`order\` o JOIN payment p ON p.orderId = o.id
          WHERE o.status IN ('served','completed') AND p.status = 'paid'
            AND o.businessDate >= ${monthStart} AND o.businessDate < ${monthEnd}
          GROUP BY label ORDER BY amount DESC`,
        prisma.$queryRaw`
          SELECT COALESCE(o.orderType, 'dine-in') AS type, COUNT(*) AS orders, SUM(o.total) AS amount
          FROM \`order\` o JOIN payment p ON p.orderId = o.id
          WHERE o.status IN ('served','completed') AND p.status = 'paid'
            AND o.businessDate >= ${monthStart} AND o.businessDate < ${monthEnd}
          GROUP BY type ORDER BY amount DESC`,
        prisma.$queryRaw`
          SELECT COALESCE(c.name, 'Uncategorized') AS name, SUM(oi.quantity) AS qty, SUM(oi.quantity * oi.unitPrice) AS amount
          FROM orderitem oi
          JOIN \`order\` o ON o.id = oi.orderId JOIN payment p ON p.orderId = o.id
          JOIN menuitem mi ON mi.id = oi.menuItemId LEFT JOIN category c ON c.id = mi.categoryId
          WHERE o.status IN ('served','completed') AND p.status = 'paid'
            AND o.businessDate >= ${monthStart} AND o.businessDate < ${monthEnd}
          GROUP BY name ORDER BY amount DESC`,
        prisma.$queryRaw`
          SELECT mi.id, mi.name, COALESCE(c.name, 'Uncategorized') AS category, SUM(oi.quantity) AS qty,
                 SUM(oi.quantity * oi.unitPrice) AS amount
          FROM orderitem oi
          JOIN \`order\` o ON o.id = oi.orderId JOIN payment p ON p.orderId = o.id
          JOIN menuitem mi ON mi.id = oi.menuItemId LEFT JOIN category c ON c.id = mi.categoryId
          WHERE o.status IN ('served','completed') AND p.status = 'paid'
            AND o.businessDate >= ${monthStart} AND o.businessDate < ${monthEnd}
          GROUP BY mi.id, mi.name, category ORDER BY qty DESC LIMIT 10`,
        prisma.$queryRaw`
          SELECT COALESCE(u.fullName, u.username, 'QR / no user') AS name, COUNT(*) AS orders, SUM(o.total) AS amount
          FROM \`order\` o JOIN payment p ON p.orderId = o.id LEFT JOIN \`user\` u ON u.id = o.userId
          WHERE o.status IN ('served','completed') AND p.status = 'paid'
            AND o.businessDate >= ${monthStart} AND o.businessDate < ${monthEnd}
          GROUP BY name ORDER BY amount DESC`,
      ])

      const months = MONTH_NAMES.map((label, index) => {
        const m = index + 1
        const sale = salesByMonth.find((r) => Number(r.m) === m) || {}
        const cancelled = cancelledByMonth.find((r) => Number(r.m) === m) || {}
        const income = accountingByMonth.find((r) => Number(r.m) === m && r.grp === 'income')
        const expense = accountingByMonth.find((r) => Number(r.m) === m && r.grp === 'expense')
        const orders = Number(sale.orders || 0)
        const gross = money2(sale.gross)
        const vat = money2(sale.vat)
        return {
          month: m,
          label,
          orders,
          grossSales: gross,
          vat,
          discount: money2(sale.discount),
          netSales: money2(gross - vat),
          averageOrder: orders ? money2(gross / orders) : 0,
          cancelledOrders: Number(cancelled.n || 0),
          cancelledAmount: money2(cancelled.amount),
          accountingIncome: money2(income?.amount),
          accountingExpenses: money2(expense?.amount),
          netProfit: money2(Number(income?.amount || 0) - Number(expense?.amount || 0)),
        }
      })

      const sum = (key) => money2(months.reduce((t, row) => t + row[key], 0))
      const totalOrders = months.reduce((t, row) => t + row.orders, 0)
      const yearTotals = {
        orders: totalOrders,
        grossSales: sum('grossSales'),
        vat: sum('vat'),
        discount: sum('discount'),
        netSales: sum('netSales'),
        averageOrder: totalOrders ? money2(sum('grossSales') / totalOrders) : 0,
        cancelledOrders: months.reduce((t, row) => t + row.cancelledOrders, 0),
        accountingIncome: sum('accountingIncome'),
        accountingExpenses: sum('accountingExpenses'),
        netProfit: sum('netProfit'),
      }

      const selected = months[month - 1]
      const prev = month > 1 ? months[month - 2] : null
      const growth = prev && prev.grossSales > 0
        ? money2(((selected.grossSales - prev.grossSales) / prev.grossSales) * 100)
        : null
      const share = (amount) => (selected.grossSales > 0 ? money2((amount / selected.grossSales) * 100) : 0)
      const num = (rows, extra = (r) => ({})) => rows.map((r) => ({
        ...extra(r),
        orders: r.orders !== undefined ? Number(r.orders) : undefined,
        amount: money2(r.amount),
      }))

      return {
        reportType: 'monthly',
        year,
        month,
        monthLabel: `${MONTH_NAMES[month - 1]} ${year}`,
        months,
        yearTotals,
        summary: { ...selected, growthVsPreviousMonth: growth },
        days: byDay.map((r) => ({ date: r.d, orders: Number(r.orders), grossSales: money2(r.gross), vat: money2(r.vat) })),
        paymentMethods: num(byPayment, (r) => ({ label: String(r.label) })).map((r) => ({ ...r, share: share(r.amount) })),
        orderTypes: num(byType, (r) => ({ type: String(r.type) })).map((r) => ({ ...r, share: share(r.amount) })),
        categories: byCategory.map((r) => ({ name: r.name, quantity: Number(r.qty), amount: money2(r.amount) })),
        topItems: topItems.map((r) => ({ id: Number(r.id), name: r.name, category: r.category, quantity: Number(r.qty), amount: money2(r.amount) })),
        staff: num(byStaff, (r) => ({ name: String(r.name) })),
      }
    }, 90 * 1000)

    return res.status(200).json({ success: true, data })
  } catch (error) {
    console.error('Get Monthly Report Error:', error)
    return res.status(500).json({ success: false, message: 'Failed to fetch monthly report', error: error.message })
  }
}

// STAFF PERFORMANCE REPORT
export const getStaffPerformanceReport = async (req, res) => {
  try {
    const grouped = await prisma.auditlog.groupBy({
      by: ['userId', 'action'],
      where: { userId: { not: null } },
      _count: { _all: true },
    })
    const users = await prisma.user.findMany({
      where: { id: { in: [...new Set(grouped.map((g) => g.userId))] } },
      select: { id: true, fullName: true, email: true, role: { select: { name: true } } },
    })
    const userById = new Map(users.map((u) => [u.id, u]))

    const performanceMap = {}
    for (const row of grouped) {
      const user = userById.get(row.userId)
      if (!user) continue
      if (!performanceMap[user.id]) {
        performanceMap[user.id] = {
          userId: user.id,
          fullName: user.fullName,
          email: user.email,
          role: user.role?.name || null,
          totalActions: 0,
          actions: {},
        }
      }
      performanceMap[user.id].totalActions += row._count._all
      performanceMap[user.id].actions[row.action] = row._count._all
    }

    const data = Object.values(performanceMap).sort((a, b) => b.totalActions - a.totalActions)
    return res.status(200).json({ success: true, count: data.length, data })
  } catch (error) {
    console.error('Get Staff Performance Report Error:', error)
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch staff performance report',
      error: error.message
    })
  }
}

// FINANCE REPORT (Detailed)
/**
 * Sale payments with their order's sellable lines, in the shape the finance report
 * used to get from a nested Prisma include – but as two parallel joined queries
 * (the nested include took over a minute for "all time" on the remote database).
 */
async function loadFinancePayments(dateRange) {
  const from = dateRange?.gte || null
  const to = dateRange?.lte || null
  const [rows, lines] = await Promise.all([
    prisma.$queryRaw`
      SELECT p.orderId, p.amount, p.method, p.providerName, p.paidAt, o.source, o.taxAmount
      FROM payment p JOIN \`order\` o ON o.id = p.orderId
      WHERE p.status = 'paid' AND o.status IN ('served','completed')
        AND (${from} IS NULL OR o.businessDate >= ${from}) AND (${to} IS NULL OR o.businessDate <= ${to})
      ORDER BY p.id`,
    prisma.$queryRaw`
      SELECT oi.id, oi.orderId, oi.quantity, oi.unitPrice, oi.tax, mi.id AS menuItemId, mi.name, mi.costPrice
      FROM orderitem oi
      JOIN \`order\` o ON o.id = oi.orderId
      JOIN payment p ON p.orderId = o.id
      JOIN menuitem mi ON mi.id = oi.menuItemId
      WHERE mi.isSellable = 1 AND p.status = 'paid' AND o.status IN ('served','completed')
        AND (${from} IS NULL OR o.businessDate >= ${from}) AND (${to} IS NULL OR o.businessDate <= ${to})
      ORDER BY oi.id`,
  ])
  const linesByOrder = new Map()
  for (const l of lines) {
    const list = linesByOrder.get(l.orderId) || []
    list.push({
      id: l.id,
      quantity: Number(l.quantity),
      unitPrice: Number(l.unitPrice),
      tax: Number(l.tax),
      menuitem: { id: l.menuItemId, name: l.name, costPrice: l.costPrice == null ? null : Number(l.costPrice) },
    })
    linesByOrder.set(l.orderId, list)
  }
  return rows.map((r) => ({
    orderId: r.orderId,
    amount: Number(r.amount),
    method: r.method,
    providerName: r.providerName,
    paidAt: r.paidAt,
    order: { source: r.source, taxAmount: Number(r.taxAmount), orderitem: linesByOrder.get(r.orderId) || [] },
  }))
}

export const getFinanceReport = async (req, res) => {
  try {
    const dateRange = parseDateRange(req.query)

    const payments = await loadFinancePayments(dateRange)

    let totalRevenue = 0
    let totalCost = 0
    let totalVat = 0
    let transactionCount = payments.length
    
    const itemsList = []
    const breakdownByMethod = {}
    const breakdownBySource = {}

    payments.forEach(p => {
      const amount = Number(p.amount) || 0
      totalRevenue += amount
      
      // By Method
      const method = p.method || 'Unknown'
      if (!breakdownByMethod[method]) breakdownByMethod[method] = 0
      breakdownByMethod[method] += amount

      // By Source (from Order)
      const source = p.order?.source || 'pos'
      if (!breakdownBySource[source]) breakdownBySource[source] = 0
      breakdownBySource[source] += amount

      let orderVat = Number(p.order?.taxAmount) || 0
      let calculatedItemsVat = 0

      // Items calculation
      if (p.order && p.order.orderitem) {
        p.order.orderitem.forEach(item => {
          const qty = Number(item.quantity) || 0
          const sale = lineSalesCents(item.unitPrice, qty, item.tax)
          const cost = (Number(item.menuitem?.costPrice) || 0) * qty
          const itemVat = centsToMoney(sale.vatCents)
          const selling = centsToMoney(sale.totalCents)
          const itemNet = centsToMoney(sale.netCents)

          calculatedItemsVat += itemVat
          totalCost += cost

          const profit = itemNet - cost

          itemsList.push({
            id: item.id,
            orderId: p.orderId,
            name: item.menuitem?.name || 'Unknown',
            quantity: item.quantity,
            costPrice: item.menuitem?.costPrice || 0,
            sellingPrice: sale.unitSelling,
            totalCost: Number(cost.toFixed(2)),
            totalSelling: selling,
            vat: itemVat,
            profit: Number(profit.toFixed(2)),
            date: p.paidAt,
            paymentMethod: p.method || 'unknown',
            providerName: p.providerName || null,
          })
        })
      }

      if (orderVat === 0 && calculatedItemsVat > 0) {
        orderVat = calculatedItemsVat
      }

      totalVat += orderVat
    })

    totalRevenue = Number(totalRevenue.toFixed(2))
    totalCost = Number(totalCost.toFixed(2))
    totalVat = Number(totalVat.toFixed(2))
    const netRevenue = Number(Math.max(0, totalRevenue - totalVat).toFixed(2))
    const netProfit = Number((totalRevenue - totalVat - totalCost).toFixed(2))
    const averageTransaction = transactionCount > 0 ? Number((totalRevenue / transactionCount).toFixed(2)) : 0

    return res.status(200).json({
      success: true,
      data: {
        totalRevenue,
        totalVat,
        netRevenue,
        totalCost,
        netProfit,
        averageTransaction,
        transactionCount,
        breakdownByMethod,
        breakdownBySource,
        items: itemsList.sort((a, b) => new Date(b.date) - new Date(a.date))
      }
    })
  } catch (error) {
    console.error('Finance Report Error:', error)
    res.status(500).json({ success: false, message: error.message })
  }
}

// WEEKLY REVENUE CHART (last 7 days)
export const getWeeklyAnalytics = async (req, res) => {
  try {
    const data = await reportCache.get('weekly', () => fetchWeeklyAnalyticsData(), WEEKLY_TTL_MS)

    return res.status(200).json({
      success: true,
      data,
    })
  } catch (error) {
    console.error('Weekly Analytics Error:', error)
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch weekly analytics',
      error: error.message,
    })
  }
}

// ORDERS REPORT (Detailed with Category & Item Sales)
/**
 * Sale orders (+ lines, table, customer), sale totals and the cancelled count for the
 * Orders & Sales report – the same data the nested Prisma include returned, loaded with
 * parallel joined queries (the include took over a minute for "all time").
 */
async function loadOrdersReportData({ sessionId, dateRange }) {
  const from = dateRange?.gte || null
  const to = dateRange?.lte || null
  const scope = sessionId
    ? Prisma.sql`o.sessionId = ${sessionId}`
    : Prisma.sql`(${from} IS NULL OR o.businessDate >= ${from}) AND (${to} IS NULL OR o.businessDate <= ${to})`
  const isSale = Prisma.sql`o.status IN ('served','completed') AND p.status = 'paid'`

  const [rows, lines, [cancelled]] = await Promise.all([
    prisma.$queryRaw`
      SELECT o.id, o.orderNumber, o.customerName, o.customerPhone, o.source, o.orderType, o.status,
             o.total, o.taxAmount, o.subTotal, o.discountAmount, o.createdAt, o.tableId,
             t.number AS tableNumber, c.name AS custName, c.phone AS custPhone
      FROM \`order\` o
      JOIN payment p ON p.orderId = o.id
      LEFT JOIN \`table\` t ON t.id = o.tableId
      LEFT JOIN customers c ON c.id = o.customerId
      WHERE ${isSale} AND ${scope}
      ORDER BY o.createdAt DESC`,
    prisma.$queryRaw`
      SELECT oi.orderId, oi.quantity, oi.unitPrice, oi.tax, mi.name AS itemName, cat.name AS categoryName
      FROM orderitem oi
      JOIN \`order\` o ON o.id = oi.orderId
      JOIN payment p ON p.orderId = o.id
      LEFT JOIN menuitem mi ON mi.id = oi.menuItemId
      LEFT JOIN category cat ON cat.id = mi.categoryId
      WHERE ${isSale} AND ${scope}
      ORDER BY oi.id`,
    prisma.$queryRaw`SELECT COUNT(*) AS n FROM \`order\` o WHERE o.status = 'cancelled' AND ${scope}`,
  ])

  const linesByOrder = new Map()
  for (const l of lines) {
    const list = linesByOrder.get(l.orderId) || []
    list.push({
      quantity: Number(l.quantity),
      unitPrice: Number(l.unitPrice),
      tax: Number(l.tax),
      menuitem: l.itemName != null
        ? { name: l.itemName, category: l.categoryName != null ? { name: l.categoryName } : null }
        : null,
    })
    linesByOrder.set(l.orderId, list)
  }

  const orders = rows.map((r) => ({
    id: r.id,
    orderNumber: r.orderNumber,
    customerName: r.customerName,
    customerPhone: r.customerPhone,
    customer: r.custName != null || r.custPhone != null ? { name: r.custName, phone: r.custPhone } : null,
    source: r.source,
    orderType: r.orderType,
    status: r.status,
    total: Number(r.total),
    taxAmount: Number(r.taxAmount),
    subTotal: Number(r.subTotal),
    discountAmount: Number(r.discountAmount),
    createdAt: r.createdAt,
    tableId: r.tableId,
    table: r.tableNumber != null ? { number: r.tableNumber } : null,
    orderitem: linesByOrder.get(r.id) || [],
  }))

  const sum = (key) => orders.reduce((t, o) => t + (Number(o[key]) || 0), 0)
  const stats = {
    _count: { id: orders.length },
    _sum: { total: sum('total'), subTotal: sum('subTotal'), taxAmount: sum('taxAmount'), discountAmount: sum('discountAmount') },
  }
  return { orders, stats, cancelledCount: Number(cancelled?.n || 0) }
}

export const getOrdersReport = async (req, res) => {
  try {
    const sessionId = req.query.sessionId ? Number(req.query.sessionId) : null
    const dateRange = parseDateRange(req.query)

    // sessionId takes priority over the date range
    const { orders, stats, cancelledCount } = await loadOrdersReportData({ sessionId, dateRange })

    const breakdownByType = {}
    const breakdownBySource = {}
    const categoryMap = {}
    let totalItemsSold = 0

    const getItemBucket = (catName, itemName, unitSelling) => {
      if (!categoryMap[catName]) {
        categoryMap[catName] = { categoryName: catName, itemsMap: {} }
      }
      if (!categoryMap[catName].itemsMap[itemName]) {
        categoryMap[catName].itemsMap[itemName] = {
          name: itemName,
          quantity: 0,
          rawTotal: 0,
          rawVat: 0,
          unitPrice: unitSelling,
        }
      }
      return categoryMap[catName].itemsMap[itemName]
    }

    // The table must add up to exactly what the order records say (the summary
    // boxes): each order's stored total (after discount) and taxAmount are
    // shared across its lines in proportion to each line's value.
    orders.forEach((o) => {
      breakdownByType[o.orderType] = (breakdownByType[o.orderType] || 0) + 1
      breakdownBySource[o.source] = (breakdownBySource[o.source] || 0) + 1

      const orderTotal = Number(o.total) || 0
      const orderVat = Number(o.taxAmount) || 0
      const lines = (o.orderitem || []).map((item) => {
        const qty = Number(item.quantity) || 0
        const netUnit = Number(item.unitPrice) || 0
        const rate = Math.max(0, Number(item.tax) || 0)
        return {
          item,
          qty,
          gross: netUnit * (1 + rate / 100) * qty,
          vat: netUnit * (rate / 100) * qty,
          unitSelling: lineSalesCents(netUnit, 1, rate).unitSelling,
        }
      })

      if (lines.length === 0) {
        if (orderTotal !== 0 || orderVat !== 0) {
          const bucket = getItemBucket('Uncategorized', 'Unknown Item', 0)
          bucket.rawTotal += orderTotal
          bucket.rawVat += orderVat
        }
        return
      }

      const grossSum = lines.reduce((s, l) => s + l.gross, 0)
      const vatSum = lines.reduce((s, l) => s + l.vat, 0)
      const qtySum = lines.reduce((s, l) => s + l.qty, 0)
      const shareOf = (l, key, sum) =>
        sum > 0 ? l[key] / sum : (qtySum > 0 ? l.qty / qtySum : 1 / lines.length)

      lines.forEach((l) => {
        const catName = l.item.menuitem?.category?.name || 'Uncategorized'
        const itemName = l.item.menuitem?.name || 'Unknown Item'
        const bucket = getItemBucket(catName, itemName, l.unitSelling)
        bucket.quantity += l.qty
        bucket.rawTotal += orderTotal * shareOf(l, 'gross', grossSum)
        bucket.rawVat += orderVat * shareOf(l, 'vat', vatSum > 0 ? vatSum : grossSum)
        totalItemsSold += l.qty
      })
    })

    // Round every item to cents so the grand total equals the order sums exactly.
    const allBuckets = Object.values(categoryMap).flatMap((cat) => Object.values(cat.itemsMap))
    const grandTotalCents = Math.round(orders.reduce((s, o) => s + (Number(o.total) || 0), 0) * 100)
    const grandVatCents = Math.round(orders.reduce((s, o) => s + (Number(o.taxAmount) || 0), 0) * 100)
    const totalCentsList = allocateCents(allBuckets.map((b) => b.rawTotal), grandTotalCents)
    const vatCentsList = allocateCents(allBuckets.map((b) => b.rawVat), grandVatCents)
    allBuckets.forEach((b, i) => {
      b.totalCents = totalCentsList[i]
      b.vatCents = vatCentsList[i]
    })

    const categorySales = Object.values(categoryMap)
      .map((cat) => {
        const items = Object.values(cat.itemsMap)
          .map((it) => ({
            name: it.name,
            quantity: Number(it.quantity.toFixed(1)),
            totalAmount: centsToMoney(it.totalCents),
            vat: centsToMoney(it.vatCents),
            netAmount: centsToMoney(it.totalCents - it.vatCents),
            unitPrice: it.unitPrice,
          }))
          .sort((a, b) => b.totalAmount - a.totalAmount)
        return {
          categoryName: cat.categoryName,
          totalQuantity: Number(items.reduce((sum, it) => sum + it.quantity, 0).toFixed(1)),
          totalAmount: centsToMoney(items.reduce((sum, it) => sum + Math.round(it.totalAmount * 100), 0)),
          totalVat: centsToMoney(items.reduce((sum, it) => sum + Math.round(it.vat * 100), 0)),
          totalNet: centsToMoney(items.reduce((sum, it) => sum + Math.round(it.netAmount * 100), 0)),
          items,
        }
      })
      .sort((a, b) => b.totalAmount - a.totalAmount)

    const totalOrders = stats._count.id || orders.length
    const totalAmount = stats._sum.total != null
      ? Number(stats._sum.total.toFixed(2))
      : centsToMoney(categorySales.reduce((sum, cat) => sum + Math.round(cat.totalAmount * 100), 0))
    const totalVat = stats._sum.taxAmount != null
      ? Number(stats._sum.taxAmount.toFixed(2))
      : centsToMoney(categorySales.reduce((sum, cat) => sum + Math.round(cat.totalVat * 100), 0))
    const totalSubTotal = stats._sum.subTotal != null
      ? Number(stats._sum.subTotal.toFixed(2))
      : centsToMoney(categorySales.reduce((sum, cat) => sum + Math.round(cat.totalNet * 100), 0))
    const totalDiscount = Number((stats._sum.discountAmount || 0).toFixed(2))
    const totalNet = stats._sum.total != null
      ? Number(((stats._sum.total || 0) - (stats._sum.taxAmount || 0)).toFixed(2))
      : totalSubTotal

    // Top 5 Sales items by total sales revenue
    const allItemsList = []
    categorySales.forEach((cat) => {
      cat.items.forEach((it) => {
        allItemsList.push({
          name: it.name,
          categoryName: cat.categoryName,
          quantity: it.quantity,
          totalAmount: it.totalAmount,
          vat: it.vat,
          netAmount: it.netAmount,
          unitPrice: it.unitPrice,
        })
      })
    })
    const top5Sales = allItemsList
      .sort((a, b) => b.totalAmount - a.totalAmount)
      .slice(0, 5)

    return res.status(200).json({
      success: true,
      data: {
        totalOrders,
        cancelledOrders: cancelledCount,
        totalAmount,
        totalVat,
        totalSubTotal,
        totalDiscount,
        totalNet,
        totalItemsSold,
        top5Sales,
        categorySales,
        breakdownByType,
        breakdownBySource,
        orders: orders.map((o) => ({
          id: o.id,
          orderNumber: o.orderNumber,
          customerName: o.customerName || o.customer?.name || null,
          customerPhone: o.customerPhone || o.customer?.phone || null,
          source: o.source,
          orderType: o.orderType,
          status: o.status,
          total: o.total,
          taxAmount: o.taxAmount,
          subTotal: o.subTotal,
          discountAmount: o.discountAmount,
          createdAt: o.createdAt,
          tableId: o.tableId,
          table: o.table ? { number: o.table.number } : null,
          itemCount: o.orderitem?.reduce((sum, it) => sum + (it.quantity || 1), 0) || 0,
        })),
      },
    })
  } catch (error) {
    console.error('Orders Report Error:', error)
    res.status(500).json({ success: false, message: error.message })
  }
}

// CLIENTS REPORT
export const getClientsReport = async (req, res) => {
  try {
    const dateRange = parseDateRange(req.query)

    // Find customers who have made orders
    const customers = await prisma.customers.findMany({
      include: {
        order: {
          where: saleOrderWhere(byBusinessDate(dateRange)),
          select: { total: true, source: true, createdAt: true }
        }
      }
    })

    const clientStats = customers.map(c => {
      const totalSpent = c.order.reduce((sum, o) => sum + o.total, 0)
      const orderCount = c.order.length
      
      // Determine primary source
      const sources = {}
      c.order.forEach(o => { sources[o.source] = (sources[o.source] || 0) + 1 })
      const primarySource = Object.keys(sources).reduce((a, b) => (sources[a] || 0) > (sources[b] || 0) ? a : b, 'pos')

      return {
        id: c.id,
        fullName: c.name,
        phone: c.phone,
        totalSpent,
        orderCount,
        primarySource,
        lastOrder: c.order.length > 0 ? c.order[c.order.length - 1].createdAt : null
      }
    }).filter(c => c.orderCount > 0)
      .sort((a, b) => b.totalSpent - a.totalSpent)

    return res.status(200).json({
      success: true,
      data: {
        totalClients: clientStats.length,
        topClients: clientStats.slice(0, 20),
        fullStats: clientStats
      }
    })
  } catch (error) {
    console.error('Clients Report Error:', error)
    res.status(500).json({ success: false, message: error.message })
  }
}
