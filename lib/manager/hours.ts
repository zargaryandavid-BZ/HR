import type { AuthUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  companyMinutesOfDay,
  endOfCompanyDay,
  endOfCompanyMonth,
  endOfCompanyWeek,
  formatCompanyDate,
  startOfCompanyDay,
  startOfCompanyMonth,
  startOfCompanyWeek,
} from "@/lib/time/company-time";
import {
  LATE_GRACE_MINUTES,
  TEAM_MEMBER_SELECT,
  calendarDayBounds,
  displayName,
  entryHours,
  estimateOvertime,
  roleLabel,
  scheduledStartMinutes,
  teamWhere,
} from "@/lib/manager/team";

export const RANGE_OPTIONS = [
  { value: "today", label: "Today" },
  { value: "week", label: "This week" },
  { value: "last14", label: "Last 14 days" },
  { value: "month", label: "This month" },
  { value: "lastmonth", label: "Last month" },
] as const;

export type RangeKey = (typeof RANGE_OPTIONS)[number]["value"];

export function parseRange(value: string | undefined, fallback: RangeKey = "week"): RangeKey {
  return RANGE_OPTIONS.some((o) => o.value === value) ? (value as RangeKey) : fallback;
}

/** Company-calendar bounds for a named range */
export function rangeBounds(range: RangeKey, now: Date = new Date()): { start: Date; end: Date } {
  switch (range) {
    case "today":
      return { start: startOfCompanyDay(now), end: endOfCompanyDay(now) };
    case "week":
      return { start: startOfCompanyWeek(now), end: endOfCompanyWeek(now) };
    case "last14":
      return { start: startOfCompanyDay(new Date(now.getTime() - 13 * 86_400_000)), end: endOfCompanyDay(now) };
    case "month":
      return { start: startOfCompanyMonth(now), end: endOfCompanyMonth(now) };
    case "lastmonth": {
      const lastMonth = new Date(startOfCompanyMonth(now).getTime() - 86_400_000);
      return { start: startOfCompanyMonth(lastMonth), end: endOfCompanyMonth(lastMonth) };
    }
  }
}

export type TeamShift = {
  id: string;
  day: string;
  clockIn: string;
  clockOut: string | null;
  breakMinutes: number;
  hours: number;
  status: string;
  method: string;
  minutesLate: number;
  /** Still open from an earlier day: probably a missed clock-out */
  missingClockOut: boolean;
  open: boolean;
};

export type TeamHoursRow = {
  id: string;
  name: string;
  role: string | null;
  hours: number;
  daysWorked: number;
  overtime: number;
  lateArrivals: number;
  missingClockOuts: number;
  leaveDays: number;
  shifts: TeamShift[];
};

export type TeamHours = {
  rows: TeamHoursRow[];
  totals: { hours: number; overtime: number; lateArrivals: number; missingClockOuts: number; leaveDays: number };
};

/** Hours, overtime, lateness and leave for each team member between two instants */
export async function getTeamHours(session: AuthUser, start: Date, end: Date, now: Date = new Date()): Promise<TeamHours> {
  const where = teamWhere(session);
  const todayStart = startOfCompanyDay(now);
  const firstDay = formatCompanyDate(start);
  const lastDay = formatCompanyDate(end);

  const [members, entries, leaves] = await Promise.all([
    prisma.employee.findMany({ where, select: TEAM_MEMBER_SELECT, orderBy: [{ firstName: "asc" }, { lastName: "asc" }] }),
    prisma.timeEntry.findMany({
      where: { employee: where, clockIn: { gte: start, lte: end } },
      select: {
        id: true,
        employeeId: true,
        clockIn: true,
        clockOut: true,
        hoursWorked: true,
        status: true,
        clockInMethod: true,
        breaks: { select: { breakType: true, startedAt: true, endedAt: true } },
      },
      orderBy: { clockIn: "asc" },
    }),
    prisma.leaveRequest.findMany({
      where: {
        employee: where,
        status: "APPROVED",
        startDate: { lte: calendarDayBounds(lastDay).end },
        endDate: { gte: calendarDayBounds(firstDay).start },
      },
      select: { employeeId: true, startDate: true, endDate: true, workingDays: true },
    }),
  ]);

  const memberById = new Map(members.map((m) => [m.id, m]));
  const rows = new Map<string, TeamHoursRow & { dayHours: Map<string, number>; firstIn: Map<string, Date> }>();
  for (const m of members) {
    rows.set(m.id, {
      id: m.id,
      name: displayName(m),
      role: roleLabel(m),
      hours: 0,
      daysWorked: 0,
      overtime: 0,
      lateArrivals: 0,
      missingClockOuts: 0,
      leaveDays: 0,
      shifts: [],
      dayHours: new Map(),
      firstIn: new Map(),
    });
  }

  for (const e of entries) {
    const row = rows.get(e.employeeId);
    if (!row) continue;
    const day = formatCompanyDate(e.clockIn);
    const open = !e.clockOut;
    const missingClockOut = (open && e.clockIn < todayStart) || e.status === "FLAGGED";
    // A forgotten open shift would count for days; only count hours for closed or today's shifts
    const hours = open && e.clockIn < todayStart ? 0 : entryHours(e, now);
    const breakMinutes = e.breaks.reduce(
      (sum, b) => sum + ((b.endedAt ?? (open ? now : b.startedAt)).getTime() - b.startedAt.getTime()) / 60_000,
      0
    );

    row.dayHours.set(day, (row.dayHours.get(day) ?? 0) + hours);
    if (!row.firstIn.has(day)) row.firstIn.set(day, e.clockIn);
    row.hours += hours;
    if (missingClockOut) row.missingClockOuts += 1;

    row.shifts.push({
      id: e.id,
      day,
      clockIn: e.clockIn.toISOString(),
      clockOut: e.clockOut?.toISOString() ?? null,
      breakMinutes: Math.round(breakMinutes),
      hours,
      status: e.status,
      method: e.clockInMethod,
      minutesLate: 0,
      missingClockOut,
      open,
    });
  }

  for (const row of rows.values()) {
    const member = memberById.get(row.id)!;
    row.daysWorked = row.dayHours.size;
    row.overtime = estimateOvertime(row.dayHours);
    for (const [day, firstIn] of row.firstIn) {
      const scheduled = scheduledStartMinutes(member.scheduleConfig, firstIn);
      if (scheduled === null) continue;
      const late = companyMinutesOfDay(firstIn) - scheduled;
      if (late > LATE_GRACE_MINUTES) {
        row.lateArrivals += 1;
        const shift = row.shifts.find((s) => s.day === day);
        if (shift) shift.minutesLate = late;
      }
    }
  }

  // Leave days that fall inside the range (weekdays only, matching how leave is counted)
  for (const l of leaves) {
    const row = rows.get(l.employeeId);
    if (!row) continue;
    const from = l.startDate.toISOString().slice(0, 10) > firstDay ? l.startDate.toISOString().slice(0, 10) : firstDay;
    const to = l.endDate.toISOString().slice(0, 10) < lastDay ? l.endDate.toISOString().slice(0, 10) : lastDay;
    let days = 0;
    for (let d = new Date(`${from}T12:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
      const dow = d.getUTCDay();
      if (dow !== 0 && dow !== 6) days += 1;
    }
    // A partial-day request covers less than its calendar span
    row.leaveDays += Math.min(days, l.workingDays);
  }

  const list = [...rows.values()].map((r) => ({
    id: r.id,
    name: r.name,
    role: r.role,
    hours: r.hours,
    daysWorked: r.daysWorked,
    overtime: r.overtime,
    lateArrivals: r.lateArrivals,
    missingClockOuts: r.missingClockOuts,
    leaveDays: r.leaveDays,
    shifts: r.shifts,
  }));

  const totals = list.reduce(
    (t, r) => ({
      hours: t.hours + r.hours,
      overtime: t.overtime + r.overtime,
      lateArrivals: t.lateArrivals + r.lateArrivals,
      missingClockOuts: t.missingClockOuts + r.missingClockOuts,
      leaveDays: t.leaveDays + r.leaveDays,
    }),
    { hours: 0, overtime: 0, lateArrivals: 0, missingClockOuts: 0, leaveDays: 0 }
  );

  return { rows: list, totals };
}
