// backend/src/services/reportService.ts

import { prisma } from '../prisma/client';

/**
 * Generates a simple financial report that compares the restaurant sales
 * (derived from the Order model) with the accounting entries (journal_entries).
 * It returns the totals and the difference which currently shows the $1039 gap.
 */
export async function getAccountingVsRestaurantReport() {
  // --- Restaurant side -----------------------------------------------------
  const orders = await prisma.order.findMany({
    select: { total: true },
  });
  const restaurantRevenue = orders.reduce((sum, o) => sum + (o.total ?? 0), 0);

  // --- Accounting side -----------------------------------------------------
  // The journal_entries table is expected to have a `type` field indicating
  // whether the entry is revenue or expense. Adjust the field name if your
  // schema uses a different column.
  const journalEntries = await prisma.journal_entries.findMany({
    select: { amount: true, type: true },
  });

  const accountingRevenue = journalEntries
    .filter((je) => je.type === 'REVENUE')
    .reduce((sum, je) => sum + (je.amount ?? 0), 0);

  const expenses = journalEntries
    .filter((je) => je.type === 'EXPENSE')
    .reduce((sum, je) => sum + (je.amount ?? 0), 0);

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
