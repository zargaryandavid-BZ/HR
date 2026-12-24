"use client";

import { useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  CALENDAR_KIND_STYLE,
  type CalendarEvent,
  type CalendarEventKind,
  type EmployeeCalendarMonth,
} from "@/lib/calendar/types";
import { EmployeeDashboardSection } from "./employee-dashboard-section";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_FORMAT = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const DAY_FORMAT = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const SHORT_DAY_FORMAT = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

const pad = (n: number) => String(n).padStart(2, "0");
const toUtc = (key: string) => new Date(`${key}T00:00:00Z`);

function shiftMonth(month: string, by: number): string {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + by, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

/** Day keys for a month grid, padded with nulls so the 1st lands on its weekday */
function monthCells(month: string): (string | null)[] {
  const year = Number(month.slice(0, 4));
  const index = Number(month.slice(5, 7)) - 1;
  const first = new Date(Date.UTC(year, index, 1)).getUTCDay();
  const count = new Date(Date.UTC(year, index + 1, 0)).getUTCDate();
  const cells: (string | null)[] = Array(first).fill(null);
  for (let d = 1; d <= count; d++) cells.push(`${month}-${pad(d)}`);
  while (cells.length % 7) cells.push(null);
  return cells;
}

/** Distinct kinds on a day, for the coloured dots */
const kindsOf = (events: CalendarEvent[]) => [...new Set(events.map((e) => e.kind))];

function EventRow({ event }: { event: CalendarEvent }) {
  const style = CALENDAR_KIND_STYLE[event.kind];
  return (
    <li className={cn("flex items-start gap-2.5 rounded-lg border px-3 py-2", style.chip)}>
      <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", style.dot)} />
      <span className="min-w-0">
        <span className="block text-sm font-medium">{event.label}</span>
        <span className="block text-xs opacity-80">
          {style.label}
          {event.detail && ` · ${event.detail}`}
        </span>
      </span>
    </li>
  );
}

/** Month calendar: holidays, time off, birthdays, anniversaries and important dates */
export function EmployeeCalendar() {
  const [month, setMonth] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [hidden, setHidden] = useState<Set<CalendarEventKind>>(new Set());

  const { data, isLoading, isError } = useQuery<EmployeeCalendarMonth>({
    queryKey: ["employee-calendar", month],
    queryFn: async () => {
      const res = await fetch(`/api/employee/calendar${month ? `?month=${month}` : ""}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.message ?? "Failed to load the calendar");
      return json.data;
    },
    placeholderData: keepPreviousData,
  });

  const shownMonth = month ?? data?.month ?? null;
  const today = data?.today ?? null;
  const selectedDay = selected ?? (today && shownMonth && today.startsWith(shownMonth) ? today : null);

  const days = useMemo(() => {
    const out: Record<string, CalendarEvent[]> = {};
    for (const [key, list] of Object.entries(data?.days ?? {})) {
      const shown = list.filter((e) => !hidden.has(e.kind));
      if (shown.length) out[key] = shown;
    }
    return out;
  }, [data, hidden]);

  const isDayOff = (key: string) =>
    data?.workWeekdays ? !data.workWeekdays.includes(toUtc(key).getUTCDay()) : false;

  // Everything this month, from today on when it's the current month
  const upcoming = Object.keys(days)
    .filter((key) => !today || !shownMonth || !today.startsWith(shownMonth) || key >= today)
    .sort();

  function go(by: number) {
    if (!shownMonth) return;
    setMonth(shiftMonth(shownMonth, by));
    setSelected(null);
  }

  function toggleKind(kind: CalendarEventKind) {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
  }

  const selectedEvents = selectedDay ? (days[selectedDay] ?? []) : [];

  return (
    <EmployeeDashboardSection id="calendar" title="Calendar">
      {/* Month switcher */}
      <div className="mb-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => go(-1)}
          disabled={!shownMonth}
          className="flex h-10 w-10 items-center justify-center rounded-lg border hover:bg-muted"
          aria-label="Previous month"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <div className="flex flex-col items-center">
          <p className="text-base font-semibold">{shownMonth ? MONTH_FORMAT.format(toUtc(`${shownMonth}-01`)) : "…"}</p>
          {today && shownMonth && !today.startsWith(shownMonth) && (
            <button
              type="button"
              onClick={() => {
                setMonth(null);
                setSelected(null);
              }}
              className="text-xs font-medium text-primary hover:underline"
            >
              Back to today
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => go(1)}
          disabled={!shownMonth}
          className="flex h-10 w-10 items-center justify-center rounded-lg border hover:bg-muted"
          aria-label="Next month"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      {/* Filters double as the legend */}
      <div className="mb-3 flex flex-wrap gap-1.5">
        {(Object.keys(CALENDAR_KIND_STYLE) as CalendarEventKind[]).map((kind) => {
          const style = CALENDAR_KIND_STYLE[kind];
          const off = hidden.has(kind);
          return (
            <button
              key={kind}
              type="button"
              onClick={() => toggleKind(kind)}
              aria-pressed={!off}
              className={cn(
                "flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-opacity",
                off ? "opacity-40" : "bg-white"
              )}
            >
              <span className={cn("h-2 w-2 rounded-full", style.dot)} />
              {style.label}
            </button>
          );
        })}
        {data?.workWeekdays && (
          <span className="flex min-h-8 items-center gap-1.5 rounded-full border border-dashed px-2.5 text-xs text-muted-foreground">
            <span className="h-2 w-2 rounded-sm bg-slate-200" />
            Not scheduled
          </span>
        )}
      </div>

      {isError ? (
        <p className="py-8 text-center text-sm text-destructive">Couldn&apos;t load the calendar. Try again later.</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_260px]">
          {/* Month grid */}
          <div className={cn("transition-opacity", isLoading && "opacity-50")}>
            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-muted-foreground">
              {WEEKDAYS.map((d) => (
                <div key={d} className="py-1">
                  <span className="sm:hidden">{d.charAt(0)}</span>
                  <span className="hidden sm:inline">{d}</span>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {shownMonth &&
                monthCells(shownMonth).map((key, i) => {
                  if (!key) return <div key={`pad-${i}`} />;
                  const events = days[key] ?? [];
                  const dayOff = isDayOff(key);
                  const isToday = key === today;
                  const isSelected = key === selectedDay;
                  const holiday = events.some((e) => e.kind === "holiday");
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setSelected(key)}
                      aria-label={`${DAY_FORMAT.format(toUtc(key))}${events.length ? `, ${events.length} event${events.length === 1 ? "" : "s"}` : ""}`}
                      aria-pressed={isSelected}
                      className={cn(
                        "flex min-h-12 flex-col items-center gap-1 rounded-lg border p-1 text-left transition-colors sm:min-h-20 sm:items-stretch sm:p-1.5",
                        dayOff ? "bg-slate-50 text-slate-400" : "bg-white",
                        holiday && "bg-blue-50",
                        isSelected ? "border-primary ring-2 ring-primary/30" : "border-slate-200 hover:border-slate-300"
                      )}
                    >
                      <span
                        className={cn(
                          "flex h-6 w-6 items-center justify-center rounded-full text-xs font-medium sm:text-sm",
                          isToday && "bg-primary text-primary-foreground"
                        )}
                      >
                        {Number(key.slice(8))}
                      </span>
                      {/* Phones: dots; wider screens: the first event's name */}
                      {events.length > 0 && (
                        <>
                          <span className="flex flex-wrap justify-center gap-0.5 sm:hidden">
                            {kindsOf(events)
                              .slice(0, 3)
                              .map((kind) => (
                                <span key={kind} className={cn("h-1.5 w-1.5 rounded-full", CALENDAR_KIND_STYLE[kind].dot)} />
                              ))}
                          </span>
                          <span className="hidden min-w-0 space-y-0.5 sm:block">
                            {events.slice(0, 2).map((e, j) => (
                              <span
                                key={j}
                                className={cn(
                                  "block truncate rounded px-1 text-[10px] leading-4 border",
                                  CALENDAR_KIND_STYLE[e.kind].chip
                                )}
                              >
                                {e.label}
                              </span>
                            ))}
                            {events.length > 2 && (
                              <span className="block px-1 text-[10px] text-muted-foreground">+{events.length - 2} more</span>
                            )}
                          </span>
                        </>
                      )}
                    </button>
                  );
                })}
            </div>
          </div>

          {/* Selected day, then what's coming up this month */}
          <div className="space-y-4">
            {selectedDay && (
              <div>
                <p className="mb-2 text-sm font-semibold">
                  {DAY_FORMAT.format(toUtc(selectedDay))}
                  {selectedDay === today && <span className="ml-1.5 text-xs font-normal text-muted-foreground">Today</span>}
                </p>
                {selectedEvents.length ? (
                  <ul className="space-y-1.5">
                    {selectedEvents.map((e, i) => (
                      <EventRow key={i} event={e} />
                    ))}
                  </ul>
                ) : (
                  <p className="rounded-lg border border-dashed px-3 py-3 text-sm text-muted-foreground">
                    {isDayOff(selectedDay) ? "Not a scheduled work day for you." : "Nothing special on this day."}
                  </p>
                )}
              </div>
            )}

            <div>
              <p className="mb-2 text-sm font-semibold">
                {today && shownMonth && today.startsWith(shownMonth) ? "Coming up this month" : "This month"}
              </p>
              {upcoming.length === 0 ? (
                <p className="text-sm text-muted-foreground">{isLoading ? "Loading…" : "Nothing else this month."}</p>
              ) : (
                <ul className="max-h-80 space-y-2 overflow-y-auto overscroll-contain pr-1">
                  {upcoming.map((key) => (
                    <li key={key}>
                      <button
                        type="button"
                        onClick={() => setSelected(key)}
                        className="w-full rounded-lg px-1 py-1 text-left hover:bg-muted/60"
                      >
                        <span className="block text-xs font-medium text-muted-foreground">
                          {SHORT_DAY_FORMAT.format(toUtc(key))}
                        </span>
                        {days[key].map((e, i) => (
                          <span key={i} className="flex items-center gap-2 text-sm">
                            <span className={cn("h-2 w-2 shrink-0 rounded-full", CALENDAR_KIND_STYLE[e.kind].dot)} />
                            <span className="truncate">{e.label}</span>
                          </span>
                        ))}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </EmployeeDashboardSection>
  );
}
