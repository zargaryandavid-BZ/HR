import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { employeeScopeFor } from "@/lib/manager-scope";
import { apiSuccess, apiError, apiAuthErrorResponse } from "@/lib/api-response";

/** Who changed this time entry, when, and the reason they gave (newest first) */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireRole(["HR_ADMIN", "SUPER_ADMIN", "MANAGER"]);
    const { id } = await params;
    const scope = employeeScopeFor(session);
    const entry = await prisma.timeEntry.findFirst({
      where: { id, ...(scope ? { employee: scope } : {}) },
      select: { id: true },
    });
    if (!entry) return apiError("Not found", "Time entry not found", 404);

    const logs = await prisma.auditLog.findMany({
      where: { targetTable: "TimeEntry", targetId: id },
      select: { id: true, action: true, reason: true, createdAt: true, newValue: true, user: { select: { name: true, email: true } } },
      orderBy: { createdAt: "desc" },
      take: 30,
    });

    return Response.json(
      apiSuccess(
        logs.map((log) => ({
          id: log.id,
          action: log.action,
          status: (log.newValue as { status?: string } | null)?.status ?? null,
          reason: log.reason,
          createdAt: log.createdAt,
          by: log.user.name || log.user.email.split("@")[0],
        }))
      )
    );
  } catch (error) {
    const authErrorResponse = apiAuthErrorResponse(error);
    if (authErrorResponse) return authErrorResponse;
    return apiError("Server error", "Failed to load edit history", 500);
  }
}
