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

  const orderWhere = saleOrderWhere(byBusinessDate(dateRange))

  const [
    orderStats,
    totalCustomers,
    totalTables,
    paidPaymentsAgg,
    paidPaymentsCount,
    pendingOrdersCount,
    cancelledOrdersCount,
    unpaidServedCount,
  ] = await Promise.all([
    prisma.order.aggregate({
      where: orderWhere,
      _count: { id: true },
      _sum: { total: true, subTotal: true, taxAmount: true, discountAmount: true },
    }),
    prisma.customers.count(),
    prisma.table.count(),
    prisma.payment.aggregate({
      where: salePaymentWhere(byBusinessDate(dateRange)),
      _sum: { amount: true },
    }),
    prisma.payment.count({
      where: salePaymentWhere(byBusinessDate(dateRange)),
    }),
    prisma.order.count({
      where: { ...byBusinessDate(dateRange), status: { in: OPEN_ORDER_STATUSES } },
    }),
    prisma.order.count({
      where: { ...byBusinessDate(dateRange), status: 'cancelled' },
    }),
    // Served but money not collected: NOT revenue, shown as a warning.
    prisma.order.count({
      where: {
        ...byBusinessDate(dateRange),
        status: { in: SALE_ORDER_STATUSES },
        OR: [{ payment: { is: null } }, { payment: { is: { status: { not: 'paid' } } } }],
      },
    }),
  ])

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

async function fetchDashboardInitData() {
  const [summary, weekly, recentOrders] = await Promise.all([
    fetchDashboardSummaryData({}),
    fetchWeeklyAnalyticsData(),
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
    const limit = Number(req.query.limit) || 10
    const dateRange = parseDateRange(req.query)

    const groupedItems = await prisma.orderitem.groupBy({
      by: ['menuItemId'],
      _sum: {
        quantity: true,
        unitPrice: true
      },
      where: {
        menuitem: { isSellable: true },
        order: { is: saleOrderWhere(byBusinessDate(dateRange)) },
      },
      orderBy: {
        _sum: {
          quantity: 'desc'
        }
      },
      take: limit
    })

    const menuItemIds = groupedItems.map(item => item.menuItemId)

    const menuItems = await prisma.menuitem.findMany({
      where: {
        id: {
          in: menuItemIds
        }
      },
      select: {
        id: true,
        name: true,
        category: {
          select: { name: true }
        }
      }
    })

    const result = groupedItems.map(item => {
      const menuItem = menuItems.find(menu => menu.id === item.menuItemId)

      return {
        menuItemId: item.menuItemId,
        name: menuItem?.name || 'Unknown Item',
        category: menuItem?.category?.name || null,
        totalQuantitySold: item._sum.quantity || 0
      }
    })

    return res.status(200).json({
      success: true,
      count: result.length,
      data: result
    })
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

    let orderWhere
    if (sessionId && sessionInfo) {
      // Filter orders that belong to this session
      orderWhere = { sessionId }
    } else {
      orderWhere = {
        OR: [
          { businessDate: day },
          { createdAt: businessWindow(targetDateKey, targetDateKey) }
        ]
      }
    }

    const orders = await prisma.order.findMany({
      where: orderWhere,
      include: {
        table: true,
        customer: true,
        user: { select: { id: true, fullName: true, username: true } },
        payment: true,
        orderitem: {
          include: {
            menuitem: {
              include: {
                // name only – category.imageUrl is a large base64 image
                category: { select: { id: true, name: true } }
              }
            }
          }
        }
      },
      orderBy: { createdAt: 'desc' }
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
export const getMonthlyReport = async (req, res) => {
  try {
    const start = getStartOfMonth()
    const end = getEndOfMonth()

    const [ordersCount, payments, topItems] = await Promise.all([
      prisma.order.count({
        where: saleOrderWhere({ businessDate: { gte: start, lte: end } }),
      }),
      prisma.payment.aggregate({
        where: salePaymentWhere({ businessDate: { gte: start, lte: end } }),
        _sum: { amount: true },
        _count: { id: true },
      }),
      prisma.orderitem.groupBy({
        by: ['menuItemId'],
        _sum: {
          quantity: true
        },
        where: {
          order: { is: saleOrderWhere({ businessDate: { gte: start, lte: end } }) },
        },
        orderBy: {
          _sum: {
            quantity: 'desc'
          }
        },
        take: 10
      })
    ])

    const revenue = Number((payments._sum.amount || 0).toFixed(2))

    return res.status(200).json({
      success: true,
      data: {
        reportType: 'monthly',
        month: start.getMonth() + 1,
        year: start.getFullYear(),
        totalOrders: ordersCount,
        totalRevenue: revenue,
        totalPaidPayments: payments._count.id,
        topItems
      }
    })
  } catch (error) {
    console.error('Get Monthly Report Error:', error)
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch monthly report',
      error: error.message
    })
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
export const getFinanceReport = async (req, res) => {
  try {
    const dateRange = parseDateRange(req.query)

    const payments = await prisma.payment.findMany({
      where: salePaymentWhere(byBusinessDate(dateRange)),
      select: {
        orderId: true,
        amount: true,
        method: true,
        providerName: true,
        paidAt: true,
        order: {
          select: {
            source: true,
            taxAmount: true,
            orderitem: {
              where: { menuitem: { isSellable: true } },
              select: {
                id: true,
                quantity: true,
                unitPrice: true,
                tax: true,
                menuitem: { select: { id: true, name: true, costPrice: true } },
              },
            },
          },
        },
      },
    })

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
export const getOrdersReport = async (req, res) => {
  try {
    const sessionId = req.query.sessionId ? Number(req.query.sessionId) : null
    const dateRange = parseDateRange(req.query)

    // Build base filter: sessionId takes priority over date range
    const baseFilter = sessionId
      ? { sessionId }
      : (dateRange ? { businessDate: dateRange } : {})

    const orderWhere = saleOrderWhere(baseFilter)

    const cancelledWhere = {
      ...baseFilter,
      status: 'cancelled',
    }

    const [orders, stats, cancelledCount] = await Promise.all([
      prisma.order.findMany({
        where: orderWhere,
        include: {
          table: true,
          customer: true,
          orderitem: {
            include: {
              menuitem: {
                include: {
                  // name only – category.imageUrl is a large base64 image
                  category: { select: { id: true, name: true } },
                },
              },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.order.aggregate({
        where: orderWhere,
        _count: { id: true },
        _sum: {
          total: true,
          subTotal: true,
          taxAmount: true,
          discountAmount: true,
        },
      }),
      prisma.order.count({
        where: cancelledWhere,
      }),
    ])

    const breakdownByType = {}
    const breakdownBySource = {}
    const categoryMap = {}
    let totalItemsSold = 0

    orders.forEach((o) => {
      breakdownByType[o.orderType] = (breakdownByType[o.orderType] || 0) + 1
      breakdownBySource[o.source] = (breakdownBySource[o.source] || 0) + 1

      if (!o.orderitem || o.orderitem.length === 0) return

      o.orderitem.forEach((item) => {
        const catName = item.menuitem?.category?.name || 'Uncategorized'
        const itemName = item.menuitem?.name || 'Unknown Item'
        const sale = lineSalesCents(item.unitPrice, item.quantity, item.tax)
        const qty = Number(item.quantity) || 0
        const itemNet = centsToMoney(sale.netCents)
        const itemTotal = centsToMoney(sale.totalCents)
        const itemVat = centsToMoney(sale.vatCents)

        totalItemsSold += qty

        if (!categoryMap[catName]) {
          categoryMap[catName] = {
            categoryName: catName,
            totalQuantity: 0,
            totalAmount: 0,
            totalVat: 0,
            totalNet: 0,
            itemsMap: {},
          }
        }

        categoryMap[catName].totalQuantity += qty
        categoryMap[catName].totalAmount += itemTotal
        categoryMap[catName].totalVat += itemVat
        categoryMap[catName].totalNet += itemNet

        if (!categoryMap[catName].itemsMap[itemName]) {
          categoryMap[catName].itemsMap[itemName] = {
            name: itemName,
            quantity: 0,
            totalAmount: 0,
            vat: 0,
            netAmount: 0,
            unitPrice: sale.unitSelling,
          }
        }

        categoryMap[catName].itemsMap[itemName].quantity += qty
        categoryMap[catName].itemsMap[itemName].totalAmount += itemTotal
        categoryMap[catName].itemsMap[itemName].vat += itemVat
        categoryMap[catName].itemsMap[itemName].netAmount += itemNet
      })
    })

    const categorySales = Object.values(categoryMap)
      .map((cat) => {
        const items = Object.values(cat.itemsMap)
          .map((it) => ({
            name: it.name,
            quantity: Number(it.quantity.toFixed(1)),
            totalAmount: centsToMoney(Math.round(it.totalAmount * 100)),
            vat: centsToMoney(Math.round(it.vat * 100)),
            netAmount: centsToMoney(Math.round(it.netAmount * 100)),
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
