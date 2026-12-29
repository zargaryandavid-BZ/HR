"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowDownAZ, ArrowDownZA, BellRing, Plus, Search } from "lucide-react";
import { PageHeader, DataTable, EmptyState } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { TableRowSkeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { format } from "date-fns";
import { formatDisplayDate } from "@/lib/dates";
import { formatEmployeeName } from "@/lib/utils";
import { useCurrentUser } from "@/lib/hooks/use-current-user";
import { EmployeeClassificationBadge } from "@/components/shared/employee-classification-badge";

type Employee = {
  id: string;
  employeeNumber: string | null;
  firstName: string;
  lastName: string;
  preferredName: string | null;
  workEmail: string | null;
  jobTitle: string | null;
  scheduleType: string;
  status: string;
  isNonExempt: boolean;
  missingSignedDocuments: number;
  identityDocumentExpiring: boolean;
  department: { id: string; name: string } | null;
  startDate: string | null;
  timeRemindersEnabled?: boolean;
  hasPhone?: boolean;
};

function formatStartDate(startDate: string | null): string {
  if (!startDate) return "—";
  try {
    return formatDisplayDate(startDate);
  } catch {
    return "—";
  }
}

/** HR Admin employee list with search, filters, and pagination */
export default function EmployeesPage() {
  const [search, setSearch] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [status, setStatus] = useState("ACTIVE");
  const [nameSort, setNameSort] = useState<"name_asc" | "name_desc">("name_asc");
  const [page, setPage] = useState(1);
  const [statusTarget, setStatusTarget] = useState<Employee | null>(null);

  const queryClient = useQueryClient();
  const { role } = useCurrentUser();
  const canChangeStatus = role === "HR_ADMIN" || role === "SUPER_ADMIN";

  const { data: departments } = useQuery({
    queryKey: ["departments"],
    queryFn: async () => {
      const res = await fetch("/api/departments");
      const json = await res.json();
      return json.data as { id: string; name: string }[];
    },
  });

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["employees", search, departmentId, status, nameSort, page],
    queryFn: async () => {
      const params = new URLSearchParams({ page: String(page), limit: "20", sort: nameSort });
      if (search) params.set("search", search);
      if (departmentId) params.set("departmentId", departmentId);
      if (status) params.set("status", status);

      const res = await fetch(`/api/employees?${params}`);
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.message ?? json.error ?? "Failed to load employees");
      }
      if (!json.data) {
        throw new Error("Invalid response from server");
      }
      return json.data as {
        employees: Employee[];
        summary: {
          totalMissingSignedDocuments: number;
          employeesWithMissingSignedDocuments: number;
        };
        pagination: { page: number; totalPages: number; total: number };
      };
    },
  });

  const employees = data?.employees ?? [];
  const pagination = data?.pagination;
  const summary = data?.summary;
  const hasActiveFilters = Boolean(search || departmentId || status);

  // Clock reminder texts and calls, per person
  const reminderMutation = useMutation({
    mutationFn: async ({ emp, enabled }: { emp: Employee; enabled: boolean }) => {
      const res = await fetch(`/api/employees/${emp.id}/time-reminders`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.message ?? "Could not change reminders");
    },
    onMutate: async ({ emp, enabled }) => {
      // Flip the switch right away; put it back if saving fails
      const key = ["employees", search, departmentId, status, nameSort, page];
      const previous = queryClient.getQueryData(key);
      queryClient.setQueryData(key, (old: typeof data) =>
        old
          ? { ...old, employees: old.employees.map((e) => (e.id === emp.id ? { ...e, timeRemindersEnabled: enabled } : e)) }
          : old
      );
      return { key, previous };
    },
    onSuccess: (_d, { emp, enabled }) => {
      const name = formatEmployeeName(emp.firstName, emp.lastName, emp.preferredName);
      toast.success(`Text & call reminders ${enabled ? "on" : "off"} for ${name}`);
    },
    onError: (err: Error, _v, ctx) => {
      if (ctx) queryClient.setQueryData(ctx.key, ctx.previous);
      toast.error(err.message);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["employees"] }),
  });

  const statusMutation = useMutation({
    mutationFn: async (emp: Employee) => {
      const action = emp.status === "ACTIVE" ? "deactivate" : "activate";
      const res = await fetch(`/api/employees/${emp.id}/${action}`, { method: "POST" });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(json?.message ?? json?.error ?? `Failed to ${action} employee`);
      }
    },
    onSuccess: async (_data, emp) => {
      const name = formatEmployeeName(emp.firstName, emp.lastName, emp.preferredName);
      toast.success(`${name} ${emp.status === "ACTIVE" ? "deactivated" : "activated"}`);
      // With a status filter on, the row leaves the list; don't strand the user on an empty page
      if (status && employees.length === 1 && page > 1) setPage(page - 1);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["employees"] }),
        queryClient.invalidateQueries({ queryKey: ["employees-count"] }),
        queryClient.invalidateQueries({ queryKey: ["employee", emp.id] }),
      ]);
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to update employee status");
    },
    onSettled: () => setStatusTarget(null),
  });

  const isDeactivating = statusTarget?.status === "ACTIVE";
  const statusTargetName = statusTarget
    ? formatEmployeeName(statusTarget.firstName, statusTarget.lastName, statusTarget.preferredName)
    : "";

  return (
    <div>
      <PageHeader
        title="Employees"
        description="Manage employee profiles and schedules"
        actions={
          <Button asChild>
            <Link href="/admin/employees/new">
              <Plus className="h-4 w-4 mr-2" />
              Add Employee
            </Link>
          </Button>
        }
      />

      {summary && summary.totalMissingSignedDocuments > 0 && (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span className="font-medium">{summary.totalMissingSignedDocuments}</span> signed document
          {summary.totalMissingSignedDocuments === 1 ? "" : "s"} missing across{" "}
          <span className="font-medium">{summary.employeesWithMissingSignedDocuments}</span>{" "}
          employee{summary.employeesWithMissingSignedDocuments === 1 ? "" : "s"}.
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-3 mb-6">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search by name or email..."
            className="pl-9"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </div>
        <Select
          value={departmentId || "all"}
          onValueChange={(v) => {
            setDepartmentId(v === "all" ? "" : v);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-full sm:w-48">
            <SelectValue placeholder="All Departments" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Departments</SelectItem>
            {departments?.map((d) => (
              <SelectItem key={d.id} value={d.id}>
                {d.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={status || "all"}
          onValueChange={(v) => {
            setStatus(v === "all" ? "" : v);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-full sm:w-36">
            <SelectValue placeholder="All Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Status</SelectItem>
            <SelectItem value="ACTIVE">Active</SelectItem>
            <SelectItem value="INACTIVE">Inactive</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {isLoading ? (
        <DataTable>
          <thead>
            <tr className="border-b bg-muted/50">
              {["ID", "Name", "Department", "Job Title", "Job starting date", "Schedule", "Missing Signed", "Reminders", "Status", "Actions"].map((h) => (
                <th key={h} className="px-4 py-3 text-left font-medium text-muted-foreground">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: 5 }).map((_, i) => (
              <TableRowSkeleton key={i} columns={10} />
            ))}
          </tbody>
        </DataTable>
      ) : isError ? (
        <EmptyState
          title="Could not load employees"
          description={error instanceof Error ? error.message : "Something went wrong. Try again."}
          action={
            <Button onClick={() => refetch()}>Retry</Button>
          }
        />
      ) : employees.length === 0 ? (
        <EmptyState
          title="No employees found"
          description={
            hasActiveFilters
              ? "No employees match your current search or filters."
              : "Add your first employee to get started."
          }
          action={
            hasActiveFilters ? (
              <Button
                variant="outline"
                onClick={() => {
                  setSearch("");
                  setDepartmentId("");
                  setStatus("");
                  setPage(1);
                }}
              >
                Clear filters
              </Button>
            ) : (
              <Button asChild>
                <Link href="/admin/employees/new">Add Employee</Link>
              </Button>
            )
          }
        />
      ) : (
        <>
          <DataTable>
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">ID</th>
                <th
                  className="px-4 py-3 text-left font-medium text-muted-foreground"
                  aria-sort={nameSort === "name_asc" ? "ascending" : "descending"}
                >
                  <button
                    type="button"
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    title={nameSort === "name_asc" ? "Sorted A–Z. Click for Z–A" : "Sorted Z–A. Click for A–Z"}
                    onClick={() => {
                      setNameSort(nameSort === "name_asc" ? "name_desc" : "name_asc");
                      setPage(1);
                    }}
                  >
                    Name
                    {nameSort === "name_asc" ? (
                      <ArrowDownAZ className="h-4 w-4" />
                    ) : (
                      <ArrowDownZA className="h-4 w-4" />
                    )}
                    <span className="text-xs">{nameSort === "name_asc" ? "A–Z" : "Z–A"}</span>
                  </button>
                </th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Department</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Job Title</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground whitespace-nowrap">
                  Job starting date
                </th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Schedule</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Missing Signed</th>
                <th
                  className="px-4 py-3 text-left font-medium text-muted-foreground whitespace-nowrap"
                  title="Text, then call, when they miss clock-in, clock-out or lunch"
                >
                  <span className="inline-flex items-center gap-1">
                    <BellRing className="size-3.5" /> Text &amp; call
                  </span>
                </th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Status</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Actions</th>
              </tr>
            </thead>
            <tbody>
              {employees.map((emp) => (
                <tr key={emp.id} className="border-b hover:bg-muted/30">
                  <td className="px-4 py-3">
                    <span className="font-mono text-xs font-medium text-muted-foreground">
                      {emp.employeeNumber ? String(emp.employeeNumber).padStart(6, "0") : "—"}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-medium">
                    <div className="flex flex-col gap-1">
                      <span>
                        {formatEmployeeName(emp.firstName, emp.lastName, emp.preferredName)}
                      </span>
                      {emp.identityDocumentExpiring && (
                        <span className="inline-flex w-fit items-center rounded-full bg-amber-100 text-amber-800 border border-amber-200 px-2 py-0.5 text-[10px] font-medium">
                          ⚠ Document expiring
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {emp.department?.name ?? "—"}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">{emp.jobTitle ?? "—"}</td>
                  <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">
                    {formatStartDate(emp.startDate)}
                  </td>
                  <td className="px-4 py-3">
                    <Badge variant="secondary">{emp.scheduleType.replace("_", " ")}</Badge>
                  </td>
                  <td className="px-4 py-3">
                    {emp.missingSignedDocuments > 0 ? (
                      <Badge variant="destructive">{emp.missingSignedDocuments} pending</Badge>
                    ) : (
                      <span className="text-sm text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {emp.hasPhone === false ? (
                      <span className="text-xs text-muted-foreground" title="Add a phone number to use reminders">
                        No phone
                      </span>
                    ) : (
                      <Switch
                        checked={!!emp.timeRemindersEnabled}
                        onCheckedChange={(enabled) => reminderMutation.mutate({ emp, enabled })}
                        disabled={!canChangeStatus || (reminderMutation.isPending && reminderMutation.variables?.emp.id === emp.id)}
                        aria-label={`Text and call reminders for ${formatEmployeeName(emp.firstName, emp.lastName, emp.preferredName)}`}
                      />
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {canChangeStatus && (
                        <Switch
                          checked={emp.status === "ACTIVE"}
                          onCheckedChange={() => setStatusTarget(emp)}
                          disabled={statusMutation.isPending}
                          aria-label={`${formatEmployeeName(emp.firstName, emp.lastName, emp.preferredName)} active`}
                        />
                      )}
                      <EmployeeClassificationBadge isNonExempt={emp.isNonExempt ?? true} />
                      <Badge variant={emp.status === "ACTIVE" ? "success" : "secondary"}>
                        {emp.status}
                      </Badge>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <Button variant="ghost" size="sm" asChild>
                      <Link href={`/admin/employees/${emp.id}`}>View</Link>
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>

          {pagination && pagination.totalPages > 1 && (
            <div className="flex items-center justify-between mt-4">
              <p className="text-sm text-muted-foreground">
                Page {pagination.page} of {pagination.totalPages} ({pagination.total} total)
              </p>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= pagination.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      <Dialog
        open={statusTarget !== null}
        onOpenChange={(open) => {
          if (!open && !statusMutation.isPending) setStatusTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {isDeactivating ? "Deactivate" : "Activate"} {statusTargetName}?
            </DialogTitle>
            <DialogDescription>
              {isDeactivating
                ? "They will no longer be able to sign in to the employee portal or use the clock-in kiosk, and offboarding will start. Their records are kept, and you can activate them again later."
                : "They will be able to sign in to the employee portal and use the clock-in kiosk again. Any offboarding in progress will be cancelled."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={statusMutation.isPending}
              onClick={() => setStatusTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant={isDeactivating ? "destructive" : "default"}
              disabled={statusMutation.isPending}
              onClick={() => statusTarget && statusMutation.mutate(statusTarget)}
            >
              {statusMutation.isPending ? "Saving..." : isDeactivating ? "Deactivate" : "Activate"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
