import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { apiSuccess, apiError } from "@/lib/api-response";
import { signEmployeeToken, buildSessionCookieHeader } from "@/lib/employee-session";
import { OTP_MAX_ATTEMPTS, otpCodesMatch } from "@/lib/employee-otp";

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
    const now = new Date();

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
      phone = parsed.data.phone.replace(/\s/g, "");
      const emp = await prisma.employee.findFirst({
        where: { phone, status: "ACTIVE" },
        select: { id: true },
      });
      if (!emp) return apiError("Invalid code", INVALID_CODE_MESSAGE, 401);
      employeeId = emp.id;
    }

    if (!phone) return apiError("Invalid code", INVALID_CODE_MESSAGE, 401);

    // Only the newest unused code for this phone is checked; looking up by the
    // submitted code would let each guess be tested against every live code.
    const otp = await prisma.employeeOTP.findFirst({
      where: { phone, usedAt: null },
      orderBy: { createdAt: "desc" },
    });

    if (!otp) return apiError("Invalid code", INVALID_CODE_MESSAGE, 401);
    if (otp.expiresAt < now) return apiError("Expired", "Code expired. Request a new one.", 401);
    if (otp.attempts >= OTP_MAX_ATTEMPTS) {
      return apiError("Too many attempts", "Too many incorrect attempts. Request a new code.", 429);
    }

    if (!otpCodesMatch(otp.code, code)) {
      // Atomic, conditional increment so parallel guesses can't exceed the limit
      const { count } = await prisma.employeeOTP.updateMany({
        where: { id: otp.id, usedAt: null, attempts: { lt: OTP_MAX_ATTEMPTS } },
        data: { attempts: { increment: 1 } },
      });
      const remaining = OTP_MAX_ATTEMPTS - otp.attempts - 1;
      if (count === 0 || remaining <= 0) {
        await prisma.employeeOTP.update({ where: { id: otp.id }, data: { usedAt: now } });
        return apiError("Too many attempts", "Too many incorrect attempts. Request a new code.", 429);
      }
      return apiError("Invalid code", INVALID_CODE_MESSAGE, 401);
    }

    // Claim the code atomically so it can only be used once
    const { count: claimed } = await prisma.employeeOTP.updateMany({
      where: { id: otp.id, usedAt: null },
      data: { usedAt: now },
    });
    if (claimed === 0) return apiError("Invalid code", INVALID_CODE_MESSAGE, 401);

    const token = await signEmployeeToken({ employeeId, phone });
    const response = Response.json(apiSuccess({ employeeId }, "Login successful"));
    response.headers.set("Set-Cookie", buildSessionCookieHeader(token));
    return response;
  } catch {
    return apiError("Server error", "Failed to verify code", 500);
  }
}
