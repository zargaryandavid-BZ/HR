"use client";

import { useRef, useState, useEffect, type ReactNode } from "react";
import { CameraOff, Check, Coffee, Delete, Keyboard, LogOut, Play, ScanLine, TriangleAlert, Utensils, VolumeX, type LucideIcon } from "lucide-react";
import { createPortal } from "react-dom";
import QRCode from "qrcode";
import { formatBreakTime } from "@/lib/breaks/schedule-helpers";
import { cn } from "@/lib/utils";
import { DayFacts, dayPlanFacts, daySummaryFacts, formatMinutes, lateLabel, type DayFact } from "./day-plan-summary";
import { CameraPreview, useKioskCamera } from "./use-kiosk-camera";
import { useKioskSound } from "./use-kiosk-sound";
import type { DayPlan, DaySummary } from "@/lib/time/day-plan-types";
import { formatElapsed } from "@/lib/time/hours-worked";

type EmployeeName = { firstName: string; lastName: string } | null;
type ClockAction = "CLOCK_OUT" | "BREAK_START_REST" | "BREAK_START_MEAL" | "BREAK_END";
/** Only arriving and leaving need a photo; breaks are one tap */
type PhotoAction = "CLOCK_IN" | "CLOCK_OUT";
type PhotoStep = { actionToken: string; action: PhotoAction; employee: EmployeeName; waitForPhone: boolean };

/** How the person said who they are */
type Identity = { qrToken: string } | { verifiedToken: string };

/** Steps of taking the photo: phone down, 3-2-1, done */
type Pose = { step: "lower" } | { step: "countdown"; left: number } | { step: "taken"; photo?: string };

type StationState =
  | { type: "idle" }
  | { type: "code"; employeeNumber: string; codeToken: string; maskedPhone: string; resent: boolean; problem: string | null }
  | ({ type: "posing" } & PhotoStep)
  | { type: "clocked_in"; employee: EmployeeName; timestamp: string; plan: DayPlan | null }
  | { type: "clocked_out"; employee: EmployeeName; hoursWorked: number; summary: DaySummary }
  | { type: "break_started"; breakType: "REST" | "MEAL"; employee: EmployeeName }
  | { type: "break_ended"; breakType: "REST" | "MEAL"; employee: EmployeeName }
  | {
      type: "choice";
      status: "IN_PROGRESS" | "ON_BREAK";
      breakType: "REST" | "MEAL" | null;
      employee: EmployeeName;
      elapsed: number;
      breakElapsed: number;
      plan: DayPlan | null;
      actionToken: string;
    }
  | {
      type: "confirming";
      action: ClockAction;
      label: string;
      employee: EmployeeName;
      actionToken: string;
    }
  | { type: "error"; message: string };

function empName(e: EmployeeName) {
  return e ? `${e.firstName} ${e.lastName}` : "Employee";
}

const ID_LENGTH = 6;
const CODE_LENGTH = 4;
const KEYPAD_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"];
const CHOICE_TIMEOUT = 30;   // seconds before auto-returning to idle
const DETAILS_TIMEOUT = 20;  // clocked in or out: time to read, or scan the account code
const CONFIRM_TIMEOUT = 15;  // seconds before confirm screen auto-cancels
const PHOTO_COUNTDOWN = 3;   // seconds shown before the photo
const SCANNED_MS = 1500;     // least time the "Code scanned" message stays up
const LOWER_MAX_MS = 5000;   // phone still up after this: count down anyway, photo goes to review
const PHOTO_SHOWN_MS = 1000; // the finished photo stays up this long
const PHONE_LOWERED_MS = 600; // no code seen for this long means the phone is down
const RESULT_MS = 3000;
const ERROR_MS = 5000;
const KEYPAD_IDLE_MS = 30_000; // unused keypad goes back to scanning
const CODE_IDLE_MS = 120_000;  // longer: a text message can take a while
const CODE_GONE_MS = 1500;   // a phone must leave the camera this long before it counts again

const ACTION_STYLE: Record<ClockAction, { icon: LucideIcon; className: string }> = {
  BREAK_START_REST: { icon: Coffee, className: "bg-amber-100 text-amber-900 active:bg-amber-200" },
  BREAK_START_MEAL: { icon: Utensils, className: "bg-sky-100 text-sky-900 active:bg-sky-200" },
  BREAK_END: { icon: Play, className: "bg-emerald-700 text-white active:bg-emerald-800" },
  CLOCK_OUT: { icon: LogOut, className: "bg-red-600 text-white active:bg-red-700" },
};

const RESULT_TONE = {
  green: { text: "text-emerald-900", icon: "bg-emerald-200" },
  blue: { text: "text-sky-900", icon: "bg-sky-200" },
  amber: { text: "text-amber-900", icon: "bg-amber-200" },
  red: { text: "text-red-900", icon: "bg-red-200" },
};

// Shared so the digit boxes and keypad buttons always match in height, corners and digit size
const KEY_SIZE = "flex h-[clamp(3.25rem,10dvh,6.5rem)] items-center justify-center rounded-2xl";
const DIGIT_TEXT = "text-3xl font-semibold text-slate-800";
const FOCUS = "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-500/50";

/** Shows who the tablet has identified in the green panel (#clock-station-person in page.tsx) */
function PersonInPanel({ name, subtitle }: { name: string; subtitle: string }) {
  const panel = document.getElementById("clock-station-person");
  if (!panel) return null;
  return createPortal(
    <div role="status">
      <p className="line-clamp-2 break-words text-3xl font-semibold lg:text-4xl">{name}</p>
      <p className="mt-1 text-lg text-white/90">{subtitle}</p>
    </div>,
    panel
  );
}

/** Full-size outcome message shown for a few seconds after each action */
function ResultCard({
  tone,
  icon: Icon,
  title,
  onClose,
  closeLabel = "Done",
  children,
}: {
  tone: keyof typeof RESULT_TONE;
  icon: LucideIcon;
  title: string;
  onClose: () => void;
  closeLabel?: string;
  children?: ReactNode;
}) {
  return (
    <div role="status" className={cn("text-center", RESULT_TONE[tone].text)}>
      <div className={cn("mx-auto mb-6 flex h-24 w-24 items-center justify-center rounded-full", RESULT_TONE[tone].icon)}>
        <Icon className="h-12 w-12" />
      </div>
      <p className="text-3xl font-semibold md:text-4xl">{title}</p>
      <div className="mt-3 space-y-1 text-xl">{children}</div>
      <button
        type="button"
        onClick={onClose}
        className={cn("mt-8 h-14 rounded-2xl border-2 border-slate-200 bg-white px-10 text-lg font-medium text-slate-700 active:bg-slate-100", FOCUS)}
      >
        {closeLabel}
      </button>
    </div>
  );
}

/** QR code that opens the employee portal on the phone that scans it */
function PortalQr() {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    QRCode.toDataURL(`${window.location.origin}/employee/dashboard`, { width: 240, margin: 1 })
      .then(setSrc)
      .catch(() => setSrc(null));
  }, []);

  if (!src) return null;
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="QR code for the employee portal" className="h-24 w-24 shrink-0" />
      <div className="text-left">
        <p className="text-lg font-semibold text-slate-800">Want to see your account?</p>
        <p className="text-base text-slate-600">Scan this code with your phone</p>
      </div>
    </>
  );
}

/** The one layout for everyone the tablet has identified: name, one big fact, the day's times, buttons */
function EmployeeScreen({
  name,
  subtitle,
  label,
  headline,
  headlineClassName = "text-[#0F6E56]",
  note,
  facts,
  secondsLeft,
  onClose,
  children,
}: {
  name: string;
  subtitle: string;
  label: string;
  headline: string;
  headlineClassName?: string;
  note?: string;
  facts: DayFact[];
  secondsLeft: number;
  onClose: () => void;
  children?: ReactNode;
}) {
  return (
    <>
      <PersonInPanel name={name} subtitle={subtitle} />
      <div className="space-y-6 md:space-y-8">
        <div role="status" className="text-center">
          <p className="text-lg font-medium text-slate-600">{label}</p>
          <p className={cn("mt-1 text-5xl font-semibold tabular-nums md:text-7xl", headlineClassName)}>{headline}</p>
          {note && <p className="mt-2 text-base tabular-nums text-slate-600">{note}</p>}
        </div>
        {facts.length > 0 && <DayFacts facts={facts} />}
        {children}
        <div className="flex items-center gap-4">
          <PortalQr />
          <button
            type="button"
            onClick={onClose}
            className={cn("ml-auto h-14 shrink-0 whitespace-nowrap rounded-2xl border-2 border-slate-200 bg-white px-5 text-lg font-medium tabular-nums text-slate-700 active:bg-slate-100", FOCUS)}
          >
            Close ({secondsLeft})
          </button>
        </div>
      </div>
    </>
  );
}

/** Checks that a manager has approved this tablet, then runs the Clock Station */
export function ClockStationClient() {
  const [approved, setApproved] = useState<boolean | null>(null);

  useEffect(() => {
    // A tablet link carries ?key=, which approves this tablet with nobody signing in
    const key = new URLSearchParams(window.location.search).get("key");
    fetch("/api/kiosk/device", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(key ? { key } : {}),
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`Status ${res.status}`))))
      .then((json) => setApproved(json.data.approved))
      // Offline or a server hiccup: carry on, clocking in reports its own errors
      .catch(() => setApproved(true));
  }, []);

  if (approved === null) return <p className="text-center text-xl text-slate-600">Getting ready…</p>;
  if (approved) return <ClockStation />;

  return (
    <div className={"mx-auto max-w-xl text-center text-slate-800"}>
      <p className="text-3xl font-semibold">Set up this tablet</p>
      <p className="mt-4 text-xl text-slate-600">
        Open the tablet link on this tablet. A manager copies it with the Tablet link button at the top of the
        admin pages. After that, the Clock Station works without anyone signed in.
      </p>
      <p className="mt-4 text-lg text-slate-500">Or a manager can sign in here one time.</p>
      <a
        href="/login?redirect=/clock-station"
        className={cn("mt-8 flex h-16 w-full items-center justify-center rounded-2xl bg-[#0F6E56] text-xl font-semibold text-white active:bg-emerald-900", FOCUS)}
      >
        Manager sign in
      </a>
    </div>
  );
}

function ClockStation() {
  const [state, setState] = useState<StationState>({ type: "idle" });
  const [inputValue, setInputValue] = useState("");
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [liveElapsed, setLiveElapsed] = useState(0);
  const [liveBreakElapsed, setLiveBreakElapsed] = useState(0);
  const [countdown, setCountdown] = useState(0);
  const submittingRef = useRef(false);
  const [keypadOpen, setKeypadOpen] = useState(false);
  // Last phone handled, so one still held up after clocking in doesn't scan again
  const lastScanRef = useRef({ person: "", seenAt: 0 });
  const codeSeenAtRef = useRef(0);
  const [pose, setPose] = useState<Pose>({ step: "lower" });
  // The photo for the clock-in or clock-out being sent
  const photoRef = useRef<{ photo?: string; phoneInPhoto?: boolean }>({});
  const camera = useKioskCamera(handleCode);
  const sound = useKioskSound();
  const inputLength = state.type === "code" ? CODE_LENGTH : ID_LENGTH;
  // Without a camera the keypad is the only way in
  const showKeypad = keypadOpen || camera.status === "unavailable";

  // ── Live shift/break timers ──────────────────────────────────────────
  useEffect(() => {
    if (state.type !== "choice") return;
    setLiveElapsed(state.elapsed);
    setLiveBreakElapsed(state.breakElapsed);
    const id = setInterval(() => {
      setLiveElapsed((e) => e + 1);
      if (state.status === "ON_BREAK") setLiveBreakElapsed((e) => e + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [state.type === "choice" ? state.elapsed : null, state.type === "choice" ? state.status : null]); // eslint-disable-line

  // ── Countdown timer (screens that close by themselves) ───────────────
  useEffect(() => {
    const limit = { choice: CHOICE_TIMEOUT, confirming: CONFIRM_TIMEOUT, clocked_in: DETAILS_TIMEOUT, clocked_out: DETAILS_TIMEOUT }[
      state.type as string
    ];
    if (!limit) return;
    setCountdown(limit);
    const id = setInterval(() => {
      setCountdown((c) => {
        if (c <= 1) {
          returnToIdle();
          return 0;
        }
        return c - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [state.type]); // eslint-disable-line

  // ── Auto-dismiss outcome cards ──────────────────────────────────────
  useEffect(() => {
    if (!["break_started", "break_ended", "error"].includes(state.type)) return;
    const showFor = state.type === "error" ? ERROR_MS : RESULT_MS;
    const id = setTimeout(returnToIdle, showFor);
    return () => clearTimeout(id);
  }, [state.type]); // eslint-disable-line

  // ── Photo: wait for the phone to go down, count 3-2-1, take it, submit ─
  useEffect(() => {
    if (state.type !== "posing") return;
    const { actionToken, action, waitForPhone } = state;
    const startedAt = Date.now();
    const phoneIsUp = () => Date.now() - codeSeenAtRef.current < PHONE_LOWERED_MS;
    let countingSince: number | null = null;
    let shown = 0;
    let submitTimer: ReturnType<typeof setTimeout> | undefined;

    const timer = setInterval(() => {
      const now = Date.now();
      if (countingSince === null) {
        const waited = now - startedAt;
        const ready = !waitForPhone || (waited >= SCANNED_MS && !phoneIsUp()) || waited >= LOWER_MAX_MS;
        if (!ready) return;
        countingSince = now;
      }

      const left = PHOTO_COUNTDOWN - Math.floor((now - countingSince) / 1000);
      if (left > 0) {
        if (left === shown) return;
        shown = left;
        setPose({ step: "countdown", left });
        sound.play("tick");
        return;
      }

      clearInterval(timer);
      const photo = camera.capture();
      photoRef.current = { photo, phoneInPhoto: phoneIsUp() };
      setPose({ step: "taken", photo });
      if (photo) sound.play("photo");
      submitTimer = setTimeout(() => doAction(actionToken, action), PHOTO_SHOWN_MS);
    }, 100);

    return () => {
      clearInterval(timer);
      clearTimeout(submitTimer);
    };
  }, [state.type]); // eslint-disable-line

  // ── Forgotten keypad returns to scanning ─────────────────────────────
  useEffect(() => {
    if (state.type !== "code" && !(keypadOpen && state.type === "idle")) return;
    const id = setTimeout(returnToIdle, state.type === "code" ? CODE_IDLE_MS : KEYPAD_IDLE_MS);
    return () => clearTimeout(id);
  }, [keypadOpen, inputValue, state]);

  // ── Auto-submit when 6th digit entered ───────────────────────────────
  useEffect(() => {
    if ((state.type === "idle" || state.type === "code") && inputValue.length === inputLength) {
      const id = setTimeout(() => handleSubmit(), 150);
      return () => clearTimeout(id);
    }
  }, [inputValue]); // eslint-disable-line

  function returnToIdle() {
    setState({ type: "idle" });
    setInputValue("");
    setCountdown(0);
    setKeypadOpen(false);
    photoRef.current = {};
  }

  /** Called for every camera frame that contains a QR code */
  function handleCode(text: string) {
    codeSeenAtRef.current = Date.now();
    // Our codes are BZq.<employeeId>.<expiry>.<signature>; the employee part outlives each refresh
    const person = text.split(".")[1] ?? text;
    const last = lastScanRef.current;
    const stillHeldUp = person === last.person && Date.now() - last.seenAt < CODE_GONE_MS;
    if (stillHeldUp) last.seenAt = Date.now();
    // The next person doesn't have to wait for someone else's details to close
    const free = state.type === "idle" || ((state.type === "clocked_in" || state.type === "clocked_out") && person !== last.person);
    if (stillHeldUp || !free || submittingRef.current) return;
    lastScanRef.current = { person, seenAt: Date.now() };
    sound.play("scan");
    returnToIdle();
    identify({ qrToken: text });
  }

  /** Take the photo, then send the clock-in or clock-out. Without a camera, send it straight away. */
  function clockWithPhoto(step: PhotoStep) {
    photoRef.current = {};
    if (camera.status !== "ready") {
      doAction(step.actionToken, step.action);
      return;
    }
    setPose(step.waitForPhone ? { step: "lower" } : { step: "countdown", left: PHOTO_COUNTDOWN });
    setState({ type: "posing", ...step });
  }

  function handleKeypad(key: string) {
    setKeypadOpen(true);
    if (key === "C") { setInputValue(""); return; }
    if (key === "⌫") { setInputValue((v) => v.slice(0, -1)); return; }
    // "Wrong code" was about the last try, not the one being typed
    if (state.type === "code" && state.problem) setState({ ...state, problem: null });
    setInputValue((v) => (v.length < inputLength ? v + key : v));
  }

  // Physical keyboard support
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((state.type !== "idle" && state.type !== "code") || loading) return;
      if (e.key >= "0" && e.key <= "9") handleKeypad(e.key);
      else if (e.key === "Backspace") handleKeypad("⌫");
      else if (e.key === "Escape") handleKeypad("C");
      else if (e.key === "Enter" && inputValue.length === inputLength) handleSubmit();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state, inputValue, loading]); // eslint-disable-line

  function handleSubmit() {
    if (inputValue.length !== inputLength) return;
    if (state.type === "code") verifyCode(state, inputValue);
    else sendCode(inputValue);
  }

  /** Calls the text-code endpoint; returns its data, or the message to show */
  async function postCode(body: object): Promise<{ data: Record<string, string> } | { problem: string } | null> {
    if (submittingRef.current) return null;
    submittingRef.current = true;
    setLoading(true);
    try {
      const res = await fetch("/api/kiosk/code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      return res.ok ? { data: json.data } : { problem: json.message ?? "Please try again." };
    } catch {
      return { problem: "Network error. Please try again." };
    } finally {
      submittingRef.current = false;
      setLoading(false);
      setInputValue("");
    }
  }

  /** The ID alone proves nothing, so text a code to its owner */
  async function sendCode(employeeNumber: string, resendFrom?: Extract<StationState, { type: "code" }>) {
    setResending(!!resendFrom);
    const result = await postCode({ employeeNumber });
    setResending(false);
    if (!result) return;
    if ("problem" in result) {
      // A refused resend leaves the earlier code working, so stay on this screen
      setState(resendFrom ? { ...resendFrom, problem: result.problem } : { type: "error", message: result.problem });
      return;
    }
    const { codeToken, maskedPhone } = result.data;
    setState({ type: "code", employeeNumber, codeToken, maskedPhone, resent: !!resendFrom, problem: null });
  }

  async function verifyCode(current: Extract<StationState, { type: "code" }>, code: string) {
    const result = await postCode({ codeToken: current.codeToken, code });
    if (!result) return;
    if ("problem" in result) {
      setState({ ...current, problem: result.problem });
      return;
    }
    identify({ verifiedToken: result.data.verifiedToken });
  }

  /** First step: who is it? Leads to the clock-in photo, or the choices for an open shift */
  async function identify(who: Identity) {
    // Ref guard: Enter and the auto-submit timer can both fire before `loading` re-renders
    if (submittingRef.current) return;
    submittingRef.current = true;
    setLoading(true);

    try {
      const res = await fetch("/api/kiosk/clock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...who, photoLater: true }),
      });
      const json = await res.json();
      setLoading(false);
      if (!res.ok) { setState({ type: "error", message: json.message ?? "Employee not found" }); return; }
      const data = json.data;
      if (data.action === "READY_TO_CLOCK_IN") {
        // The phone is probably still up after a scan: wait for it to come down before the photo
        clockWithPhoto({ actionToken: data.actionToken, action: "CLOCK_IN", employee: data.employee, waitForPhone: "qrToken" in who });
      } else if (data.action === "CLOCKED_IN") {
        setState({ type: "clocked_in", employee: data.employee, timestamp: new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }), plan: data.plan ?? null });
      } else if (data.action === "NEEDS_CHOICE") {
        setState({
          type: "choice",
          status: data.status,
          breakType: data.breakType ?? null,
          employee: data.employee,
          elapsed: data.elapsed,
          breakElapsed: data.breakElapsed ?? 0,
          plan: data.plan ?? null,
          actionToken: data.actionToken,
        });
      }
    } catch {
      setLoading(false);
      setState({ type: "error", message: "Network error. Please try again." });
    } finally {
      submittingRef.current = false;
    }
  }

  // First tap → go to confirming state
  function requestAction(
    actionToken: string,
    employee: EmployeeName,
    action: ClockAction,
    label: string
  ) {
    setState({ type: "confirming", action, label, employee, actionToken });
  }

  // Second tap → actually execute
  async function doAction(actionToken: string, action: ClockAction | PhotoAction) {
    setLoading(true);
    try {
      const res = await fetch("/api/kiosk/clock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actionToken, action, ...(action === "CLOCK_IN" || action === "CLOCK_OUT" ? photoRef.current : {}) }),
      });
      const json = await res.json();
      setLoading(false);
      if (!res.ok) { setState({ type: "error", message: json.message ?? "Action failed" }); return; }
      const data = json.data;
      if (data.action === "CLOCKED_IN") setState({ type: "clocked_in", employee: data.employee, timestamp: new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }), plan: data.plan ?? null });
      else if (data.action === "CLOCKED_OUT") setState({ type: "clocked_out", employee: data.employee, hoursWorked: data.hoursWorked, summary: data.summary });
      else if (data.action === "BREAK_STARTED") setState({ type: "break_started", breakType: data.breakType, employee: data.employee });
      else if (data.action === "BREAK_ENDED") setState({ type: "break_ended", breakType: data.breakType, employee: data.employee });
    } catch {
      setLoading(false);
      setState({ type: "error", message: "Network error." });
    }
  }

  const showsCamera = state.type === "posing" || (state.type === "idle" && !showKeypad);

  return (
    <>
      {/* Scanner works here at a fixed size; people see <CameraPreview> */}
      <div ref={camera.hostRef} aria-hidden className="pointer-events-none fixed left-0 top-0 -z-10 w-[640px] opacity-0" />
      {/* The camera picture uses all the room there is; everything else stays compact */}
      <div className={cn("mx-auto w-full", !showsCamera && "max-w-xl")}>{renderScreen()}</div>
    </>
  );

  function renderScreen() {
  // ── CONFIRMING screen ────────────────────────────────────────────────
  if (state.type === "confirming") {
    const { icon: Icon, className } = ACTION_STYLE[state.action];
    return (
      <div>
        <PersonInPanel name={empName(state.employee)} subtitle="Confirm your selection" />
        <div className="pb-10 text-center">
          <div className={cn("mx-auto mb-6 flex h-24 w-24 items-center justify-center rounded-full", className)}>
            <Icon className="h-12 w-12" />
          </div>
          <p className="text-3xl font-semibold text-slate-800">{state.label}?</p>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <button
            type="button"
            onClick={returnToIdle}
            disabled={loading}
            className={cn("h-20 rounded-2xl border-2 border-slate-200 bg-white text-xl font-medium text-slate-700 active:bg-slate-100 disabled:opacity-60", FOCUS)}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() =>
              state.action === "CLOCK_OUT"
                ? clockWithPhoto({ actionToken: state.actionToken, action: "CLOCK_OUT", employee: state.employee, waitForPhone: false })
                : doAction(state.actionToken, state.action)
            }
            disabled={loading}
            className={cn("h-20 rounded-2xl text-xl font-semibold disabled:opacity-60", className, FOCUS)}
          >
            {loading ? "Saving…" : "Confirm"}
          </button>
        </div>
        <p className="py-5 text-center text-base text-slate-500">Cancels in {countdown}s</p>
      </div>
    );
  }

  // ── CHOICE screen ────────────────────────────────────────────────────
  if (state.type === "choice") {
    const isOnBreak = state.status === "ON_BREAK";
    const isLunch = state.breakType === "MEAL";
    const { actionToken, employee, plan } = state;
    const actions: { action: ClockAction; label: string; confirmLabel: string }[] = isOnBreak
      ? [
          { action: "BREAK_END", label: isLunch ? "End Lunch" : "End Break", confirmLabel: isLunch ? "End Lunch" : "End Break" },
          { action: "CLOCK_OUT", label: "Clock Out", confirmLabel: "Clock Out" },
        ]
      : [
          { action: "BREAK_START_REST", label: "Rest Break", confirmLabel: "Start Rest Break" },
          { action: "BREAK_START_MEAL", label: "Lunch", confirmLabel: "Start Lunch Break" },
          { action: "CLOCK_OUT", label: "Clock Out", confirmLabel: "Clock Out" },
        ];

    return (
      <EmployeeScreen
        name={empName(employee)}
        subtitle={[
          isOnBreak ? (isLunch ? "On lunch break" : "On rest break") : "Clocked in",
          plan && plan.minutesLate !== null && lateLabel(plan.minutesLate),
        ].filter(Boolean).join(" · ")}
        label={isOnBreak ? (isLunch ? "Lunch break time" : "Rest break time") : "Time worked"}
        headline={formatElapsed(isOnBreak ? liveBreakElapsed : liveElapsed)}
        headlineClassName={isOnBreak ? (isLunch ? "text-sky-700" : "text-amber-700") : undefined}
        note={isOnBreak ? `Total shift: ${formatElapsed(liveElapsed)}` : undefined}
        facts={plan ? dayPlanFacts(plan) : []}
        secondsLeft={countdown || CHOICE_TIMEOUT}
        onClose={returnToIdle}
      >
        {/* First tap asks for confirmation */}
        <div className={cn("grid gap-3 md:gap-4", isOnBreak ? "grid-cols-2" : "grid-cols-3")}>
          {actions.map(({ action, label, confirmLabel }) => {
            const { icon: Icon, className } = ACTION_STYLE[action];
            return (
              <button
                key={action}
                type="button"
                disabled={loading}
                onClick={() => requestAction(actionToken, employee, action, confirmLabel)}
                className={cn("flex h-28 flex-col items-center justify-center gap-2 rounded-2xl text-lg font-semibold md:h-32 md:text-xl", className, FOCUS)}
              >
                <Icon className="h-9 w-9" />
                {label}
              </button>
            );
          })}
        </div>

      </EmployeeScreen>
    );
  }

  // ── Outcome cards ────────────────────────────────────────────────────
  if (state.type === "clocked_in") {
    const late = state.plan?.minutesLate ?? null;
    return (
      <EmployeeScreen
        name={empName(state.employee)}
        subtitle={late === null ? "You're clocked in" : `Clocked in at ${state.timestamp}`}
        label={late === null ? "Clocked in at" : `Your shift starts at ${formatBreakTime(state.plan!.shiftStart!)}`}
        headline={late === null ? state.timestamp : lateLabel(late)}
        headlineClassName={late !== null && late > 0 ? "text-amber-700" : undefined}
        facts={state.plan ? dayPlanFacts(state.plan) : []}
        secondsLeft={countdown || DETAILS_TIMEOUT}
        onClose={returnToIdle}
      />
    );
  }

  if (state.type === "clocked_out") {
    return (
      <EmployeeScreen
        name={empName(state.employee)}
        subtitle="Clocked out. See you next time!"
        label="Time worked"
        headline={formatMinutes(Math.round(state.hoursWorked * 60)) || "0 min"}
        facts={daySummaryFacts(state.summary)}
        secondsLeft={countdown || DETAILS_TIMEOUT}
        onClose={returnToIdle}
      />
    );
  }

  if (state.type === "break_started") {
    const isLunch = state.breakType === "MEAL";
    return (
      <ResultCard
        tone={isLunch ? "blue" : "amber"}
        icon={isLunch ? Utensils : Coffee}
        title={isLunch ? "Lunch Started" : "Break Started"}
        onClose={returnToIdle}
      >
        <p className="font-medium">{empName(state.employee)}</p>
      </ResultCard>
    );
  }

  if (state.type === "break_ended") {
    return (
      <ResultCard
        tone="green"
        icon={Play}
        title={state.breakType === "MEAL" ? "Lunch Ended" : "Break Ended"}
        onClose={returnToIdle}
      >
        <p className="font-medium">{empName(state.employee)}</p>
        <p className="text-lg opacity-80">Back to work</p>
      </ResultCard>
    );
  }

  if (state.type === "error") {
    return (
      <ResultCard tone="red" icon={TriangleAlert} title="Something went wrong" closeLabel="Try again" onClose={returnToIdle}>
        <p>{state.message}</p>
      </ResultCard>
    );
  }

  // ── Photo steps ──────────────────────────────────────────────────────
  if (state.type === "posing") {
    const { title, hint } = {
      lower: { title: "Code scanned. Put your phone down", hint: state.action === "CLOCK_OUT" ? "We'll take your clock-out photo next" : "We'll take your clock-in photo next" },
      countdown: { title: "Look at the camera", hint: "Taking your photo. Keep your face in the picture" },
      taken: { title: "Photo taken", hint: "Saving…" },
    }[pose.step];
    const blinking = pose.step === "countdown";
    return (
      <div className="flex w-full flex-col items-center text-center">
        <div
          role="status"
          className={cn(
            "w-full rounded-2xl bg-[#0F6E56] px-6 py-4 text-white",
            blinking && "animate-attention motion-reduce:animate-none motion-reduce:bg-yellow-400 motion-reduce:text-slate-900"
          )}
        >
          <p className="text-2xl font-semibold md:text-3xl">{title}</p>
          <p className="mt-1 text-lg">{hint}</p>
        </div>
        <div
          className={cn(
            "relative my-4 aspect-[4/3] max-h-[calc(100dvh-27rem)] w-full overflow-hidden rounded-3xl border-8 border-emerald-500 bg-slate-800 md:landscape:max-h-[calc(100dvh-17rem)]",
            blinking && "animate-attention-border motion-reduce:animate-none motion-reduce:border-yellow-400"
          )}
        >
          {pose.step === "taken" && pose.photo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={pose.photo} alt="Your photo" className="h-full w-full -scale-x-100 object-cover" />
          ) : (
            <CameraPreview stream={camera.stream} className="h-full w-full" />
          )}
          {pose.step !== "countdown" ? (
            <div className="absolute bottom-4 left-1/2 flex h-24 w-24 -translate-x-1/2 items-center justify-center rounded-full bg-emerald-600 text-white">
              <Check className="h-14 w-14" />
            </div>
          ) : (
            <div className="absolute bottom-4 left-1/2 flex h-28 w-28 -translate-x-1/2 items-center justify-center rounded-full bg-black/65 text-7xl font-bold tabular-nums text-white">
              {pose.left}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={returnToIdle}
          disabled={pose.step === "taken"}
          className={cn("h-16 rounded-2xl border-2 border-slate-200 bg-white px-12 text-lg font-medium text-slate-700 active:bg-slate-200 disabled:invisible", FOCUS)}
        >
          Cancel
        </button>
      </div>
    );
  }

  // ── Phone scan (default) ─────────────────────────────────────────────
  if (!showKeypad && state.type !== "code") {
    return (
      <div className="flex w-full flex-col items-center text-center">
        <p className="text-2xl font-semibold text-slate-800 md:text-3xl">Scan your phone</p>
        <p className="mt-2 text-lg text-slate-600">Hold up the code from your employee portal</p>
        <div className="relative my-4 aspect-[4/3] max-h-[calc(100dvh-27rem)] w-full md:landscape:max-h-[calc(100dvh-17rem)] overflow-hidden rounded-3xl border-4 border-slate-300 bg-slate-800">
          <CameraPreview stream={camera.stream} className="h-full w-full" />
          {camera.status === "starting" && (
            <p className="absolute inset-0 flex items-center justify-center text-lg text-white">Starting camera…</p>
          )}
          {/* Any tap turns sound on; this only tells people to */}
          {sound.muted && (
            <button
              type="button"
              className={cn("absolute right-3 top-3 flex h-12 items-center gap-2 rounded-xl bg-black/65 px-4 text-base font-medium text-white", FOCUS)}
            >
              <VolumeX className="h-5 w-5" />
              Tap to turn on sound
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => setKeypadOpen(true)}
          className={cn("flex h-16 items-center gap-3 rounded-2xl border-2 border-slate-200 bg-white px-8 text-lg font-medium text-slate-700 active:bg-slate-200", FOCUS)}
        >
          <Keyboard className="h-6 w-6" />
          Use employee ID instead
        </button>
      </div>
    );
  }

  // ── ID entry + keypad (submits by itself on the last digit) ──────────
  const codeState = state.type === "code" ? state : null;
  // Busy from the last digit on, so the text never describes the step before or after
  const busy = loading || inputValue.length === inputLength;
  const message = codeState
    ? resending
      ? { title: "Sending a new code…", hint: "Please wait" }
      : busy
        ? { title: "Checking your code…", hint: "Please wait" }
        : {
            title: "Enter the code we texted you",
            hint: codeState.problem ?? `${codeState.resent ? "New code texted" : "Texted"} to ${codeState.maskedPhone}`,
          }
    : busy
      ? { title: "Checking your ID…", hint: "Please wait" }
      : { title: "Enter your employee ID", hint: "We'll text a code to your phone" };
  return (
    <div className="w-full">
      {camera.status === "unavailable" && !codeState && (
        <div className="mb-4 flex items-center gap-3 rounded-2xl bg-amber-100 px-5 py-3 text-amber-900">
          <CameraOff className="h-6 w-6 shrink-0" />
          <p className="flex-1 text-base">Camera is off, so phone codes can&apos;t be scanned.</p>
          <button type="button" onClick={camera.restart} className={cn("h-12 shrink-0 rounded-xl bg-white/70 px-4 font-medium active:bg-white", FOCUS)}>
            Turn on
          </button>
        </div>
      )}
      <p role="status" className="text-center text-xl font-medium text-slate-700 md:text-2xl">
        {message.title}
      </p>
      <p className={cn("mt-1 text-center text-lg", codeState?.problem && !busy ? "font-medium text-red-700" : "text-slate-600")}>
        {message.hint}
      </p>
      <div
        role="status"
        aria-label={`${inputValue.length} of ${inputLength} digits entered`}
        className={cn("my-4 grid gap-3 md:my-6 md:gap-4", codeState ? "grid-cols-4" : "grid-cols-6")}
      >
        {Array.from({ length: inputLength }).map((_, i) => (
          <div
            key={i}
            className={cn(
              KEY_SIZE,
              DIGIT_TEXT,
              "border-2 bg-white",
              i === inputValue.length ? "border-[#0F6E56]" : "border-slate-200",
              loading && "opacity-60"
            )}
          >
            {inputValue[i] ?? ""}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-3 gap-3 md:gap-4">
        {KEYPAD_KEYS.map((key) => {
          const isClear = key === "C";
          const isBack = key === "⌫";
          return (
            <button
              key={key}
              type="button"
              onClick={() => handleKeypad(key)}
              disabled={loading}
              aria-label={isClear ? "Clear" : isBack ? "Delete last digit" : key}
              className={cn(
                KEY_SIZE,
                "border shadow-sm transition-colors disabled:opacity-60",
                isClear
                  ? "border-red-200 bg-red-50 text-xl font-medium text-red-700 active:bg-red-200"
                  : isBack
                    ? "border-slate-200 bg-slate-100 text-slate-700 active:bg-slate-300"
                    : cn("border-slate-200 bg-white active:bg-slate-200", DIGIT_TEXT),
                FOCUS
              )}
            >
              {isClear ? "Clear" : isBack ? <Delete className="h-8 w-8" /> : key}
            </button>
          );
        })}
      </div>

      {codeState && (
        <div className="mt-3 grid grid-cols-2 gap-3 md:mt-4 md:gap-4">
          <button
            type="button"
            onClick={returnToIdle}
            disabled={loading}
            className={cn("h-14 rounded-2xl border-2 border-slate-200 bg-white text-lg font-medium text-slate-700 active:bg-slate-200 disabled:opacity-60 md:h-16", FOCUS)}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => sendCode(codeState.employeeNumber, codeState)}
            disabled={loading}
            className={cn("h-14 rounded-2xl bg-[#0F6E56] text-lg font-semibold text-white active:bg-emerald-900 disabled:opacity-60 md:h-16", FOCUS)}
          >
            Send a new code
          </button>
        </div>
      )}

      {camera.status !== "unavailable" && !codeState && (
        <button
          type="button"
          onClick={returnToIdle}
          disabled={loading}
          className={cn("mt-3 flex h-14 w-full items-center justify-center gap-3 rounded-2xl bg-[#0F6E56] text-xl font-semibold text-white active:bg-emerald-900 disabled:opacity-60 md:mt-4 md:h-16", FOCUS)}
        >
          <ScanLine className="h-6 w-6" />
          Scan phone instead
        </button>
      )}
    </div>
  );
  }
}
