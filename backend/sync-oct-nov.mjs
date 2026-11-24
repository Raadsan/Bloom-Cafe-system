import prisma from './src/config/db.js';
import { processCompletedPOSOrder } from './src/modules/accounting/services/posOrderAccounting.service.js';

async function main() {
  console.log('Fetching unposted completed orders for October & November 2026...');

  const orders = await prisma.order.findMany({
    where: {
      businessDate: { gte: new Date('2026-10-01'), lte: new Date('2026-11-30') },
      status: { in: ['served', 'completed', 'paid'] },
      accountingStatus: { not: 'posted' }
    },
    select: { id: true, businessDate: true, total: true },
    orderBy: { id: 'asc' }
  });

  console.log(`Found ${orders.length} orders to post for Oct & Nov.`);

  let success = 0;
  let failed = 0;

  for (let i = 0; i < orders.length; i++) {
    const o = orders[i];
    try {
      const res = await processCompletedPOSOrder(o.id);
      if (res.status === 'posted' || res.status === 'already_posted' || res.status === 'zero_total') {
        success++;
      } else {
        failed++;
        console.warn(`Order ${o.id}: status=${res.status}`);
      }
    } catch (err) {
      failed++;
      console.error(`Order ${o.id} failed:`, err.message);
    }

    if ((i + 1) % 25 === 0 || i === orders.length - 1) {
      console.log(`Progress: ${i + 1} / ${orders.length} (Success: ${success}, Failed: ${failed})`);
    }
  }

  console.log('\n--- Sync Finished ---');
  console.log(`Success: ${success}, Failed: ${failed}`);

  await prisma.$disconnect();
}

main().catch(console.error);
