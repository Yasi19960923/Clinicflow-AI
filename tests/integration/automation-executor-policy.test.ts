/**
 * Route-level tests for PATCH /api/automations/[id]: the real handler, auth context resolution (membership under RLS),
 * permission check, rate limit and database. Only the session cookie layer is replaced by a test double.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { closeDb, db, withService } from "@/lib/db";
import { enqueueJob } from "@/features/automations/outbox";
import { BUILT_IN_ONLY_WORKFLOW_KEYS } from "@/features/automations/executor-policy";
import { orgBySlug, userByEmail } from "../support/fixtures";

const session = vi.hoisted(() => ({ userId: null as string | null, orgId: null as string | null }));
vi.mock("@/lib/auth/session", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/session")>()),
  getSessionUser: async () => (session.userId ? { userId: session.userId, sessionId: null, provider: "local" as const } : null),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (name === "cf_org" && session.orgId ? { name, value: session.orgId } : undefined) }),
  headers: async () => new Headers(),
}));

const { PATCH } = await import("@/app/api/automations/[id]/route");
const { POST: RETRY } = await import("@/app/api/automations/[id]/retry/route");

afterAll(closeDb);

let nova: string, crescent: string;
let novaOwner: string, novaAdmin: string, novaManager: string, novaViewer: string, crescentOwner: string;
const wfIds: Record<string, string> = {};

beforeAll(async () => {
  [nova, crescent] = await Promise.all([orgBySlug("nova-aesthetic-clinic"), orgBySlug("crescent-dental-studio")]);
  novaOwner = await userByEmail("owner@nova-demo.example");
  novaAdmin = await userByEmail("admin@nova-demo.example");
  novaManager = await userByEmail("manager@nova-demo.example");
  novaViewer = await userByEmail("viewer@nova-demo.example");
  crescentOwner = await userByEmail("owner@crescent-demo.example");
  const rows = await withService((tx) => tx<{ id: string; key: string }[]>`select id, key from automation_workflows where organization_id = ${nova}`);
  for (const r of rows) wfIds[r.key] = r.id;
});

beforeEach(() => { session.userId = null; session.orgId = null; });

function as(userId: string | null, orgId: string | null) { session.userId = userId; session.orgId = orgId; }

async function patch(id: string, body: unknown) {
  const req = new NextRequest(`http://localhost:3000/api/automations/${id}`, { method: "PATCH", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  const res = await PATCH(req, { params: Promise.resolve({ id }) });
  return { status: res.status, body: (await res.json()) as { data?: unknown; error?: { code: string; message: string } } };
}

/** Workflow row, all of its jobs and its audit/execution counts: everything a rejected change must leave untouched. */
async function snapshot(orgId: string, key: string) {
  return withService(async (tx) => ({
    workflow: (await tx`select executor, is_enabled, updated_at from automation_workflows where organization_id = ${orgId} and key = ${key}`)[0],
    jobs: await tx`select id, executor, status, attempts, run_at, dedup_key, updated_at from jobs where organization_id = ${orgId} and workflow_key = ${key} order by id`,
    audits: (await tx<{ n: number }[]>`select count(*)::int as n from audit_logs where organization_id = ${orgId} and action = 'automation.workflow_updated'`)[0]!.n,
    executions: (await tx<{ n: number }[]>`select count(*)::int as n from automation_executions e join automation_workflows w on w.id = e.workflow_id where w.organization_id = ${orgId} and w.key = ${key}`)[0]!.n,
  }));
}

/** A PENDING and a FAILED job for the workflow, so "jobs unchanged" is checked against real rows. */
async function seedJobs(orgId: string, key: string) {
  await withService(async (tx) => {
    await enqueueJob(tx, { orgId, jobType: "daily_summary", workflowKey: key, payload: {}, dedupKey: `exec-policy:${key}:${randomUUID()}`, runAt: new Date(Date.now() + 86_400_000) });
    const id = await enqueueJob(tx, { orgId, jobType: "daily_summary", workflowKey: key, payload: {}, dedupKey: `exec-policy:${key}:${randomUUID()}`, runAt: new Date(Date.now() + 86_400_000) });
    await tx`update jobs set status = 'FAILED', attempts = 1, last_error_code = 'TEST' where id = ${id}`;
  });
}

const seededBuiltInOnly = BUILT_IN_ONLY_WORKFLOW_KEYS.filter((k) => k !== "system_retention"); // internal: no workflow row

describe("PATCH /api/automations/[id] executor policy", () => {
  it.each(seededBuiltInOnly)("rejects N8N for built-in-only %s before writing anything", async (key) => {
    await seedJobs(nova, key);
    const before = await snapshot(nova, key);
    expect(before.workflow).toMatchObject({ executor: "BUILT_IN" });
    expect(before.jobs.length).toBeGreaterThanOrEqual(2);
    as(novaOwner, nova);
    const r = await patch(wfIds[key]!, { executor: "N8N", isEnabled: false });
    expect(r.status).toBe(422);
    expect(r.body.error).toMatchObject({ code: "VALIDATION_FAILED" });
    expect(r.body.error!.message).toMatch(key === "wf01_incoming_whatsapp" ? /inbound webhook orchestration/ : /scheduler trigger/);
    expect(await snapshot(nova, key)).toEqual(before); // is_enabled not flipped either: nothing was written
  });

  it("allows an OWNER and an ADMIN to move a job-claiming workflow to n8n and back; jobs move with it", async () => {
    const key = "wf03_booking_confirmation";
    await seedJobs(nova, key);
    as(novaOwner, nova);
    expect((await patch(wfIds[key]!, { executor: "N8N" })).status).toBe(200);
    let s = await snapshot(nova, key);
    expect(s.workflow).toMatchObject({ executor: "N8N" });
    for (const j of s.jobs.filter((j) => j.status === "PENDING" || j.status === "FAILED")) expect(j.executor).toBe("N8N");
    as(novaAdmin, nova);
    expect((await patch(wfIds[key]!, { executor: "BUILT_IN" })).status).toBe(200);
    s = await snapshot(nova, key);
    expect(s.workflow).toMatchObject({ executor: "BUILT_IN" });
    for (const j of s.jobs.filter((j) => j.status === "PENDING" || j.status === "FAILED")) expect(j.executor).toBe("BUILT_IN");
  });

  it.each([
    ["unauthenticated", () => as(null, null), 401],
    ["a VIEWER", () => as(novaViewer, nova), 403],
    ["a MANAGER (no automations:configure)", () => as(novaManager, nova), 403],
  ])("refuses %s and leaves the workflow and jobs unchanged", async (_who, login, status) => {
    const key = "wf02_website_lead_capture";
    await seedJobs(nova, key);
    const before = await snapshot(nova, key);
    login();
    expect((await patch(wfIds[key]!, { executor: "N8N" })).status).toBe(status);
    expect(await snapshot(nova, key)).toEqual(before);
  });

  it("does not let another tenant's owner change a workflow (404, nothing written)", async () => {
    for (const key of ["wf02_website_lead_capture", "wf04_appointment_reminder"]) {
      const before = await snapshot(nova, key);
      as(crescentOwner, crescent);
      for (const body of [{ executor: "N8N" }, { executor: "BUILT_IN", isEnabled: false }]) {
        const r = await patch(wfIds[key]!, body);
        expect(r.status).toBe(404);
        expect(r.body.error).toMatchObject({ code: "NOT_FOUND" });
      }
      // A forged org cookie for an org the user is not a member of is ignored (falls back to the user's own org).
      as(crescentOwner, nova);
      expect((await patch(wfIds[key]!, { executor: "N8N" })).status).toBe(404);
      expect(await snapshot(nova, key)).toEqual(before);
    }
  });

  it("answers 404 for a malformed workflow id", async () => {
    as(novaOwner, nova);
    expect((await patch("not-a-uuid", { executor: "BUILT_IN" })).status).toBe(404);
  });

  it("keeps a legacy misconfigured workflow safe: new jobs run built-in, it stays editable and can be switched back", async () => {
    const key = "wf06_lead_follow_up";
    // Simulate a row (and a stranded job) written before the policy existed: bypass the database trigger as superuser.
    const strandedKey = `exec-policy:stranded:${randomUUID()}`;
    await db().begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update automation_workflows set executor = 'N8N' where organization_id = ${nova} and key = ${key}`;
      await tx`insert into jobs (organization_id, job_type, workflow_key, executor, payload, dedup_key, status, attempts, run_at)
        values (${nova}, 'follow_up_scan', ${key}, 'N8N', '{}'::jsonb, ${strandedKey}, 'PENDING', 0, now() + interval '1 day')`;
    });
    // New jobs for a built-in-only workflow are always stamped BUILT_IN, so nothing new is stranded.
    const fresh = await withService((tx) => enqueueJob(tx, { orgId: nova, jobType: "follow_up_scan", workflowKey: key, payload: {}, dedupKey: `exec-policy:${randomUUID()}`, runAt: new Date(Date.now() + 86_400_000) }));
    const [freshJob] = await withService((tx) => tx<{ executor: string }[]>`select executor from jobs where id = ${fresh}`);
    expect(freshJob!.executor).toBe("BUILT_IN");

    as(novaOwner, nova);
    expect((await patch(wfIds[key]!, { isEnabled: false })).status).toBe(200); // still editable
    expect((await patch(wfIds[key]!, { isEnabled: true })).status).toBe(200);
    expect((await patch(wfIds[key]!, { executor: "N8N" })).status).toBe(422); // cannot be re-confirmed
    const before = await snapshot(nova, key);
    expect((await patch(wfIds[key]!, { executor: "BUILT_IN" })).status).toBe(200); // remediation
    const after = await snapshot(nova, key);
    expect(after.workflow).toMatchObject({ executor: "BUILT_IN", is_enabled: true });
    const stranded = after.jobs.find((j) => j.dedup_key === strandedKey)!;
    const was = before.jobs.find((j) => j.dedup_key === strandedKey)!;
    expect(stranded).toMatchObject({ executor: "BUILT_IN", status: "PENDING", attempts: 0, id: was.id });
    expect(stranded.run_at).toEqual(was.run_at);
    expect(after.executions).toBe(before.executions); // execution history untouched
    expect(after.audits).toBe(before.audits + 1);
  });
});

describe("POST /api/automations/[id]/retry (job id) with legacy N8N jobs", () => {
  it("re-stamps a built-in-only workflow's dead-letter N8N job BUILT_IN; a job-claiming workflow's n8n job keeps N8N", async () => {
    const insert = (key: string, jobType: string) => withService(async (tx) => (await tx<{ id: string }[]>`
      insert into jobs (organization_id, job_type, workflow_key, executor, payload, dedup_key, status, attempts, max_attempts, run_at, last_error_code)
      values (${nova}, ${jobType}, ${key}, 'N8N', '{}'::jsonb, ${`exec-policy:dlq:${randomUUID()}`}, 'DEAD_LETTER', 5, 5, now() - interval '1 hour', 'TEST') returning id`)[0]!.id);
    const stranded = await insert("wf09_daily_operations_summary", "daily_summary");
    const n8nJob = await insert("wf03_booking_confirmation", "appointment_confirmation");
    as(novaOwner, nova);
    for (const id of [stranded, n8nJob]) {
      const res = await RETRY(new NextRequest(`http://localhost:3000/api/automations/${id}/retry`, { method: "POST" }), { params: Promise.resolve({ id }) });
      expect(res.status).toBe(200);
    }
    const rows = await withService((tx) => tx<{ id: string; executor: string; status: string }[]>`select id, executor, status from jobs where id = any (${[stranded, n8nJob]}::uuid[])`);
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(byId[stranded]!.executor).toBe("BUILT_IN"); // claimable by the built-in worker; no longer stranded
    expect(byId[stranded]!.status).not.toBe("DEAD_LETTER");
    expect(byId[n8nJob]).toMatchObject({ executor: "N8N", status: "PENDING" }); // left for its n8n claimer
    await withService((tx) => tx`update jobs set status = 'CANCELLED' where id = ${n8nJob}`);
  });
});

describe("database backstop app.enforce_workflow_executor()", () => {
  it("lists exactly the TypeScript policy's built-in-only workflows and lets job-claiming workflows use N8N", async () => {
    const { EXECUTOR_WORKFLOWS } = await import("../../scripts/n8n-schedule.mjs");
    const [fn] = await db()<{ def: string }[]>`select pg_get_functiondef('app.enforce_workflow_executor()'::regprocedure) as def`;
    const def = fn!.def;
    const listed = [...def.matchAll(/'((?:wf\d{2}|system)_[a-z_]+)'/g)].map((m) => m[1]).sort();
    expect(listed).toEqual([...BUILT_IN_ONLY_WORKFLOW_KEYS].sort());

    const outcome = async (key: string) => {
      try {
        await db().begin(async (tx) => {
          const [o] = await tx<{ id: string }[]>`insert into organizations (name, slug) values ('Executor parity', ${`exec-parity-${randomUUID().slice(0, 8)}`}) returning id`;
          await tx`insert into automation_workflows (organization_id, key, name, description, trigger_description, executor) values (${o!.id}, ${key}, 'x', 'x', 'x', 'N8N')`;
          throw new Error("ROLLBACK_OK");
        });
      } catch (e) {
        if ((e as Error).message === "ROLLBACK_OK") return "accepted";
        if ((e as { code?: string }).code === "23514") return "rejected";
        throw e;
      }
      return "accepted";
    };
    for (const key of seededBuiltInOnly) expect(await outcome(key), key).toBe("rejected");
    for (const key of EXECUTOR_WORKFLOWS as string[]) expect(await outcome(key), key).toBe("accepted");
  });
});
