import crypto from 'crypto'
import prisma from '../../../../config/db.js'
import { emitTableOrderNew } from '../../../../utils/socketEvents.js'
import { notifyNewOrder } from '../../../../utils/orderNotifications.js'
import { clearOrderListCache } from '../order/order.controller.js'
import { buildOrderItemsPayload } from '../../../../utils/compositeMenuHelper.js'
import { computeOrderTotals } from '../../../../utils/salesRules.js'
import { getActiveSession } from '../../../../utils/sessionHelper.js'

const MAX_LINES = 50
const MAX_QTY = 50

const activeInboundMethodWhere = {
  is_active: true,
  payment_type: { in: ['inbound', 'both'] },
}

/**
 * TEMPORARY: until the payment gateway (Waafi/EVC, see payment.controller.js) is connected
 * for QR table orders, confirming a payment method records the payment as PAID straight away.
 * Set TABLE_ORDER_AUTO_PAID=false (and wire the gateway) once real payments go live;
 * with it off, orders keep a PENDING payment until the gateway/staff confirms it.
 */
const TABLE_ORDER_AUTO_PAID = String(process.env.TABLE_ORDER_AUTO_PAID ?? 'true').toLowerCase() !== 'false'

const NO_SESSION_RESPONSE = {
  success: false,
  code: 'NO_ACTIVE_SESSION',
  message: "Sodhawow macamiil, naga raali noqo, weli qaadista dalabaadka lama furin. Waxyar noo dulqaado, mahadsanid. Welcome, dear customer. Sorry, we haven't started taking orders yet. Please bear with us a little. Thank you.",
}

const OPEN_TABLE_ORDER_STATUSES = ['pending', 'paid', 'preparing', 'ready']
const INCOMING_WINDOW_MS = 48 * 60 * 60 * 1000

/**
 * Unguessable receipt token for one order: HMAC(order id + table QR code) with the
 * server secret. The customer's receipt link carries it, so order ids alone reveal nothing.
 */
function receiptTokenFor(orderId, qrCode) {
  const secret = process.env.RECEIPT_TOKEN_SECRET || process.env.JWT_SECRET
  if (!secret) throw new Error('Receipt token secret is not configured')
  return crypto.createHmac('sha256', secret).update(`table-receipt:${orderId}:${qrCode}`).digest('base64url').slice(0, 32)
}

function tokensMatch(a, b) {
  const x = Buffer.from(String(a || ''))
  const y = Buffer.from(String(b || ''))
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}

const tableOrderInclude = {
  table: { select: { id: true, number: true, name: true, qrCode: true } },
  payment: { select: { method: true, providerName: true, status: true, amount: true } },
  orderitem: { include: { menuitem: { select: { id: true, name: true } } }, orderBy: { id: 'asc' } },
}

/** Shape shared by the POS popup, the incoming list and the customer receipt (no customer data). */
function toTableOrderView(order) {
  return {
    id: order.id,
    status: order.status,
    createdAt: order.createdAt,
    table: order.table ? { id: order.table.id, number: order.table.number, name: order.table.name } : null,
    subTotal: order.subTotal,
    taxAmount: order.taxAmount,
    total: order.total,
    payment: order.payment
      ? { method: order.payment.providerName || order.payment.method, status: order.payment.status }
      : null,
    items: (order.orderitem || []).map((row) => ({
      id: row.id,
      menuItemId: row.menuItemId,
      name: row.menuitem?.name || 'Item',
      quantity: row.quantity,
      unitPrice: row.unitPrice,
      note: row.note || null,
    })),
  }
}

const generateInternalRef = () => `PAY-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`

// GET /api/cart/payment-methods (PUBLIC) — active customer-facing methods, minimal fields
export const getPublicPaymentMethods = async (req, res) => {
  try {
    const data = await prisma.payment_methods.findMany({
      where: activeInboundMethodWhere,
      select: { id: true, name: true, code: true, requires_reference: true },
      orderBy: { name: 'asc' },
    })
    res.status(200).json({ success: true, data })
  } catch (error) {
    res.status(500).json({ success: false, message: 'Could not load payment methods' })
  }
}

/**
 * POST /api/cart/table-order (PUBLIC — QR table menu)
 * Body: { qrCode, items: [{ menuItemId, quantity }], paymentMethodId, notes? }
 * Creates a pending dine-in order for the scanned table and a PENDING payment
 * with the chosen method. No gateway is called yet, so the order is not a sale
 * until staff (or the future gateway callback) marks the payment paid.
 */
export const createTableOrder = async (req, res) => {
  try {
    const { qrCode, items, paymentMethodId, notes } = req.body || {}

    if (!qrCode || typeof qrCode !== 'string') {
      return res.status(400).json({ success: false, message: 'Table QR code is required' })
    }
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'Your cart is empty' })
    }
    if (items.length > MAX_LINES) {
      return res.status(400).json({ success: false, message: 'Too many items in one order' })
    }

    const merged = new Map()
    for (const row of items) {
      const menuItemId = Number(row?.menuItemId)
      const quantity = Math.floor(Number(row?.quantity))
      if (!Number.isInteger(menuItemId) || menuItemId <= 0 || !Number.isFinite(quantity) || quantity < 1) {
        return res.status(400).json({ success: false, message: 'Invalid item in cart' })
      }
      // Per-line kitchen note ("no sugar", "extra hot"): trimmed, max 255 chars (orderitem.note).
      const note = typeof row?.note === 'string' ? row.note.trim().slice(0, 255) : ''
      const prev = merged.get(menuItemId)
      merged.set(menuItemId, {
        quantity: Math.min(MAX_QTY, (prev?.quantity || 0) + quantity),
        note: prev?.note || note,
      })
    }

    const table = await prisma.table.findUnique({ where: { qrCode } })
    if (!table || String(table.status).toLowerCase() !== 'active') {
      return res.status(404).json({ success: false, message: 'Table not found. Please scan the QR code again.' })
    }

    // QR orders belong to the open POS shift, like staff orders (createOrder).
    const activeSession = await getActiveSession()
    if (!activeSession) {
      return res.status(409).json(NO_SESSION_RESPONSE)
    }

    const method = await prisma.payment_methods.findFirst({
      where: { id: Number(paymentMethodId) || -1, ...activeInboundMethodWhere },
      select: { id: true, name: true, code: true },
    })
    if (!method) {
      return res.status(400).json({ success: false, message: 'Please choose a valid payment method' })
    }

    const priced = await buildOrderItemsPayload(
      [...merged.entries()].map(([menuItemId, line]) => ({ menuItemId, ...line })),
      prisma
    )
    if (priced.error) {
      return res.status(400).json({ success: false, message: priced.error })
    }

    // Same money rule as the staff POS: cent-rounded, subTotal + tax === total exactly.
    const { subTotal, taxAmount, total } = computeOrderTotals({
      subTotal: priced.subTotal,
      taxAmount: priced.taxAmount,
      discountAmount: 0,
    })
    const businessDate = activeSession.sessionDate
    const paidNow = TABLE_ORDER_AUTO_PAID

    // One nested create keeps order + pending payment atomic without an
    // interactive transaction (the remote DB is too slow for the 5s tx limit).
    const order = await prisma.order.create({
      data: {
        sessionId: activeSession.id,
        tableId: table.id,
        subTotal,
        taxAmount,
        total,
        status: 'pending',
        source: 'table',
        orderType: 'dine-in',
        notes: typeof notes === 'string' && notes.trim() ? notes.trim().slice(0, 500) : null,
        businessDate,
        orderitem: {
          create: priced.orderItemsData.map((line, i) => ({ ...line, note: priced.itemNotes[i] || null })),
        },
        payment: {
          create: {
            amount: total,
            method: String(method.code).toLowerCase(),
            providerName: method.name,
            status: paidNow ? 'paid' : 'pending',
            paidAt: paidNow ? new Date() : null,
            internalRef: generateInternalRef(),
          },
        },
      },
      include: tableOrderInclude,
    })

    try {
      await notifyNewOrder(order, null)
    } catch (notifyError) {
      console.error('createTableOrder notify failed:', notifyError?.message)
    }
    clearOrderListCache()

    // Live popup on every open POS screen (staff/admin rooms only).
    try {
      emitTableOrderNew(toTableOrderView(order))
    } catch (emitError) {
      console.error('createTableOrder socket emit failed:', emitError?.message)
    }

    res.status(201).json({
      success: true,
      message: 'Order placed',
      data: {
        orderId: order.id,
        total,
        table: { id: table.id, number: table.number, name: table.name },
        paymentMethod: { id: method.id, name: method.name },
        paymentStatus: paidNow ? 'paid' : 'pending',
        receiptToken: receiptTokenFor(order.id, table.qrCode),
      },
    })
  } catch (error) {
    console.error('createTableOrder Error:', error)
    res.status(500).json({ success: false, message: 'Could not place your order. Please try again.' })
  }
}

/**
 * GET /api/cart/table-order/:orderId/receipt?token=... (PUBLIC)
 * Returns one QR table order for the customer's receipt, only with the matching token.
 */
export const getTableOrderReceipt = async (req, res) => {
  try {
    const orderId = Number(req.params.orderId)
    const token = String(req.query.token || '')
    if (!Number.isInteger(orderId) || orderId <= 0 || !token) {
      return res.status(404).json({ success: false, message: 'Receipt not found' })
    }
    const order = await prisma.order.findUnique({ where: { id: orderId }, include: tableOrderInclude })
    if (
      !order ||
      String(order.source).toLowerCase() !== 'table' ||
      !order.table?.qrCode ||
      !tokensMatch(token, receiptTokenFor(order.id, order.table.qrCode))
    ) {
      return res.status(404).json({ success: false, message: 'Receipt not found' })
    }
    res.status(200).json({ success: true, data: toTableOrderView(order) })
  } catch (error) {
    console.error('getTableOrderReceipt Error:', error)
    res.status(500).json({ success: false, message: 'Could not load the receipt' })
  }
}

/**
 * GET /api/orders/table-qr/incoming (STAFF, protected in order.routes)
 * QR table orders from the last 48h that are not served/completed/cancelled yet.
 */
export const getIncomingTableOrders = async (req, res) => {
  try {
    const orders = await prisma.order.findMany({
      where: {
        source: 'table',
        status: { in: OPEN_TABLE_ORDER_STATUSES },
        createdAt: { gte: new Date(Date.now() - INCOMING_WINDOW_MS) },
      },
      include: tableOrderInclude,
      orderBy: { createdAt: 'desc' },
      take: 100,
    })
    res.status(200).json({ success: true, data: orders.map(toTableOrderView) })
  } catch (error) {
    console.error('getIncomingTableOrders Error:', error)
    res.status(500).json({ success: false, message: 'Could not load incoming table orders' })
  }
}

/**
 * GET /api/cart/table-order/status?qr=... (PUBLIC)
 * Lets the QR menu tell customers up front whether ordering is open (a POS shift is open).
 */
export const getTableOrderingStatus = async (req, res) => {
  try {
    const qrCode = String(req.query.qr || '')
    const table = qrCode ? await prisma.table.findUnique({ where: { qrCode }, select: { status: true } }) : null
    if (!table || String(table.status).toLowerCase() !== 'active') {
      return res.status(404).json({ success: false, message: 'Table not found' })
    }
    const activeSession = await getActiveSession()
    res.status(200).json({ success: true, data: { open: Boolean(activeSession) } })
  } catch (error) {
    console.error('getTableOrderingStatus Error:', error)
    res.status(500).json({ success: false, message: 'Could not check ordering status' })
  }
}
