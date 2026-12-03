/**
 * Public demo safety with a key configured: live (paid) AI only for explicitly authorized organizations; public demo
 * sandboxes and every other organization stay on the mock. No request is sent anywhere in this file — the key is a
 * placeholder and only provider SELECTION is checked (the live provider is never invoked).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, withService, withUser } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { liveAccessFor } from "@/features/ai-agent/live-access";
import { getAgentProvider, runAgentTurn } from "@/features/ai-agent/agent";
import { getEmbeddingProvider } from "@/features/knowledge-base/openai-embeddings";
import { createDemoWorkspace } from "@/features/demo/session";
import { orgBySlug, userByEmail } from "../support/fixtures";

const saved = { key: process.env.OPENAI_API_KEY, ids: process.env.LIVE_AI_ORGANIZATION_IDS };
let nova = "";
let crescent = "";
let demo = "";

beforeAll(async () => {
  nova = await orgBySlug("nova-aesthetic-clinic");
  crescent = await orgBySlug("crescent-dental-studio");
  demo = (await createDemoWorkspace("ip-hash-live-ai-access")).orgId;
  process.env.OPENAI_API_KEY = "sk-placeholder-never-sent";
  process.env.LIVE_AI_ORGANIZATION_IDS = `${nova},${demo}`; // the demo id is listed on purpose: it must still be refused
  resetEnvCache();
});
afterAll(async () => {
  if (saved.key === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = saved.key;
  if (saved.ids === undefined) delete process.env.LIVE_AI_ORGANIZATION_IDS;
  else process.env.LIVE_AI_ORGANIZATION_IDS = saved.ids;
  resetEnvCache();
  await closeDb();
});

describe("live AI access with an API key configured", () => {
  it("grants live AI only to the authorized, non-demo organization", async () => {
    expect(await withService((tx) => liveAccessFor(tx, nova))).toEqual({ live: true });
    expect(await withService((tx) => liveAccessFor(tx, crescent))).toEqual({ live: false, reason: "NOT_AUTHORIZED" });
    expect(await withService((tx) => liveAccessFor(tx, demo))).toEqual({ live: false, reason: "DEMO_SANDBOX" });
  });

  it("reads the organization under the caller's RLS role (no service-role elevation)", async () => {
    const novaOwner = await userByEmail("owner@nova-demo.example");
    expect(await withUser(novaOwner, (tx) => liveAccessFor(tx, nova))).toEqual({ live: true });
    // A user who is not a member cannot see the organization, so it is treated as unknown (mock), never elevated.
    expect(await withUser(novaOwner, (tx) => liveAccessFor(tx, demo))).toEqual({ live: false, reason: "UNKNOWN_ORGANIZATION" });
  });

  it("selects response and embedding providers from the same decision", async () => {
    const live = await withService((tx) => liveAccessFor(tx, nova));
    expect(getAgentProvider(live)).toMatchObject({ name: "openai", model: "gpt-5.4-mini" });
    expect(getEmbeddingProvider(live).space).toMatchObject({ provider: "openai", model: "text-embedding-3-small" });
    const sandbox = await withService((tx) => liveAccessFor(tx, demo));
    expect(getAgentProvider(sandbox).name).toBe("mock");
    expect(getEmbeddingProvider(sandbox).space.provider).toBe("mock");
  });

  it("answers anonymous demo-sandbox visitors with the mock — no paid request, no reservation", async () => {
    const r = await withService((tx) => runAgentTurn(tx, { orgId: demo, conversationId: null, contactId: null, channel: "WEBSITE", message: "What are your opening hours?", playground: true }));
    expect(r.provider).toBe("mock");
    expect(r.outcome).toBe("REPLIED");
    const [n] = await withService((tx) => tx<{ n: number }[]>`select count(*)::int as n from private.ai_spend_reservations where organization_id = ${demo}`);
    expect(n!.n).toBe(0);
  });
});

describe("mock mode without credentials", () => {
  it("keeps every organization on the mock and fully answering when no key is set", async () => {
    const key = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    resetEnvCache();
    try {
      expect(await withService((tx) => liveAccessFor(tx, nova))).toEqual({ live: false, reason: "NO_API_KEY" });
      const r = await withService((tx) => runAgentTurn(tx, { orgId: nova, conversationId: null, contactId: null, channel: "WEBSITE", message: "What are your opening hours?", playground: true }));
      expect(r).toMatchObject({ provider: "mock", outcome: "REPLIED" });
    } finally {
      process.env.OPENAI_API_KEY = key;
      resetEnvCache();
    }
  });
});
