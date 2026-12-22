"use client";

import { useQuery } from "@tanstack/react-query";
import { formatDisplayDateTime } from "@/lib/dates";

type HistoryItem = {
  id: string;
  action: string;
  status: string | null;
  reason: string | null;
  createdAt: string;
  by: string;
};

function actionLabel(item: HistoryItem): string {
  if (item.action === "APPROVE_TIME_ENTRY") return "Approved";
  if (item.action === "MANUAL_TIME_ENTRY") return "Added by hand";
  if (item.status === "FLAGGED") return "Flagged";
  return "Edited";
}

export const historyQueryKey = (entryId: string) => ["time-entry-history", entryId];

/** The reasons given for each change to a time entry, newest first */
export function EditHistory({ entryId }: { entryId: string }) {
  const { data = [], isLoading } = useQuery<HistoryItem[]>({
    queryKey: historyQueryKey(entryId),
    queryFn: async () => {
      const res = await fetch(`/api/admin/time-entries/${entryId}/history`);
      const json = await res.json();
      return json.data ?? [];
    },
  });

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (data.length === 0) return <p className="text-sm text-muted-foreground">No changes yet.</p>;

  return (
    <ul className="max-h-48 space-y-2 overflow-y-auto">
      {data.map((item) => (
        <li key={item.id} className="rounded-md bg-muted/40 px-3 py-2 text-sm">
          <p className="text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{actionLabel(item)}</span> by {item.by} ·{" "}
            {formatDisplayDateTime(item.createdAt)}
          </p>
          {item.reason && <p className="mt-0.5 whitespace-pre-wrap">{item.reason}</p>}
        </li>
      ))}
    </ul>
  );
}
