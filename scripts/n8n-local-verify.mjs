#!/usr/bin/env node
/**
 * Local end-to-end verification of n8n Workflow 01 (Incoming message, header-auth webhook).
 *
 * What it does (all local, synthetic data, nothing committed):
 *   1. Generates a random demo Header Auth credential (name + value) for this run only.
 *   2. Imports it into a local n8n instance and imports a temporary copy of
 *      n8n/workflows/01-incoming-whatsapp-message.json that references it; publishes (activates) it.
 *   3. Starts `n8n start`, POSTs a normalized message event to /webhook/clinicflow-incoming-message
 *      with the correct header, and asserts that ClinicFlow (running at CLINICFLOW_BASE_URL) processed it:
 *      a conversation + the inbound message (by external id) + an outbound reply/handover exist in the DB.
 *   4. Asserts a request with a wrong header value and one with no header are rejected (403/401),
 *      and that a replayed external id is de-duplicated.
 *   5. Stops n8n, unpublishes the temporary workflow and deletes the temporary files. Use a throwaway
 *      N8N_USER_FOLDER: the inactive workflow copy and demo credential remain in that folder's database.
 *
 * Requirements: Node >= 24 for n8n 2.x, a local n8n install, a running ClinicFlow (`pnpm start`) on the
 * same DATABASE_URL, and the same INTERNAL_API_SECRET in both processes.
 *
 * Env:
 *   N8N_BIN                 path to the n8n executable (e.g. ./node_modules/.bin/n8n of a local n8n install)
 *   N8N_USER_FOLDER         n8n data folder (use a throwaway folder)
 *   CLINICFLOW_BASE_URL     e.g. http://localhost:3200
 *   INTERNAL_API_SECRET     same value as ClinicFlow's INTERNAL_API_SECRET (signs n8n → ClinicFlow calls)
 *   DATABASE_URL            ClinicFlow database (used read-only for assertions)
 *   N8N_PORT                optional, default 5678
 *   ORGANIZATION_SLUG       optional, default nova-aesthetic-clinic (seeded, synthetic)
 *
 * Usage: node scripts/n8n-local-verify.mjs
 */
import { spawn, execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import postgres from "postgres";

const need = (k) => {
  const v = process.env[k];
  if (!v) throw new Error(`Missing env ${k}`);
  return v;
};
const N8N_BIN = need("N8N_BIN");
const BASE = need("CLINICFLOW_BASE_URL").replace(/\/$/, "");
const SECRET = need("INTERNAL_API_SECRET");
const DATABASE_URL = need("DATABASE_URL");
need("N8N_USER_FOLDER");
const PORT = Number(process.env.N8N_PORT ?? 5678);
const SLUG = process.env.ORGANIZATION_SLUG ?? "nova-aesthetic-clinic";
const N8N_URL = `http://localhost:${PORT}`;

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
};

const tmp = mkdtempSync(path.join(tmpdir(), "cf-n8n-wf01-"));
const credId = `cfwf01${randomBytes(5).toString("hex")}`;
const wfId = `cfwf01${randomBytes(5).toString("hex")}`;
// Demo-only credential, generated per run, never written to the repository.
const headerName = "x-clinicflow-n8n-key";
const headerValue = randomBytes(24).toString("base64url");

const n8nEnv = {
  ...process.env,
  N8N_PORT: String(PORT),
  N8N_LISTEN_ADDRESS: process.env.N8N_LISTEN_ADDRESS ?? "0.0.0.0", // containers without IPv6 cannot bind '::'
  N8N_DIAGNOSTICS_ENABLED: "false",
  N8N_PERSONALIZATION_ENABLED: "false",
  N8N_SECURE_COOKIE: "false",
  // The workflow's Code nodes sign the ClinicFlow request with HMAC (crypto) using env values.
  NODE_FUNCTION_ALLOW_BUILTIN: "crypto",
  N8N_BLOCK_ENV_ACCESS_IN_NODE: "false",
  CLINICFLOW_BASE_URL: BASE,
  CLINICFLOW_INTERNAL_API_SECRET: SECRET,
};
const n8n = (...args) => {
  try {
    return execFileSync(N8N_BIN, args, { env: n8nEnv, stdio: ["ignore", "pipe", "pipe"], timeout: 180_000 }).toString();
  } catch (err) {
    const out = `${err.stdout ?? ""}${err.stderr ?? ""}`.trim().split("\n").slice(-8).join("\n");
    throw new Error(`n8n ${args[0]} failed (exit ${err.status ?? "?"}):\n${out}`);
  }
};

let server;
const sql = postgres(DATABASE_URL, { max: 1 });
try {
  // A second n8n on the same port/user folder would hold the SQLite DB and make the CLI fail.
  if (await fetch(`${N8N_URL}/healthz`).then(() => true, () => false)) throw new Error(`Something is already listening on ${N8N_URL}; stop it first.`);
  const [org] = await sql`select id from organizations where slug = ${SLUG}`;
  if (!org) throw new Error(`Organization ${SLUG} not found (run pnpm db:reset)`);

  // 1–2. Credential + temporary workflow copy referencing it.
  writeFileSync(path.join(tmp, "cred.json"), JSON.stringify([{ id: credId, name: "ClinicFlow WF01 header (local demo)", type: "httpHeaderAuth", data: { name: headerName, value: headerValue } }]));
  const wf = JSON.parse(readFileSync(new URL("../n8n/workflows/01-incoming-whatsapp-message.json", import.meta.url), "utf8"));
  wf.id = wfId;
  wf.name = `${wf.name} (local verify)`;
  for (const node of wf.nodes) {
    if (node.type === "n8n-nodes-base.webhook") node.credentials = { httpHeaderAuth: { id: credId, name: "ClinicFlow WF01 header (local demo)" } };
  }
  writeFileSync(path.join(tmp, "wf.json"), JSON.stringify(wf));
  n8n("import:credentials", `--input=${path.join(tmp, "cred.json")}`);
  n8n("import:workflow", `--input=${path.join(tmp, "wf.json")}`);
  n8n("publish:workflow", `--id=${wfId}`);
  check("credential + workflow imported and published", true, `workflow ${wfId}`);

  // 3. Start n8n and wait for the webhook to be registered.
  server = spawn(N8N_BIN, ["start"], { env: n8nEnv, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  server.stdout.on("data", (d) => { log += d; });
  server.stderr.on("data", (d) => { log += d; });
  const deadline = Date.now() + 120_000;
  for (;;) {
    try {
      if ((await fetch(`${N8N_URL}/healthz`)).ok && /Editor is now accessible|n8n ready/i.test(log)) break;
    } catch { /* not up yet */ }
    if (Date.now() > deadline) throw new Error(`n8n did not start:\n${log.slice(-2000)}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  const url = `${N8N_URL}/webhook/clinicflow-incoming-message`;
  // Published workflows are activated after the editor is up; wait until the production webhook is registered
  // (an unauthenticated probe then gets 401/403 instead of 404).
  for (;;) {
    const probe = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => null);
    if (probe && probe.status !== 404) break;
    if (Date.now() > deadline) throw new Error(`webhook never registered:\n${log.slice(-2000)}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  const externalId = `wamid.n8n-verify-${randomUUID()}`;
  const event = { organizationId: org.id, channel: "WHATSAPP", from: "971500099" + String(Math.floor(Math.random() * 900) + 100), name: "n8n Verify (synthetic)", text: "What are your opening hours on Friday?", externalId };

  // 4a. Rejections first (no side effects expected).
  const wrong = await fetch(url, { method: "POST", headers: { "content-type": "application/json", [headerName]: "wrong-value" }, body: JSON.stringify(event) });
  check("wrong header value is rejected", wrong.status === 403 || wrong.status === 401, `HTTP ${wrong.status}`);
  const none = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(event) });
  check("missing header is rejected", none.status === 403 || none.status === 401, `HTTP ${none.status}`);
  const [pre] = await sql`select count(*)::int as n from messages where organization_id = ${org.id} and external_message_id = ${externalId}`;
  check("rejected requests created no message", pre.n === 0);

  // 3b. Authorized request end to end.
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", [headerName]: headerValue }, body: JSON.stringify(event) });
  const body = await res.json().catch(() => ({}));
  check("authorized webhook call succeeds", res.ok && body.received === true && typeof body.conversationId === "string", `HTTP ${res.status} ${JSON.stringify(body)}`);

  const [msg] = await sql`select m.conversation_id, m.direction from messages m where m.organization_id = ${org.id} and m.external_message_id = ${externalId}`;
  check("inbound message persisted by ClinicFlow", Boolean(msg) && msg.direction === "INBOUND", msg ? `conversation ${msg.conversation_id}` : "not found");
  if (msg) {
    const [reply] = await sql`select count(*)::int as n from messages where conversation_id = ${msg.conversation_id} and direction = 'OUTBOUND' and created_at > now() - interval '5 minutes'`;
    const [handover] = await sql`select count(*)::int as n from human_handovers where conversation_id = ${msg.conversation_id}`;
    check("AI reply (or handover) recorded for the conversation", reply.n > 0 || handover.n > 0, `outbound=${reply.n} handovers=${handover.n} aiOutcome=${body.aiOutcome}`);
  }

  // 4b. Replay of the same external id is de-duplicated by ClinicFlow.
  const replay = await fetch(url, { method: "POST", headers: { "content-type": "application/json", [headerName]: headerValue }, body: JSON.stringify(event) });
  const [count] = await sql`select count(*)::int as n from messages where organization_id = ${org.id} and external_message_id = ${externalId}`;
  check("replayed event is de-duplicated", replay.ok && count.n === 1, `HTTP ${replay.status}, inbound rows=${count.n}`);
} catch (err) {
  check("verification run", false, err instanceof Error ? err.message : String(err));
} finally {
  if (server) {
    server.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 1500));
  }
  try { n8n("unpublish:workflow", `--id=${wfId}`); } catch { /* best effort */ }
  rmSync(tmp, { recursive: true, force: true });
  await sql.end();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
