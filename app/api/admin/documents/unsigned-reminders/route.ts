import { NextRequest } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { apiSuccess, apiError, apiAuthErrorResponse } from "@/lib/api-response";
import {
  REMINDER_COOLDOWN_DAYS,
  getUnsignedReminderCandidates,
  sendUnsignedDocumentReminders,
} from "@/lib/notifications/unsigned-document-reminders";

const bodySchema = z.object({
  channels: z.object({ email: z.boolean(), sms: z.boolean() }),
});

/** Preview who would get an unsigned-document reminder */
export async function GET() {
  try {
    await requireRole(["HR_ADMIN", "SUPER_ADMIN"]);
    const candidates = await getUnsignedReminderCandidates();
    return Response.json(
      apiSuccess({
        cooldownDays: REMINDER_COOLDOWN_DAYS,
        toRemind: candidates.filter((c) => !c.recentlyReminded),
        recentlyReminded: candidates.filter((c) => c.recentlyReminded).length,
      })
    );
  } catch (error) {
    const authErrorResponse = apiAuthErrorResponse(error);
    if (authErrorResponse) return authErrorResponse;
    return apiError("Server error", "Failed to load reminder preview", 500);
  }
}

/** Send reminders to every active employee with outstanding documents */
export async function POST(req: NextRequest) {
  try {
    const session = await requireRole(["HR_ADMIN", "SUPER_ADMIN"]);
    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return apiError("Validation failed", "Choose which channels to use", 400);
    }
    const result = await sendUnsignedDocumentReminders(parsed.data.channels, session.id);
    const message =
      `Reminded ${result.sent.length} employee${result.sent.length === 1 ? "" : "s"}` +
      (result.skippedRecent ? `, skipped ${result.skippedRecent} reminded recently` : "") +
      (result.failed.length ? `, ${result.failed.length} failed` : "");
    return Response.json(apiSuccess(result, message));
  } catch (error) {
    const authErrorResponse = apiAuthErrorResponse(error);
    if (authErrorResponse) return authErrorResponse;
    return apiError("Server error", "Failed to send reminders", 500);
  }
}
