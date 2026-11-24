// backend/src/services/reportService.js
// Financial report service - compares restaurant revenue vs accounting entries.

import prisma from '../config/db.js';

/**
 * Generates a report comparing restaurant sales (Order.total)
 * with accounting entries (journal_entries).
 * Returns totals and the difference between the two.
 */
export async function getAccountingVsRestaurantReport() {
  // --- Restaurant side ---------------------------------------------------
  const orders = await prisma.order.findMany({
    select: { total: true },
  });
  const restaurantRevenue = orders.reduce((sum, o) => sum + (Number(o.total) || 0), 0);

  // --- Accounting side ---------------------------------------------------
  // journal_entries must have an `amount` and `type` field ('REVENUE'/'EXPENSE').
  // Adjust field names if your schema uses different column names.
  const journalEntries = await prisma.journal_entries.findMany({
    select: { amount: true, type: true },
  });

  const accountingRevenue = journalEntries
    .filter((je) => je.type === 'REVENUE')
    .reduce((sum, je) => sum + (Number(je.amount) || 0), 0);

  const expenses = journalEntries
    .filter((je) => je.type === 'EXPENSE')
    .reduce((sum, je) => sum + (Number(je.amount) || 0), 0);

  const netProfit = accountingRevenue - expenses;
  const difference = restaurantRevenue - accountingRevenue;

  return {
    restaurantRevenue,
    accountingRevenue,
    expenses,
    netProfit,
    difference,
  };
}
