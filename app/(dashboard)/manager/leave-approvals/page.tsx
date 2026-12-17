"use client";

import { useCallback, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { LeaveStatsCards } from "@/components/admin/leave/leave-stats-cards";
import { LeaveRequestsTable } from "@/components/admin/leave/leave-requests-table";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

const STATUS_TABS = [
  { value: "PENDING", label: "Waiting for you" },
  { value: "APPROVED", label: "Approved" },
  { value: "REJECTED", label: "Rejected" },
  { value: "ALL", label: "All" },
];

/**
 * Manager leave approvals: the same table HR uses, limited to the manager's team by the API.
 * Managers can approve or reject, but only HR can undo an approval.
 */
export default function ManagerLeaveApprovalsPage() {
  const queryClient = useQueryClient();
  const [statusTab, setStatusTab] = useState("PENDING");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [statsRefreshKey, setStatsRefreshKey] = useState(0);

  const { data: stats } = useQuery({
    queryKey: ["leave-stats", statsRefreshKey],
    queryFn: async () => {
      const res = await fetch("/api/leave/stats");
      const json = await res.json();
      return json.data as { pendingCount: number };
    },
  });

  const handleStatsRefresh = useCallback(() => {
    setStatsRefreshKey((k) => k + 1);
    queryClient.invalidateQueries({ queryKey: ["leave-stats-badge"] });
    queryClient.invalidateQueries({ queryKey: ["notifications"] });
  }, [queryClient]);

  const pendingCount = stats?.pendingCount ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Leave Approvals"
        description="Approve or reject time off for your team. Employees are notified of your decision."
      />

      {pendingCount > 0 && statusTab !== "PENDING" && (
        <button
          type="button"
          onClick={() => { setStatusTab("PENDING"); setPage(1); }}
          className="flex w-full items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-left text-sm text-amber-900 hover:bg-amber-100"
        >
          <AlertCircle className="h-5 w-5 shrink-0 text-amber-600" />
          {pendingCount} request{pendingCount === 1 ? "" : "s"} waiting for your decision. Show them.
        </button>
      )}

      <LeaveStatsCards refreshKey={statsRefreshKey} />

      <div className="flex flex-wrap items-center gap-3">
        <Tabs value={statusTab} onValueChange={(v) => { setStatusTab(v); setPage(1); }}>
          <TabsList>
            {STATUS_TABS.map((tab) => (
              <TabsTrigger key={tab.value} value={tab.value}>
                {tab.label}
                {tab.value === "PENDING" && pendingCount > 0 && (
                  <span className="ml-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-100 px-1 text-[10px] font-bold text-amber-700">
                    {pendingCount}
                  </span>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <Input
          placeholder="Search by name…"
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          className="w-48 sm:ml-auto"
        />
      </div>

      <LeaveRequestsTable
        statusFilter={statusTab}
        search={search || undefined}
        page={page}
        onPageChange={setPage}
        onStatsRefresh={handleStatsRefresh}
        allowUndo={false}
      />

      <p className="text-xs text-muted-foreground">
        Need to reverse an approval? Ask HR. Your own leave requests go to HR, not to this page.
      </p>
    </div>
  );
}
