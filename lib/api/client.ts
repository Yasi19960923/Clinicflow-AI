"use client";
import { toast } from "sonner";

export type ApiError = { code: string; message: string; details?: unknown; correlationId?: string };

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
  if (!res.ok || json.error) throw json.error ?? { code: "HTTP_" + res.status, message: "Request failed" };
  return json.data as T;
}

/** Run a mutation with success/error toasts. Returns undefined on failure. */
export async function mutate<T = unknown>(path: string, body: unknown, opts: { method?: string; success?: string } = {}): Promise<T | undefined> {
  try {
    const data = await api<T>(path, { method: opts.method ?? "POST", body });
    if (opts.success) toast.success(opts.success);
    return data;
  } catch (err) {
    const e = err as ApiError;
    toast.error(e.message ?? "Something went wrong", { description: e.correlationId ? `Reference: ${e.correlationId.slice(0, 8)}` : undefined });
    return undefined;
  }
}
