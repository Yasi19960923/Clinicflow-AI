/** Exponential backoff with ±20% jitter, capped. attempt is 1-based. */
export function backoffMs(attempt: number, opts: { baseMs?: number; capMs?: number; random?: () => number } = {}): number {
  const base = opts.baseMs ?? 30_000;
  const cap = opts.capMs ?? 60 * 60_000;
  const rand = opts.random ?? Math.random;
  const raw = Math.min(cap, base * 2 ** Math.max(0, attempt - 1));
  const jitter = raw * 0.2 * (rand() * 2 - 1);
  return Math.max(1000, Math.round(raw + jitter));
}

export function isRetryable(errorCode: string): boolean {
  return !/^(VALIDATION|POLICY|OPTED_OUT|NO_CONSENT|NOT_FOUND|FORBIDDEN|OUTSIDE_SERVICE_WINDOW|TEMPLATE_NOT_APPROVED|APPOINTMENT_INACTIVE)/.test(errorCode);
}
