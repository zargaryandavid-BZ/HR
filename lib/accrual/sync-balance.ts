import type { AccrualPolicy } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { hoursToAllowanceDays, ensureAccrualBalance } from "@/lib/accrual";
import { resolveHoursWorkedForAccrual } from "@/lib/accrual/hours-estimate";
import { resolveAccrualPolicy } from "@/lib/accrual/resolve-policy";
import { balanceWithCarryOver, previousYearBalance } from "@/lib/leave/year-open";

type AccrualPolicyLike = Pick<
  AccrualPolicy,
  "hoursWorkedPerAccrual" | "hoursEarnedPerAccrual" | "ptoAccrualCapHours" | "sickAccrualCapHours"
>;

function calculateEarnedHours(totalHoursWorked: number, policy: AccrualPolicyLike): number {
  return (totalHoursWorked / policy.hoursWorkedPerAccrual) * policy.hoursEarnedPerAccrual;
}

/**
 * Recalculate PTO/sick balanceHours from hours worked (time entries or schedule estimate).
 * Leave usage is tracked separately via usedDays/pendingDays on approved/pending requests.
 */
export async function syncAccrualBalancesFromHoursWorked(
  employeeId: string,
  year = new Date().getFullYear()
): Promise<void> {
  const employee = await prisma.employee.findUnique({
    where: { id: employeeId },
    select: { position: { include: { accrualPolicy: true } } },
  });

  if (!employee) return;

  const policy = resolveAccrualPolicy(employee);
  const hoursWorked = await resolveHoursWorkedForAccrual(employeeId);
  if (hoursWorked <= 0) return;

  const hoursEarned = calculateEarnedHours(hoursWorked, policy);
  const now = new Date();

  for (const leaveTypeSlug of ["pto", "sick"] as const) {
    const leaveType = await prisma.leaveType.findFirst({
      where: { slug: leaveTypeSlug, isActive: true },
    });
    if (!leaveType) continue;

    const cap =
      leaveTypeSlug === "pto" ? policy.ptoAccrualCapHours : policy.sickAccrualCapHours;
    const balance = await ensureAccrualBalance(employeeId, leaveType.id, year);
    // A year opened with a carry-over keeps it and adds this year's hours on top
    const prev = await previousYearBalance(employeeId, leaveType.id, year);
    const cappedHours = prev
      ? balanceWithCarryOver({
          lifetimeHoursWorked: hoursWorked,
          lastYearHoursWorked: prev.accrualHoursWorked,
          startBalance: balance.yearStartBalance,
          hoursWorkedPerAccrual: policy.hoursWorkedPerAccrual,
          hoursEarnedPerAccrual: policy.hoursEarnedPerAccrual,
          cap,
        })
      : Math.min(hoursEarned, cap);

    const hoursWorkedChanged =
      Math.abs(balance.accrualHoursWorked - hoursWorked) > 0.01;
    const balanceChanged = Math.abs(balance.balanceHours - cappedHours) > 0.01;

    if (!hoursWorkedChanged && !balanceChanged) continue;

    await prisma.leaveBalance.update({
      where: { id: balance.id },
      data: {
        balanceHours: cappedHours,
        allowance: hoursToAllowanceDays(cappedHours),
        accrualHoursEarned: cappedHours - (prev ? balance.yearStartBalance : 0),
        accrualHoursWorked: hoursWorked,
        lastAccrualAt: now,
      },
    });
  }
}
