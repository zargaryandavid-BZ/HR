import { NextRequest, NextResponse } from "next/server";
import { apiSuccess, apiError } from "@/lib/api-response";
import { getSession, isManagerOrAbove } from "@/lib/auth";
import { tabletLinkCode } from "@/lib/time/kiosk-tokens";

/**
 * The company's short tablet link, for managers: opening it on a tablet sets
 * up the Clock Station there, with nobody signing in.
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session) return apiError("Unauthorized", "Please sign in", 401);
    if (!isManagerOrAbove(session.role)) return apiError("Forbidden", "Managers only", 403);
    const url = `${req.nextUrl.origin}/clock-station/${tabletLinkCode()}`;
    return NextResponse.json(apiSuccess({ url }));
  } catch (error) {
    console.error("[kiosk/link]", error);
    return apiError("Server error", "Could not make the tablet link", 500);
  }
}
