import prisma from './src/config/db.js';
import { processCompletedPOSOrder } from './src/modules/accounting/services/posOrderAccounting.service.js';

async function main() {
  console.log('Finding all eligible completed POS orders that need posting to accounting...');

  const unposted = await prisma.order.findMany({
    where: {
      status: { in: ['served', 'completed', 'paid'] },
      payment: { status: 'paid' },
      OR: [
        { accountingStatus: { not: 'posted' } },
        { journalEntryId: null }
      ]
    },
    select: {
      id: true,
      orderNumber: true,
      total: true,
      businessDate: true,
      createdAt: true
    },
    orderBy: { id: 'asc' }
  });

  console.log(`Found ${unposted.length} orders to post.`);

  let successCount = 0;
  let failCount = 0;
  const errors = [];

  const CONCURRENCY = 5;
  for (let i = 0; i < unposted.length; i += CONCURRENCY) {
    const chunk = unposted.slice(i, i + CONCURRENCY);
    await Promise.all(
      chunk.map(async (o) => {
        try {
          const res = await processCompletedPOSOrder(o.id);
          if (res.status === 'posted' || res.status === 'already_posted' || res.status === 'zero_total') {
            successCount++;
          } else {
            failCount++;
            errors.push({ id: o.id, status: res.status });
          }
        } catch (err) {
          failCount++;
          errors.push({ id: o.id, error: err.message });
        }
      })
    );

    const done = Math.min(i + CONCURRENCY, unposted.length);
    if (done % 50 === 0 || done === unposted.length) {
      console.log(`Progress: ${done} / ${unposted.length} (Success: ${successCount}, Failed: ${failCount})`);
    }
  }

  console.log(`\n================ BATCH SYNC COMPLETED ================`);
  console.log(`Total Processed: ${unposted.length}`);
  console.log(`Successfully Posted: ${successCount}`);
  console.log(`Failed: ${failCount}`);
  if (errors.length > 0) {
    console.log('Sample errors (first 10):', errors.slice(0, 10));
  }

  await prisma.$disconnect();
}

main().catch(console.error);
