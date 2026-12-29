import { prisma } from "@/lib/prisma";
import { sendSms, makeCall } from "@/lib/twilio";
import { DAY_PLAN_SELECT, getDayPlan } from "@/lib/time/day-plan";
import {
  companyMinutesOfDay,
  endOfCompanyDay,
  formatCompanyDate,
  formatCompanyTime,
  startOfCompanyDay,
} from "@/lib/time/company-time";
import { formatBreakTime } from "@/lib/breaks/schedule-helpers";

/** Text this many minutes after the moment something should have happened */
export const REMINDER_TEXT_AFTER_MIN = 5;
/** Call this many minutes after, if it still hasn't happened */
export const REMINDER_CALL_AFTER_MIN = 10;
/** Give up after this long, so a cron outage never causes calls hours late */
const REMINDER_WINDOW_MIN = 60;

export const TIME_REMINDER_EVENT = "TIME_REMINDER";

type Case = "clock_in" | "clock_out" | "lunch_start" | "lunch_end";

type Due = {
  employeeId: string;
  phone: string;
  key: string; // unique per person, day, case and stage
  stage: "text" | "call";
  case: Case;
  text: string;
  speech: string;
};

const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};
const pretty = (hhmm: string) => formatBreakTime(hhmm);

/** Which stage (if any) is due `now` for something that should have happened at minute `at` */
function stageDue(at: number, nowMin: number): "text" | "call" | null {
  const late = nowMin - at;
  if (late < REMINDER_TEXT_AFTER_MIN || late > REMINDER_WINDOW_MIN) return null;
  return late >= REMINDER_CALL_AFTER_MIN ? "call" : "text";
}

/** Approved leave or a holiday today: nobody should be reminded */
async function peopleOffToday(today: string, employeeIds: string[]): Promise<{ off: Set<string>; holiday: boolean }> {
  const dayStart = new Date(`${today}T00:00:00Z`);
  const dayEnd = new Date(dayStart.getTime() + 86_399_999);
  const [leave, holidays] = await Promise.all([
    prisma.leaveRequest.findMany({
      where: {
        status: "APPROVED",
        employeeId: { in: employeeIds },
        startDate: { lte: dayEnd },
        endDate: { gte: dayStart },
      },
      select: { employeeId: true },
    }),
    prisma.holiday.findMany({
      where: { OR: [{ date: { gte: dayStart, lte: dayEnd } }, { isRecurringAnnually: true }] },
      select: { date: true, isCompanyWide: true, employeeId: true, isRecurringAnnually: true },
    }),
  ]);
  const off = new Set(leave.map((l) => l.employeeId));
  let holiday = false;
  const md = today.slice(5);
  for (const h of holidays) {
    const hit = h.isRecurringAnnually ? h.date.toISOString().slice(5, 10) === md : true;
    if (!hit) continue;
    if (h.isCompanyWide) holiday = true;
    else if (h.employeeId) off.add(h.employeeId);
  }
  return { off, holiday };
}

/** Work out who needs a text or a call right now (no sending) */
export async function findDueReminders(
  now = new Date(),
  /** For dry runs; normally read from Company Settings */
  override?: { timeRemindersEnabled: boolean; timeRemindersTestEmployeeId: string | null }
): Promise<Due[]> {
  const settings = override ?? (await prisma.companySettings.findUnique({ where: { id: "default" } }));
  if (!settings?.timeRemindersEnabled) return [];

  const today = formatCompanyDate(now);
  const nowMin = companyMinutesOfDay(now);
  const dayStart = startOfCompanyDay(now);
  const dayEnd = endOfCompanyDay(now);

  const employees = await prisma.employee.findMany({
    where: {
      status: "ACTIVE",
      phone: { not: null },
      ...(settings.timeRemindersTestEmployeeId ? { id: settings.timeRemindersTestEmployeeId } : {}),
    },
    select: {
      id: true,
      firstName: true,
      preferredName: true,
      phone: true,
      ...DAY_PLAN_SELECT,
      timeEntries: {
        where: { clockIn: { gte: dayStart, lte: dayEnd } },
        orderBy: { clockIn: "asc" },
        select: { clockIn: true, clockOut: true, status: true, breaks: { select: { id: true, breakType: true, startedAt: true, endedAt: true } } },
      },
    },
  });
  if (employees.length === 0) return [];

  const { off, holiday } = await peopleOffToday(today, employees.map((e) => e.id));
  if (holiday) return [];

  const due: Due[] = [];
  for (const emp of employees) {
    if (off.has(emp.id) || !emp.phone) continue;
    const name = emp.preferredName || emp.firstName;
    const schedule = getDayPlan(emp, null);
    if (!schedule?.shiftStart || !schedule.shiftEnd) continue; // no set shift today

    const entries = emp.timeEntries;
    const open = entries.find((e) => !e.clockOut) ?? null;
    const breaks = entries.flatMap((e) => e.breaks);
    const add = (c: Case, at: number, extra: string, text: string, speech: string) => {
      const stage = stageDue(at, nowMin);
      if (!stage) return;
      due.push({
        employeeId: emp.id,
        phone: emp.phone!,
        key: `${today}|${c}|${extra}|${stage}`,
        stage,
        case: c,
        text: `Pixel Press HR: Hi ${name}, ${text}`,
        speech: `Hello ${name}. This is a reminder from Pixel Press. ${speech}`,
      });
    };

    // 1. Shift started, never clocked in
    if (entries.length === 0) {
      const start = pretty(schedule.shiftStart);
      add(
        "clock_in",
        minutesOf(schedule.shiftStart),
        "",
        `your shift started at ${start} and you haven't clocked in yet. Please clock in as soon as you arrive.`,
        `Your shift started at ${start} and you have not clocked in yet. Please clock in as soon as you arrive.`
      );
      continue;
    }

    if (!open) continue; // clocked out: nothing to remind

    // 2. Shift ended, still clocked in
    const end = pretty(schedule.shiftEnd);
    add(
      "clock_out",
      minutesOf(schedule.shiftEnd),
      "",
      `your shift ended at ${end} but you're still clocked in. Please clock out if you're done for the day.`,
      `Your shift ended at ${end}, but you are still clocked in. Please clock out if you are done for the day.`
    );

    // 4. On lunch longer than allowed, not back yet
    const openMeal = open.breaks.find((b) => b.breakType === "MEAL" && !b.endedAt);
    const plan = getDayPlan(emp, entries[0].clockIn);
    const meals = (plan?.breaks ?? []).filter((b) => b.type === "MEAL");
    if (openMeal) {
      const length = meals[0]?.minutes ?? 30;
      const started = formatCompanyTime(openMeal.startedAt);
      add(
        "lunch_end",
        companyMinutesOfDay(openMeal.startedAt) + length,
        openMeal.id,
        `your lunch started at ${started}. Please clock back in from lunch, or if you're already back, you forgot to clock in.`,
        `Your lunch started at ${started}. Please clock back in from lunch. If you are already back, you forgot to clock in.`
      );
      continue;
    }

    // 3. Lunch time came, no lunch started (each planned meal in turn)
    if (open.status === "ON_BREAK") continue;
    const mealsTaken = breaks.filter((b) => b.breakType === "MEAL").length;
    const next = meals[mealsTaken];
    if (next?.time) {
      const at = pretty(next.time);
      add(
        "lunch_start",
        minutesOf(next.time),
        String(mealsTaken),
        `it's time for your lunch break (planned for ${at}). Please clock out for lunch.`,
        `It is time for your lunch break, planned for ${at}. Please clock out for lunch.`
      );
    }
  }
  return due;
}

/**
 * Send what is due: each text and each call at most once per person, day and case.
 * The record is written before sending, so two runs at once can't both send.
 */
export async function runTimeReminders(now = new Date()): Promise<{ sent: number; failed: number }> {
  const due = await findDueReminders(now);
  if (due.length === 0) return { sent: 0, failed: 0 };

  const already = await prisma.notification.findMany({
    where: {
      eventType: TIME_REMINDER_EVENT,
      employeeId: { in: [...new Set(due.map((d) => d.employeeId))] },
      createdAt: { gte: new Date(now.getTime() - 36 * 3600_000) },
    },
    select: { contentSnapshot: true },
  });
  const sentKeys = new Set(already.map((n) => (n.contentSnapshot as { key?: string } | null)?.key));

  let sent = 0;
  let failed = 0;
  for (const d of due) {
    if (sentKeys.has(d.key)) continue;
    // A call replaces the text if both are due at once (e.g. after a pause); never text after calling
    if (d.stage === "text" && sentKeys.has(d.key.replace(/\|text$/, "|call"))) continue;
    sentKeys.add(d.key);

    const record = await prisma.notification.create({
      data: {
        employeeId: d.employeeId,
        eventType: TIME_REMINDER_EVENT,
        channel: "SMS",
        status: "SENT",
        contentSnapshot: { key: d.key, case: d.case, stage: d.stage, message: d.stage === "call" ? d.speech : d.text },
      },
    });
    const ok = d.stage === "call" ? await makeCall(d.phone, d.speech) : await sendSms(d.phone, d.text);
    if (ok) {
      sent++;
      await prisma.notification.update({ where: { id: record.id }, data: { sentAt: new Date() } });
    } else {
      failed++;
      await prisma.notification.update({ where: { id: record.id }, data: { status: "FAILED" } });
    }
  }
  return { sent, failed };
}
