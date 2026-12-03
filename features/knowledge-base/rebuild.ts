import type { Tx } from "@/lib/db";
import { enqueueJob } from "@/features/automations/outbox";
import { spaceKey, type EmbeddingSpace } from "@/features/knowledge-base/embeddings";

/**
 * Safe knowledge-index rebuild after an organization's embedding provider changes (mock ↔ OpenAI, a new model or a
 * new embedding version). Retrieval never mixes spaces, so until a document is re-indexed its query falls back to
 * keyword search — answers keep working, nothing is compared across spaces. Re-indexing a document swaps its chunks
 * for the current version in one transaction (indexDocument), and every paid embedding goes through the spend ledger.
 */
export async function staleDocuments(tx: Tx, orgId: string, space: EmbeddingSpace): Promise<Array<{ id: string; version: number; generation: string }>> {
  // generation identifies the document's current index (when its active chunks for this version were written, or
  // "none"). It changes whenever the index is rebuilt, so a space used before (mock → OpenAI → mock → OpenAI) can be
  // rebuilt again, while repeated scheduler ticks before the rebuild runs still map to one job.
  return tx<Array<{ id: string; version: number; generation: string }>>`
    select d.id, d.current_version as version,
      coalesce((select to_char(max(c.created_at) at time zone 'UTC', 'YYYYMMDDHH24MISSUS') from knowledge_chunks c
                where c.document_id = d.id and c.document_version = d.current_version and c.is_active), 'none') as generation
    from knowledge_documents d
    where d.organization_id = ${orgId} and d.status = 'PUBLISHED' and (d.expires_at is null or d.expires_at > now())
      and not exists (
        select 1 from knowledge_chunks c
        where c.organization_id = d.organization_id and c.document_id = d.id and c.document_version = d.current_version and c.is_active
          and c.embedding_provider = ${space.provider} and c.embedding_model = ${space.model}
          and c.embedding_dimensions = ${space.dimensions} and c.embedding_version = ${space.version})
    order by d.created_at`;
}

/** Enqueue one knowledge_index job per stale document (idempotent per document version, current index generation and target space). */
export async function enqueueStaleReindex(tx: Tx, orgId: string, space: EmbeddingSpace): Promise<number> {
  let n = 0;
  for (const d of await staleDocuments(tx, orgId, space)) {
    const id = await enqueueJob(tx, {
      orgId, jobType: "knowledge_index", workflowKey: "wf12_knowledge_sync", payload: { documentId: d.id, reason: "embedding_space_changed" },
      dedupKey: `knowledge_reindex:${d.id}:v${d.version}:g${d.generation}:${spaceKey(space)}`,
    });
    if (id) n++;
  }
  return n;
}
