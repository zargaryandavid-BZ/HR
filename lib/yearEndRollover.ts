import { prisma } from "@/lib/prisma";
import { openLeaveYearForEmployee } from "@/lib/leave/year-open";

/** The year to open: the cron fires on Dec 31 (UTC), so look a day ahead */
export function rolloverTargetYear(now = new Date()): number {
  return new Date(now.getTime() + 24 * 3600_000).getUTCFullYear();
}

/**
 * Year-end rollover for all active employees.
 * Opens next year's balances from the balances as recorded (no recalculation,
 * so nobody's hours jump on Dec 31): unused PTO and sick carry over in full,
 * up to each earning cap; other leave types start at their yearly allowance.
 * Safe to run more than once: rows that already exist are left alone.
 */
export async function runYearEndRollover(now = new Date()) {
  const year = rolloverTargetYear(now);

  const employees = await prisma.employee.findMany({
    where: { status: "ACTIVE" },
    select: { id: true },
  });

  let opened = 0;
  let carriedHours = 0;
  const failed: string[] = [];

  for (const { id } of employees) {
    try {
      const created = await openLeaveYearForEmployee(id, year);
      opened += created.length;
      carriedHours += created.reduce((sum, c) => sum + (c.carriedHours ?? 0), 0);
    } catch (error) {
      console.error("[year-end-rollover]", id, error);
      failed.push(id);
    }
  }

  return { year, employees: employees.length, balancesOpened: opened, carriedHours, failed };
}
