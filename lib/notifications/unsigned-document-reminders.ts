import { prisma } from "@/lib/prisma";
import { outstandingDocumentAssignmentWhere } from "@/lib/individual-settings/documents";
import { sendPortalReviewNotification } from "@/lib/notifications/send-portal-request";

/** Don't remind the same employee about documents more than once in this window */
export const REMINDER_COOLDOWN_DAYS = 3;

export type ReminderChannels = { email: boolean; sms: boolean };

type Candidate = {
  employeeId: string;
  name: string;
  outstanding: number;
  hasEmail: boolean;
  hasPhone: boolean;
  recentlyReminded: boolean;
};

/** Active employees with documents still outstanding, and whether they were reminded recently */
export async function getUnsignedReminderCandidates(): Promise<Candidate[]> {
  const grouped = await prisma.documentAssignment.groupBy({
    by: ["employeeId"],
    where: outstandingDocumentAssignmentWhere,
    _count: { _all: true },
  });
  if (!grouped.length) return [];

  const employeeIds = grouped.map((g) => g.employeeId);
  const since = new Date(Date.now() - REMINDER_COOLDOWN_DAYS * 86_400_000);

  const [employees, recentReminders] = await Promise.all([
    prisma.employee.findMany({
      where: { id: { in: employeeIds }, status: "ACTIVE" },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        workEmail: true,
        personalEmail: true,
        phone: true,
      },
    }),
    prisma.auditLog.findMany({
      where: {
        action: "PORTAL_NOTIFICATION_SENT",
        targetId: { in: employeeIds },
        createdAt: { gte: since },
        newValue: { path: ["topicId"], equals: "DOCUMENT_SIGNATURE" },
      },
      select: { targetId: true },
    }),
  ]);

  const remindedIds = new Set(recentReminders.map((r) => r.targetId));
  const countById = new Map(grouped.map((g) => [g.employeeId, g._count._all]));

  return employees
    .map((e) => ({
      employeeId: e.id,
      name: `${e.firstName} ${e.lastName}`.trim(),
      outstanding: countById.get(e.id) ?? 0,
      hasEmail: Boolean(e.workEmail || e.personalEmail),
      hasPhone: Boolean(e.phone),
      recentlyReminded: remindedIds.has(e.id),
    }))
    .sort((a, b) => b.outstanding - a.outstanding);
}

export type ReminderRunResult = {
  sent: { name: string; channels: string[] }[];
  skippedRecent: number;
  failed: { name: string; reason: string }[];
};

/**
 * Remind every active employee with outstanding documents, through in-app
 * notification plus the chosen channels. Employees reminded in the last
 * REMINDER_COOLDOWN_DAYS days are skipped. Channels an employee has no contact
 * details for are dropped for that employee instead of failing them.
 */
export async function sendUnsignedDocumentReminders(
  channels: ReminderChannels,
  sentByUserId: string
): Promise<ReminderRunResult> {
  const candidates = await getUnsignedReminderCandidates();
  const result: ReminderRunResult = { sent: [], skippedRecent: 0, failed: [] };

  for (const candidate of candidates) {
    if (candidate.recentlyReminded) {
      result.skippedRecent++;
      continue;
    }
    try {
      const plural = candidate.outstanding === 1 ? "document is" : "documents are";
      const sent = await sendPortalReviewNotification({
        employeeId: candidate.employeeId,
        topicId: "DOCUMENT_SIGNATURE",
        channels: {
          email: channels.email && candidate.hasEmail,
          sms: channels.sms && candidate.hasPhone,
        },
        customMessage: `${candidate.outstanding} ${plural} waiting for you to review and sign.`,
        sentByUserId,
      });
      result.sent.push({ name: sent.employeeName, channels: sent.sentChannels });
    } catch (error) {
      result.failed.push({
        name: candidate.name,
        reason: error instanceof Error ? error.message : "Failed to send",
      });
    }
  }

  return result;
}
