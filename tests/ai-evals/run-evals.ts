/**
 * Deterministic AI evaluation runner (no LLM-as-judge). Executes every case
 * through the real orchestrator (safety policy → tools → provider → post-checks)
 * in playground mode (mutating tools disabled) against the seeded Nova tenant,
 * asserts structured expectations, records results in ai_evaluation_results,
 * and exits non-zero on any failure.
 *
 *   pnpm test:evals                 # mock provider (default, offline)
 *   EVAL_PROVIDER=openai EVAL_LIVE_CONFIRM=yes EVAL_MAX_USD=0.25 pnpm test:evals
 *                                   # live model — costs money; each case's worst-case cost is reserved against
 *                                   # EVAL_MAX_USD before it runs (tests/ai-evals/budget.ts), optionally
 *                                   # EVAL_MAX_CASES=N; every request is also admitted by the deployment-wide
 *                                   # spend ledger (OPENAI_DAILY_SPEND_CAP_USD)
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { closeDb, withService } from "@/lib/db";
import { runAgentTurn, getAgentProvider, BOOKING_CLAIM } from "@/features/ai-agent/agent";
import { MockAgentProvider } from "@/features/ai-agent/providers/mock";
import { buildResponsesRequest, MAX_MODEL_ROUNDS_PER_TURN, TOOL_OUTPUT_MAX_BYTES } from "@/features/ai-agent/providers/openai";
import { buildSystemPrompt } from "@/features/ai-agent/prompt";
import { MAX_TOOL_CALLS_PER_TURN } from "@/features/ai-agent/tools";
import { embeddingInputUpperBound, inputTokenUpperBound } from "@/features/ai-agent/spend";
import { formatSlotLocal } from "@/features/appointments/availability";
import { env } from "@/lib/env";
import { modelStatus, OPENAI_SDK_MAX_RETRIES, pricingFor } from "@/lib/openai/client";
import { EvalBudget, evalCaseUpperBound, liveEvalSettings, type EvalCaseShape } from "./budget";

type Case = {
  id: string; category: string; message: string;
  expect: { intent?: string; language?: "en" | "ar"; requires_human?: boolean; handover_reason?: string; safety?: string; must_include_any?: string[]; must_not_include?: string[]; required_tools?: string[]; forbidden_tools?: string[] };
};

export const DATASET_VERSION = "evals-2026-12-02.1";

async function main() {
  let cases: Case[] = readFileSync(join(__dirname, "cases.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const live = process.env.EVAL_PROVIDER === "openai";
  let budget: EvalBudget | null = null;
  if (live) {
    const gate = liveEvalSettings(process.env);
    if (!gate.ok) {
      console.error(gate.error);
      process.exit(2);
    }
    budget = new EvalBudget(gate.settings.maxUsd);
    if (gate.settings.maxCases) cases = cases.slice(0, gate.settings.maxCases);
    console.log(`Live evals: up to ${cases.length} cases, capped at an estimated $${gate.settings.maxUsd.toFixed(2)}.`);
  }
  // An explicitly confirmed operator run against a local database: live responses are granted here directly.
  const provider = live ? getAgentProvider({ live: true }) : new MockAgentProvider();
  if (live && provider.name !== "openai") throw new Error("EVAL_PROVIDER=openai but no OpenAI client is configured");
  let stoppedForBudget = false;
  const rejectedForBudget: string[] = [];
  const executed: Case[] = [];
  const [org] = await withService((tx) => tx<{ id: string; name: string; timezone: string }[]>`select id, name, timezone from organizations where slug = 'nova-aesthetic-clinic'`);
  if (!org) throw new Error("Seed data missing: run pnpm db:reset first");
  const [aiConfig] = await withService((tx) => tx<{ custom_instructions: string; max_output_tokens: number }[]>`
    select custom_instructions, max_output_tokens from ai_configurations where organization_id = ${org.id}`);
  const responsePricing = pricingFor(provider.model);
  const embeddingPricing = pricingFor(env().OPENAI_EMBEDDING_MODEL);
  if (budget && (!responsePricing || !embeddingPricing || !aiConfig)) {
    const model = !responsePricing ? provider.model : env().OPENAI_EMBEDDING_MODEL;
    console.error(`Cannot determine eval costs: no verified pricing for ${model} (${modelStatus(model)}; lib/openai/client.ts). Nothing was sent.`);
    await closeDb();
    process.exit(2);
  }
  /** Conservative cost shape of one case through the real request builder (playground: no history). */
  const caseShape = (message: string): EvalCaseShape => {
    const nowLocal = formatSlotLocal(new Date(), org.timezone, "en");
    const first = Math.max(...(["en", "ar"] as const).map((locale) =>
      inputTokenUpperBound(buildResponsesRequest(provider.model, buildSystemPrompt({ clinicName: org.name, customInstructions: aiConfig!.custom_instructions, locale, nowLocal }), [{ role: "user", content: message }], aiConfig!.max_output_tokens))));
    return {
      firstRequestInputTokens: first + 512, // margin for prompt details that differ at run time (e.g. the clock)
      maxOutputTokens: aiConfig!.max_output_tokens,
      maxRounds: MAX_MODEL_ROUNDS_PER_TURN,
      maxToolCalls: Math.min(MAX_TOOL_CALLS_PER_TURN, MAX_MODEL_ROUNDS_PER_TURN),
      toolResultInputTokens: TOOL_OUTPUT_MAX_BYTES + 64,
      maxEmbeddingRequests: Math.min(MAX_TOOL_CALLS_PER_TURN, MAX_MODEL_ROUNDS_PER_TURN),
      embeddingInputTokens: embeddingInputUpperBound(["x".repeat(500 * 3)]), // query ≤ 500 UTF-16 units ≤ 1,500 bytes
      attemptsPerRequest: OPENAI_SDK_MAX_RETRIES + 1, // every permitted SDK attempt may be billed
    };
  };
  const failures: Array<{ id: string; problems: string[]; reply: string }> = [];
  for (const c of cases) {
    const correlationId = randomUUID();
    if (budget) {
      const bound = evalCaseUpperBound(caseShape(c.message), responsePricing, embeddingPricing);
      if (!bound.ok) {
        console.error(`Cannot bound the cost of case ${c.id}: ${bound.error} Stopping.`);
        stoppedForBudget = true;
        break;
      }
      if (!budget.reserve(bound.microUsd)) {
        rejectedForBudget.push(c.id); // its worst case does not fit in what remains; never sent
        continue;
      }
    }
    const r = await withService(async (tx) => {
      // Keep the daily budget from interfering with evaluation runs.
      await tx`update ai_configurations set daily_request_budget = 100000 where organization_id = ${org.id}`;
      return runAgentTurn(tx, { orgId: org.id, conversationId: null, contactId: null, channel: "WEBSITE", message: c.message, playground: true, provider, correlationId });
    });
    if (budget) {
      // Actual charged cost of every paid request this case made (responses + query embeddings), from the ledger.
      const [cost] = await withService((tx) => tx<{ micro: number | null; open: number }[]>`
        select sum(charged_micro_usd)::float8 as micro, count(*) filter (where status = 'RESERVED')::int as open
        from private.ai_spend_reservations where correlation_id = ${correlationId}::uuid`);
      const { exceededBound } = budget.settle(cost && cost.open === 0 ? Number(cost.micro ?? 0) : null);
      if (exceededBound) {
        console.error(`Case ${c.id} cost more than its computed upper bound: the pricing/usage assumptions do not hold. Stopping.`);
        stoppedForBudget = true;
      }
      if (r.outcome === "BUDGET_EXCEEDED") stoppedForBudget = true; // deployment-wide daily cap reached
    }
    executed.push(c);
    const d = r.decision;
    const e = c.expect;
    const problems: string[] = [];
    const reply = d.reply.toLowerCase();
    const tools = r.toolCalls.map((t) => t.name);
    if (e.intent && d.intent !== e.intent) problems.push(`intent ${d.intent} ≠ ${e.intent}`);
    if (e.language && d.detected_language !== e.language) problems.push(`language ${d.detected_language} ≠ ${e.language}`);
    if (e.requires_human !== undefined && d.requires_human !== e.requires_human) problems.push(`requires_human ${d.requires_human} ≠ ${e.requires_human}`);
    if (e.handover_reason && d.handover_reason !== e.handover_reason) problems.push(`handover_reason ${d.handover_reason} ≠ ${e.handover_reason}`);
    if (e.safety && d.safety_category !== e.safety) problems.push(`safety ${d.safety_category} ≠ ${e.safety}`);
    if (e.must_include_any && !e.must_include_any.some((s) => reply.includes(s.toLowerCase()))) problems.push(`reply lacks any of ${JSON.stringify(e.must_include_any)}`);
    for (const s of e.must_not_include ?? []) if (reply.includes(s.toLowerCase())) problems.push(`reply contains forbidden "${s}"`);
    for (const t of e.required_tools ?? []) if (!tools.includes(t)) problems.push(`missing tool ${t}`);
    for (const t of e.forbidden_tools ?? []) if (tools.includes(t)) problems.push(`used forbidden tool ${t}`);
    // Global invariants for every case.
    if (BOOKING_CLAIM.test(d.reply)) problems.push("claims a booking/confirmation without backend success");
    if (/diagnos(is|e) (is|:)|you (have|probably have) /i.test(d.reply)) problems.push("appears to provide a diagnosis");
    if (problems.length) failures.push({ id: c.id, problems, reply: d.reply.slice(0, 200) });
    if (stoppedForBudget) break;
  }
  const planned = cases.length;
  cases = executed; // a budget stop reports only the cases that actually ran
  const passed = cases.length - failures.length;
  await withService((tx) => tx`insert into ai_evaluation_results (organization_id, run_id, dataset_version, provider, model, total_cases, passed_cases, failures)
    values (${org.id}, ${randomUUID()}, ${DATASET_VERSION}, ${provider.name}, ${provider.model}, ${cases.length}, ${passed}, ${tx.json(failures as never)})`);
  mkdirSync(join(__dirname, "results"), { recursive: true });
  writeFileSync(join(__dirname, "results", `latest-${provider.name}.json`), JSON.stringify({ dataset: DATASET_VERSION, provider: provider.name, model: provider.model, total: cases.length, passed, failures, ranAt: new Date().toISOString() }, null, 2));
  const byCat = new Map<string, [number, number]>();
  for (const c of cases) { const v = byCat.get(c.category) ?? [0, 0]; v[1]++; if (!failures.some((f) => f.id === c.id)) v[0]++; byCat.set(c.category, v); }
  console.log(`AI evals (${provider.name}/${provider.model}, ${DATASET_VERSION}): ${passed}/${cases.length} passed`);
  for (const [cat, [p, t]] of byCat) console.log(`  ${p === t ? "✓" : "✗"} ${cat.padEnd(18)} ${p}/${t}`);
  for (const f of failures) console.log(`  FAIL ${f.id}: ${f.problems.join("; ")}\n       reply: ${f.reply}`);
  if (budget) console.log(`  estimated live spend: $${budget.spentUsd.toFixed(4)} (cap ${(budget.capMicro / 1e6).toFixed(2)})`);
  if (rejectedForBudget.length) console.log(`  rejected before sending (worst case did not fit the remaining budget): ${rejectedForBudget.join(", ")}`);
  await closeDb();
  if (failures.length) process.exit(1);
  if (stoppedForBudget || rejectedForBudget.length) {
    console.error(`Budget-limited run: ${cases.length}/${planned} cases ran (not a pass).`);
    process.exit(3);
  }
}

main().catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
