import { apiSuccess, apiError, apiAuthErrorResponse } from "@/lib/api-response";
import { requireRole } from "@/lib/auth";
import { canAccessEmployee } from "@/lib/manager-scope";
import { getImportantDates } from "@/lib/leave/important-dates";

type RouteParams = { params: Promise<{ id: string }> };

/** Returns important dates for a specific employee (HR Admin portal preview) */
export async function GET(_req: Request, { params }: RouteParams) {
  try {
    const session = await requireRole(["SUPER_ADMIN", "HR_ADMIN", "MANAGER"]);
    const { id } = await params;
    if (!(await canAccessEmployee(session, id))) {
      return apiError("Forbidden", "Not authorized to view this employee", 403);
    }
    const dates = await getImportantDates(id);
    return Response.json(apiSuccess(dates));
  } catch (error) {
    const authErrorResponse = apiAuthErrorResponse(error);
    if (authErrorResponse) return authErrorResponse;
    return apiError("Server error", "Failed to fetch important dates", 500);
  }
}
