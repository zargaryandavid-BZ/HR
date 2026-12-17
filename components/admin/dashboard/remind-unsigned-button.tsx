"use client";

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { BellRing } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type Preview = {
  cooldownDays: number;
  toRemind: { employeeId: string; name: string; outstanding: number; hasEmail: boolean; hasPhone: boolean }[];
  recentlyReminded: number;
};

/** Dashboard action: remind every employee with outstanding documents in one go */
export function RemindUnsignedButton() {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState(true);
  const [sms, setSms] = useState(false);

  const preview = useQuery({
    queryKey: ["unsigned-reminder-preview"],
    queryFn: async () => {
      const res = await fetch("/api/admin/documents/unsigned-reminders");
      const json = await res.json();
      if (!res.ok) throw new Error(json.message ?? "Failed to load");
      return json.data as Preview;
    },
    enabled: open,
  });

  const send = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/admin/documents/unsigned-reminders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channels: { email, sms } }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.message ?? "Failed to send reminders");
      return json as { message?: string; data: { failed: { name: string; reason: string }[] } };
    },
    onSuccess: (json) => {
      const failed = json.data.failed;
      if (failed.length) {
        toast.warning(json.message ?? "Some reminders failed", {
          description: failed.map((f) => `${f.name}: ${f.reason}`).join("\n"),
        });
      } else {
        toast.success(json.message ?? "Reminders sent");
      }
      setOpen(false);
    },
    onError: (error) => toast.error((error as Error).message),
  });

  const people = preview.data?.toRemind ?? [];
  const missingEmail = people.filter((p) => !p.hasEmail).length;
  const missingPhone = people.filter((p) => !p.hasPhone).length;

  return (
    <>
      <Button size="sm" variant="outline" className="h-7 gap-1.5 text-xs" onClick={() => setOpen(true)}>
        <BellRing className="h-3.5 w-3.5" />
        Remind all
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Remind employees to sign</DialogTitle>
            <DialogDescription>
              Each employee gets a portal notification saying how many documents are waiting.
            </DialogDescription>
          </DialogHeader>

          {preview.isLoading ? (
            <p className="text-sm text-muted-foreground">Checking who has documents outstanding…</p>
          ) : preview.isError ? (
            <p className="text-sm text-red-600">Couldn&apos;t load the list. Close and try again.</p>
          ) : (
            <div className="space-y-4">
              <div className="max-h-48 overflow-y-auto rounded-md border text-sm">
                {people.length === 0 ? (
                  <p className="p-3 text-muted-foreground">Nobody needs a reminder right now.</p>
                ) : (
                  people.map((p) => (
                    <div key={p.employeeId} className="flex justify-between border-b px-3 py-1.5 last:border-b-0">
                      <span>{p.name}</span>
                      <span className="text-muted-foreground">{p.outstanding} docs</span>
                    </div>
                  ))
                )}
              </div>
              {preview.data && preview.data.recentlyReminded > 0 ? (
                <p className="text-xs text-muted-foreground">
                  {preview.data.recentlyReminded} employee
                  {preview.data.recentlyReminded === 1 ? " was" : "s were"} reminded in the last{" "}
                  {preview.data.cooldownDays} days and will be skipped.
                </p>
              ) : null}
              <div className="space-y-2">
                <p className="text-sm font-medium">Also send by</p>
                <div className="flex items-center gap-2">
                  <Checkbox id="remind-email" checked={email} onCheckedChange={(v) => setEmail(v === true)} />
                  <Label htmlFor="remind-email" className="font-normal">
                    Email{missingEmail ? ` (${missingEmail} have no email)` : ""}
                  </Label>
                </div>
                <div className="flex items-center gap-2">
                  <Checkbox id="remind-sms" checked={sms} onCheckedChange={(v) => setSms(v === true)} />
                  <Label htmlFor="remind-sms" className="font-normal">
                    Text message{missingPhone ? ` (${missingPhone} have no phone)` : ""}
                  </Label>
                </div>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => send.mutate()} disabled={send.isPending || people.length === 0}>
              {send.isPending ? "Sending…" : `Send to ${people.length}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
