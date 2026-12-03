import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { writeAudit } from "@/features/audit/log";
import { normalizeDocument } from "@/features/knowledge-base/chunking";

const KB_CATEGORIES = ["CLINIC_INFORMATION", "BRANCH_LOCATIONS", "OPENING_HOURS", "SERVICES", "ADMIN_FAQ", "PRICING", "CONSULTATION_POLICY", "BOOKING_POLICY", "CANCELLATION_POLICY", "CONTACT_DETAILS", "PATIENT_INFORMATION"] as const;
const schema = z.object({ title: z.string().trim().min(2).max(200), category: z.enum(KB_CATEGORIES), language: z.enum(["en", "ar"]), body: z.string().min(1).max(50_000), expiresAt: z.string().datetime().nullable().optional() });

export const GET = authed({}, async (_req, ctx) => ok(await withUser(ctx.userId, (tx) => tx`select id, title, category, language, status, current_version, updated_at from knowledge_documents where organization_id = ${ctx.orgId} order by updated_at desc`)));

/** New documents are always created as DRAFT (never auto-published). Markdown/plain text only. */
export const POST = authed({ permission: "knowledge:write" }, async (req, ctx) => {
  const b = await readJson(req, schema, 80_000);
  const body = normalizeDocument(b.body);
  const doc = await withUser(ctx.userId, async (tx) => {
    const [d] = await tx<{ id: string }[]>`insert into knowledge_documents (organization_id, title, category, language, status, body, expires_at, created_by)
      values (${ctx.orgId}, ${b.title}, ${b.category}, ${b.language}, 'DRAFT', ${body}, ${b.expiresAt ? new Date(b.expiresAt) : null}, ${ctx.userId}) returning id`;
    await tx`insert into knowledge_document_versions (organization_id, document_id, version, title, body, status, edited_by) values (${ctx.orgId}, ${d!.id}, 1, ${b.title}, ${body}, 'DRAFT', ${ctx.userId})`;
    await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, "knowledge.created", "knowledge_document", d!.id, {}, ctx.correlationId);
    return d;
  });
  return ok(doc, { status: 201 });
});

/** Upper bound for serverless platforms (Vercel): model calls, sandbox seeding or job batches. */
export const maxDuration = 60;
