export type ErrorCode =
  | "UNAUTHENTICATED" | "FORBIDDEN" | "NOT_FOUND" | "VALIDATION_FAILED" | "CONFLICT" | "RATE_LIMITED"
  | "PAYLOAD_TOO_LARGE" | "BAD_REQUEST" | "SLOT_UNAVAILABLE" | "INVALID_SIGNATURE" | "UNAVAILABLE"
  | "CONFIRMATION_REQUIRED" | "POLICY_BLOCKED" | "BUDGET_EXCEEDED" | "INTERNAL_ERROR" | "CSRF_REJECTED";

const STATUS: Record<ErrorCode, number> = {
  UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404, VALIDATION_FAILED: 422, CONFLICT: 409, RATE_LIMITED: 429,
  PAYLOAD_TOO_LARGE: 413, BAD_REQUEST: 400, SLOT_UNAVAILABLE: 409, INVALID_SIGNATURE: 401, UNAVAILABLE: 503,
  CONFIRMATION_REQUIRED: 409, POLICY_BLOCKED: 422, BUDGET_EXCEEDED: 429, INTERNAL_ERROR: 500, CSRF_REJECTED: 403,
};

/** An error that is safe to show to the caller (message must not contain internals). */
export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }
  get status() {
    return STATUS[this.code];
  }
}

export const unauthenticated = () => new AppError("UNAUTHENTICATED", "Sign in required.");
export const forbidden = (msg = "You do not have permission to perform this action.") => new AppError("FORBIDDEN", msg);
export const notFound = (what = "Resource") => new AppError("NOT_FOUND", `${what} not found.`);
