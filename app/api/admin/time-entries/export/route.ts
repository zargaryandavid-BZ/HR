import { apiAuthErrorResponse } from "@/lib/api-response";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import {
  startOfCompanyWeek,
  endOfCompanyWeek,
  startOfCompanyMonth,
  startOfCompanyDay,
  endOfCompanyDay,
  endOfCompanyMonth,
  companyDateRange,
  formatCompanyDate,
  formatCompanyTime,
} from "@/lib/time/company-time";
import type { Prisma } from "@prisma/client";

type EntryWithRelations = Prisma.TimeEntryGetPayload<{
  include: {
    employee: {
      select: {
        firstName: true;
        lastName: true;
        employeeNumber: true;
        payType: true;
        payRate: true;
        department: { select: { name: true } };
        position: { select: { name: true } };
      };
    };
    breaks: true;
  };
}>;

function escapeCsv(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  // Text starting with = + - @ (or tab/CR) would run as a formula in Excel; numbers are fine
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(str)) str = `'${str}`;
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function row(fields: (string | number | null | undefined)[]): string {
  return fields.map(escapeCsv).join(",");
}

export async function GET(req: NextRequest) {
  try {
    await requireRole(["HR_ADMIN", "SUPER_ADMIN"]);

    const { searchParams } = new URL(req.url);
    const range = searchParams.get("range") ?? "week";
    const from = searchParams.get("from");
    const to = searchParams.get("to");

    const now = new Date();
    let start: Date, end: Date;

    // Ranges follow the office calendar, not the server's UTC clock
    const customRange = range === "custom" && from && to ? companyDateRange(from, to) : null;
    if (range === "today") {
      start = startOfCompanyDay(now); end = endOfCompanyDay(now);
    } else if (range === "month") {
      start = startOfCompanyMonth(now); end = endOfCompanyMonth(now);
    } else if (customRange) {
      start = customRange.start; end = customRange.end;
    } else {
      // default: current week
      start = startOfCompanyWeek(now, 1);
      end = endOfCompanyWeek(now, 1);
    }

    // Same search and department filter as the screen
    const search = searchParams.get("search")?.trim();
    const department = searchParams.get("department")?.trim();
    const employeeFilter: Prisma.EmployeeWhereInput[] = [];
    if (department) employeeFilter.push({ department: { name: department } });
    const employeeIds = searchParams.get("employeeIds")?.split(",").filter(Boolean) ?? [];
    if (employeeIds.length > 0) employeeFilter.push({ id: { in: employeeIds.slice(0, 500) } });
    if (search) {
      employeeFilter.push({
        OR: [
          { firstName: { contains: search, mode: "insensitive" } },
          { lastName: { contains: search, mode: "insensitive" } },
          ...(search.includes(" ")
            ? [{ AND: [
                { firstName: { contains: search.split(/\s+/)[0], mode: "insensitive" as const } },
                { lastName: { contains: search.split(/\s+/).slice(1).join(" "), mode: "insensitive" as const } },
              ] }]
            : []),
        ],
      });
    }

    const entries = await prisma.timeEntry.findMany({
      where: {
        clockIn: { gte: start, lte: end },
        ...(employeeFilter.length > 0 && { employee: { AND: employeeFilter } }),
      },
      include: {
        employee: {
          select: {
            firstName: true,
            lastName: true,
            employeeNumber: true,
            payType: true,
            payRate: true,
            department: { select: { name: true } },
            position: { select: { name: true } },
          },
        },
        breaks: true,
      },
      orderBy: [{ employee: { lastName: "asc" } }, { clockIn: "asc" }],
    });

    // Build CSV
    const headers = [
      "Employee Name",
      "Employee #",
      "Department",
      "Position",
      "Date",
      "Clock In",
      "Clock Out",
      "Hours Worked",
      "Break Minutes",
      "Breaks Count",
      "Status",
      "Pay Type",
      "Pay Rate",
      "Estimated Pay",
      "Clock In Method",
      "Clock Out Method",
    ];

    const lines: string[] = [headers.join(",")];

    for (const entry of entries as EntryWithRelations[]) {
      const emp = entry.employee;
      const name = `${emp.lastName}, ${emp.firstName}`;
      // Payroll needs office-local times; the server runs in UTC
      const date = formatCompanyDate(new Date(entry.clockIn));
      const clockIn = formatCompanyTime(new Date(entry.clockIn));
      const clockOut = entry.clockOut ? formatCompanyTime(new Date(entry.clockOut)) : "";

      const totalBreakMin = entry.breaks.reduce((sum, b) => sum + (b.durationMin ?? 0), 0);
      const hours = entry.hoursWorked ?? null;

      const payRate = emp.payRate ?? null;
      const estimatedPay =
        emp.payType === "HOURLY" && hours != null && payRate != null
          ? (hours * payRate).toFixed(2)
          : ""; // Salaried pay isn't per shift, so it isn't estimated per row

      lines.push(row([
        name,
        emp.employeeNumber ?? "",
        emp.department?.name ?? "",
        emp.position?.name ?? "",
        date,
        clockIn,
        clockOut,
        hours != null ? hours.toFixed(4) : "",
        totalBreakMin > 0 ? totalBreakMin.toFixed(1) : "0",
        entry.breaks.length,
        entry.status,
        emp.payType ?? "",
        payRate != null ? payRate.toFixed(2) : "",
        estimatedPay,
        entry.clockInMethod ?? "",
        entry.clockOutMethod ?? "",
      ]));
    }

    // Summary rows
    const typedEntries = entries as EntryWithRelations[];
    const totalHours = typedEntries.reduce((s, e) => s + (e.hoursWorked ?? 0), 0);
    const totalPay = typedEntries.reduce((s, e) => {
      const emp = e.employee;
      if (emp.payType === "HOURLY" && e.hoursWorked != null && emp.payRate != null) {
        return s + e.hoursWorked * emp.payRate;
      }
      return s;
    }, 0);

    lines.push(""); // blank line
    lines.push(row(["TOTALS", "", "", "", "", "", "", totalHours.toFixed(4), "", entries.length + " entries", "", "", "", totalPay.toFixed(2), "", ""]));

    const label = range === "custom" && from && to
      ? `${from}_to_${to}`
      : range === "today"
      ? formatCompanyDate(now)
      : range === "month"
      ? formatCompanyDate(now).slice(0, 7)
      : `week-of-${formatCompanyDate(start)}`;

    const filename = `timesheet-${label}.csv`;
    const csv = lines.join("\r\n");

    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const authErrorResponse = apiAuthErrorResponse(err);
    if (authErrorResponse) return authErrorResponse;
    console.error("[timesheet export]", err);
    return new Response("Export failed", { status: 500 });
  }
}
