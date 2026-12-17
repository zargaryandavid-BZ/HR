import { NextRequest, NextResponse } from "next/server";
import { apiSuccess, apiError } from "@/lib/api-response";
import { getKioskApprover, setDeviceCookie } from "@/lib/time/kiosk-device";

/** Called when the Clock Station opens: says if this tablet is approved, and approves or renews it */
export async function POST(req: NextRequest) {
  try {
    const approvedBy = await getKioskApprover(req);
    const res = NextResponse.json(apiSuccess({ approved: approvedBy !== null }));
    if (approvedBy) setDeviceCookie(res, approvedBy);
    return res;
  } catch (error) {
    console.error("[kiosk/device]", error);
    return apiError("Server error", "Could not check this tablet", 500);
  }
}
