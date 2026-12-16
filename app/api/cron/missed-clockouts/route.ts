import { detectAndFlagMissedClockOuts } from "@/lib/time/missed-clockout";
import { apiSuccess, apiError } from "@/lib/api-response";
import { isAuthorizedCronRequest } from "@/lib/cron-auth";

export async function GET(req: Request) {
  if (!isAuthorizedCronRequest(req)) {
    return new Response("Unauthorized", { status: 401 });
  }
  try {
    const count = await detectAndFlagMissedClockOuts();
    return Response.json(apiSuccess({ flagged: count }));
  } catch {
    return apiError("Server error", "Cron failed", 500);
  }
}
