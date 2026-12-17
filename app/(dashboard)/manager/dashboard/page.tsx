import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { CountBadge, DashboardEmptyState, DashboardPanel } from "@/components/admin/dashboard/dashboard-panel";
import { AutoRefresh } from "@/components/manager/auto-refresh";
import { PresenceList } from "@/components/manager/presence-list";
import { StatTile } from "@/components/manager/stat-tile";
import { calendarDayBounds, displayName, getTeamPresence, teamWhere } from "@/lib/manager/team";
import { formatStoredDateRange, formatDisplayMonthDay } from "@/lib/dates";
import { formatCompanyDate, formatCompanyTime, startOfCompanyDay } from "@/lib/time/company-time";
import { formatLeaveRequestAmount } from "@/lib/leave/duration";

export const dynamic = "force-dynamic";

const UPCOMING_DAYS = 14;

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Next occurrence of a month/day (birthday or work anniversary) on or after `today` */
function nextOccurrence(date: Date, today: string): string {
  const year = Number(today.slice(0, 4));
  const md = date.toISOString().slice(5, 10);
  const thisYear = `${year}-${md}`;
  return thisYear >= today ? thisYear : `${year + 1}-${md}`;
}

/** Manager home: today's attendance, approvals waiting, who's out soon, and dates to know */
export default async function ManagerDashboardPage() {
  const session = await requireRole(["MANAGER", "HR_ADMIN", "SUPER_ADMIN"]);
  const now = new Date();
  const today = formatCompanyDate(now);
  const horizon = addDays(today, UPCOMING_DAYS);
  const where = teamWhere(session);

  const [presence, pending, upcomingLeave, missedClockOuts, people] = await Promise.all([
    getTeamPresence(session, now),
    prisma.leaveRequest.findMany({
      where: { employee: where, status: "PENDING" },
      select: {
        id: true,
        startDate: true,
        endDate: true,
        workingDays: true,
        workingHours: true,
        employee: { select: { firstName: true, lastName: true, preferredName: true } },
        leaveType: { select: { name: true } },
      },
      orderBy: { startDate: "asc" },
    }),
    prisma.leaveRequest.findMany({
      where: {
        employee: where,
        status: "APPROVED",
        startDate: { lte: calendarDayBounds(horizon).end },
        endDate: { gte: calendarDayBounds(addDays(today, 1)).start },
      },
      select: {
        id: true,
        startDate: true,
        endDate: true,
        employee: { select: { firstName: true, lastName: true, preferredName: true } },
        leaveType: { select: { name: true } },
      },
      orderBy: { startDate: "asc" },
      take: 8,
    }),
    prisma.timeEntry.count({
      where: {
        employee: where,
        status: "FLAGGED",
        clockIn: { gte: startOfCompanyDay(new Date(now.getTime() - 14 * 86_400_000)) },
      },
    }),
    prisma.employee.findMany({
      where,
      select: { id: true, firstName: true, lastName: true, preferredName: true, birthdate: true, startDate: true },
    }),
  ]);

  const dates = people
    .flatMap((p) => {
      const out: { key: string; day: string; name: string; what: string }[] = [];
      if (p.birthdate) out.push({ key: `${p.id}-b`, day: nextOccurrence(p.birthdate, today), name: displayName(p), what: "Birthday" });
      if (p.startDate) {
        const day = nextOccurrence(p.startDate, today);
        const years = Number(day.slice(0, 4)) - p.startDate.getUTCFullYear();
        if (years > 0) out.push({ key: `${p.id}-a`, day, name: displayName(p), what: `${years} year${years === 1 ? "" : "s"} with us` });
      }
      return out;
    })
    .filter((d) => d.day <= horizon)
    .sort((a, b) => a.day.localeCompare(b.day));

  const { counts } = presence;
  const firstName = session.employee?.firstName ?? session.name?.split(" ")[0] ?? "";

  return (
    <div className="space-y-6">
      <AutoRefresh seconds={60} />
      <PageHeader
        title={firstName ? `Hi ${firstName}` : "Manager Dashboard"}
        description={`Your team today. Updated ${formatCompanyTime(now)}.`}
      />

      {presence.holiday && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
          Today is a company holiday: <strong>{presence.holiday}</strong>.
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatTile label="Team" value={presence.rows.length} href="/manager/presence" />
        <StatTile label="Working now" value={counts.IN + counts.ON_BREAK} tone="green" href="/manager/presence" />
        <StatTile
          label="Late or absent"
          value={counts.LATE + counts.ABSENT}
          hint={counts.ABSENT ? `${counts.ABSENT} absent` : undefined}
          tone={counts.LATE + counts.ABSENT ? "red" : "muted"}
          href="/manager/presence"
        />
        <StatTile label="On leave today" value={counts.ON_LEAVE} tone="blue" href="/manager/calendar" />
        <StatTile
          label="Leave to approve"
          value={pending.length}
          tone={pending.length ? "amber" : "muted"}
          href="/manager/leave-approvals"
        />
        <StatTile
          label="Missed clock-outs"
          value={missedClockOuts}
          hint="Last 14 days"
          tone={missedClockOuts ? "amber" : "muted"}
          href="/manager/timesheet?range=last14"
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <DashboardPanel
          title="Leave waiting for you"
          badge={
            pending.length > 0 ? (
              <CountBadge count={pending.length} label="pending" className="border-amber-200 bg-amber-50 text-amber-700" />
            ) : undefined
          }
        >
          {pending.length === 0 ? (
            <DashboardEmptyState message="Nothing to approve." />
          ) : (
            <>
              <ul className="divide-y">
                {pending.slice(0, 5).map((r) => (
                  <li key={r.id} className="flex items-center gap-3 px-4 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{displayName(r.employee)}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {r.leaveType.name} · {formatStoredDateRange(r.startDate.toISOString().slice(0, 10), r.endDate.toISOString().slice(0, 10))} ·{" "}
                        {formatLeaveRequestAmount(r.workingDays, r.workingHours)}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="border-t px-4 py-2.5">
                <Button asChild size="sm" variant="outline">
                  <Link href="/manager/leave-approvals">Review requests</Link>
                </Button>
              </div>
            </>
          )}
        </DashboardPanel>

        <DashboardPanel title={`Out in the next ${UPCOMING_DAYS} days`}>
          {upcomingLeave.length === 0 ? (
            <DashboardEmptyState message="No approved leave coming up." />
          ) : (
            <ul className="divide-y">
              {upcomingLeave.map((r) => (
                <li key={r.id} className="flex items-center gap-3 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{displayName(r.employee)}</p>
                    <p className="truncate text-xs text-muted-foreground">{r.leaveType.name}</p>
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {formatStoredDateRange(r.startDate.toISOString().slice(0, 10), r.endDate.toISOString().slice(0, 10))}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </DashboardPanel>

        <DashboardPanel
          title="Attendance today"
          badge={
            <Link href="/manager/presence" className="text-xs font-medium text-primary hover:underline">
              Full board
            </Link>
          }
        >
          <PresenceList rows={presence.rows} limit={8} />
        </DashboardPanel>

        <DashboardPanel title="Birthdays and work anniversaries">
          {dates.length === 0 ? (
            <DashboardEmptyState message={`None in the next ${UPCOMING_DAYS} days.`} />
          ) : (
            <ul className="divide-y">
              {dates.map((d) => (
                <li key={d.key} className="flex items-center gap-3 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{d.name}</p>
                    <p className="truncate text-xs text-muted-foreground">{d.what}</p>
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {d.day === today ? "Today" : formatDisplayMonthDay(d.day)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </DashboardPanel>
      </div>
    </div>
  );
}
