import { Coffee, Flag, Utensils } from "lucide-react";
import { formatBreakTime } from "@/lib/breaks/schedule-helpers";
import type { DayPlan, DaySummary } from "@/lib/time/day-plan-types";
import { cn } from "@/lib/utils";
import { formatCompanyTime } from "@/lib/time/company-time";

export function formatMinutes(total: number): string {
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  return [hours && `${hours} hr`, minutes && `${minutes} min`].filter(Boolean).join(" ");
}

/** "12 min late", "5 min early" or "On time" */
export function lateLabel(minutesLate: number): string {
  if (minutesLate === 0) return "On time";
  return `${formatMinutes(Math.abs(minutesLate))} ${minutesLate > 0 ? "late" : "early"}`;
}

export type DayFact = { label: string; value: string; note: string | null };

/** Break, lunch and finish times for the Clock Station */
export function dayPlanFacts(plan: DayPlan): DayFact[] {
  const facts: DayFact[] = plan.breaks.map(({ type, time, latest }) => ({
    label: type === "MEAL" ? "Lunch" : "Break",
    value: time ? formatBreakTime(time) : `By ${formatBreakTime(latest!)}`,
    note: time && latest ? `by ${formatBreakTime(latest)}` : null,
  }));
  if (plan.shiftEnd) facts.push({ label: "Finish", value: formatBreakTime(plan.shiftEnd), note: null });
  return facts;
}

/** How the day went, for clocking out */
export function daySummaryFacts(summary: DaySummary): DayFact[] {
  const { minutesLate, minutesLeftEarly } = summary;
  const finish =
    minutesLeftEarly === null
      ? null
      : minutesLeftEarly >= 0
        ? lateLabel(-minutesLeftEarly)
        : `${formatMinutes(-minutesLeftEarly)} over`;
  return [
    { label: "In", value: formatBreakTime(summary.clockIn), note: minutesLate === null ? null : lateLabel(minutesLate) },
    { label: "Out", value: formatBreakTime(summary.clockOut), note: finish },
    { label: "Breaks", value: formatMinutes(summary.restMinutes) || "None", note: "paid" },
    { label: "Lunch", value: formatMinutes(summary.mealMinutes) || "None", note: "unpaid" },
  ];
}

/** One row of facts, separated by thin lines */
export function DayFacts({ facts }: { facts: DayFact[] }) {
  return (
    <ul className="flex flex-wrap justify-center gap-y-3 divide-x divide-slate-200">
      {facts.map(({ label, value, note }, i) => (
        <li key={i} className="min-w-24 flex-1 px-2 text-center text-slate-800">
          <p className="text-base text-slate-600">{label}</p>
          <p className="whitespace-nowrap text-xl font-semibold tabular-nums">{value}</p>
          {note && <p className="whitespace-nowrap text-sm text-slate-600">{note}</p>}
        </li>
      ))}
    </ul>
  );
}

/** Late or early, break times and finish time for today */
export function DayPlanSummary({ plan, clockIn }: { plan: DayPlan; clockIn?: string | Date | null }) {
  const { minutesLate, shiftStart, shiftEnd, breaks } = plan;
  const row = "flex items-center gap-3 px-3 py-2 text-sm";
  const icon = "h-4 w-4 shrink-0";
  const note = "block text-xs font-normal text-slate-500";

  return (
    <div className="space-y-3 text-left">
      {shiftStart && minutesLate !== null && (
        <div
          className={cn(
            "rounded-2xl px-3 py-2 text-center",
            minutesLate > 0 ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-900"
          )}
        >
          <p className="text-lg font-semibold">{lateLabel(minutesLate)}</p>
          <p className="text-xs">
            {clockIn && <>You clocked in at <span className="font-semibold">{formatCompanyTime(new Date(clockIn))}</span> · </>}
            Your shift starts at {formatBreakTime(shiftStart)}
          </p>
        </div>
      )}

      <ul className="divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white text-slate-800">
        {breaks.map((item, i) => {
          const isMeal = item.type === "MEAL";
          return (
            <li key={i} className={row}>
              {isMeal ? <Utensils className={cn(icon, "text-sky-700")} /> : <Coffee className={cn(icon, "text-amber-700")} />}
              <span className="flex-1 font-medium">
                {isMeal ? "Lunch" : "Break"}
                <span className={note}>
                  {item.minutes} min
                  {item.time && item.latest && `, start by ${formatBreakTime(item.latest)} at the latest`}
                  {!item.time && " if you work more than 5 hours"}
                </span>
              </span>
              <span className="font-semibold tabular-nums">
                {item.time ? formatBreakTime(item.time) : `By ${formatBreakTime(item.latest!)}`}
              </span>
            </li>
          );
        })}
        <li className={row}>
          <Flag className={cn(icon, "text-emerald-700")} />
          <span className="flex-1 font-medium">{shiftEnd ? "Finish work" : "No set finish time today"}</span>
          {shiftEnd && <span className="font-semibold tabular-nums">{formatBreakTime(shiftEnd)}</span>}
        </li>
      </ul>
    </div>
  );
}
