import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { apiSuccess, apiError } from "@/lib/api-response";
import { signEmployeeToken, buildSessionCookieHeader } from "@/lib/employee-session";
import { checkOtp } from "@/lib/employee-otp-service";
import { normalizePhone } from "@/lib/phone";

const INVALID_CODE_MESSAGE = "Incorrect code. Try again.";

const schema = z.union([
  z.object({ employeeId: z.string().min(1), code: z.string().length(6) }),
  z.object({ phone: z.string().min(7), code: z.string().length(6) }),
]);

/** Verify OTP code, set employee session cookie */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) return apiError("Validation failed", "employeeId/phone and 6-digit code required");

    const { code } = parsed.data;

    // Resolve phone from employeeId or use phone directly
    let phone: string | null = null;
    let employeeId: string | null = null;

    if ("employeeId" in parsed.data) {
      const emp = await prisma.employee.findFirst({
        where: { id: parsed.data.employeeId, status: "ACTIVE" },
        select: { id: true, phone: true },
      });
      if (!emp) return apiError("Invalid code", INVALID_CODE_MESSAGE, 401);
      phone = emp.phone;
      employeeId = emp.id;
    } else {
      phone = normalizePhone(parsed.data.phone);
      const emp = await prisma.employee.findFirst({
        where: { phone, status: "ACTIVE" },
        select: { id: true },
      });
      if (!emp) return apiError("Invalid code", INVALID_CODE_MESSAGE, 401);
      employeeId = emp.id;
    }

    if (!phone) return apiError("Invalid code", INVALID_CODE_MESSAGE, 401);

    switch (await checkOtp("login", phone, code)) {
      case "invalid":
        return apiError("Invalid code", INVALID_CODE_MESSAGE, 401);
      case "expired":
        return apiError("Expired", "Code expired. Request a new one.", 401);
      case "too_many_attempts":
        return apiError("Too many attempts", "Too many incorrect attempts. Request a new code.", 429);
    }

    const token = await signEmployeeToken({ employeeId, phone });
    const response = Response.json(apiSuccess({ employeeId }, "Login successful"));
    response.headers.set("Set-Cookie", buildSessionCookieHeader(token));
    return response;
  } catch {
    return apiError("Server error", "Failed to verify code", 500);
  }
}
