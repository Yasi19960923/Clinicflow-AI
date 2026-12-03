import { z } from "zod";
import { publicHandler, ok, readJson, assertSameOrigin, ipHash } from "@/lib/api/handler";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { registerLocalUser } from "@/features/auth/local-auth";
import { supabaseAuthConfigured, env } from "@/lib/env";
import { AppError } from "@/lib/api/errors";

const schema = z.object({ email: z.string().email().max(254), password: z.string().min(1).max(128), fullName: z.string().trim().min(2).max(120) });

export const POST = publicHandler(async (req) => {
  assertSameOrigin(req);
  const body = await readJson(req, schema, 4096);
  await enforceRateLimit(`register:ip:${ipHash(req)}`, 5, 3600);
  if (supabaseAuthConfigured()) {
    const { createSupabaseServerClient } = await import("@/lib/auth/supabase");
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.signUp({ email: body.email, password: body.password, options: { data: { full_name: body.fullName }, emailRedirectTo: `${env().NEXT_PUBLIC_APP_URL}/auth/callback?next=/onboarding` } });
    if (error) throw new AppError("VALIDATION_FAILED", "Registration failed. Check your details and try again.");
    return ok({ message: "Check your email to verify your account." });
  }
  await registerLocalUser(body.email, body.password, body.fullName);
  const dev = env().APP_MODE === "development";
  return ok({ message: `If this email can be registered, a verification link has been sent.${dev ? " Local development: open /dev/mailbox to find it." : ""}` });
});
