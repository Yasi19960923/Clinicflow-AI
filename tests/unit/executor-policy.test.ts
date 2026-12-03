import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AppError } from "@/lib/api/errors";
import { BUILT_IN_ONLY_WORKFLOW_KEYS, assertExecutorAllowed, supportsN8nExecutor } from "@/features/automations/executor-policy";
import { EXECUTOR_WORKFLOWS, SCHEDULER_WORKFLOWS } from "../../scripts/n8n-schedule.mjs";

const WORKFLOW_DIR = join(__dirname, "../../n8n/workflows");
const generated = readdirSync(WORKFLOW_DIR).filter((f) => f.endsWith(".json")).map((f) => {
  const text = readFileSync(join(WORKFLOW_DIR, f), "utf8");
  return { file: f, key: text.match(/wf\d{2}_[a-z_]+/)![0], claimsJobs: text.includes("/api/internal/jobs/claim"), ticksScheduler: text.includes("/api/internal/scheduler") };
});

describe("workflow executor policy", () => {
  it.each([...BUILT_IN_ONLY_WORKFLOW_KEYS])("rejects N8N for scheduler workflow %s", (key) => {
    expect(supportsN8nExecutor(key)).toBe(false);
    expect(() => assertExecutorAllowed(key, "N8N")).toThrow(AppError);
    try { assertExecutorAllowed(key, "N8N"); } catch (e) {
      expect(e).toMatchObject({ code: "VALIDATION_FAILED", status: 422 });
      expect((e as Error).message).toMatch(/built-in executor only/);
    }
    expect(() => assertExecutorAllowed(key, "BUILT_IN")).not.toThrow();
  });

  it.each([...EXECUTOR_WORKFLOWS])("allows N8N for job-claiming workflow %s", (key) => {
    expect(supportsN8nExecutor(key)).toBe(true);
    expect(() => assertExecutorAllowed(key, "N8N")).not.toThrow();
  });

  it("covers every scheduler workflow listed for the n8n generator", () => {
    for (const key of SCHEDULER_WORKFLOWS) expect(BUILT_IN_ONLY_WORKFLOW_KEYS).toContain(key);
    for (const key of EXECUTOR_WORKFLOWS) expect(BUILT_IN_ONLY_WORKFLOW_KEYS).not.toContain(key);
  });

  it("matches the generated n8n workflows: scheduler tickers are built-in only, job claimers accept N8N", () => {
    expect(generated.filter((g) => g.ticksScheduler)).not.toHaveLength(0);
    for (const g of generated) {
      if (g.ticksScheduler) expect(supportsN8nExecutor(g.key), g.file).toBe(false);
      if (g.claimsJobs) expect(supportsN8nExecutor(g.key), g.file).toBe(true);
    }
  });
});
