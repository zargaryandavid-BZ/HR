import type { Prisma } from "@prisma/client";
import type { AuthUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { LATE_GRACE_MINUTES } from "@/lib/time/day-plan-types";
import { employeeScopeFor } from "@/lib/manager-scope";
import { migrateLegacyFixedConfig, timeToMinutes, type WeekdayKey } from "@/lib/schedule";
import { calculatePaidHours } from "@/lib/time/hours-worked";
import {
  companyDayOfWeek,
  companyMinutesOfDay,
  endOfCompanyDay,
  formatCompanyDate,
  startOfCompanyDay,
  startOfCompanyWeek,
} from "@/lib/time/company-time";

/** Minutes after the scheduled start before someone counts as late */
export { LATE_GRACE_MINUTES } from "@/lib/time/day-plan-types";
/** With no clock-in this long after the scheduled start, someone counts as absent rather than late */
export const ABSENT_AFTER_MINUTES = 60;
export const DAILY_OVERTIME_HOURS = 8;
export const WEEKLY_OVERTIME_HOURS = 40;

const DAY_KEYS: WeekdayKey[] = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

/**
 * Who counts as "my team": active employees in the manager's scope, minus the manager.
 * HR and super admins see everyone.
 */
export function teamWhere(session: AuthUser): Prisma.EmployeeWhereInput {
  const scope = employeeScopeFor(session);
  return {
    status: "ACTIVE",
    ...(scope ? { AND: [scope] } : {}),
    ...(session.employeeId ? { NOT: { id: session.employeeId } } : {}),
  };
}

export const TEAM_MEMBER_SELECT = {
  id: true,
  firstName: true,
  lastName: true,
  preferredName: true,
  jobTitle: true,
  scheduleConfig: true,
  department: { select: { name: true } },
  position: { select: { name: true } },
} satisfies Prisma.EmployeeSelect;

export type TeamMember = Prisma.EmployeeGetPayload<{ select: typeof TEAM_MEMBER_SELECT }>;

export function displayName(e: { firstName: string; lastName: string; preferredName?: string | null }): string {
  return `${e.preferredName?.trim() || e.firstName} ${e.lastName}`.trim();
}

export function roleLabel(e: TeamMember): string | null {
  return e.jobTitle || e.position?.name || e.department?.name || null;
}

/** Scheduled start (minutes after midnight) on a given day, or null if not scheduled */
export function scheduledStartMinutes(scheduleConfig: unknown, day: Date): number | null {
  const schedule = migrateLegacyFixedConfig(scheduleConfig);
  const slots = schedule.days[DAY_KEYS[companyDayOfWeek(day)]] ?? [];
  if (slots.length === 0) return null;
  return Math.min(...slots.map((s) => timeToMinutes(s.start)));
}

export function formatMinutes(minutes: number): string {
  const h24 = Math.floor(minutes / 60);
  const m = minutes % 60;
  const suffix = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

/** UTC bounds of a stored calendar date ("YYYY-MM-DD"), matching how leave dates are saved */
export function calendarDayBounds(day: string): { start: Date; end: Date } {
  return { start: new Date(`${day}T00:00:00.000Z`), end: new Date(`${day}T23:59:59.999Z`) };
}

type BreakRow = { breakType: "REST" | "MEAL"; startedAt: Date; endedAt: Date | null };

/** Paid hours for a shift; an open shift counts up to `now` */
export function entryHours(
  entry: { clockIn: Date; clockOut: Date | null; hoursWorked: number | null; breaks: BreakRow[] },
  now: Date = new Date()
): number {
  if (entry.clockOut) return entry.hoursWorked ?? calculatePaidHours(entry.clockIn, entry.clockOut, entry.breaks);
  return calculatePaidHours(entry.clockIn, now, entry.breaks);
}

/**
 * Overtime guide, California style: the greater of daily (over 8h) and weekly (over 40h),
 * summed per week. For review only, not payroll.
 */
export function estimateOvertime(dayHours: Map<string, number>): number {
  const weeks = new Map<string, { total: number; daily: number }>();
  for (const [day, hours] of dayHours) {
    const week = formatCompanyDate(startOfCompanyWeek(new Date(`${day}T12:00:00Z`)));
    const w = weeks.get(week) ?? { total: 0, daily: 0 };
    w.total += hours;
    w.daily += Math.max(0, hours - DAILY_OVERTIME_HOURS);
    weeks.set(week, w);
  }
  let ot = 0;
  for (const w of weeks.values()) ot += Math.max(w.daily, w.total - WEEKLY_OVERTIME_HOURS, 0);
  return ot;
}

export type PresenceStatus = "IN" | "ON_BREAK" | "DONE" | "ON_LEAVE" | "ABSENT" | "LATE" | "NOT_YET" | "OFF";

export type PresenceRow = {
  id: string;
  name: string;
  role: string | null;
  status: PresenceStatus;
  /** When they clocked in today (first shift) */
  firstClockIn: string | null;
  /** Start of the shift that is open right now */
  openSince: string | null;
  breakSince: string | null;
  scheduledStart: string | null;
  minutesLate: number;
  hoursToday: number;
  leaveType: string | null;
  /** An open shift that began before today, probably a missed clock-out */
  staleOpenShift: boolean;
};

export type TeamPresence = {
  rows: PresenceRow[];
  counts: Record<PresenceStatus, number>;
  holiday: string | null;
  asOf: string;
};

/** Live attendance for the team, as of `now` */
export async function getTeamPresence(session: AuthUser, now: Date = new Date()): Promise<TeamPresence> {
  const dayStart = startOfCompanyDay(now);
  const dayEnd = endOfCompanyDay(now);
  const today = formatCompanyDate(now);
  const todayBounds = calendarDayBounds(today);
  const where = teamWhere(session);

  const [members, entries, leaves, holiday] = await Promise.all([
    prisma.employee.findMany({ where, select: TEAM_MEMBER_SELECT, orderBy: [{ firstName: "asc" }, { lastName: "asc" }] }),
    prisma.timeEntry.findMany({
      where: {
        employee: where,
        OR: [{ clockIn: { gte: dayStart, lte: dayEnd } }, { clockOut: null, status: { in: ["IN_PROGRESS", "ON_BREAK"] } }],
      },
      select: {
        employeeId: true,
        clockIn: true,
        clockOut: true,
        hoursWorked: true,
        status: true,
        breaks: { select: { breakType: true, startedAt: true, endedAt: true } },
      },
      orderBy: { clockIn: "asc" },
    }),
    prisma.leaveRequest.findMany({
      where: {
        employee: where,
        status: "APPROVED",
        startDate: { lte: todayBounds.end },
        endDate: { gte: todayBounds.start },
      },
      select: { employeeId: true, workingDays: true, leaveType: { select: { name: true } } },
    }),
    prisma.holiday.findFirst({
      where: { isCompanyWide: true, date: { gte: todayBounds.start, lte: todayBounds.end } },
      select: { name: true },
    }),
  ]);

  const byEmployee = new Map<string, typeof entries>();
  for (const e of entries) {
    const list = byEmployee.get(e.employeeId) ?? [];
    list.push(e);
    byEmployee.set(e.employeeId, list);
  }
  const leaveByEmployee = new Map(leaves.map((l) => [l.employeeId, l.leaveType.name]));
  const nowMinutes = companyMinutesOfDay(now);

  const rows: PresenceRow[] = members.map((m) => {
    const list = byEmployee.get(m.id) ?? [];
    const todays = list.filter((e) => e.clockIn >= dayStart);
    const open = list.find((e) => !e.clockOut && (e.status === "IN_PROGRESS" || e.status === "ON_BREAK")) ?? null;
    const openBreak = open?.breaks.find((b) => !b.endedAt) ?? null;
    const first = todays[0] ?? null;
    const start = holiday ? null : scheduledStartMinutes(m.scheduleConfig, now);
    const leaveType = leaveByEmployee.get(m.id) ?? null;

    let minutesLate = 0;
    if (start !== null && first) {
      minutesLate = Math.max(0, companyMinutesOfDay(first.clockIn) - start);
    } else if (start !== null && !first && !open) {
      minutesLate = Math.max(0, nowMinutes - start);
    }

    let status: PresenceStatus;
    if (open && openBreak) status = "ON_BREAK";
    else if (open) status = "IN";
    else if (todays.length > 0) status = "DONE";
    else if (leaveType) status = "ON_LEAVE";
    else if (start === null) status = "OFF";
    else if (minutesLate > ABSENT_AFTER_MINUTES) status = "ABSENT";
    else if (minutesLate > LATE_GRACE_MINUTES) status = "LATE";
    else status = "NOT_YET";

    return {
      id: m.id,
      name: displayName(m),
      role: roleLabel(m),
      status,
      firstClockIn: first?.clockIn.toISOString() ?? null,
      openSince: open?.clockIn.toISOString() ?? null,
      breakSince: openBreak?.startedAt.toISOString() ?? null,
      scheduledStart: start !== null ? formatMinutes(start) : null,
      minutesLate: minutesLate > LATE_GRACE_MINUTES ? minutesLate : 0,
      hoursToday: todays.reduce((sum, e) => sum + entryHours(e, now), 0),
      leaveType,
      staleOpenShift: !!open && open.clockIn < dayStart,
    };
  });

  const counts: Record<PresenceStatus, number> = { IN: 0, ON_BREAK: 0, DONE: 0, ON_LEAVE: 0, ABSENT: 0, LATE: 0, NOT_YET: 0, OFF: 0 };
  for (const r of rows) counts[r.status] += 1;

  return { rows, counts, holiday: holiday?.name ?? null, asOf: now.toISOString() };
}
