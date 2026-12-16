import { NextRequest } from "next/server";
import { z } from "zod";
import { addMinutes, subMinutes } from "date-fns";
import { prisma } from "@/lib/prisma";
import { sendSms } from "@/lib/twilio";
import { apiSuccess, apiError } from "@/lib/api-response";
import {
  generateOtpCode,
  OTP_MAX_SENDS_PER_WINDOW,
  OTP_SEND_WINDOW_MINUTES,
  OTP_TTL_MINUTES,
} from "@/lib/employee-otp";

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
      const normalised = parsed.data.phone.replace(/\s/g, "");
      employee = await prisma.employee.findFirst({
        where: { phone: normalised, status: "ACTIVE" },
        select: { id: true, phone: true },
      });
    }

    if (employee?.phone) {
      const phone = employee.phone;

      // Rate limit: stops SMS flooding and repeated fresh codes for guessing
      const recentSends = await prisma.employeeOTP.count({
        where: { phone, createdAt: { gte: subMinutes(new Date(), OTP_SEND_WINDOW_MINUTES) } },
      });
      if (recentSends >= OTP_MAX_SENDS_PER_WINDOW) {
        return apiError(
          "Too many requests",
          `Too many codes requested. Please wait ${OTP_SEND_WINDOW_MINUTES} minutes and try again.`,
          429
        );
      }

      await prisma.employeeOTP.updateMany({
        where: { phone, usedAt: null },
        data: { usedAt: new Date() },
      });

      const code = generateOtpCode();
      const expiresAt = addMinutes(new Date(), OTP_TTL_MINUTES);

      await prisma.employeeOTP.create({
        data: { phone, code, expiresAt },
      });

      await sendSms(phone, `Your Pixel Press Print login code is: ${code}. Expires in 10 minutes.`);
    }

    // Always return the same response to prevent enumeration
    return Response.json(apiSuccess(null, "If this account is registered, a code was sent"));
  } catch {
    return apiError("Server error", "Failed to send code", 500);
  }
}
