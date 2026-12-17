import { prisma } from "@/lib/prisma";
import { apiSuccess, apiError } from "@/lib/api-response";
import { getEmployeeSession } from "@/lib/employee-session";
import { createQrToken, QR_TOKEN_TTL_SECONDS } from "@/lib/time/kiosk-tokens";

/** Returns a short-lived Clock Station QR code and the employee's current clock state */
export async function GET() {
  try {
    const session = await getEmployeeSession();
    if (!session) return apiError("Unauthorized", "Not authenticated", 401);

    const employee = await prisma.employee.findUnique({
      where: { id: session.employeeId },
      select: { id: true, employeeNumber: true, status: true },
    });
    if (!employee) return apiError("Not found", "Employee not found", 404);
    if (employee.status !== "ACTIVE") {
      return apiError("Inactive", "Your employee account is no longer active", 403);
    }

    const openEntry = await prisma.timeEntry.findFirst({
      where: {
        employeeId: session.employeeId,
        clockOut: null,
        status: { in: ["IN_PROGRESS", "ON_BREAK"] },
      },
      select: { status: true, clockIn: true },
    });

    const response = Response.json(
      apiSuccess({
        token: createQrToken(employee.id),
        ttlSeconds: QR_TOKEN_TTL_SECONDS,
        employeeNumber: employee.employeeNumber,
        clockStatus: openEntry
          ? {
              type: openEntry.status === "ON_BREAK" ? "ON_BREAK" : "CLOCKED_IN",
              timestamp: openEntry.clockIn.toISOString(),
            }
          : null,
      })
    );
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch {
    return apiError("Server error", "Failed to fetch QR data", 500);
  }
}
