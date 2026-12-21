import { prisma } from "@/lib/prisma";
import type { KioskMethod } from "@/lib/time/kiosk-tokens";

/** Clock Station photos are deleted after this many days; the event itself is kept */
export const PHOTO_RETENTION_DAYS = 60;
const MAX_PHOTO_BYTES = 200_000;

export type KioskEventAction =
  | "CLOCK_IN"
  | "CLOCK_OUT"
  | "BREAK_START_REST"
  | "BREAK_START_MEAL"
  | "BREAK_END";

/** Decode a JPEG data URL from the tablet; null if missing, too large or not a JPEG */
export function decodePhoto(dataUrl: string | undefined): Uint8Array<ArrayBuffer> | null {
  const prefix = "data:image/jpeg;base64,";
  if (!dataUrl?.startsWith(prefix)) return null;
  const bytes = Uint8Array.from(Buffer.from(dataUrl.slice(prefix.length), "base64"));
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return isJpeg && bytes.length <= MAX_PHOTO_BYTES ? bytes : null;
}

/**
 * Save the proof for a Clock Station action that has already been recorded.
 * Never throws: a failed photo must not make a successful clock-in look failed.
 */
export async function recordKioskEvent({
  phoneInPhoto,
  ...event
}: {
  timeEntryId: string;
  employeeId: string;
  action: KioskEventAction;
  method: KioskMethod;
  photo: Uint8Array<ArrayBuffer> | null;
  phoneInPhoto: boolean;
}): Promise<void> {
  try {
    await prisma.kioskEvent.create({
      data: {
        ...event,
        hasPhoto: event.photo !== null,
        // Only arrivals and departures need proof; breaks are logged without a photo
        needsReview:
          (event.action === "CLOCK_IN" || event.action === "CLOCK_OUT") &&
          (event.method !== "QR_SCAN" || event.photo === null || phoneInPhoto),
      },
    });
    await prisma.kioskEvent.updateMany({
      where: {
        hasPhoto: true,
        createdAt: { lt: new Date(Date.now() - PHOTO_RETENTION_DAYS * 86_400_000) },
      },
      data: { photo: null, hasPhoto: false },
    });
  } catch (error) {
    console.error("[kiosk-event]", error);
  }
}
