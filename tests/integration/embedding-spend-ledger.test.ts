/**
 * Every paid knowledge-base embedding call is covered by the authoritative, deployment-wide spend ledger
 * (private.ai_spend_days / private.ai_spend_reservations, features/ai-agent/spend.ts): concurrent duplicate jobs,
 * results discarded because the document was edited, unpublished or deleted while embedding ran, a job that gives up
 * after repeated edits, and a chunk write that fails and rolls back. The reservation is made before the call and
 * settled in its own transaction, independent of the indexing write, so nothing here can be paid for but not counted.
 *
 * ai_usage_events is the per-interaction ACTIVITY log, written inside the indexing write transaction: a call whose
 * document was deleted meanwhile, and a call whose chunk write failed, are not in it. They are in the ledger, and
 * per-clinic FINANCIAL reporting (features/ai-budget/usage.ts, the analytics cost) reads the ledger, so the clinic's
 * billing period and usage report include them.
 *
 * The provider reports itself as "openai" and reserves through the real guard, but makes no network call: it returns
 * mock vectors in the mock embedding space.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDb, withService } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { embeddingInputUpperBound, guardedLiveCall } from "@/features/ai-agent/spend";
import { MOCK_EMBEDDING_SPACE, mockEmbed, type EmbedContext, type EmbeddingProvider } from "@/features/knowledge-base/embeddings";
import { indexDocument, KnowledgeDocumentChangingError, MAX_INDEX_ATTEMPTS } from "@/features/knowledge-base/indexing";
import { orgBySlug } from "../support/fixtures";
import { orgAiUsage, orgLedgerCostMicroUsd } from "@/features/ai-budget/usage";
import { clearAllowances, grantLiveAllowance } from "../support/ai-allowance";

const MODEL = "text-embedding-3-small";
const savedCap = process.env.OPENAI_DAILY_SPEND_CAP_USD;

async function resetLedger() {
  await withService(async (tx) => {
    await tx`delete from ai_usage_events where provider = 'openai'`;
    await tx`delete from private.ai_spend_reservations`;
    await tx`delete from private.ai_spend_days`;
  });
}

beforeEach(async () => {
  process.env.OPENAI_DAILY_SPEND_CAP_USD = "5";
  resetEnvCache();
  await resetLedger();
});
afterEach(async () => {
  await resetLedger();
  await clearAllowances();
  // Leave no published-but-unindexed document behind for other suites that scan this organization.
  if (docId) await withService(async (tx) => {
    await tx`delete from knowledge_chunks where document_id = ${docId}`;
    await tx`delete from knowledge_documents where id = ${docId}`;
  });
});
afterAll(async () => {
  if (savedCap === undefined) delete process.env.OPENAI_DAILY_SPEND_CAP_USD;
  else process.env.OPENAI_DAILY_SPEND_CAP_USD = savedCap;
  resetEnvCache();
  await closeDb();
});

/** A billed provider: every embed() goes through guardedLiveCall exactly as OpenAIEmbeddingProvider does. */
class BilledProvider implements EmbeddingProvider {
  readonly name = "openai" as const;
  readonly model = MODEL;
  readonly space = MOCK_EMBEDDING_SPACE;
  calls = 0;
  billedTokens = 0;
  constructor(private hook?: (call: number) => Promise<unknown> | void, private vectors: (texts: string[]) => number[][] = (t) => t.map(mockEmbed)) {}
  async embed(texts: string[], ctx: EmbedContext) {
    return guardedLiveCall(ctx, { kind: "EMBEDDING", model: MODEL, inputTokensUpperBound: embeddingInputUpperBound(texts), maxOutputTokens: 0 }, async () => {
      const call = ++this.calls;
      const inputTokens = 100 + texts.join(" ").length % 50; // a provider-reported count
      this.billedTokens += inputTokens;
      await this.hook?.(call);
      return { value: { vectors: this.vectors(texts), inputTokens }, usage: { inputTokens, outputTokens: 0 } };
    });
  }
}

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

const bodyFor = (seed: string) => Array.from({ length: 4 }, (_, i) => `Section ${i} (${seed}). ${"Synthetic clinic guidance about bookings and aftercare. ".repeat(6)}`).join("\n\n");

let org = "";
let docId = "";
beforeEach(async () => {
  org ||= await orgBySlug("crescent-dental-studio");
  await clearAllowances();
  await grantLiveAllowance([org]);
  docId = (await withService((tx) => tx<{ id: string }[]>`
    insert into knowledge_documents (organization_id, title, category, language, status, body, index_status, published_at)
    values (${org}, ${`Ledger test ${randomUUID().slice(0, 8)}`}, 'ADMIN_FAQ', 'en', 'PUBLISHED', ${bodyFor("v1")}, 'PENDING', now())
    returning id`))[0]!.id;
});

const edit = (seed: string, publish: boolean) => withService(async (tx) => {
  await tx`select 1 from knowledge_documents where id = ${docId} for update`;
  await tx`update knowledge_documents set body = ${bodyFor(seed)}, current_version = current_version + 1,
    status = ${publish ? "PUBLISHED" : "DRAFT"}, index_status = ${publish ? "PENDING" : "NOT_INDEXED"} where id = ${docId}`;
});

/** Ledger: settled reservations and their provider-reported tokens. Usage log: per-clinic rows and their tokens. */
async function accounts() {
  return withService(async (tx) => {
    const [l] = await tx<{ n: number; tokens: number; open: number }[]>`
      select count(*) filter (where status = 'SETTLED')::int as n, coalesce(sum(input_tokens) filter (where status = 'SETTLED'), 0)::int as tokens,
             count(*) filter (where status <> 'SETTLED')::int as open
      from private.ai_spend_reservations where kind = 'EMBEDDING'`;
    const [u] = await tx<{ n: number; tokens: number }[]>`
      select count(*)::int as n, coalesce(sum(input_tokens), 0)::int as tokens from ai_usage_events where provider = 'openai' and kind = 'EMBEDDING'`;
    const [d] = await tx<{ micro: number }[]>`select coalesce(sum(committed_micro_usd), 0)::float8 as micro from private.ai_spend_days`;
    const [o] = await tx<{ micro: number }[]>`select coalesce(sum(committed_micro_usd), 0)::float8 as micro from private.ai_budget_periods where organization_id = ${org}`;
    return { ledger: l!, usage: u!, committedMicroUsd: Number(d!.micro), orgCommittedMicroUsd: Number(o!.micro) };
  });
}

/** The ledger has exactly one settled reservation per billed call, with the provider-reported tokens, and a charge. */
async function expectLedgerCovers(p: BilledProvider) {
  const a = await accounts();
  expect(p.calls).toBeGreaterThan(0);
  expect(a.ledger).toEqual({ n: p.calls, tokens: p.billedTokens, open: 0 });
  expect(a.committedMicroUsd).toBeGreaterThan(0);
  // Every call is charged to the clinic's billing period as well as to the deployment-wide day.
  expect(a.orgCommittedMicroUsd).toBe(a.committedMicroUsd);
  // The clinic's financial usage report reads the ledger, so it includes every billed call.
  const report = await orgAiUsage(org);
  expect(report.period).toMatchObject({ settledMicroUsd: a.committedMicroUsd, requests: { settled: p.calls, uncertain: 0, inFlight: 0 } });
  const since = new Date(Date.now() - 3_600_000);
  expect(await orgLedgerCostMicroUsd(org, since, new Date(Date.now() + 60_000))).toBe(a.committedMicroUsd);
  return a;
}

describe("paid embedding calls and the authoritative spend ledger", () => {
  it("counts every call of concurrent duplicate jobs (ledger and per-clinic log)", async () => {
    const wait = barrier(8);
    const p = new BilledProvider(() => wait());
    await Promise.all(Array.from({ length: 8 }, () => indexDocument(org, docId, p)));
    const a = await expectLedgerCovers(p);
    expect(p.calls).toBe(8);
    expect(a.usage).toEqual({ n: 8, tokens: p.billedTokens });
  });

  it("counts a result discarded because the document was edited while embedding ran", async () => {
    const p = new BilledProvider(async (call) => {
      if (call === 1) await edit("v2", true);
    });
    await indexDocument(org, docId, p);
    const a = await expectLedgerCovers(p);
    expect(p.calls).toBe(2);
    expect(a.usage).toEqual({ n: 2, tokens: p.billedTokens });
  });

  it("counts a result discarded because the document was unpublished while embedding ran", async () => {
    const p = new BilledProvider(() => edit("v2", false));
    expect((await indexDocument(org, docId, p)).chunks).toBe(0);
    const a = await expectLedgerCovers(p);
    expect(a.usage).toEqual({ n: 1, tokens: p.billedTokens });
  });

  it("counts every attempt of a job that gives up after repeated edits", async () => {
    const p = new BilledProvider((call) => edit(`churn-${call}`, true));
    await expect(indexDocument(org, docId, p)).rejects.toBeInstanceOf(KnowledgeDocumentChangingError);
    const a = await expectLedgerCovers(p);
    expect(p.calls).toBe(MAX_INDEX_ATTEMPTS);
    expect(a.usage).toEqual({ n: MAX_INDEX_ATTEMPTS, tokens: p.billedTokens });
  });

  // The two cases below are the former per-clinic reporting gaps: the ai_usage_events ACTIVITY log still misses them
  // (it is written in the indexing transaction), but per-clinic FINANCIAL reporting now reads the ledger, which has them
  // (expectLedgerCovers checks the clinic's period, its usage report and its analytics cost).
  it("counts a call whose document was deleted meanwhile in the ledger and the clinic's financial report (not in the activity log)", async () => {
    const p = new BilledProvider(() => withService((tx) => tx`delete from knowledge_documents where id = ${docId}`));
    expect((await indexDocument(org, docId, p)).chunks).toBe(0);
    const a = await expectLedgerCovers(p);
    expect(a.usage).toEqual({ n: 0, tokens: 0 });
  });

  it("counts a call whose chunk write failed and rolled back in the ledger and the clinic's financial report (not in the activity log)", async () => {
    const p = new BilledProvider(undefined, (t) => t.map((x, i) => (i === 1 ? [1, 0, 0] : mockEmbed(x))));
    await expect(indexDocument(org, docId, p)).rejects.toThrow();
    const a = await expectLedgerCovers(p);
    expect(a.usage).toEqual({ n: 0, tokens: 0 });
  });
});
