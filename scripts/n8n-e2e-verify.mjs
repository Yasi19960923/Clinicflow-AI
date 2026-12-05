#!/usr/bin/env node
/**
 * Local, isolated end-to-end verification of ALL 12 n8n workflows against a local ClinicFlow (synthetic data only).
 *
 * Stages (run in order):
 *   contract  n8n NOT running. Machine-auth rejections (unsigned, wrong secret, stale timestamp, tampered body,
 *             scheduler bearer), executor ownership (built-in-only workflows refuse N8N; Nova's 7 job-executor
 *             workflows switch to N8N; Crescent stays BUILT_IN), and the claim → execute → complete contract: lease
 *             ownership, duplicate execute/complete refused, retry with backoff, dead-letter + notification,
 *             tenant isolation of claims.
 *   n8n       Imports and publishes the 12 workflow files, starts `n8n start`, produces real events through the staff
 *             API and the WF01 webhook, and waits for n8n's own schedule triggers to claim and execute every job.
 *             WF04/WF10 scheduler ticks are awaited too. While `<OUT>/n8n-ui-ready.flag` exists n8n stays up (for
 *             screenshots, max 15 min); delete the flag to finish. Execution summary → <OUT>/n8n-executions.json.
 *             Every one of the 12 workflows must then show a successful, finished execution in n8n's own execution
 *             log inside the run window, with no failed, crashed, unfinished or over-deadline execution
 *             (scripts/n8n-verify-evidence.mjs); a workflow with no execution fails the stage.
 *
 * Cleanup is unconditional: n8n runs as its own process group and is stopped (and awaited) in `finally`, on SIGINT /
 * SIGTERM, after a startup timeout or any exception; every workflow imported by this run is then unpublished and the
 * stage fails unless no process of the group is left and none of the imported workflows is still published.
 *
 * LOCAL DATABASE ONLY: the n8n stage moves one future Nova appointment into the past (a no-show needs a past start
 * time and the seed has none). The script refuses a non-local DATABASE_URL. Run `pnpm db:reset` first.
 * Prints check results and ids only, never secret values.
 *
 * Env:
 *   N8N_BIN, N8N_USER_FOLDER   local n8n 2.x executable (Node >= 24) and a THROWAWAY data folder
 *   CLINICFLOW_BASE_URL        local ClinicFlow (`pnpm build && pnpm start`), default http://localhost:3000
 *   INTERNAL_API_SECRET, CRON_SECRET, N8N_ENCRYPTION_KEY   test values, identical to the ClinicFlow process's
 *   DATABASE_URL, SEED_USER_PASSWORD   default: read from .env.local
 *   OUT                        evidence folder (results.json, state.json, n8n-executions.json)
 *
 *   N8N_SAVE_SUCCESS=1         keep successful executions in the imported copies (evidence screenshots only)
 *   N8N_START_TIMEOUT_MS       n8n startup deadline (default 180000); N8N_EXECUTION_WAIT_MS execution deadline
 *                              for the scheduled/webhook workflows (default 660000)
 *   N8N_VERIFY_FAULT=after-start  test hook: throw right after n8n is up, to prove the cleanup path
 *
 * Usage: node scripts/n8n-e2e-verify.mjs contract && node scripts/n8n-e2e-verify.mjs n8n
 */
import { createRequire } from "node:module";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { LIVE_WORKFLOW_FILES, WORKFLOW_FILES, evaluateWorkflowExecutions, finalVerdict, workflowCheckName } from "./n8n-verify-evidence.mjs";
import { runProcessGroup, startProcessGroup, stopProcessGroup, stopProcessGroupOnce } from "./n8n-process.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const req = createRequire(path.join(REPO, "package.json"));
const postgresMod = req("postgres"); const postgres = postgresMod.default ?? postgresMod;

const readEnvFile = (f) => Object.fromEntries(readFileSync(f, "utf8").split("\n").map((l) => l.replace(/\s+#.*$/, "")).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
const fileEnv = (() => { try { return readEnvFile(path.join(REPO, ".env.local")); } catch { return {}; } })();
const need = (k) => { const v = process.env[k] ?? fileEnv[k]; if (!v) throw new Error(`Missing env ${k}`); return v; };
const local = { DATABASE_URL: need("DATABASE_URL"), SEED_USER_PASSWORD: need("SEED_USER_PASSWORD") };
const secrets = { INTERNAL_API_SECRET: process.env.INTERNAL_API_SECRET, CRON_SECRET: process.env.CRON_SECRET, N8N_ENCRYPTION_KEY: process.env.N8N_ENCRYPTION_KEY };
for (const [k, v] of Object.entries(secrets)) if (!v) throw new Error(`Missing env ${k}`);
if (!["localhost", "127.0.0.1", "::1"].includes(new URL(local.DATABASE_URL).hostname)) throw new Error("Refusing to run: DATABASE_URL is not a local database.");
const BASE = (process.env.CLINICFLOW_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const OUT = process.env.OUT ?? path.join(REPO, ".n8n-e2e");
mkdirSync(OUT, { recursive: true });
const N8N_BIN = process.env.N8N_BIN;
const PORT = 5678;
const N8N_URL = `http://localhost:${PORT}`;
const sql = postgres(local.DATABASE_URL, { max: 2 });
const stage = process.argv[2];

const results = [];
const check = (name, ok, detail = "") => { results.push({ stage, name, ok: Boolean(ok), detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- ClinicFlow helpers ----------
async function login(email) {
  const r = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: local.SEED_USER_PASSWORD }) });
  if (!r.ok) throw new Error(`login ${email} → ${r.status}`);
  return r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}
async function api(cookie, method, p, body) {
  const r = await fetch(`${BASE}${p}`, { method, headers: { cookie, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, data: j.data, error: j.error };
}
async function signed(p, bodyObj, opts = {}) {
  const body = typeof bodyObj === "string" ? bodyObj : JSON.stringify(bodyObj);
  const ts = String(opts.ts ?? Math.floor(Date.now() / 1000));
  const signedBody = opts.signBody ?? body;
  const sig = `sha256=${createHmac("sha256", opts.secret ?? secrets.INTERNAL_API_SECRET).update(`${ts}.${signedBody}`).digest("hex")}`;
  const headers = { "content-type": "application/json", ...(opts.noSig ? {} : { "x-clinicflow-timestamp": ts, "x-clinicflow-signature": sig }) };
  const r = await fetch(`${BASE}${p}`, { method: "POST", headers, body });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, data: j.data, error: j.error };
}
const orgId = async (slug) => (await sql`select id from organizations where slug = ${slug}`)[0].id;
const jobFor = async (org, jobType, aggregateId) => (await sql`select * from jobs where organization_id = ${org} and job_type = ${jobType} and payload->>'aggregateId' = ${aggregateId}`)[0];
async function createLead(cookie, name) {
  const r = await api(cookie, "POST", "/api/leads", { fullName: name, phone: `+97150${Math.floor(1000000 + Math.random() * 8999999)}`, source: "WEBSITE", ignoreDuplicates: true });
  if (r.status !== 201 && r.status !== 200) throw new Error(`create lead → ${r.status} ${JSON.stringify(r.error)}`);
  return r.data.id ?? r.data.lead?.id;
}
const n8nEnv = () => ({
  ...process.env, N8N_PORT: String(PORT), N8N_LISTEN_ADDRESS: "0.0.0.0", N8N_DIAGNOSTICS_ENABLED: "false", N8N_PERSONALIZATION_ENABLED: "false",
  N8N_SECURE_COOKIE: "false", NODE_FUNCTION_ALLOW_BUILTIN: "crypto", N8N_BLOCK_ENV_ACCESS_IN_NODE: "false", N8N_ENCRYPTION_KEY: secrets.N8N_ENCRYPTION_KEY,
  GENERIC_TIMEZONE: "UTC", CLINICFLOW_BASE_URL: BASE, CLINICFLOW_INTERNAL_API_SECRET: secrets.INTERNAL_API_SECRET, CLINICFLOW_CRON_SECRET: secrets.CRON_SECRET,
  // Keep every execution row (including the soft-deleted rows of "saveDataSuccessExecution: none") until the
  // evidence has been read; the data folder is throwaway.
  EXECUTIONS_DATA_PRUNE: "false",
});
// Each CLI call runs in its own process group and is stopped (with anything it spawned) on timeout. Running groups are
// tracked so cleanup can stop them too (a signal can arrive mid-import or mid-execute). Once cleanup has started, the
// stage may start no further CLI call, so nothing is imported or published while cleanup unpublishes.
const cliGroups = new Set();
let cleaningUp = false;
const runN8n = async (args) => {
  try { return await runProcessGroup(N8N_BIN, args, { env: n8nEnv(), timeoutMs: 300_000, track: cliGroups }); }
  catch (err) { throw new Error(`n8n ${args[0]} failed: ${err.message}\n${String(err.output ?? "").trim().split("\n").slice(-8).join("\n")}`); }
};
const n8n = (...args) => (cleaningUp ? Promise.reject(new Error(`n8n ${args[0]} not started: cleanup is running`)) : runN8n(args));
const n8nDbPath = () => path.join(process.env.N8N_USER_FOLDER ?? "", ".n8n", "database.sqlite");
const withN8nDb = async (fn) => { const sqlite = await import("node:sqlite"); const db = new sqlite.DatabaseSync(n8nDbPath(), { readOnly: true }); try { return fn(db); } finally { db.close(); } };
const readExecutions = (ids) => { const known = ids.filter(Boolean); return known.length ? withN8nDb((db) => db.prepare(`select workflowId, mode, status, finished, startedAt, stoppedAt from execution_entity where workflowId in (${known.map(() => "?").join(",")})`).all(...known)) : []; };

// ---------- unconditional cleanup ----------
let server = null; // the `n8n start` process group, while running
const importedIds = []; // workflows imported (and possibly published) by THIS run
// One shared shutdown: a signal that arrives while the stage is already stopping n8n makes cleanup await that same
// shutdown (and its SIGKILL escalation) instead of treating the pending stop as done. The check is recorded once.
let serverStop = null;
function stopServer() {
  if (!server) return Promise.resolve();
  serverStop ??= stopProcessGroupOnce(server, { graceMs: 45_000, killMs: 10_000 }).then((r) => {
    check("n8n process group stopped (no leftover processes)", r.stopped, r.stopped ? (r.forced ? "stopped with SIGKILL after the grace period" : "graceful shutdown") : `still running: ${r.remaining.join(",")}`);
  });
  return serverStop;
}
async function stopCliGroups() {
  const groups = [...cliGroups];
  const stopped = await Promise.all(groups.map((c) => stopProcessGroup(c, { graceMs: 10_000, killMs: 10_000 })));
  const left = stopped.flatMap((r) => r.remaining);
  check("n8n CLI process groups stopped (no leftover processes)", stopped.every((r) => r.stopped), left.length ? `still running: ${left.join(",")}` : groups.length ? `${groups.length} in-flight CLI command(s) stopped` : "none in flight");
}
async function cleanup() {
  cleaningUp = true;
  await stopServer();
  await stopCliGroups();
  if (importedIds.length) {
    const failed = [];
    for (const id of importedIds) { try { await runN8n(["unpublish:workflow", `--id=${id}`]); } catch { failed.push(id); } }
    let published = [];
    try { published = await withN8nDb((db) => db.prepare(`select id from workflow_entity where id in (${importedIds.map(() => "?").join(",")}) and (active = 1 or activeVersionId is not null)`).all(...importedIds).map((r) => r.id)); }
    catch (err) { published = [`unreadable: ${err.message}`]; }
    check("imported test workflows unpublished (no active schedules left)", failed.length === 0 && published.length === 0, failed.length || published.length ? `unpublish failed: ${failed.join(",") || "-"}; still published: ${published.join(",") || "-"}` : `${importedIds.length} unpublished`);
  }
  for (const f of ["n8n-ready.flag", "n8n-ui-ready.flag"]) rmSync(path.join(OUT, f), { force: true });
  rmSync(path.join(OUT, "import"), { recursive: true, force: true }); // holds the generated WF01 test credential
}
const REQUIRED = { contract: [], n8n: [...WORKFLOW_FILES.map(workflowCheckName), "n8n process group stopped (no leftover processes)", "n8n CLI process groups stopped (no leftover processes)", "imported test workflows unpublished (no active schedules left)"] };
let finishing = null;
function finish(exitCodeIfOk = 0) {
  finishing ??= (async () => {
    try { await cleanup(); } catch (err) { check("cleanup", false, err instanceof Error ? err.message : String(err)); }
    await sql.end({ timeout: 5 }).catch(() => {});
    const verdict = finalVerdict(results, REQUIRED[stage] ?? []);
    for (const name of verdict.missing) check(name, false, "required check never ran (stage aborted before it)");
    let prior = [];
    try { prior = JSON.parse(readFileSync(path.join(OUT, "results.json"), "utf8")); } catch {}
    writeFileSync(path.join(OUT, "results.json"), JSON.stringify([...prior.filter((r) => r.stage !== stage), ...results], null, 2));
    const failed = results.filter((r) => !r.ok);
    console.log(`\n[${stage}] ${results.length - failed.length}/${results.length} checks passed${verdict.ok ? "" : " — STAGE FAILED"}`);
    process.exit(verdict.ok ? exitCodeIfOk : 1);
  })();
  return finishing;
}
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(sig, () => { check(`stage ${stage} interrupted`, false, sig); void finish(1); });
if (!REQUIRED[stage]) throw new Error(`Unknown stage "${stage}" (expected "contract" or "n8n")`);

const state = (() => { try { return JSON.parse(readFileSync(path.join(OUT, "state.json"), "utf8")); } catch { return {}; } })();
const saveState = () => writeFileSync(path.join(OUT, "state.json"), JSON.stringify(state, null, 2));
const EXECUTOR_KEYS = ["wf02_website_lead_capture", "wf03_booking_confirmation", "wf05_appointment_rescheduling", "wf07_no_show_recovery", "wf08_ai_human_handover", "wf11_contact_opt_out", "wf12_knowledge_sync"];

try {
  const nova = await orgId("nova-aesthetic-clinic");
  const crescent = await orgId("crescent-dental-studio");
  const novaCookie = await login("owner@nova-demo.example");
  const crescentCookie = await login("owner@crescent-demo.example");

  if (stage === "contract") {
    state.t0 = new Date().toISOString();
    // 1. Authentication of the machine APIs.
    const claimBody = { workerId: "verify-a", limit: 50, jobTypes: ["website_lead_capture"] };
    let r = await signed("/api/internal/jobs/claim", claimBody, { noSig: true });
    check("claim without signature rejected", r.status === 401 && r.error?.code === "INVALID_SIGNATURE", `HTTP ${r.status}`);
    r = await signed("/api/internal/jobs/claim", claimBody, { secret: randomBytes(32).toString("hex") });
    check("claim signed with a wrong secret rejected", r.status === 401, `HTTP ${r.status}`);
    r = await signed("/api/internal/jobs/claim", claimBody, { ts: Math.floor(Date.now() / 1000) - 600 });
    check("claim with a 10-minute-old timestamp rejected (replay window)", r.status === 401, `HTTP ${r.status}`);
    r = await signed("/api/internal/jobs/claim", { ...claimBody, limit: 1 }, { signBody: JSON.stringify(claimBody) });
    check("claim with a tampered body rejected", r.status === 401, `HTTP ${r.status}`);
    const sch = await fetch(`${BASE}/api/internal/scheduler`, { method: "POST", headers: { authorization: "Bearer wrong" } });
    check("scheduler with a wrong bearer rejected", sch.status === 401, `HTTP ${sch.status}`);
    const sch2 = await fetch(`${BASE}/api/internal/scheduler`, { method: "POST" });
    check("scheduler without credentials rejected", sch2.status === 401, `HTTP ${sch2.status}`);

    // 2. Execution ownership: only JOB_EXECUTOR workflows may move to n8n; Crescent stays on the built-in executor.
    const wfs = (await api(novaCookie, "GET", "/api/automations")).data;
    const id = Object.fromEntries(wfs.map((w) => [w.key, w.id]));
    for (const key of ["wf01_incoming_whatsapp", "wf04_appointment_reminder", "wf06_lead_follow_up", "wf09_daily_operations_summary", "wf10_integration_failure_recovery"]) {
      const x = await api(novaCookie, "PATCH", `/api/automations/${id[key]}`, { executor: "N8N" });
      check(`${key} cannot be switched to n8n (built-in only)`, x.status >= 400 && x.status < 500, `HTTP ${x.status} ${x.error?.code ?? ""}`);
    }
    for (const key of EXECUTOR_KEYS) {
      const x = await api(novaCookie, "PATCH", `/api/automations/${id[key]}`, { executor: "N8N" });
      check(`Nova ${key} switched to n8n executor`, x.status === 200, `HTTP ${x.status}`);
    }
    const crescentWfs = (await api(crescentCookie, "GET", "/api/automations")).data;
    check("Crescent workflows all remain on the built-in executor", crescentWfs.every((w) => w.executor === "BUILT_IN"), crescentWfs.map((w) => w.executor).join(","));
    const novaWfs = (await api(novaCookie, "GET", "/api/automations")).data;
    check("Nova: exactly the 7 job-executor workflows on n8n", novaWfs.filter((w) => w.executor === "N8N").map((w) => w.key).sort().join() === [...EXECUTOR_KEYS].sort().join());

    // 3. Claim / execute / complete contract (n8n is not running yet, so nothing else claims).
    const c1 = await createLead(crescentCookie, "Contract Crescent Lead (synthetic)");
    const l1 = await createLead(novaCookie, "Contract Lead One (synthetic)");
    const jc1 = await jobFor(crescent, "website_lead_capture", c1);
    const j1 = await jobFor(nova, "website_lead_capture", l1);
    check("Nova lead job stamped executor N8N", j1?.executor === "N8N" && j1.status === "PENDING", `${j1?.executor}/${j1?.status}`);
    check("Crescent lead job stamped executor BUILT_IN", jc1?.executor === "BUILT_IN" && jc1.status === "PENDING", `${jc1?.executor}/${jc1?.status}`);

    r = await signed("/api/internal/jobs/claim", claimBody);
    const claimedA = r.data?.jobs ?? [];
    check("worker A claims the Nova job", claimedA.some((j) => j.id === j1.id), `${claimedA.length} job(s)`);
    check("claim never returns another tenant's built-in job", !claimedA.some((j) => j.id === jc1.id) && claimedA.every((j) => j.organizationId === nova), [...new Set(claimedA.map((j) => j.organizationId))].join(","));
    check("claim response carries ids and non-sensitive fields only", claimedA.every((j) => Object.keys(j).sort().join() === "attempt,correlationId,id,jobType,leaseExpiresAt,organizationId,payload,workflowKey"));
    r = await signed("/api/internal/jobs/claim", { ...claimBody, workerId: "verify-b" });
    check("worker B cannot claim a job leased to A", !(r.data?.jobs ?? []).some((j) => j.id === j1.id));
    r = await signed("/api/internal/jobs/execute", { jobId: j1.id, workerId: "verify-b" });
    check("worker B cannot execute A's job (lease owner check)", r.status === 409, `HTTP ${r.status}`);
    r = await signed("/api/internal/jobs/execute", { jobId: j1.id, workerId: "verify-a" });
    check("worker A executes the job in ClinicFlow", r.status === 200, `HTTP ${r.status} outcome=${JSON.stringify(r.data?.outcome)}`);
    r = await signed("/api/internal/jobs/execute", { jobId: j1.id, workerId: "verify-a" });
    check("duplicate execute delivery is refused (no second run)", r.status === 409, `HTTP ${r.status}`);
    r = await signed("/api/internal/jobs/complete", { jobId: j1.id, workerId: "verify-a", status: "SUCCEEDED" });
    check("late completion of a finished job is refused (STALE)", r.status === 409, `HTTP ${r.status}`);
    const [ex1] = await sql`select count(*)::int n, string_agg(executor, ',') ex from automation_executions where job_id = ${j1.id}`;
    const [s1] = await sql`select status, attempts from jobs where id = ${j1.id}`;
    check("job SUCCEEDED once, one N8N execution record", s1.status === "SUCCEEDED" && ex1.n === 1 && ex1.ex === "N8N", `${s1.status} attempts=${s1.attempts} executions=${ex1.n} (${ex1.ex})`);
    // Jobs of the same type that moved to n8n with the executor switch were also leased to verify-a: release them.
    for (const j of claimedA.filter((j) => j.id !== j1.id)) await signed("/api/internal/jobs/complete", { jobId: j.id, workerId: "verify-a", status: "FAILED", errorCode: "VERIFY_RELEASE", retryable: true });

    // 4. Retry with backoff, then dead-letter.
    const l2 = await createLead(novaCookie, "Contract Lead Retry (synthetic)");
    const j2 = await jobFor(nova, "website_lead_capture", l2);
    r = await signed("/api/internal/jobs/claim", { ...claimBody, limit: 1 });
    const got2 = (r.data?.jobs ?? []).find((j) => j.id === j2.id);
    r = await signed("/api/internal/jobs/complete", { jobId: j2.id, workerId: "verify-a", status: "FAILED", errorCode: "VERIFY_TRANSIENT", retryable: true, steps: [{ step: "notify", status: "FAILED", detail: "simulated transient failure" }] });
    const [s2] = await sql`select status, attempts, extract(epoch from run_at - now())::int as wait_s from jobs where id = ${j2.id}`;
    check("retryable failure → FAILED with backoff", Boolean(got2) && r.data?.state === "FAILED" && s2.status === "FAILED" && s2.wait_s > 5, `state=${r.data?.state} attempts=${s2.attempts} next run in ~${s2.wait_s}s`);
    r = await signed("/api/internal/jobs/claim", claimBody);
    check("job is not re-claimed before its backoff expires", !(r.data?.jobs ?? []).some((j) => j.id === j2.id));
    for (const j of (r.data?.jobs ?? [])) await signed("/api/internal/jobs/complete", { jobId: j.id, workerId: "verify-a", status: "FAILED", errorCode: "VERIFY_RELEASE", retryable: true });
    const l3 = await createLead(novaCookie, "Contract Lead Dead Letter (synthetic)");
    const j3 = await jobFor(nova, "website_lead_capture", l3);
    r = await signed("/api/internal/jobs/claim", { ...claimBody, limit: 1 });
    r = await signed("/api/internal/jobs/complete", { jobId: j3.id, workerId: "verify-a", status: "FAILED", errorCode: "VERIFY_PERMANENT", retryable: false });
    const [n3] = await sql`select count(*)::int n from notifications where organization_id = ${nova} and dedup_key = ${`dlq:${j3.id}`}`;
    check("non-retryable failure → DEAD_LETTER + staff notification", r.data?.state === "DEAD_LETTER" && n3.n === 1, `state=${r.data?.state} notifications=${n3.n}`);
    const [sc] = await sql`select status, executor, attempts from jobs where id = ${jc1.id}`;
    check("Crescent job untouched by the n8n claims", sc.status === "PENDING" && sc.executor === "BUILT_IN" && sc.attempts === 0, `${sc.status}/${sc.executor} attempts=${sc.attempts}`);
    Object.assign(state, { nova, crescent, j1: j1.id, j2: j2.id, j3: j3.id, jc1: jc1.id });
    saveState();
  }

  if (stage === "n8n") {
    const tmp = path.join(OUT, "import"); mkdirSync(tmp, { recursive: true });
    const credId = `cfwf01${randomBytes(5).toString("hex")}`;
    const headerName = "x-clinicflow-n8n-key";
    const headerValue = randomBytes(24).toString("base64url");
    writeFileSync(path.join(tmp, "cred.json"), JSON.stringify([{ id: credId, name: "ClinicFlow WF01 header (local test)", type: "httpHeaderAuth", data: { name: headerName, value: headerValue } }]));
    await n8n("import:credentials", `--input=${path.join(tmp, "cred.json")}`);
    const wfDir = path.join(REPO, "n8n/workflows");
    const files = readdirSync(wfDir).filter((f) => f.endsWith(".json")).sort();
    state.n8nWorkflows = {};
    for (const f of files) {
      const wf = JSON.parse(readFileSync(path.join(wfDir, f), "utf8"));
      wf.id = `cf${f.slice(0, 2)}${randomBytes(5).toString("hex")}`;
      // The committed workflows keep no successful executions (saveDataSuccessExecution: "none"), so minute-by-minute
      // polls do not pile up. N8N_SAVE_SUCCESS=1 keeps them in this local copy only, for execution screenshots.
      if (process.env.N8N_SAVE_SUCCESS === "1") wf.settings = { ...wf.settings, saveDataSuccessExecution: "all" };
      for (const node of wf.nodes) if (node.type === "n8n-nodes-base.webhook") node.credentials = { httpHeaderAuth: { id: credId, name: "ClinicFlow WF01 header (local test)" } };
      writeFileSync(path.join(tmp, f), JSON.stringify(wf));
      importedIds.push(wf.id); // registered before import, so a failure part-way still gets unpublished
      await n8n("import:workflow", `--input=${path.join(tmp, f)}`);
      await n8n("publish:workflow", `--id=${wf.id}`);
      state.n8nWorkflows[f] = wf.id;
    }
    const importedFiles = Object.keys(state.n8nWorkflows).sort();
    check("all 12 workflow definitions imported and published", importedFiles.join() === [...WORKFLOW_FILES].sort().join(), `${importedFiles.length} workflows`);
    saveState();

    const serverStartedAt = new Date(Date.now() - 1000);
    server = startProcessGroup(N8N_BIN, ["start"], { env: n8nEnv(), stdio: ["ignore", "pipe", "pipe"] });
    state.n8nPid = server.pid; saveState();
    let log = "";
    server.stdout.on("data", (d) => { log += d; }); server.stderr.on("data", (d) => { log += d; });
    const startup = server;
    const deadline = Date.now() + Number(process.env.N8N_START_TIMEOUT_MS ?? 180_000);
    for (;;) {
      if (startup.exitCode !== null || startup.signalCode !== null) throw new Error(`n8n exited during startup (${startup.exitCode ?? startup.signalCode}):\n${log.slice(-2000)}`);
      try { if ((await fetch(`${N8N_URL}/healthz`)).ok && /Editor is now accessible|n8n ready/i.test(log)) break; } catch {}
      if (Date.now() > deadline) throw new Error(`n8n did not start within the startup deadline:\n${log.slice(-2000)}`);
      await sleep(1000);
    }
    if (process.env.N8N_VERIFY_FAULT === "after-start") throw new Error("injected fault after n8n start (N8N_VERIFY_FAULT=after-start)");
    const hook = `${N8N_URL}/webhook/clinicflow-incoming-message`;
    for (;;) {
      const probe = await fetch(hook, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => null);
      if (probe && probe.status !== 404) break;
      if (Date.now() > deadline) throw new Error(`webhook never registered:\n${log.slice(-2000)}`);
      await sleep(1000);
    }
    writeFileSync(path.join(OUT, "n8n-ready.flag"), new Date().toISOString());
    const t1 = new Date();
    state.t1 = t1.toISOString();

    // Events in Nova (n8n-owned workflows) and Crescent (built-in).
    const ev = {};
    ev.lead = await createLead(novaCookie, "n8n Website Lead (synthetic)");
    ev.crescentLead = await createLead(crescentCookie, "Built-in Crescent Lead (synthetic)");
    const [pend] = await sql`select id from appointments where organization_id = ${nova} and status = 'PENDING_CONFIRMATION' and starts_at > now() order by starts_at limit 1`;
    let r = await api(novaCookie, "POST", `/api/appointments/${pend.id}/status`, { status: "CONFIRMED" });
    check("Nova appointment confirmed (staff API)", r.status === 200, `HTTP ${r.status}`); ev.confirmed = pend.id;
    const future = await sql`select id, service_id, branch_id, provider_id, version from appointments where organization_id = ${nova} and status = 'CONFIRMED' and starts_at > now() + interval '1 day' order by starts_at limit 3`;
    r = await api(novaCookie, "POST", `/api/appointments/${future[0].id}/cancel`, { reason: "Synthetic n8n verification" });
    check("Nova appointment cancelled (staff API)", r.status === 200, `HTTP ${r.status}`); ev.cancelled = future[0].id;
    const av = await api(novaCookie, "GET", `/api/appointments/availability?serviceId=${future[1].service_id}&branchId=${future[1].branch_id}&days=7&excludeAppointmentId=${future[1].id}`);
    const slot = (av.data?.slots ?? []).find((s) => new Date(s.startsAt) > new Date(Date.now() + 2 * 86400_000));
    r = slot ? await api(novaCookie, "POST", `/api/appointments/${future[1].id}/reschedule`, { startsAt: slot.startsAt, providerId: slot.providerId }) : { status: 0 };
    check("Nova appointment rescheduled to a free slot (staff API)", r.status === 200, `HTTP ${r.status}`); ev.rescheduled = future[1].id;
    // Local fixture only: a no-show needs a start time in the past, and the seed has no past CONFIRMED appointment.
    const ns = future[2];
    for (const days of [1, 2, 3, 4, 5]) {
      try { await sql`update appointments set starts_at = date_trunc('hour', now()) - make_interval(days => ${days}) - interval '3 hours', ends_at = date_trunc('hour', now()) - make_interval(days => ${days}) - interval '2 hours' where id = ${ns.id}`; break; } catch { /* exclusion constraint: try another day */ }
    }
    r = await api(novaCookie, "POST", `/api/appointments/${ns.id}/status`, { status: "NO_SHOW" });
    check("Nova appointment marked no-show (staff API; start time moved to the past as a local fixture)", r.status === 200, `HTTP ${r.status} ${r.error?.message ?? ""}`); ev.noShow = ns.id;
    const kb = await api(novaCookie, "POST", "/api/knowledge", { title: "Parking information (synthetic)", category: "CLINIC_INFORMATION", language: "en", body: "Free visitor parking is available in the basement of the building for up to two hours. Validate your ticket at reception." });
    const kbId = kb.data?.id;
    r = await api(novaCookie, "PATCH", `/api/knowledge/${kbId}`, { action: "publish" });
    check("Nova knowledge document published", kb.status === 201 && r.status === 200, `create ${kb.status}, publish ${r.status}`); ev.knowledge = kbId;

    // WF01 (n8n webhook → ClinicFlow): clinical question → handover; STOP → opt-out; replay → de-duplicated.
    const phone = `9715009${Math.floor(10000 + Math.random() * 89999)}`;
    const send = (text, externalId, header = headerValue) => fetch(hook, { method: "POST", headers: { "content-type": "application/json", ...(header ? { [headerName]: header } : {}) }, body: JSON.stringify({ organizationId: nova, channel: "WHATSAPP", from: phone, name: "n8n Verify (synthetic)", text, externalId }) });
    const bad = await send("hello", `wamid.verify-bad-${randomUUID()}`, "wrong");
    const none = await send("hello", `wamid.verify-none-${randomUUID()}`, null);
    check("WF01 rejects a wrong or missing header", [401, 403].includes(bad.status) && [401, 403].includes(none.status), `HTTP ${bad.status}/${none.status}`);
    const x1 = `wamid.verify-clinical-${randomUUID()}`;
    let w = await send("Is laser hair removal safe for me during pregnancy?", x1);
    const wb = await w.json().catch(() => ({}));
    check("WF01 clinical question processed by ClinicFlow", w.ok && wb.received === true, `HTTP ${w.status} aiOutcome=${wb.aiOutcome}`);
    w = await send("Is laser hair removal safe for me during pregnancy?", x1);
    const [dupe] = await sql`select count(*)::int n from messages where organization_id = ${nova} and external_message_id = ${x1}`;
    check("WF01 duplicate delivery de-duplicated", w.ok && dupe.n === 1, `inbound rows=${dupe.n}`);
    const [conv] = await sql`select conversation_id from messages where organization_id = ${nova} and external_message_id = ${x1}`;
    ev.conversation = conv?.conversation_id;
    w = await send("STOP", `wamid.verify-stop-${randomUUID()}`);
    check("WF01 opt-out message processed", w.ok, `HTTP ${w.status}`);
    const [contact] = await sql`select contact_id from conversations where id = ${ev.conversation}`;
    ev.contact = contact?.contact_id;
    state.events = ev; saveState();

    // Wait for n8n's scheduled polls to claim + execute every Nova job created since t1.
    const pendingNova = async () => sql`select id, job_type, workflow_key, executor, status, attempts from jobs where organization_id = ${nova} and executor = 'N8N' and (created_at >= ${t1} or id = ${state.j2}) order by created_at`;
    let jobs = [];
    const until = Date.now() + 6 * 60_000;
    for (;;) {
      jobs = await pendingNova();
      if (jobs.length && jobs.every((j) => ["SUCCEEDED", "DEAD_LETTER"].includes(j.status))) break;
      if (Date.now() > until) break;
      await sleep(10_000);
    }
    const byType = Object.fromEntries(jobs.map((j) => [j.job_type, j]));
    for (const t of ["website_lead_capture", "appointment_confirmation", "appointment_cancelled", "appointment_rescheduled", "no_show_recovery", "handover_notify", "opt_out_cleanup", "knowledge_index"]) {
      const j = byType[t];
      check(`n8n executed ${t}`, j?.status === "SUCCEEDED", j ? `${j.workflow_key} ${j.status} attempts=${j.attempts}` : "no job");
    }
    const [retried] = await sql`select status, attempts from jobs where id = ${state.j2}`;
    check("job that failed earlier was retried by n8n after backoff and succeeded", retried.status === "SUCCEEDED" && retried.attempts >= 2, `${retried.status} attempts=${retried.attempts}`);
    const exec = await sql`select j.job_type, e.executor, e.status from automation_executions e join jobs j on j.id = e.job_id where j.id = any(${jobs.map((j) => j.id)})`;
    check("every n8n-owned job ran only under the N8N executor", exec.length > 0 && exec.every((e) => e.executor === "N8N"), `${exec.length} execution records`);
    const [cj] = await sql`select status, executor from jobs where organization_id = ${crescent} and job_type = 'website_lead_capture' and payload->>'aggregateId' = ${ev.crescentLead}`;
    state.crescentJobStatusBeforeBuiltIn = cj; saveState();
    check("Crescent (built-in) job was never claimed by n8n", cj.executor === "BUILT_IN" && (cj.status === "PENDING" || cj.status === "SUCCEEDED"), `${cj.executor}/${cj.status}`);

    // Wait until every workflow that runs on its own inside n8n (schedule triggers incl. WF04 */5 and WF10 */10, and the
    // WF01 webhook) has a successful finished execution, or the execution deadline passes. The verdict is taken below.
    const liveIds = Object.fromEntries(LIVE_WORKFLOW_FILES.map((f) => [f, state.n8nWorkflows[f]]));
    const until2 = Date.now() + Number(process.env.N8N_EXECUTION_WAIT_MS ?? 11 * 60_000);
    for (;;) {
      const rows = await readExecutions(Object.values(liveIds));
      const pendingLive = evaluateWorkflowExecutions({ workflowIds: liveIds, executions: rows, since: serverStartedAt, files: LIVE_WORKFLOW_FILES }).filter((r) => r.successes === 0);
      if (!pendingLive.length || Date.now() > until2) break;
      await sleep(15_000);
    }
    // n8n's WF04/WF10 scheduler ticks run the BUILT_IN worker: Crescent's jobs must have run there, never on n8n.
    const crescentJobs = await sql`select j.status, (select string_agg(e.executor, ',') from automation_executions e where e.job_id = j.id) as ran_by
      from jobs j where j.organization_id = ${crescent} and j.job_type = 'website_lead_capture' and j.created_at >= ${t1}`;
    check("Crescent jobs executed by the built-in worker (scheduler tick from n8n WF04/WF10)", crescentJobs.length > 0 && crescentJobs.every((j) => j.status === "SUCCEEDED" && j.ran_by === "BUILT_IN"), crescentJobs.map((j) => `${j.status}/${j.ran_by}`).join(","));
    const [cross] = await sql`select count(*)::int n from automation_executions e join jobs j on j.id = e.job_id where e.executor <> j.executor`;
    check("no job ever ran on an executor other than its own", cross.n === 0, `${cross.n} cross-executor runs`);
    writeFileSync(path.join(OUT, "n8n-ui-ready.flag"), new Date().toISOString());
    // Keep n8n up for screenshots until the screenshot step removes this flag.
    const until3 = Date.now() + 15 * 60_000;
    while (Date.now() < until3) {
      try { readFileSync(path.join(OUT, "n8n-ui-ready.flag")); } catch { break; }
      await sleep(3000);
    }
    await stopServer();
    // WF06 (hourly) and WF09 (daily 03:00) rarely fire inside the test window: run each once through the n8n CLI.
    for (const f of ["06-lead-follow-up.json", "09-daily-operations-summary.json"]) {
      let ok = false; let detail = "";
      try { const outp = (await n8n("execute", `--id=${state.n8nWorkflows[f]}`)).trim(); ok = /"status":\s*"success",\s*"finished":\s*true\s*}$/.test(outp); detail = `lastNodeExecuted=${/"lastNodeExecuted":\s*"([^"]+)"/.exec(outp)?.[1] ?? "?"}`; }
      catch (err) { detail = err instanceof Error ? err.message.split("\n")[0] : String(err); }
      check(`${f} executed once via n8n CLI (scheduler tick)`, ok, detail.slice(0, 120));
    }

    // Verdict per workflow from n8n's own execution log (soft-deleted rows of "saveDataSuccessExecution: none" included).
    const evaluated = evaluateWorkflowExecutions({ workflowIds: state.n8nWorkflows, executions: await readExecutions(Object.values(state.n8nWorkflows)), since: serverStartedAt });
    for (const r of evaluated) check(r.name, r.ok, r.detail);
    const summary = await withN8nDb((db) => db.prepare(`select w.name as workflow, e.mode, e.status, count(*) as n, min(e.startedAt) as first, max(e.stoppedAt) as last from execution_entity e join workflow_entity w on w.id = e.workflowId group by w.name, e.mode, e.status order by w.name`).all());
    writeFileSync(path.join(OUT, "n8n-executions.json"), JSON.stringify(summary, null, 2));
    console.log(JSON.stringify(summary, null, 2));
  }
} catch (err) {
  check(`stage ${stage}`, false, err instanceof Error ? err.message : String(err));
} finally {
  await finish(0);
}
