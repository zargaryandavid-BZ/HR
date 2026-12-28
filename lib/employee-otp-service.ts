import { addMinutes, subMinutes } from "date-fns";
import { prisma } from "@/lib/prisma";
import {
  generateOtpCode,
  otpCodesMatch,
  OTP_MAX_ATTEMPTS,
  OTP_MAX_SENDS_PER_WINDOW,
  OTP_SEND_WINDOW_MINUTES,
} from "@/lib/employee-otp";

/**
 * Where a code may be used. Clock Station codes are stored under a prefixed
 * phone, so one can never sign in to the employee portal, or the reverse.
 */
export type OtpPurpose = "login" | "clock";

/** Clock codes are shorter to type; they only work on an approved tablet, with few tries */
const CODE_DIGITS: Record<OtpPurpose, number> = { login: 6, clock: 4 };

const storageKey = (purpose: OtpPurpose, phone: string) => (purpose === "clock" ? `clock:${phone}` : phone);

/** Create a new code, cancelling earlier ones. Null when too many were sent recently */
export async function issueOtp(purpose: OtpPurpose, phone: string, ttlMinutes: number): Promise<string | null> {
  const key = storageKey(purpose, phone);

  // Rate limit: stops SMS flooding and repeated fresh codes for guessing
  const recentSends = await prisma.employeeOTP.count({
    where: { phone: key, createdAt: { gte: subMinutes(new Date(), OTP_SEND_WINDOW_MINUTES) } },
  });
  if (recentSends >= OTP_MAX_SENDS_PER_WINDOW) return null;

  await prisma.employeeOTP.updateMany({
    where: { phone: key, usedAt: null },
    data: { usedAt: new Date() },
  });

  const code = generateOtpCode(CODE_DIGITS[purpose]);
  await prisma.employeeOTP.create({
    data: { phone: key, code, expiresAt: addMinutes(new Date(), ttlMinutes) },
  });
  return code;
}

/** Whole minutes until another code can be sent (at least 1), for the "too many codes" message */
export async function minutesUntilNextSend(purpose: OtpPurpose, phone: string): Promise<number> {
  const windowStart = subMinutes(new Date(), OTP_SEND_WINDOW_MINUTES);
  const sends = await prisma.employeeOTP.findMany({
    where: { phone: storageKey(purpose, phone), createdAt: { gte: windowStart } },
    orderBy: { createdAt: "desc" },
    take: OTP_MAX_SENDS_PER_WINDOW,
    select: { createdAt: true },
  });
  // The oldest of the last few sends has to drop out of the window first
  const oldest = sends[sends.length - 1]?.createdAt;
  if (!oldest) return 1;
  const freeAt = addMinutes(oldest, OTP_SEND_WINDOW_MINUTES).getTime();
  return Math.max(1, Math.ceil((freeAt - Date.now()) / 60_000));
}

export type OtpCheck = "ok" | "invalid" | "expired" | "too_many_attempts";

/** Check a code and use it up */
export async function checkOtp(purpose: OtpPurpose, phone: string, code: string): Promise<OtpCheck> {
  const now = new Date();

  // Only the newest unused code for this phone is checked; looking up by the
  // submitted code would let each guess be tested against every live code.
  const otp = await prisma.employeeOTP.findFirst({
    where: { phone: storageKey(purpose, phone), usedAt: null },
    orderBy: { createdAt: "desc" },
  });

  if (!otp) return "invalid";
  if (otp.expiresAt < now) return "expired";
  if (otp.attempts >= OTP_MAX_ATTEMPTS) return "too_many_attempts";

  if (!otpCodesMatch(otp.code, code)) {
    // Atomic, conditional increment so parallel guesses can't exceed the limit
    const { count } = await prisma.employeeOTP.updateMany({
      where: { id: otp.id, usedAt: null, attempts: { lt: OTP_MAX_ATTEMPTS } },
      data: { attempts: { increment: 1 } },
    });
    const remaining = OTP_MAX_ATTEMPTS - otp.attempts - 1;
    if (count === 0 || remaining <= 0) {
      await prisma.employeeOTP.update({ where: { id: otp.id }, data: { usedAt: now } });
      return "too_many_attempts";
    }
    return "invalid";
  }

  // Claim the code atomically so it can only be used once
  const { count: claimed } = await prisma.employeeOTP.updateMany({
    where: { id: otp.id, usedAt: null },
    data: { usedAt: now },
  });
  return claimed === 0 ? "invalid" : "ok";
}
