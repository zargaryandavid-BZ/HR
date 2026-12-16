import { prisma } from "@/lib/prisma";

/**
 * Run a clock action while holding a per-employee lock, so two near-simultaneous
 * scans/taps for the same person run one after the other. Without this, both can
 * see "not clocked in" and create two open shifts, or both clock out and credit
 * accrual twice.
 *
 * Uses a Postgres transaction-scoped advisory lock: it is held until `fn` finishes
 * and released automatically, even on error. `fn` may use the normal `prisma`
 * client; other requests for the same employee simply wait for the lock.
 */
export async function withClockLock<T>(employeeId: string, fn: () => Promise<T>): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`clock:${employeeId}`}))`;
      return fn();
    },
    { maxWait: 10_000, timeout: 20_000 }
  );
}
