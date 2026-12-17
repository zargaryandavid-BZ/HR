import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireRole, type AuthUser } from "@/lib/auth";
import { canAccessEmployee } from "@/lib/manager-scope";
import { apiSuccess, apiError, apiAuthErrorResponse } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/** Whether the event exists and belongs to someone this session may see */
async function canAccessEvent(session: AuthUser, id: string): Promise<boolean> {
  const event = await prisma.kioskEvent.findUnique({ where: { id }, select: { employeeId: true } });
  return event !== null && canAccessEmployee(session, event.employeeId);
}

/** The Clock Station photo for one event */
export async function GET(_req: NextRequest, { params }: RouteParams) {
  try {
    const session = await requireRole(["HR_ADMIN", "SUPER_ADMIN", "MANAGER"]);
    const { id } = await params;
    if (!(await canAccessEvent(session, id))) return apiError("Not found", "Photo not found", 404);

    const event = await prisma.kioskEvent.findUnique({ where: { id }, select: { photo: true } });
    if (!event?.photo) return apiError("Not found", "Photo not found", 404);

    return new Response(event.photo, {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return apiAuthErrorResponse(error) ?? apiError("Server error", "Failed to load photo", 500);
  }
}

/** Mark one event as reviewed */
export async function PATCH(_req: NextRequest, { params }: RouteParams) {
  try {
    const session = await requireRole(["HR_ADMIN", "SUPER_ADMIN", "MANAGER"]);
    const { id } = await params;
    if (!(await canAccessEvent(session, id))) return apiError("Not found", "Event not found", 404);

    const event = await prisma.kioskEvent.update({
      where: { id },
      data: { reviewedAt: new Date(), reviewedById: session.id },
      select: { id: true, reviewedAt: true },
    });
    return Response.json(apiSuccess(event, "Marked as reviewed"));
  } catch (error) {
    return apiAuthErrorResponse(error) ?? apiError("Server error", "Failed to update", 500);
  }
}
