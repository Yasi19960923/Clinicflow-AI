import { withService, type Tx } from "@/lib/db";
import { chunkDocument } from "@/features/knowledge-base/chunking";
import { spaceKey, toPgVector, type EmbeddingProvider, type EmbeddingSpace } from "@/features/knowledge-base/embeddings";
import { getEmbeddingProvider } from "@/features/knowledge-base/openai-embeddings";
import { liveAccessFor } from "@/features/ai-agent/live-access";
import { estimateCostMicroUsd } from "@/lib/openai/client";

type Doc = { id: string; title: string; body: string; status: string; current_version: number; language: string; index_status: string };
export type IndexResult = { chunks: number; model: string; space: string };

/** How many times a document may change under one indexing run before the job gives up and is retried later. */
export const MAX_INDEX_ATTEMPTS = 3;

export class KnowledgeDocumentChangingError extends Error {
  constructor(documentId: string) {
    super(`knowledge document ${documentId} changed during indexing ${MAX_INDEX_ATTEMPTS} times; the job will retry`);
    this.name = "KnowledgeDocumentChangingError";
  }
}

const readDoc = async (tx: Tx, orgId: string, documentId: string, lock: boolean) => (await tx<Doc[]>`
  select id, title, body, status, current_version, language, index_status from knowledge_documents
  where id = ${documentId} and organization_id = ${orgId} ${lock ? tx`for update` : tx``}`)[0];

const sameContent = (a: Doc, b: Doc) =>
  a.current_version === b.current_version && a.title === b.title && a.body === b.body && a.language === b.language;

/**
 * True when the document's index already is exactly `chunks` for its current version in `space`: its active chunks,
 * in order, are the expected chunks of the current version in that space, and nothing else of the document is active.
 */
async function indexIsCurrent(tx: Tx, doc: Doc, chunks: string[], space: EmbeddingSpace): Promise<boolean> {
  const active = await tx<{ chunk_index: number; content: string; current: boolean }[]>`
    select chunk_index, content,
      (document_version = ${doc.current_version} and embedding_provider = ${space.provider} and embedding_model = ${space.model}
        and embedding_dimensions = ${space.dimensions} and embedding_version = ${space.version}) as current
    from knowledge_chunks where document_id = ${doc.id} and is_active order by chunk_index`;
  return active.length === chunks.length && active.every((c, i) => c.current && c.chunk_index === i && c.content === chunks[i]);
}

async function deactivate(tx: Tx, documentId: string) {
  await tx`update knowledge_chunks set is_active = false where document_id = ${documentId} and is_active`;
  await tx`update knowledge_documents set index_status = 'NOT_INDEXED' where id = ${documentId}`;
}

/**
 * (Re)index a document: chunk and embed a PUBLISHED document's current version, swap its chunks in one transaction
 * and deactivate chunks of older versions. A document that is not published has every chunk deactivated.
 *
 * Safe under concurrency, retries and edits. The publish event and the scheduler's stale scan can enqueue two jobs
 * for one document, an executor such as n8n can run them at the same time, and an editor can change the document
 * while its embedding is in flight:
 *  - Embedding (possibly a paid network call) runs without any lock. Writing runs under the document's row lock
 *    (`select … for update`, the lock the document editor takes too), so the writers of one document are serialized
 *    and never collide on the chunk unique key.
 *  - Under that lock the document is read again. If it was unpublished meanwhile, its chunks are deactivated. If its
 *    content or version changed, the stale vectors are discarded and the new content is embedded, at most
 *    MAX_INDEX_ATTEMPTS times; then the job fails and is retried later, leaving the existing index untouched.
 *  - If the index already matches (a concurrent job or an earlier attempt got there first), nothing is rewritten,
 *    and a retry that finds the index current makes no embedding call at all.
 * Every write is one all-or-nothing transaction: a failure leaves the previous index, never a partial one.
 */
export async function indexDocument(orgId: string, documentId: string, override?: EmbeddingProvider): Promise<IndexResult> {
  // The organization's live-AI decision picks the provider, so its index matches its query embeddings.
  const provider = override ?? getEmbeddingProvider(await withService((tx) => liveAccessFor(tx, orgId)));
  const result = (chunks: number): IndexResult => ({ chunks, model: provider.model, space: spaceKey(provider.space) });

  for (let attempt = 1; attempt <= MAX_INDEX_ATTEMPTS; attempt++) {
    const doc = await withService((tx) => readDoc(tx, orgId, documentId, false));
    if (!doc) return result(0);
    if (doc.status !== "PUBLISHED") {
      await withService(async (tx) => {
        const cur = await readDoc(tx, orgId, documentId, true);
        if (cur && cur.status !== "PUBLISHED") await deactivate(tx, documentId);
      });
      // A document re-published in the meantime has its own knowledge.published job.
      return result(0);
    }
    const chunks = chunkDocument(`${doc.title}\n\n${doc.body}`);
    if (doc.index_status === "INDEXED" && (await withService((tx) => indexIsCurrent(tx, doc, chunks, provider.space)))) return result(chunks.length);

    // A live embedding is admitted by the shared spend ledger; a refusal (cap reached, unpriced model) throws and the job retries later.
    const { vectors, inputTokens } = chunks.length ? await provider.embed(chunks, { orgId }) : { vectors: [], inputTokens: 0 };

    const outcome = await withService(async (tx) => {
      const cur = await readDoc(tx, orgId, documentId, true);
      // The embedding was made (and paid for) whatever happens next, so its usage is recorded in every outcome.
      if (cur && provider.name === "openai" && chunks.length) {
        const cost = estimateCostMicroUsd(provider.model, inputTokens, 0);
        await tx`insert into ai_usage_events (organization_id, provider, model, kind, input_tokens, output_tokens, estimated_cost_micro_usd, pricing_assumption, usage_source)
          values (${orgId}, 'openai', ${provider.model}, 'EMBEDDING', ${inputTokens}, 0, ${cost.microUsd}, ${tx.json(cost.assumption as never)}, 'PROVIDER_REPORTED')`;
      }
      if (!cur) return "gone" as const;
      if (cur.status !== "PUBLISHED") {
        await deactivate(tx, documentId);
        return "unpublished" as const;
      }
      if (!sameContent(cur, doc)) return "changed" as const;
      if (!(await indexIsCurrent(tx, cur, chunks, provider.space))) {
        await tx`delete from knowledge_chunks where document_id = ${doc.id} and document_version = ${doc.current_version}`;
        for (let i = 0; i < chunks.length; i++) {
          await tx`insert into knowledge_chunks (organization_id, document_id, document_version, chunk_index, content, language, embedding,
              embedding_model, embedding_provider, embedding_dimensions, embedding_version)
            values (${orgId}, ${doc.id}, ${doc.current_version}, ${i}, ${chunks[i]!}, ${doc.language}, ${toPgVector(vectors[i]!)}::vector,
              ${provider.space.model}, ${provider.space.provider}, ${provider.space.dimensions}, ${provider.space.version})`;
        }
        await tx`update knowledge_chunks set is_active = (document_version = ${doc.current_version}) where document_id = ${doc.id}`;
      }
      await tx`update knowledge_documents set index_status = 'INDEXED' where id = ${doc.id}`;
      return "indexed" as const;
    });
    if (outcome === "indexed") return result(chunks.length);
    if (outcome !== "changed") return result(0);
  }
  throw new KnowledgeDocumentChangingError(documentId);
}
