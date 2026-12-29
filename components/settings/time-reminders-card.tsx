"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { MessageSquare, Phone } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { formatCompanyDate, formatCompanyTime } from "@/lib/time/company-time";

type Settings = { timeRemindersEnabled?: boolean; timeRemindersTestEmployeeId?: string | null };
type Person = { id: string; name: string; hasPhone: boolean };
type Reminder = {
  id: string;
  name: string;
  case: string | null;
  stage: string | null;
  message: string;
  failed: boolean;
  createdAt: string;
};

const CASE_LABEL: Record<string, string> = {
  clock_in: "Didn't clock in",
  clock_out: "Didn't clock out",
  lunch_start: "Lunch not started",
  lunch_end: "Not back from lunch",
};

/** Settings: texts and calls to people who miss clock-in, clock-out or lunch */
export function TimeRemindersCard({ settings }: { settings: Settings | undefined }) {
  const queryClient = useQueryClient();

  const { data } = useQuery<{ people: Person[]; recent: Reminder[] }>({
    queryKey: ["time-reminders-recent"],
    queryFn: async () => {
      const res = await fetch("/api/settings/time-reminders");
      const json = await res.json();
      return json.data ?? { people: [], recent: [] };
    },
    refetchInterval: 60_000,
  });
  const people = data?.people ?? [];
  const recent = data?.recent ?? [];

  const save = useMutation({
    mutationFn: async (patch: Settings) => {
      const res = await fetch("/api/settings/company", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.message ?? "Failed to save");
      return json.data;
    },
    onSuccess: () => {
      toast.success("Reminder settings saved");
      queryClient.invalidateQueries({ queryKey: ["company-settings"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const enabled = settings?.timeRemindersEnabled ?? false;
  const testId = settings?.timeRemindersTestEmployeeId ?? "";

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Clock reminders (text &amp; call)</CardTitle>
      </CardHeader>
      <CardContent className="max-w-2xl space-y-4">
        <p className="text-sm text-muted-foreground">
          5 minutes after a missed moment the employee gets a text; after 10 minutes, if it&apos;s still not done, a
          phone call. This happens when they haven&apos;t clocked in after their shift starts, are still clocked in after
          it ends, haven&apos;t started lunch at the planned time, or are on lunch past 30 minutes. Each one is sent at
          most once a day. Nobody on approved time off or a holiday is reminded.
        </p>

        <div className="flex items-center justify-between rounded-md border p-3">
          <div className="space-y-0.5">
            <Label htmlFor="time-reminders-toggle">Send clock reminders</Label>
            <p className="text-xs text-muted-foreground">Uses each employee&apos;s phone number on file.</p>
          </div>
          <Switch
            id="time-reminders-toggle"
            checked={enabled}
            disabled={save.isPending}
            onCheckedChange={(checked) => save.mutate({ timeRemindersEnabled: checked })}
          />
        </div>

        <div className="space-y-1 rounded-md border p-3">
          <Label htmlFor="time-reminders-test">Only send to (testing)</Label>
          <select
            id="time-reminders-test"
            className="h-9 w-full rounded-md border bg-background px-2 text-sm"
            value={testId}
            disabled={save.isPending}
            onChange={(e) => save.mutate({ timeRemindersTestEmployeeId: e.target.value || null })}
          >
            <option value="">Everyone</option>
            {people.map((p) => (
              <option key={p.id} value={p.id} disabled={!p.hasPhone}>
                {p.name}
                {p.hasPhone ? "" : " (no phone number)"}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted-foreground">
            Pick one person to try it out first. Set back to &quot;Everyone&quot; when you&apos;re happy.
          </p>
        </div>

        <div>
          <p className="mb-2 text-sm font-medium">Recently sent</p>
          {recent.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing sent yet.</p>
          ) : (
            <ul className="divide-y rounded-md border text-sm">
              {recent.map((r) => (
                <li key={r.id} className="flex items-start gap-3 px-3 py-2">
                  {r.stage === "call" ? (
                    <Phone className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  ) : (
                    <MessageSquare className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p>
                      <span className="font-medium">{r.name}</span> · {CASE_LABEL[r.case ?? ""] ?? r.case} ·{" "}
                      {r.stage === "call" ? "Call" : "Text"}
                      {r.failed && <span className="ml-1 font-medium text-red-600">· Failed</span>}
                    </p>
                    <p className="truncate text-xs text-muted-foreground" title={r.message}>
                      {r.message}
                    </p>
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {formatCompanyDate(new Date(r.createdAt)).slice(5)} {formatCompanyTime(new Date(r.createdAt))}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
