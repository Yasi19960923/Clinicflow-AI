/**
 * v0.5.0 knowledge-base compatibility: vectors are only compared within one embedding space (provider, model,
 * dimensions, version), a provider switch re-indexes documents safely, and the mock keeps working without a key.
 * The "OpenAI" provider here is a stand-in that declares the OpenAI space but returns mock vectors (no network): even
 * numerically identical vectors must not be matched across spaces.
 */
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, withService } from "@/lib/db";
import { MOCK_EMBEDDING_SPACE, MockEmbeddingProvider, mockEmbed, OPENAI_EMBEDDING_VERSION, type EmbeddingProvider } from "@/features/knowledge-base/embeddings";
import { searchKnowledge } from "@/features/knowledge-base/retrieval";
import { indexDocument } from "@/features/knowledge-base/indexing";
import { enqueueStaleReindex, staleDocuments } from "@/features/knowledge-base/rebuild";
import { runDueJobs } from "@/features/automations/worker";
import { orgBySlug } from "../support/fixtures";

afterAll(closeDb);

const OPENAI_SPACE = { provider: "openai" as const, model: "text-embedding-3-small", dimensions: 1536, version: OPENAI_EMBEDDING_VERSION };
const fakeOpenAiSpace: EmbeddingProvider = {
  name: "openai", model: OPENAI_SPACE.model, space: OPENAI_SPACE,
  async embed(texts) {
    return { vectors: texts.map(mockEmbed), inputTokens: 0 };
  },
};
const mock = new MockEmbeddingProvider();

describe("knowledge embedding spaces", () => {
  it("records provider, model, dimensions and version on every seeded chunk", async () => {
    const org = await orgBySlug("nova-aesthetic-clinic");
    const rows = await withService((tx) => tx<{ p: string; m: string; d: number; v: string; n: number }[]>`
      select embedding_provider as p, embedding_model as m, embedding_dimensions as d, embedding_version as v, count(*)::int as n
      from knowledge_chunks where organization_id = ${org} group by 1, 2, 3, 4`);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ p: "mock", m: MOCK_EMBEDDING_SPACE.model, d: 1536, v: MOCK_EMBEDDING_SPACE.version });
  });

  it("never treats mock vectors as OpenAI vectors, even when the numbers are identical", async () => {
    const org = await orgBySlug("nova-aesthetic-clinic");
    const viaMock = await withService((tx) => searchKnowledge(tx, org, "What are your opening hours?", mock));
    expect(viaMock[0]?.method).toBe("vector");
    const viaOpenAi = await withService((tx) => searchKnowledge(tx, org, "What are your opening hours?", fakeOpenAiSpace));
    expect(viaOpenAi.every((r) => r.method === "keyword")).toBe(true); // falls back to keyword; no cross-space comparison
    expect(viaOpenAi.length).toBeGreaterThan(0);
  });

  it("detects documents to rebuild after a provider switch, enqueues them idempotently, and re-indexes safely", async () => {
    const org = await orgBySlug("crescent-dental-studio");
    const published = await withService((tx) => tx<{ id: string; title: string }[]>`select id, title from knowledge_documents where organization_id = ${org} and status = 'PUBLISHED' order by title`);
    expect(published.length).toBeGreaterThan(0);
    expect(await withService((tx) => staleDocuments(tx, org, MOCK_EMBEDDING_SPACE))).toHaveLength(0);
    expect(await withService((tx) => staleDocuments(tx, org, OPENAI_SPACE))).toHaveLength(published.length);

    // Switch one document to the OpenAI space (stand-in provider), then check both directions.
    const doc = published[0]!;
    const r = await indexDocument(org, doc.id, fakeOpenAiSpace);
    expect(r.space).toBe(`openai:text-embedding-3-small:1536:${OPENAI_EMBEDDING_VERSION}`);
    const viaOpenAi = await withService((tx) => searchKnowledge(tx, org, doc.title, fakeOpenAiSpace));
    expect(viaOpenAi.some((x) => x.method === "vector" && x.documentId === doc.id)).toBe(true);
    expect((await withService((tx) => staleDocuments(tx, org, MOCK_EMBEDDING_SPACE))).map((d) => d.id)).toEqual([doc.id]);

    // The scheduler path: enqueue once (idempotent), run, and the document is back in the organization's space (mock:
    // no key is configured in tests), with exactly one active set of chunks.
    expect(await withService((tx) => enqueueStaleReindex(tx, org, MOCK_EMBEDDING_SPACE))).toBe(1);
    expect(await withService((tx) => enqueueStaleReindex(tx, org, MOCK_EMBEDDING_SPACE))).toBe(0);
    await runDueJobs({ orgId: org, limit: 20 });
    expect(await withService((tx) => staleDocuments(tx, org, MOCK_EMBEDDING_SPACE))).toHaveLength(0);
    const [active] = await withService((tx) => tx<{ spaces: number; versions: number }[]>`
      select count(distinct embedding_provider)::int as spaces, count(distinct document_version)::int as versions
      from knowledge_chunks where document_id = ${doc.id} and is_active`);
    expect(active).toEqual({ spaces: 1, versions: 1 });
  });

  it("can rebuild a space that was used before (mock → OpenAI → mock → OpenAI)", async () => {
    const org = await orgBySlug("crescent-dental-studio");
    const [doc] = await withService((tx) => tx<{ id: string }[]>`select id from knowledge_documents where organization_id = ${org} and status = 'PUBLISHED' order by title desc limit 1`);
    const openAiJobs = async () => {
      const [r] = await withService((tx) => tx<{ n: number }[]>`select count(*)::int as n from jobs
        where organization_id = ${org} and dedup_key like ${`knowledge_reindex:${doc!.id}:%:openai:%`}`);
      return r!.n;
    };
    const before = await openAiJobs();
    await withService((tx) => enqueueStaleReindex(tx, org, OPENAI_SPACE)); // first switch to OpenAI
    expect(await openAiJobs()).toBe(before + 1);
    await indexDocument(org, doc!.id, fakeOpenAiSpace); // ...which indexes it in the OpenAI space
    await withService((tx) => enqueueStaleReindex(tx, org, MOCK_EMBEDDING_SPACE)); // back to mock
    await runDueJobs({ orgId: org, limit: 50 });
    expect((await withService((tx) => staleDocuments(tx, org, MOCK_EMBEDDING_SPACE))).map((d) => d.id)).not.toContain(doc!.id);
    // Switching to OpenAI again must enqueue a new rebuild (the first job's key is not reused), exactly once.
    await withService((tx) => enqueueStaleReindex(tx, org, OPENAI_SPACE));
    await withService((tx) => enqueueStaleReindex(tx, org, OPENAI_SPACE));
    expect(await openAiJobs()).toBe(before + 2);
  });

  it("rejects a chunk whose recorded space does not match its vector", async () => {
    const org = await orgBySlug("crescent-dental-studio");
    const [doc] = await withService((tx) => tx<{ id: string; v: number }[]>`select id, current_version as v from knowledge_documents where organization_id = ${org} limit 1`);
    const vec = `[${mockEmbed("x").map((n) => n.toFixed(6)).join(",")}]`;
    await expect(withService((tx) => tx`insert into knowledge_chunks (organization_id, document_id, document_version, chunk_index, content, language, embedding,
        embedding_model, embedding_provider, embedding_dimensions, embedding_version)
      values (${org}, ${doc!.id}, ${doc!.v}, 999, 'x', 'en', ${vec}::vector, 'm', 'bogus', 1536, 'v1')`)).rejects.toThrow(/knowledge_chunks_embedding_space_check/);
    await expect(withService((tx) => tx`insert into knowledge_chunks (organization_id, document_id, document_version, chunk_index, content, language, embedding,
        embedding_model, embedding_provider, embedding_dimensions, embedding_version)
      values (${org}, ${doc!.id}, ${doc!.v}, 999, 'x', 'en', ${vec}::vector, 'm', 'mock', 768, 'v1')`)).rejects.toThrow(/knowledge_chunks_embedding_space_check/);
  });
});
