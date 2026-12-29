"use client";

import { useState } from "react";
import { AlertTriangle, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { companyMinutesOfDay } from "@/lib/time/company-time";
import { LATE_GRACE_MINUTES } from "@/lib/time/day-plan-types";
import { formatHoursAsHm, formatSecondsAsHm } from "@/lib/time/hours-worked";
import { timeToMinutes } from "@/lib/schedule";
import { entryIssues, shiftTime, timeOf, type LiveEmployee, type TimeEntryRow } from "./entry-parts";

type State = "working" | "break" | "late" | "upcoming" | "done" | "off";

export type TodayRow = {
  id: string;
  name: string;
  department: string | null;
  state: State;
  /** What they are doing, in words: "On lunch · 12m", "Starts 9:00 AM" */
  detail: string;
  inTime: string | null;
  outTime: string | null;
  hours: string | null;
  issues: string[];
};

const STATE_ORDER: State[] = ["working", "break", "late", "upcoming", "done", "off"];

const STATE_STYLE: Record<State, { dot: string; label: string }> = {
  working: { dot: "bg-green-500", label: "Working" },
  break: { dot: "bg-amber-400", label: "On break" },
  late: { dot: "bg-red-500", label: "Not in yet" },
  upcoming: { dot: "bg-slate-300", label: "Starts later" },
  done: { dot: "bg-slate-400", label: "Clocked out" },
  off: { dot: "bg-slate-200", label: "Off today" },
};

/** Minutes after the shift ends before "still clocked in" becomes a problem */
const OVERTIME_ALERT_MINUTES = 30;

/** One line per person: what they are doing now, and anything that needs a manager */
export function buildTodayRows(live: LiveEmployee[], entries: TimeEntryRow[], now = new Date()): TodayRow[] {
  const nowMin = companyMinutesOfDay(now);
  const byEmployee = new Map<string, TimeEntryRow[]>();
  for (const entry of entries) {
    const list = byEmployee.get(entry.employee.id) ?? [];
    list.push(entry);
    byEmployee.set(entry.employee.id, list);
  }

  return live.map((emp) => {
    const own = (byEmployee.get(emp.id) ?? []).sort((a, z) => a.clockIn.localeCompare(z.clockIn));
    const issues = own.flatMap((e) => entryIssues(e));
    if (emp.openShiftFrom) {
      const day = new Date(`${emp.openShiftFrom}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
      issues.unshift(`No clock-out on ${day}`);
    }
    const start = emp.shiftStart ? timeToMinutes(emp.shiftStart) : null;
    const end = emp.shiftEnd ? timeToMinutes(emp.shiftEnd) : null;
    const paidHours = own.reduce((sum, e) => sum + (e.hoursWorked ?? 0), 0);
    const first = own[0] ?? null;
    const last = own[own.length - 1] ?? null;

    let state: State;
    let detail: string;
    if (emp.isOnBreak) {
      state = "break";
      detail = `On ${emp.breakType === "MEAL" ? "lunch" : "break"} · ${formatSecondsAsHm(emp.breakElapsed)}`;
    } else if (emp.isClockedIn) {
      state = "working";
      detail = emp.shiftEnd ? `Until ${shiftTime(emp.shiftEnd)}` : "Working";
      if (end !== null && nowMin > end + OVERTIME_ALERT_MINUTES) issues.push("Still clocked in after shift");
    } else if (last) {
      state = "done";
      detail = last.clockOut ? `Left at ${timeOf(last.clockOut)}` : "Clocked out";
    } else if (emp.onLeave) {
      state = "off";
      detail = `${emp.onLeave} · approved`;
    } else if (start !== null && nowMin > start + LATE_GRACE_MINUTES) {
      state = "late";
      const missed = end !== null && nowMin > end;
      detail = `${missed ? "Did not come in" : "Not in yet"} · shift ${shiftTime(emp.shiftStart!)}`;
      issues.unshift(missed ? "Did not come in" : "Not in yet");
    } else if (start !== null) {
      state = "upcoming";
      detail = `Starts ${shiftTime(emp.shiftStart!)}`;
    } else {
      state = "off";
      detail = "Off today";
    }

    const openSeconds = emp.isClockedIn ? emp.elapsed : 0;
    return {
      id: emp.id,
      name: emp.name,
      department: emp.department,
      state,
      detail,
      inTime: first ? timeOf(first.clockIn) : null,
      outTime: !emp.isClockedIn && last?.clockOut ? timeOf(last.clockOut) : null,
      hours:
        openSeconds > 0
          ? formatSecondsAsHm(openSeconds + Math.round(paidHours * 3600))
          : paidHours > 0
            ? formatHoursAsHm(paidHours)
            : null,
      issues,
    };
  });
}

function Row({ row, onOpen }: { row: TodayRow; onOpen: (id: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(row.id)}
      className="grid w-full grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-2.5 text-left transition-colors hover:bg-muted/40 md:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_5rem_5rem_4.5rem_13rem]"
    >
      <span className="flex min-w-0 items-center gap-3">
        <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", STATE_STYLE[row.state].dot)} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{row.name}</span>
          {row.department && <span className="block truncate text-xs text-muted-foreground">{row.department}</span>}
        </span>
      </span>
      <span className="hidden truncate text-sm text-muted-foreground md:block">{row.detail}</span>
      <span className="hidden text-sm tabular-nums md:block">{row.inTime ?? "—"}</span>
      <span className="hidden text-sm tabular-nums md:block">{row.outTime ?? "—"}</span>
      <span className="hidden text-sm font-medium tabular-nums md:block">{row.hours ?? "—"}</span>
      <span className="flex flex-wrap items-center justify-end gap-1.5">
        {row.issues.slice(0, 2).map((issue) => (
          <span
            key={issue}
            className="hidden whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 sm:inline"
          >
            {issue}
          </span>
        ))}
        {row.issues.length > 2 && (
          <span className="hidden text-xs text-amber-800 sm:inline">+{row.issues.length - 2}</span>
        )}
        <span className="text-xs text-muted-foreground md:hidden">{row.detail}</span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
      </span>
    </button>
  );
}

const HEADER = (
  <div className="hidden grid-cols-[minmax(0,2fr)_minmax(0,2fr)_5rem_5rem_4.5rem_13rem] gap-x-4 border-b bg-muted/50 px-4 py-2 text-xs font-medium text-muted-foreground md:grid">
    <span>Employee</span>
    <span>Now</span>
    <span>In</span>
    <span>Out</span>
    <span>Hours</span>
    <span />
  </div>
);

export function TodayBoard({ rows, onOpen }: { rows: TodayRow[]; onOpen: (employeeId: string) => void }) {
  const [stateFilter, setStateFilter] = useState<State | null>(null);

  const counts = Object.fromEntries(STATE_ORDER.map((s) => [s, rows.filter((r) => r.state === s).length])) as Record<
    State,
    number
  >;
  const sorted = [...rows].sort(
    (a, z) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(z.state) || a.name.localeCompare(z.name)
  );
  const shown = stateFilter ? sorted.filter((r) => r.state === stateFilter) : sorted;
  const attention = shown.filter((r) => r.issues.length > 0);
  const rest = shown.filter((r) => r.issues.length === 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {STATE_ORDER.filter((s) => counts[s] > 0).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setStateFilter(stateFilter === s ? null : s)}
            className={cn(
              "inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm transition-colors",
              stateFilter === s ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted/50"
            )}
          >
            <span className={cn("h-2 w-2 rounded-full", STATE_STYLE[s].dot)} />
            {STATE_STYLE[s].label}
            <span className="font-semibold tabular-nums">{counts[s]}</span>
          </button>
        ))}
        {stateFilter && (
          <button type="button" onClick={() => setStateFilter(null)} className="text-sm text-muted-foreground underline">
            Show everyone
          </button>
        )}
      </div>

      {attention.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-amber-200">
          <div className="flex items-center gap-2 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-900">
            <AlertTriangle className="h-4 w-4" />
            Needs attention · {attention.length}
          </div>
          {HEADER}
          <div className="divide-y">
            {attention.map((row) => (
              <Row key={row.id} row={row} onOpen={onOpen} />
            ))}
          </div>
        </div>
      )}

      <div className="overflow-hidden rounded-lg border">
        {HEADER}
        <div className="divide-y">
          {rest.map((row) => (
            <Row key={row.id} row={row} onOpen={onOpen} />
          ))}
          {rest.length === 0 && (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">
              {shown.length === 0 ? "Nobody matches" : "Everyone here needs attention"}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
