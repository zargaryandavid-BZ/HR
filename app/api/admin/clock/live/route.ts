import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { apiSuccess, apiError, apiAuthErrorResponse } from "@/lib/api-response";
import { employeeScopeFor } from "@/lib/manager-scope";
import { detectAndFlagMissedClockOuts } from "@/lib/time/missed-clockout";
import { DAY_PLAN_SELECT, getDayPlan } from "@/lib/time/day-plan";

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
      };
    });

    return Response.json(apiSuccess(live));
  } catch (error) {
    const authErrorResponse = apiAuthErrorResponse(error);
    if (authErrorResponse) return authErrorResponse;
    return apiError("Server error", "Failed to fetch live clock data", 500);
  }
}
