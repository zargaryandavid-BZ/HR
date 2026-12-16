import { NextRequest } from "next/server";
import { requireRole } from "@/lib/auth";
import { canAccessEmployee } from "@/lib/manager-scope";
import { apiSuccess, apiError, apiAuthErrorResponse } from "@/lib/api-response";
import { getEmployeeBreakSchedule } from "@/lib/breaks/service";

type RouteParams = { params: Promise<{ id: string }> };

/** Return break entitlement for an employee on a given weekday */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const session = await requireRole(["HR_ADMIN", "SUPER_ADMIN", "MANAGER"]);
    const { id } = await params;
    if (!(await canAccessEmployee(session, id))) {
      return apiError("Forbidden", "Not authorized to view this employee", 403);
    }
    const weekday = request.nextUrl.searchParams.get("weekday");

    const schedule = await getEmployeeBreakSchedule(id, weekday);
    if (!schedule) {
      return apiError("Not found", "Employee not found", 404);
    }

    return Response.json(apiSuccess(schedule));
  } catch (error) {
    const authErrorResponse = apiAuthErrorResponse(error);
    if (authErrorResponse) return authErrorResponse;
    return apiError("Unauthorized", "Not authorized", 401);
  }
}
