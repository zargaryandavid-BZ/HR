import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/shared/page-header";
import { CountBadge, DashboardEmptyState, DashboardPanel } from "@/components/admin/dashboard/dashboard-panel";
import { displayName, teamWhere } from "@/lib/manager/team";
import { formatDisplayDate } from "@/lib/dates";
import { formatCompanyDate } from "@/lib/time/company-time";
import { getProgressColor } from "@/lib/admin/dashboard-utils";

export const dynamic = "force-dynamic";

const NEW_HIRE_DAYS = 90;

function daysBetween(fromDay: string, toDay: string): number {
  return Math.round((Date.parse(`${toDay}T12:00:00Z`) - Date.parse(`${fromDay}T12:00:00Z`)) / 86_400_000);
}

/** New starters on the team and how far through onboarding they are */
export default async function ManagerOnboardingPage() {
  const session = await requireRole(["MANAGER", "HR_ADMIN", "SUPER_ADMIN"]);
  const today = formatCompanyDate(new Date());
  const since = new Date(`${today}T00:00:00Z`);
  since.setUTCDate(since.getUTCDate() - NEW_HIRE_DAYS);

  const people = await prisma.employee.findMany({
    where: {
      AND: [
        teamWhere(session),
        {
          OR: [
            { startDate: { gte: since } },
            { onboardingInstances: { some: { status: { not: "COMPLETED" } } } },
          ],
        },
      ],
    },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      preferredName: true,
      jobTitle: true,
      startDate: true,
      probationEndDate: true,
      position: { select: { name: true } },
      onboardingInstances: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          status: true,
          template: { select: { name: true } },
          stepProgress: {
            select: { status: true, step: { select: { title: true, isRequired: true, sortOrder: true } } },
          },
        },
      },
      documentAssignments: {
        where: { sentAt: { not: null }, hrApprovedAt: null },
        select: { id: true },
      },
    },
    orderBy: { startDate: "desc" },
  });

  const rows = people.map((p) => {
    const instance = p.onboardingInstances[0] ?? null;
    const steps = instance?.stepProgress ?? [];
    const done = steps.filter((s) => s.status === "COMPLETED").length;
    const nextStep = steps
      .filter((s) => s.status !== "COMPLETED")
      .sort((a, b) => a.step.sortOrder - b.step.sortOrder)[0];
    const startDay = p.startDate?.toISOString().slice(0, 10) ?? null;
    return {
      id: p.id,
      name: displayName(p),
      role: p.jobTitle || p.position?.name || null,
      startDay,
      daysIn: startDay ? daysBetween(startDay, today) : null,
      probationEnd: p.probationEndDate,
      instance,
      done,
      total: steps.length,
      percent: steps.length ? Math.round((done / steps.length) * 100) : instance?.status === "COMPLETED" ? 100 : 0,
      nextStep: nextStep?.step.title ?? null,
      openDocs: p.documentAssignments.length,
    };
  });

  const upcoming = rows.filter((r) => r.daysIn !== null && r.daysIn < 0);
  const current = rows.filter((r) => !(r.daysIn !== null && r.daysIn < 0));

  const renderRow = (r: (typeof rows)[number]) => {
    const color = getProgressColor(r.percent);
    return (
      <li key={r.id} className="grid gap-2 px-4 py-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.2fr)] sm:items-center">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{r.name}</p>
          <p className="truncate text-xs text-muted-foreground">
            {[
              r.role,
              r.startDay
                ? r.daysIn! < 0
                  ? `Starts ${formatDisplayDate(r.startDay)} (in ${-r.daysIn!} day${r.daysIn === -1 ? "" : "s"})`
                  : r.daysIn === 0
                    ? "Starts today"
                    : `Started ${formatDisplayDate(r.startDay)} · day ${r.daysIn! + 1}`
                : "No start date",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <div>
          {r.instance ? (
            <>
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="text-muted-foreground">{r.instance.template.name}</span>
                <span className={`rounded-full px-1.5 ${color.chip}`}>{r.total ? `${r.done}/${r.total}` : r.instance.status === "COMPLETED" ? "Done" : "Not started"}</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full" style={{ width: `${r.percent}%`, backgroundColor: color.bar }} />
              </div>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">No onboarding checklist</p>
          )}
        </div>
        <div className="text-xs text-muted-foreground">
          {r.nextStep && <p className="truncate">Next: {r.nextStep}</p>}
          {r.openDocs > 0 && <p className="text-amber-700">{r.openDocs} document{r.openDocs === 1 ? "" : "s"} to sign</p>}
          {r.probationEnd && <p>Probation ends {formatDisplayDate(r.probationEnd)}</p>}
        </div>
      </li>
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Onboarding"
        description={`New people on your team: anyone who started in the last ${NEW_HIRE_DAYS} days or still has onboarding steps open. HR runs the checklist; this view keeps you in the loop.`}
      />

      {upcoming.length > 0 && (
        <DashboardPanel
          title="Starting soon"
          badge={<CountBadge count={upcoming.length} label="upcoming" className="border-blue-200 bg-blue-50 text-blue-700" />}
        >
          <ul className="divide-y">{upcoming.map(renderRow)}</ul>
        </DashboardPanel>
      )}

      <DashboardPanel title="New on the team">
        {current.length === 0 ? (
          <DashboardEmptyState message={`No new starters in the last ${NEW_HIRE_DAYS} days.`} />
        ) : (
          <ul className="divide-y">{current.map(renderRow)}</ul>
        )}
      </DashboardPanel>
    </div>
  );
}
