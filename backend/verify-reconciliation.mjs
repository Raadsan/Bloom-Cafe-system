import prisma from './src/config/db.js';

async function verify() {
  console.log('--- RECONCILIATION AUDIT ---');

  // 1. Check total completed/served/paid orders vs posted orders
  const totalCompleted = await prisma.order.count({
    where: {
      status: { in: ['served', 'completed', 'paid'] },
      payment: { status: 'paid' }
    }
  });

  const totalPosted = await prisma.order.count({
    where: {
      status: { in: ['served', 'completed', 'paid'] },
      payment: { status: 'paid' },
      accountingStatus: 'posted'
    }
  });

  const unpostedOrders = await prisma.order.count({
    where: {
      status: { in: ['served', 'completed', 'paid'] },
      payment: { status: 'paid' },
      accountingStatus: { not: 'posted' }
    }
  });

  console.log(`POS Orders: Total Completed = ${totalCompleted}, Posted = ${totalPosted}, Unposted = ${unpostedOrders}`);

  // 2. October 2026 Audit
  const octStart = new Date('2026-10-01T00:00:00.000Z');
  const octEnd = new Date('2026-10-31T23:59:59.999Z');

  const octPosStats = await prisma.order.aggregate({
    where: {
      businessDate: { gte: octStart, lte: octEnd },
      status: { in: ['served', 'completed', 'paid'] },
      payment: { status: 'paid' }
    },
    _count: { id: true },
    _sum: {
      total: true,
      taxAmount: true,
      subTotal: true,
      discountAmount: true
    }
  });

  console.log('\n--- October 2026 POS Sales ---');
  console.log(`Orders: ${octPosStats._count.id}`);
  console.log(`Gross Total: ${Number(octPosStats._sum.total).toFixed(2)}`);
  console.log(`Subtotal: ${Number(octPosStats._sum.subTotal).toFixed(2)}`);
  console.log(`Tax: ${Number(octPosStats._sum.taxAmount).toFixed(2)}`);
  console.log(`Discount: ${Number(octPosStats._sum.discountAmount).toFixed(2)}`);

  // Accounting Journal Entries for October 2026 (source = POS_ORDER)
  const octJournals = await prisma.journalEntry.aggregate({
    where: {
      entryDate: { gte: octStart, lte: octEnd },
      source: 'POS_ORDER',
      status: 'POSTED'
    },
    _count: { id: true },
    _sum: {
      totalDebit: true,
      totalCredit: true
    }
  });

  console.log('\n--- October 2026 Accounting Journal Entries ---');
  console.log(`Journal Entries: ${octJournals._count.id}`);
  console.log(`Total Debit: ${Number(octJournals._sum.totalDebit).toFixed(2)}`);
  console.log(`Total Credit: ${Number(octJournals._sum.totalCredit).toFixed(2)}`);

  // Accounts summary for October 2026
  const octSalesRevenue = await prisma.journalItem.aggregate({
    where: {
      entry: {
        entryDate: { gte: octStart, lte: octEnd },
        source: 'POS_ORDER',
        status: 'POSTED'
      },
      account: {
        code: '4000' // Sales Revenue
      }
    },
    _sum: {
      credit: true,
      debit: true
    }
  });

  const octVat = await prisma.journalItem.aggregate({
    where: {
      entry: {
        entryDate: { gte: octStart, lte: octEnd },
        source: 'POS_ORDER',
        status: 'POSTED'
      },
      account: {
        code: '2100' // VAT Payable
      }
    },
    _sum: {
      credit: true,
      debit: true
    }
  });

  console.log(`GL Account 4000 (Sales Revenue Credit): ${Number(octSalesRevenue._sum.credit || 0).toFixed(2)}`);
  console.log(`GL Account 2100 (VAT Payable Credit): ${Number(octVat._sum.credit || 0).toFixed(2)}`);

  await prisma.$disconnect();
}

verify().catch(console.error);
