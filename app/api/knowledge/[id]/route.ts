import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { AppError, forbidden, notFound } from "@/lib/api/errors";
import { can } from "@/lib/permissions";
import { writeAudit } from "@/features/audit/log";
import { emitEvent } from "@/features/automations/outbox";
import { normalizeDocument } from "@/features/knowledge-base/chunking";
import { runDueJobs } from "@/features/automations/worker";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("edit"), title: z.string().trim().min(2).max(200), body: z.string().min(1).max(50_000) }),
  z.object({ action: z.literal("submit") }),
  z.object({ action: z.literal("publish") }),
  z.object({ action: z.literal("archive") }),
]);

/**
 * Document workflow: edit (creates a new version; a published document returns
 * to DRAFT and is removed from retrieval until re-approved) → submit for review
 * → publish (managers only; triggers the Knowledge Sync workflow) → archive.
 */
export const PATCH = authed<{ id: string }>({ permission: "knowledge:write" }, async (req, ctx, p) => {
  const b = await readJson(req, schema, 80_000);
  if ((b.action === "publish" || b.action === "archive") && !can(ctx.role, "knowledge:publish")) throw forbidden("Only managers can publish or archive knowledge.");
  await withUser(ctx.userId, async (tx) => {
    const [d] = await tx<{ status: string; current_version: number }[]>`select status, current_version from knowledge_documents where id = ${p.id} and organization_id = ${ctx.orgId} for update`;
    if (!d) throw notFound("Document");
    if (b.action === "edit") {
      if (d.status === "ARCHIVED") throw new AppError("CONFLICT", "Archived documents cannot be edited.");
      const v = d.current_version + 1;
      const body = normalizeDocument(b.body);
      await tx`update knowledge_documents set title = ${b.title}, body = ${body}, current_version = ${v}, status = 'DRAFT', index_status = 'NOT_INDEXED' where id = ${p.id}`;
      await tx`update knowledge_chunks set is_active = false where document_id = ${p.id}`;
      await tx`insert into knowledge_document_versions (organization_id, document_id, version, title, body, status, edited_by) values (${ctx.orgId}, ${p.id}, ${v}, ${b.title}, ${body}, 'DRAFT', ${ctx.userId})`;
    } else if (b.action === "submit") {
      if (d.status !== "DRAFT") throw new AppError("CONFLICT", "Only drafts can be submitted for review.");
      await tx`update knowledge_documents set status = 'IN_REVIEW' where id = ${p.id}`;
    } else if (b.action === "publish") {
      if (!["DRAFT", "IN_REVIEW"].includes(d.status)) throw new AppError("CONFLICT", "Document is not awaiting publication.");
      await tx`update knowledge_documents set status = 'PUBLISHED', approved_by = ${ctx.userId}, published_at = now(), index_status = 'PENDING' where id = ${p.id}`;
      await tx`update knowledge_document_versions set status = 'PUBLISHED' where document_id = ${p.id} and version = ${d.current_version}`;
      await emitEvent(tx, { orgId: ctx.orgId, type: "knowledge.published", aggregateType: "knowledge_document", aggregateId: p.id, payload: { documentId: p.id }, idempotencyKey: `knowledge.published:${p.id}:v${d.current_version}`, correlationId: ctx.correlationId });
    } else {
      await tx`update knowledge_documents set status = 'ARCHIVED', index_status = 'NOT_INDEXED' where id = ${p.id}`;
      await tx`update knowledge_chunks set is_active = false where document_id = ${p.id}`;
    }
    await writeAudit(tx, ctx.orgId, { userId: ctx.userId }, `knowledge.${b.action}`, "knowledge_document", p.id, { version: d.current_version }, ctx.correlationId);
  });
  // Built-in executor: index immediately after publication (the job is idempotent).
  if (b.action === "publish") await runDueJobs({ orgId: ctx.orgId, limit: 10 });
  return ok({ updated: true });
});
