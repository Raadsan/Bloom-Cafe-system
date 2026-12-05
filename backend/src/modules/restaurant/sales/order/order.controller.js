import prisma from '../../../../config/db.js'
import { emitOrderUpdate, emitPaymentSuccess } from '../../../../utils/socketEvents.js'
import { notifyNewOrder, notifyOrderReady, notifyCustomerOrderStatus } from '../../../../utils/orderNotifications.js'
import { logAudit } from '../../../../utils/auditHelper.js'
import { sendWaafiPayment, normalizeWaafiPhone } from '../../../../utils/waafiPayment.js'
import { clearTablesCache } from '../../operations/table/table.controller.js'
import { clearReportCache } from '../../reporting/report/report.controller.js'
import { buildOrderItemsPayload } from '../../../../utils/compositeMenuHelper.js'
import { upsertCustomerByPhone } from '../../../shared/customers/customer.service.js'
import { processCompletedPOSOrderSafely, reversePOSOrderAccounting } from '../../../accounting/services/posOrderAccounting.service.js'
import { ALL_ORDER_STATUSES, SALE_ORDER_STATUSES, computeOrderTotals } from '../../../../utils/salesRules.js'
import { dateFromKey, resolveBusinessDate } from '../../../../utils/businessDay.js'
import { getActiveSession } from '../../../../utils/sessionHelper.js'

let orderItemNoteColumnReady = false

async function ensureOrderItemNoteColumn() {
  if (orderItemNoteColumnReady) return
  await prisma.$executeRawUnsafe('ALTER TABLE `orderitem` ADD COLUMN `note` VARCHAR(255) NULL').catch((error) => {
    const message = String(error?.message || '')
    if (!/duplicate|already exists/i.test(message)) throw error
  })
  orderItemNoteColumnReady = true
}

async function saveOrderItemNotes(orderId, notes = []) {
  if (!notes.some(Boolean)) return
  await ensureOrderItemNoteColumn()
  const rows = await prisma.orderitem.findMany({
    where: { orderId },
    orderBy: { id: 'asc' },
    select: { id: true },
  })
  for (let i = 0; i < rows.length; i += 1) {
    const note = notes[i]
    if (!note) continue
    await prisma.$executeRawUnsafe('UPDATE `orderitem` SET `note` = ? WHERE `id` = ?', note, rows[i].id)
  }
}

export async function attachOrderItemNotes(orders) {
  const list = (Array.isArray(orders) ? orders : [orders]).filter(Boolean)
  const ids = list.flatMap((order) => (order.orderitem || []).map((item) => item.id)).filter(Boolean)
  if (!ids.length) return orders
  let rows = []
  try {
    await ensureOrderItemNoteColumn()
    rows = await prisma.$queryRawUnsafe(
      `SELECT id, note FROM \`orderitem\` WHERE id IN (${ids.map(() => '?').join(',')})`,
      ...ids
    )
  } catch {
    return orders
  }
  const notes = new Map(rows.map((row) => [Number(row.id), row.note || null]))
  for (const order of list) {
    for (const item of order.orderitem || []) {
      item.note = notes.get(item.id) || null
    }
  }
  return orders
}

const MOBILE_WALLET_METHODS = ['evc_plus', 'edahab', 'premier_wallet', 'waafi']

const generateInternalRef = () => {
  const random = Math.floor(1000 + Math.random() * 9000)
  return `PAY-${Date.now()}-${random}`
}

const orderListCache = new Map()
const orderListInflight = new Map()
const ORDER_LIST_TTL_MS = 90 * 1000

function orderListCacheKey(req) {
  const { status, onlyMine, readyPickup, waiterHistory, posQueue, kitchenQueue, includeServed, startDate, endDate, limit, sessionId } = req.query
  return `${req.user?.id || 0}:${status || ''}:${onlyMine || ''}:${readyPickup || ''}:${waiterHistory || ''}:${posQueue || ''}:${kitchenQueue || ''}:${includeServed || ''}:${startDate || ''}:${endDate || ''}:${limit || ''}:${sessionId || ''}`
}

function parseOrderLimit(req, fallback = 80) {
  const parsed = parseInt(req.query.limit, 10)
  if (!Number.isFinite(parsed) || parsed < 1) return fallback
  return Math.min(parsed, 2000)
}

export const clearOrderListCache = () => {
  orderListCache.clear()
  orderListInflight.clear()
  clearReportCache()
}

/**
 * 🔥 CREATE ORDER (STAFF)
 */
export const createOrder = async (req, res) => {
  try {
    const {
      tableId,
      addressId,
      type,
      customerName,
      customerPhone,
      notes,
      items,
      discountAmount: discountAmountInput,
      discountType,
      discountValue,
    } = req.body

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'items are required'
      })
    }

    // Validation based on type
    /* Relaxed table requirement for POS flexibility */
    if (type === 'delivery' && !addressId) {
      return res.status(400).json({ success: false, message: 'addressId is required for delivery orders' })
    }

    let table = null
    if (tableId) {
      table = await prisma.table.findUnique({
        where: { id: Number(tableId) }
      })

      if (!table) {
        return res.status(404).json({
          success: false,
          message: 'Table not found'
        })
      }
    }

    const priced = await buildOrderItemsPayload(items, prisma)
    if (priced.error) {
      return res.status(400).json({ success: false, message: priced.error })
    }
    const orderItemsData = priced.orderItemsData
    const itemNotes = priced.itemNotes || []

    let customer = null

    if (customerName && customerPhone) {
      customer = await upsertCustomerByPhone({ name: customerName.trim(), phone: customerPhone.trim() })
    }

    const { subTotal, taxAmount, discountAmount, total: orderTotal } = computeOrderTotals({
      subTotal: priced.subTotal,
      taxAmount: priced.taxAmount,
      discountAmount: discountAmountInput,
    })
    const parsedDiscountValue = Math.max(0, Number(discountValue) || 0)
    const requestedStatus = req.body.status || 'pending'
    if (!ALL_ORDER_STATUSES.includes(requestedStatus) || SALE_ORDER_STATUSES.includes(requestedStatus)) {
      return res.status(400).json({ success: false, message: `Invalid initial order status "${requestedStatus}"` })
    }
    const createdAt = req.body.createdAt ? new Date(req.body.createdAt) : new Date()

    const isPosOrStaff = (req.body.source || 'pos') !== 'mobile'
    const activeSession = await getActiveSession(createdAt)

    if (!activeSession && isPosOrStaff) {
      return res.status(403).json({
        success: false,
        message: 'Ma jiro Session furan. Waa inaad marka hore session furtaa si aad dalab u qaaddo!',
        code: 'NO_ACTIVE_SESSION',
      })
    }

    const businessDate = activeSession ? activeSession.sessionDate : await resolveBusinessDate(createdAt)
    const sessionId = activeSession?.id || null

    const order = await prisma.order.create({
      data: {
        sessionId,
        orderType: type || 'dine-in',
        tableId: tableId ? Number(tableId) : null,
        addressId: addressId ? Number(addressId) : null,
        customerId: customer?.id || null,
        userId: req.user?.id || null,
        customerName,
        customerPhone,
        notes,
        subTotal,
        taxAmount,
        discountAmount,
        discountType: discountAmount > 0 ? (discountType || null) : null,
        discountValue: discountAmount > 0 ? parsedDiscountValue : 0,
        total: orderTotal,
        status: requestedStatus,
        source: req.body.source || 'pos',
        createdAt,
        businessDate,
        orderitem: {
          create: orderItemsData
        }
      },
      include: {
        table: true,
        address: true,
        orderitem: { 
          include: { 
            menuitem: {
              select: {
                id: true,
                name: true,
                price: true,
                costPrice: true,
                tax: true,
                categoryId: true,
                isAvailable: true
              }
            } 
          } 
        }
      }
    })

    await saveOrderItemNotes(order.id, itemNotes)

    // Table stays active/inactive only — no separate "occupied" status
    // (orders track table usage; admin sets inactive to disable a table)

    /* 
    await prisma.orderStatusHistory.create({
      data: {
        orderId: order.id,
        status: 'pending'
      }
    })
    */

    if (order.status === 'pending' || order.status === 'paid') {
      await notifyNewOrder(order, req.user?.id)
    }

    await logAudit({ userId: req.user?.id, action: 'Created', entity: 'Order', entityId: order.id, description: `Created order #${order.id} for table ${table?.number || 'N/A'}` })

    clearOrderListCache()

    res.status(201).json({
      success: true,
      data: order
    })

  } catch (error) {
    res.status(500).json({ success: false, message: error.message })
  }
}

/**
 * POS checkout — create order + payment in one request (faster than two round trips).
 */
export const createPosCheckout = async (req, res) => {
  try {
    const {
      tableId,
      addressId,
      type,
      customerName,
      customerPhone,
      notes,
      items,
      discountAmount: discountAmountInput,
      discountType,
      discountValue,
      paymentMethod,
      paymentPhone,
      providerName,
    } = req.body

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'items are required' })
    }

    if (!paymentMethod) {
      return res.status(400).json({ success: false, message: 'paymentMethod is required' })
    }

    if (type === 'delivery' && !addressId) {
      return res.status(400).json({ success: false, message: 'addressId is required for delivery orders' })
    }

    if (tableId) {
      const table = await prisma.table.findUnique({ where: { id: Number(tableId) } })
      if (!table) {
        return res.status(404).json({ success: false, message: 'Table not found' })
      }
    }

    const priced = await buildOrderItemsPayload(items, prisma, { allowOverrides: true })
    if (priced.error) {
      return res.status(400).json({ success: false, message: priced.error })
    }
    const { orderItemsData, itemNotes = [] } = priced

    let customer = null
    if (customerName && customerPhone) {
      customer = await upsertCustomerByPhone({ name: customerName.trim(), phone: customerPhone.trim() })
    }

    const { subTotal, taxAmount, discountAmount, total: orderTotal } = computeOrderTotals({
      subTotal: priced.subTotal,
      taxAmount: priced.taxAmount,
      discountAmount: discountAmountInput,
    })
    const parsedDiscountValue = Math.max(0, Number(discountValue) || 0)

    // Session check BEFORE charging the customer's wallet: never take money
    // for an order we are going to reject.
    const paidCreatedAt = req.body.createdAt ? new Date(req.body.createdAt) : new Date()
    const isPosOrStaff = (req.body.source || 'pos') !== 'mobile'
    const activeSession = await getActiveSession(paidCreatedAt)
    if (!activeSession && isPosOrStaff) {
      return res.status(403).json({
        success: false,
        message: 'Ma jiro Session furan. Waa inaad marka hore session furtaa si aad dalab u qaaddo!',
        code: 'NO_ACTIVE_SESSION',
      })
    }

    const method = String(paymentMethod).toLowerCase()
    let phone = paymentPhone?.trim() || customerPhone?.trim() || null
    const internalRef = generateInternalRef()

    if (method === 'premier_wallet' && !phone) {
      return res.status(400).json({ success: false, message: 'Phone required for Premier Wallet payment' })
    }

    let waafiResponse = null
    if (method === 'premier_wallet') {
      try {
        phone = normalizeWaafiPhone(phone)
      } catch (phoneErr) {
        return res.status(400).json({ success: false, message: phoneErr.message })
      }

      waafiResponse = await sendWaafiPayment({
        transactionId: internalRef,
        accountNo: phone,
        amount: orderTotal,
        description: 'Bloom Cafe – POS Order',
      })

      if (!waafiResponse.isSuccess) {
        return res.status(402).json({
          success: false,
          message: waafiResponse.userMessage,
          code: waafiResponse.responseCode,
        })
      }
    }

    const paidBusinessDate = activeSession ? activeSession.sessionDate : await resolveBusinessDate(paidCreatedAt)
    const sessionId = activeSession?.id || null

    const order = await prisma.order.create({
      data: {
        sessionId,
        orderType: type || 'dine-in',
        tableId: tableId ? Number(tableId) : null,
        addressId: addressId ? Number(addressId) : null,
        customerId: customer?.id || null,
        userId: req.user?.id || null,
        customerName,
        customerPhone,
        notes,
        subTotal,
        taxAmount,
        discountAmount,
        discountType: discountAmount > 0 ? discountType || null : null,
        discountValue: discountAmount > 0 ? parsedDiscountValue : 0,
        total: orderTotal,
        // Dine-in, takeaway, and delivery paid at POS are finished sales.
        // Mobile orders keep pending → preparing → ready → served.
        status: (req.body.source || 'pos') !== 'mobile' ? 'served' : 'pending',
        source: req.body.source || 'pos',
        createdAt: paidCreatedAt,
        businessDate: paidBusinessDate,
        orderitem: { create: orderItemsData },
        payment: {
          create: {
            amount: orderTotal,
            method: method === 'premier_wallet' ? 'waafi' : method,
            phone,
            providerName: providerName?.trim() || null,
            status: 'paid',
            internalRef,
            providerRef: waafiResponse?.referenceId || null,
            paidAt: new Date(),
          },
        },
      },
      select: {
        id: true,
        total: true,
        subTotal: true,
        taxAmount: true,
        status: true,
        tableId: true,
        notes: true,
      },
    })

    await saveOrderItemNotes(order.id, itemNotes)
    await processCompletedPOSOrderSafely(order.id, 'POS checkout payment')

    clearOrderListCache()
    emitPaymentSuccess(order)

    res.status(201).json({
      success: true,
      data: {
        id: order.id,
        total: order.total,
        subTotal: order.subTotal,
        taxAmount: order.taxAmount,
        status: order.status,
        notes: order.notes,
      },
    })

    void Promise.all([
      order.tableId && !MOBILE_WALLET_METHODS.includes(method)
        ? prisma.table.update({
            where: { id: order.tableId },
            data: { status: 'active' },
          }).then(() => clearTablesCache())
        : Promise.resolve(),
      prisma.order
        .findUnique({
          where: { id: order.id },
          include: { table: true, orderitem: true },
        })
        .then((fullOrder) =>
          fullOrder ? notifyNewOrder(fullOrder, req.user?.id) : Promise.resolve()
        ),
      logAudit({
        userId: req.user?.id,
        action: 'Created',
        entity: 'Order',
        entityId: order.id,
        description: `Checkout order #${order.id}`,
      }),
    ]).catch((err) => console.error('Post-checkout side effects:', err))
  } catch (error) {
    res.status(500).json({ success: false, message: error.message })
  }
}

///////////////////////////////////////////////////////////////

/**
 * 🔥 UPDATE ORDER STATUS (FULL + SOCKET)
 */
export const updateOrderStatus = async (req, res) => {
  try {
    const { id } = req.params
    const { status } = req.body

    if (!ALL_ORDER_STATUSES.includes(status)) {
      return res.status(400).json({ success: false, message: `Invalid status "${status}". Allowed: ${ALL_ORDER_STATUSES.join(', ')}` })
    }

    const order = await prisma.order.findUnique({
      where: { id: Number(id) },
      include: { table: true, customer: true, payment: true }
    })

    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' })
    }
    if (order.status === 'cancelled' && status !== 'cancelled') {
      return res.status(400).json({ success: false, message: 'A cancelled order cannot be re-opened. Create a new order instead.' })
    }

    const userRole = req.user?.role?.toLowerCase()

    if (userRole === 'kitchen' || userRole === 'pos') {
      const isTakeaway = order.orderType === 'takeaway'
      const directServeAllowed =
        isTakeaway &&
        (order.status === 'pending' || order.status === 'paid') &&
        status === 'served'

      const kitchenAllowed =
        (order.status === 'pending' && (status === 'preparing' || status === 'served')) ||
        (order.status === 'paid' && (status === 'preparing' || status === 'served')) ||
        (order.status === 'preparing' && (status === 'ready' || status === 'served')) ||
        (order.status === 'ready' && status === 'served') ||
        directServeAllowed

      if (!kitchenAllowed) {
        return res.status(400).json({
          success: false,
          message:
            userRole === 'pos'
              ? 'POS can move pending/paid → preparing, preparing → ready, or mark orders as served'
              : 'Kitchen can move orders to preparing, ready, or served',
        })
      }
    }

    if (userRole === 'waiter') {
      const allowed = order.status === 'ready' && status === 'served'
      if (!allowed) {
        return res.status(400).json({
          success: false,
          message: 'Waiter can only mark ready orders as served',
        })
      }
    }

    const updatedOrder = await prisma.order.update({
      where: { id: order.id },
      data: { status },
      include: {
        table: true,
        customer: true,
        orderitem: { include: { menuitem: true } }
      }
    })

    if (SALE_ORDER_STATUSES.includes(status)) {
      // Posts to accounting only if the payment is also paid (served + paid = sale).
      await processCompletedPOSOrderSafely(updatedOrder.id, 'order served')
    }

    if (status === 'cancelled' && order.status !== 'cancelled') {
      // Money already taken -> mark refunded and reverse the posted journal entry.
      if (order.payment?.status === 'paid') {
        await prisma.payment.update({ where: { id: order.payment.id }, data: { status: 'refunded' } })
      }
      await reversePOSOrderAccounting(updatedOrder.id, { reason: `Order #${updatedOrder.id} cancelled` })
        .catch((err) => console.error(`POS accounting reversal failed for order ${updatedOrder.id}:`, err))
    }
    clearReportCache()

    /*
    await prisma.orderStatusHistory.create({
      data: {
        orderId: order.id,
        status
      }
    })
    */

    if (status === 'ready') {
      await notifyOrderReady(updatedOrder, req.user?.id)
    } else if (updatedOrder.userId) {
      await notifyCustomerOrderStatus(updatedOrder, order.status)
    }

    // 🔥 TABLE FREE
    if ((status === 'served' || status === 'cancelled') && order.tableId) {
      await prisma.table.update({
        where: { id: order.tableId },
        data: { status: 'active' }
      })
      clearTablesCache()
    }

    // 🔥 SOCKET → WAITER/KITCHEN
    emitOrderUpdate(updatedOrder)

    logAudit({ userId: req.user?.id, action: 'Status Changed', entity: 'Order', entityId: updatedOrder.id, description: `Order #${updatedOrder.id} status changed to "${status}"` })

    clearOrderListCache()

    res.status(200).json({
      success: true,
      data: updatedOrder
    })
  } catch (error) {
    res.status(500).json({ success: false, message: error.message })
  }
}

/**
 * 🔥 UPDATE ORDER DETAILS (ITEMS, TABLE, ETC)
 */
export const updateOrder = async (req, res) => {
  try {
    const { id } = req.params
    const { tableId, addressId, type, customerName, customerPhone, notes, items } = req.body

    const orderId = Number(id)
    if (isNaN(orderId)) {
      return res.status(400).json({ success: false, message: 'Invalid order id' })
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'items are required' })
    }

    const existingOrder = await prisma.order.findUnique({
      where: { id: orderId },
      include: { payment: true },
    })

    if (!existingOrder) {
      return res.status(404).json({ success: false, message: 'Order not found' })
    }

    // Paid / served / posted orders are financial records: editing their items
    // would make reports, the cash drawer and accounting disagree.
    if (existingOrder.payment?.status === 'paid' || existingOrder.accountingStatus === 'posted'
      || SALE_ORDER_STATUSES.includes(existingOrder.status) || existingOrder.status === 'cancelled') {
      return res.status(409).json({
        success: false,
        message: 'Order-kan lacag ayaa laga qaatay ama waa la xiray, wax lagama beddeli karo. Cancel garee oo order cusub samee.',
      })
    }

    const priced = await buildOrderItemsPayload(items, prisma)
    if (priced.error) {
      return res.status(400).json({ success: false, message: priced.error })
    }
    const totals = computeOrderTotals({
      subTotal: priced.subTotal,
      taxAmount: priced.taxAmount,
      discountAmount: existingOrder.discountAmount,
    })
    const orderItemsData = priced.orderItemsData
    const itemNotes = priced.itemNotes || []

    // Update customer if needed
    let customer = null
    if (customerName && customerPhone) {
      customer = await upsertCustomerByPhone({ name: customerName.trim(), phone: customerPhone.trim() })
    }

    // Replace items and totals atomically
    const [, updatedOrder] = await prisma.$transaction([
      prisma.orderitem.deleteMany({ where: { orderId } }),
      prisma.order.update({
      where: { id: orderId },
      data: {
        orderType: type || existingOrder.orderType,
        tableId: tableId ? Number(tableId) : existingOrder.tableId,
        addressId: addressId ? Number(addressId) : existingOrder.addressId,
        customerId: customer?.id || existingOrder.customerId,
        customerName: customerName || existingOrder.customerName,
        customerPhone: customerPhone || existingOrder.customerPhone,
        notes: notes || existingOrder.notes,
        subTotal: totals.subTotal,
        taxAmount: totals.taxAmount,
        discountAmount: totals.discountAmount,
        total: totals.total,
        orderitem: {
          create: orderItemsData
        }
      },
      include: orderListInclude,
      }),
    ])

    await saveOrderItemNotes(updatedOrder.id, itemNotes)
    emitOrderUpdate(updatedOrder)

    logAudit({ userId: req.user?.id, action: 'Updated', entity: 'Order', entityId: updatedOrder.id, description: `Updated order #${updatedOrder.id}` })

    clearOrderListCache()

    res.status(200).json({
      success: true,
      data: updatedOrder
    })
  } catch (error) {
    console.error('Update Order Error:', error)
    res.status(500).json({ success: false, message: error.message })
  }
}


///////////////////////////////////////////////////////////////

const orderUserInclude = {
  user: {
    select: {
      id: true,
      fullName: true,
      role: { select: { id: true, name: true } },
    },
  },
}

const orderListInclude = {
  // How the order was paid — receipts print this (never assume cash).
  payment: { select: { method: true, providerName: true, status: true, amount: true } },
  table: {
    select: {
      id: true,
      number: true,
    },
  },
  address: true,
  ...orderUserInclude,
  posSession: {
    select: {
      id: true,
      sessionDate: true,
      startTime: true,
      endTime: true,
      status: true,
    },
  },
  orderitem: {
    include: {
      menuitem: {
        select: {
          id: true,
          name: true,
          price: true,
          costPrice: true,
          tax: true,
          categoryId: true,
          isAvailable: true,
          imageUrl: true,
          description: true,
        },
      },
    },
  },
}

const orderListLightInclude = {
  // How the order was paid — receipts print this (never assume cash).
  payment: { select: { method: true, providerName: true, status: true, amount: true } },
  table: {
    select: {
      id: true,
      number: true,
    },
  },
  address: {
    select: { id: true, street: true, district: true, name: true, phone: true },
  },
  ...orderUserInclude,
  posSession: {
    select: {
      id: true,
      sessionDate: true,
      startTime: true,
      endTime: true,
      status: true,
    },
  },
  orderitem: {
    include: {
      menuitem: {
        select: { id: true, name: true, price: true, imageUrl: true, tax: true },
      },
    },
  },
}

/**
 * Lightweight queue counts for POS header badges (no full order payload).
 */
export const getOrderQueueCounts = async (req, res) => {
  try {
    const role = req.user?.role?.toLowerCase()
    if (role !== 'pos' && role !== 'admin' && role !== 'manager') {
      return res.status(403).json({ success: false, message: 'Access denied' })
    }

    const [kitchenCount, readyCount] = await Promise.all([
      prisma.order.count({
        where: { status: { in: ['pending', 'paid', 'preparing'] } },
      }),
      prisma.order.count({
        where: {
          status: 'ready',
          tableId: { not: null },
        },
      }),
    ])

    res.json({
      success: true,
      data: { kitchenCount, readyCount },
    })
  } catch (error) {
    console.error('Get Order Queue Counts Error:', error)
    res.status(500).json({ success: false, message: error.message })
  }
}

/**
 * 🔥 GET ALL ORDERS
 */
export const getAllOrders = async (req, res) => {
  try {
    const cacheKey = orderListCacheKey(req)
    const now = Date.now()
    const cached = orderListCache.get(cacheKey)

    if (cached && now - cached.at < ORDER_LIST_TTL_MS) {
      return res.json({ success: true, data: cached.data })
    }

    const pending = orderListInflight.get(cacheKey)
    if (pending) {
      const orders = await pending
      return res.json({ success: true, data: orders })
    }

    const { status, onlyMine, readyPickup, startDate, endDate, sessionId } = req.query
    const isWaiterHistory = req.query.waiterHistory === 'true'

    const where = {}
    if (status) where.status = status
    if (sessionId) {
      where.sessionId = Number(sessionId)
    } else if (startDate || endDate) {
      const dateKey = /^\d{4}-\d{2}-\d{2}$/
      if ((!startDate || dateKey.test(startDate)) && (!endDate || dateKey.test(endDate))) {
        // Same rule as the reports: filter on the order's business day (ends 04:00 AM).
        where.businessDate = {
          gte: dateFromKey(startDate || endDate),
          lte: dateFromKey(endDate || startDate),
        }
      } else {
        const createdAt = {}
        if (startDate) {
          const start = new Date(startDate)
          if (Number.isNaN(start.getTime())) {
            return res.status(400).json({ success: false, message: 'Invalid startDate' })
          }
          createdAt.gte = start
        }
        if (endDate) {
          const end = new Date(endDate)
          if (Number.isNaN(end.getTime())) {
            return res.status(400).json({ success: false, message: 'Invalid endDate' })
          }
          createdAt.lte = end
        }
        where.createdAt = createdAt
      }
    }

    const userRole = req.user?.role?.toLowerCase()
    let useLightInclude = false
    let takeLimit

    if (userRole === 'waiter' && readyPickup === 'true') {
      where.status = 'ready'
      where.orderType = 'dine-in'
      useLightInclude = true
      takeLimit = 80
    } else if (userRole === 'pos' && req.query.kitchenQueue === 'true') {
      const includeServed = req.query.includeServed === 'true'
      where.status = includeServed
        ? { in: ['pending', 'paid', 'preparing', 'ready', 'served', 'cancelled', 'completed'] }
        : { in: ['pending', 'paid', 'preparing', 'ready'] }
      useLightInclude = true
      takeLimit = includeServed ? 200 : 150
    } else if (userRole === 'pos' && req.query.posQueue === 'true') {
      where.orderType = { in: ['takeaway', 'delivery'] }
      where.status = { in: ['pending', 'paid', 'preparing', 'ready'] }
      useLightInclude = true
      takeLimit = 120
    } else if (userRole === 'pos' && readyPickup === 'true') {
      where.status = 'ready'
      where.orderType = { in: ['takeaway', 'delivery'] }
      useLightInclude = true
      takeLimit = 80
    } else if (userRole === 'waiter' && isWaiterHistory) {
      where.userId = req.user.id
      where.status = 'served'
      useLightInclude = true
      takeLimit = parseOrderLimit(req, 100)
    } else if (userRole === 'kitchen') {
      where.status = { in: ['pending', 'paid', 'preparing', 'ready'] }
      useLightInclude = true
      takeLimit = parseOrderLimit(req, 100)
    } else {
      // POS cashiers only ever see their own orders in lists (dashboard, recent receipts, held);
      // the shared kitchen/pickup queues above stay visible to the whole shift.
      const ownOrdersOnly = ['client', 'customer', 'waiter', 'pos', 'cashier']
      if (ownOrdersOnly.includes(userRole)) {
        where.userId = req.user.id
      } else if (onlyMine === 'true' && req.user?.id) {
        where.userId = req.user.id
      }
      useLightInclude = true
      takeLimit = parseOrderLimit(req, 80)
    }

    const fifoQueue =
      userRole === 'kitchen' ||
      (userRole === 'pos' &&
        (req.query.kitchenQueue === 'true' || req.query.posQueue === 'true'))

    const fetchPromise = prisma.order
      .findMany({
        where,
        include: useLightInclude ? orderListLightInclude : orderListInclude,
        orderBy: { createdAt: fifoQueue ? 'asc' : 'desc' },
        ...(takeLimit ? { take: takeLimit } : {}),
      })
      .then((orders) => {
        orderListCache.set(cacheKey, { data: orders, at: Date.now() })
        orderListInflight.delete(cacheKey)
        return orders
      })
      .catch((err) => {
        orderListInflight.delete(cacheKey)
        throw err
      })

    orderListInflight.set(cacheKey, fetchPromise)
    const orders = await fetchPromise
    await attachOrderItemNotes(orders)

    res.json({ success: true, data: orders })
  } catch (error) {
    console.error('Get All Orders Error:', error)
    res.status(500).json({ success: false, message: error.message })
  }
}

/**
 * 🔥 GET ORDER BY ID
 */
export const getOrderById = async (req, res) => {
  const order = await prisma.order.findUnique({
    where: { id: Number(req.params.id) },
    include: {
      ...orderListInclude,
      payment: {
        select: {
          method: true,
          providerName: true,
          amount: true,
          status: true,
          paidAt: true,
          internalRef: true,
        },
      },
    },
  })

  if (!order) return res.status(404).json({ success: false })
  await attachOrderItemNotes(order)

  res.json({ success: true, data: order })
}

/**
 * 🔥 DELETE ORDER
 */
export const deleteOrder = async (req, res) => {
  try {
    const id = Number(req.params.id)
    const order = await prisma.order.findUnique({ where: { id }, include: { payment: true } })
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' })

    // Only open, unpaid orders may be deleted. Anything paid, served or posted is a
    // financial record – cancel it instead (cancel refunds + reverses the journal).
    if (order.payment?.status === 'paid' || order.journalEntryId || SALE_ORDER_STATUSES.includes(order.status)) {
      return res.status(409).json({ success: false, message: 'Order-kan lacag ayaa laga qaatay ama accounting ayuu galay – tirtir ma noqon karo, cancel garee.' })
    }

    await prisma.$transaction([
      prisma.payment.deleteMany({ where: { orderId: id } }),
      prisma.orderitem.deleteMany({ where: { orderId: id } }),
      prisma.order.delete({ where: { id } }),
    ])

    logAudit({ userId: req.user?.id, action: 'Deleted', entity: 'Order', entityId: id, description: `Deleted order #${id}` })
    clearOrderListCache()
    clearReportCache()
    res.json({ success: true })
  } catch (error) {
    res.status(500).json({ success: false, message: error.message })
  }
}

export const getOrdersByTable = async (req, res) => {
  try {
    const { tableId } = req.params

    const id = Number(tableId)

    if (isNaN(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid table id'
      })
    }

    const orders = await prisma.order.findMany({
      where: { tableId: id },
      include: {
        table: true,
        customer: true,
        orderitem: {
          include: { 
            menuitem: {
              select: {
                id: true,
                name: true,
                price: true,
                costPrice: true,
                tax: true,
                categoryId: true,
                isAvailable: true,
                imageUrl: true,
                description: true,
              }
            } 
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    })

    res.json({
      success: true,
      data: orders
    })

  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    })
  }
}
