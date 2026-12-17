"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Tone = { frequency: number; at: number; seconds: number };

const SOUNDS = {
  /** QR code read */
  scan: [{ frequency: 1200, at: 0, seconds: 0.18 }],
  /** One per countdown number */
  tick: [{ frequency: 660, at: 0, seconds: 0.08 }],
  /** Photo taken */
  photo: [
    { frequency: 880, at: 0, seconds: 0.1 },
    { frequency: 1320, at: 0.12, seconds: 0.2 },
  ],
} satisfies Record<string, Tone[]>;

const VOLUME = 0.5;

/**
 * Short beeps for the Clock Station. Browsers keep a page silent until someone
 * touches it, so `muted` stays true until the first tap or key press.
 */
export function useKioskSound() {
  const contextRef = useRef<AudioContext | null>(null);
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    const context = new AudioContext();
    contextRef.current = context;
    const update = () => setMuted(context.state !== "running");
    // Also brings sound back if the tablet paused it while asleep
    const unlock = () => {
      if (context.state !== "running") context.resume().catch(() => {});
    };
    update();
    context.addEventListener("statechange", update);
    window.addEventListener("pointerup", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      context.removeEventListener("statechange", update);
      window.removeEventListener("pointerup", unlock);
      window.removeEventListener("keydown", unlock);
      contextRef.current = null;
      context.close().catch(() => {});
    };
  }, []);

  const play = useCallback((name: keyof typeof SOUNDS) => {
    const context = contextRef.current;
    if (context?.state !== "running") return;
    for (const { frequency, at, seconds } of SOUNDS[name]) {
      const start = context.currentTime + at;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(VOLUME, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + seconds); // fade out, so it doesn't click
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + seconds);
    }
  }, []);

  return { play, muted };
}
