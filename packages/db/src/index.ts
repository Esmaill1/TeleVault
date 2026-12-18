import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
  __televaultPrisma?: PrismaClient;
};

export const prisma: PrismaClient =
  globalForPrisma.__televaultPrisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.__televaultPrisma = prisma;
}

export * from '@prisma/client';
