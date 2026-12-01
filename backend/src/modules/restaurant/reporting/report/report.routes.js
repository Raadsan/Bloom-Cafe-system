import express from 'express'
import {
  getDashboardSummary,
  getDashboardInit,
  getRevenueReport,
  getTopSellingItems,
  getTablePerformanceReport,
  getDailyReport,
  getMonthlyReport,
  getStaffPerformanceReport,
  getFinanceReport,
  getWeeklyAnalytics,
  getOrdersReport,
  getClientsReport,
  getSessionsList,
  clearReportCache
} from './report.controller.js'
import { getReconciliationReport, postPendingSalesToAccounting } from './reconciliation.controller.js'
import { protect, checkPermission } from '../../../../middlewares/authMiddleware.js'

const router = express.Router()

// POS cashiers use the daily report and the shift list on their own Orders/Payments pages.
// They don't hold the '/report' menu permission; getDailyReport limits them to their own orders.
const POS_REPORT_ROLES = new Set(['pos', 'cashier'])
const reportOrPos = (permissionType) => {
  const check = checkPermission('/report', permissionType)
  return (req, res, next) =>
    POS_REPORT_ROLES.has(String(req.user?.role || '').toLowerCase()) ? next() : check(req, res, next)
}

// Admin and Manager share the dashboard summary
router.get('/summary', protect, getDashboardSummary)
router.get('/dashboard-init', protect, getDashboardInit)
router.get('/revenue', protect, checkPermission('/report', 'canView'), getRevenueReport)
router.get('/top-items', protect, checkPermission('/report', 'canView'), getTopSellingItems)
router.get('/table-performance', protect, checkPermission('/report', 'canView'), getTablePerformanceReport)
router.get('/daily', protect, reportOrPos('canView'), getDailyReport)
router.get('/monthly', protect, checkPermission('/report', 'canView'), getMonthlyReport)
router.get('/staff-performance', protect, checkPermission('/report', 'canView'), getStaffPerformanceReport)
router.get('/finance', protect, checkPermission('/report', 'canView'), getFinanceReport)
router.get('/weekly', protect, checkPermission('/report', 'canView'), getWeeklyAnalytics)
router.get('/orders', protect, checkPermission('/report', 'canView'), getOrdersReport)
router.get('/clients', protect, checkPermission('/report', 'canView'), getClientsReport)
router.get('/reconciliation', protect, checkPermission('/report', 'canView'), getReconciliationReport)
router.post('/reconciliation/post-pending', protect, checkPermission('/report', 'canEdit'), postPendingSalesToAccounting)
router.get('/sessions-list', protect, reportOrPos('canView'), getSessionsList)

export default router
