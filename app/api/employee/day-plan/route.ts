import { prisma } from "@/lib/prisma";
import { getEmployeeSession } from "@/lib/employee-session";
import { apiSuccess, apiError } from "@/lib/api-response";
import { startOfCompanyDay } from "@/lib/time/company-time";
import { DAY_PLAN_SELECT, getDayPlan } from "@/lib/time/day-plan";

/** Today's plan for the logged-in employee; null once today's shift is finished */
export async function GET() {
  try {
    const session = await getEmployeeSession();
    if (!session) return apiError("Unauthorized", "Not authenticated", 401);

    const [employee, entry] = await Promise.all([
      prisma.employee.findUnique({ where: { id: session.employeeId }, select: DAY_PLAN_SELECT }),
      prisma.timeEntry.findFirst({
        where: { employeeId: session.employeeId, clockIn: { gte: startOfCompanyDay() } },
        orderBy: { clockIn: "desc" },
        select: { clockIn: true, clockOut: true },
      }),
    ]);
    if (!employee) return apiError("Not found", "Employee not found", 404);

    const plan = entry?.clockOut ? null : getDayPlan(employee, entry?.clockIn ?? null);
    // When they clocked in, for the late/early box
    return Response.json(apiSuccess(plan ? { ...plan, clockIn: entry?.clockIn ?? null } : null));
  } catch {
    return apiError("Server error", "Failed to load today's plan", 500);
  }
}
