import { runTimeReminders } from "@/lib/time/reminders";
import { apiSuccess, apiError } from "@/lib/api-response";
import { isAuthorizedCronRequest } from "@/lib/cron-auth";

/** Every minute: text, then call, people who missed clock-in, clock-out or lunch */
export async function GET(req: Request) {
  if (!isAuthorizedCronRequest(req)) {
    return new Response("Unauthorized", { status: 401 });
  }
  try {
    const result = await runTimeReminders();
    return Response.json(apiSuccess(result));
  } catch (error) {
    console.error("[time-reminders]", error);
    return apiError("Server error", "Cron failed", 500);
  }
}
