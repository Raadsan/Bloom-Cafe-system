import prisma from '../config/db.js';

async function check() {
  const [tz] = await prisma.$queryRawUnsafe('SELECT NOW() as now, UTC_TIMESTAMP() as utc, @@global.time_zone as global_tz, @@session.time_zone as session_tz, @@system_time_zone as sys_tz');
  console.log('MySQL info:', tz);
  console.log('Node process UTC:', new Date().toISOString());
  console.log('Node Intl Mogadishu:', new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Mogadishu', dateStyle: 'full', timeStyle: 'long' }).format(new Date()));
  process.exit(0);
}

check().catch(console.error);
