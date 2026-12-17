import { randomInt, timingSafeEqual } from "crypto";

/** How long a login code stays valid */
export const OTP_TTL_MINUTES = 10;

/** Wrong guesses allowed on one code before it is burned */
export const OTP_MAX_ATTEMPTS = 5;

/** Codes that may be sent to one phone within the send window */
export const OTP_MAX_SENDS_PER_WINDOW = 3;
export const OTP_SEND_WINDOW_MINUTES = 15;

/** Generate a code from a cryptographically secure source; never starts with 0 */
export function generateOtpCode(digits: number): string {
  return String(randomInt(10 ** (digits - 1), 10 ** digits));
}

/** Compare two codes in constant time */
export function otpCodesMatch(expected: string, provided: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
