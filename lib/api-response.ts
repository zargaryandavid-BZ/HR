/** Standard API response shape used across all routes */
export type ApiResponse<T = unknown> = {
  data: T | null;
  error: string | null;
  message: string | null;
};

/** Build a successful API response */
export function apiSuccess<T>(data: T, message?: string): ApiResponse<T> {
  return { data, error: null, message: message ?? null };
}

/** Build an error API response */
export function apiError(
  error: string,
  message?: string,
  status = 400
): Response {
  return Response.json(
    { data: null, error, message: message ?? null } satisfies ApiResponse,
    { status }
  );
}

/** Parse pagination params from URL search params */
export function getPaginationParams(searchParams: URLSearchParams) {
  const page = Math.max(1, parseInt(searchParams.get("page") ?? "1", 10));
  const limit = Math.min(
    100,
    Math.max(1, parseInt(searchParams.get("limit") ?? "20", 10))
  );
  const skip = (page - 1) * limit;
  return { page, limit, skip };
}

/**
 * requireRole()/requireAuth() signal "not logged in / wrong role" by throwing a
 * Next.js redirect (right for pages). In API route handlers the try/catch swallows
 * that and answers 500. Call this first in an API catch block: it turns the
 * redirect into a proper JSON 401 (not signed in) or 403 (wrong role).
 */
export function apiAuthErrorResponse(error: unknown): Response | null {
  const digest =
    typeof error === "object" && error !== null && "digest" in error
      ? (error as { digest?: unknown }).digest
      : undefined;
  if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT")) return null;

  // digest format: NEXT_REDIRECT;<type>;<url>;<status>;
  const target = digest.split(";")[2] ?? "";
  if (target.startsWith("/login")) {
    return apiError("Unauthorized", "Your session has expired. Please sign in again.", 401);
  }
  return apiError("Forbidden", "You do not have permission to do this", 403);
}
