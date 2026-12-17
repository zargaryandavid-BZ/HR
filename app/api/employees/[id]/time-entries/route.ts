import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { apiSuccess, apiError, apiAuthErrorResponse } from "@/lib/api-response";
import { requireRole } from "@/lib/auth";
import { canAccessEmployee } from "@/lib/manager-scope";
import {
  companyDateRange,
  formatCompanyDate,
  startOfCompanyDay,
  startOfCompanyWeek,
} from "@/lib/time/company-time";

type RouteParams = { params: Promise<{ id: string }> };

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 93;
const WEEKLY_OVERTIME_HOURS = 40;
const DAILY_OVERTIME_HOURS = 8;

/**
 * Time entries for one employee over a company-calendar date range
 * (?from=YYYY-MM-DD&to=YYYY-MM-DD, default: the last 14 days), with day and
 * week totals. Overtime figures are a guide for review, not payroll output.
 */
export async function GET(req: NextRequest, { params }: RouteParams) {
  try {
    const session = await requireRole(["HR_ADMIN", "SUPER_ADMIN", "MANAGER"]);
    const { id } = await params;
    if (!(await canAccessEmployee(session, id))) {
      return apiError("Forbidden", "Not authorized to view this employee", 403);
    }

    const url = new URL(req.url);
    const now = new Date();
    const defaultFrom = formatCompanyDate(new Date(startOfCompanyDay(now).getTime() - 13 * 86_400_000));
    const from = url.searchParams.get("from") ?? defaultFrom;
    const to = url.searchParams.get("to") ?? formatCompanyDate(now);
    if (!DATE_PATTERN.test(from) || !DATE_PATTERN.test(to)) {
      return apiError("Bad request", "Dates must be YYYY-MM-DD", 400);
    }
    const range = companyDateRange(from, to);
    if (!range) return apiError("Bad request", "Invalid date range", 400);
    if (range.end.getTime() - range.start.getTime() > MAX_RANGE_DAYS * 86_400_000) {
      return apiError("Bad request", `Choose a range of ${MAX_RANGE_DAYS} days or less`, 400);
    }

    const entries = await prisma.timeEntry.findMany({
      where: { employeeId: id, clockIn: { gte: range.start, lte: range.end } },
      select: {
        id: true,
        clockIn: true,
        clockOut: true,
        hoursWorked: true,
        status: true,
        clockInMethod: true,
        clockOutMethod: true,
        notes: true,
        breaks: {
          select: { breakType: true, startedAt: true, endedAt: true, durationMin: true },
          orderBy: { startedAt: "asc" },
        },
      },
      orderBy: { clockIn: "desc" },
    });

    const rows = entries.map((entry) => {
      const breakMinutes = entry.breaks.reduce((sum, b) => {
        if (b.durationMin != null) return sum + b.durationMin;
        if (b.endedAt) return sum + (b.endedAt.getTime() - b.startedAt.getTime()) / 60_000;
        return sum;
      }, 0);
      return {
        ...entry,
        day: formatCompanyDate(entry.clockIn),
        weekStart: formatCompanyDate(startOfCompanyWeek(entry.clockIn)),
        breakMinutes: Math.round(breakMinutes),
        hours: entry.hoursWorked ?? 0,
      };
    });

    // Totals per company day and per week (Sunday start, same as the timesheet)
    const dayTotals = new Map<string, number>();
    const weekTotals = new Map<string, number>();
    for (const row of rows) {
      dayTotals.set(row.day, (dayTotals.get(row.day) ?? 0) + row.hours);
      weekTotals.set(row.weekStart, (weekTotals.get(row.weekStart) ?? 0) + row.hours);
    }

    const weeks = [...weekTotals.entries()]
      .sort(([a], [b]) => (a < b ? 1 : -1))
      .map(([weekStart, hours]) => {
        const dailyOvertime = [...dayTotals.entries()]
          .filter(([day]) => formatCompanyDate(startOfCompanyWeek(new Date(`${day}T12:00:00Z`))) === weekStart)
          .reduce((sum, [, h]) => sum + Math.max(0, h - DAILY_OVERTIME_HOURS), 0);
        const weeklyOvertime = Math.max(0, hours - WEEKLY_OVERTIME_HOURS);
        return {
          weekStart,
          hours: round(hours),
          // California: overtime is the greater of daily (>8h) and weekly (>40h)
          estimatedOvertime: round(Math.max(dailyOvertime, weeklyOvertime)),
        };
      });

    const totalHours = round(rows.reduce((sum, r) => sum + r.hours, 0));
    const openEntries = rows.filter((r) => !r.clockOut).length;
    const daysWorked = dayTotals.size;

    return Response.json(
      apiSuccess({
        from,
        to,
        entries: rows,
        weeks,
        summary: { totalHours, daysWorked, openEntries, entryCount: rows.length },
      })
    );
  } catch (error) {
    const authErrorResponse = apiAuthErrorResponse(error);
    if (authErrorResponse) return authErrorResponse;
    return apiError("Server error", "Failed to fetch time history", 500);
  }
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
