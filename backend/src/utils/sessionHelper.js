import prisma from '../config/db.js'
import { roundMoney, saleOrderWhere } from './salesRules.js'

/**
 * Returns YYYY-MM-DD in Africa/Mogadishu (UTC+3)
 */
export function getMogadishuDateKey(instant = new Date()) {
  const d = instant instanceof Date ? instant : new Date(instant)
  return d.toLocaleDateString('en-CA', { timeZone: 'Africa/Mogadishu' })
}

/**
 * Default end time is 04:00:00 AM on the day AFTER sessionDate in Africa/Mogadishu.
 * For example: if sessionDate is "2026-10-26",
 * default end time is "2026-10-27T04:00:00.000+03:00".
 */
export function getDefaultEndTime(sessionDateKey) {
  const [year, month, day] = sessionDateKey.split('-').map(Number)
  const nextDay = new Date(Date.UTC(year, month - 1, day + 1))
  const nextY = nextDay.getUTCFullYear()
  const nextM = String(nextDay.getUTCMonth() + 1).padStart(2, '0')
  const nextD = String(nextDay.getUTCDate()).padStart(2, '0')
  return new Date(`${nextY}-${nextM}-${nextD}T04:00:00.000+03:00`)
}

/**
 * Parses a YYYY-MM-DD date key into midnight UTC Date for Prisma @db.Date field.
 */
export function parseDateKeyToDate(dateKey) {
  const [year, month, day] = String(dateKey).split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day, 0, 0, 0))
}

/**
 * Checks for any OPEN sessions whose endTime has passed (<= now).
 * Closes them automatically and computes final sales and orders.
 */
export async function autoCloseExpiredSessions(now = new Date()) {
  try {
    const openSessions = await prisma.pos_session.findMany({
      where: {
        status: 'OPEN',
      },
    })

    if (!openSessions.length) return []

    const closed = []
    for (const session of openSessions) {
      // Hard cutoff is 04:00 AM on the day after sessionDate (Mogadishu time)
      const dateKey = getMogadishuDateKey(session.sessionDate)
      const hardCutoff = getDefaultEndTime(dateKey)
      const sessionEnd = new Date(session.endTime)

      // Auto-close only if 4:00 AM next day has passed, or if the configured endTime was beyond 4:00 AM and has passed
      const shouldAutoClose = now >= hardCutoff || (sessionEnd >= hardCutoff && now >= sessionEnd)

      if (!shouldAutoClose) continue

      // Same rules as a manual close: sales = served + paid, orders = not cancelled.
      const [sales, orderCount] = await Promise.all([
        prisma.order.aggregate({ where: saleOrderWhere({ sessionId: session.id }), _sum: { total: true } }),
        prisma.order.count({ where: { sessionId: session.id, status: { not: 'cancelled' } } }),
      ])

      const updated = await prisma.pos_session.update({
        where: { id: session.id },
        data: {
          status: 'CLOSED',
          // Auto-close happens at the cutoff (or the configured end if it was later).
          endTime: sessionEnd >= hardCutoff ? sessionEnd : hardCutoff,
          totalSales: roundMoney(sales._sum.total || 0),
          totalOrders: orderCount,
          notes: (session.notes ? session.notes + '\n' : '') + `[Auto-Closed at 4:00 AM on ${new Date().toISOString()}]`,
        },
      })
      closed.push(updated)
    }

    if (closed.length) {
      console.log(`[PosSession] Auto-closed ${closed.length} expired session(s) at 4:00 AM cutoff.`)
    }

    return closed
  } catch (error) {
    console.error('[PosSession] Error auto-closing expired sessions:', error)
    return []
  }
}

/**
 * Gets the currently active OPEN session.
 * Auto-closes any expired session first.
 */
export async function getActiveSession(now = new Date()) {
  await autoCloseExpiredSessions(now)
  return prisma.pos_session.findFirst({
    where: {
      status: 'OPEN',
    },
    orderBy: { id: 'desc' },
    include: {
      openedBy: { select: { id: true, fullName: true, username: true } },
    },
  })
}
