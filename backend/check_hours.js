import prisma from './src/config/db.js';

async function checkHours() {
  const allOrders = await prisma.$queryRawUnsafe(`
    SELECT 
      HOUR(createdAt) as rawHour,
      HOUR(DATE_ADD(createdAt, INTERVAL 3 HOUR)) as eatHour,
      COUNT(*) as cnt
    FROM \`order\`
    GROUP BY rawHour, eatHour
    ORDER BY rawHour
  `);
  console.log("Order distribution by Hour:");
  console.table(allOrders);

  // Check payment paidAt vs order createdAt
  const samplePayments = await prisma.$queryRawUnsafe(`
    SELECT o.id, o.orderNumber, 
           o.createdAt, 
           p.paidAt,
           DATE_FORMAT(o.createdAt, '%Y-%m-%d %H:%i:%s') as oCreated,
           DATE_FORMAT(p.paidAt, '%Y-%m-%d %H:%i:%s') as pPaid
    FROM \`order\` o
    JOIN payment p ON p.orderId = o.id
    ORDER BY o.id DESC
    LIMIT 10
  `);
  console.log("Sample Orders vs Payments:");
  console.table(samplePayments);

  process.exit(0);
}

checkHours().catch(console.error);
