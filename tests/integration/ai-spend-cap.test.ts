import { afterAll, afterEach, describe, expect, it } from "vitest";
import { closeDb, withService } from "@/lib/db";
import { runAgentTurn } from "@/features/ai-agent/agent";
import { MockAgentProvider } from "@/features/ai-agent/providers/mock";
import type { AgentProvider } from "@/features/ai-agent/providers/types";
import { orgBySlug } from "../support/fixtures";

afterAll(closeDb);

const MODEL = "fake-live-model-for-spend-cap-test";
afterEach(async () => {
  await withService((tx) => tx`delete from ai_usage_events where model = ${MODEL}`);
});

/** A provider that reports itself as live ("openai") but delegates to the deterministic mock — no network. */
function fakeLive() {
  const mock = new MockAgentProvider();
  const p = { calls: 0, name: "openai" as const, model: MODEL, respond: (i: Parameters<AgentProvider["respond"]>[0]) => { p.calls++; return mock.respond(i); } };
  return p;
}

async function turn(provider: AgentProvider, orgId: string) {
  return withService((tx) => runAgentTurn(tx, { orgId, conversationId: null, contactId: null, channel: "WEBSITE", message: "What are your opening hours?", playground: true, provider }));
}

describe("deployment-wide daily spend cap (OPENAI_DAILY_SPEND_CAP_USD, default $2)", () => {
  it("skips the live provider once today's estimated live spend reaches the cap", async () => {
    const orgId = await orgBySlug("crescent-dental-studio");
    const otherOrg = await orgBySlug("nova-aesthetic-clinic");
    // Spend recorded by ANOTHER tenant counts: the cap is deployment-wide.
    await withService((tx) => tx`insert into ai_usage_events (organization_id, provider, model, kind, input_tokens, output_tokens, estimated_cost_micro_usd, pricing_assumption, usage_source)
      values (${otherOrg}, 'openai', ${MODEL}, 'RESPONSE', 1000, 1000, 2000000, ${tx.json({ test: true })}, 'ESTIMATED')`);
    const live = fakeLive();
    const r = await turn(live, orgId);
    expect(r.outcome).toBe("BUDGET_EXCEEDED");
    expect(r.decision.requires_human).toBe(true);
    expect(live.calls).toBe(0);

    // The mock provider costs nothing and is never capped.
    const mock = await turn(new MockAgentProvider(), orgId);
    expect(mock.outcome).not.toBe("BUDGET_EXCEEDED");
  });

  it("calls the live provider while under the cap", async () => {
    const orgId = await orgBySlug("crescent-dental-studio");
    const live = fakeLive();
    const r = await turn(live, orgId);
    expect(live.calls).toBe(1);
    expect(r.outcome).not.toBe("BUDGET_EXCEEDED");
  });
});
