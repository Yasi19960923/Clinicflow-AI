-- v0.5.0: record the embedding "space" of every knowledge chunk (provider, model, dimensions, version), so vectors from
-- the deterministic mock embedder are never compared with OpenAI vectors (same dimension count, unrelated meaning).
-- Retrieval only matches chunks of the querying provider's space; documents indexed in another space are re-indexed
-- by the scheduler (features/knowledge-base/rebuild.ts). Forward-only and additive.

alter table public.knowledge_chunks
  add column embedding_provider text,
  add column embedding_dimensions integer,
  add column embedding_version text;

-- Backfill: before v0.5.0 the mock model name was the only marker.
update public.knowledge_chunks
set embedding_provider = case when embedding_model like 'mock-%' then 'mock' else 'openai' end,
    embedding_dimensions = vector_dims(embedding),
    embedding_version = case when embedding_model like 'mock-%' then 'mock-hash-v1' else 'openai-v1' end
where embedding is not null;

alter table public.knowledge_chunks
  add constraint knowledge_chunks_embedding_space_check check (
    embedding is null or (
      embedding_provider in ('mock', 'openai')
      and embedding_model is not null and length(embedding_model) between 1 and 100
      and embedding_dimensions = vector_dims(embedding)
      and embedding_version is not null and length(embedding_version) between 1 and 40
    )
  );

create index knowledge_chunks_space_idx on public.knowledge_chunks
  (organization_id, embedding_provider, embedding_model, embedding_dimensions, embedding_version) where is_active;
