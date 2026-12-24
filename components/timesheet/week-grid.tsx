"use client";

import { useState } from "react";
import { AlertTriangle, Check, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatHoursAsHm } from "@/lib/time/hours-worked";
import { formatCompanyTime } from "@/lib/time/company-time";
import { entryDay, entryIssues, type TimeEntryRow } from "./entry-parts";

/** "2026-12-20" + n days, as "yyyy-MM-dd" */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

const dayLabel = (day: string, options: Intl.DateTimeFormatOptions) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
};

export const weekRangeLabel = (days: string[]) =>
  `${dayLabel(days[0], { month: "short", day: "numeric" })} – ${dayLabel(days[6], { month: "short", day: "numeric" })}`;

type Cell = {
  hours: number;
  open: boolean;
  issues: string[];
  approved: boolean;
  count: number;
  /** "9:02 AM – 5:30 PM", one per shift that day */
  shifts: string[];
};

function cellFor(entries: TimeEntryRow[], today: string): Cell | null {
  if (entries.length === 0) return null;
  return {
    hours: entries.reduce((sum, e) => sum + (e.hoursWorked ?? 0), 0),
    open: entries.some((e) => !e.clockOut && entryDay(e) === today),
    issues: entries.flatMap((e) => entryIssues(e, today)),
    approved: entries.every((e) => e.status === "APPROVED"),
    count: entries.length,
    shifts: [...entries]
      .sort((a, b) => new Date(a.clockIn).getTime() - new Date(b.clockIn).getTime())
      .map(
        (e) =>
          `${formatCompanyTime(new Date(e.clockIn))} – ${
            e.clockOut ? formatCompanyTime(new Date(e.clockOut)) : entryDay(e) === today ? "still in" : "no clock-out"
          }`
      ),
  };
}

export type WeekPerson = { id: string; name: string; department: string | null };

export function WeekGrid({
  people,
  entries,
  days,
  today,
  onPrev,
  onNext,
  onThisWeek,
  onOpen,
  onApproveClean,
  cleanCount,
  approving,
  loading,
}: {
  people: WeekPerson[];
  entries: TimeEntryRow[];
  /** Seven "yyyy-MM-dd" days, Sunday first */
  days: string[];
  today: string;
  onPrev: () => void;
  onNext: () => void;
  onThisWeek: () => void;
  onOpen: (employeeId: string, day: string) => void;
  onApproveClean: () => void;
  cleanCount: number;
  approving: boolean;
  loading: boolean;
}) {
  const byKey = new Map<string, TimeEntryRow[]>();
  for (const entry of entries) {
    const key = `${entry.employee.id}|${entryDay(entry)}`;
    byKey.set(key, [...(byKey.get(key) ?? []), entry]);
  }
  const isThisWeek = days.includes(today);
  const dayTotals = days.map(() => 0);
  const issueCount = entries.filter((e) => entryIssues(e, today).length > 0).length;
  // Hover card with clock in/out times; fixed position so the table's scroll box can't clip it
  const [hover, setHover] = useState<{ x: number; y: number; cell: Cell } | null>(null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button size="icon" variant="outline" className="h-8 w-8" onClick={onPrev} aria-label="Previous week">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="min-w-36 text-center text-sm font-semibold">{weekRangeLabel(days)}</span>
          <Button size="icon" variant="outline" className="h-8 w-8" onClick={onNext} aria-label="Next week">
            <ChevronRight className="h-4 w-4" />
          </Button>
          {!isThisWeek && (
            <Button size="sm" variant="ghost" onClick={onThisWeek}>
              This week
            </Button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {issueCount > 0 && (
            <span className="inline-flex items-center gap-1.5 text-sm text-amber-800">
              <AlertTriangle className="h-4 w-4" /> {issueCount} {issueCount === 1 ? "day needs" : "days need"} a look
            </span>
          )}
          <Button
            size="sm"
            onClick={onApproveClean}
            disabled={cleanCount === 0 || approving}
            title="Approves every finished day with nothing to check. Days with a warning are left for you."
          >
            <Check className="mr-1 h-4 w-4" />
            {approving ? "Approving…" : `Approve ${cleanCount} clean ${cleanCount === 1 ? "day" : "days"}`}
          </Button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border" onScroll={() => setHover(null)}>
        <table className="w-full min-w-[680px] text-sm">
          <thead>
            <tr className="border-b bg-muted/50 text-xs text-muted-foreground">
              <th className="sticky left-0 bg-muted/50 px-4 py-2 text-left font-medium">Employee</th>
              {days.map((day) => (
                <th
                  key={day}
                  className={cn("px-2 py-2 text-center font-medium", day === today && "text-primary")}
                >
                  <span className="block">{dayLabel(day, { weekday: "short" })}</span>
                  <span className="block font-normal">{dayLabel(day, { month: "short", day: "numeric" })}</span>
                </th>
              ))}
              <th className="px-4 py-2 text-right font-medium">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {loading && (
              <tr>
                <td colSpan={9} className="px-4 py-8 text-center text-muted-foreground">
                  Loading…
                </td>
              </tr>
            )}
            {!loading &&
              people.map((person) => {
                let total = 0;
                return (
                  <tr key={person.id}>
                    <td className="sticky left-0 bg-background px-4 py-1.5">
                      <span className="block max-w-48 truncate font-medium">{person.name}</span>
                      {person.department && (
                        <span className="block max-w-48 truncate text-xs text-muted-foreground">
                          {person.department}
                        </span>
                      )}
                    </td>
                    {days.map((day, i) => {
                      const cell = cellFor(byKey.get(`${person.id}|${day}`) ?? [], today);
                      if (!cell) {
                        return (
                          <td key={day} className={cn("px-1 py-1.5 text-center text-slate-300", day === today && "bg-primary/5")}>
                            ·
                          </td>
                        );
                      }
                      total += cell.hours;
                      dayTotals[i] += cell.hours;
                      return (
                        <td key={day} className={cn("px-1 py-1.5", day === today && "bg-primary/5")}>
                          <button
                            type="button"
                            onClick={() => onOpen(person.id, day)}
                            onMouseEnter={(ev) => {
                              const r = ev.currentTarget.getBoundingClientRect();
                              setHover({ x: r.left + r.width / 2, y: r.top, cell });
                            }}
                            onMouseLeave={() => setHover(null)}
                            aria-label={`${person.name}, ${day}: ${cell.shifts.join(", ")}`}
                            className={cn(
                              "flex h-10 w-full items-center justify-center gap-1 rounded-md border text-sm font-medium tabular-nums transition-colors",
                              cell.issues.length > 0
                                ? "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                                : cell.approved
                                  ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                                  : "border-slate-200 bg-white hover:bg-muted/50"
                            )}
                          >
                            {cell.open ? "In now" : formatHoursAsHm(cell.hours)}
                            {cell.issues.length > 0 ? (
                              <AlertTriangle className="h-3.5 w-3.5" />
                            ) : (
                              cell.approved && <Check className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </td>
                      );
                    })}
                    <td className="px-4 py-1.5 text-right font-semibold tabular-nums">
                      {total > 0 ? formatHoursAsHm(total) : "—"}
                    </td>
                  </tr>
                );
              })}
            {!loading && people.length === 0 && (
              <tr>
                <td colSpan={9} className="px-4 py-8 text-center text-muted-foreground">
                  Nobody matches
                </td>
              </tr>
            )}
          </tbody>
          {!loading && people.length > 0 && (
            <tfoot>
              <tr className="border-t bg-muted/30 text-xs text-muted-foreground">
                <td className="sticky left-0 bg-muted/30 px-4 py-2 font-medium">Total</td>
                {dayTotals.map((h, i) => (
                  <td key={days[i]} className="px-1 py-2 text-center tabular-nums">
                    {h > 0 ? formatHoursAsHm(h) : ""}
                  </td>
                ))}
                <td className="px-4 py-2 text-right font-semibold tabular-nums text-foreground">
                  {formatHoursAsHm(dayTotals.reduce((a, b) => a + b, 0))}
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {hover && (
        <div
          role="tooltip"
          className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-full rounded-md border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md"
          style={{ left: hover.x, top: hover.y - 6 }}
        >
          {hover.cell.shifts.map((shift, i) => (
            <div key={i} className="whitespace-nowrap">
              <span className="text-muted-foreground">In – Out </span>
              <span className="font-medium tabular-nums">{shift}</span>
            </div>
          ))}
          {hover.cell.issues.length > 0 ? (
            <div className="mt-1 text-amber-800">{hover.cell.issues.join(" · ")}</div>
          ) : (
            <div className="mt-1 text-muted-foreground">{hover.cell.approved ? "Approved" : "Not approved yet"}</div>
          )}
        </div>
      )}
      <p className="flex flex-wrap gap-4 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded border border-amber-300 bg-amber-50" /> Needs a look
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded border border-slate-200 bg-white" /> Not approved yet
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded border border-emerald-200 bg-emerald-50" /> Approved
        </span>
        <span>Point at a day to see clock-in and clock-out times. Click it for details, photos and actions.</span>
      </p>
    </div>
  );
}
