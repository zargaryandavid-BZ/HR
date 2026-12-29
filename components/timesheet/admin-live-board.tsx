"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDisplayDateTime } from "@/lib/dates";
import { Plus, Coffee, Download, Trash2, Utensils, Search } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { DataTable } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { formatHoursAsHm, formatMinutesAsHm } from "@/lib/time/hours-worked";
import { toCompanyDatetimeLocal, fromCompanyDatetimeLocal, companyDayOfWeek, formatCompanyDate } from "@/lib/time/company-time";
import { TIME_ENTRIES_LIMIT } from "@/lib/time/day-plan-types";
import { EmployeePicker, type PickerPerson } from "@/components/timesheet/employee-picker";
import { TimeEntryEditModal } from "./time-entry-edit-modal";
import { ClockPhotosButton } from "./clock-photos-dialog";
import {
  ArrivalNote,
  EntryDetails,
  PlannedBreaks,
  isAutoClockedOut,
  isCleanToApprove,
  canApprove,
  entryName,
  entryDay,
  shiftTime,
  statusBadgeVariant,
  type LiveEmployee,
  type TimeEntryRow,
} from "./entry-parts";
import { TodayBoard, buildTodayRows } from "./today-board";
import { WeekGrid, addDays, type WeekPerson } from "./week-grid";

type View = "today" | "week" | "all";

/** "2026-12-22" → "Tuesday, Dec 22" */
const panelDayLabel = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, d))
  );
};

const VIEW_LABEL: Record<View, string> = { today: "Today", week: "Week", all: "All entries" };

async function fetchEntries(params: URLSearchParams): Promise<TimeEntryRow[]> {
  const res = await fetch(`/api/admin/time-entries?${params}`);
  const json = await res.json();
  return json.data ?? [];
}

type RangeFilter = "today" | "week" | "month" | "custom";

type AddBreakRow = {
  breakType: "REST" | "MEAL";
  startedAt: string;
  endedAt: string;
};

function toDatetimeLocal(value: string): string {
  return toCompanyDatetimeLocal(new Date(value));
}

function addMinutesToDatetimeLocal(value: string, minutes: number): string {
  const d = fromCompanyDatetimeLocal(value);
  if (!d) return value;
  return toCompanyDatetimeLocal(new Date(d.getTime() + minutes * 60_000));
}

/** A datetime box value read as company (Pacific) time */
function localToIso(value: string): string {
  const d = fromCompanyDatetimeLocal(value);
  if (!d) throw new Error("Invalid date");
  return d.toISOString();
}

export function AdminLiveBoard() {
  const queryClient = useQueryClient();
  const [view, setView] = useState<View>("today");
  const [search, setSearch] = useState("");
  const [department, setDepartment] = useState("");
  // Exact people to show on All entries; empty = everyone
  const [pickedIds, setPickedIds] = useState<Set<string>>(new Set());
  const [weekOffset, setWeekOffset] = useState(0);
  const [panel, setPanel] = useState<{ employeeId: string; day: string } | null>(null);
  const [approving, setApproving] = useState(false);
  const [range, setRange] = useState<RangeFilter>("month");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [editEntry, setEditEntry] = useState<TimeEntryRow | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addEmployeeId, setAddEmployeeId] = useState("");
  const [addClockIn, setAddClockIn] = useState("");
  const [addClockOut, setAddClockOut] = useState("");
  const [addBreakRows, setAddBreakRows] = useState<AddBreakRow[]>([]);
  const [addReason, setAddReason] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [addLoading, setAddLoading] = useState(false);
  const [mergeLoading, setMergeLoading] = useState(false);
  const [mergeResult, setMergeResult] = useState<string | null>(null);

  const { data: live = [] } = useQuery<LiveEmployee[]>({
    queryKey: ["admin-clock-live"],
    queryFn: async () => {
      const res = await fetch("/api/admin/clock/live");
      const json = await res.json();
      return json.data ?? [];
    },
    refetchInterval: 60_000,
  });

  const entriesQueryKey = ["admin-time-entries", range, customFrom, customTo];
  const { data: entries = [], isLoading: entriesLoading } = useQuery<TimeEntryRow[]>({
    queryKey: entriesQueryKey,
    queryFn: () => {
      const params = new URLSearchParams({ range });
      if (range === "custom" && customFrom && customTo) {
        params.set("from", customFrom);
        params.set("to", customTo);
      }
      return fetchEntries(params);
    },
    enabled: view === "all" && (range !== "custom" || Boolean(customFrom && customTo)),
  });

  const today = formatCompanyDate(new Date());
  const { data: todayEntries = [] } = useQuery<TimeEntryRow[]>({
    queryKey: ["admin-time-entries", "board-today"],
    queryFn: () => fetchEntries(new URLSearchParams({ range: "today" })),
    enabled: view === "today",
    refetchInterval: 60_000,
  });

  // Sunday-first week, in the office's calendar
  const weekStart = addDays(today, -companyDayOfWeek(new Date()) + weekOffset * 7);
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const { data: weekEntries = [], isLoading: weekLoading } = useQuery<TimeEntryRow[]>({
    queryKey: ["admin-time-entries", "board-week", weekStart],
    queryFn: () => fetchEntries(new URLSearchParams({ range: "custom", from: weekDays[0], to: weekDays[6] })),
    enabled: view === "week",
  });

  const { data: employeesData } = useQuery({
    queryKey: ["employees-add-entry"],
    queryFn: async () => {
      const res = await fetch("/api/employees?limit=200&status=ACTIVE");
      const json = await res.json();
      return json.data?.employees ?? [];
    },
    enabled: addOpen,
  });

  function refreshEntries() {
    queryClient.invalidateQueries({ queryKey: ["admin-time-entries"] });
    queryClient.invalidateQueries({ queryKey: ["admin-clock-live"] });
    queryClient.invalidateQueries({ queryKey: ["time-entry-history"] });
  }

  function resetAddEntryForm() {
    setAddEmployeeId("");
    setAddClockIn("");
    setAddClockOut("");
    setAddBreakRows([]);
    setAddReason("");
    setAddError(null);
  }

  function addBreakRow(options?: { tenMinutes?: boolean }) {
    const base = addClockIn || toDatetimeLocal(new Date().toISOString());
    const defaultEnd = options?.tenMinutes ? addMinutesToDatetimeLocal(base, 10) : base;
    setAddBreakRows((rows) => [
      ...rows,
      {
        breakType: "REST",
        startedAt: base,
        endedAt: defaultEnd,
      },
    ]);
  }

  function updateBreakRow(index: number, patch: Partial<AddBreakRow>) {
    setAddBreakRows((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  function removeBreakRow(index: number) {
    setAddBreakRows((rows) => rows.filter((_, i) => i !== index));
  }

  function exportCsv() {
    // Exports what the current tab shows
    const params =
      view === "today"
        ? new URLSearchParams({ range: "today" })
        : view === "week"
          ? new URLSearchParams({ range: "custom", from: weekDays[0], to: weekDays[6] })
          : new URLSearchParams({ range });
    if (view === "all" && range === "custom" && customFrom && customTo) {
      params.set("from", customFrom);
      params.set("to", customTo);
    }
    if (view === "all" && pickedIds.size > 0) params.set("employeeIds", [...pickedIds].join(","));
    if (search.trim()) params.set("search", search.trim());
    if (department) params.set("department", department);
    window.location.href = `/api/admin/time-entries/export?${params.toString()}`;
  }

  async function mergeDuplicates() {
    setMergeLoading(true);
    setMergeResult(null);
    const res = await fetch("/api/admin/time-entries/merge", { method: "POST" });
    const json = await res.json();
    setMergeLoading(false);
    setMergeResult(json.message ?? "Done");
    refreshEntries();
    setTimeout(() => setMergeResult(null), 8_000);
  }

  async function approveCleanDays() {
    const clean = shownWeekEntries.filter(isCleanToApprove);
    if (clean.length === 0) return;
    if (!window.confirm(`Approve ${clean.length} finished ${clean.length === 1 ? "day" : "days"} with nothing to check?`)) return;
    setApproving(true);
    let failed = 0;
    // A few at a time, so a big team doesn't flood the server
    for (let i = 0; i < clean.length; i += 5) {
      const results = await Promise.all(
        clean.slice(i, i + 5).map((entry) =>
          patchEntry(entry.id, { reason: "Approved by HR (approve all clean days)", status: "APPROVED" })
        )
      );
      failed += results.filter((ok) => !ok).length;
    }
    setApproving(false);
    refreshEntries();
    if (failed > 0) {
      window.alert(`${failed} of ${clean.length} days could not be approved. Please try those again.`);
    }
  }

  /** Save a change to one entry; false (after telling the user) when it didn't save */
  async function patchEntry(id: string, body: Record<string, unknown>, showError = false): Promise<boolean> {
    try {
      const res = await fetch(`/api/admin/time-entries/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.ok) return true;
      if (showError) {
        const json = await res.json().catch(() => null);
        window.alert(json?.message ?? "That change could not be saved. Please try again.");
      }
      return false;
    } catch {
      if (showError) window.alert("No connection. Check your internet and try again.");
      return false;
    }
  }

  async function approveEntry(id: string) {
    const entry = entries.find((e) => e.id === id) ?? weekEntries.find((e) => e.id === id);
    if (
      entry?.status === "FLAGGED" &&
      !window.confirm("This day is flagged. Approve it anyway? Only do this after checking the hours are right.")
    ) {
      return;
    }
    await patchEntry(id, { reason: entry?.status === "FLAGGED" ? "Approved by HR after review" : "Approved by HR", status: "APPROVED" }, true);
    refreshEntries();
  }

  async function flagEntry(id: string) {
    await patchEntry(id, { reason: "Flagged by HR", status: "FLAGGED" }, true);
    refreshEntries();
  }

  async function handleAddEntry(e: React.FormEvent) {
    e.preventDefault();
    if (!addEmployeeId || !addClockIn || !addReason.trim()) {
      setAddError("Employee, clock in, and reason are required");
      return;
    }
    for (const row of addBreakRows) {
      if (!row.startedAt) {
        setAddError("Each break must include a break-in time");
        return;
      }
      if (row.endedAt && new Date(row.endedAt) < new Date(row.startedAt)) {
        setAddError("Break out time cannot be before break in time");
        return;
      }
    }
    setAddLoading(true);
    setAddError(null);
    const res = await fetch("/api/admin/time-entries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        employeeId: addEmployeeId,
        clockIn: localToIso(addClockIn),
        clockOut: addClockOut ? localToIso(addClockOut) : undefined,
        breaks: addBreakRows.map((row) => ({
          breakType: row.breakType,
          startedAt: localToIso(row.startedAt),
          endedAt: row.endedAt ? localToIso(row.endedAt) : null,
        })),
        reason: addReason.trim(),
      }),
    });
    const json = await res.json();
    setAddLoading(false);
    if (!res.ok) {
      setAddError(json.message ?? "Failed to add entry");
      return;
    }
    setAddOpen(false);
    resetAddEntryForm();
    refreshEntries();
  }

  const departments = useMemo(
    () => [...new Set(live.map((e) => e.department).filter((d): d is string => !!d))].sort(),
    [live]
  );
  const matches = (name: string, dept: string | null) =>
    name.toLowerCase().includes(search.trim().toLowerCase()) && (!department || dept === department);

  // All entries follows the search and department filter too, like the export
  const shownEntries = entries.filter(
    (e) =>
      matches(entryName(e), e.employee.department?.name ?? null) &&
      (pickedIds.size === 0 || pickedIds.has(e.employee.id))
  );
  // Everyone active, plus anyone with entries in the range who has left since
  const pickerPeople: PickerPerson[] = (() => {
    const map = new Map(live.map((e) => [e.id, { id: e.id, name: e.name, department: e.department }]));
    for (const e of entries) {
      if (!map.has(e.employee.id)) {
        map.set(e.employee.id, { id: e.employee.id, name: entryName(e), department: e.employee.department?.name ?? null });
      }
    }
    return [...map.values()].sort((a, z) => a.name.localeCompare(z.name));
  })();

  const todayRows = buildTodayRows(live, todayEntries).filter((r) => matches(r.name, r.department));

  // Everyone active, plus anyone who worked that week and has left since
  const weekPeople: WeekPerson[] = [...live.map((e) => ({ id: e.id, name: e.name, department: e.department }))];
  for (const entry of weekEntries) {
    if (!weekPeople.some((p) => p.id === entry.employee.id)) {
      weekPeople.push({
        id: entry.employee.id,
        name: `${entry.employee.firstName} ${entry.employee.lastName}`,
        department: entry.employee.department?.name ?? null,
      });
    }
  }
  const shownWeekPeople = weekPeople
    .filter((p) => matches(p.name, p.department))
    .sort((a, z) => a.name.localeCompare(z.name));
  // Counts and "Approve" follow the search and department filter: only people you can see
  const shownIds = new Set(shownWeekPeople.map((p) => p.id));
  const shownWeekEntries = weekEntries.filter((e) => shownIds.has(e.employee.id));
  const cleanCount = shownWeekEntries.filter(isCleanToApprove).length;

  const panelEntries = panel
    ? (view === "week" ? weekEntries : todayEntries)
        .filter((e) => e.employee.id === panel.employeeId && entryDay(e) === panel.day)
        .sort((a, z) => a.clockIn.localeCompare(z.clockIn))
    : [];
  const panelPerson = panel
    ? (weekPeople.find((p) => p.id === panel.employeeId) ?? null)
    : null;
  const panelLive = panel ? live.find((e) => e.id === panel.employeeId) : undefined;
  const entryActions = { onApprove: approveEntry, onFlag: flagEntry, onEdit: setEditEntry };

  return (
    <div>
      <PageHeader
        title="Timesheet"
        description="Live presence board and time entry management"
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-lg border bg-muted/40 p-1">
          {(Object.keys(VIEW_LABEL) as View[]).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              className={cn(
                "rounded-md px-4 py-1.5 text-sm font-medium transition-colors",
                view === v ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {VIEW_LABEL[v]}
            </button>
          ))}
        </div>
        {view !== "all" && (
          <>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name"
                className="h-9 w-48 pl-8"
              />
            </div>
            {departments.length > 1 && (
              <select
                className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
              >
                <option value="">All departments</option>
                {departments.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            )}
          </>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={exportCsv} title="Download time entries as CSV for payroll" className="text-green-700 border-green-300 hover:bg-green-50">
            <Download className="h-4 w-4 mr-1" /> Export CSV
          </Button>
          <Button size="sm" onClick={() => setAddOpen(true)}>
            <Plus className="h-4 w-4 mr-1" /> Add Entry
          </Button>
        </div>
      </div>

      {view === "today" && (
        <TodayBoard rows={todayRows} onOpen={(employeeId) => setPanel({ employeeId, day: today })} />
      )}

      {view === "week" && (
        <WeekGrid
          people={shownWeekPeople}
          entries={shownWeekEntries}
          days={weekDays}
          today={today}
          onPrev={() => setWeekOffset((w) => w - 1)}
          onNext={() => setWeekOffset((w) => w + 1)}
          onThisWeek={() => setWeekOffset(0)}
          onOpen={(employeeId, day) => setPanel({ employeeId, day })}
          onApproveClean={approveCleanDays}
          cleanCount={cleanCount}
          approving={approving}
          loading={weekLoading}
        />
      )}

      {view === "all" && (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <CardTitle className="text-base">All time entries</CardTitle>
              <div className="flex items-center gap-2">
                {mergeResult && (
                  <span className="text-xs text-green-700 bg-green-50 border border-green-200 rounded px-2 py-1">
                    {mergeResult}
                  </span>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={mergeDuplicates}
                  disabled={mergeLoading}
                  title="Merge same-day duplicate entries per employee into one record"
                >
                  {mergeLoading ? "Merging…" : "Fix Duplicates"}
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                {(["month", "custom"] as RangeFilter[]).map((r) => (
                  <Button
                    key={r}
                    size="sm"
                    variant={range === r ? "default" : "outline"}
                    onClick={() => setRange(r)}
                  >
                    {r === "today" ? "Today" : r === "week" ? "Week" : r === "month" ? "Month" : "Custom"}
                  </Button>
                ))}
                {range === "custom" && (
                  <div className="flex items-center gap-2">
                    <Input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
                    <Input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
                  </div>
                )}
                <EmployeePicker people={pickerPeople} selected={pickedIds} onChange={setPickedIds} />
              </div>

              {entries.length >= TIME_ENTRIES_LIMIT && (
                <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                  Showing only the newest {TIME_ENTRIES_LIMIT.toLocaleString()} entries. Pick a shorter date range to see
                  older ones. Export CSV still includes the whole range.
                </p>
              )}

              <DataTable>
                <thead>
                  <tr className="border-b bg-muted/50 text-left">
                    <th className="px-4 py-2 font-medium">Employee</th>
                    <th className="px-4 py-2 font-medium">Clock In</th>
                    <th className="px-4 py-2 font-medium">Clock Out</th>
                    <th className="px-4 py-2 font-medium">Hours</th>
                    <th className="px-4 py-2 font-medium">Break Time</th>
                    <th className="px-4 py-2 font-medium">Planned Breaks</th>
                    <th className="px-4 py-2 font-medium">Photos</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {entriesLoading && (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-muted-foreground">
                        Loading…
                      </td>
                    </tr>
                  )}
                  {!entriesLoading &&
                    shownEntries.map((entry) => (
                      <tr
                        key={entry.id}
                        className={`border-b ${entryDay(entry) === today ? "bg-sky-100/80 dark:bg-sky-950/40" : ""}`}
                      >
                        <td className="px-4 py-2">
                          {entry.employee.firstName} {entry.employee.lastName}
                        </td>
                        <td className="px-4 py-2 text-sm">
                          <span className="flex flex-col gap-1">
                            {formatDisplayDateTime(entry.clockIn)}
                            <ArrivalNote plan={entry.plan} />
                          </span>
                        </td>
                        <td className="px-4 py-2 text-sm">
                          {entry.clockOut
                            ? formatDisplayDateTime(entry.clockOut)
                            : "—"}
                          {isAutoClockedOut(entry) && (
                            <span
                              className="mt-1 block w-fit rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800"
                              title={entry.notes ?? undefined}
                            >
                              Auto clocked out
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2">
                          {entry.hoursWorked != null ? formatHoursAsHm(entry.hoursWorked) : "—"}
                        </td>
                        <td className="px-4 py-2 text-sm text-muted-foreground">
                          {(() => {
                            const breaks = entry.breaks ?? [];
                            if (breaks.length === 0) return <span>—</span>;
                            const completedBreaks = breaks.filter((b) => b.endedAt != null);
                            const openBreaks = breaks.filter((b) => b.endedAt == null);
                            const totalMin = completedBreaks.reduce(
                              (sum, b) => sum + (b.durationMin ?? 0),
                              0
                            );
                            const durationLabel =
                              totalMin > 0 ? formatMinutesAsHm(totalMin) : null;
                            const countLabel = `${breaks.length} break${breaks.length !== 1 ? "s" : ""}`;
                            return (
                              <span className="flex flex-col gap-0.5">
                                <span className="font-medium text-slate-700">{countLabel}</span>
                                {durationLabel && (
                                  <span className="text-xs">{durationLabel} total</span>
                                )}
                                {openBreaks.length > 0 && (
                                  <span className="text-xs text-amber-600">
                                    {openBreaks.length} in progress
                                  </span>
                                )}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="px-4 py-2">
                          <PlannedBreaks entry={entry} />
                        </td>
                        <td className="px-4 py-2">
                          <ClockPhotosButton
                            events={entry.kioskEvents ?? []}
                            employeeName={`${entry.employee.firstName} ${entry.employee.lastName}`}
                          />
                        </td>
                        <td className="px-4 py-2">
                          <Badge variant={statusBadgeVariant(entry.status)}>{entry.status}</Badge>
                        </td>
                        <td className="px-4 py-2">
                          <div className="flex flex-wrap gap-1">
                            {canApprove(entry) && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="text-xs h-7"
                                onClick={() => approveEntry(entry.id)}
                              >
                                {entry.status === "FLAGGED" ? "Approve anyway" : "Approve"}
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="outline"
                              className="text-xs h-7"
                              onClick={() => setEditEntry(entry)}
                            >
                              Edit
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className="text-xs h-7"
                              onClick={() => flagEntry(entry.id)}
                            >
                              Flag
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  {!entriesLoading && shownEntries.length === 0 && (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-muted-foreground">
                        No entries for this period
                      </td>
                    </tr>
                  )}
                </tbody>
              </DataTable>
            </CardContent>
          </Card>
      )}

      <Sheet open={!!panel} onOpenChange={(open) => !open && setPanel(null)}>
        <SheetContent>
          <SheetHeader className="border-b p-6">
            <SheetTitle>{panelPerson?.name ?? "Employee"}</SheetTitle>
            <SheetDescription>
              {panel && panelDayLabel(panel.day)}
              {panelPerson?.department && ` · ${panelPerson.department}`}
            </SheetDescription>
          </SheetHeader>
          <div className="space-y-4 p-6">
            {panelEntries.map((entry) => (
              <EntryDetails key={entry.id} entry={entry} actions={entryActions} />
            ))}
            {panelEntries.length === 0 && (
              <p className="text-sm text-muted-foreground">
                No time recorded this day
                {panel?.day === today && panelLive?.shiftStart
                  ? `. Their shift is ${shiftTime(panelLive.shiftStart)}${panelLive.shiftEnd ? `–${shiftTime(panelLive.shiftEnd)}` : ""}.`
                  : "."}
              </p>
            )}
            {panel && (
              <a href={`/admin/employees/${panel.employeeId}`} className="inline-block text-sm text-primary underline">
                Open employee profile
              </a>
            )}
          </div>
        </SheetContent>
      </Sheet>

      {editEntry && (
        <TimeEntryEditModal
          entryId={editEntry.id}
          clockIn={editEntry.clockIn}
          clockOut={editEntry.clockOut}
          breaks={editEntry.breaks ?? []}
          open={!!editEntry}
          onClose={() => setEditEntry(null)}
          onSaved={refreshEntries}
        />
      )}

      <Dialog
        open={addOpen}
        onOpenChange={(open) => {
          setAddOpen(open);
          if (!open) resetAddEntryForm();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Time Entry</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleAddEntry} className="space-y-4">
            <div className="space-y-2">
              <Label>Employee</Label>
              <select
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm"
                value={addEmployeeId}
                onChange={(e) => setAddEmployeeId(e.target.value)}
              >
                <option value="">Select employee</option>
                {(employeesData ?? []).map(
                  (emp: { id: string; firstName: string; lastName: string }) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.firstName} {emp.lastName}
                    </option>
                  )
                )}
              </select>
            </div>
            <div className="space-y-2">
              <Label>Clock In</Label>
              <Input
                type="datetime-local"
                value={addClockIn}
                onChange={(e) => setAddClockIn(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label>Clock Out (optional)</Label>
              <Input
                type="datetime-local"
                value={addClockOut}
                onChange={(e) => setAddClockOut(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Breaks (optional)</Label>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() => addBreakRow()}
                  >
                    <Plus className="h-3 w-3 mr-1" />
                    Add Break
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() => addBreakRow({ tenMinutes: true })}
                  >
                    <Coffee className="h-3 w-3 mr-1" />
                    Add 10 min
                  </Button>
                </div>
              </div>
              {addBreakRows.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  Add break-in and break-out times, including quick 10-minute breaks.
                </p>
              )}
              {addBreakRows.map((row, index) => (
                <div key={`${row.startedAt}-${index}`} className="rounded-md border p-3 space-y-2 bg-slate-50">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant={row.breakType === "REST" ? "default" : "outline"}
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => updateBreakRow(index, { breakType: "REST" })}
                      >
                        <Coffee className="h-3 w-3 mr-1" />
                        Rest
                      </Button>
                      <Button
                        type="button"
                        variant={row.breakType === "MEAL" ? "default" : "outline"}
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => updateBreakRow(index, { breakType: "MEAL" })}
                      >
                        <Utensils className="h-3 w-3 mr-1" />
                        Meal
                      </Button>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 w-7 p-0 text-red-600"
                      onClick={() => removeBreakRow(index)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label className="text-xs">Break In</Label>
                      <Input
                        type="datetime-local"
                        className="h-8 text-xs"
                        value={row.startedAt}
                        onChange={(e) => updateBreakRow(index, { startedAt: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Break Out</Label>
                      <Input
                        type="datetime-local"
                        className="h-8 text-xs"
                        value={row.endedAt}
                        onChange={(e) => updateBreakRow(index, { endedAt: e.target.value })}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <div className="space-y-2">
              <Label>Reason</Label>
              <Textarea
                value={addReason}
                onChange={(e) => setAddReason(e.target.value)}
                rows={3}
                placeholder="Required"
              />
            </div>
            {addError && <p className="text-sm text-destructive">{addError}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={addLoading}>
                {addLoading ? "Adding…" : "Add Entry"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
