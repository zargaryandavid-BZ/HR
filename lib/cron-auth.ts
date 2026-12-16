import { createHash, timingSafeEqual } from "crypto";

/**
 * Verify a cron request's `Authorization: Bearer <CRON_SECRET>` header.
 * Fails closed: if CRON_SECRET is not configured, every request is rejected.
 */
export function isAuthorizedCronRequest(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error("[cron] CRON_SECRET is not set — rejecting cron request");
    return false;
  }

  const header = request.headers.get("authorization") ?? "";
  // Hash both sides so the comparison is constant-time regardless of length
  const expected = createHash("sha256").update(`Bearer ${secret}`).digest();
  const provided = createHash("sha256").update(header).digest();
  return timingSafeEqual(expected, provided);
}
