"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export type CameraStatus = "starting" | "ready" | "unavailable";

const SCANS_PER_SECOND = 8;
const PHOTO_WIDTH = 400;

/**
 * Keeps the tablet's front camera running for QR scanning and photos.
 *
 * The scanner draws into `hostRef`, which must stay mounted at a fixed size:
 * html5-qrcode measures it once at start. Show people `stream` through
 * <CameraPreview> instead, which can be any size.
 */
export function useKioskCamera(onCode: (text: string) => void) {
  const hostRef = useRef<HTMLDivElement>(null);
  const onCodeRef = useRef(onCode);
  const [status, setStatus] = useState<CameraStatus>("starting");
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    onCodeRef.current = onCode;
  });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    let stop: (() => Promise<void>) | undefined;

    // A container per run, so a restart never shares one with a scanner still shutting down
    const container = document.createElement("div");
    container.id = `kiosk-camera-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    host.appendChild(container);

    (async () => {
      setStatus("starting");
      try {
        const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import("html5-qrcode");
        if (cancelled) return;
        const scanner = new Html5Qrcode(container.id, {
          formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
          verbose: false,
        });
        await scanner.start(
          { facingMode: "user" },
          { fps: SCANS_PER_SECOND },
          (text) => onCodeRef.current(text),
          () => {} // called for every frame without a code
        );
        stop = () => scanner.stop();
        if (cancelled) {
          await stop();
          return;
        }
        const source = container.querySelector("video")?.srcObject;
        if (!(source instanceof MediaStream)) throw new Error("Camera gave no video");
        source.getVideoTracks()[0]?.addEventListener("ended", () => {
          if (!cancelled) setStatus("unavailable");
        });
        setStream(source);
        setStatus("ready");
      } catch (error) {
        if (cancelled) return;
        console.warn("[kiosk-camera]", error);
        setStatus("unavailable");
      }
    })();

    return () => {
      cancelled = true;
      setStream(null);
      Promise.resolve(stop?.())
        .catch(() => {})
        .finally(() => container.remove());
    };
  }, [attempt]);

  const restart = useCallback(() => setAttempt((n) => n + 1), []);

  // Tablets often cut the camera while asleep; turn it back on when they wake
  useEffect(() => {
    function onVisible() {
      if (document.visibilityState !== "visible" || !stream) return;
      if (stream.getVideoTracks().every((track) => track.readyState === "ended")) restart();
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [stream, restart]);

  /** Small JPEG of what the camera sees now, or undefined if it isn't running */
  const capture = useCallback((): string | undefined => {
    const video = hostRef.current?.querySelector("video");
    if (!video || !video.videoWidth || video.readyState < 2) return undefined;
    const canvas = document.createElement("canvas");
    canvas.width = PHOTO_WIDTH;
    canvas.height = Math.round((PHOTO_WIDTH * video.videoHeight) / video.videoWidth);
    const context = canvas.getContext("2d");
    if (!context) return undefined;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.7);
  }, []);

  return { hostRef, status, stream, restart, capture };
}

/** Mirrored live view, so people can line themselves up */
export function CameraPreview({ stream, className }: { stream: MediaStream | null; className?: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream;
  }, [stream]);

  return (
    <video ref={videoRef} autoPlay muted playsInline className={cn("-scale-x-100 bg-slate-800 object-cover", className)} />
  );
}
