import { processCompletedPOSOrder } from './src/modules/accounting/services/posOrderAccounting.service.js';
import prisma from './src/config/db.js';

async function main() {
  console.log('Testing order 2047...');
  const res = await processCompletedPOSOrder(2047);
  console.log('Result for order 2047:', res);
  await prisma.$disconnect();
}

main().catch(console.error);
