import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { apiSuccess, apiError, apiAuthErrorResponse } from "@/lib/api-response";

const schema = z.object({ enabled: z.boolean() });

/** Turn clock reminder texts and calls on or off for one employee */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireRole(["HR_ADMIN", "SUPER_ADMIN"]);
    const { id } = await params;
    const parsed = schema.safeParse(await req.json());
    if (!parsed.success) return apiError("Validation failed", "Send enabled: true or false");

    const employee = await prisma.employee.findUnique({ where: { id }, select: { id: true, phone: true } });
    if (!employee) return apiError("Not found", "Employee not found", 404);
    if (parsed.data.enabled && !employee.phone) {
      return apiError("Validation failed", "Add a phone number for this employee first");
    }

    const updated = await prisma.employee.update({
      where: { id },
      data: { timeRemindersEnabled: parsed.data.enabled },
      select: { id: true, timeRemindersEnabled: true },
    });
    await prisma.auditLog.create({
      data: {
        userId: session.id,
        action: parsed.data.enabled ? "ENABLE_TIME_REMINDERS" : "DISABLE_TIME_REMINDERS",
        targetId: id,
        targetTable: "Employee",
        reason: `Clock reminders ${parsed.data.enabled ? "turned on" : "turned off"}`,
      },
    });
    return Response.json(apiSuccess(updated, parsed.data.enabled ? "Reminders on" : "Reminders off"));
  } catch (error) {
    const authErrorResponse = apiAuthErrorResponse(error);
    if (authErrorResponse) return authErrorResponse;
    return apiError("Server error", "Failed to update reminders", 500);
  }
}
