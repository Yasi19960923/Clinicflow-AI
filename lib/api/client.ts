"use client";
import { toast } from "sonner";

export type ApiError = { code: string; message: string; details?: unknown; correlationId?: string };

/**
 * Error-message localization. `I18nBridge` (rendered in the root layout) registers a translator for the
 * `errors` namespace; in Arabic the known error code is shown instead of the (English) server message.
 */
type ErrorTranslator = { locale: string; t: (key: string, values?: Record<string, string>) => string; has: (key: string) => boolean };
let errorTranslator: ErrorTranslator | null = null;
export function registerErrorTranslator(tr: ErrorTranslator | null) {
  errorTranslator = tr;
}

/** User-facing message for an API error: localized by code in Arabic, specific server message in English. */
export function errorMessage(err: unknown): string {
  const e = (err ?? {}) as Partial<ApiError>;
  const tr = errorTranslator;
  if (err instanceof TypeError) return tr?.t("NETWORK") ?? "Network error. Check your connection.";
  if (!tr) return e.message ?? "Something went wrong";
  if (e.code && tr.locale !== "en" && tr.has(e.code)) return tr.t(e.code);
  if (e.message) return e.message;
  return e.code && tr.has(e.code) ? tr.t(e.code) : tr.t("generic");
}

function referenceText(e: Partial<ApiError>): string | undefined {
  if (!e.correlationId) return undefined;
  const ref = e.correlationId.slice(0, 8);
  return errorTranslator ? errorTranslator.t("reference", { ref }) : `Reference: ${ref}`;
}

/** Show an error toast for an API error (localized). */
export function toastError(err: unknown) {
  toast.error(errorMessage(err), { description: referenceText((err ?? {}) as Partial<ApiError>) });
}

/** Same-origin JSON fetch with consistent error handling. Throws ApiError. */
export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers: init.body ? { "Content-Type": "application/json" } : undefined,
    body: init.body ? JSON.stringify(init.body) : undefined,
    credentials: "same-origin",
    signal: init.signal,
  });
  const json = (await res.json().catch(() => ({}))) as { data?: T; error?: ApiError };
  if (!res.ok || json.error) throw json.error ?? { code: res.status === 429 ? "RATE_LIMITED" : res.status >= 500 ? "INTERNAL_ERROR" : "BAD_REQUEST", message: "Request failed" };
  return json.data as T;
}

/** Run a mutation with success/error toasts. Returns undefined on failure. */
export async function mutate<T = unknown>(path: string, body: unknown, opts: { method?: string; success?: string } = {}): Promise<T | undefined> {
  try {
    const data = await api<T>(path, { method: opts.method ?? "POST", body });
    if (opts.success) toast.success(opts.success);
    return data;
  } catch (err) {
    toastError(err);
    return undefined;
  }
}
