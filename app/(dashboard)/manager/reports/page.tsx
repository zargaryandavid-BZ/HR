import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { DashboardEmptyState, DashboardPanel } from "@/components/admin/dashboard/dashboard-panel";
import { CsvButton } from "@/components/manager/csv-button";
import { StatTile } from "@/components/manager/stat-tile";
import { getTeamHours } from "@/lib/manager/hours";
import { companyDateRange, formatCompanyDate } from "@/lib/time/company-time";
import { formatHoursAsHm } from "@/lib/time/hours-worked";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Monthly team report: hours, overtime, punctuality and leave per person, with CSV export */
export default async function ManagerReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const session = await requireRole(["MANAGER", "HR_ADMIN", "SUPER_ADMIN"]);
  const today = formatCompanyDate(new Date());
  const thisMonth = today.slice(0, 7);
  const param = (await searchParams).month;
  const month = param && /^\d{4}-(0[1-9]|1[0-2])$/.test(param) && param <= thisMonth ? param : thisMonth;

  const year = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  const lastDay = new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10);
  // A month in progress is reported up to today
  const toDay = month === thisMonth ? today : lastDay;
  const { start, end } = companyDateRange(`${month}-01`, toDay)!;
  const { rows, totals } = await getTeamHours(session, start, end);

  const prev = new Date(Date.UTC(year, m - 2, 1)).toISOString().slice(0, 7);
  const next = new Date(Date.UTC(year, m, 1)).toISOString().slice(0, 7);
  const title = new Date(Date.UTC(year, m - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const worked = rows.filter((r) => r.daysWorked > 0);
  const avgHours = worked.length ? totals.hours / worked.length : 0;

  const csvRows: (string | number)[][] = [
    ["Employee", "Role", "Days worked", "Hours", "Avg hours per day", "Overtime (estimate)", "Late arrivals", "Missed clock-outs", "Leave days"],
    ...rows.map((r) => [
      r.name,
      r.role ?? "",
      r.daysWorked,
      round(r.hours),
      r.daysWorked ? round(r.hours / r.daysWorked) : 0,
      round(r.overtime),
      r.lateArrivals,
      r.missingClockOuts,
      r.leaveDays,
    ]),
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Team Reports"
        description="Monthly hours, overtime, punctuality and leave for your team."
        actions={<CsvButton filename={`team-report-${month}.csv`} rows={csvRows} />}
      />

      <div className="flex items-center gap-2">
        <Button asChild variant="outline" size="icon" aria-label="Previous month">
          <Link href={`/manager/reports?month=${prev}`}><ChevronLeft className="h-4 w-4" /></Link>
        </Button>
        <h2 className="min-w-40 text-center text-lg font-semibold">{title}</h2>
        {month < thisMonth ? (
          <Button asChild variant="outline" size="icon" aria-label="Next month">
            <Link href={`/manager/reports?month=${next}`}><ChevronRight className="h-4 w-4" /></Link>
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">so far</span>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <StatTile label="Total hours" value={formatHoursAsHm(totals.hours)} />
        <StatTile label="Avg per person" value={formatHoursAsHm(avgHours)} hint={`${worked.length} people worked`} />
        <StatTile label="Overtime (estimate)" value={formatHoursAsHm(totals.overtime)} tone={totals.overtime ? "amber" : "muted"} />
        <StatTile label="Late arrivals" value={totals.lateArrivals} tone={totals.lateArrivals ? "red" : "muted"} />
        <StatTile label="Leave days taken" value={totals.leaveDays} tone="blue" />
      </div>

      <DashboardPanel title="By person">
        {rows.length === 0 ? (
          <DashboardEmptyState message="No one is on your team yet. Ask HR to set you as their manager." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-medium">Employee</th>
                  <th className="px-4 py-2 text-right font-medium">Days</th>
                  <th className="px-4 py-2 text-right font-medium">Hours</th>
                  <th className="px-4 py-2 text-right font-medium">Avg / day</th>
                  <th className="px-4 py-2 text-right font-medium">Overtime</th>
                  <th className="px-4 py-2 text-right font-medium">Late</th>
                  <th className="px-4 py-2 text-right font-medium">Missed clock-out</th>
                  <th className="px-4 py-2 text-right font-medium">Leave days</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {[...rows]
                  .sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name))
                  .map((r) => (
                    <tr key={r.id} className={cn(r.daysWorked === 0 && "text-muted-foreground")}>
                      <td className="px-4 py-2">
                        <p className="font-medium">{r.name}</p>
                        {r.role && <p className="text-xs text-muted-foreground">{r.role}</p>}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">{r.daysWorked}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{formatHoursAsHm(r.hours)}</td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {r.daysWorked ? formatHoursAsHm(r.hours / r.daysWorked) : "–"}
                      </td>
                      <td className={cn("px-4 py-2 text-right tabular-nums", r.overtime > 0 && "text-amber-700")}>
                        {r.overtime > 0 ? formatHoursAsHm(r.overtime) : "–"}
                      </td>
                      <td className={cn("px-4 py-2 text-right tabular-nums", r.lateArrivals > 0 && "text-red-700")}>
                        {r.lateArrivals || "–"}
                      </td>
                      <td className={cn("px-4 py-2 text-right tabular-nums", r.missingClockOuts > 0 && "text-amber-700")}>
                        {r.missingClockOuts || "–"}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">{r.leaveDays || "–"}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </DashboardPanel>

      <p className="text-xs text-muted-foreground">
        Overtime is an estimate (over 8 hours a day or 40 a week, whichever is more). Late arrivals compare
        each day&apos;s first clock-in with the person&apos;s schedule, allowing 5 minutes. Leave days count
        approved weekdays off.
      </p>
    </div>
  );
}
