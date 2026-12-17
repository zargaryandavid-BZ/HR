"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Camera, CameraOff } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatDisplayDateTime } from "@/lib/dates";

export type KioskEventRow = {
  id: string;
  action: string;
  method: string;
  hasPhoto: boolean;
  needsReview: boolean;
  reviewedAt: string | null;
  createdAt: string;
};

const ACTION_LABEL: Record<string, string> = {
  CLOCK_IN: "Clock in",
  CLOCK_OUT: "Clock out",
  BREAK_START_REST: "Rest break started",
  BREAK_START_MEAL: "Lunch started",
  BREAK_END: "Break ended",
};

/** Opens the Clock Station photos for one time entry and lets a manager clear review flags */
export function ClockPhotosButton({ events, employeeName }: { events: KioskEventRow[]; employeeName: string }) {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();

  const reviewMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/admin/clock/events/${id}`, { method: "PATCH" });
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        throw new Error(json?.message ?? "Could not mark as reviewed");
      }
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin-time-entries"] }),
    onError: (err) => toast.error(err.message),
  });

  if (events.length === 0) return <span className="text-muted-foreground">—</span>;
  const toReview = events.filter((e) => e.needsReview && !e.reviewedAt).length;

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)} aria-label={`Clock photos for ${employeeName}`}>
        <Camera className="mr-1.5 h-4 w-4" />
        {events.length}
        {toReview > 0 && (
          <Badge variant="warning" className="ml-1.5">
            {toReview} to review
          </Badge>
        )}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85dvh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Clock photos: {employeeName}</DialogTitle>
            <DialogDescription>
              Taken by the Clock Station tablet. Employee ID clock-ins and missing or covered photos need a review.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            {events.map((event) => (
              <div key={event.id} className="overflow-hidden rounded-lg border">
                {event.hasPhoto ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={`/api/admin/clock/events/${event.id}`}
                    alt={`${employeeName}, ${ACTION_LABEL[event.action] ?? event.action}`}
                    className="aspect-[4/3] w-full bg-muted object-cover"
                  />
                ) : (
                  <div className="flex aspect-[4/3] flex-col items-center justify-center gap-2 bg-muted text-sm text-muted-foreground">
                    <CameraOff className="h-6 w-6" />
                    No photo
                  </div>
                )}
                <div className="space-y-2 p-3 text-sm">
                  <div>
                    <p className="font-medium">{ACTION_LABEL[event.action] ?? event.action}</p>
                    <p className="text-muted-foreground">{formatDisplayDateTime(event.createdAt)}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="secondary">{event.method === "QR_SCAN" ? "Phone QR" : "Employee ID"}</Badge>
                    {event.needsReview &&
                      (event.reviewedAt ? (
                        <Badge variant="success">Reviewed</Badge>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={reviewMutation.isPending}
                          onClick={() => reviewMutation.mutate(event.id)}
                        >
                          Mark reviewed
                        </Button>
                      ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
