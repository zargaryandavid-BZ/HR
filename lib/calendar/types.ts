/** Employee portal calendar — safe to import from client components */

export type CalendarEventKind =
  | "holiday"
  | "my_leave"
  | "team_off"
  | "birthday"
  | "anniversary"
  | "important";

export type CalendarEvent = {
  kind: CalendarEventKind;
  label: string;
  /** Extra line, e.g. "Paid holiday", "Pending approval", "3 years" */
  detail?: string;
  /** The signed-in employee's own birthday, anniversary or leave */
  mine?: boolean;
};

export type AttendanceStatus = "on_time" | "late" | "absent";

/** How a work day went for the signed-in employee */
export type DayAttendance = {
  status: AttendanceStatus;
  /** Still clocked in right now */
  inProgress: boolean;
  /** Minutes after the scheduled start (negative = early); null when there is no set start */
  minutesLate: number | null;
  /** "9:02 AM", one per clock-in that day */
  shifts: { in: string; out: string | null }[];
  /** Paid hours worked that day (open shifts count up to now) */
  hours: number;
  /** Break minutes taken */
  breakMinutes: number;
  /** Scheduled start and end, "HH:MM" */
  shiftStart: string | null;
  shiftEnd: string | null;
  /** For absences: the time off that covers the day, e.g. "Sick Leave · Approved" */
  timeOff: string | null;
};

export const ATTENDANCE_STYLE: Record<AttendanceStatus, { label: string; dot: string; cell: string; card: string }> = {
  on_time: { label: "On time", dot: "bg-green-500", cell: "border-green-300 bg-green-50", card: "border-green-200 bg-green-50 text-green-900" },
  late: { label: "Late", dot: "bg-yellow-400", cell: "border-yellow-300 bg-yellow-50", card: "border-yellow-200 bg-yellow-50 text-yellow-900" },
  absent: { label: "Absent", dot: "bg-red-500", cell: "border-red-300 bg-red-50", card: "border-red-200 bg-red-50 text-red-900" },
};

export type EmployeeCalendarMonth = {
  /** "yyyy-MM" */
  month: string;
  /** "yyyy-MM-dd" in the company timezone */
  today: string;
  /** Weekdays the employee is scheduled to work, 0 = Sunday; null = no fixed schedule */
  workWeekdays: number[] | null;
  /** "yyyy-MM-dd" → that day's events */
  days: Record<string, CalendarEvent[]>;
  /** "yyyy-MM-dd" → how that work day went (past days and today only) */
  attendance: Record<string, DayAttendance>;
};

export const CALENDAR_KIND_STYLE: Record<
  CalendarEventKind,
  { label: string; dot: string; chip: string }
> = {
  holiday: { label: "Holiday", dot: "bg-blue-500", chip: "bg-blue-50 text-blue-800 border-blue-200" },
  my_leave: { label: "My time off", dot: "bg-emerald-500", chip: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  team_off: { label: "Team off", dot: "bg-slate-400", chip: "bg-slate-50 text-slate-700 border-slate-200" },
  birthday: { label: "Birthday", dot: "bg-pink-500", chip: "bg-pink-50 text-pink-800 border-pink-200" },
  anniversary: { label: "Work anniversary", dot: "bg-violet-500", chip: "bg-violet-50 text-violet-800 border-violet-200" },
  important: { label: "Important", dot: "bg-amber-500", chip: "bg-amber-50 text-amber-900 border-amber-200" },
};
