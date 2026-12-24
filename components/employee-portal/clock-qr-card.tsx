"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { Maximize2 } from "lucide-react";
import QRCode from "qrcode";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type QrData = {
  token: string;
  ttlSeconds: number;
  employeeNumber: string | null;
  clockStatus: { type: "CLOCKED_IN" | "ON_BREAK"; timestamp: string } | null;
};

const REFRESH_MS = 30_000;

/** QR image, or a placeholder while a fresh code is loading */
function QrImage({ src, className }: { src: string | null; className: string }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="Your clock-in QR code" className={className} />
  ) : (
    <div className={`${className} flex items-center justify-center rounded bg-muted text-xs text-muted-foreground`}>
      Getting your code…
    </div>
  );
}

/** Clock Station QR code. Changes every 30 seconds so screenshots can't be reused. */
export function ClockQrCard() {
  const [fullScreen, setFullScreen] = useState(false);
  const [qrImage, setQrImage] = useState<string | null>(null);

  const { data, error } = useQuery<QrData>({
    queryKey: ["employee-qr"],
    queryFn: async () => {
      const res = await fetch("/api/employee/qr", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.message ?? "Could not load your code");
      return json.data;
    },
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: "always",
    staleTime: 0,
  });

  const token = data?.token;
  const ttlSeconds = data?.ttlSeconds;
  useEffect(() => {
    if (!token || !ttlSeconds) return;
    let cancelled = false;
    QRCode.toDataURL(token, { width: 640, margin: 2, errorCorrectionLevel: "M" })
      .then((url) => !cancelled && setQrImage(url))
      .catch(() => !cancelled && setQrImage(null));
    // Offline or just woken from sleep: hide the code rather than show a dead one
    const expiry = setTimeout(() => setQrImage(null), ttlSeconds * 1000);
    return () => {
      cancelled = true;
      clearTimeout(expiry);
    };
  }, [token, ttlSeconds]);

  const clockStatus = data?.clockStatus;

  return (
    <div className="space-y-2">
      {clockStatus && (
        <div className="flex items-center gap-1.5 text-xs font-medium">
          <span className={`h-2 w-2 rounded-full ${clockStatus.type === "ON_BREAK" ? "bg-amber-500" : "bg-green-500"}`} />
          <span className={clockStatus.type === "ON_BREAK" ? "text-amber-700" : "text-green-700"}>
            {clockStatus.type === "ON_BREAK" ? "On break, clocked in" : "Clocked in"} since{" "}
            {format(new Date(clockStatus.timestamp), "h:mm a")}
          </span>
        </div>
      )}

      {data?.employeeNumber && (
        <p className="text-center font-mono text-[13px] font-bold tracking-widest text-slate-800">
          {data.employeeNumber.padStart(6, "0")}
        </p>
      )}

      {error && !qrImage ? (
        <p className="rounded bg-red-50 p-3 text-center text-xs text-red-700">{error.message}</p>
      ) : (
        <>
          <button
            type="button"
            onClick={() => setFullScreen(true)}
            aria-label="Show QR code full screen"
            className="mx-auto block w-full max-w-64 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <QrImage src={qrImage} className="aspect-square w-full" />
          </button>
          <Button size="sm" className="w-full" onClick={() => setFullScreen(true)}>
            <Maximize2 className="mr-1.5 h-4 w-4" />
            Show to clock in
          </Button>
          <p className="text-center text-[11px] text-muted-foreground">
            New code every 30 seconds. Screenshots won&apos;t work.
          </p>
        </>
      )}

      <Dialog open={fullScreen} onOpenChange={setFullScreen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Clock Station code</DialogTitle>
            <DialogDescription>
              Hold this up to the tablet. It will take a photo when you clock in or out.
            </DialogDescription>
          </DialogHeader>
          <QrImage src={qrImage} className="mx-auto aspect-square w-full max-w-sm" />
        </DialogContent>
      </Dialog>
    </div>
  );
}
