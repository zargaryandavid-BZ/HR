import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { apiSuccess, apiError, apiAuthErrorResponse } from "@/lib/api-response";
import { employeeScopeFor } from "@/lib/manager-scope";
import { detectAndFlagMissedClockOuts } from "@/lib/time/missed-clockout";
import { DAY_PLAN_SELECT, getDayPlan } from "@/lib/time/day-plan";
import { formatCompanyDate } from "@/lib/time/company-time";

export async function GET() {
  try {
    const session = await requireRole(["HR_ADMIN", "SUPER_ADMIN", "MANAGER"]);
    // Managers see only their own team (fails closed if they have none)
    const scope = employeeScopeFor(session);

    detectAndFlagMissedClockOuts().catch(console.error);

    const employees = await prisma.employee.findMany({
      where: { status: "ACTIVE", ...(scope ? { AND: [scope] } : {}) },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        department: { select: { name: true } },
        position: { select: { name: true } },
        ...DAY_PLAN_SELECT,
        timeEntries: {
          where: { clockOut: null, status: { in: ["IN_PROGRESS", "ON_BREAK"] } },
          take: 1,
          include: { breaks: { where: { endedAt: null } } },
        },
      },
      orderBy: [{ firstName: "asc" }],
    });

    // Approved time off covering today, so they don't show as missing.
    // Leave dates are date-only (stored at UTC midnight/noon), so compare by day.
    const today = formatCompanyDate(new Date());
    const dayStart = new Date(`${today}T00:00:00Z`);
    const leave = await prisma.leaveRequest.findMany({
      where: {
        status: "APPROVED",
        employeeId: { in: employees.map((e) => e.id) },
        startDate: { lte: new Date(dayStart.getTime() + 86_399_999) },
        endDate: { gte: dayStart },
      },
      select: { employeeId: true, leaveType: { select: { name: true } } },
    });
    const onLeave = new Map(leave.map((l) => [l.employeeId, l.leaveType.name]));

    const live = employees.map((emp) => {
      const entry = emp.timeEntries[0] ?? null;
      const openBreak = entry?.breaks[0] ?? null;
      // Today's scheduled shift, so the board can say who has not arrived yet
      const plan = getDayPlan(emp, null);
      return {
        id: emp.id,
        name: `${emp.firstName} ${emp.lastName}`,
        department: emp.department?.name ?? null,
        position: emp.position?.name ?? null,
        isClockedIn: !!entry,
        isOnBreak: entry?.status === "ON_BREAK",
        clockIn: entry?.clockIn ?? null,
        breakStartedAt: openBreak?.startedAt ?? null,
        breakType: openBreak?.breakType ?? null,
        elapsed: entry ? Math.floor((Date.now() - entry.clockIn.getTime()) / 1000) : 0,
        breakElapsed: openBreak
          ? Math.floor((Date.now() - openBreak.startedAt.getTime()) / 1000)
          : 0,
        shiftStart: plan?.shiftStart ?? null,
        shiftEnd: plan?.shiftEnd ?? null,
        onLeave: onLeave.get(emp.id) ?? null,
      };
    });

    return Response.json(apiSuccess(live));
  } catch (error) {
    const authErrorResponse = apiAuthErrorResponse(error);
    if (authErrorResponse) return authErrorResponse;
    return apiError("Server error", "Failed to fetch live clock data", 500);
  }
}
