import { z } from "zod";
import { publicHandler, ok, readJson, assertSameOrigin, ipHash } from "@/lib/api/handler";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { requestPasswordReset } from "@/features/auth/local-auth";
import { supabaseAuthConfigured, env } from "@/lib/env";

const schema = z.object({ email: z.string().email().max(254) });

export const POST = publicHandler(async (req) => {
  assertSameOrigin(req);
  const body = await readJson(req, schema, 2048);
  await enforceRateLimit(`forgot:ip:${ipHash(req)}`, 5, 3600);
  if (supabaseAuthConfigured()) {
    const { createSupabaseServerClient } = await import("@/lib/auth/supabase");
    await (await createSupabaseServerClient()).auth.resetPasswordForEmail(body.email, { redirectTo: `${env().NEXT_PUBLIC_APP_URL}/auth/callback?next=/reset-password` });
  } else await requestPasswordReset(body.email);
  return ok({ message: "If an account exists for this email, a reset link has been sent." });
});
