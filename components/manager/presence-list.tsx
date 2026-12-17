import { cn } from "@/lib/utils";
import { formatCompanyTime } from "@/lib/time/company-time";
import { formatHoursAsHm } from "@/lib/time/hours-worked";
import type { PresenceRow, PresenceStatus } from "@/lib/manager/team";
import { DashboardEmptyState } from "@/components/admin/dashboard/dashboard-panel";

export const PRESENCE_LABEL: Record<PresenceStatus, string> = {
  IN: "Working",
  ON_BREAK: "On break",
  DONE: "Done for today",
  ON_LEAVE: "On leave",
  ABSENT: "Absent",
  LATE: "Late",
  NOT_YET: "Not in yet",
  OFF: "Not scheduled",
};

const PRESENCE_STYLE: Record<PresenceStatus, string> = {
  IN: "border-green-200 bg-green-50 text-green-700",
  ON_BREAK: "border-amber-200 bg-amber-50 text-amber-700",
  DONE: "border-slate-200 bg-slate-50 text-slate-600",
  ON_LEAVE: "border-blue-200 bg-blue-50 text-blue-700",
  ABSENT: "border-red-300 bg-red-100 text-red-800",
  LATE: "border-red-200 bg-red-50 text-red-700",
  NOT_YET: "border-slate-200 bg-white text-slate-600",
  OFF: "border-slate-200 bg-white text-slate-400",
};

/** Order rows so the ones that need attention come first */
const STATUS_ORDER: PresenceStatus[] = ["LATE", "ABSENT", "IN", "ON_BREAK", "NOT_YET", "ON_LEAVE", "DONE", "OFF"];

export function PresenceBadge({ status }: { status: PresenceStatus }) {
  return (
    <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium", PRESENCE_STYLE[status])}>
      {PRESENCE_LABEL[status]}
    </span>
  );
}

function lateText(minutes: number): string {
  if (minutes < 60) return `${minutes} min late`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m late` : `${h}h late`;
}

function detailFor(row: PresenceRow): string {
  switch (row.status) {
    case "IN":
      return row.staleOpenShift
        ? `Clocked in ${formatCompanyTime(new Date(row.openSince!))} on an earlier day, likely a missed clock-out`
        : `In since ${formatCompanyTime(new Date(row.openSince!))}`;
    case "ON_BREAK":
      return `Break since ${formatCompanyTime(new Date(row.breakSince!))}`;
    case "DONE":
      return `${formatHoursAsHm(row.hoursToday)} worked today`;
    case "ON_LEAVE":
      return row.leaveType ?? "Approved leave";
    case "ABSENT":
      return `Due ${row.scheduledStart} · no clock-in yet`;
    case "LATE":
      return `Due ${row.scheduledStart} · ${lateText(row.minutesLate)}`;
    case "NOT_YET":
      return row.scheduledStart ? `Due ${row.scheduledStart}` : "";
    case "OFF":
      return "Day off";
  }
}

/** Team attendance rows: name, status and a one-line detail */
export function PresenceList({ rows, limit }: { rows: PresenceRow[]; limit?: number }) {
  if (rows.length === 0) {
    return <DashboardEmptyState message="No one is on your team yet. Ask HR to set you as their manager." />;
  }
  const sorted = [...rows].sort(
    (a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || a.name.localeCompare(b.name)
  );
  const shown = limit ? sorted.slice(0, limit) : sorted;

  return (
    <ul className="divide-y">
      {shown.map((row) => (
        <li key={row.id} className="flex items-center gap-3 px-4 py-2.5">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{row.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {[row.role, detailFor(row)].filter(Boolean).join(" · ")}
            </p>
          </div>
          {row.minutesLate > 0 && (row.status === "IN" || row.status === "ON_BREAK" || row.status === "DONE") && (
            <span className="hidden text-xs text-red-600 sm:inline">{lateText(row.minutesLate)}</span>
          )}
          {row.staleOpenShift && (
            <span className="hidden text-xs text-amber-700 sm:inline">Check clock-out</span>
          )}
          <PresenceBadge status={row.status} />
        </li>
      ))}
    </ul>
  );
}
