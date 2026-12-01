import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { isDbUnreachableError } from '../utils/dbErrors.js';

const globalForPrisma = globalThis;

function getDatabaseUrl() {
  const url = process.env.DATABASE_URL || '';
  if (!url) return url;

  const defaultLimit = process.env.DATABASE_POOL_LIMIT || '10';

  const params = new URLSearchParams(url.includes('?') ? url.split('?')[1] : '');
  if (!params.has('connection_limit')) params.set('connection_limit', defaultLimit);
  if (!params.has('pool_timeout')) params.set('pool_timeout', '20');
  if (!params.has('connect_timeout')) params.set('connect_timeout', '10');

  const base = url.split('?')[0];
  const query = params.toString();
  return query ? `${base}?${query}` : base;
}

// Errors where the query never reached the database, so retrying is safe
// (no risk of running a write twice): can't reach server (P1001),
// or timed out waiting for a pool connection (P2024).
const MAX_RETRIES = 2;
const isRetryableDbError = (err) =>
  isDbUnreachableError(err) || err?.code === 'P2024' || err?.errorCode === 'P1001';

if (!globalForPrisma.prisma) {
  const base = new PrismaClient({
    datasources: {
      db: { url: getDatabaseUrl() },
    },
  });

  globalForPrisma.prisma = base.$extends({
    query: {
      async $allOperations({ args, query, model, operation }) {
        for (let attempt = 0; ; attempt++) {
          try {
            return await query(args);
          } catch (err) {
            if (!isRetryableDbError(err) || attempt >= MAX_RETRIES) throw err;
            console.warn(`[db] ${err.code || err.errorCode || "unreachable"} on ${model || ''}.${operation}, retry ${attempt + 1}/${MAX_RETRIES}`);
            await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
          }
        }
      },
    },
  });
}

const prisma = globalForPrisma.prisma;

process.on('beforeExit', async () => {
  await prisma.$disconnect().catch(() => {});
});

export default prisma;
