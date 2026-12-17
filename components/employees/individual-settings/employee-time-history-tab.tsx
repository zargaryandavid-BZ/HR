"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDisplayDateWithWeekday, formatDisplayMonthDay } from "@/lib/dates";
import { formatCompanyDate, formatCompanyTime } from "@/lib/time/company-time";
import { cn } from "@/lib/utils";

type TimeRow = {
  id: string;
  clockIn: string;
  clockOut: string | null;
  hours: number;
  status: string;
  clockInMethod: string;
  clockOutMethod: string | null;
  notes: string | null;
  day: string;
  breakMinutes: number;
};

type TimeHistory = {
  from: string;
  to: string;
  entries: TimeRow[];
  weeks: { weekStart: string; hours: number; estimatedOvertime: number }[];
  summary: { totalHours: number; daysWorked: number; openEntries: number; entryCount: number };
};

type Preset = "14d" | "this-month" | "last-month" | "custom";

/** YYYY-MM-DD shifted by whole days (calendar math on the date string) */
function shiftDay(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function presetRange(preset: Exclude<Preset, "custom">): { from: string; to: string } {
  const today = formatCompanyDate(new Date());
  const [y, m] = today.split("-").map(Number);
  if (preset === "this-month") {
    return { from: `${today.slice(0, 7)}-01`, to: today };
  }
  if (preset === "last-month") {
    const first = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
    const last = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
    return { from: first, to: last };
  }
  return { from: shiftDay(today, -13), to: today };
}

function formatHours(hours: number): string {
  const h = Math.floor(hours);
  const m = Math.round((hours - h) * 60);
  return m === 60 ? `${h + 1}h 00m` : `${h}h ${String(m).padStart(2, "0")}m`;
}

const METHOD_LABEL: Record<string, string> = {
  PORTAL: "Portal",
  KIOSK: "Clock Station",
  QR_SCAN: "QR scan",
  MANUAL: "Entered by HR",
};

/** Time entry history for one employee, with day and week totals */
export function EmployeeTimeHistoryTab({ employeeId }: { employeeId: string }) {
  const [preset, setPreset] = useState<Preset>("14d");
  const [custom, setCustom] = useState(() => presetRange("14d"));
  const range = preset === "custom" ? custom : presetRange(preset);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["employee-time-history", employeeId, range.from, range.to],
    queryFn: async () => {
      const params = new URLSearchParams({ from: range.from, to: range.to });
      const res = await fetch(`/api/employees/${employeeId}/time-entries?${params}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.message ?? "Failed to load time history");
      return json.data as TimeHistory;
    },
    enabled: range.from <= range.to,
  });

  const byDay = useMemo(() => {
    const groups = new Map<string, TimeRow[]>();
    for (const entry of data?.entries ?? []) {
      groups.set(entry.day, [...(groups.get(entry.day) ?? []), entry]);
    }
    return [...groups.entries()];
  }, [data]);

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0">
        <CardTitle>Time History</CardTitle>
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ["14d", "Last 14 days"],
              ["this-month", "This month"],
              ["last-month", "Last month"],
              ["custom", "Custom"],
            ] as const
          ).map(([value, label]) => (
            <Button
              key={value}
              size="sm"
              variant={preset === value ? "default" : "outline"}
              onClick={() => setPreset(value)}
            >
              {label}
            </Button>
          ))}
          {preset === "custom" ? (
            <div className="flex items-center gap-1">
              <Input
                type="date"
                className="h-8 w-[150px]"
                aria-label="From"
                value={custom.from}
                onChange={(e) => e.target.value && setCustom((c) => ({ ...c, from: e.target.value }))}
              />
              <span className="text-muted-foreground">–</span>
              <Input
                type="date"
                className="h-8 w-[150px]"
                aria-label="To"
                value={custom.to}
                onChange={(e) => e.target.value && setCustom((c) => ({ ...c, to: e.target.value }))}
              />
            </div>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : isError ? (
          <div className="text-sm text-muted-foreground">
            Couldn&apos;t load time history.{" "}
            <Button variant="link" className="h-auto p-0" onClick={() => refetch()}>
              Try again
            </Button>
          </div>
        ) : !data ? (
          <p className="text-sm text-muted-foreground">Pick a start date before the end date.</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Hours worked" value={formatHours(data.summary.totalHours)} />
              <Stat label="Days worked" value={String(data.summary.daysWorked)} />
              <Stat label="Shifts" value={String(data.summary.entryCount)} />
              <Stat
                label="Still clocked in / missing out"
                value={String(data.summary.openEntries)}
                warn={data.summary.openEntries > 0}
              />
            </div>

            {data.weeks.length > 0 ? (
              <div className="rounded-md border">
                <div className="border-b bg-muted/50 px-3 py-2 text-xs font-medium text-muted-foreground">
                  Weekly totals (weeks start Sunday)
                </div>
                <div className="divide-y">
                  {data.weeks.map((week) => (
                    <div key={week.weekStart} className="flex items-center justify-between px-3 py-2 text-sm">
                      <span>
                        Week of {formatDisplayMonthDay(week.weekStart)} – {formatDisplayMonthDay(shiftDay(week.weekStart, 6))}
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="font-medium">{formatHours(week.hours)}</span>
                        {week.estimatedOvertime > 0 ? (
                          <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800">
                            ~{formatHours(week.estimatedOvertime)} overtime
                          </Badge>
                        ) : null}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {byDay.length === 0 ? (
              <p className="text-sm text-muted-foreground">No time entries in this period.</p>
            ) : (
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                      <th className="px-3 py-2 font-medium">Date</th>
                      <th className="px-3 py-2 font-medium">In</th>
                      <th className="px-3 py-2 font-medium">Out</th>
                      <th className="px-3 py-2 font-medium">Breaks</th>
                      <th className="px-3 py-2 font-medium">Hours</th>
                      <th className="px-3 py-2 font-medium">How</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {byDay.map(([day, rows]) =>
                      rows.map((row, index) => (
                        <tr key={row.id} className={cn(!row.clockOut && "bg-amber-50/60")}>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {index === 0 ? formatDisplayDateWithWeekday(day) : ""}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">{formatCompanyTime(new Date(row.clockIn))}</td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {row.clockOut ? (
                              formatCompanyTime(new Date(row.clockOut))
                            ) : (
                              <span className="text-amber-700">
                                {day === formatCompanyDate(new Date()) ? "Clocked in" : "Missing"}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {row.breakMinutes > 0 ? `${row.breakMinutes} min` : "—"}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap font-medium">
                            {row.clockOut ? formatHours(row.hours) : "—"}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                            {METHOD_LABEL[row.clockInMethod] ?? row.clockInMethod}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex justify-end">
              <Button variant="outline" size="sm" asChild>
                <Link href="/admin/timesheet">Edit entries in Timesheet</Link>
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className={cn("rounded-md border p-3", warn && "border-amber-300 bg-amber-50")}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold">{value}</p>
    </div>
  );
}
