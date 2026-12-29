import { NextRequest } from "next/server";
import { employeeScopeFor } from "@/lib/manager-scope";
import { Role } from "@prisma/client";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { apiSuccess, apiError } from "@/lib/api-response";
import { formatDateRange } from "@/lib/leave/working-days";
import { formatEmployeeName } from "@/lib/utils";
import { formatDisplayDate } from "@/lib/dates";
import { AUTO_CLOCK_OUT_NOTE } from "@/lib/time/day-plan-types";
import { formatCompanyTime } from "@/lib/time/company-time";

const APPROVER_ROLES: Role[] = ["HR_ADMIN", "SUPER_ADMIN", "MANAGER"];
const ADMIN_ROLES: Role[] = ["HR_ADMIN", "SUPER_ADMIN"];
/** Auto clock-outs older than this drop off the admin bell even if never approved */
const AUTO_CLOCK_OUT_ALERT_DAYS = 14;

type NotificationItem = {
  id: string;
  eventType: string;
  contentSnapshot: {
    message?: string;
    href?: string;
    leaveRequestId?: string;
    actionLabel?: string;
  } | null;
  createdAt: string;
  isActionRequired?: boolean;
};

/** Fetch in-app notifications and pending leave alerts for the current user */
export async function GET(request: NextRequest) {
  try {
    const session = await getSession();
    if (!session) {
      return apiError("Unauthorized", "Not authenticated", 401);
    }

    const { searchParams } = request.nextUrl;
    const unreadOnly = searchParams.get("unread") === "true";
    const limit = Math.min(50, parseInt(searchParams.get("limit") ?? "20", 10));

    const notifications: NotificationItem[] = [];
    let unreadCount = 0;

    if (session.employeeId) {
      const employeeWhere = {
        employeeId: session.employeeId,
        channel: "IN_APP" as const,
        ...(unreadOnly && { status: { not: "READ" as const } }),
      };

      const excludeLeavePending = APPROVER_ROLES.includes(session.role);
      // Admins see auto clock-outs from the live list below, so skip the stored copies
      const excludedTypes = [
        ...(excludeLeavePending ? ["LEAVE_PENDING_APPROVAL"] : []),
        ...(ADMIN_ROLES.includes(session.role) ? ["AUTO_CLOCK_OUT"] : []),
      ];

      const [employeeNotifications, employeeUnreadCount] = await Promise.all([
        prisma.notification.findMany({
          where: {
            ...employeeWhere,
            ...(excludedTypes.length > 0 && {
              eventType: { notIn: excludedTypes },
            }),
          },
          orderBy: { createdAt: "desc" },
          take: limit,
        }),
        prisma.notification.count({
          where: {
            employeeId: session.employeeId,
            channel: "IN_APP",
            status: { not: "READ" },
            ...(excludedTypes.length > 0 && {
              eventType: { notIn: excludedTypes },
            }),
          },
        }),
      ]);

      notifications.push(
        ...employeeNotifications.map((n) => ({
          id: n.id,
          eventType: n.eventType,
          contentSnapshot: n.contentSnapshot as NotificationItem["contentSnapshot"],
          createdAt: n.createdAt.toISOString(),
        }))
      );
      unreadCount += employeeUnreadCount;
    }

    if (APPROVER_ROLES.includes(session.role)) {
      // Managers see only their own team; one with no team sees none (fails closed)
      const scope = employeeScopeFor(session);
      const deptFilter = scope ? { employee: scope } : {};

      const leaveHref =
        session.role === "MANAGER" ? "/manager/leave-approvals" : "/admin/leave";

      const [pendingLeave, pendingCount] = await Promise.all([
        prisma.leaveRequest.findMany({
          where: { status: "PENDING", ...deptFilter },
          include: {
            employee: {
              select: { firstName: true, lastName: true, preferredName: true },
            },
            leaveType: { select: { name: true } },
          },
          orderBy: { createdAt: "desc" },
          take: limit,
        }),
        prisma.leaveRequest.count({
          where: { status: "PENDING", ...deptFilter },
        }),
      ]);

      const leaveAlerts: NotificationItem[] = pendingLeave.map((r) => ({
        id: `leave-pending-${r.id}`,
        eventType: "LEAVE_PENDING_APPROVAL",
        contentSnapshot: {
          message: `${formatEmployeeName(
            r.employee.firstName,
            r.employee.lastName,
            r.employee.preferredName
          )} submitted ${r.leaveType.name} for ${formatDateRange(r.startDate, r.endDate)} — needs approval`,
          href: leaveHref,
          leaveRequestId: r.id,
          actionLabel: "Review",
        },
        createdAt: r.createdAt.toISOString(),
        isActionRequired: true,
      }));

      notifications.unshift(...leaveAlerts);
      unreadCount += pendingCount;
    }

    if (ADMIN_ROLES.includes(session.role)) {
      // Shifts the system closed that nobody has approved yet: stays on the bell until approved
      const autoWhere = {
        notes: { contains: AUTO_CLOCK_OUT_NOTE },
        status: { not: "APPROVED" as const },
        clockIn: { gte: new Date(Date.now() - AUTO_CLOCK_OUT_ALERT_DAYS * 24 * 3600_000) },
      };
      const [autoEntries, autoCount] = await Promise.all([
        prisma.timeEntry.findMany({
          where: autoWhere,
          select: {
            id: true,
            clockIn: true,
            clockOut: true,
            employee: { select: { firstName: true, lastName: true, preferredName: true } },
          },
          orderBy: { clockIn: "desc" },
          take: limit,
        }),
        prisma.timeEntry.count({ where: autoWhere }),
      ]);

      notifications.push(
        ...autoEntries.map((e) => ({
          id: `auto-clock-out-${e.id}`,
          eventType: "AUTO_CLOCK_OUT",
          contentSnapshot: {
            message: `${formatEmployeeName(
              e.employee.firstName,
              e.employee.lastName,
              e.employee.preferredName
            )} did not clock out on ${formatDisplayDate(e.clockIn)}. The system clocked them out at the shift end${
              e.clockOut ? `, ${formatCompanyTime(e.clockOut)}` : ""
            }. Please check the hours.`,
            href: "/admin/timesheet",
            actionLabel: "Check hours",
          },
          // Show it from when the shift was closed, not when it started
          createdAt: (e.clockOut ?? e.clockIn).toISOString(),
          isActionRequired: true,
        }))
      );
      unreadCount += autoCount;
    }

    const sorted = notifications
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, limit);

    return Response.json(apiSuccess({ notifications: sorted, unreadCount }));
  } catch {
    return apiError("Server error", "Failed to fetch notifications", 500);
  }
}
