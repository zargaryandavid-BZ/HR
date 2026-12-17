import { NextRequest, NextResponse } from "next/server";
import { apiSuccess, apiError } from "@/lib/api-response";
import { getSession, isManagerOrAbove } from "@/lib/auth";
import { createTabletLinkToken } from "@/lib/time/kiosk-tokens";

/**
 * Tablet link for managers: opening it on a tablet sets up the Clock Station
 * there, with nobody signing in. It stops working if this manager leaves or
 * loses the manager role.
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session) return apiError("Unauthorized", "Please sign in", 401);
    if (!isManagerOrAbove(session.role)) return apiError("Forbidden", "Managers only", 403);
    const url = `${req.nextUrl.origin}/clock-station?key=${encodeURIComponent(createTabletLinkToken(session.id))}`;
    return NextResponse.json(apiSuccess({ url }));
  } catch (error) {
    console.error("[kiosk/link]", error);
    return apiError("Server error", "Could not make the tablet link", 500);
  }
}
