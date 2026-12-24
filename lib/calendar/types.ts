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

export type EmployeeCalendarMonth = {
  /** "yyyy-MM" */
  month: string;
  /** "yyyy-MM-dd" in the company timezone */
  today: string;
  /** Weekdays the employee is scheduled to work, 0 = Sunday; null = no fixed schedule */
  workWeekdays: number[] | null;
  /** "yyyy-MM-dd" → that day's events */
  days: Record<string, CalendarEvent[]>;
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
