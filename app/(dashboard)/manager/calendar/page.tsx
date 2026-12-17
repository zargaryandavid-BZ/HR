import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { DashboardEmptyState, DashboardPanel } from "@/components/admin/dashboard/dashboard-panel";
import { calendarDayBounds, displayName, teamWhere } from "@/lib/manager/team";
import { formatStoredDateRange } from "@/lib/dates";
import { formatCompanyDate } from "@/lib/time/company-time";
import { getAvatarColor } from "@/lib/admin/dashboard-utils";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MAX_PER_DAY = 3;

function parseMonth(value: string | undefined, today: string): { year: number; month: number } {
  const m = value?.match(/^(\d{4})-(\d{2})$/);
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return { year: Number(m[1]), month: Number(m[2]) };
  return { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) };
}

function monthKey(year: number, month: number): string {
  const d = new Date(Date.UTC(year, month - 1, 1));
  return d.toISOString().slice(0, 7);
}

function dayKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Month view of who on the team is off, including pending requests and holidays */
export default async function ManagerCalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const session = await requireRole(["MANAGER", "HR_ADMIN", "SUPER_ADMIN"]);
  const today = formatCompanyDate(new Date());
  const { year, month } = parseMonth((await searchParams).month, today);
  const first = new Date(Date.UTC(year, month - 1, 1, 12));
  const last = new Date(Date.UTC(year, month, 0, 12));
  const where = teamWhere(session);

  const [leaves, holidays] = await Promise.all([
    prisma.leaveRequest.findMany({
      where: {
        employee: where,
        status: { in: ["APPROVED", "PENDING"] },
        startDate: { lte: calendarDayBounds(dayKey(last)).end },
        endDate: { gte: calendarDayBounds(dayKey(first)).start },
      },
      select: {
        id: true,
        status: true,
        startDate: true,
        endDate: true,
        employeeId: true,
        employee: { select: { firstName: true, lastName: true, preferredName: true } },
        leaveType: { select: { name: true } },
      },
      orderBy: { startDate: "asc" },
    }),
    prisma.holiday.findMany({
      where: {
        isCompanyWide: true,
        date: { gte: calendarDayBounds(dayKey(first)).start, lte: calendarDayBounds(dayKey(last)).end },
      },
      select: { id: true, name: true, date: true },
    }),
  ]);

  const holidayByDay = new Map(holidays.map((h) => [dayKey(h.date), h.name]));
  const leavesByDay = new Map<string, typeof leaves>();
  for (const l of leaves) {
    const end = l.endDate.toISOString().slice(0, 10);
    for (let d = new Date(`${l.startDate.toISOString().slice(0, 10)}T12:00:00Z`); dayKey(d) <= end; d.setUTCDate(d.getUTCDate() + 1)) {
      const list = leavesByDay.get(dayKey(d)) ?? [];
      list.push(l);
      leavesByDay.set(dayKey(d), list);
    }
  }

  // Grid: leading blanks for the first weekday, then each day of the month
  const cells: (string | null)[] = Array.from({ length: first.getUTCDay() }, () => null);
  for (let d = new Date(first); d <= last; d.setUTCDate(d.getUTCDate() + 1)) cells.push(dayKey(d));
  while (cells.length % 7 !== 0) cells.push(null);

  const title = first.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const prev = monthKey(year, month - 1);
  const next = monthKey(year, month + 1);

  return (
    <div className="space-y-6">
      <PageHeader title="Team Calendar" description="Who's off and when. Dashed entries are still waiting for approval." />

      <div className="flex items-center gap-2">
        <Button asChild variant="outline" size="icon" aria-label="Previous month">
          <Link href={`/manager/calendar?month=${prev}`}><ChevronLeft className="h-4 w-4" /></Link>
        </Button>
        <h2 className="min-w-40 text-center text-lg font-semibold">{title}</h2>
        <Button asChild variant="outline" size="icon" aria-label="Next month">
          <Link href={`/manager/calendar?month=${next}`}><ChevronRight className="h-4 w-4" /></Link>
        </Button>
        {monthKey(year, month) !== today.slice(0, 7) && (
          <Button asChild variant="ghost" size="sm">
            <Link href="/manager/calendar">Today</Link>
          </Button>
        )}
      </div>

      <div className="overflow-x-auto rounded-lg border bg-card shadow-sm">
        <div className="grid min-w-[720px] grid-cols-7">
          {WEEKDAYS.map((w) => (
            <div key={w} className="border-b bg-muted/40 px-2 py-1.5 text-xs font-medium text-muted-foreground">{w}</div>
          ))}
          {cells.map((day, i) => {
            if (!day) return <div key={`blank-${i}`} className="min-h-24 border-b border-r bg-muted/20" />;
            const dayLeaves = leavesByDay.get(day) ?? [];
            const holiday = holidayByDay.get(day);
            const weekend = i % 7 === 0 || i % 7 === 6;
            return (
              <div key={day} className={cn("min-h-24 border-b border-r p-1.5", weekend && "bg-muted/20")}>
                <div className="mb-1 flex items-center justify-between">
                  <span
                    className={cn(
                      "inline-flex h-6 w-6 items-center justify-center rounded-full text-xs",
                      day === today ? "bg-primary font-semibold text-primary-foreground" : "text-muted-foreground"
                    )}
                  >
                    {Number(day.slice(8))}
                  </span>
                </div>
                {holiday && (
                  <p className="mb-1 truncate rounded bg-blue-50 px-1.5 py-0.5 text-[11px] font-medium text-blue-700">{holiday}</p>
                )}
                {!weekend &&
                  dayLeaves.slice(0, MAX_PER_DAY).map((l) => (
                    <p
                      key={l.id}
                      title={`${displayName(l.employee)} · ${l.leaveType.name}${l.status === "PENDING" ? " (pending)" : ""}`}
                      className={cn(
                        "mb-0.5 flex items-center gap-1 truncate rounded px-1.5 py-0.5 text-[11px]",
                        l.status === "PENDING" ? "border border-dashed border-amber-300 text-amber-800" : "bg-muted"
                      )}
                    >
                      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", getAvatarColor(l.employeeId))} />
                      {displayName(l.employee)}
                    </p>
                  ))}
                {!weekend && dayLeaves.length > MAX_PER_DAY && (
                  <p className="px-1.5 text-[11px] text-muted-foreground">+{dayLeaves.length - MAX_PER_DAY} more</p>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <DashboardPanel title="This month's time off">
        {leaves.length === 0 ? (
          <DashboardEmptyState message="No one on your team is off this month." />
        ) : (
          <ul className="divide-y">
            {leaves.map((l) => (
              <li key={l.id} className="flex items-center gap-3 px-4 py-2.5">
                <span className={cn("h-2 w-2 shrink-0 rounded-full", getAvatarColor(l.employeeId))} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{displayName(l.employee)}</p>
                  <p className="truncate text-xs text-muted-foreground">{l.leaveType.name}</p>
                </div>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {formatStoredDateRange(l.startDate.toISOString().slice(0, 10), l.endDate.toISOString().slice(0, 10))}
                </span>
                {l.status === "PENDING" && (
                  <Link href="/manager/leave-approvals" className="shrink-0 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
                    Pending
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
      </DashboardPanel>
    </div>
  );
}
