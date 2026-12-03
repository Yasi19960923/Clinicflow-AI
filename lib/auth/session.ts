import "server-only";
import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import { withService } from "@/lib/db";
import { sessionSecret, supabaseAuthConfigured } from "@/lib/env";

export const SESSION_COOKIE = "cf_session";
export const ORG_COOKIE = "cf_org";
const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12h

export type SessionUser = {
  userId: string;
  sessionId: string | null;
  provider: "local" | "supabase";
  /** Supabase Auth only: identity facts verified by `getUser()` (the local provider reads them from its own tables). */
  supabase?: { email: string | null; emailConfirmed: boolean; fullName: string | null };
};

function key() {
  return new TextEncoder().encode(sessionSecret());
}

export async function signSessionToken(userId: string, sessionId: string, ttlSeconds = SESSION_TTL_SECONDS) {
  return new SignJWT({ sid: sessionId })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setIssuer("clinicflow-ai")
    .setAudience("clinicflow-ai")
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(key());
}

export async function verifySessionToken(token: string): Promise<{ userId: string; sessionId: string } | null> {
  try {
    const { payload } = await jwtVerify(token, key(), { issuer: "clinicflow-ai", audience: "clinicflow-ai", algorithms: ["HS256"] });
    if (typeof payload.sub !== "string" || typeof payload.sid !== "string") return null;
    return { userId: payload.sub, sessionId: payload.sid };
  } catch {
    return null;
  }
}

/** Create a server-side session row and set the signed httpOnly cookie. */
export async function createSession(userId: string, ttlSeconds = SESSION_TTL_SECONDS) {
  const [row] = await withService((tx) => tx<{ id: string }[]>`
    insert into private.auth_sessions (user_id, expires_at) values (${userId}, now() + make_interval(secs => ${ttlSeconds})) returning id`);
  const token = await signSessionToken(userId, row!.id, ttlSeconds);
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: ttlSeconds,
  });
  return row!.id;
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) {
    const parsed = await verifySessionToken(token);
    if (parsed) await withService((tx) => tx`update private.auth_sessions set revoked_at = now() where id = ${parsed.sessionId}`);
  }
  jar.delete(SESSION_COOKIE);
  jar.delete(ORG_COOKIE);
  if (supabaseAuthConfigured()) {
    const { createSupabaseServerClient } = await import("@/lib/auth/supabase");
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
  }
}

/** Resolve the current user from the session cookie (validated server-side on every call). */
export async function getSessionUser(): Promise<SessionUser | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) {
    const parsed = await verifySessionToken(token);
    if (parsed) {
      const rows = await withService((tx) => tx<{ ok: boolean }[]>`
        select true as ok from private.auth_sessions
        where id = ${parsed.sessionId} and user_id = ${parsed.userId} and revoked_at is null and expires_at > now()`);
      if (rows.length > 0) return { userId: parsed.userId, sessionId: parsed.sessionId, provider: "local" };
    }
  }
  if (supabaseAuthConfigured()) {
    const { createSupabaseServerClient } = await import("@/lib/auth/supabase");
    const supabase = await createSupabaseServerClient();
    const { data } = await supabase.auth.getUser(); // validates the JWT with Supabase Auth
    if (data.user) {
      const meta = (data.user.user_metadata ?? {}) as Record<string, unknown>;
      return {
        userId: data.user.id,
        sessionId: null,
        provider: "supabase",
        supabase: { email: data.user.email ?? null, emailConfirmed: Boolean(data.user.email_confirmed_at), fullName: typeof meta.full_name === "string" ? meta.full_name : null },
      };
    }
  }
  return null;
}
