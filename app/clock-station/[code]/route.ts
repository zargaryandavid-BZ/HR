import { NextRequest, NextResponse } from "next/server";
import { setDeviceCookie } from "@/lib/time/kiosk-device";
import { isTabletLinkCode } from "@/lib/time/kiosk-tokens";

/**
 * Short tablet link: /clock-station/<code>. A correct code sets up this tablet
 * and opens the Clock Station; a wrong one just opens its setup screen.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const res = NextResponse.redirect(new URL("/clock-station", req.url));
  if (code.length <= 20 && isTabletLinkCode(code)) setDeviceCookie(res, "tablet-link");
  return res;
}
