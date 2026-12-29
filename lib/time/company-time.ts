/**
 * Company-timezone date boundaries for clock timestamps.
 *
 * Servers (Vercel) run in UTC, so date-fns helpers like startOfDay(new Date())
 * return UTC midnight — 4–5 PM the previous day in Pacific time. Use these
 * helpers whenever "today", "this week" or "this month" must match the office
 * calendar. Date-only fields (birthdays, leave dates) do not need this.
 */

export const COMPANY_TIME_ZONE = process.env.COMPANY_TIME_ZONE || "America/Los_Angeles";

type ZonedParts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

const partsFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: COMPANY_TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** Wall-clock parts of an instant in the company timezone */
function zonedParts(date: Date): ZonedParts {
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(partsFormatter.formatToParts(date).find((p) => p.type === type)?.value);
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
    second: get("second"),
  };
}

/** Offset (ms) of the company timezone from UTC at a given instant */
function offsetMs(date: Date): number {
  const p = zonedParts(date);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - (date.getTime() - date.getMilliseconds());
}

/** The instant at which the company-timezone wall clock reads the given time (DST-safe) */
function zonedTimeToUtc(year: number, month: number, day: number, hour = 0, minute = 0): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute); // Date.UTC normalises overflowing values
  const first = guess - offsetMs(new Date(guess));
  const second = guess - offsetMs(new Date(first));
  return new Date(second);
}

/** Start of the company-timezone day containing `date` */
export function startOfCompanyDay(date: Date = new Date()): Date {
  const p = zonedParts(date);
  return zonedTimeToUtc(p.year, p.month, p.day);
}

/** Last millisecond of the company-timezone day containing `date` */
export function endOfCompanyDay(date: Date = new Date()): Date {
  const p = zonedParts(date);
  return new Date(zonedTimeToUtc(p.year, p.month, p.day + 1).getTime() - 1);
}

/** Start of the company-timezone week (weekStartsOn: 0 = Sunday, 1 = Monday) */
export function startOfCompanyWeek(date: Date = new Date(), weekStartsOn: 0 | 1 = 0): Date {
  const p = zonedParts(date);
  const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  const back = (weekday - weekStartsOn + 7) % 7;
  return zonedTimeToUtc(p.year, p.month, p.day - back);
}

/** Last millisecond of the company-timezone week */
export function endOfCompanyWeek(date: Date = new Date(), weekStartsOn: 0 | 1 = 0): Date {
  const start = zonedParts(startOfCompanyWeek(date, weekStartsOn));
  return new Date(zonedTimeToUtc(start.year, start.month, start.day + 7).getTime() - 1);
}

/** Start of the company-timezone month */
export function startOfCompanyMonth(date: Date = new Date()): Date {
  const p = zonedParts(date);
  return zonedTimeToUtc(p.year, p.month, 1);
}

/** Last millisecond of the company-timezone month */
export function endOfCompanyMonth(date: Date = new Date()): Date {
  const p = zonedParts(date);
  return new Date(zonedTimeToUtc(p.year, p.month + 1, 1).getTime() - 1);
}

/**
 * Inclusive range for "YYYY-MM-DD" date-picker values, covering the whole of both
 * days in the company timezone. Returns null for malformed input.
 */
export function companyDateRange(from: string, to: string): { start: Date; end: Date } | null {
  const re = /^(\d{4})-(\d{2})-(\d{2})$/;
  const a = re.exec(from);
  const b = re.exec(to);
  if (!a || !b) return null;
  const start = zonedTimeToUtc(Number(a[1]), Number(a[2]), Number(a[3]));
  const end = new Date(zonedTimeToUtc(Number(b[1]), Number(b[2]), Number(b[3]) + 1).getTime() - 1);
  return { start, end };
}

/** The instant the company wall clock reads `hhmm` ("HH:MM") on `day` ("yyyy-MM-dd"); null if malformed */
export function companyDateTime(day: string, hhmm: string): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  const t = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!d || !t) return null;
  return zonedTimeToUtc(Number(d[1]), Number(d[2]), Number(d[3]), Number(t[1]), Number(t[2]));
}

/** Minutes since midnight on the company wall clock */
export function companyMinutesOfDay(date: Date): number {
  const p = zonedParts(date);
  return p.hour * 60 + p.minute;
}

/** Day of the week in the company timezone (0 = Sunday) */
export function companyDayOfWeek(date: Date): number {
  const p = zonedParts(date);
  return new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
}

const timeFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: COMPANY_TIME_ZONE,
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

/** "yyyy-MM-dd" for an instant, in the company timezone */
export function formatCompanyDate(date: Date): string {
  const p = zonedParts(date);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** "h:mm AM/PM" for an instant, in the company timezone */
export function formatCompanyTime(date: Date): string {
  return timeFormatter.format(date);
}

/** "yyyy-MM-ddTHH:mm" for a datetime-local input, showing the company wall clock (not the viewer's) */
export function toCompanyDatetimeLocal(date: Date): string {
  if (Number.isNaN(date.getTime())) return "";
  const p = zonedParts(date);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** The instant a datetime-local value ("yyyy-MM-ddTHH:mm") means on the company wall clock; null if malformed */
export function fromCompanyDatetimeLocal(value: string): Date | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(value);
  return m ? companyDateTime(m[1], m[2]) : null;
}
