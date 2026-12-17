import type { ScheduleType } from "@prisma/client";
import { calculateBreaks } from "@/lib/breaks";
import { buildDayBreakSchedule, getTodayWeekday } from "@/lib/breaks/schedule-helpers";
import { migrateLegacyFixedConfig, timeToMinutes } from "@/lib/schedule";
import { companyMinutesOfDay, startOfCompanyDay } from "@/lib/time/company-time";
import { breakMinutes } from "@/lib/time/hours-worked";
import type { DayPlan, DayPlanBreak, DaySummary } from "@/lib/time/day-plan-types";

const MEAL_DEADLINE_HOURS = 5;
const MEAL_MINUTES = 30;

/** Employee fields the plan needs; spread into a Prisma `select` */
export const DAY_PLAN_SELECT = {
  scheduleType: true,
  scheduleConfig: true,
  mealBreak1WaiverEnabled: true,
  mealBreak2WaiverEnabled: true,
} as const;

type PlanEmployee = {
  scheduleType: ScheduleType;
  scheduleConfig: unknown;
  mealBreak1WaiverEnabled: boolean;
  mealBreak2WaiverEnabled: boolean;
};

function toTime(minutes: number): string {
  const m = minutes % (24 * 60);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

const toNearest5 = (minutes: number) => Math.round(minutes / 5) * 5;

/**
 * Breaks between two times. Rest breaks follow calculateBreaks; each meal goes
 * halfway between the rest breaks around it, but never past its legal deadline.
 */
function planBreaks(start: number, end: number, employee: PlanEmployee): DayPlanBreak[] {
  if (end <= start) return [];
  const rules = calculateBreaks(toTime(start), toTime(end));
  const rests = rules.restBreakTimes.map(timeToMinutes);
  const meals = [
    { latest: rules.mealBreak1LatestStart, waived: employee.mealBreak1WaiverEnabled && rules.mealBreak1CanBeWaived },
    { latest: rules.mealBreak2LatestStart, waived: employee.mealBreak2WaiverEnabled && rules.mealBreak2CanBeWaived },
  ];

  const planned = rests.map((at) => ({
    at: toNearest5(at),
    type: "REST" as const,
    latest: null as string | null,
    minutes: rules.restBreakMinutes,
  })) as { at: number; type: "REST" | "MEAL"; latest: string | null; minutes: number }[];

  meals.forEach(({ latest, waived }, i) => {
    if (!latest || waived) return;
    const middle = toNearest5((rests[i] + (rests[i + 1] ?? end)) / 2);
    planned.push({
      at: Math.min(middle, timeToMinutes(latest)),
      type: "MEAL",
      latest,
      minutes: rules.mealBreakMinutes,
    });
  });

  return planned.sort((a, b) => a.at - b.at).map(({ at, ...rest }) => ({ ...rest, time: toTime(at) }));
}

/**
 * Today's plan for one employee: late or early, when to take breaks, when to
 * finish. Breaks count from the real clock-in, because the law counts hours
 * worked, not hours scheduled. Pass clockIn null to plan from the schedule.
 */
function buildDayPlan(employee: PlanEmployee, clockIn: Date | null): DayPlan | null {
  const shift =
    employee.scheduleType === "FIXED"
      ? buildDayBreakSchedule(getTodayWeekday(clockIn ?? new Date()), migrateLegacyFixedConfig(employee.scheduleConfig))
      : null;
  const arrived = clockIn && companyMinutesOfDay(clockIn);

  if (!shift?.shiftStart || !shift.shiftEnd) {
    if (arrived === null) return null;
    return {
      shiftStart: null,
      shiftEnd: null,
      minutesLate: null,
      breaks: [
        { type: "MEAL", time: null, latest: toTime(arrived + MEAL_DEADLINE_HOURS * 60), minutes: MEAL_MINUTES },
      ],
    };
  }

  const start = timeToMinutes(shift.shiftStart);
  return {
    shiftStart: shift.shiftStart,
    shiftEnd: shift.shiftEnd,
    minutesLate: arrived === null ? null : arrived - start,
    breaks: planBreaks(arrived ?? start, timeToMinutes(shift.shiftEnd), employee),
  };
}

/** Like buildDayPlan, but never throws: a bad schedule must not break clocking in */
export function getDayPlan(employee: PlanEmployee, clockIn: Date | null): DayPlan | null {
  try {
    return buildDayPlan(employee, clockIn);
  } catch (error) {
    console.error("[day-plan]", error);
    return null;
  }
}

/** The plan for someone coming back to a shift: what is still ahead, without late/early again */
export function getRemainingDayPlan(employee: PlanEmployee, clockIn: Date, now: Date): DayPlan | null {
  const plan = getDayPlan(employee, clockIn);
  if (!plan) return null;
  const nowMinutes = companyMinutesOfDay(now);
  return {
    ...plan,
    minutesLate: null,
    breaks: plan.breaks.filter((b) => timeToMinutes((b.latest ?? b.time)!) >= nowMinutes),
  };
}

/** Clock-out summary: arrival and finish compared with the schedule */
export function getDaySummary(
  employee: PlanEmployee,
  clockIn: Date,
  clockOut: Date,
  breaks: Parameters<typeof breakMinutes>[0]
): DaySummary {
  const plan = getDayPlan(employee, clockIn);
  const out = companyMinutesOfDay(clockOut);
  // A forgotten shift closed on a later day can't be compared with that day's finish time
  const sameDay = startOfCompanyDay(clockIn).getTime() === startOfCompanyDay(clockOut).getTime();
  return {
    clockIn: toTime(companyMinutesOfDay(clockIn)),
    clockOut: toTime(out),
    minutesLate: plan?.minutesLate ?? null,
    minutesLeftEarly: plan?.shiftEnd && sameDay ? timeToMinutes(plan.shiftEnd) - out : null,
    restMinutes: Math.round(breakMinutes(breaks, "REST")),
    mealMinutes: Math.round(breakMinutes(breaks, "MEAL")),
  };
}
