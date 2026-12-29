"use client";

import { Coffee, Utensils } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatBreakTime } from "@/lib/breaks/schedule-helpers";
import { timeToMinutes } from "@/lib/schedule";
import { companyMinutesOfDay, formatCompanyDate, formatCompanyTime } from "@/lib/time/company-time";
import { AUTO_CLOCK_OUT_NOTE, LATE_GRACE_MINUTES, type DayPlan } from "@/lib/time/day-plan-types";
import { formatHoursAsHm, formatMinutesAsHm } from "@/lib/time/hours-worked";
import { ClockPhotosButton, type KioskEventRow } from "./clock-photos-dialog";
import { EditHistory } from "./edit-history";
import { lateLabel } from "./day-plan-summary";

export type LiveEmployee = {
  id: string;
  name: string;
  department: string | null;
  position: string | null;
  isClockedIn: boolean;
  isOnBreak: boolean;
  clockIn: string | null;
  elapsed: number;
  breakStartedAt: string | null;
  breakType?: string | null;
  breakElapsed: number;
  /** Today's scheduled shift ("HH:MM"), null when none */
  shiftStart?: string | null;
  shiftEnd?: string | null;
  /** Approved time off covering today, e.g. "PTO" */
  onLeave?: string | null;
  /** "yyyy-MM-dd" of an earlier day's shift that was never clocked out */
  openShiftFrom?: string | null;
};

export type TimeEntryRow = {
  id: string;
  clockIn: string;
  clockOut: string | null;
  hoursWorked: number | null;
  status: string;
  notes?: string | null;
  employee: {
    id: string;
    firstName: string;
    lastName: string;
    department: { name: string } | null;
  };
  breaks?: Array<{
    id: string;
    breakType: string;
    startedAt: string;
    endedAt: string | null;
    durationMin: number | null;
  }>;
  kioskEvents?: KioskEventRow[];
  /** That day's schedule: late or early and the expected breaks; null when unknown */
  plan?: DayPlan | null;
};

/** The system clocked this shift out at its scheduled end */
export const isAutoClockedOut = (e: TimeEntryRow) => !!e.notes?.includes(AUTO_CLOCK_OUT_NOTE);

export const entryName = (e: TimeEntryRow) => `${e.employee.firstName} ${e.employee.lastName}`;
export const entryDay = (e: TimeEntryRow) => formatCompanyDate(new Date(e.clockIn));
export const timeOf = (iso: string) => formatCompanyTime(new Date(iso));

/** "09:00" → "9:00 AM" */
export const shiftTime = (hhmm: string) => formatBreakTime(hhmm);

/** Problems a manager should look at before approving; empty = a clean day */
export function entryIssues(entry: TimeEntryRow, today = formatCompanyDate(new Date())): string[] {
  const issues: string[] = [];
  const late = entry.plan?.minutesLate ?? 0;
  if (late > LATE_GRACE_MINUTES) issues.push(lateLabel(late));
  if (!entry.clockOut && entryDay(entry) < today) issues.push("No clock-out");
  if (isAutoClockedOut(entry)) issues.push("Auto clocked out");
  const toReview = (entry.kioskEvents ?? []).filter((k) => k.needsReview && !k.reviewedAt).length;
  if (toReview > 0) issues.push(toReview === 1 ? "1 photo to check" : `${toReview} photos to check`);
  if (entry.status === "FLAGGED") issues.push("Flagged");
  return issues;
}

/** Finished and not approved yet; flagged days can be approved once someone has checked them */
export const canApprove = (entry: Pick<TimeEntryRow, "status" | "clockOut">) =>
  !!entry.clockOut && (entry.status === "COMPLETED" || entry.status === "FLAGGED");

/** Finished, not approved yet, nothing to look at */
export const isCleanToApprove = (entry: TimeEntryRow) =>
  entry.status === "COMPLETED" && entryIssues(entry).length === 0;

export function statusBadgeVariant(status: string) {
  switch (status) {
    case "APPROVED":
      return "success" as const;
    case "FLAGGED":
      return "warning" as const;
    case "IN_PROGRESS":
    case "ON_BREAK":
      return "secondary" as const;
    default:
      return "outline" as const;
  }
}

const STATUS_LABEL: Record<string, string> = {
  IN_PROGRESS: "Working",
  ON_BREAK: "On break",
  COMPLETED: "Not approved",
  APPROVED: "Approved",
  FLAGGED: "Flagged",
};
export const statusLabel = (status: string) => STATUS_LABEL[status] ?? status;

/** Late, on time or early against the shift start, under the clock-in time */
export function ArrivalNote({ plan }: { plan: DayPlan | null | undefined }) {
  if (!plan?.shiftStart) return null;
  const late = plan.minutesLate ?? 0;
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      {late > LATE_GRACE_MINUTES ? (
        <span className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-800">{lateLabel(late)}</span>
      ) : (
        <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700">
          {late < 0 ? lateLabel(late) : "On time"}
        </span>
      )}
      <span>
        Shift {formatBreakTime(plan.shiftStart)}
        {plan.shiftEnd && `–${formatBreakTime(plan.shiftEnd)}`}
      </span>
    </span>
  );
}

/**
 * The breaks and lunch the schedule expects, each matched with the one taken
 * (first rest break with the first taken, and so on). A lunch started after its
 * legal latest start is shown in red.
 */
export function PlannedBreaks({ entry }: { entry: TimeEntryRow }) {
  const planned = entry.plan?.breaks ?? [];
  if (planned.length === 0) return <span className="text-muted-foreground">—</span>;
  const taken = { REST: [] as string[], MEAL: [] as string[] };
  for (const b of [...(entry.breaks ?? [])].sort((a, z) => a.startedAt.localeCompare(z.startedAt))) {
    if (b.breakType === "REST" || b.breakType === "MEAL") taken[b.breakType].push(b.startedAt);
  }
  const seen = { REST: 0, MEAL: 0 };

  return (
    <ul className="space-y-0.5 text-xs">
      {planned.map((b, i) => {
        const Icon = b.type === "MEAL" ? Utensils : Coffee;
        const startedAt = taken[b.type][seen[b.type]++];
        const started = startedAt ? companyMinutesOfDay(new Date(startedAt)) : null;
        const tooLate = started !== null && b.latest !== null && started > timeToMinutes(b.latest);
        return (
          <li key={i} className="flex items-center gap-1.5 whitespace-nowrap">
            <Icon className="h-3 w-3 shrink-0 text-muted-foreground" />
            <span className="w-9 text-muted-foreground">{b.type === "MEAL" ? "Lunch" : "Break"}</span>
            <span className="font-medium text-slate-700">
              {b.time ? formatBreakTime(b.time) : `by ${formatBreakTime(b.latest!)}`}
            </span>
            {started !== null && (
              <span className={tooLate ? "font-medium text-red-600" : "text-emerald-700"}>
                {tooLate ? "took" : "✓"} {formatBreakTime(`${Math.floor(started / 60)}:${started % 60}`)}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export type EntryActions = {
  onApprove: (id: string) => void;
  onFlag: (id: string) => void;
  onEdit: (entry: TimeEntryRow) => void;
};

/** Everything about one shift, for the side panel */
export function EntryDetails({ entry, actions }: { entry: TimeEntryRow; actions: EntryActions }) {
  // Late is already shown next to the shift, by ArrivalNote
  const issues = entryIssues(entry).filter((issue) => !issue.endsWith(" late"));
  const breaks = [...(entry.breaks ?? [])].sort((a, z) => a.startedAt.localeCompare(z.startedAt));

  return (
    <div className="space-y-4 rounded-lg border p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-lg font-semibold">
            {timeOf(entry.clockIn)} – {entry.clockOut ? timeOf(entry.clockOut) : "now"}
          </p>
          <p className="text-sm text-muted-foreground">
            {entry.hoursWorked != null ? `${formatHoursAsHm(entry.hoursWorked)} paid` : "Still clocked in"}
          </p>
        </div>
        <Badge variant={statusBadgeVariant(entry.status)}>{statusLabel(entry.status)}</Badge>
      </div>

      <ArrivalNote plan={entry.plan} />

      {issues.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {issues.map((issue) => (
            <span key={issue} className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
              {issue}
            </span>
          ))}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Breaks taken</p>
          {breaks.length === 0 ? (
            <p className="text-sm text-muted-foreground">None</p>
          ) : (
            <ul className="space-y-0.5 text-sm">
              {breaks.map((b) => (
                <li key={b.id}>
                  {b.breakType === "MEAL" ? "Lunch" : "Break"} {timeOf(b.startedAt)}
                  {b.endedAt ? ` – ${timeOf(b.endedAt)}` : " (now)"}
                  {b.durationMin != null && (
                    <span className="text-muted-foreground"> · {formatMinutesAsHm(b.durationMin)}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Planned</p>
          <PlannedBreaks entry={entry} />
        </div>
      </div>

      <div>
        <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Photos</p>
        <ClockPhotosButton events={entry.kioskEvents ?? []} employeeName={entryName(entry)} />
      </div>

      <div>
        <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Changes and notes</p>
        {entry.notes && (
          <p
            className={
              "mb-2 whitespace-pre-wrap rounded-md px-3 py-2 text-sm " +
              (isAutoClockedOut(entry) ? "bg-amber-50 text-amber-900" : "bg-muted/40")
            }
          >
            {entry.notes}
          </p>
        )}
        <EditHistory entryId={entry.id} />
      </div>

      <div className="flex flex-wrap gap-2 border-t pt-3">
        {canApprove(entry) && (
          <Button size="sm" onClick={() => actions.onApprove(entry.id)}>
            {entry.status === "FLAGGED" ? "Approve anyway" : "Approve"}
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={() => actions.onEdit(entry)}>
          Edit
        </Button>
        {entry.status !== "FLAGGED" && (
          <Button size="sm" variant="outline" onClick={() => actions.onFlag(entry.id)}>
            Flag
          </Button>
        )}
      </div>
    </div>
  );
}
