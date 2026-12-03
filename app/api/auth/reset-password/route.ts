import { z } from "zod";
import { publicHandler, ok, readJson, assertSameOrigin, ipHash } from "@/lib/api/handler";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { resetPassword, validatePassword } from "@/features/auth/local-auth";
import { supabaseAuthConfigured } from "@/lib/env";
import { AppError } from "@/lib/api/errors";

const schema = z.object({ token: z.string().min(20).max(200).optional(), password: z.string().min(1).max(128) });

/**
 * Local provider: single-use reset token from the email link.
 * Supabase Auth: the recovery link went through /auth/callback, which established a short-lived recovery session;
 * the password is updated for that verified session (implemented, not live-tested).
 */
export const POST = publicHandler(async (req) => {
  assertSameOrigin(req);
  const body = await readJson(req, schema, 2048);
  await enforceRateLimit(`reset:ip:${ipHash(req)}`, 10, 3600);
  if (supabaseAuthConfigured()) {
    const pwError = validatePassword(body.password);
    if (pwError) throw new AppError("VALIDATION_FAILED", pwError);
    const { createSupabaseServerClient } = await import("@/lib/auth/supabase");
    const supabase = await createSupabaseServerClient();
    const { data } = await supabase.auth.getUser();
    if (!data.user) throw new AppError("BAD_REQUEST", "This reset link is invalid or has expired.");
    const { error } = await supabase.auth.updateUser({ password: body.password });
    if (error) throw new AppError("BAD_REQUEST", "The password could not be updated. Request a new reset link.");
    await supabase.auth.signOut({ scope: "others" });
    return ok({ message: "Password updated. You can now sign in." });
  }
  if (!body.token) throw new AppError("BAD_REQUEST", "This reset link is invalid or has expired.");
  await resetPassword(body.token, body.password);
  return ok({ message: "Password updated. You can now sign in." });
});
