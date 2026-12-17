import type { NextRequest, NextResponse } from "next/server";
import { getSession, isManagerOrAbove } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  createDeviceToken,
  createTabletToken,
  DEVICE_TOKEN_TTL_SECONDS,
  verifyDeviceToken,
  verifyTabletToken,
} from "@/lib/time/kiosk-tokens";

/**
 * Approved Clock Station tablets.
 *
 * A browser is approved by opening the company's short tablet link
 * (/clock-station/<code>), the long tablet link a manager copied (its
 * ?key=), or by opening the Clock Station once while a manager is signed in;
 * after that it works with nobody signed in. Without this, anyone on
 * the internet could clock employees in by guessing their employee ID.
 */
const DEVICE_COOKIE = "kiosk_device";

/** The manager who approved this tablet, if they still have that right */
async function getApprovedBy(token: string | undefined): Promise<string | null> {
  if (token && verifyTabletToken(token)) return "tablet-link";
  const userId = token && verifyDeviceToken(token);
  if (!userId) return null;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true, employee: { select: { status: true } } },
  });
  // Someone who has left or been demoted must not keep a working Clock Station
  if (!user || !isManagerOrAbove(user.role)) return null;
  if (user.employee && user.employee.status !== "ACTIVE") return null;
  return userId;
}

/**
 * Id of the manager responsible for this Clock Station, or null if it isn't approved.
 * linkKey: the ?key= of a tablet link, passed only when the Clock Station opens.
 */
export async function getKioskApprover(req: NextRequest, linkKey?: string): Promise<string | null> {
  const approvedBy =
    (await getApprovedBy(req.cookies.get(DEVICE_COOKIE)?.value)) ?? (await getApprovedBy(linkKey));
  if (approvedBy) return approvedBy;
  const session = await getSession();
  return session && isManagerOrAbove(session.role) ? session.id : null;
}

/** Remember this browser as an approved Clock Station */
export function setDeviceCookie(res: NextResponse, approvedBy: string): void {
  // Renewing a short-link tablet keeps it a short-link tablet
  const token = approvedBy === "tablet-link" ? createTabletToken() : createDeviceToken(approvedBy);
  res.cookies.set(DEVICE_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/kiosk",
    maxAge: DEVICE_TOKEN_TTL_SECONDS,
  });
}
