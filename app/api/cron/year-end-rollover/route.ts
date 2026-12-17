import { NextRequest } from "next/server";
import { apiSuccess, apiError } from "@/lib/api-response";
import { runYearEndRollover } from "@/lib/yearEndRollover";
import { isAuthorizedCronRequest } from "@/lib/cron-auth";

/** Cron endpoint to run year-end PTO rollover and sick leave logging */
async function handle(request: NextRequest) {
  try {
    if (!isAuthorizedCronRequest(request)) {
      return apiError("Unauthorized", "Invalid cron secret", 401);
    }

    const result = await runYearEndRollover();
    return Response.json(apiSuccess(result, "Year-end rollover completed"));
  } catch {
    return apiError("Server error", "Year-end rollover failed", 500);
  }
}

/** Vercel Cron calls routes with GET */
export const GET = handle;
/** Kept for manual runs */
export const POST = handle;
