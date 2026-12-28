import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { apiSuccess, apiError } from "@/lib/api-response";
import { checkOtp, issueOtp, minutesUntilNextSend } from "@/lib/employee-otp-service";
import { getKioskApprover } from "@/lib/time/kiosk-device";
import {
  CODE_TOKEN_TTL_SECONDS,
  createCodeToken,
  createVerifiedToken,
  verifyCodeToken,
} from "@/lib/time/kiosk-tokens";
import { sendSms } from "@/lib/twilio";

const CODE_TTL_MINUTES = CODE_TOKEN_TTL_SECONDS / 60;

const schema = z.union([
  z.object({ employeeNumber: z.string().min(1).max(20) }),
  z.object({ codeToken: z.string().min(1).max(300), code: z.string().regex(/^\d{4}$/) }),
]);

/**
 * Employee ID at the Clock Station. An ID never changes and coworkers may know
 * it, so it only starts a text message to the owner's phone; the code from that
 * message proves who is there.
 *
 * { employeeNumber }   → texts a code, returns codeToken
 * { codeToken, code }  → checks it, returns verifiedToken for /api/kiosk/clock
 */
export async function POST(req: NextRequest) {
  try {
    if (!(await getKioskApprover(req))) {
      return apiError(
        "Unauthorized",
        "This tablet is not set up. A manager must sign in once and open the Clock Station.",
        401
      );
    }

    const parsed = schema.safeParse(await req.json());
    if (!parsed.success) return apiError("Validation failed", "Enter all the digits");

    if ("employeeNumber" in parsed.data) return await sendCode(parsed.data.employeeNumber);
    return await verifyCode(parsed.data.codeToken, parsed.data.code);
  } catch (error) {
    console.error("[kiosk/code]", error);
    return apiError("Server error", "Something went wrong. Please try again.", 500);
  }
}

/** "+18185550747" → "xxxxxxx747": enough to recognise your own number, not to learn someone else's */
function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "").slice(-10);
  return digits.slice(0, -3).replace(/\d/g, "x") + digits.slice(-3);
}

async function sendCode(employeeNumber: string): Promise<Response> {
  const employee = await prisma.employee.findUnique({
    where: { employeeNumber },
    select: { id: true, phone: true, status: true },
  });
  if (!employee) return apiError("Not found", "Employee ID not recognised", 404);
  if (employee.status !== "ACTIVE") return apiError("Inactive", "This employee account is no longer active", 403);
  if (!employee.phone) {
    return apiError("No phone", "There is no phone number on file for this ID. Please see your manager.", 409);
  }

  const code = await issueOtp("clock", employee.phone, CODE_TTL_MINUTES);
  if (!code) {
    const wait = await minutesUntilNextSend("clock", employee.phone);
    return apiError(
      "Too many requests",
      `Too many codes sent. Use the last code you got, wait ${wait} ${wait === 1 ? "minute" : "minutes"}, or scan the code in your portal.`,
      429
    );
  }

  const sent = await sendSms(
    employee.phone,
    `Your Clock Station code is ${code}. It expires in ${CODE_TTL_MINUTES} minutes. Not at the Clock Station? Someone typed your ID. Do not share this code.`
  );
  if (!sent) return apiError("Not sent", "The text message could not be sent. Please see your manager.", 502);

  return Response.json(
    apiSuccess({ codeToken: createCodeToken(employee.id), maskedPhone: maskPhone(employee.phone) })
  );
}

async function verifyCode(codeToken: string, code: string): Promise<Response> {
  const employeeId = verifyCodeToken(codeToken);
  const employee =
    employeeId && (await prisma.employee.findUnique({ where: { id: employeeId }, select: { phone: true } }));
  if (!employeeId || !employee || !employee.phone) {
    return apiError("Expired", "This code has expired. Send a new one.", 401);
  }

  switch (await checkOtp("clock", employee.phone, code)) {
    case "ok":
      return Response.json(apiSuccess({ verifiedToken: createVerifiedToken(employeeId) }));
    case "expired":
      return apiError("Expired", "This code has expired. Send a new one.", 401);
    case "too_many_attempts":
      return apiError("Too many attempts", "Too many wrong codes. Send a new one.", 429);
    default:
      return apiError("Invalid code", "Wrong code. Please try again.", 401);
  }
}
