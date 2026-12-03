import { withService } from "@/lib/db";
import { chunkDocument } from "@/features/knowledge-base/chunking";
import { spaceKey, toPgVector, type EmbeddingProvider } from "@/features/knowledge-base/embeddings";
import { getEmbeddingProvider } from "@/features/knowledge-base/openai-embeddings";
import { liveAccessFor } from "@/features/ai-agent/live-access";
import { estimateCostMicroUsd } from "@/lib/openai/client";

/**
 * (Re)index a PUBLISHED document: chunk, embed, insert chunks for the current
 * version and deactivate chunks from older versions. Unpublished or archived
 * documents have all chunks deactivated.
 */
export async function indexDocument(orgId: string, documentId: string, override?: EmbeddingProvider): Promise<{ chunks: number; model: string; space: string }> {
  // The organization's live-AI decision picks the provider, so its index matches its query embeddings.
  const provider = override ?? getEmbeddingProvider(await withService((tx) => liveAccessFor(tx, orgId)));
  const space = spaceKey(provider.space);
  const [doc] = await withService((tx) => tx<{ id: string; title: string; body: string; status: string; current_version: number; language: string }[]>`
    select id, title, body, status, current_version, language from knowledge_documents where id = ${documentId} and organization_id = ${orgId}`);
  if (!doc) return { chunks: 0, model: provider.model, space };
  if (doc.status !== "PUBLISHED") {
    await withService((tx) => tx`update knowledge_chunks set is_active = false where document_id = ${doc.id}`);
    await withService((tx) => tx`update knowledge_documents set index_status = 'NOT_INDEXED' where id = ${doc.id}`);
    return { chunks: 0, model: provider.model, space };
  }
  const chunks = chunkDocument(`${doc.title}\n\n${doc.body}`);
  // A live embedding is admitted by the shared spend ledger; a refusal (cap reached, unpriced model) throws and the job retries later.
  const { vectors, inputTokens } = chunks.length ? await provider.embed(chunks, { orgId }) : { vectors: [], inputTokens: 0 };
  await withService(async (tx) => {
    await tx`delete from knowledge_chunks where document_id = ${doc.id} and document_version = ${doc.current_version}`;
    for (let i = 0; i < chunks.length; i++) {
      await tx`insert into knowledge_chunks (organization_id, document_id, document_version, chunk_index, content, language, embedding,
          embedding_model, embedding_provider, embedding_dimensions, embedding_version)
        values (${orgId}, ${doc.id}, ${doc.current_version}, ${i}, ${chunks[i]!}, ${doc.language}, ${toPgVector(vectors[i]!)}::vector,
          ${provider.space.model}, ${provider.space.provider}, ${provider.space.dimensions}, ${provider.space.version})`;
    }
    await tx`update knowledge_chunks set is_active = (document_version = ${doc.current_version}) where document_id = ${doc.id}`;
    await tx`update knowledge_documents set index_status = 'INDEXED' where id = ${doc.id}`;
    if (provider.name === "openai") {
      const cost = estimateCostMicroUsd(provider.model, inputTokens, 0);
      await tx`insert into ai_usage_events (organization_id, provider, model, kind, input_tokens, output_tokens, estimated_cost_micro_usd, pricing_assumption, usage_source)
        values (${orgId}, 'openai', ${provider.model}, 'EMBEDDING', ${inputTokens}, 0, ${cost.microUsd}, ${tx.json(cost.assumption as never)}, 'PROVIDER_REPORTED')`;
    }
  });
  return { chunks: chunks.length, model: provider.model, space };
}
