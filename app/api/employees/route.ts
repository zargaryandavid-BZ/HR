import { NextRequest } from "next/server";
import { getSession, requireRole } from "@/lib/auth";
import { employeeScopeFor } from "@/lib/manager-scope";
import { prisma } from "@/lib/prisma";
import { apiSuccess, apiError, getPaginationParams, apiAuthErrorResponse } from "@/lib/api-response";
import { employeeFormSchema } from "@/lib/validations";
import { createEmployee, buildEmployeeWhereClause } from "@/lib/employees";
import { employeeListSelect, sanitizeEmployeeResponse } from "@/lib/employees/personal-info";
import { formatEmployeeName } from "@/lib/utils";
import { getMissingSignedDocumentCounts } from "@/lib/individual-settings/documents";
import { getEmployeeIdsWithExpiringDocuments } from "@/lib/identity-documents/service";

/** List employees with search, filter, and pagination */
export async function GET(request: NextRequest) {
  try {
    // #region agent log
    console.log('[debug:employees] GET called, env check:', { hasDatabaseUrl: !!process.env.DATABASE_URL, hasSupabaseUrl: !!process.env.NEXT_PUBLIC_SUPABASE_URL, hasAnonKey: !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY });
    // #endregion
    const session = await getSession();
    // #region agent log
    console.log('[debug:employees] session:', { exists: !!session, role: session?.role ?? null });
    // #endregion
    if (!session) {
      return apiError("Unauthorized", "Not authenticated", 401);
    }
    if (!["HR_ADMIN", "SUPER_ADMIN", "MANAGER"].includes(session.role)) {
      return apiError("Forbidden", "Not authorized", 403);
    }

    const { searchParams } = request.nextUrl;
    const { page, limit, skip } = getPaginationParams(searchParams);
    const search = searchParams.get("search") ?? undefined;
    const departmentId = searchParams.get("departmentId") ?? undefined;
    const status = searchParams.get("status") ?? undefined;
    const sort = searchParams.get("sort");

    const filters = buildEmployeeWhereClause({ search, departmentId, status });
    // Managers only see their own team (fails closed if they have none)
    const employeeScope = employeeScopeFor(session);
    const where = employeeScope ? { AND: [filters, employeeScope] } : filters;

    const allFilteredEmployees = await prisma.employee.findMany({
      where,
      select: {
        id: true,
        positionId: true,
        departmentId: true,
        firstName: true,
        lastName: true,
        preferredName: true,
      },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }, { id: "asc" }],
    });
    const total = allFilteredEmployees.length;

    // Sort by the name as displayed (preferred name first), which the database can't order by
    if (sort === "name_asc" || sort === "name_desc") {
      const direction = sort === "name_asc" ? 1 : -1;
      const displayName = (e: (typeof allFilteredEmployees)[number]) =>
        formatEmployeeName(e.firstName, e.lastName, e.preferredName);
      allFilteredEmployees.sort(
        (a, b) =>
          direction * displayName(a).localeCompare(displayName(b), "en", { sensitivity: "base" })
      );
    }

    const pageIds = allFilteredEmployees.slice(skip, skip + limit).map((e) => e.id);
    const pageEmployees = await prisma.employee.findMany({
      where: { id: { in: pageIds } },
      select: employeeListSelect,
    });
    const employeesById = new Map(pageEmployees.map((e) => [e.id, e]));
    // Whether each person has a phone number for reminders (never the number itself)
    const withPhone = new Set(
      (
        await prisma.employee.findMany({
          where: { id: { in: pageIds }, phone: { not: null } },
          select: { id: true },
        })
      ).map((e) => e.id)
    );
    const employees = pageIds.flatMap((id) => employeesById.get(id) ?? []);

    // #region agent log
    console.log('[debug:employees] prisma query ok, count:', employees.length);
    // #endregion
    const missingSignedCounts = await getMissingSignedDocumentCounts(allFilteredEmployees);
    const expiringDocEmployeeIds = await getEmployeeIdsWithExpiringDocuments(
      allFilteredEmployees.map((e) => e.id),
      30
    );

    const employeesWithDocCounts = employees.map(
      ({ positionId: _positionId, departmentId: _departmentId, ...employee }) => ({
        ...employee,
        missingSignedDocuments: missingSignedCounts.get(employee.id) ?? 0,
        identityDocumentExpiring: expiringDocEmployeeIds.has(employee.id),
        hasPhone: withPhone.has(employee.id),
      })
    );

    const totalMissingSignedDocuments = [...missingSignedCounts.values()].reduce(
      (sum, count) => sum + count,
      0
    );
    const employeesWithMissingSignedDocuments = [...missingSignedCounts.values()].filter(
      (count) => count > 0
    ).length;

    return Response.json(
      apiSuccess({
        employees: employeesWithDocCounts,
        summary: { totalMissingSignedDocuments, employeesWithMissingSignedDocuments },
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      })
    );
  } catch (error) {
    const authErrorResponse = apiAuthErrorResponse(error);
    if (authErrorResponse) return authErrorResponse;
    // #region agent log
    console.error('[debug:employees] CATCH:', error instanceof Error ? error.message : String(error), error instanceof Error ? error.stack : '');
    // #endregion
    console.error("List employees error:", error);
    return apiError("Server error", "Failed to fetch employees", 500);
  }
}

/** Create a new employee with user account and welcome notifications */
export async function POST(request: NextRequest) {
  try {
    const session = await requireRole(["HR_ADMIN", "SUPER_ADMIN"]);

    const body = await request.json();
    const parsed = employeeFormSchema.safeParse(body);

    if (!parsed.success) {
      return apiError("Validation failed", parsed.error.errors[0]?.message ?? "Invalid data");
    }

    const existing = await prisma.employee.findFirst({
      where: { workEmail: parsed.data.workEmail },
    });

    if (existing) {
      return apiError("Duplicate email", "An employee with this work email already exists");
    }

    const employee = await createEmployee(parsed.data, session.id);

    return Response.json(
      apiSuccess(sanitizeEmployeeResponse(employee, session.role), "Employee created successfully"),
      { status: 201 }
    );
  } catch (error) {
    const authErrorResponse = apiAuthErrorResponse(error);
    if (authErrorResponse) return authErrorResponse;
    console.error("Create employee error:", error instanceof Error ? error.message : "Unknown error");
    return apiError("Server error", "Failed to create employee", 500);
  }
}
