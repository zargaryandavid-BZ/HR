/** Start of the note left on a time entry the system clocked out at the shift end; the Timesheet tags entries by it */
export const AUTO_CLOCK_OUT_NOTE = "Clocked out automatically";

/** Minutes after the scheduled start before someone counts as late */
export const LATE_GRACE_MINUTES = 5;

/** One break in the day plan. All times are company wall-clock "HH:MM" */
export type DayPlanBreak = {
  type: "REST" | "MEAL";
  /** Suggested start; null when the person has no set shift to plan around */
  time: string | null;
  /** Legal latest start (meals only) */
  latest: string | null;
  minutes: number;
};

export type DayPlan = {
  /** Null when no shift is scheduled today */
  shiftStart: string | null;
  shiftEnd: string | null;
  /** Minutes after the scheduled start; negative = early, null = not clocked in or no shift */
  minutesLate: number | null;
  breaks: DayPlanBreak[];
};

/** How the day went, shown at clock-out. Times are company wall-clock "HH:MM" */
export type DaySummary = {
  clockIn: string;
  clockOut: string;
  /** Negative = came early; null = no shift scheduled */
  minutesLate: number | null;
  /** Minutes before the scheduled end; negative = stayed longer, null = no shift scheduled */
  minutesLeftEarly: number | null;
  /** Paid */
  restMinutes: number;
  /** Unpaid */
  mealMinutes: number;
};

/** Most time entries one list request returns (newest first); longer ranges are cut off with a notice */
export const TIME_ENTRIES_LIMIT = 5000;
