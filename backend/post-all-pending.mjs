import prisma from './src/config/db.js';
import { processCompletedPOSOrder } from './src/modules/accounting/services/posOrderAccounting.service.js';

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function processWithRetry(orderId, maxRetries = 3) {
  let attempt = 0;
  while (attempt < maxRetries) {
    try {
      return await processCompletedPOSOrder(orderId);
    } catch (err) {
      attempt++;
      const isConnError = err.message && (
        err.message.includes('Can\'t reach database server') ||
        err.message.includes('Connection closed') ||
        err.message.includes('P1001') ||
        err.message.includes('P1017') ||
        err.message.includes('timeout')
      );
      if (isConnError && attempt < maxRetries) {
        console.warn(`[Retry ${attempt}/${maxRetries}] Network glitch on order ${orderId}, waiting 2s...`);
        await sleep(2000);
      } else {
        throw err;
      }
    }
  }
}

async function main() {
  console.log('Fetching all eligible completed POS orders that need accounting posting...');

  const orders = await prisma.order.findMany({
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
      businessDate: true
    },
    orderBy: { id: 'asc' }
  });

  console.log(`Found ${orders.length} orders requiring accounting posting.`);

  let successCount = 0;
  let failCount = 0;
  const failures = [];

  for (let i = 0; i < orders.length; i++) {
    const o = orders[i];
    try {
      const res = await processWithRetry(o.id);
      if (res.status === 'posted' || res.status === 'already_posted' || res.status === 'zero_total') {
        successCount++;
      } else {
        failCount++;
        failures.push({ id: o.id, status: res.status });
      }
    } catch (err) {
      failCount++;
      failures.push({ id: o.id, error: err.message });
      console.error(`Order ${o.id} failed:`, err.message);
    }

    if ((i + 1) % 25 === 0 || i === orders.length - 1) {
      console.log(`Progress: ${i + 1} / ${orders.length} (Success: ${successCount}, Failed: ${failCount})`);
    }
  }

  console.log('\n================ BATCH SYNC COMPLETED ================');
  console.log(`Total Orders: ${orders.length}`);
  console.log(`Successfully Posted: ${successCount}`);
  console.log(`Failed: ${failCount}`);
  if (failures.length > 0) {
    console.log('Failed Orders sample:', failures.slice(0, 10));
  }

  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error('Fatal error:', e);
  await prisma.$disconnect();
  process.exit(1);
});
