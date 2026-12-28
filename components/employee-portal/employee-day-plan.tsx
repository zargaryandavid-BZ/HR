"use client";

import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DayPlanSummary } from "@/components/timesheet/day-plan-summary";
import { formatBreakTime } from "@/lib/breaks/schedule-helpers";
import type { DayPlan } from "@/lib/time/day-plan-types";

/** "My day": late or early, breaks, lunch and finish time. `bare` drops the card, for use inside the clock card */
export function EmployeeDayPlan({ bare = false }: { bare?: boolean } = {}) {
  const { data: plan } = useQuery<(DayPlan & { clockIn?: string | null }) | null>({
    // Under "clock-status" so it refreshes together with the clock widget
    queryKey: ["clock-status", "day-plan"],
    queryFn: async () => {
      const res = await fetch("/api/employee/day-plan");
      const json = await res.json();
      if (!res.ok) throw new Error(json.message ?? "Failed to load today's plan");
      return json.data;
    },
    refetchInterval: 30_000,
  });

  if (!plan) return null;

  if (bare) {
    return (
      <div className="space-y-3">
        <div>
          <p className="text-sm font-semibold text-slate-800">My day</p>
          {plan.minutesLate === null && plan.shiftStart && (
            <p className="text-sm text-muted-foreground">Your shift starts at {formatBreakTime(plan.shiftStart)}</p>
          )}
        </div>
        <DayPlanSummary plan={plan} clockIn={plan.clockIn} />
      </div>
    );
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">My day</CardTitle>
        {plan.minutesLate === null && plan.shiftStart && (
          <p className="text-sm text-muted-foreground">Your shift starts at {formatBreakTime(plan.shiftStart)}</p>
        )}
      </CardHeader>
      <CardContent>
        <DayPlanSummary plan={plan} clockIn={plan.clockIn} />
      </CardContent>
    </Card>
  );
}
