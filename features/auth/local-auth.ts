import "server-only";
import { withService } from "@/lib/db";
import { AppError } from "@/lib/api/errors";
import { randomToken, sha256Hex } from "@/lib/security/crypto";
import { env } from "@/lib/env";
import { getEmailProvider } from "@/integrations/email/provider";
import { localPasswordAuthAllowed } from "@/lib/auth/identity";

/**
 * Built-in local auth provider (used when Supabase Auth is not configured):
 * bcrypt password hashes via pgcrypto, single-use hashed tokens for email
 * verification and password reset, delivered through the email provider
 * (mock outbox in demo/local mode). Generic responses prevent account enumeration.
 */
export const PASSWORD_MIN = 10;

/**
 * The local provider reads and writes `auth.users` directly, which is only valid on the local shim. On a hosted
 * Supabase database it is refused (fail closed): configure Supabase Auth (NEXT_PUBLIC_SUPABASE_URL + publishable key).
 */
function assertLocalProvider() {
  if (!localPasswordAuthAllowed()) throw new AppError("UNAVAILABLE", "Password sign-in is not configured for this deployment.");
}

export function validatePassword(pw: string): string | null {
  if (pw.length < PASSWORD_MIN) return `Password must be at least ${PASSWORD_MIN} characters.`;
  if (pw.length > 128) return "Password is too long.";
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return "Use letters and at least one number.";
  return null;
}

async function issueToken(userId: string, purpose: "EMAIL_VERIFICATION" | "PASSWORD_RESET", ttlMinutes: number) {
  const token = randomToken();
  await withService((tx) => tx`insert into private.auth_tokens (user_id, purpose, token_hash, expires_at)
    values (${userId}, ${purpose}, ${sha256Hex(token)}, now() + make_interval(mins => ${ttlMinutes}))`);
  return token;
}

export async function registerLocalUser(email: string, password: string, fullName: string) {
  assertLocalProvider();
  const pwError = validatePassword(password);
  if (pwError) throw new AppError("VALIDATION_FAILED", pwError);
  const normalized = email.trim().toLowerCase();
  const created = await withService(async (tx) => {
    const [existing] = await tx`select 1 from auth.users where lower(email) = ${normalized}`;
    if (existing) return null;
    const [u] = await tx<{ id: string }[]>`insert into auth.users (email, encrypted_password, raw_user_meta_data)
      values (${normalized}, crypt(${password}, gen_salt('bf', 10)), ${tx.json({ full_name: fullName })}) returning id`;
    await tx`insert into profiles (id, full_name) values (${u!.id}, ${fullName.slice(0, 120)})`;
    return u!.id;
  });
  if (created) {
    const token = await issueToken(created, "EMAIL_VERIFICATION", 60 * 24);
    await getEmailProvider().send({ organizationId: null, to: normalized, subject: "Verify your ClinicFlow AI email", text: `Verify your email: ${env().NEXT_PUBLIC_APP_URL}/verify-email?token=${token}`, purpose: "EMAIL_VERIFICATION" });
  }
  // Same response whether or not the email existed (no account enumeration).
  return { ok: true };
}

export async function verifyEmailToken(token: string): Promise<boolean> {
  assertLocalProvider();
  return withService(async (tx) => {
    const [t] = await tx<{ id: string; user_id: string }[]>`update private.auth_tokens set used_at = now()
      where token_hash = ${sha256Hex(token)} and purpose = 'EMAIL_VERIFICATION' and used_at is null and expires_at > now() returning id, user_id`;
    if (!t) return false;
    await tx`update auth.users set email_confirmed_at = now() where id = ${t.user_id}`;
    return true;
  });
}

export async function authenticateLocal(email: string, password: string): Promise<{ userId: string } | { error: "INVALID" | "UNVERIFIED" }> {
  assertLocalProvider();
  const [u] = await withService((tx) => tx<{ id: string; ok: boolean; confirmed: boolean }[]>`
    select id, encrypted_password = crypt(${password}, encrypted_password) as ok, email_confirmed_at is not null as confirmed
    from auth.users where lower(email) = ${email.trim().toLowerCase()} and encrypted_password is not null`);
  if (!u || !u.ok) return { error: "INVALID" };
  if (!u.confirmed) return { error: "UNVERIFIED" };
  return { userId: u.id };
}

export async function requestPasswordReset(email: string) {
  assertLocalProvider();
  const [u] = await withService((tx) => tx<{ id: string; email: string }[]>`select id, email from auth.users where lower(email) = ${email.trim().toLowerCase()} and encrypted_password is not null`);
  if (u) {
    const token = await issueToken(u.id, "PASSWORD_RESET", 30);
    await getEmailProvider().send({ organizationId: null, to: u.email, subject: "Reset your ClinicFlow AI password", text: `Reset your password: ${env().NEXT_PUBLIC_APP_URL}/reset-password?token=${token} (valid for 30 minutes)`, purpose: "PASSWORD_RESET" });
  }
  return { ok: true };
}

export async function resetPassword(token: string, password: string) {
  assertLocalProvider();
  const pwError = validatePassword(password);
  if (pwError) throw new AppError("VALIDATION_FAILED", pwError);
  const ok = await withService(async (tx) => {
    const [t] = await tx<{ user_id: string }[]>`update private.auth_tokens set used_at = now()
      where token_hash = ${sha256Hex(token)} and purpose = 'PASSWORD_RESET' and used_at is null and expires_at > now() returning user_id`;
    if (!t) return false;
    await tx`update auth.users set encrypted_password = crypt(${password}, gen_salt('bf', 10)), email_confirmed_at = coalesce(email_confirmed_at, now()) where id = ${t.user_id}`;
    await tx`update private.auth_sessions set revoked_at = now() where user_id = ${t.user_id} and revoked_at is null`; // revoke all sessions
    return true;
  });
  if (!ok) throw new AppError("BAD_REQUEST", "This reset link is invalid or has expired.");
}
