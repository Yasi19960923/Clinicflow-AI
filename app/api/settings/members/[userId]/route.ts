import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { AppError } from "@/lib/api/errors";
import { writeAudit } from "@/features/audit/log";

const schema = z.object({ role: z.enum(["ADMIN", "MANAGER", "RECEPTIONIST", "AGENT", "CLINICIAN", "MARKETER", "VIEWER"]).optional(), status: z.enum(["ACTIVE", "SUSPENDED"]).optional() });

/** Role changes are audited; RLS additionally prevents self-modification and non-owner OWNER grants. */
export const PATCH = authed<{ userId: string }>({ permission: "team:manage" }, async (req, ctx, p) => {
  const b = await readJson(req, schema);
  if (p.userId === ctx.userId) throw new AppError("FORBIDDEN", "You cannot change your own role or status.");
  await withUser(ctx.userId, async (tx) => {
    const r = await tx`update organization_memberships set role = coalesce(${b.role ?? null}, role), status = coalesce(${b.status ?? null}, status)
      where organization_id = ${ctx.orgId} and user_id = ${p.userId} and role <> 'OWNER' returning id`;
    if (r.length === 0) throw new AppError("NOT_FOUND", "Member not found (owners cannot be changed here).");
    await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, "team.member_updated", "membership", p.userId, b, ctx.correlationId);
  });
  return ok({ updated: true });
});
