import prisma from './src/config/db.js';

async function check() {
  const orders = await prisma.order.findMany({
    where: { id: { in: [3049, 3048, 3047, 3044, 3043] } },
    select: { id: true, orderNumber: true, createdAt: true, businessDate: true }
  });
  console.log("Orders in DB:");
  console.log(orders);

  const rawRows = await prisma.$queryRawUnsafe(`
    SELECT id, orderNumber, 
           createdAt,
           DATE_FORMAT(createdAt, '%Y-%m-%d %H:%i:%s') as rawCreatedAtStr,
           DATE_FORMAT(DATE_ADD(createdAt, INTERVAL 3 HOUR), '%Y-%m-%d %H:%i:%s') as eatStr
    FROM \`order\` 
    WHERE id IN (3049, 3048, 3047, 3044, 3043)
  `);
  console.log("Raw SQL strings:");
  console.table(rawRows);

  const dbTime = await prisma.$queryRawUnsafe(`
    SELECT NOW() as dbNow, UTC_TIMESTAMP() as dbUtc, @@system_time_zone as sysTz, @@time_zone as tz
  `);
  console.log("DB Time info:");
  console.table(dbTime);

  process.exit(0);
}

check().catch(console.error);
