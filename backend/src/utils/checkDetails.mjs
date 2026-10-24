import prisma from '../config/db.js';

async function checkDetails() {
  const orders = await prisma.order.findMany({
    where: { id: { in: [3036, 3042, 3043, 3044, 3048, 3049] } },
    include: {
      user: { select: { id: true, fullName: true, username: true } },
      orderitem: { include: { menuitem: { select: { name: true } } } },
      payment: true
    }
  });

  orders.forEach(o => {
    const d = new Date(o.createdAt);
    const eat = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Mogadishu', dateStyle: 'short', timeStyle: 'medium' }).format(d);
    console.log(`\nOrder #${o.id} (${o.orderNumber})`);
    console.log(`  createdAt UTC: ${o.createdAt.toISOString()}`);
    console.log(`  EAT Time     : ${eat}`);
    console.log(`  businessDate : ${o.businessDate ? o.businessDate.toISOString().slice(0, 10) : 'null'}`);
    console.log(`  User         : ${o.user?.fullName || o.user?.username}`);
    console.log(`  Payment      : ${o.payment?.method} ($${o.payment?.amount}) paidAt: ${o.payment?.paidAt?.toISOString()}`);
    console.log(`  Items        : ${(o.orderitem || []).map(i => `${i.quantity}x ${i.menuitem?.name}`).join(', ')}`);
  });
  process.exit(0);
}

checkDetails().catch(console.error);
