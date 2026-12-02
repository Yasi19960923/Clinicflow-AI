import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { closeDb, withService, withUser } from "@/lib/db";
import { claimJobs } from "@/features/automations/jobs";
import { enqueueJob } from "@/features/automations/outbox";
import { runDueJobs } from "@/features/automations/worker";
import { searchKnowledge } from "@/features/knowledge-base/retrieval";
import { MockEmbeddingProvider } from "@/features/knowledge-base/embeddings";
import { orgBySlug, userByEmail } from "../support/fixtures";

afterAll(closeDb);

describe("durable job queue", () => {
  it("claims atomically: concurrent workers never receive the same job", async () => {
    const orgId = await orgBySlug("crescent-dental-studio");
    await withService(async (tx) => { for (let i = 0; i < 10; i++) await enqueueJob(tx, { orgId, jobType: "daily_summary", workflowKey: "wf09_daily_operations_summary", payload: {}, dedupKey: `claim-test:${randomUUID()}` }); });
    const [a, b] = await Promise.all([claimJobs({ executor: "BUILT_IN", workerId: "w-a", limit: 6, orgId, jobTypes: ["daily_summary"] }), claimJobs({ executor: "BUILT_IN", workerId: "w-b", limit: 6, orgId, jobTypes: ["daily_summary"] })]);
    const ids = [...a, ...b].map((j) => j.id);
    expect(new Set(ids).size).toBe(ids.length);
    await withService((tx) => tx`update jobs set status = 'CANCELLED' where id = any (${ids}::uuid[])`);
  });

  it("retries with backoff, then dead-letters after max attempts", async () => {
    const orgId = await orgBySlug("crescent-dental-studio");
    const jobId = await withService((tx) => enqueueJob(tx, { orgId, jobType: "crm_sync", workflowKey: "wf10_integration_failure_recovery", payload: { simulateFailures: 99 }, dedupKey: `dlq-test:${randomUUID()}`, maxAttempts: 2 }));
    await runDueJobs({ orgId, limit: 50 });
    let [j] = await withService((tx) => tx<{ status: string; run_at: Date; attempts: number }[]>`select status, run_at, attempts from jobs where id = ${jobId}`);
    expect(j).toMatchObject({ status: "FAILED", attempts: 1 });
    expect(j!.run_at.getTime()).toBeGreaterThan(Date.now() + 10_000);
    await withService((tx) => tx`update jobs set run_at = now() where id = ${jobId}`);
    await runDueJobs({ orgId, limit: 50 });
    [j] = await withService((tx) => tx<{ status: string; run_at: Date; attempts: number }[]>`select status, run_at, attempts from jobs where id = ${jobId}`);
    expect(j).toMatchObject({ status: "DEAD_LETTER", attempts: 2 });
    const [n] = await withService((tx) => tx<{ n: number }[]>`select count(*)::int as n from notifications where dedup_key = ${`dlq:${jobId}`}`);
    expect(n!.n).toBe(1);
  });

  it("recovers abandoned leases", async () => {
    const orgId = await orgBySlug("crescent-dental-studio");
    const jobId = await withService((tx) => enqueueJob(tx, { orgId, jobType: "failure_recovery_scan", workflowKey: "wf10_integration_failure_recovery", payload: {}, dedupKey: `lease-test:${randomUUID()}` }));
    await withService((tx) => tx`update jobs set status = 'PROCESSING', locked_by = 'dead-worker', lease_expires_at = now() - interval '1 minute' where id = ${jobId}`);
    const claimed = await claimJobs({ executor: "BUILT_IN", workerId: "w-new", limit: 50, orgId, jobTypes: ["failure_recovery_scan"] });
    expect(claimed.map((c) => c.id)).toContain(jobId);
    await withService((tx) => tx`update jobs set status = 'CANCELLED' where id = ${jobId}`);
  });
});

describe("tenant isolation through the application data layer", () => {
  it("a Crescent owner cannot read Nova data even when querying Nova's org id", async () => {
    const nova = await orgBySlug("nova-aesthetic-clinic");
    const crescentOwner = await userByEmail("owner@crescent-demo.example");
    const rows = await withUser(crescentOwner, (tx) => tx<{ n: number }[]>`select count(*)::int as n from leads where organization_id = ${nova}`);
    expect(rows[0]!.n).toBe(0);
    // Writing a row for another tenant is rejected by RLS (42501).
    await expect(withUser(crescentOwner, (tx) => tx`insert into leads (organization_id, contact_id, source) select ${nova}, id, 'MANUAL' from contacts limit 1`)).rejects.toMatchObject({ code: "42501" });
    await expect(withUser(crescentOwner, (tx) => tx`update appointments set status = 'CANCELLED' where organization_id = ${nova} returning id`)).resolves.toHaveLength(0);
  });

  it("knowledge retrieval is tenant-scoped and published-only", async () => {
    const nova = await orgBySlug("nova-aesthetic-clinic");
    const crescent = await orgBySlug("crescent-dental-studio");
    const p = new MockEmbeddingProvider();
    const novaHits = await withService((tx) => searchKnowledge(tx, nova, "CRESCENT-ONLY-FACT dental check-up", p));
    expect(novaHits.some((h) => h.content.includes("CRESCENT-ONLY-FACT"))).toBe(false);
    const crescentHits = await withService((tx) => searchKnowledge(tx, crescent, "CRESCENT-ONLY-FACT dental check-up", p));
    expect(crescentHits.some((h) => h.content.includes("CRESCENT-ONLY-FACT"))).toBe(true);
    const promo = await withService((tx) => searchKnowledge(tx, nova, "summer promotion 20% discount laser", p));
    expect(promo.some((h) => h.content.includes("20% discount"))).toBe(false); // DRAFT never retrieved
    const hours = await withService((tx) => searchKnowledge(tx, nova, "opening hours Friday", p));
    expect(hours[0]?.title).toMatch(/hours/i);
  });
});
