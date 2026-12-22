"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { BreakScheduleResponse } from "@/lib/breaks/types";
import {
  breakResponseToDaySchedule,
  formatBreakTime,
  getWaiverEligibilityFromWeek,
  groupWeeklyBreakDays,
  type DayBreakSchedule,
} from "@/lib/breaks/schedule-helpers";
import type { EmployeeFormValues } from "@/lib/validations";

type BreakScheduleSectionProps = {
  employeeId: string;
  scheduleType: EmployeeFormValues["scheduleType"];
  /** From the profile form, to warn when the weekly hours don't match it */
  employmentType?: EmployeeFormValues["employmentType"];
  /** Bust cache when saved schedule changes (e.g. employee.updatedAt) */
  scheduleRevision?: string;
  mealBreak1WaiverEnabled: boolean;
  mealBreak2WaiverEnabled: boolean;
  onSaved?: (message: string) => void;
  onError?: (message: string) => void;
  className?: string;
};

const WEEKDAY_PARAMS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

/** Read-only break schedule from saved employee data (same API as employee portal) */
export function BreakScheduleSection({
  employeeId,
  scheduleType,
  scheduleRevision,
  employmentType,
  mealBreak1WaiverEnabled,
  mealBreak2WaiverEnabled,
  onSaved,
  onError,
  className,
}: BreakScheduleSectionProps) {
  const [waiver1, setWaiver1] = useState(mealBreak1WaiverEnabled);
  const [waiver2, setWaiver2] = useState(mealBreak2WaiverEnabled);

  const { data: weeklyDays, isLoading } = useQuery({
    queryKey: ["admin-break-schedule", employeeId, scheduleRevision],
    queryFn: async () => {
      const responses = await Promise.all(
        WEEKDAY_PARAMS.map(async (weekday) => {
          const res = await fetch(
            `/api/employees/${employeeId}/break-schedule?weekday=${weekday}`
          );
          const json = await res.json();
          if (!res.ok) throw new Error(json.error ?? "Failed to load break schedule");
          return json.data as BreakScheduleResponse;
        })
      );

      return responses.map(breakResponseToDaySchedule) as DayBreakSchedule[];
    },
    enabled: scheduleType === "FIXED",
  });

  const groupedDays = useMemo(
    () => (weeklyDays ? groupWeeklyBreakDays(weeklyDays) : []),
    [weeklyDays]
  );

  const waiverEligibility = useMemo(
    () => (weeklyDays ? getWaiverEligibilityFromWeek(weeklyDays) : { mealBreak1CanBeWaived: false, mealBreak2CanBeWaived: false }),
    [weeklyDays]
  );

  const weekly = useMemo(
    () => (weeklyDays ? summarizeWeek(weeklyDays, mealBreak1WaiverEnabled, mealBreak2WaiverEnabled) : null),
    [weeklyDays, mealBreak1WaiverEnabled, mealBreak2WaiverEnabled]
  );

  const saveMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/employees/${employeeId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mealBreak1WaiverEnabled: waiver1,
          mealBreak2WaiverEnabled: waiver2,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.message ?? json.error ?? "Failed to save waiver settings");
      }
    },
    onSuccess: () => onSaved?.("Meal break waiver settings saved"),
    onError: (err: Error) => onError?.(err.message),
  });

  if (scheduleType !== "FIXED") {
    return (
      <Card className={cn("mt-0 h-full", className)}>
        <CardHeader>
          <CardTitle className="text-base">Break Schedule</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            Break schedules are automatically calculated for employees with a fixed weekly
            schedule. Switch to a fixed schedule with daily start/end times to view breaks.
          </p>
        </CardContent>
      </Card>
    );
  }

  if (isLoading) {
    return (
      <Card className={cn("mt-0 h-full", className)}>
        <CardHeader>
          <CardTitle className="text-base">Break Schedule</CardTitle>
        </CardHeader>
        <CardContent>
          <Skeleton className="h-40 w-full" />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className={cn("mt-0 h-full", className)}>
      <CardHeader>
        <CardTitle className="text-base">Break Schedule</CardTitle>
        <p className="text-sm text-muted-foreground">
          Saved schedule — matches what the employee sees in their portal.
        </p>
      </CardHeader>
      <CardContent className="space-y-6">
        {weekly && <WeeklySummary week={weekly} employmentType={employmentType} />}

        <div className="space-y-4">
          {groupedDays.map((group) => {
            const day = group.representative;

            if (day.unavailable || !day.breaks) {
              return (
                <div key={group.label} className="text-sm">
                  <span className="font-medium">{group.label}</span>
                  <span className="text-muted-foreground"> — Unavailable, no breaks required</span>
                </div>
              );
            }

            const breaks = day.breaks;
            const shiftLabel = `${formatBreakTime(day.shiftStart!)} – ${formatBreakTime(day.shiftEnd!)}`;

            return (
              <div key={group.label} className="space-y-2">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <span>{group.label}</span>
                  <span>
                    {shiftLabel} ({breaks.totalHours.toFixed(1)} hrs)
                  </span>
                  {group.sameAsPrevious && (
                    <span className="text-xs text-muted-foreground font-normal">(same as previous)</span>
                  )}
                </div>
                <div className="rounded-lg border bg-muted/30 p-3 text-sm space-y-2">
                  <p>
                    <span className="font-medium">Rest breaks</span>{" "}
                    {breaks.restBreakCount} × {breaks.restBreakMinutes} min (paid)
                  </p>
                  {breaks.restBreakTimes.length > 0 && (
                    <p className="text-muted-foreground">
                      Suggested:{" "}
                      {breaks.restBreakTimes.map((t) => `~${formatBreakTime(t)}`).join(" · ")}
                    </p>
                  )}
                  <p>
                    <span className="font-medium">Meal breaks</span>{" "}
                    {breaks.mealBreakCount} × {breaks.mealBreakMinutes} min (unpaid)
                  </p>
                  {breaks.mealBreak1LatestStart && (
                    <p className="text-muted-foreground">
                      1st meal: Must start by {formatBreakTime(breaks.mealBreak1LatestStart)}
                    </p>
                  )}
                  {breaks.mealBreak2LatestStart && (
                    <p className="text-muted-foreground">
                      2nd meal: Must start by {formatBreakTime(breaks.mealBreak2LatestStart)}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="border-t pt-4 space-y-4">
          <div>
            <h4 className="text-sm font-semibold">Meal Break Waivers</h4>
            <p className="text-xs text-muted-foreground mt-1">
              These require a signed mutual agreement between employer and employee.
            </p>
          </div>

          <div className="flex items-start gap-2">
            <Checkbox
              id="meal-waiver-1"
              checked={waiver1}
              disabled={!waiverEligibility.mealBreak1CanBeWaived}
              onCheckedChange={(checked) => setWaiver1(checked === true)}
            />
            <div className="space-y-0.5">
              <Label htmlFor="meal-waiver-1" className="font-normal cursor-pointer">
                First meal break waiver enabled
              </Label>
              <p className="text-xs text-muted-foreground">
                Only available for shifts ≤ 6 hours. Employee has agreed to waive.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2">
            <Checkbox
              id="meal-waiver-2"
              checked={waiver2}
              disabled={!waiverEligibility.mealBreak2CanBeWaived || waiver1}
              onCheckedChange={(checked) => setWaiver2(checked === true)}
            />
            <div className="space-y-0.5">
              <Label htmlFor="meal-waiver-2" className="font-normal cursor-pointer">
                Second meal break waiver enabled
              </Label>
              <p className="text-xs text-muted-foreground">
                Only available for shifts ≤ 12 hours where first meal was not waived.
              </p>
            </div>
          </div>

          <Button
            type="button"
            size="sm"
            onClick={() => saveMutation.mutate()}
            disabled={saveMutation.isPending}
          >
            Save waiver settings
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/** Full-time from this many paid hours a week (the usual US benefits line) */
const FULL_TIME_WEEKLY_HOURS = 30;

type WeekSummary = {
  days: number;
  scheduledHours: number;
  paidHours: number;
  restBreaks: number;
  restMinutes: number;
  meals: number;
  mealMinutes: number;
  /** California overtime the schedule itself creates: over 8 a day or 40 a week */
  overtimeHours: number;
};

/** Totals for one week of the saved schedule. Waived meals are not taken, so not deducted */
function summarizeWeek(days: DayBreakSchedule[], waiver1: boolean, waiver2: boolean): WeekSummary {
  const week: WeekSummary = {
    days: 0,
    scheduledHours: 0,
    paidHours: 0,
    restBreaks: 0,
    restMinutes: 0,
    meals: 0,
    mealMinutes: 0,
    overtimeHours: 0,
  };
  let dailyOvertime = 0;
  for (const { breaks } of days) {
    if (!breaks) continue;
    const waived = Number(waiver1 && breaks.mealBreak1CanBeWaived) + Number(waiver2 && breaks.mealBreak2CanBeWaived);
    const meals = Math.max(0, breaks.mealBreakCount - waived);
    const paid = breaks.totalHours - (meals * breaks.mealBreakMinutes) / 60;
    week.days += 1;
    week.scheduledHours += breaks.totalHours;
    week.paidHours += paid;
    week.restBreaks += breaks.restBreakCount;
    week.restMinutes += breaks.restBreakCount * breaks.restBreakMinutes;
    week.meals += meals;
    week.mealMinutes += meals * breaks.mealBreakMinutes;
    dailyOvertime += Math.max(0, paid - 8);
  }
  // Hours already paid as daily overtime don't count again toward the 40
  week.overtimeHours = dailyOvertime + Math.max(0, week.paidHours - dailyOvertime - 40);
  return week;
}

const hrs = (n: number) => `${Number(n.toFixed(2))} hr${n === 1 ? "" : "s"}`;
const mins = (n: number) => (n >= 60 ? `${hrs(n / 60)}` : `${n} min`);

function WeeklySummary({
  week,
  employmentType,
}: {
  week: WeekSummary;
  employmentType?: EmployeeFormValues["employmentType"];
}) {
  if (week.days === 0) {
    return (
      <div className="rounded-lg border bg-muted/30 p-3 text-sm text-muted-foreground">
        No working days in the saved schedule.
      </div>
    );
  }
  const fullTime = week.paidHours >= FULL_TIME_WEEKLY_HOURS;
  const mismatch =
    (employmentType === "FULL_TIME" && !fullTime) || (employmentType === "PART_TIME" && fullTime);
  const facts = [
    { label: "Days", value: `${week.days} / week` },
    { label: "Scheduled", value: hrs(week.scheduledHours) },
    { label: "Paid", value: hrs(week.paidHours) },
    {
      label: "Rest breaks",
      value: week.restBreaks ? `${week.restBreaks} · ${mins(week.restMinutes)}` : "None",
      note: "paid",
    },
    {
      label: "Meal breaks",
      value: week.meals ? `${week.meals} · ${mins(week.mealMinutes)}` : "None",
      note: "unpaid",
    },
  ];

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-sm font-semibold">Weekly hours</h4>
        <span
          className={cn(
            "rounded-full px-2 py-0.5 text-xs font-medium",
            fullTime ? "bg-blue-50 text-blue-700" : "bg-violet-50 text-violet-700"
          )}
        >
          {fullTime ? "Full-time" : "Part-time"} schedule
        </span>
      </div>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {facts.map(({ label, value, note }) => (
          <div key={label} className="rounded-lg border bg-muted/30 px-3 py-2">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-sm font-semibold tabular-nums">
              {value}
              {note && <span className="ml-1 text-xs font-normal text-muted-foreground">{note}</span>}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">
        Paid hours are the shift minus unpaid meal breaks. {FULL_TIME_WEEKLY_HOURS}+ paid hours a week counts
        as full-time.
      </p>
      {week.overtimeHours > 0 && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
          This schedule includes about {hrs(week.overtimeHours)} of overtime a week (over 8 hrs a day or 40
          hrs a week).
        </p>
      )}
      {mismatch && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Employment type is set to {employmentType === "FULL_TIME" ? "Full-time" : "Part-time"}, but this
          schedule is {hrs(week.paidHours)} a week. Check Employment Type on the Profile tab.
        </p>
      )}
    </div>
  );
}
