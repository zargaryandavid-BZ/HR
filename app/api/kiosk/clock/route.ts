import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { breakMinutes, calculatePaidHours } from "@/lib/time/hours-worked";
import { apiSuccess, apiError } from "@/lib/api-response";
import { withClockLock } from "@/lib/time/clock-lock";
import { triggerAccrualForClockOut, accruedHoursOnResume } from "@/lib/time/accrual-trigger";
import { startOfCompanyDay, endOfCompanyDay } from "@/lib/time/company-time";
import {
  createActionToken,
  verifyActionToken,
  verifyQrToken,
  verifyVerifiedToken,
  type KioskMethod,
} from "@/lib/time/kiosk-tokens";
import { getKioskApprover } from "@/lib/time/kiosk-device";
import { DAY_PLAN_SELECT, getDayPlan, getDaySummary, getRemainingDayPlan } from "@/lib/time/day-plan";
import { decodePhoto, recordKioskEvent, type KioskEventAction } from "@/lib/time/kiosk-events";

/**
 * Kiosk clock endpoint used by the office Clock Station.
 * Nobody has to be signed in, but the tablet must have been approved by a
 * manager once (see lib/time/kiosk-device.ts).
 * The employee is identified by the changing QR code on their phone, or by
 * their ID plus a texted code (see ../code/route.ts; those are marked for
 * review, since a code can be read out to a coworker). The follow-up choice
 * (clock out, break) carries the action token issued by that first step.
 * No geofencing here — geolocation checks apply only to the employee portal.
 */

const schema = z
  .object({
    qrToken: z.string().min(1).max(300).optional(),
    verifiedToken: z.string().min(1).max(300).optional(),
    actionToken: z.string().min(1).max(300).optional(),
    action: z.enum(["CLOCK_IN", "CLOCK_OUT", "BREAK_START_REST", "BREAK_START_MEAL", "BREAK_END"]).optional(),
    /**
     * First step only: don't clock in yet. The tablet takes the photo once it knows
     * the person is clocking in, then sends CLOCK_IN with the action token.
     * Older tablet pages leave this out and are clocked in straight away.
     */
    photoLater: z.boolean().optional(),
    /** JPEG data URL taken by the tablet */
    photo: z.string().max(400_000).optional(),
    /** The phone was still held up, so it probably hides the face */
    phoneInPhoto: z.boolean().optional(),
  })
  .refine((d) => [d.qrToken, d.verifiedToken, d.actionToken].filter(Boolean).length === 1)
  .refine((d) => !d.actionToken || d.action);

type Identity =
  | { employeeId: string; method: KioskMethod }
  | { error: Response };

/** Work out who is at the tablet and how they proved it */
function identify(data: z.infer<typeof schema>): Identity {
  if (data.actionToken) {
    const verified = verifyActionToken(data.actionToken);
    return verified
      ? verified
      : { error: apiError("Expired", "That took too long. Please scan your code again.", 401) };
  }

  if (data.qrToken) {
    const verified = verifyQrToken(data.qrToken);
    if (verified.ok) return { employeeId: verified.employeeId, method: "QR_SCAN" };
    return {
      error:
        verified.reason === "expired"
          ? apiError("Expired code", "This code has expired. Open your portal to get a new one.", 401)
          : apiError("Unknown code", "This code isn't valid. Use the one in your employee portal.", 400),
    };
  }

  const employeeId = verifyVerifiedToken(data.verifiedToken!);
  return employeeId
    ? { employeeId, method: "KIOSK" }
    : { error: apiError("Expired", "That took too long. Please enter your ID again.", 401) };
}

export async function POST(req: NextRequest) {
  try {
    if (!(await getKioskApprover(req))) {
      return apiError(
        "Unauthorized",
        "This tablet is not set up. A manager must sign in once and open the Clock Station.",
        401
      );
    }

    const body = await req.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return apiError("Validation failed", "Please refresh the Clock Station and try again");
    }

    const { action } = parsed.data;
    const identity = identify(parsed.data);
    if ("error" in identity) return identity.error;
    const { method } = identity;
    // Photos are proof of arrival and departure; breaks are recorded without one
    const takesPhoto = action === undefined || action === "CLOCK_IN" || action === "CLOCK_OUT";
    const photo = takesPhoto ? decodePhoto(parsed.data.photo) : null;
    const phoneInPhoto = takesPhoto && (parsed.data.phoneInPhoto ?? false);

    // Bug fix: check isActive so deactivated employees cannot use kiosk
    const emp = await prisma.employee.findUnique({
      where: { id: identity.employeeId },
      select: { id: true, firstName: true, lastName: true, status: true, ...DAY_PLAN_SELECT },
    });
    if (!emp) return apiError("Not found", "Employee not recognised", 404);
    if (emp.status !== "ACTIVE") return apiError("Inactive", "This employee account is no longer active", 403);

    // Serialize clock actions per employee (prevents duplicate shifts / double accrual)
    return withClockLock(emp.id, async () => {
      const employeeId = emp.id;
      const employee = { firstName: emp.firstName, lastName: emp.lastName };
      const now = new Date();
      const record = (timeEntryId: string, eventAction: KioskEventAction) =>
        recordKioskEvent({ timeEntryId, employeeId, action: eventAction, method, photo, phoneInPhoto });

      const openEntry = await prisma.timeEntry.findFirst({
        where: { employeeId, clockOut: null, status: { in: ["IN_PROGRESS", "ON_BREAK"] } },
        include: { breaks: { orderBy: { startedAt: "desc" } } },
      });

      // ── CLOCK OUT ──────────────────────────────────────────────────────
      if (action === "CLOCK_OUT") {
        if (!openEntry) return apiError("Not clocked in", "No active shift", 404);

        const openBreak = openEntry.breaks[0];
        if (openBreak && !openBreak.endedAt) {
          const durationMin = (now.getTime() - openBreak.startedAt.getTime()) / 60000;
          await prisma.breakEntry.update({
            where: { id: openBreak.id },
            data: { endedAt: now, durationMin },
          });
        }

        const allBreaks = await prisma.breakEntry.findMany({ where: { timeEntryId: openEntry.id } });
        const hoursWorked = calculatePaidHours(openEntry.clockIn, now, allBreaks);

        await prisma.timeEntry.update({
          where: { id: openEntry.id },
          data: { clockOut: now, hoursWorked, accruedHours: hoursWorked, status: "COMPLETED", clockOutMethod: method },
        });
        await triggerAccrualForClockOut(employeeId, hoursWorked, openEntry.accruedHours);

        await record(openEntry.id, "CLOCK_OUT");

        return Response.json(
          apiSuccess({
            action: "CLOCKED_OUT",
            employee,
            hoursWorked,
            summary: getDaySummary(emp, openEntry.clockIn, now, allBreaks),
          })
        );
      }

      // ── START REST BREAK ───────────────────────────────────────────────
      if (action === "BREAK_START_REST") {
        if (!openEntry || openEntry.status !== "IN_PROGRESS")
          return apiError("Not available", "Not clocked in or already on break", 409);

        await prisma.$transaction([
          prisma.breakEntry.create({
            data: { timeEntryId: openEntry.id, breakType: "REST", startedAt: now },
          }),
          prisma.timeEntry.update({ where: { id: openEntry.id }, data: { status: "ON_BREAK" } }),
        ]);

        await record(openEntry.id, "BREAK_START_REST");

        return Response.json(apiSuccess({ action: "BREAK_STARTED", breakType: "REST", employee }));
      }

      // ── START MEAL / LUNCH BREAK ───────────────────────────────────────
      if (action === "BREAK_START_MEAL") {
        if (!openEntry || openEntry.status !== "IN_PROGRESS")
          return apiError("Not available", "Not clocked in or already on break", 409);

        await prisma.$transaction([
          prisma.breakEntry.create({
            data: { timeEntryId: openEntry.id, breakType: "MEAL", startedAt: now },
          }),
          prisma.timeEntry.update({ where: { id: openEntry.id }, data: { status: "ON_BREAK" } }),
        ]);

        await record(openEntry.id, "BREAK_START_MEAL");

        return Response.json(apiSuccess({ action: "BREAK_STARTED", breakType: "MEAL", employee }));
      }

      // ── END BREAK ──────────────────────────────────────────────────────
      if (action === "BREAK_END") {
        if (!openEntry || openEntry.status !== "ON_BREAK")
          return apiError("Not on break", "Employee is not on break", 409);

        const openBreak = openEntry.breaks[0];
        if (!openBreak || openBreak.endedAt)
          return apiError("No break", "No open break found", 404);

        const durationMin = (now.getTime() - openBreak.startedAt.getTime()) / 60000;

        await prisma.$transaction([
          prisma.breakEntry.update({
            where: { id: openBreak.id },
            data: { endedAt: now, durationMin },
          }),
          prisma.timeEntry.update({ where: { id: openEntry.id }, data: { status: "IN_PROGRESS" } }),
        ]);

        await record(openEntry.id, "BREAK_END");

        return Response.json(
          apiSuccess({ action: "BREAK_ENDED", breakType: openBreak.breakType, employee })
        );
      }

      /** Clock in: reopen today's shift if there is one, otherwise start a new one */
      const clockIn = async () => {
        // Bug fix: same-day re-clock — re-open completed entry, record gap as an unpaid (MEAL) break
        const todayEntry = await prisma.timeEntry.findFirst({
          where: {
            employeeId,
            status: "COMPLETED",
            clockIn: { gte: startOfCompanyDay(now), lte: endOfCompanyDay(now) },
          },
          orderBy: { clockIn: "desc" },
        });

        if (todayEntry && todayEntry.clockOut) {
          const gapMin = (now.getTime() - todayEntry.clockOut.getTime()) / 60000;

          await prisma.$transaction(async (tx) => {
            await tx.breakEntry.create({
              data: {
                timeEntryId: todayEntry.id,
                breakType: "MEAL",
                startedAt: todayEntry.clockOut!,
                endedAt: now,
                durationMin: gapMin,
              },
            });
            return tx.timeEntry.update({
              where: { id: todayEntry.id },
              data: {
                clockOut: null,
                hoursWorked: null,
                accruedHours: accruedHoursOnResume(todayEntry),
                status: "IN_PROGRESS",
              },
            });
          });

          await record(todayEntry.id, "CLOCK_IN");

          return Response.json(
            apiSuccess({
              action: "CLOCKED_IN",
              employee,
              resumedShift: true,
              plan: getRemainingDayPlan(emp, todayEntry.clockIn, now),
            })
          );
        }

        // Fresh clock-in
        const entry = await prisma.timeEntry.create({
          data: { employeeId, clockIn: now, status: "IN_PROGRESS", clockInMethod: method },
        });
        await record(entry.id, "CLOCK_IN");
        return Response.json(apiSuccess({ action: "CLOCKED_IN", employee, plan: getDayPlan(emp, now) }));
      };

      // ── CLOCK IN (the photo was taken after the first step) ─────────────
      if (action === "CLOCK_IN") {
        if (openEntry) return apiError("Already clocked in", "You are already clocked in", 409);
        return clockIn();
      }

      // ── NO ACTION: first scan ──────────────────────────────────────────
      if (!openEntry) {
        if (parsed.data.photoLater) {
          return Response.json(
            apiSuccess({ action: "READY_TO_CLOCK_IN", employee, actionToken: createActionToken(employeeId, method) })
          );
        }
        return clockIn();
      }

      // Already clocked in → return state for choice screen
      const openBreak = openEntry.breaks[0];
      // On a break the screen shows the whole shift; otherwise time worked, without lunch
      const unpaidMinutes = openEntry.status === "ON_BREAK" ? 0 : breakMinutes(openEntry.breaks, "MEAL");
      const elapsed = Math.floor((now.getTime() - openEntry.clockIn.getTime()) / 1000 - unpaidMinutes * 60);
      const breakElapsed =
        openBreak && !openBreak.endedAt
          ? Math.floor((now.getTime() - openBreak.startedAt.getTime()) / 1000)
          : 0;

      return Response.json(
        apiSuccess({
          action: "NEEDS_CHOICE",
          status: openEntry.status,
          breakType: openBreak?.breakType ?? null,
          employee,
          elapsed,
          breakElapsed,
          plan: getDayPlan(emp, openEntry.clockIn),
          actionToken: createActionToken(employeeId, method),
        })
      );
    });
  } catch (err) {
    console.error("[kiosk/clock]", err);
    return apiError("Server error", "Clock action failed", 500);
  }
}
