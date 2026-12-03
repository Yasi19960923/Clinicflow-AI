import { cookies } from "next/headers";
import { publicHandler, ok, assertSameOrigin, ipHash } from "@/lib/api/handler";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { createDemoWorkspace, cleanupExpiredDemos, DEMO_TTL_HOURS } from "@/features/demo/session";
import { createSession, ORG_COOKIE } from "@/lib/auth/session";
import { isDemoMode } from "@/lib/env";
import { AppError } from "@/lib/api/errors";

/** Create an isolated, expiring sandbox workspace for a public visitor. */
export const POST = publicHandler(async (req) => {
  assertSameOrigin(req);
  if (!isDemoMode()) throw new AppError("FORBIDDEN", "Public demo sessions are disabled in this deployment.");
  await enforceRateLimit(`demo:ip:${ipHash(req)}`, 5, 3600);
  await enforceRateLimit("demo:global", 120, 3600);
  await cleanupExpiredDemos().catch(() => 0);
  const ws = await createDemoWorkspace(ipHash(req));
  await createSession(ws.userId, DEMO_TTL_HOURS * 3600);
  (await cookies()).set(ORG_COOKIE, ws.orgId, { httpOnly: true, sameSite: "lax", path: "/", secure: process.env.NODE_ENV === "production", maxAge: DEMO_TTL_HOURS * 3600 });
  return ok({ redirect: "/dashboard", expiresAt: ws.expiresAt.toISOString() }, { status: 201 });
});

/** Upper bound for serverless platforms (Vercel): model calls, sandbox seeding or job batches. */
export const maxDuration = 60;
