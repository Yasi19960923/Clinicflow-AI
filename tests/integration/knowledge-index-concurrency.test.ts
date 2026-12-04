/**
 * knowledge_index under concurrency, retries and edits (features/knowledge-base/indexing.ts). The publish event and the
 * scheduler's stale scan can enqueue two jobs for one document, and a concurrent executor (n8n) can run them at the
 * same time; editors can change or unpublish a document while its embedding is in flight. None of this may produce an
 * error, a partial index, chunks of two versions, or an index that does not match the document.
 * The provider declares the mock space and returns mock vectors; hooks let a test act while "embedding" is in flight.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, withService } from "@/lib/db";
import { chunkDocument } from "@/features/knowledge-base/chunking";
import { MOCK_EMBEDDING_SPACE, mockEmbed, type EmbeddingProvider } from "@/features/knowledge-base/embeddings";
import { indexDocument, KnowledgeDocumentChangingError, MAX_INDEX_ATTEMPTS } from "@/features/knowledge-base/indexing";
import { orgBySlug } from "../support/fixtures";

afterAll(closeDb);

class TestProvider implements EmbeddingProvider {
  readonly name = "mock" as const;
  readonly model = MOCK_EMBEDDING_SPACE.model;
  readonly space = MOCK_EMBEDDING_SPACE;
  calls = 0;
  constructor(private hook?: (call: number, texts: string[]) => Promise<void> | void, private vectors: (texts: string[]) => number[][] = (t) => t.map(mockEmbed)) {}
  async embed(texts: string[]) {
    const call = ++this.calls;
    await this.hook?.(call, texts);
    return { vectors: this.vectors(texts), inputTokens: 0 };
  }
}

/** Resolves once `n` callers are waiting, so all of them continue (and write) at the same moment. */
function barrier(n: number) {
  let waiting = 0;
  let open!: () => void;
  const opened = new Promise<void>((r) => (open = r));
  return () => {
    waiting += 1;
    if (waiting === n) open();
    return opened;
  };
}

const paragraph = (seed: string, i: number) => `Section ${i} (${seed}). ${"Synthetic clinic guidance about bookings, consultations and aftercare. ".repeat(6)}`;
const bodyFor = (seed: string) => Array.from({ length: 6 }, (_, i) => paragraph(seed, i)).join("\n\n");

let org = "";
let docId = "";
let title = "";
/** Every version's body, to check that an active index belongs to exactly one version and is complete. */
const versions = new Map<number, string>();

beforeEach(async () => {
  org ||= await orgBySlug("crescent-dental-studio");
  title = `Concurrency test ${randomUUID().slice(0, 8)}`;
  versions.clear();
  versions.set(1, bodyFor("v1"));
  docId = (await withService((tx) => tx<{ id: string }[]>`
    insert into knowledge_documents (organization_id, title, category, language, status, body, index_status, published_at)
    values (${org}, ${title}, 'ADMIN_FAQ', 'en', 'PUBLISHED', ${bodyFor("v1")}, 'PENDING', now())
    returning id`))[0]!.id;
});

/** What the document editor and approver do (app/api/knowledge/[id]/route.ts): a new version, optionally published. */
const editDocument = (seed: string, publish: boolean) => withService(async (tx) => {
  await tx`select 1 from knowledge_documents where id = ${docId} for update`;
  const [v] = await tx<{ current_version: number }[]>`update knowledge_documents set body = ${bodyFor(seed)}, current_version = current_version + 1,
      status = ${publish ? "PUBLISHED" : "DRAFT"}, index_status = ${publish ? "PENDING" : "NOT_INDEXED"} where id = ${docId} returning current_version`;
  versions.set(v!.current_version, bodyFor(seed));
});
const archiveDocument = () => withService((tx) => tx`update knowledge_documents set status = 'ARCHIVED', index_status = 'NOT_INDEXED' where id = ${docId}`);

const activeChunks = () => withService((tx) => tx<{ id: string; document_version: number; chunk_index: number; content: string }[]>`
  select id, document_version, chunk_index, content from knowledge_chunks where document_id = ${docId} and is_active order by chunk_index`);

/** Never partial or mixed: the active chunks are one version's complete, contiguous chunk set (or none). */
async function expectWholeIndex() {
  const active = await activeChunks();
  if (!active.length) return;
  expect(new Set(active.map((c) => c.document_version)).size).toBe(1);
  expect(active.map((c) => c.chunk_index)).toEqual(active.map((_, i) => i));
  expect(active.map((c) => c.content)).toEqual(chunkDocument(`${title}\n\n${versions.get(active[0]!.document_version)!}`));
}

/** The index matches the document exactly: its current version when published, nothing active otherwise. */
async function expectConsistent() {
  const [d] = await withService((tx) => tx<{ title: string; body: string; status: string; current_version: number; index_status: string }[]>`
    select title, body, status, current_version, index_status from knowledge_documents where id = ${docId}`);
  const active = await activeChunks();
  if (d!.status !== "PUBLISHED") {
    expect(active).toHaveLength(0);
    expect(d!.index_status).toBe("NOT_INDEXED");
    return;
  }
  expect(d!.index_status).toBe("INDEXED");
  expect(active.every((c) => c.document_version === d!.current_version)).toBe(true);
  expect(active.map((c) => c.chunk_index)).toEqual(active.map((_, i) => i));
  expect(active.map((c) => c.content)).toEqual(chunkDocument(`${d!.title}\n\n${d!.body}`));
  const dupes = await withService((tx) => tx<{ n: number }[]>`
    select count(*)::int as n from (select 1 from knowledge_chunks where document_id = ${docId} group by document_version, chunk_index having count(*) > 1) x`);
  expect(dupes[0]!.n).toBe(0);
}

describe("knowledge_index concurrency", () => {
  it("runs concurrent jobs for one document without errors and leaves exactly one complete index", async () => {
    expect(chunkDocument(`x\n\n${bodyFor("v1")}`).length).toBeGreaterThan(2);
    const wait = barrier(8);
    const provider = new TestProvider(() => wait()); // all 8 embed, then all 8 write at the same moment
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => indexDocument(org, docId, provider)));
    expect(results.filter((r) => r.status === "rejected")).toEqual([]);
    await expectConsistent();
  });

  it("does not rewrite or re-embed an index that is already current (retries and duplicate jobs are no-ops)", async () => {
    const provider = new TestProvider();
    await indexDocument(org, docId, provider);
    const before = (await activeChunks()).map((c) => c.id);
    const again = await indexDocument(org, docId, provider);
    expect(provider.calls).toBe(1);
    expect(again.chunks).toBe(before.length);
    expect((await activeChunks()).map((c) => c.id)).toEqual(before);
    await expectConsistent();
  });

  it("re-embeds the new content when the document is edited and re-published while embedding runs", async () => {
    const provider = new TestProvider(async (call) => {
      if (call === 1) await editDocument("v2", true);
    });
    await indexDocument(org, docId, provider);
    expect(provider.calls).toBe(2); // the stale v1 vectors were discarded
    await expectConsistent();
    expect((await activeChunks())[0]!.document_version).toBe(2);
  });

  it.each([
    ["moved back to draft by an edit", () => editDocument("v2", false)],
    ["archived", archiveDocument],
  ])("deactivates everything when the document is %s while embedding runs", async (_label, change) => {
    await indexDocument(org, docId, new TestProvider()); // an existing v1 index that must not stay active
    expect((await activeChunks()).length).toBeGreaterThan(0);
    await withService((tx) => tx`update knowledge_documents set index_status = 'PENDING' where id = ${docId}`); // force a rebuild
    const provider = new TestProvider(async (call) => {
      if (call === 1) await change();
    });
    expect((await indexDocument(org, docId, provider)).chunks).toBe(0);
    await expectConsistent();
  });

  it("gives up after repeated edits, leaving the previous index untouched, and the retry converges", async () => {
    await indexDocument(org, docId, new TestProvider());
    await editDocument("v2", true); // the v1 index is now stale, so the job must embed
    const before = (await activeChunks()).map((c) => c.id);
    const restless = new TestProvider(async (call) => editDocument(`churn-${call}`, true));
    await expect(indexDocument(org, docId, restless)).rejects.toBeInstanceOf(KnowledgeDocumentChangingError);
    expect(restless.calls).toBe(MAX_INDEX_ATTEMPTS);
    expect((await activeChunks()).map((c) => c.id)).toEqual(before);
    await indexDocument(org, docId, new TestProvider()); // the job's retry
    await expectConsistent();
  });

  it("leaves the previous index intact when embedding fails, and the retry succeeds", async () => {
    await indexDocument(org, docId, new TestProvider());
    await editDocument("v2", true);
    const before = (await activeChunks()).map((c) => c.id);
    const failing = new TestProvider(() => {
      throw new Error("provider unavailable");
    });
    await expect(indexDocument(org, docId, failing)).rejects.toThrow("provider unavailable");
    expect((await activeChunks()).map((c) => c.id)).toEqual(before);
    await indexDocument(org, docId, new TestProvider());
    await expectConsistent();
  });

  it("rolls back a write that fails halfway, so no partial index is ever visible", async () => {
    await indexDocument(org, docId, new TestProvider());
    await editDocument("v2", true);
    const before = (await activeChunks()).map((c) => c.id);
    // The second vector has the wrong dimension, so its insert fails after the first chunk was written.
    const broken = new TestProvider(undefined, (t) => t.map((x, i) => (i === 1 ? [1, 0, 0] : mockEmbed(x))));
    await expect(indexDocument(org, docId, broken)).rejects.toThrow();
    expect((await activeChunks()).map((c) => c.id)).toEqual(before);
    const [d] = await withService((tx) => tx<{ index_status: string }[]>`select index_status from knowledge_documents where id = ${docId}`);
    expect(d!.index_status).toBe("PENDING");
    await indexDocument(org, docId, new TestProvider());
    await expectConsistent();
  });

  it("stays whole under interleaved jobs and edits, and converges once the edits stop", async () => {
    for (let round = 0; round < 5; round++) {
      const jobs = Array.from({ length: 4 }, (_, j) => new TestProvider(async () => {
        await new Promise((r) => setTimeout(r, (round * 7 + j * 13) % 20));
      }));
      const work = [
        ...jobs.map((p) => indexDocument(org, docId, p)),
        new Promise((r) => setTimeout(r, 5)).then(() => editDocument(`r${round}a`, true)),
        new Promise((r) => setTimeout(r, 11)).then(() => editDocument(`r${round}b`, round % 2 === 0)),
      ];
      const settled = await Promise.allSettled(work);
      for (const s of settled) if (s.status === "rejected") expect(s.reason).toBeInstanceOf(KnowledgeDocumentChangingError);
      await expectWholeIndex();
    }
    await withService((tx) => tx`update knowledge_documents set status = 'PUBLISHED' where id = ${docId}`);
    await indexDocument(org, docId, new TestProvider()); // what the next job or scheduler scan does
    await expectConsistent();
  });
});
