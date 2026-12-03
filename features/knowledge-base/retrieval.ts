import type { Tx } from "@/lib/db";
import { tokenize, toPgVector, type EmbeddingProvider } from "@/features/knowledge-base/embeddings";

export type RetrievedChunk = { chunkId: string; documentId: string; title: string; category: string; content: string; score: number; method: "vector" | "keyword" };

/**
 * Organization-scoped retrieval over PUBLISHED, non-expired documents only.
 * Vector similarity (pgvector cosine) with a keyword (tsvector) fallback.
 * Chunk content is untrusted data and is passed to the model as quoted context.
 */
export async function searchKnowledge(tx: Tx, orgId: string, query: string, provider: EmbeddingProvider, opts: { limit?: number; minScore?: number; correlationId?: string | null } = {}): Promise<RetrievedChunk[]> {
  const limit = Math.min(opts.limit ?? 4, 10);
  const minScore = opts.minScore ?? 0.12;
  const q = query.slice(0, 500);
  let results: RetrievedChunk[] = [];
  try {
    // A refused or failed paid embedding (e.g. spend cap reached) falls back to keyword search below.
    const { vectors } = await provider.embed([q], { orgId, correlationId: opts.correlationId ?? null });
    const vec = toPgVector(vectors[0]!);
    results = (await tx<Array<{ id: string; document_id: string; title: string; category: string; content: string; score: number }>>`
      select c.id, c.document_id, d.title, d.category, c.content, 1 - (c.embedding <=> ${vec}::vector) as score
      from knowledge_chunks c join knowledge_documents d on d.id = c.document_id and d.organization_id = c.organization_id
      where c.organization_id = ${orgId} and c.is_active and d.status = 'PUBLISHED' and c.document_version = d.current_version
        and (d.expires_at is null or d.expires_at > now())
        -- same embedding space only: mock and OpenAI vectors are never compared with each other
        and c.embedding_provider = ${provider.space.provider} and c.embedding_model = ${provider.space.model}
        and c.embedding_dimensions = ${provider.space.dimensions} and c.embedding_version = ${provider.space.version}
      order by c.embedding <=> ${vec}::vector
      limit ${limit}`)
      .filter((r) => r.score >= minScore)
      .map((r) => ({ chunkId: r.id, documentId: r.document_id, title: r.title, category: r.category, content: r.content, score: Number(r.score), method: "vector" as const }));
  } catch {
    results = [];
  }
  // Keyword fallback: OR of sanitized tokens (letters/digits only — no tsquery operators from user input).
  const stop = new Set(tokenize("the a an and or of to in is are for on at with what do does you your can how please about").concat(["هل", "ما", "في", "من", "على", "عن"]));
  const words = [...new Set(q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !stop.has(w)))].slice(0, 12);
  const orQuery = words.map((w) => `${w}:*`).join(" | ");
  if (results.length === 0 && orQuery) {
    results = (await tx<Array<{ id: string; document_id: string; title: string; category: string; content: string; score: number }>>`
      select c.id, c.document_id, d.title, d.category, c.content, ts_rank(c.search_tsv, to_tsquery('simple', ${orQuery})) as score
      from knowledge_chunks c join knowledge_documents d on d.id = c.document_id and d.organization_id = c.organization_id
      where c.organization_id = ${orgId} and c.is_active and d.status = 'PUBLISHED' and c.document_version = d.current_version
        and (d.expires_at is null or d.expires_at > now())
        and c.search_tsv @@ to_tsquery('simple', ${orQuery})
      order by score desc limit ${limit}`)
      .map((r) => ({ chunkId: r.id, documentId: r.document_id, title: r.title, category: r.category, content: r.content, score: Number(r.score), method: "keyword" as const }));
  }
  return results;
}
