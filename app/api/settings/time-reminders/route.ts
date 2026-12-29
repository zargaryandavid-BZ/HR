import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { apiSuccess, apiError, apiAuthErrorResponse } from "@/lib/api-response";
import { TIME_REMINDER_EVENT } from "@/lib/time/reminders";

/** The latest clock reminders sent (texts and calls), newest first */
export async function GET() {
  try {
    await requireRole(["HR_ADMIN", "SUPER_ADMIN"]);
    // Who can be picked as the test person (only whether they have a number, never the number)
    const people = await prisma.employee.findMany({
      where: { status: "ACTIVE" },
      select: { id: true, firstName: true, lastName: true, phone: true },
      orderBy: { firstName: "asc" },
    });
    const rows = await prisma.notification.findMany({
      where: { eventType: TIME_REMINDER_EVENT },
      orderBy: { createdAt: "desc" },
      take: 30,
      select: {
        id: true,
        status: true,
        createdAt: true,
        contentSnapshot: true,
        employee: { select: { firstName: true, lastName: true } },
      },
    });
    return Response.json(
      apiSuccess({
        people: people.map((p) => ({ id: p.id, name: `${p.firstName} ${p.lastName}`, hasPhone: !!p.phone })),
        recent: rows.map((r) => {
          const c = (r.contentSnapshot ?? {}) as { case?: string; stage?: string; message?: string };
          return {
            id: r.id,
            name: `${r.employee.firstName} ${r.employee.lastName}`,
            case: c.case ?? null,
            stage: c.stage ?? null,
            message: c.message ?? "",
            failed: r.status === "FAILED",
            createdAt: r.createdAt.toISOString(),
          };
        }),
      })
    );
  } catch (error) {
    const authErrorResponse = apiAuthErrorResponse(error);
    if (authErrorResponse) return authErrorResponse;
    return apiError("Server error", "Failed to load reminders", 500);
  }
}
