import prisma from '../config/db.js'

/** Cafe clock is East Africa Time (UTC+3), same offset Date#getTimezoneOffset uses. */
export const BUSINESS_TZ_OFFSET_MINUTES = -180
/** The business day ends at 04:00 AM: orders after midnight belong to the shift that started the day before. */
export const DAY_CUTOFF_MINUTES = 240
export const IDLE_CLOSE_MS = 0

export function dateFromKey(key) {
  const [year, month, day] = String(key).split('-').map(Number)
  // MySQL DATE compares as midnight UTC.
  return new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0))
}

export function formatDateKey(value) {
  if (!value) return null
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10)
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function addDays(key, days) {
  const [year, month, day] = String(key).split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day + days))
  return formatDateKey(date)
}

/**
 * Business date of an instant: the EAT (UTC+3) calendar date, but the day only
 * ends at 04:00 AM, so 00:00–03:59 still belongs to the previous day (the same
 * rule as POS sessions, which close at 04:00 AM).
 */
export function businessDateKey(instant = new Date(), offsetMinutes = BUSINESS_TZ_OFFSET_MINUTES) {
  const local = new Date(new Date(instant).getTime() - (offsetMinutes + DAY_CUTOFF_MINUTES) * 60 * 1000)
  const year = local.getUTCFullYear()
  const month = local.getUTCMonth()
  const day = local.getUTCDate()
  return formatDateKey(new Date(Date.UTC(year, month, day)))
}

/** Created-at window for business days: startKey 04:00 AM through 03:59:59.999 AM after endKey. */
export function businessWindow(startKey, endKey, offsetMinutes = BUSINESS_TZ_OFFSET_MINUTES) {
  const cutoffHour = DAY_CUTOFF_MINUTES / 60
  const start = zonedInstant(startKey, cutoffHour, 0, 0, 0, offsetMinutes)
  const end = new Date(zonedInstant(addDays(endKey, 1), cutoffHour, 0, 0, 0, offsetMinutes).getTime() - 1)
  return { gte: start, lte: end }
}

function zonedInstant(key, hour, minute, second, ms, offsetMinutes) {
  const [year, month, day] = String(key).split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day, hour, minute, second, ms) + offsetMinutes * 60 * 1000)
}

function isDuplicateError(error) {
  const message = String(error?.message || '')
  return error?.code === 'P2002' || /duplicate|already exists/i.test(message)
}

export async function ensureBusinessDayStorage() {
  await prisma.$executeRawUnsafe('ALTER TABLE `order` ADD COLUMN `businessDate` DATE NULL').catch((error) => {
    if (!isDuplicateError(error)) throw error
  })
  await prisma.$executeRawUnsafe('CREATE INDEX `order_businessDate_idx` ON `order` (`businessDate`)').catch((error) => {
    if (!isDuplicateError(error)) throw error
  })
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS \`business_day_close\` (
      \`id\` INTEGER NOT NULL AUTO_INCREMENT,
      \`businessDate\` DATE NOT NULL,
      \`closedAt\` DATETIME(3) NOT NULL,
      \`reason\` VARCHAR(16) NOT NULL,
      \`userId\` INTEGER NULL,
      \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      UNIQUE INDEX \`business_day_close_businessDate_key\`(\`businessDate\`),
      PRIMARY KEY (\`id\`)
    )
  `)
}

export async function backfillBusinessDates() {
  await ensureBusinessDayStorage()
  // Only fill orders that have NO business date yet (East Africa Time, UTC+3).
  // An existing businessDate (e.g. the POS session/shift date) is never overwritten,
  // and posted journal entries are never moved — that would push them out of their
  // fiscal period and make accounting disagree with the shift reports.
  const missing = await prisma.$executeRawUnsafe(`
    UPDATE \`order\`
    SET businessDate = DATE(DATE_SUB(DATE_ADD(createdAt, INTERVAL 3 HOUR), INTERVAL 4 HOUR))
    WHERE businessDate IS NULL
  `)
  if (Number(missing)) {
    console.log(`[BusinessDay] Filled businessDate for ${Number(missing)} order(s)`)
  }
}

async function findClose(key) {
  return prisma.business_day_close.findUnique({ where: { businessDate: dateFromKey(key) } })
}

export async function ensureIdleClose(now = new Date()) {
  // Disabled: normal calendar dates, no idle closing or date advances
  return null
}

/**
 * Business date of an order created at `instant` (day ends at 04:00 AM).
 */
export async function resolveBusinessDate(instant = new Date()) {
  const key = businessDateKey(instant)
  return dateFromKey(key)
}

export async function getBusinessDayStatus(now = new Date()) {
  const businessDate = businessDateKey(now)
  return {
    businessDate,
    closed: false,
    canClose: false,
    closedAt: null,
    reason: null,
  }
}

export async function closeBusinessDay(userId, now = new Date()) {
  const businessDate = businessDateKey(now)
  return {
    businessDate,
    closed: false,
    canClose: false,
    closedAt: null,
    reason: null,
  }
}
