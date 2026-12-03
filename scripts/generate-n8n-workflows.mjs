/**
 * Generates the 12 importable n8n workflow JSON files in n8n/workflows/.
 * Only standard n8n-nodes-base nodes are used. Secrets are read from n8n
 * environment variables at runtime ($env) — nothing secret is embedded.
 *
 *   node scripts/generate-n8n-workflows.mjs                        # standard profile → n8n/workflows/ (committed)
 *   node scripts/generate-n8n-workflows.mjs --profile=preview      # → n8n/dist/preview/ (gitignored)
 *   N8N_SCHEDULE_OVERRIDES='{"wf04_appointment_reminder":"*\/10 * * * *"}' node scripts/generate-n8n-workflows.mjs --profile=preview
 *   node scripts/generate-n8n-workflows.mjs --profile=minimal --report [--max-executions=2500]
 *
 * Schedules come from scripts/n8n-schedule.mjs (profiles: standard, preview, minimal). --report prints the estimated
 * executions per month; --max-executions fails when the always-on scheduler workflows would exceed the quota.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { SCHEDULE_PROFILES, executionReport, resolveSchedules } from "./n8n-schedule.mjs";

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
const PROFILE = arg("profile") ?? process.env.N8N_SCHEDULE_PROFILE ?? "standard";
const OVERRIDES = process.env.N8N_SCHEDULE_OVERRIDES ? JSON.parse(process.env.N8N_SCHEDULE_OVERRIDES) : {};
const S = resolveSchedules(PROFILE, OVERRIDES);
const customized = PROFILE !== "standard" || Object.keys(OVERRIDES).length > 0;
const OUT = new URL(customized ? `../n8n/dist/${PROFILE}${Object.keys(OVERRIDES).length ? "-custom" : ""}/` : "../n8n/workflows/", import.meta.url);
mkdirSync(OUT, { recursive: true });
const scheduleNote = (key) => `\n\nSchedule: \`${S[key]}\` (${PROFILE} profile — ${SCHEDULE_PROFILES[PROFILE].description}). Regenerate with --profile to change it.`;

const uid = (seed) => {
  const h = createHash("sha256").update(seed).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

const signCode = (bodyExpr) => `// Sign the request: HMAC-SHA256 over "<timestamp>.<body>" (see lib/security/machine-auth.ts).
// Requires NODE_FUNCTION_ALLOW_BUILTIN=crypto and CLINICFLOW_INTERNAL_API_SECRET in the n8n environment.
const crypto = require('crypto');
const out = [];
for (const item of $input.all()) {
  const body = JSON.stringify(${bodyExpr});
  const ts = Math.floor(Date.now() / 1000).toString();
  const sig = 'sha256=' + crypto.createHmac('sha256', $env.CLINICFLOW_INTERNAL_API_SECRET).update(ts + '.' + body).digest('hex');
  out.push({ json: { ...item.json, __body: body, __ts: ts, __sig: sig } });
}
return out;`;

const node = (wf, name, type, typeVersion, position, parameters, extra = {}) => ({ parameters, id: uid(`${wf}:${name}`), name, type, typeVersion, position, ...extra });

const signedPost = (wf, name, path, position) =>
  node(wf, name, "n8n-nodes-base.httpRequest", 4.2, position, {
    method: "POST",
    url: `={{ $env.CLINICFLOW_BASE_URL }}${path}`,
    sendHeaders: true,
    headerParameters: { parameters: [
      { name: "content-type", value: "application/json" },
      { name: "x-clinicflow-timestamp", value: "={{ $json.__ts }}" },
      { name: "x-clinicflow-signature", value: "={{ $json.__sig }}" },
    ] },
    sendBody: true,
    contentType: "raw",
    rawContentType: "application/json",
    body: "={{ $json.__body }}",
    options: { timeout: 30000 },
  }, { retryOnFail: true, maxTries: 3, waitBetweenTries: 2000 });

const link = (...names) => {
  const c = {};
  for (let i = 0; i < names.length - 1; i++) c[names[i]] = { main: [[{ node: names[i + 1], type: "main", index: 0 }]] };
  return c;
};

const wrap = (key, name, nodes, connections, notes) => ({
  name: `ClinicFlow ${key.slice(2, 4)} — ${name}`,
  nodes: [node(key, "About this workflow", "n8n-nodes-base.stickyNote", 1, [-80, -220], { content: notes, height: 200, width: 520 }), ...nodes],
  connections,
  active: false,
  settings: { executionOrder: "v1", saveManualExecutions: true, saveDataErrorExecution: "all", saveDataSuccessExecution: "none", callerPolicy: "workflowsFromSameOwner" },
  pinData: {},
  meta: { templateCredsSetupCompleted: true, clinicflowWorkflowKey: key, clinicflowScheduleProfile: PROFILE, testedN8nVersion: "2.49.9" },
  tags: [],
});

/** Event-driven executor workflow: claim jobs of given types → execute each through ClinicFlow → report. */
const executorWorkflow = (key, name, jobTypes, notes, extraStep) => {
  const cron = S[key];
  notes += scheduleNote(key);
  const nodes = [
    node(key, "Poll for jobs", "n8n-nodes-base.scheduleTrigger", 1.2, [0, 0], { rule: { interval: [{ field: "cronExpression", expression: cron }] } }),
    node(key, "Sign claim", "n8n-nodes-base.code", 2, [220, 0], { jsCode: signCode(`{ workerId: 'n8n-${key}', limit: 10, jobTypes: ${JSON.stringify(jobTypes)} }`) }),
    signedPost(key, "Claim jobs", "/api/internal/jobs/claim", [440, 0]),
    node(key, "Split jobs", "n8n-nodes-base.splitOut", 1, [660, 0], { fieldToSplitOut: "data.jobs", options: {} }),
  ];
  const chain = ["Poll for jobs", "Sign claim", "Claim jobs", "Split jobs"];
  if (extraStep) { nodes.push({ ...extraStep, position: [880, 0] }); chain.push(extraStep.name); }
  nodes.push(
    node(key, "Sign execute", "n8n-nodes-base.code", 2, [1100, 0], { jsCode: signCode(`{ jobId: item.json.id, workerId: 'n8n-${key}' }`) }),
    signedPost(key, "Execute in ClinicFlow", "/api/internal/jobs/execute", [1320, 0]),
  );
  chain.push("Sign execute", "Execute in ClinicFlow");
  nodes.push(node(key, "Run now (manual test)", "n8n-nodes-base.manualTrigger", 1, [0, 180], {}));
  return wrap(key, name, nodes, { ...link(...chain), "Run now (manual test)": { main: [[{ node: "Sign claim", type: "main", index: 0 }]] } }, notes);
};

/** Scheduled workflow: tick the ClinicFlow scheduler (built-in executor does the work). */
const schedulerWorkflow = (key, name, notes) => {
  const cron = S[key];
  notes += scheduleNote(key);
  const nodes = [
    node(key, "Schedule", "n8n-nodes-base.scheduleTrigger", 1.2, [0, 0], { rule: { interval: [{ field: "cronExpression", expression: cron }] } }),
    node(key, "Tick ClinicFlow scheduler", "n8n-nodes-base.httpRequest", 4.2, [240, 0], {
      method: "POST", url: "={{ $env.CLINICFLOW_BASE_URL }}/api/internal/scheduler", sendHeaders: true,
      headerParameters: { parameters: [{ name: "authorization", value: "=Bearer {{ $env.CLINICFLOW_CRON_SECRET }}" }] }, options: { timeout: 60000 },
    }, { retryOnFail: true, maxTries: 3, waitBetweenTries: 5000 }),
    node(key, "Any dead-letters?", "n8n-nodes-base.if", 2, [480, 0], {
      conditions: { options: { caseSensitive: true, leftValue: "", typeValidation: "loose" }, combinator: "and", conditions: [{ id: uid(`${key}:cond`), leftValue: "={{ $json.data.deadLettered }}", rightValue: 0, operator: { type: "number", operation: "gt" } }] }, options: {},
    }),
    node(key, "Escalate (configure alert channel)", "n8n-nodes-base.noOp", 1, [720, -80], {}),
    node(key, "Done", "n8n-nodes-base.noOp", 1, [720, 80], {}),
    node(key, "Run now (manual test)", "n8n-nodes-base.manualTrigger", 1, [0, 180], {}),
  ];
  return wrap(key, name, nodes, {
    Schedule: { main: [[{ node: "Tick ClinicFlow scheduler", type: "main", index: 0 }]] },
    "Run now (manual test)": { main: [[{ node: "Tick ClinicFlow scheduler", type: "main", index: 0 }]] },
    "Tick ClinicFlow scheduler": { main: [[{ node: "Any dead-letters?", type: "main", index: 0 }]] },
    "Any dead-letters?": { main: [[{ node: "Escalate (configure alert channel)", type: "main", index: 0 }], [{ node: "Done", type: "main", index: 0 }]] },
  }, notes);
};

const notifyStep = (key, label) => node(key, label, "n8n-nodes-base.noOp", 1, [0, 0], {});

const workflows = {
  "01-incoming-whatsapp-message.json": (() => {
    const key = "wf01_incoming_whatsapp";
    const nodes = [
      node(key, "Normalized message event", "n8n-nodes-base.webhook", 2, [0, 0], { httpMethod: "POST", path: "clinicflow-incoming-message", authentication: "headerAuth", responseMode: "responseNode", options: {} }, { webhookId: uid(`${key}:webhook`) }),
      node(key, "Validate event", "n8n-nodes-base.code", 2, [220, 0], { jsCode: `// Reject events that are not normalized, verified message events.\nconst out = [];\nfor (const item of $input.all()) {\n  const b = item.json.body ?? item.json;\n  const ok = b && typeof b.organizationId === 'string' && ['WHATSAPP','EMAIL','INSTAGRAM','FACEBOOK','WEBSITE'].includes(b.channel) && typeof b.from === 'string' && typeof b.text === 'string' && typeof b.externalId === 'string' && b.text.length <= 4000;\n  if (!ok) throw new Error('Invalid normalized message event');\n  out.push({ json: { organizationId: b.organizationId, channel: b.channel, from: b.from, name: b.name, text: b.text, externalId: b.externalId } });\n}\nreturn out;` }),
      node(key, "Sign message", "n8n-nodes-base.code", 2, [440, 0], { jsCode: signCode("{ organizationId: item.json.organizationId, channel: item.json.channel, from: item.json.from, name: item.json.name, text: item.json.text, externalId: item.json.externalId }") }),
      signedPost(key, "Process in ClinicFlow (contact, lead, AI, safety, reply/handover)", "/api/internal/messages", [660, 0]),
      node(key, "Respond", "n8n-nodes-base.respondToWebhook", 1.1, [900, 0], { respondWith: "json", responseBody: "={{ { received: true, conversationId: $json.data.conversationId, aiOutcome: $json.data.aiOutcome } }}", options: {} }),
    ];
    return wrap(key, "Incoming WhatsApp Message", nodes, link("Normalized message event", "Validate event", "Sign message", "Process in ClinicFlow (contact, lead, AI, safety, reply/handover)", "Respond"),
      "## WF01 Incoming message\nAccepts an ALREADY signature-verified, normalized message event (header-auth webhook) and hands it to ClinicFlow's pipeline: contact lookup, preferences, human-ownership lock, lead create/update, AI safety checks, reply or handover.\nDefault deployment: Meta → ClinicFlow /api/webhooks/whatsapp directly (built-in executor). Use this workflow when n8n is the ingestion point.");
  })(),
  "02-website-lead-capture.json": executorWorkflow("wf02_website_lead_capture", "Website Lead Capture", ["website_lead_capture"], "## WF02 Website lead capture\nClaims `website_lead_capture` jobs (emitted on lead.created), lets ClinicFlow normalize/dedupe, create the follow-up task and notify reception. Optional: add an email/Slack node to notify reception externally.\nSet the workflow executor to **n8n** in ClinicFlow → Automations before activating, otherwise the built-in executor handles these jobs.", notifyStep("wf02_website_lead_capture", "Notify reception (optional — configure)")),
  "03-appointment-booking-confirmation.json": executorWorkflow("wf03_booking_confirmation", "Appointment Booking Confirmation", ["appointment_confirmation", "calendar_sync"], "## WF03 Booking confirmation\nOn appointment.confirmed: queue the approved confirmation message (ClinicFlow enforces consent + WhatsApp window/template rules), confirm reminders are scheduled (24h/2h) and run calendar sync (minimal event content)."),
  "04-appointment-reminder.json": schedulerWorkflow("wf04_appointment_reminder", "Appointment Reminder", "## WF04 Appointment reminder\nTicks the ClinicFlow scheduler. Due reminder jobs verify the appointment is still CONFIRMED and current (version), check preferences and channel rules, send the approved reminder, and are duplicate-safe via idempotency keys `reminder-msg:<id>:v<version>:<offset>h`."),
  "05-appointment-rescheduling.json": executorWorkflow("wf05_appointment_rescheduling", "Appointment Rescheduling", ["appointment_rescheduled", "appointment_cancelled"], "## WF05 Rescheduling\nObsolete reminders are cancelled and new ones created transactionally at reschedule time; this workflow sends the updated confirmation and updates the external calendar."),
  "06-lead-follow-up.json": schedulerWorkflow("wf06_lead_follow_up", "Lead Follow-Up", "## WF06 Lead follow-up\nEligible follow-ups require consent, no opt-out, an eligible lead stage, no future appointment and no active human handling. The sequence stops on reply, booking, opt-out or the configured step limit. No bulk broadcast."),
  "07-no-show-recovery.json": executorWorkflow("wf07_no_show_recovery", "No-Show Recovery", ["no_show_recovery"], "## WF07 No-show recovery\nFor appointments explicitly marked NO_SHOW: create a staff task and, if the contact consented, offer rescheduling with the approved template."),
  "08-ai-human-handover.json": executorWorkflow("wf08_ai_human_handover", "AI Human Handover", ["handover_notify"], "## WF08 Human handover\nAutomated replies are paused transactionally (owner_type=HUMAN). This workflow assigns the least-loaded authorized staff member (clinicians for clinical items), notifies the team and keeps only a minimal administrative summary.", notifyStep("wf08_ai_human_handover", "Page on-call staff (optional — configure)")),
  "09-daily-operations-summary.json": schedulerWorkflow("wf09_daily_operations_summary", "Daily Operations Summary", "## WF09 Daily operations summary\n07:00 Asia/Dubai (03:00 UTC). ClinicFlow aggregates organization-scoped metrics and notifies managers in-app."),
  "10-integration-failure-recovery.json": schedulerWorkflow("wf10_integration_failure_recovery", "Integration Failure Recovery", "## WF10 Failure recovery\nRetries FAILED jobs whose exponential-backoff time has passed (idempotency keys prevent duplicate effects); jobs that exhaust max attempts move to DEAD_LETTER and raise a notification. The IF branch lets you wire an external alert."),
  "11-contact-opt-out.json": executorWorkflow("wf11_contact_opt_out", "Contact Opt-Out", ["opt_out_cleanup"], "## WF11 Opt-out\nPreferences and the consent event are written transactionally when STOP is received; this workflow cancels pending ineligible follow-ups."),
  "12-knowledge-base-sync.json": executorWorkflow("wf12_knowledge_sync", "Knowledge Base Synchronization", ["knowledge_index"], "## WF12 Knowledge sync\nOn knowledge.published: chunk, embed (OpenAI or deterministic mock) and replace the document's retrieval chunks; outdated versions are deactivated."),
};

for (const [file, wf] of Object.entries(workflows)) writeFileSync(new URL(file, OUT), JSON.stringify(wf, null, 2) + "\n");
console.log(`wrote ${Object.keys(workflows).length} workflows (${PROFILE} profile) to ${OUT.pathname}`);

if (process.argv.includes("--report") || arg("max-executions")) {
  const r = executionReport(S);
  console.log("\nEstimated n8n executions per month (31-day month):");
  for (const row of r.rows) console.log(`  ${row.kind.padEnd(9)} ${row.key.padEnd(36)} ${row.cron.padEnd(14)} ${String(row.perMonth).padStart(7)}`);
  console.log(`  scheduler workflows (always active): ${r.schedulerTotal}`);
  console.log(`  event executors (only if switched to the n8n executor): ${r.executorTotal}`);
  const max = arg("max-executions");
  if (max && r.schedulerTotal > Number(max)) {
    console.error(`Scheduler workflows need ${r.schedulerTotal} executions/month, above --max-executions=${max}.`);
    process.exit(1);
  }
}
