/**
 * Pure evidence rules for scripts/n8n-e2e-verify.mjs (no I/O; unit-tested in tests/unit/n8n-verify-evidence.test.ts).
 *
 * A workflow counts as verified only if n8n recorded, inside the verification window, at least one execution that
 * finished successfully in an expected mode within the execution deadline, and no execution of it failed, crashed,
 * was cancelled, ran past the deadline or is still unfinished. A workflow with no execution at all fails. The final
 * verdict fails when any check failed, when a required check is missing (e.g. the run aborted before evaluating it)
 * or when there are no checks at all, so a partial or broken run can never produce a passing report.
 */

/** Every committed workflow file and the n8n execution modes that count as evidence for it. */
export const WORKFLOW_EVIDENCE = Object.freeze({
  "01-incoming-whatsapp-message.json": ["webhook"],
  "02-website-lead-capture.json": ["trigger"],
  "03-appointment-booking-confirmation.json": ["trigger"],
  "04-appointment-reminder.json": ["trigger"],
  "05-appointment-rescheduling.json": ["trigger"],
  // WF06 (hourly) and WF09 (daily 03:00) rarely fire inside the test window; the verifier runs each once via the CLI.
  "06-lead-follow-up.json": ["cli", "trigger"],
  "07-no-show-recovery.json": ["trigger"],
  "08-ai-human-handover.json": ["trigger"],
  "09-daily-operations-summary.json": ["cli", "trigger"],
  "10-integration-failure-recovery.json": ["trigger"],
  "11-contact-opt-out.json": ["trigger"],
  "12-knowledge-base-sync.json": ["trigger"],
});
export const WORKFLOW_FILES = Object.freeze(Object.keys(WORKFLOW_EVIDENCE));
/** Workflows that run on their own inside n8n (schedule trigger or webhook), i.e. everything not driven by the CLI. */
export const LIVE_WORKFLOW_FILES = Object.freeze(WORKFLOW_FILES.filter((f) => !WORKFLOW_EVIDENCE[f].includes("cli")));
/** Same as the job lease (120 s): a run that outlives its lease could overlap a re-claim, so it is not evidence. */
export const MAX_EXECUTION_MS = 120_000;

const TERMINAL_FAILURES = new Set(["error", "crashed", "canceled", "cancelled"]);

export const workflowCheckName = (file) => `n8n workflow ${file.slice(0, 2)} (${file.replace(/^\d\d-|\.json$/g, "")}): successful completed execution`;

/** n8n's SQLite stores UTC as "YYYY-MM-DD HH:MM:SS.SSS"; also accepts ISO strings, Dates and epoch milliseconds. */
export function parseN8nTime(value) {
  if (value === null || value === undefined || value === "") return Number.NaN;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  const s = String(value).trim();
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s) ? `${s.replace(" ", "T")}${/[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? "" : "Z"}` : s;
  return Date.parse(iso);
}

/**
 * @param {{ workflowIds: Record<string, string>, executions: Array<{ workflowId: string, mode: string, status: string, finished: unknown, startedAt: unknown, stoppedAt: unknown }>, since: unknown, files?: readonly string[], maxExecutionMs?: number }} input
 */
export function evaluateWorkflowExecutions({ workflowIds, executions, since, files = WORKFLOW_FILES, maxExecutionMs = MAX_EXECUTION_MS }) {
  const sinceMs = parseN8nTime(since);
  if (!Number.isFinite(sinceMs)) throw new Error("evaluateWorkflowExecutions: a valid `since` is required");
  return files.map((file) => {
    const modes = WORKFLOW_EVIDENCE[file];
    const workflowId = workflowIds?.[file];
    const base = { file, workflowId: workflowId ?? null, name: workflowCheckName(file) };
    if (!modes) return { ...base, ok: false, successes: 0, detail: "unknown workflow file" };
    if (!workflowId) return { ...base, ok: false, successes: 0, detail: "not imported" };
    const rows = (executions ?? []).filter((e) => String(e.workflowId) === String(workflowId) && parseN8nTime(e.startedAt) >= sinceMs);
    let successes = 0;
    const failures = [];
    const unfinished = [];
    const overDeadline = [];
    const wrongMode = [];
    for (const e of rows) {
      const status = String(e.status ?? "").toLowerCase();
      if (TERMINAL_FAILURES.has(status)) { failures.push(status); continue; }
      const finished = e.finished === true || e.finished === 1 || e.finished === "1" || e.finished === "true";
      const stopped = parseN8nTime(e.stoppedAt);
      if (status !== "success" || !finished || !Number.isFinite(stopped)) { unfinished.push(status || "unknown"); continue; }
      if (stopped - parseN8nTime(e.startedAt) > maxExecutionMs) { overDeadline.push(Math.round((stopped - parseN8nTime(e.startedAt)) / 1000)); continue; }
      if (!modes.includes(e.mode)) { wrongMode.push(e.mode); continue; }
      successes += 1;
    }
    const problems = [];
    if (failures.length) problems.push(`${failures.length} unsuccessful (${[...new Set(failures)].join(",")})`);
    if (unfinished.length) problems.push(`${unfinished.length} unfinished (${[...new Set(unfinished)].join(",")})`);
    if (overDeadline.length) problems.push(`${overDeadline.length} exceeded the ${maxExecutionMs / 1000}s execution deadline (${overDeadline.join(",")}s)`);
    if (!successes) problems.push(rows.length ? `no successful ${modes.join("/")} execution` : "no execution recorded");
    const ok = successes > 0 && failures.length === 0 && unfinished.length === 0 && overDeadline.length === 0;
    const detail = ok ? `${successes} successful ${modes.join("/")} execution(s)${wrongMode.length ? `; ${wrongMode.length} in other modes ignored` : ""}` : problems.join("; ");
    return { ...base, ok, successes, detail };
  });
}

/**
 * Exit verdict of a stage. Fails on any failed check, on any required check that never ran, and on an empty report.
 * @param {Array<{ name: string, ok: boolean }>} results
 * @param {readonly string[]} [required]
 */
export function finalVerdict(results, required = []) {
  const list = Array.isArray(results) ? results : [];
  const names = new Set(list.map((r) => r.name));
  const missing = required.filter((n) => !names.has(n));
  const failed = list.filter((r) => r.ok !== true);
  const passed = list.length - failed.length;
  return { ok: list.length > 0 && failed.length === 0 && missing.length === 0, passed, total: list.length, failed: failed.map((r) => r.name), missing };
}
