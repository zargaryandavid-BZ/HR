import { NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { apiSuccess, apiError } from "@/lib/api-response";
import { cancelOffboarding } from "@/lib/offboarding/assignments";

type RouteParams = { params: Promise<{ id: string }> };

/** Reactivate an employee and cancel any offboarding still in progress */
export async function POST(_request: NextRequest, { params }: RouteParams) {
  try {
    const session = await getSession();
    if (!session) return apiError("Unauthorized", "Not authenticated", 401);
    if (!["HR_ADMIN", "SUPER_ADMIN"].includes(session.role)) {
      return apiError("Forbidden", "Not authorized", 403);
    }

    const { id } = await params;
    const existing = await prisma.employee.findUnique({
      where: { id },
      select: { id: true, status: true },
    });
    if (!existing) return apiError("Not found", "Employee not found", 404);

    // Already active: leave any offboarding HR is preparing untouched
    if (existing.status === "ACTIVE") {
      return Response.json(apiSuccess(existing, "Employee is already active"));
    }

    const employee = await prisma.$transaction(async (tx) => {
      const updated = await tx.employee.update({
        where: { id },
        data: { status: "ACTIVE" },
        select: { id: true, status: true },
      });

      await cancelOffboarding(id, tx);

      await tx.auditLog.create({
        data: {
          userId: session.id,
          action: "EMPLOYEE_REACTIVATED",
          targetId: id,
          targetTable: "Employee",
          reason: "Employee reactivated by HR Admin",
        },
      });

      return updated;
    });

    return Response.json(apiSuccess(employee, "Employee activated successfully"));
  } catch (error) {
    console.error("Activate employee error:", error instanceof Error ? error.message : "Unknown error");
    return apiError("Server error", "Failed to activate employee", 500);
  }
}
