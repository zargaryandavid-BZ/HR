import type { Prisma } from "@prisma/client";
import type { AuthUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isHrAdmin } from "@/lib/roles";

/** Matches no employee: used when a manager has no team to see */
const NO_EMPLOYEES: Prisma.EmployeeWhereInput = { id: { in: [] } };

/**
 * Employees a session may see, as a Prisma filter.
 * - HR_ADMIN / SUPER_ADMIN: everyone (returns undefined = no filter)
 * - MANAGER: their department plus their direct reports
 * - anyone else: only themselves
 * Fails closed: a manager with no department and no linked employee sees nobody.
 */
export function employeeScopeFor(session: AuthUser): Prisma.EmployeeWhereInput | undefined {
  if (isHrAdmin(session.role)) return undefined;

  if (session.role === "MANAGER") {
    const or: Prisma.EmployeeWhereInput[] = [];
    if (session.employee?.departmentId) or.push({ departmentId: session.employee.departmentId });
    if (session.employeeId) {
      or.push({ managerId: session.employeeId });
      or.push({ id: session.employeeId });
    }
    return or.length > 0 ? { OR: or } : NO_EMPLOYEES;
  }

  return session.employeeId ? { id: session.employeeId } : NO_EMPLOYEES;
}

/** Whether a session may read data for one specific employee */
export async function canAccessEmployee(session: AuthUser, employeeId: string): Promise<boolean> {
  const scope = employeeScopeFor(session);
  if (!scope) return true;
  const match = await prisma.employee.findFirst({
    where: { AND: [{ id: employeeId }, scope] },
    select: { id: true },
  });
  return match !== null;
}

/**
 * Whether a session may approve or reject leave for an employee.
 * HR can review anyone. A manager can review their own team, but never their own request.
 */
export async function canReviewLeaveFor(session: AuthUser, employeeId: string): Promise<boolean> {
  if (isHrAdmin(session.role)) return true;
  if (session.role !== "MANAGER") return false;
  if (session.employeeId && session.employeeId === employeeId) return false;
  return canAccessEmployee(session, employeeId);
}

/**
 * Employees whose leave a session reviews: like employeeScopeFor, but a manager's
 * own requests are left out (those go to HR).
 */
export function leaveReviewScopeFor(session: AuthUser): Prisma.EmployeeWhereInput | undefined {
  const scope = employeeScopeFor(session);
  if (!scope || session.role !== "MANAGER" || !session.employeeId) return scope;
  return { AND: [scope, { NOT: { id: session.employeeId } }] };
}
