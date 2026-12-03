import { z } from "zod";
import { cookies } from "next/headers";
import { publicHandler, ok, readJson, assertSameOrigin } from "@/lib/api/handler";
import { withService } from "@/lib/db";
import { AppError } from "@/lib/api/errors";
import { getSessionUser, ORG_COOKIE } from "@/lib/auth/session";
import { sha256Hex } from "@/lib/security/crypto";
import { writeAudit } from "@/features/audit/log";

const schema = z.object({ token: z.string().min(20).max(200) });

/** Accept an invitation as the signed-in user. The invitation email must match the account email. */
export const POST = publicHandler(async (req) => {
  assertSameOrigin(req);
  const user = await getSessionUser();
  if (!user) throw new AppError("UNAUTHENTICATED", "Sign in or create an account with the invited email first.");
  const b = await readJson(req, schema, 2048);
  const orgId = await withService(async (tx) => {
    const [inv] = await tx<{ id: string; organization_id: string; email: string; role: string }[]>`select id, organization_id, email, role from organization_invitations where token_hash = ${sha256Hex(b.token)} and status = 'PENDING' and expires_at > now() for update`;
    if (!inv) throw new AppError("BAD_REQUEST", "This invitation is invalid or has expired.");
    // Supabase Auth: the verified email comes from getUser() (the app never reads the hosted auth schema).
    // Local provider: its own confirmed users table.
    const email = user.provider === "supabase"
      ? (user.supabase?.emailConfirmed ? user.supabase.email : null)
      : (await tx<{ email: string }[]>`select email from auth.users where id = ${user.userId} and email_confirmed_at is not null`)[0]?.email ?? null;
    if (!email || email.toLowerCase() !== inv.email.toLowerCase()) throw new AppError("FORBIDDEN", "This invitation was sent to a different email address.");
    await tx`insert into organization_memberships (organization_id, user_id, role) values (${inv.organization_id}, ${user.userId}, ${inv.role}) on conflict (organization_id, user_id) do update set role = excluded.role, status = 'ACTIVE'`;
    await tx`update organization_invitations set status = 'ACCEPTED', accepted_at = now() where id = ${inv.id}`;
    await writeAudit(tx, inv.organization_id, { userId: null, type: "SYSTEM" }, "team.invitation_accepted", "invitation", inv.id, { role: inv.role });
    return inv.organization_id;
  });
  (await cookies()).set(ORG_COOKIE, orgId, { httpOnly: true, sameSite: "lax", path: "/", secure: process.env.NODE_ENV === "production" });
  return ok({ redirect: "/dashboard" });
});
