import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AppError } from "@/lib/api/errors";
import { BUILT_IN_ONLY_WORKFLOW_KEYS, assertExecutorAllowed, effectiveExecutor, n8nRole, supportsN8nExecutor, type N8nRole } from "@/features/automations/executor-policy";
import { WORKFLOW_DEFINITIONS } from "@/features/demo/seed-content";
import { EXECUTOR_WORKFLOWS, SCHEDULER_WORKFLOWS } from "../../scripts/n8n-schedule.mjs";

const WORKFLOW_DIR = join(__dirname, "../../n8n/workflows");

/** Classify each generated n8n workflow by the ClinicFlow endpoints it calls. */
const generated = readdirSync(WORKFLOW_DIR).filter((f) => f.endsWith(".json")).sort().map((file) => {
  const text = readFileSync(join(WORKFLOW_DIR, file), "utf8");
  const json = JSON.parse(text) as { nodes: unknown[]; connections: unknown };
  const roles: N8nRole[] = [];
  if (text.includes("/api/internal/jobs/claim")) roles.push("JOB_EXECUTOR");
  if (text.includes("/api/internal/scheduler")) roles.push("SCHEDULER_TRIGGER");
  if (text.includes("/api/internal/messages")) roles.push("INBOUND_WEBHOOK");
  return { file, key: text.match(/wf\d{2}_[a-z_]+/)![0], roles, json };
});

function rejection(key: string) {
  try { assertExecutorAllowed(key, "N8N"); } catch (e) { return e; }
  return null;
}

describe("workflow executor policy", () => {
  it("lists the six built-in-only workflows", () => {
    expect([...BUILT_IN_ONLY_WORKFLOW_KEYS].sort()).toEqual([
      "system_retention", "wf01_incoming_whatsapp", "wf04_appointment_reminder", "wf06_lead_follow_up",
      "wf09_daily_operations_summary", "wf10_integration_failure_recovery",
    ]);
  });

  it.each([...SCHEDULER_WORKFLOWS, "system_retention"])("rejects N8N for scheduler-trigger workflow %s", (key) => {
    expect(n8nRole(key)).toBe("SCHEDULER_TRIGGER");
    expect(supportsN8nExecutor(key)).toBe(false);
    const e = rejection(key);
    expect(e).toBeInstanceOf(AppError);
    expect(e).toMatchObject({ code: "VALIDATION_FAILED", status: 422, details: { workflowKey: key, n8nRole: "SCHEDULER_TRIGGER" } });
    expect((e as Error).message).toMatch(/scheduler trigger/);
    expect((e as Error).message).toMatch(/never claims or executes jobs/);
    expect(() => assertExecutorAllowed(key, "BUILT_IN")).not.toThrow();
  });

  it("rejects N8N for WF01 with an inbound-webhook explanation", () => {
    expect(n8nRole("wf01_incoming_whatsapp")).toBe("INBOUND_WEBHOOK");
    const e = rejection("wf01_incoming_whatsapp");
    expect(e).toMatchObject({ code: "VALIDATION_FAILED", status: 422, details: { workflowKey: "wf01_incoming_whatsapp", n8nRole: "INBOUND_WEBHOOK" } });
    expect((e as Error).message).toMatch(/inbound webhook orchestration/);
    expect((e as Error).message).not.toMatch(/scheduler/);
    expect(() => assertExecutorAllowed("wf01_incoming_whatsapp", "BUILT_IN")).not.toThrow();
  });

  it.each([...EXECUTOR_WORKFLOWS])("allows N8N for job-claiming workflow %s", (key) => {
    expect(n8nRole(key)).toBe("JOB_EXECUTOR");
    expect(() => assertExecutorAllowed(key, "N8N")).not.toThrow();
  });

  it("stamps new jobs of built-in-only workflows BUILT_IN even if the row says N8N", () => {
    for (const key of BUILT_IN_ONLY_WORKFLOW_KEYS) expect(effectiveExecutor(key, "N8N")).toBe("BUILT_IN");
    expect(effectiveExecutor("wf03_booking_confirmation", "N8N")).toBe("N8N");
    expect(effectiveExecutor("wf03_booking_confirmation", "BUILT_IN")).toBe("BUILT_IN");
    expect(effectiveExecutor("wf03_booking_confirmation", undefined)).toBe("BUILT_IN");
  });

  it("classifies every seeded workflow (all 12) consistently with the n8n schedule lists", () => {
    expect(WORKFLOW_DEFINITIONS).toHaveLength(12);
    for (const { key } of WORKFLOW_DEFINITIONS) {
      const expected: N8nRole = EXECUTOR_WORKFLOWS.includes(key) ? "JOB_EXECUTOR" : SCHEDULER_WORKFLOWS.includes(key) ? "SCHEDULER_TRIGGER" : "INBOUND_WEBHOOK";
      expect(n8nRole(key), key).toBe(expected);
    }
  });
});

describe("generated n8n workflow definitions", () => {
  it("contain all 12 workflows, one file per seeded workflow, each valid JSON with nodes and connections", () => {
    expect(generated).toHaveLength(12);
    expect(generated.map((g) => g.key).sort()).toEqual(WORKFLOW_DEFINITIONS.map((w) => w.key).sort());
    for (const g of generated) {
      expect(Array.isArray(g.json.nodes) && g.json.nodes.length > 0, g.file).toBe(true);
      expect(g.json.connections, g.file).toBeTypeOf("object");
      expect(WORKFLOW_DEFINITIONS.find((w) => w.key === g.key)!.file, g.file).toBe(g.file);
    }
  });

  it.each(generated.map((g) => [g.file, g] as const))("%s calls exactly the endpoint its executor policy expects", (_file, g) => {
    expect(g.roles, g.file).toHaveLength(1);
    expect(g.roles[0], g.file).toBe(n8nRole(g.key));
  });
});
