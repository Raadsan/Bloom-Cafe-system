import prisma from '../config/db.js'

/** Cafe clock is East Africa Time (UTC+3), same offset Date#getTimezoneOffset uses. */
export const BUSINESS_TZ_OFFSET_MINUTES = -180
export const DAY_CUTOFF_MINUTES = 0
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
 * Standard normal date: links directly to the calendar date in EAT (UTC+3)
 * without any cutoffs, shifts, or idle day advances.
 */
export function businessDateKey(instant = new Date(), offsetMinutes = BUSINESS_TZ_OFFSET_MINUTES) {
  const local = new Date(instant.getTime() - offsetMinutes * 60 * 1000)
  const year = local.getUTCFullYear()
  const month = local.getUTCMonth()
  const day = local.getUTCDate()
  return formatDateKey(new Date(Date.UTC(year, month, day)))
}

/** Created-at window for a full calendar day: 00:00:00 through 23:59:59.999 */
export function businessWindow(startKey, endKey, offsetMinutes = BUSINESS_TZ_OFFSET_MINUTES) {
  const start = zonedInstant(startKey, 0, 0, 0, 0, offsetMinutes)
  const end = zonedInstant(endKey, 23, 59, 59, 999, offsetMinutes)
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
  // Directly bind order date to the exact date it was created (East Africa Time UTC+3)
  const missing = await prisma.$executeRawUnsafe(`
    UPDATE \`order\`
    SET businessDate = DATE(DATE_ADD(createdAt, INTERVAL 3 HOUR))
    WHERE businessDate IS NULL OR businessDate <> DATE(DATE_ADD(createdAt, INTERVAL 3 HOUR))
  `)

  const mismatched = await prisma.$executeRawUnsafe(`
    UPDATE journal_entries je
    INNER JOIN \`order\` o ON o.journalEntryId = je.id
    SET je.entry_date = o.businessDate
    WHERE o.businessDate IS NOT NULL
      AND je.source_type = 'pos_order'
      AND DATE(je.entry_date) <> o.businessDate
  `)
  if (Number(missing) || Number(mismatched)) {
    console.log(`[BusinessDay] Synced ${Number(missing) || 0} order dates directly to createdAt and moved ${Number(mismatched) || 0} journal dates`)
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
 * Resolves the calendar date directly from the order's creation timestamp.
 * No artificial day closes, no cutoff offsets.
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
