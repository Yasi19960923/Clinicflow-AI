import { NextResponse, type NextRequest } from "next/server";
import { supabaseAuthConfigured, env } from "@/lib/env";
import { safeNextPath } from "@/lib/auth/redirect";

/**
 * Supabase Auth email-link landing route (sign-up confirmation, password recovery, magic links).
 * PKCE: exchanges `?code=` for a session; token-hash links: verifies `?token_hash=&type=`. The session cookies are
 * written by @supabase/ssr, then the user is sent to a same-origin `next` path only.
 * Implemented against @supabase/ssr; NOT live-tested in this repository.
 */
export async function GET(req: NextRequest) {
  const base = env().NEXT_PUBLIC_APP_URL;
  const next = safeNextPath(req.nextUrl.searchParams.get("next"), "/dashboard");
  if (!supabaseAuthConfigured()) return NextResponse.redirect(new URL("/login", base));
  const { createSupabaseServerClient } = await import("@/lib/auth/supabase");
  const supabase = await createSupabaseServerClient();
  const code = req.nextUrl.searchParams.get("code");
  const tokenHash = req.nextUrl.searchParams.get("token_hash");
  const type = req.nextUrl.searchParams.get("type");
  let ok = false;
  if (code && code.length <= 512) {
    ok = !(await supabase.auth.exchangeCodeForSession(code)).error;
  } else if (tokenHash && tokenHash.length <= 512 && (type === "signup" || type === "recovery" || type === "email" || type === "invite" || type === "magiclink" || type === "email_change")) {
    ok = !(await supabase.auth.verifyOtp({ token_hash: tokenHash, type })).error;
  }
  return NextResponse.redirect(new URL(ok ? next : "/login?error=link", base));
}
