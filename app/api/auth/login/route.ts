import { z } from "zod";
import { cookies } from "next/headers";
import { publicHandler, ok, readJson, assertSameOrigin, ipHash } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { authenticateLocal } from "@/features/auth/local-auth";
import { createSession, ORG_COOKIE } from "@/lib/auth/session";
import { supabaseAuthConfigured } from "@/lib/env";
import { withService } from "@/lib/db";

const schema = z.object({ email: z.string().email().max(254), password: z.string().min(1).max(128) });

export const POST = publicHandler(async (req) => {
  assertSameOrigin(req);
  const body = await readJson(req, schema, 4096);
  await enforceRateLimit(`login:ip:${ipHash(req)}`, 10, 300);
  await enforceRateLimit(`login:email:${body.email.toLowerCase()}`, 8, 900);
  if (supabaseAuthConfigured()) {
    const { createSupabaseServerClient } = await import("@/lib/auth/supabase");
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.signInWithPassword({ email: body.email, password: body.password });
    if (error) throw new AppError("UNAUTHENTICATED", "Invalid email or password.");
    return ok({ redirect: "/dashboard" });
  }
  const r = await authenticateLocal(body.email, body.password);
  if ("error" in r) {
    throw new AppError("UNAUTHENTICATED", r.error === "UNVERIFIED" ? "Please verify your email address before signing in." : "Invalid email or password.");
  }
  await createSession(r.userId);
  (await cookies()).delete(ORG_COOKIE);
  const [m] = await withService((tx) => tx`select 1 from organization_memberships where user_id = ${r.userId} and status = 'ACTIVE' limit 1`);
  return ok({ redirect: m ? "/dashboard" : "/onboarding" });
});
