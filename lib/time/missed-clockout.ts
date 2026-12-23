import { prisma } from "@/lib/prisma";
import { formatDisplayDate } from "@/lib/dates";
import { DAY_PLAN_SELECT, getDayPlan } from "@/lib/time/day-plan";
import { companyDateTime, formatCompanyDate, formatCompanyTime } from "@/lib/time/company-time";
import { calculatePaidHours } from "@/lib/time/hours-worked";
import { AUTO_CLOCK_OUT_NOTE } from "@/lib/time/day-plan-types";

const MISSED_THRESHOLD_HOURS = 16;

/** Still clocked in this long after the shift ended → clocked out at the shift end */
export const AUTO_CLOCK_OUT_AFTER_HOURS = 2;

/** Older open shifts are left alone (only flagged), so past weeks' hours never change by themselves */
const AUTO_CLOCK_OUT_LOOKBACK_DAYS = 3;


/** Admins see notifications sent to their own employee record (the bell) */
async function adminRecipients(managerId: string | null): Promise<string[]> {
  const admins = await prisma.user.findMany({
    where: { role: { in: ["HR_ADMIN", "SUPER_ADMIN"] }, employeeId: { not: null } },
    select: { employeeId: true },
  });
  const ids = new Set(admins.map((a) => a.employeeId!));
  if (managerId) ids.add(managerId);
  return [...ids];
}

/**
 * Closes shifts nobody clocked out of: AUTO_CLOCK_OUT_AFTER_HOURS after the
 * scheduled end, the entry gets clockOut = the scheduled end, a note saying so,
 * and admins, the manager and the employee are told. Only for people with a
 * set shift that day who clocked in before it ended, within the last few days;
 * the rest are left to the 16-hour missed clock-out flag below.
 */
export async function autoClockOutAfterShift(now = new Date()): Promise<number> {
  const open = await prisma.timeEntry.findMany({
    where: {
      clockOut: null,
      clockIn: {
        gte: new Date(now.getTime() - AUTO_CLOCK_OUT_LOOKBACK_DAYS * 24 * 3600_000),
        lt: new Date(now.getTime() - AUTO_CLOCK_OUT_AFTER_HOURS * 3600_000),
      },
    },
    include: {
      breaks: true,
      employee: { select: { id: true, firstName: true, lastName: true, managerId: true, ...DAY_PLAN_SELECT } },
    },
  });

  let closed = 0;
  for (const entry of open) {
    const plan = getDayPlan(entry.employee, entry.clockIn);
    if (!plan?.shiftEnd) continue;
    const shiftEnd = companyDateTime(formatCompanyDate(entry.clockIn), plan.shiftEnd);
    // Clocked in after the shift ended (extra hours): no scheduled end to use
    if (!shiftEnd || shiftEnd <= entry.clockIn) continue;
    if (now.getTime() < shiftEnd.getTime() + AUTO_CLOCK_OUT_AFTER_HOURS * 3600_000) continue;

    // Breaks still open, or started after the shift end, stop at the shift end
    const breaks = entry.breaks.map((b) => {
      const endedAt = b.endedAt && b.endedAt <= shiftEnd ? b.endedAt : shiftEnd;
      const startedAt = b.startedAt < shiftEnd ? b.startedAt : shiftEnd;
      return { ...b, startedAt, endedAt, durationMin: Math.round((endedAt.getTime() - startedAt.getTime()) / 60_000) };
    });
    const endLabel = formatCompanyTime(shiftEnd);
    const note = `${AUTO_CLOCK_OUT_NOTE} at the shift end (${endLabel}): still clocked in ${AUTO_CLOCK_OUT_AFTER_HOURS} hours after the shift.`;

    const done = await prisma.$transaction(async (tx) => {
      // Only if they still haven't clocked out (they may have just now)
      const result = await tx.timeEntry.updateMany({
        where: { id: entry.id, clockOut: null },
        data: {
          clockOut: shiftEnd,
          hoursWorked: calculatePaidHours(entry.clockIn, shiftEnd, breaks),
          // A flagged entry stays flagged; otherwise it is finished and waits for approval
          status: entry.status === "FLAGGED" ? "FLAGGED" : "COMPLETED",
          notes: entry.notes ? `${entry.notes}\n${note}` : note,
        },
      });
      if (result.count === 0) return false;
      for (const b of breaks) {
        const original = entry.breaks.find((o) => o.id === b.id)!;
        if (original.endedAt?.getTime() === b.endedAt.getTime() && original.startedAt.getTime() === b.startedAt.getTime()) continue;
        await tx.breakEntry.update({
          where: { id: b.id },
          data: { startedAt: b.startedAt, endedAt: b.endedAt, durationMin: b.durationMin },
        });
      }
      return true;
    });
    if (!done) continue;
    closed++;

    const name = `${entry.employee.firstName} ${entry.employee.lastName}`;
    const day = formatDisplayDate(entry.clockIn);
    const recipients = (await adminRecipients(entry.employee.managerId)).filter((id) => id !== entry.employeeId);
    await prisma.notification.createMany({
      data: [
        ...recipients.map((employeeId) => ({
          employeeId,
          eventType: "AUTO_CLOCK_OUT",
          channel: "IN_APP" as const,
          status: "SENT" as const,
          sentAt: now,
          contentSnapshot: {
            title: "Clocked out automatically",
            message: `${name} did not clock out on ${day}. The system clocked them out at the shift end, ${endLabel}. Please check the hours.`,
            href: "/admin/timesheet",
          },
        })),
        {
          employeeId: entry.employeeId,
          eventType: "AUTO_CLOCK_OUT",
          channel: "IN_APP" as const,
          status: "SENT" as const,
          sentAt: now,
          contentSnapshot: {
            title: "Clocked out automatically",
            message: `You did not clock out on ${day}, so you were clocked out at your shift end, ${endLabel}. If you worked later, tell your manager.`,
          },
        },
      ],
    });
  }
  return closed;
}

/** Flag time entries where clockOut is null and clockIn > 16 hours ago */
export async function detectAndFlagMissedClockOuts(): Promise<number> {
  // Shifts with a scheduled end are closed at that end first
  await autoClockOutAfterShift();

  const threshold = new Date(Date.now() - MISSED_THRESHOLD_HOURS * 60 * 60 * 1000);

  const missed = await prisma.timeEntry.findMany({
    where: {
      clockOut: null,
      clockIn: { lt: threshold },
      status: { not: "FLAGGED" },
    },
    include: {
      employee: { select: { id: true, firstName: true, lastName: true } },
    },
  });

  for (const entry of missed) {
    await prisma.timeEntry.update({
      where: { id: entry.id },
      data: { status: "FLAGGED" },
    });

    await prisma.notification.create({
      data: {
        employeeId: entry.employeeId,
        eventType: "MISSED_CLOCK_OUT",
        channel: "IN_APP",
        status: "SENT",
        sentAt: new Date(),
        contentSnapshot: {
          title: "Missed Clock-Out",
          message: `⚠ ${entry.employee.firstName} ${entry.employee.lastName} never clocked out on ${formatDisplayDate(entry.clockIn)}.`,
        },
      },
    });
  }

  return missed.length;
}
