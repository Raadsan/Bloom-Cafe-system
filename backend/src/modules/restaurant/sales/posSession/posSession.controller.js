import prisma from '../../../../config/db.js'
import {
  getMogadishuDateKey,
  getDefaultEndTime,
  parseDateKeyToDate,
  autoCloseExpiredSessions,
  getActiveSession,
} from '../../../../utils/sessionHelper.js'

function normalizePaymentMethod(method) {
  if (!method) return 'unpaid'
  const m = String(method).toLowerCase().trim()
  if (m === 'cash') return 'cash'
  if (m === 'evc_plus' || m === 'evc' || m === 'evcplus') return 'evc_plus'
  if (m === 'premier_wallet' || m === 'premier' || m === 'premierwallet') return 'premier_wallet'
  if (m === 'edahab') return 'edahab'
  if (m === 'zaad') return 'zaad'
  if (m === 'sahal') return 'sahal'
  if (m === 'credit_card' || m === 'card' || m === 'bank') return 'card'
  if (m === 'credit') return 'credit'
  return m
}

function getPaymentMethodLabel(method) {
  const norm = normalizePaymentMethod(method)
  const labels = {
    cash: 'Cash',
    evc_plus: 'Merchant',
    premier_wallet: 'Premier Wallet',
    edahab: 'eDahab',
    zaad: 'Zaad',
    sahal: 'Sahal',
    card: 'Card / Bank',
    credit: 'Store Credit',
    unpaid: 'Unpaid / Pending',
  }
  return labels[norm] || method
}

let sessionBalanceColumnsReady = false

async function ensureSessionBalanceColumns() {
  if (sessionBalanceColumnsReady) return
  try {
    await prisma.$executeRawUnsafe(
      'ALTER TABLE `pos_session` ADD COLUMN `openingBalances` JSON NULL'
    )
  } catch (err) {
    if (!String(err.message || '').includes('Duplicate column')) {
      console.warn('[pos_session openingBalances]', err.message)
    }
  }
  try {
    await prisma.$executeRawUnsafe(
      'ALTER TABLE `pos_session` ADD COLUMN `closingBalances` JSON NULL'
    )
  } catch (err) {
    if (!String(err.message || '').includes('Duplicate column')) {
      console.warn('[pos_session closingBalances]', err.message)
    }
  }
  sessionBalanceColumnsReady = true
}

function parseJsonField(value) {
  if (!value) return []
  if (Array.isArray(value)) return value
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }
  return []
}

function sanitizeBalances(input) {
  if (!Array.isArray(input)) return []
  return input
    .map((row) => {
      const method = String(row?.method || row?.code || '').trim().toLowerCase()
      if (!method) return null
      const label = String(row?.label || row?.name || method).trim() || method
      const amount = Number(Number(row?.amount || 0).toFixed(2))
      return {
        method,
        label,
        amount: Number.isFinite(amount) ? Math.max(0, amount) : 0,
      }
    })
    .filter(Boolean)
}

function cashAmountFromBalances(balances) {
  const cash = (balances || []).find((row) => String(row.method).toLowerCase() === 'cash')
  return Number(cash?.amount || 0)
}

async function saveSessionBalances(id, { openingBalances, closingBalances } = {}) {
  await ensureSessionBalanceColumns()
  if (openingBalances !== undefined) {
    await prisma.$executeRawUnsafe(
      'UPDATE `pos_session` SET `openingBalances` = ? WHERE `id` = ?',
      JSON.stringify(openingBalances || []),
      Number(id)
    )
  }
  if (closingBalances !== undefined) {
    await prisma.$executeRawUnsafe(
      'UPDATE `pos_session` SET `closingBalances` = ? WHERE `id` = ?',
      JSON.stringify(closingBalances || []),
      Number(id)
    )
  }
}

async function attachSessionBalances(sessions) {
  const list = Array.isArray(sessions) ? sessions : sessions ? [sessions] : []
  if (!list.length) return sessions
  await ensureSessionBalanceColumns()
  const ids = list.map((s) => Number(s.id)).filter(Boolean)
  if (!ids.length) return sessions
  const rows = await prisma.$queryRawUnsafe(
    `SELECT id, openingBalances, closingBalances FROM pos_session WHERE id IN (${ids.join(',')})`
  )
  const byId = new Map(
    (rows || []).map((row) => [
      Number(row.id),
      {
        openingBalances: parseJsonField(row.openingBalances),
        closingBalances: parseJsonField(row.closingBalances),
      },
    ])
  )
  for (const session of list) {
    const extra = byId.get(Number(session.id)) || { openingBalances: [], closingBalances: [] }
    session.openingBalances = extra.openingBalances
    session.closingBalances = extra.closingBalances
  }
  return sessions
}

async function settleOpenSession(session, { userId = null, closingCash, notes, closingBalances } = {}) {
  const orders = await prisma.order.findMany({
    where: {
      sessionId: session.id,
      status: { not: 'cancelled' },
    },
    include: { payment: true },
  })

  let totalSales = 0
  let totalCash = 0
  let totalElectronic = 0
  let totalUnpaid = 0
  const paymentBreakdown = {}
  const methodsMap = {}

  for (const ord of orders) {
    const orderTotal = Number(ord.total || 0)
    totalSales += orderTotal
    const rawMethod = ord.payment?.method || (ord.paymentStatus === 'paid' ? 'cash' : 'unpaid')
    const method = normalizePaymentMethod(rawMethod)
    paymentBreakdown[method] = Number(((paymentBreakdown[method] || 0) + orderTotal).toFixed(2))

    if (!methodsMap[method]) {
      methodsMap[method] = {
        method,
        label: getPaymentMethodLabel(method),
        amount: 0,
        count: 0,
      }
    }
    methodsMap[method].amount = Number((methodsMap[method].amount + orderTotal).toFixed(2))
    methodsMap[method].count += 1

    if (method === 'cash') totalCash += orderTotal
    else if (method === 'unpaid') totalUnpaid += orderTotal
    else totalElectronic += orderTotal
  }

  const totalOrders = orders.length
  const countedBalances = sanitizeBalances(closingBalances)
  const openingCash = Number(session.openingCash || 0)
  const expectedClosingCash = Number((openingCash + totalCash).toFixed(2))
  const countedCash = countedBalances.length ? cashAmountFromBalances(countedBalances) : null
  const finalClosingCash =
    closingCash !== undefined && closingCash !== null && closingCash !== ''
      ? Number(closingCash)
      : countedCash !== null
        ? countedCash
        : expectedClosingCash

  const updated = await prisma.pos_session.update({
    where: { id: session.id },
    data: {
      status: 'CLOSED',
      closedById: userId || undefined,
      closingCash: finalClosingCash,
      totalSales: Number(totalSales.toFixed(2)),
      totalOrders,
      notes: notes ? (session.notes ? `${session.notes}\n${notes}` : notes) : session.notes,
    },
    include: {
      openedBy: { select: { id: true, fullName: true, username: true } },
      closedBy: { select: { id: true, fullName: true, username: true } },
    },
  })

  if (countedBalances.length) {
    await saveSessionBalances(updated.id, { closingBalances: countedBalances })
    updated.closingBalances = countedBalances
  }

  return {
    updated,
    summary: {
      totalOrders,
      totalSales: Number(totalSales.toFixed(2)),
      totalCash: Number(totalCash.toFixed(2)),
      totalElectronic: Number(totalElectronic.toFixed(2)),
      totalUnpaid: Number(totalUnpaid.toFixed(2)),
      openingCash,
      closingCash: updated.closingCash,
      expectedCashInDrawer: expectedClosingCash,
      paymentBreakdown,
      paymentMethodsList: Object.values(methodsMap),
    },
  }
}

/**
 * GET /api/pos-sessions/current
 * Returns the currently active OPEN session or indicates none is active.
 */
export const getCurrentSession = async (req, res) => {
  try {
    const active = await getActiveSession()
    if (!active) {
      const todayKey = getMogadishuDateKey()
      return res.status(200).json({
        success: true,
        active: false,
        data: null,
        defaults: {
          sessionDate: todayKey,
          startTime: new Date().toISOString(),
          endTime: getDefaultEndTime(todayKey).toISOString(),
        },
      })
    }

    // Compute live stats for the active session
    const orders = await prisma.order.findMany({
      where: {
        sessionId: active.id,
        status: { not: 'cancelled' },
      },
      include: {
        payment: true,
      },
    })

    const totalOrders = orders.length
    let totalSales = 0
    let totalCash = 0
    let totalElectronic = 0
    let totalUnpaid = 0
    const paymentBreakdown = {}
    const methodsMap = {}

    for (const ord of orders) {
      const orderTotal = Number(ord.total || 0)
      totalSales += orderTotal
      const rawMethod = ord.payment?.method || (ord.paymentStatus === 'paid' ? 'cash' : 'unpaid')
      const method = normalizePaymentMethod(rawMethod)
      paymentBreakdown[method] = Number(((paymentBreakdown[method] || 0) + orderTotal).toFixed(2))

      if (!methodsMap[method]) {
        methodsMap[method] = {
          method,
          label: getPaymentMethodLabel(method),
          amount: 0,
          count: 0,
        }
      }
      methodsMap[method].amount = Number((methodsMap[method].amount + orderTotal).toFixed(2))
      methodsMap[method].count += 1

      if (method === 'cash') {
        totalCash += orderTotal
      } else if (method === 'unpaid') {
        totalUnpaid += orderTotal
      } else {
        totalElectronic += orderTotal
      }
    }

    const openingCash = Number(active.openingCash || 0)
    const expectedCashInDrawer = Number((openingCash + totalCash).toFixed(2))
    const paymentMethodsList = Object.values(methodsMap)
    await attachSessionBalances(active)

    return res.status(200).json({
      success: true,
      active: true,
      data: {
        ...active,
        liveStats: {
          totalOrders,
          totalSales: Number(totalSales.toFixed(2)),
          totalCash: Number(totalCash.toFixed(2)),
          totalElectronic: Number(totalElectronic.toFixed(2)),
          totalUnpaid: Number(totalUnpaid.toFixed(2)),
          openingCash,
          expectedCashInDrawer,
          paymentBreakdown,
          paymentMethodsList,
        },
      },
    })
  } catch (error) {
    console.error('[getCurrentSession error]:', error)
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve current session',
      error: error.message,
    })
  }
}

/**
 * POST /api/pos-sessions/open
 * Opens a new daily session.
 */
export const openSession = async (req, res) => {
  try {
    const existing = await getActiveSession()
    if (existing) {
      await settleOpenSession(existing, {
        userId: req.user?.id || null,
        notes: `Closed automatically when session #${existing.id} was replaced by a new shift.`,
      })
    }

    const {
      sessionDate: inputDate,
      startTime: inputStartTime,
      endTime: inputEndTime,
      openingCash = 0,
      openingBalances: inputOpeningBalances,
      notes,
    } = req.body
    const openingBalances = sanitizeBalances(inputOpeningBalances)
    const openingCashAmount = openingBalances.length
      ? cashAmountFromBalances(openingBalances)
      : Number(openingCash) || 0

    const sessionDateKey = inputDate || getMogadishuDateKey()
    const sessionDate = parseDateKeyToDate(sessionDateKey)
    const startTime = inputStartTime ? new Date(inputStartTime) : new Date()
    let endTime = inputEndTime ? new Date(inputEndTime) : getDefaultEndTime(sessionDateKey)

    // If endTime is earlier than or equal to startTime (e.g. crossing midnight like 04:00 AM next day),
    // automatically roll endTime forward by 24 hours.
    if (endTime <= startTime) {
      endTime = new Date(endTime.getTime() + 24 * 60 * 60 * 1000)
    }

    const session = await prisma.pos_session.create({
      data: {
        sessionDate,
        startTime,
        endTime,
        status: 'OPEN',
        openedById: req.user.id,
        openingCash: openingCashAmount,
        notes: notes?.trim() || null,
      },
      include: {
        openedBy: { select: { id: true, fullName: true, username: true } },
      },
    })

    if (openingBalances.length) {
      await saveSessionBalances(session.id, { openingBalances })
      session.openingBalances = openingBalances
    }

    return res.status(201).json({
      success: true,
      message: 'Session-ka si guul leh ayaa loo furay',
      data: session,
    })
  } catch (error) {
    console.error('[openSession error]:', error)
    return res.status(500).json({
      success: false,
      message: 'Failed to open session',
      error: error.message,
    })
  }
}

/**
 * POST /api/pos-sessions/close
 * Closes the current session (manual close by Admin / Manager / Cashier).
 */
export const closeSession = async (req, res) => {
  try {
    const { sessionId, closingCash, notes, closingBalances } = req.body

    let session = null
    if (sessionId) {
      session = await prisma.pos_session.findUnique({
        where: { id: Number(sessionId) },
      })
    } else {
      session = await getActiveSession()
    }

    if (!session || session.status !== 'OPEN') {
      return res.status(404).json({
        success: false,
        message: 'Ma jiro Session furan oo la xiri karo!',
      })
    }

    const { updated, summary } = await settleOpenSession(session, {
      userId: req.user?.id || null,
      closingCash,
      notes,
      closingBalances,
    })

    return res.status(200).json({
      success: true,
      message: 'Session-ka si guul leh ayaa loo xiray',
      data: updated,
      summary,
    })
  } catch (error) {
    console.error('[closeSession error]:', error)
    return res.status(500).json({
      success: false,
      message: 'Failed to close session',
      error: error.message,
    })
  }
}

/**
 * GET /api/pos-sessions
 * List all sessions with pagination and filters.
 */
export const getAllSessions = async (req, res) => {
  try {
    await autoCloseExpiredSessions()

    const { status, page = 1, limit = 20, startDate, endDate } = req.query
    const skip = (Number(page) - 1) * Number(limit)
    const take = Number(limit)

    const where = {}
    if (status && status !== 'all') {
      where.status = status
    }
    if (startDate || endDate) {
      where.sessionDate = {}
      if (startDate) where.sessionDate.gte = parseDateKeyToDate(startDate)
      if (endDate) where.sessionDate.lte = parseDateKeyToDate(endDate)
    }

    const [total, sessions] = await Promise.all([
      prisma.pos_session.count({ where }),
      prisma.pos_session.findMany({
        where,
        skip,
        take,
        orderBy: { id: 'desc' },
        include: {
          openedBy: { select: { id: true, fullName: true, username: true } },
          closedBy: { select: { id: true, fullName: true, username: true } },
        },
      }),
    ])

    await attachSessionBalances(sessions)

    return res.status(200).json({
      success: true,
      data: sessions,
      pagination: {
        total,
        page: Number(page),
        limit: Number(limit),
        totalPages: Math.ceil(total / take) || 1,
      },
    })
  } catch (error) {
    console.error('[getAllSessions error]:', error)
    return res.status(500).json({
      success: false,
      message: 'Failed to list sessions',
      error: error.message,
    })
  }
}

/**
 * GET /api/pos-sessions/:id
 * Retrieve details for a specific session.
 */
export const getSessionById = async (req, res) => {
  try {
    const { id } = req.params
    const session = await prisma.pos_session.findUnique({
      where: { id: Number(id) },
      include: {
        openedBy: { select: { id: true, fullName: true, username: true } },
        closedBy: { select: { id: true, fullName: true, username: true } },
        orders: {
          select: {
            id: true,
            orderNumber: true,
            total: true,
            status: true,
            orderType: true,
            customerName: true,
            createdAt: true,
            payment: {
              select: {
                method: true,
                providerName: true,
                amount: true,
                status: true,
              },
            },
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    })

    if (!session) {
      return res.status(404).json({ success: false, message: 'Session not found' })
    }

    await attachSessionBalances(session)

    // Compute comprehensive stats and payment breakdown for this session
    const totalOrders = session.orders ? session.orders.length : (session.totalOrders || 0)
    let totalSales = 0
    let totalCash = 0
    let totalElectronic = 0
    let totalUnpaid = 0
    const paymentBreakdown = {}
    const methodsMap = {}

    for (const ord of (session.orders || [])) {
      if (ord.status === 'cancelled') continue
      const orderTotal = Number(ord.total || 0)
      totalSales += orderTotal
      const rawMethod = ord.payment?.method || (ord.payment?.status === 'completed' ? 'cash' : 'unpaid')
      const method = normalizePaymentMethod(rawMethod)
      paymentBreakdown[method] = Number(((paymentBreakdown[method] || 0) + orderTotal).toFixed(2))

      if (!methodsMap[method]) {
        methodsMap[method] = {
          method,
          label: getPaymentMethodLabel(method),
          amount: 0,
          count: 0,
        }
      }
      methodsMap[method].amount = Number((methodsMap[method].amount + orderTotal).toFixed(2))
      methodsMap[method].count += 1

      if (method === 'cash') {
        totalCash += orderTotal
      } else if (method === 'unpaid') {
        totalUnpaid += orderTotal
      } else {
        totalElectronic += orderTotal
      }
    }

    const openingCash = Number(session.openingCash || 0)
    const expectedCashInDrawer = Number((openingCash + totalCash).toFixed(2))
    const paymentMethodsList = Object.values(methodsMap)

    return res.status(200).json({
      success: true,
      data: {
        ...session,
        liveStats: {
          totalOrders,
          totalSales: Number(totalSales.toFixed(2)),
          totalCash: Number(totalCash.toFixed(2)),
          totalElectronic: Number(totalElectronic.toFixed(2)),
          totalUnpaid: Number(totalUnpaid.toFixed(2)),
          openingCash,
          expectedCashInDrawer,
          paymentBreakdown,
          paymentMethodsList,
        },
      },
    })
  } catch (error) {
    console.error('[getSessionById error]:', error)
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve session',
      error: error.message,
    })
  }
}
