// backend/src/prisma/client.js
// Thin shim that re-exports the shared Prisma client from config/db.js
// so that imports like `import { prisma } from '../prisma/client.js'` work.

import prismaDefault from '../config/db.js';

export const prisma = prismaDefault;
export default prismaDefault;
