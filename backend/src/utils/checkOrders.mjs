import prisma from '../config/db.js';

async function checkOrders() {
  const rawOrders = await prisma.$queryRawUnsafe(`
    SELECT id, orderNumber, 
           createdAt, 
           DATE_FORMAT(createdAt, '%Y-%m-%d %H:%i:%s') as rawCreatedAtStr,
           businessDate,
           DATE_FORMAT(businessDate, '%Y-%m-%d') as rawBusinessDateStr
    FROM \`order\`
    WHERE id IN (3036, 3039, 3042, 3043, 3044, 3048, 3049)
    ORDER BY id ASC
  `);
  console.log('Raw DB Orders:', JSON.stringify(rawOrders, null, 2));
  process.exit(0);
}

checkOrders().catch(console.error);
