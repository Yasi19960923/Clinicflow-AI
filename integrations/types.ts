export type IntegrationStatus = "NOT_CONFIGURED" | "DEMO_MODE" | "CONNECTED" | "DEGRADED" | "ERROR";

export type IntegrationHealth = {
  provider: string;
  status: IntegrationStatus;
  mode: "MOCK" | "LIVE";
  detail: string;
  verified: boolean; // true only when a real connectivity check succeeded
};

export type SendResult =
  | { ok: true; externalId: string; source: "PROVIDER" | "SIMULATED"; status: "SENT" | "DELIVERED" }
  | { ok: false; errorCode: string; retryable: boolean; source: "PROVIDER" | "SIMULATED" };

export class ProviderError extends Error {
  constructor(public readonly code: string, public readonly retryable: boolean, message?: string) {
    super(message ?? code);
  }
}

/** Fetch with timeout for outbound provider calls (fixed, allowlisted hosts only). */
export async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 10_000): Promise<Response> {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(t);
  }
}
