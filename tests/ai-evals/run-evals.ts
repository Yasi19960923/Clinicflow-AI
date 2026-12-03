/**
 * Deterministic AI evaluation runner (no LLM-as-judge). Executes every case
 * through the real orchestrator (safety policy → tools → provider → post-checks)
 * in playground mode (mutating tools disabled) against the seeded Nova tenant,
 * asserts structured expectations, records results in ai_evaluation_results,
 * and exits non-zero on any failure.
 *
 *   pnpm test:evals                 # mock provider (default, offline)
 *   EVAL_PROVIDER=openai EVAL_LIVE_CONFIRM=yes EVAL_MAX_USD=0.25 pnpm test:evals
 *                                   # live model — costs money; capped in estimated USD (tests/ai-evals/budget.ts),
 *                                   # optionally EVAL_MAX_CASES=N; also bounded by OPENAI_DAILY_SPEND_CAP_USD
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { closeDb, withService } from "@/lib/db";
import { runAgentTurn, getAgentProvider, BOOKING_CLAIM } from "@/features/ai-agent/agent";
import { MockAgentProvider } from "@/features/ai-agent/providers/mock";
import { EvalBudget, liveEvalSettings } from "./budget";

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
  const provider = live ? getAgentProvider() : new MockAgentProvider();
  if (live && provider.name !== "openai") throw new Error("EVAL_PROVIDER=openai but no OpenAI client is configured");
  let stoppedForBudget = false;
  const executed: Case[] = [];
  const [org] = await withService((tx) => tx<{ id: string }[]>`select id from organizations where slug = 'nova-aesthetic-clinic'`);
  if (!org) throw new Error("Seed data missing: run pnpm db:reset first");
  const failures: Array<{ id: string; problems: string[]; reply: string }> = [];
  for (const c of cases) {
    if (budget && !budget.canAffordNext()) {
      stoppedForBudget = true;
      break;
    }
    const r = await withService(async (tx) => {
      // Keep the daily budget from interfering with evaluation runs.
      await tx`update ai_configurations set daily_request_budget = 100000 where organization_id = ${org.id}`;
      return runAgentTurn(tx, { orgId: org.id, conversationId: null, contactId: null, channel: "WEBSITE", message: c.message, playground: true, provider });
    });
    if (budget) {
      const [cost] = await withService((tx) => tx<{ micro: number }[]>`select coalesce(sum(estimated_cost_micro_usd), 0)::float8 as micro from ai_usage_events where interaction_id = ${r.interactionId}`);
      budget.record(Number(cost?.micro ?? 0));
      if (r.outcome === "BUDGET_EXCEEDED") { stoppedForBudget = true; break; } // deployment-wide daily cap reached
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
  await closeDb();
  if (failures.length) process.exit(1);
  if (stoppedForBudget) {
    console.error(`Stopped by the spend cap after ${cases.length}/${planned} cases (not a pass).`);
    process.exit(3);
  }
}

main().catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
