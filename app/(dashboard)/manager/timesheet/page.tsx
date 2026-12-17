import { requireRole } from "@/lib/auth";
import { PageHeader } from "@/components/shared/page-header";
import { DashboardEmptyState, DashboardPanel } from "@/components/admin/dashboard/dashboard-panel";
import { RangeTabs } from "@/components/manager/range-tabs";
import { StatTile } from "@/components/manager/stat-tile";
import { RANGE_OPTIONS, getTeamHours, parseRange, rangeBounds } from "@/lib/manager/hours";
import { formatCompanyTime } from "@/lib/time/company-time";
import { formatHoursAsHm } from "@/lib/time/hours-worked";
import { formatDisplayDateWithWeekday } from "@/lib/dates";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const METHOD_LABEL: Record<string, string> = {
  PORTAL: "Portal",
  KIOSK: "Clock Station",
  QR_SCAN: "QR scan",
  MANUAL: "Entered by HR",
};

/** Read-only team timesheet: hours per person and every shift in the range */
export default async function ManagerTimesheetPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string }>;
}) {
  const session = await requireRole(["MANAGER", "HR_ADMIN", "SUPER_ADMIN"]);
  const range = parseRange((await searchParams).range, "week");
  const { start, end } = rangeBounds(range);
  const { rows, totals } = await getTeamHours(session, start, end);
  const active = rows.filter((r) => r.shifts.length > 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Team Timesheet"
        description="Hours your team worked. To fix a shift, ask HR: they can edit time entries."
      />

      <RangeTabs options={RANGE_OPTIONS} value={range} param="range" basePath="/manager/timesheet" />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile label="Hours worked" value={formatHoursAsHm(totals.hours)} />
        <StatTile label="Overtime (estimate)" value={formatHoursAsHm(totals.overtime)} tone={totals.overtime ? "amber" : "muted"} />
        <StatTile label="Late arrivals" value={totals.lateArrivals} tone={totals.lateArrivals ? "red" : "muted"} />
        <StatTile
          label="Missed clock-outs"
          value={totals.missingClockOuts}
          tone={totals.missingClockOuts ? "amber" : "muted"}
        />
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
                  <th className="px-4 py-2 text-right font-medium">Overtime</th>
                  <th className="px-4 py-2 text-right font-medium">Late</th>
                  <th className="px-4 py-2 text-right font-medium">Missed clock-out</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r) => (
                  <tr key={r.id} className={cn(r.shifts.length === 0 && "text-muted-foreground")}>
                    <td className="px-4 py-2">
                      <p className="font-medium">{r.name}</p>
                      {r.role && <p className="text-xs text-muted-foreground">{r.role}</p>}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">{r.daysWorked}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatHoursAsHm(r.hours)}</td>
                    <td className={cn("px-4 py-2 text-right tabular-nums", r.overtime > 0 && "text-amber-700")}>
                      {r.overtime > 0 ? formatHoursAsHm(r.overtime) : "–"}
                    </td>
                    <td className={cn("px-4 py-2 text-right tabular-nums", r.lateArrivals > 0 && "text-red-700")}>
                      {r.lateArrivals || "–"}
                    </td>
                    <td className={cn("px-4 py-2 text-right tabular-nums", r.missingClockOuts > 0 && "text-amber-700")}>
                      {r.missingClockOuts || "–"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DashboardPanel>

      {active.length > 0 && (
        <DashboardPanel title="Shifts">
          <div className="divide-y">
            {active.map((r) => (
              <details key={r.id} className="group">
                <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-2.5 text-sm hover:bg-muted/40">
                  <span className="font-medium">{r.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {r.shifts.length} shift{r.shifts.length === 1 ? "" : "s"} · {formatHoursAsHm(r.hours)}
                    <span className="ml-2 inline-block transition-transform group-open:rotate-90">›</span>
                  </span>
                </summary>
                <div className="overflow-x-auto bg-muted/20">
                  <table className="w-full text-xs">
                    <thead className="text-left text-muted-foreground">
                      <tr>
                        <th className="px-4 py-1.5 font-medium">Day</th>
                        <th className="px-4 py-1.5 font-medium">In</th>
                        <th className="px-4 py-1.5 font-medium">Out</th>
                        <th className="px-4 py-1.5 text-right font-medium">Breaks</th>
                        <th className="px-4 py-1.5 text-right font-medium">Hours</th>
                        <th className="px-4 py-1.5 font-medium">How</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {r.shifts.map((s) => (
                        <tr key={s.id}>
                          <td className="px-4 py-1.5">{formatDisplayDateWithWeekday(s.day)}</td>
                          <td className="px-4 py-1.5">
                            {formatCompanyTime(new Date(s.clockIn))}
                            {s.minutesLate > 0 && <span className="ml-1.5 text-red-600">{s.minutesLate} min late</span>}
                          </td>
                          <td className="px-4 py-1.5">
                            {s.clockOut ? (
                              formatCompanyTime(new Date(s.clockOut))
                            ) : s.missingClockOut ? (
                              <span className="font-medium text-amber-700">Missing</span>
                            ) : (
                              <span className="text-green-700">Clocked in</span>
                            )}
                          </td>
                          <td className="px-4 py-1.5 text-right tabular-nums">{s.breakMinutes ? `${s.breakMinutes} min` : "–"}</td>
                          <td className="px-4 py-1.5 text-right tabular-nums">{s.hours ? formatHoursAsHm(s.hours) : "–"}</td>
                          <td className="px-4 py-1.5 text-muted-foreground">{METHOD_LABEL[s.method] ?? s.method}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            ))}
          </div>
        </DashboardPanel>
      )}

      <p className="text-xs text-muted-foreground">
        Overtime is an estimate: the larger of hours over 8 in a day or over 40 in a week. Payroll is the
        final word. Shifts left open from an earlier day count as missed clock-outs and add no hours.
      </p>
    </div>
  );
}
