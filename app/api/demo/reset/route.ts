import { cookies } from "next/headers";
import { authed, ok } from "@/lib/api/handler";
import { resetDemoWorkspace } from "@/features/demo/session";
import { ORG_COOKIE } from "@/lib/auth/session";
import { AppError } from "@/lib/api/errors";

/** Reset ONLY the caller's own sandbox. Shared/base tenants can never be reset from the app. */
export const POST = authed({ permission: "demo:reset", rateLimit: { limit: 3, windowSeconds: 600 } }, async (_req, ctx) => {
  if (!ctx.org.isDemo) throw new AppError("FORBIDDEN", "Only demo sandboxes can be reset.");
  const r = await resetDemoWorkspace(ctx.userId, ctx.orgId);
  (await cookies()).set(ORG_COOKIE, r.orgId, { httpOnly: true, sameSite: "lax", path: "/", secure: process.env.NODE_ENV === "production" });
  return ok({ reset: true });
});

/** Upper bound for serverless platforms (Vercel): model calls, sandbox seeding or job batches. */
export const maxDuration = 60;
