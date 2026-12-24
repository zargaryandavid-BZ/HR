import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { HOURS_PER_WORK_DAY } from "@/lib/accrual/constants";
import { resolveAccrualPolicy } from "@/lib/accrual/resolve-policy";

type DbClient = Prisma.TransactionClient | typeof prisma;

type PrevBalance = {
  balanceHours: number;
  usedDays: number;
  pendingDays: number;
  accrualHoursWorked: number;
};

const isAccrued = (t: { accrualType: string; slug: string | null }) =>
  t.accrualType === "ACCRUED" && (t.slug === "pto" || t.slug === "sick");

/** Unused hours left at the end of a year: earned minus taken and booked leave */
export function unusedHours(prev: PrevBalance): number {
  return Math.max(0, prev.balanceHours - (prev.usedDays + prev.pendingDays) * HOURS_PER_WORK_DAY);
}

/**
 * Balance for a year that was opened with a carry-over: what came over on Jan 1
 * plus what was earned since, never above the earning cap.
 * Hours worked are lifetime totals, so the year's share is the part above last year's.
 */
export function balanceWithCarryOver({
  lifetimeHoursWorked,
  lastYearHoursWorked,
  startBalance,
  hoursWorkedPerAccrual,
  hoursEarnedPerAccrual,
  cap,
}: {
  lifetimeHoursWorked: number;
  lastYearHoursWorked: number;
  startBalance: number;
  hoursWorkedPerAccrual: number;
  hoursEarnedPerAccrual: number;
  cap: number;
}): number {
  const workedThisYear = Math.max(0, lifetimeHoursWorked - lastYearHoursWorked);
  const earned = (workedThisYear / hoursWorkedPerAccrual) * hoursEarnedPerAccrual;
  return Math.min(cap, Math.max(startBalance, startBalance + earned));
}

/** Last year's PTO/sick row for this person, if there is one */
export function previousYearBalance(employeeId: string, leaveTypeId: string, year: number, db: DbClient = prisma) {
  return db.leaveBalance.findUnique({
    where: { employeeId_leaveTypeId_year: { employeeId, leaveTypeId, year: year - 1 } },
  });
}

/**
 * Create a person's balance rows for `year` for every active leave type that has none yet.
 * PTO and sick start with last year's unused hours (carried over in full, up to the earning cap);
 * other types start at their yearly allowance. Safe to run more than once.
 * Returns what was created, for logging.
 */
export async function openLeaveYearForEmployee(
  employeeId: string,
  year: number,
  db: DbClient = prisma
): Promise<Array<{ leaveType: string; carriedHours: number | null }>> {
  const [leaveTypes, existing, previous, employee] = await Promise.all([
    db.leaveType.findMany({
      where: { isActive: true },
      select: { id: true, name: true, slug: true, accrualType: true, defaultDays: true },
    }),
    db.leaveBalance.findMany({ where: { employeeId, year }, select: { leaveTypeId: true } }),
    db.leaveBalance.findMany({ where: { employeeId, year: year - 1 } }),
    db.employee.findUnique({
      where: { id: employeeId },
      select: { position: { include: { accrualPolicy: true } } },
    }),
  ]);
  const have = new Set(existing.map((b) => b.leaveTypeId));
  const policy = resolveAccrualPolicy(employee);
  const created: Array<{ leaveType: string; carriedHours: number | null }> = [];

  for (const type of leaveTypes) {
    if (have.has(type.id)) continue;
    const prev = previous.find((b) => b.leaveTypeId === type.id);
    const accrued = isAccrued(type);
    const cap = type.slug === "pto" ? policy.ptoAccrualCapHours : policy.sickAccrualCapHours;
    const carried = accrued && prev ? Math.min(cap, unusedHours(prev)) : null;

    try {
      await db.leaveBalance.create({
        data: accrued
          ? {
              employeeId,
              leaveTypeId: type.id,
              year,
              allowance: (carried ?? 0) / HOURS_PER_WORK_DAY,
              balanceHours: carried ?? 0,
              yearStartBalance: carried ?? 0,
              // Lifetime hours already counted last year; this year earns on hours above it
              accrualHoursWorked: prev?.accrualHoursWorked ?? 0,
              accrualHoursEarned: 0,
            }
          : { employeeId, leaveTypeId: type.id, year, allowance: type.defaultDays },
      });
    } catch (error) {
      // Someone else opened it at the same moment
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") continue;
      throw error;
    }

    if (carried !== null && prev) {
      await db.leaveAccrualLog.create({
        data: {
          employeeId,
          leaveTypeId: type.id,
          type: "YEAR_END_ROLLOVER",
          hoursEarned: 0,
          balanceAfter: carried,
          note: `New year ${year}: ${carried.toFixed(2)} unused hrs carried over in full from ${year - 1}`,
        },
      });
    }
    created.push({ leaveType: type.name, carriedHours: carried });
  }
  return created;
}
