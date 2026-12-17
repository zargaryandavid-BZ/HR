import { requireRole } from "@/lib/auth";
import { PageHeader } from "@/components/shared/page-header";
import { DashboardPanel } from "@/components/admin/dashboard/dashboard-panel";
import { AutoRefresh } from "@/components/manager/auto-refresh";
import { PresenceList } from "@/components/manager/presence-list";
import { StatTile } from "@/components/manager/stat-tile";
import { getTeamPresence } from "@/lib/manager/team";
import { formatCompanyTime } from "@/lib/time/company-time";

export const dynamic = "force-dynamic";

/** Live board: who on the team is working, on break, out or late right now */
export default async function ManagerPresencePage() {
  const session = await requireRole(["MANAGER", "HR_ADMIN", "SUPER_ADMIN"]);
  const presence = await getTeamPresence(session);
  const { counts } = presence;

  return (
    <div className="space-y-6">
      <AutoRefresh seconds={60} />
      <PageHeader
        title="Team Presence"
        description={`Who's working right now. Updated ${formatCompanyTime(new Date(presence.asOf))}, refreshes every minute.`}
      />

      {presence.holiday && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
          Today is a company holiday: <strong>{presence.holiday}</strong>. No one is expected in.
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        <StatTile label="Working" value={counts.IN} tone="green" />
        <StatTile label="On break" value={counts.ON_BREAK} tone="amber" />
        <StatTile label="Late" value={counts.LATE} tone={counts.LATE ? "red" : "muted"} />
        <StatTile label="Absent" value={counts.ABSENT} tone={counts.ABSENT ? "red" : "muted"} />
        <StatTile label="Not in yet" value={counts.NOT_YET} tone="muted" />
        <StatTile label="On leave" value={counts.ON_LEAVE} tone="blue" />
        <StatTile label="Done for today" value={counts.DONE} tone="muted" />
      </div>

      <DashboardPanel title={`Your team (${presence.rows.length})`}>
        <PresenceList rows={presence.rows} />
      </DashboardPanel>

      <p className="text-xs text-muted-foreground">
        Late is measured from each person&apos;s schedule, with a 5 minute grace period. With no clock-in an hour after their start, they show as absent. People with no
        schedule on file are treated as Monday to Friday, 9 to 5.
      </p>
    </div>
  );
}
