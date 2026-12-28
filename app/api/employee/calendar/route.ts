import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { apiSuccess, apiError } from "@/lib/api-response";
import { getEmployeeSession } from "@/lib/employee-session";
import { getImportantDates } from "@/lib/leave/important-dates";
import { migrateLegacyFixedConfig, WEEKDAY_KEYS } from "@/lib/schedule";
import { formatCompanyDate, formatCompanyTime } from "@/lib/time/company-time";
import { DAY_PLAN_SELECT, getDayPlan } from "@/lib/time/day-plan";
import { LATE_GRACE_MINUTES } from "@/lib/time/day-plan-types";
import { calculatePaidHours } from "@/lib/time/hours-worked";
import type { CalendarEvent, DayAttendance, EmployeeCalendarMonth } from "@/lib/calendar/types";

/** WEEKDAY_KEYS is Monday-first; the calendar uses 0 = Sunday */
const WEEKDAY_TO_JS: Record<(typeof WEEKDAY_KEYS)[number], number> = {
  SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6,
};

const pad = (n: number) => String(n).padStart(2, "0");
/** Date-only fields are stored at UTC midnight or noon, so read them in UTC */
const dateKey = (d: Date) => d.toISOString().slice(0, 10);
/** "Ani Z." — enough to recognise a coworker without showing full details */
const shortName = (first: string, last: string, preferred?: string | null) => {
  const initial = last.trim().charAt(0);
  return `${(preferred || first).trim()}${initial ? ` ${initial}.` : ""}`;
};

/**
 * One month of the employee's calendar: holidays, their own time off, who on
 * their team is off, coworkers' birthdays and work anniversaries (day and
 * month only, never the year or age), and their own important dates.
 */
export async function GET(req: NextRequest) {
  try {
    const session = await getEmployeeSession();
    if (!session) return apiError("Unauthorized", "Not authenticated", 401);

    const today = formatCompanyDate(new Date());
    const param = req.nextUrl.searchParams.get("month");
    const month = param && /^\d{4}-(0[1-9]|1[0-2])$/.test(param) ? param : today.slice(0, 7);
    const year = Number(month.slice(0, 4));
    const monthIndex = Number(month.slice(5, 7)) - 1;
    const monthStart = new Date(Date.UTC(year, monthIndex, 1));
    const monthEnd = new Date(Date.UTC(year, monthIndex + 1, 0, 23, 59, 59));
    const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();

    const me = await prisma.employee.findUnique({
      where: { id: session.employeeId },
      select: { id: true, departmentId: true, startDate: true, ...DAY_PLAN_SELECT },
    });
    if (!me) return apiError("Unauthorized", "Not authenticated", 401);

    const [holidays, myLeave, teamLeave, coworkers, important, myEntries, firstEntry] = await Promise.all([
      prisma.holiday.findMany({
        where: {
          AND: [
            { OR: [{ isCompanyWide: true }, { employeeId: me.id }] },
            { OR: [{ date: { gte: monthStart, lte: monthEnd } }, { isRecurringAnnually: true }] },
          ],
        },
        select: { name: true, date: true, isPaid: true, isRecurringAnnually: true },
      }),
      prisma.leaveRequest.findMany({
        where: {
          employeeId: me.id,
          status: { in: ["APPROVED", "PENDING"] },
          startDate: { lte: monthEnd },
          endDate: { gte: monthStart },
        },
        select: { startDate: true, endDate: true, status: true, leaveType: { select: { name: true } } },
      }),
      // Only who is off, never why
      me.departmentId
        ? prisma.leaveRequest.findMany({
            where: {
              status: "APPROVED",
              employeeId: { not: me.id },
              employee: { departmentId: me.departmentId, status: "ACTIVE" },
              startDate: { lte: monthEnd },
              endDate: { gte: monthStart },
            },
            select: {
              startDate: true,
              endDate: true,
              employee: { select: { firstName: true, lastName: true, preferredName: true } },
            },
          })
        : Promise.resolve([]),
      prisma.employee.findMany({
        where: { status: "ACTIVE", OR: [{ birthdate: { not: null } }, { startDate: { not: null } }] },
        select: { id: true, firstName: true, lastName: true, preferredName: true, birthdate: true, startDate: true },
      }),
      getImportantDates(me.id),
      // A day either side: the month's edges are in the company timezone
      prisma.timeEntry.findMany({
        where: {
          employeeId: me.id,
          clockIn: { gte: new Date(monthStart.getTime() - 86_400_000), lte: new Date(monthEnd.getTime() + 86_400_000) },
        },
        select: { clockIn: true, clockOut: true, hoursWorked: true, breaks: { select: { breakType: true, startedAt: true, endedAt: true, durationMin: true } } },
        orderBy: { clockIn: "asc" },
      }),
      // Days before they ever clocked in are not counted as absent
      prisma.timeEntry.findFirst({ where: { employeeId: me.id }, orderBy: { clockIn: "asc" }, select: { clockIn: true } }),
    ]);

    const days: Record<string, CalendarEvent[]> = {};
    const add = (key: string, event: CalendarEvent) => {
      if (!key.startsWith(month)) return;
      (days[key] ??= []).push(event);
    };
    /** Every day of a leave range that falls in this month */
    const eachDay = (start: Date, end: Date, fn: (key: string) => void) => {
      const from = Math.max(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()), monthStart.getTime());
      const to = Math.min(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()), monthEnd.getTime());
      for (let t = from; t <= to; t += 86_400_000) fn(dateKey(new Date(t)));
    };

    for (const h of holidays) {
      const d = h.date;
      // A yearly holiday shows on its day and month every year
      if (h.isRecurringAnnually && d.getUTCMonth() !== monthIndex) continue;
      const key = h.isRecurringAnnually ? `${month}-${pad(d.getUTCDate())}` : dateKey(d);
      add(key, { kind: "holiday", label: h.name, detail: h.isPaid ? "Paid holiday" : "Unpaid holiday" });
    }

    for (const l of myLeave) {
      eachDay(l.startDate, l.endDate, (key) =>
        add(key, {
          kind: "my_leave",
          label: l.leaveType.name,
          detail: l.status === "PENDING" ? "Waiting for approval" : "Approved",
          mine: true,
        })
      );
    }

    for (const l of teamLeave) {
      const name = shortName(l.employee.firstName, l.employee.lastName, l.employee.preferredName);
      eachDay(l.startDate, l.endDate, (key) => add(key, { kind: "team_off", label: `${name} is off` }));
    }

    for (const c of coworkers) {
      const mine = c.id === me.id;
      const name = mine ? "You" : shortName(c.firstName, c.lastName, c.preferredName);
      if (c.birthdate && c.birthdate.getUTCMonth() === monthIndex) {
        add(`${month}-${pad(c.birthdate.getUTCDate())}`, {
          kind: "birthday",
          label: mine ? "Your birthday" : `${name}'s birthday`,
          mine,
        });
      }
      if (c.startDate && c.startDate.getUTCMonth() === monthIndex) {
        const years = year - c.startDate.getUTCFullYear();
        // Feb 29 starts show on the 28th in other years
        const day = Math.min(c.startDate.getUTCDate(), daysInMonth);
        if (years >= 1) {
          add(`${month}-${pad(day)}`, {
            kind: "anniversary",
            label: mine ? "Your work anniversary" : `${name} — work anniversary`,
            detail: `${years} year${years === 1 ? "" : "s"}`,
            mine,
          });
        }
      }
    }

    for (const item of important) {
      // The anniversary is already on the calendar above
      if (item.type === "anniversary") continue;
      add(item.date, { kind: "important", label: item.label, mine: true });
    }

    const order: CalendarEvent["kind"][] = ["holiday", "my_leave", "important", "birthday", "anniversary", "team_off"];
    for (const list of Object.values(days)) {
      list.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || Number(!!b.mine) - Number(!!a.mine));
    }

    let workWeekdays: number[] | null = null;
    if (me.scheduleType === "FIXED") {
      const config = migrateLegacyFixedConfig(me.scheduleConfig);
      workWeekdays = WEEKDAY_KEYS.filter((k) => config.days[k]?.length).map((k) => WEEKDAY_TO_JS[k]);
    }

    // Attendance: worked days (on time, late, working now) and missed scheduled days
    const attendance: Record<string, DayAttendance> = {};
    const now = new Date();
    const byDay = new Map<string, typeof myEntries>();
    for (const e of myEntries) {
      const key = formatCompanyDate(e.clockIn);
      if (key.startsWith(month)) byDay.set(key, [...(byDay.get(key) ?? []), e]);
    }
    for (const [key, entries] of byDay) {
      const plan = getDayPlan(me, entries[0].clockIn);
      const open = entries.some((e) => !e.clockOut);
      const minutesLate = plan?.minutesLate ?? null;
      attendance[key] = {
        status: minutesLate !== null && minutesLate > LATE_GRACE_MINUTES ? "late" : "on_time",
        inProgress: open && key === today,
        minutesLate,
        shifts: entries.map((e) => ({ in: formatCompanyTime(e.clockIn), out: e.clockOut ? formatCompanyTime(e.clockOut) : null })),
        hours: entries.reduce(
          (sum, e) =>
            sum +
            (e.hoursWorked ??
              (e.clockOut ? 0 : calculatePaidHours(e.clockIn, now, e.breaks.map((b) => ({ ...b, endedAt: b.endedAt ?? now }))))),
          0
        ),
        breakMinutes: entries.reduce(
          (sum, e) => sum + e.breaks.reduce((m, b) => m + (b.durationMin ?? Math.round(((b.endedAt ?? now).getTime() - b.startedAt.getTime()) / 60_000)), 0),
          0
        ),
        shiftStart: plan?.shiftStart ?? null,
        shiftEnd: plan?.shiftEnd ?? null,
        timeOff: null,
      };
    }
    // A scheduled work day in the past with no clock-in, no holiday, after they started clocking
    const countFrom = [firstEntry ? formatCompanyDate(firstEntry.clockIn) : null, me.startDate ? dateKey(me.startDate) : null]
      .filter((d): d is string => !!d)
      .sort()
      .pop();
    // Only while they are actually using the clock: a clock-in in the 14 days before
    const clockDays = (await prisma.timeEntry.findMany({
      where: {
        employeeId: me.id,
        clockIn: { gte: new Date(monthStart.getTime() - 15 * 86_400_000), lte: new Date(monthEnd.getTime() + 86_400_000) },
      },
      select: { clockIn: true },
    })).map((e) => formatCompanyDate(e.clockIn));
    const tracking = (key: string) => {
      const from = dateKey(new Date(new Date(`${key}T00:00:00Z`).getTime() - 14 * 86_400_000));
      return clockDays.some((d) => d >= from && d < key);
    };
    if (workWeekdays && countFrom) {
      for (let d = 1; d <= daysInMonth; d++) {
        const key = `${month}-${pad(d)}`;
        if (key >= today || key < countFrom || attendance[key] || !tracking(key)) continue;
        if (!workWeekdays.includes(new Date(`${key}T00:00:00Z`).getUTCDay())) continue;
        const events = days[key] ?? [];
        if (events.some((e) => e.kind === "holiday")) continue;
        const leave = events.find((e) => e.kind === "my_leave");
        const plan = getDayPlan(me, null);
        attendance[key] = {
          status: "absent",
          inProgress: false,
          minutesLate: null,
          shifts: [],
          hours: 0,
          breakMinutes: 0,
          shiftStart: plan?.shiftStart ?? null,
          shiftEnd: plan?.shiftEnd ?? null,
          timeOff: leave ? `${leave.label} · ${leave.detail ?? "Approved"}` : null,
        };
      }
    }

    const data: EmployeeCalendarMonth = { month, today, workWeekdays, days, attendance };
    return Response.json(apiSuccess(data));
  } catch (error) {
    console.error("[employee-calendar]", error);
    return apiError("Server error", "Failed to load the calendar", 500);
  }
}
