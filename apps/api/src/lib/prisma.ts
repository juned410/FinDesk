import { PrismaClient } from '@prisma/client';

export const prisma = new PrismaClient();

/** Lightweight DB liveness check with a timeout, used by /health. */
export async function checkDatabase(timeoutMs = 3000): Promise<boolean> {
  const timeout = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs));
  const query = prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false);
  return Promise.race([query, timeout]);
}
