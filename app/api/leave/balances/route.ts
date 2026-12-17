import { prisma } from "@/lib/prisma";
import { apiSuccess, apiError, apiAuthErrorResponse } from "@/lib/api-response";
import { requireRole } from "@/lib/auth";
import { HOURS_PER_WORK_DAY } from "@/lib/accrual/constants";
import { getRemainingAccruedHours } from "@/lib/accrual/leave-validation";

/** Returns all employees with their leave balances for all active leave types */
export async function GET() {
  try {
    await requireRole(["SUPER_ADMIN", "HR_ADMIN"]);

    const currentYear = new Date().getFullYear();

    const [employees, leaveTypes] = await Promise.all([
      prisma.employee.findMany({
        where: { status: "ACTIVE" },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          jobTitle: true,
          department: { select: { name: true } },
          leaveBalances: {
            where: { year: currentYear },
            select: {
              id: true,
              leaveTypeId: true,
              allowance: true,
              usedDays: true,
              pendingDays: true,
              balanceHours: true,
            },
          },
        },
        orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      }),
      prisma.leaveType.findMany({
        where: { isActive: true },
        orderBy: { name: "asc" },
      }),
    ]);

    const data = employees.map((emp) => {
      const balancesByType = Object.fromEntries(
        leaveTypes.map((lt) => {
          const bal = emp.leaveBalances.find((b) => b.leaveTypeId === lt.id);
          // PTO and sick leave accrue in hours: balanceHours is the source of truth
          // (the employee portal and leave validation read it), not the legacy
          // day allowance, which can hold a stale lump-sum value.
          const isAccrued =
            lt.accrualType === "ACCRUED" && (lt.slug === "pto" || lt.slug === "sick");
          const usedDays = bal?.usedDays ?? 0;
          const pendingDays = bal?.pendingDays ?? 0;
          const allowance = isAccrued
            ? (bal?.balanceHours ?? 0) / HOURS_PER_WORK_DAY
            : (bal?.allowance ?? lt.defaultDays);
          const remainingDays = isAccrued
            ? (bal ? getRemainingAccruedHours(bal) : 0) / HOURS_PER_WORK_DAY
            : allowance - usedDays;
          return [
            lt.id,
            {
              balanceId: bal?.id ?? null,
              allowance: Math.round(allowance * 100) / 100,
              usedDays,
              pendingDays,
              remainingDays: Math.round(remainingDays * 100) / 100,
              isAccrued,
            },
          ];
        })
      );

      return {
        id: emp.id,
        firstName: emp.firstName,
        lastName: emp.lastName,
        jobTitle: emp.jobTitle,
        department: emp.department,
        avatarInitials: `${emp.firstName[0]}${emp.lastName[0]}`.toUpperCase(),
        balances: balancesByType,
      };
    });

    return Response.json(apiSuccess({ employees: data, leaveTypes }));
  } catch (error) {
    const authErrorResponse = apiAuthErrorResponse(error);
    if (authErrorResponse) return authErrorResponse;
    return apiError("Server error", "Failed to fetch leave balances", 500);
  }
}
