import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { sendSms } from "@/lib/twilio";
import { apiSuccess, apiError } from "@/lib/api-response";
import { OTP_TTL_MINUTES } from "@/lib/employee-otp";
import { issueOtp, minutesUntilNextSend } from "@/lib/employee-otp-service";
import { COMPANY_NAME } from "@/lib/branding";
import { normalizePhone } from "@/lib/phone";

const schema = z.union([
  z.object({ employeeId: z.string().min(1) }),
  z.object({ phone: z.string().min(7) }),
]);

/** Send a 6-digit OTP to the employee's phone for portal login */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) return apiError("Validation failed", "employeeId or phone is required");

    let employee: { id: string; phone: string | null } | null = null;

    if ("employeeId" in parsed.data) {
      employee = await prisma.employee.findFirst({
        where: { id: parsed.data.employeeId, status: "ACTIVE" },
        select: { id: true, phone: true },
      });
    } else {
      const normalised = normalizePhone(parsed.data.phone);
      employee = await prisma.employee.findFirst({
        where: { phone: normalised, status: "ACTIVE" },
        select: { id: true, phone: true },
      });
    }

    if (employee?.phone) {
      const phone = employee.phone;

      const code = await issueOtp("login", phone, OTP_TTL_MINUTES);
      if (!code) {
        const wait = await minutesUntilNextSend("login", phone);
        return apiError(
          "Too many requests",
          `3 codes were already texted to this number. Use the last one you got (it works for ${OTP_TTL_MINUTES} minutes), or try again in ${wait} ${wait === 1 ? "minute" : "minutes"}.`,
          429
        );
      }

      const sent = await sendSms(phone, `Your ${COMPANY_NAME} login code is: ${code}. Expires in 10 minutes.`);
      // Say so when the text didn't go out, instead of leaving them waiting for a code
      if (!sent) {
        return apiError(
          "SMS unavailable",
          "We couldn't send a text message right now. Please try again in a few minutes or ask HR for help.",
          503
        );
      }
    }

    // Always return the same response to prevent enumeration
    return Response.json(apiSuccess(null, "If this account is registered, a code was sent"));
  } catch {
    return apiError("Server error", "Failed to send code", 500);
  }
}
