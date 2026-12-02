import { withService } from "@/lib/db";
import { AppError } from "@/lib/api/errors";

/**
 * Durable fixed-window rate limiter backed by PostgreSQL (works across
 * serverless instances; no process-local state). For very high traffic a
 * dedicated store (e.g. Redis) would be preferable — see docs/production-readiness.md.
 */
export async function rateLimit(bucket: string, limit: number, windowSeconds: number): Promise<{ allowed: boolean; remaining: number }> {
  const windowStart = new Date(Math.floor(Date.now() / (windowSeconds * 1000)) * windowSeconds * 1000);
  const count = await withService(async (tx) => {
    const [row] = await tx<{ count: number }[]>`
      insert into private.rate_limits (bucket, window_start, count) values (${bucket}, ${windowStart}, 1)
      on conflict (bucket, window_start) do update set count = private.rate_limits.count + 1
      returning count`;
    // Opportunistic cleanup of old windows (cheap, bounded).
    if (Math.random() < 0.01) await tx`delete from private.rate_limits where window_start < now() - interval '1 day'`;
    return row?.count ?? 1;
  });
  return { allowed: count <= limit, remaining: Math.max(0, limit - count) };
}

export async function enforceRateLimit(bucket: string, limit: number, windowSeconds: number) {
  const r = await rateLimit(bucket, limit, windowSeconds);
  if (!r.allowed) throw new AppError("RATE_LIMITED", "Too many requests. Please wait and try again.");
}
