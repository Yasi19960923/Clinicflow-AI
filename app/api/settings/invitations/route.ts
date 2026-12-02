import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { env } from "@/lib/env";
import { randomToken, sha256Hex } from "@/lib/security/crypto";
import { getEmailProvider } from "@/integrations/email/provider";
import { writeAudit } from "@/features/audit/log";

const schema = z.object({ email: z.string().email().max(254), role: z.enum(["ADMIN", "MANAGER", "RECEPTIONIST", "AGENT", "CLINICIAN", "MARKETER", "VIEWER"]) });

/** Invitation-based onboarding: single-use hashed token, 7-day expiry, delivered via the email provider (mock outbox in demo). */
export const POST = authed({ permission: "team:manage", rateLimit: { limit: 20, windowSeconds: 3600 } }, async (req, ctx) => {
  const b = await readJson(req, schema);
  const token = randomToken();
  await withUser(ctx.userId, async (tx) => {
    await tx`update organization_invitations set status = 'REVOKED' where organization_id = ${ctx.orgId} and lower(email) = lower(${b.email}) and status = 'PENDING'`;
    await tx`insert into organization_invitations (organization_id, email, role, token_hash, invited_by, expires_at) values (${ctx.orgId}, ${b.email.toLowerCase()}, ${b.role}, ${sha256Hex(token)}, ${ctx.userId}, now() + interval '7 days')`;
    await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, "team.invited", "invitation", null, { role: b.role }, ctx.correlationId);
  });
  await getEmailProvider().send({ organizationId: ctx.orgId, to: b.email, subject: `You're invited to ${ctx.org.organizationName} on ClinicFlow AI`, text: `Accept your invitation: ${env().NEXT_PUBLIC_APP_URL}/invite?token=${token} (expires in 7 days)`, purpose: "INVITATION" });
  return ok({ invited: true }, { status: 201 });
});
