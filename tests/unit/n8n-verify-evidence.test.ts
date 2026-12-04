import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import {
  LIVE_WORKFLOW_FILES,
  MAX_EXECUTION_MS,
  WORKFLOW_FILES,
  evaluateWorkflowExecutions,
  finalVerdict,
  parseN8nTime,
  workflowCheckName,
  type N8nExecutionRow,
} from "../../scripts/n8n-verify-evidence.mjs";

const SINCE = "2026-12-04 10:00:00.000";
const ids = Object.fromEntries(WORKFLOW_FILES.map((f, i) => [f, `wf${i + 1}`]));
const modeFor = (f: string) => (f.startsWith("01") ? "webhook" : f.startsWith("06") || f.startsWith("09") ? "cli" : "trigger");
const ok = (file: string, over: Partial<N8nExecutionRow> = {}): N8nExecutionRow => ({
  workflowId: ids[file]!,
  mode: modeFor(file),
  status: "success",
  finished: 1,
  startedAt: "2026-12-04 10:05:00.000",
  stoppedAt: "2026-12-04 10:05:01.250",
  ...over,
});
const allGood = () => WORKFLOW_FILES.map((f) => ok(f));
const evaluate = (executions: N8nExecutionRow[], workflowIds: Record<string, string> = ids) => evaluateWorkflowExecutions({ workflowIds, executions, since: SINCE });
const byFile = (rows: ReturnType<typeof evaluate>, prefix: string) => rows.find((r) => r.file.startsWith(prefix))!;
const asResults = (rows: ReturnType<typeof evaluate>) => rows.map((r) => ({ name: r.name, ok: r.ok }));
const REQUIRED = WORKFLOW_FILES.map(workflowCheckName);

describe("n8n verification evidence", () => {
  it("covers exactly the 12 committed workflows; WF06/WF09 are the CLI-driven ones", () => {
    expect(WORKFLOW_FILES).toHaveLength(12);
    expect([...WORKFLOW_FILES].sort()).toEqual(readdirSync("n8n/workflows").filter((f) => f.endsWith(".json")).sort());
    expect(LIVE_WORKFLOW_FILES).toHaveLength(10);
    expect(WORKFLOW_FILES.filter((f) => !LIVE_WORKFLOW_FILES.includes(f))).toEqual(["06-lead-follow-up.json", "09-daily-operations-summary.json"]);
    expect(LIVE_WORKFLOW_FILES).toEqual(expect.arrayContaining(["04-appointment-reminder.json", "10-integration-failure-recovery.json"]));
  });

  it("passes only when all 12 workflows have a successful, finished execution", () => {
    const rows = evaluate(allGood());
    expect(rows.every((r) => r.ok)).toBe(true);
    expect(finalVerdict(asResults(rows), REQUIRED).ok).toBe(true);
  });

  it.each(["04", "10"])("WF%s with no execution fails the report", (prefix) => {
    const file = WORKFLOW_FILES.find((f) => f.startsWith(prefix))!;
    const rows = evaluate(allGood().filter((e) => e.workflowId !== ids[file]));
    expect(byFile(rows, prefix)).toMatchObject({ ok: false, successes: 0, detail: "no execution recorded" });
    expect(finalVerdict(asResults(rows), REQUIRED).ok).toBe(false);
  });

  it("WF10 failing while WF04 succeeds fails the report (the case the old check let through)", () => {
    const wf10 = WORKFLOW_FILES.find((f) => f.startsWith("10"))!;
    const execs = allGood().map((e) => (e.workflowId === ids[wf10] ? { ...e, status: "error", finished: 0 } : e));
    const rows = evaluate(execs);
    expect(byFile(rows, "04").ok).toBe(true);
    expect(byFile(rows, "10")).toMatchObject({ ok: false, successes: 0 });
    expect(byFile(rows, "10").detail).toContain("1 unsuccessful (error)");
    const verdict = finalVerdict(asResults(rows), REQUIRED);
    expect(verdict).toMatchObject({ ok: false, failed: [workflowCheckName(wf10)] });
  });

  it.each([["error"], ["crashed"], ["canceled"]])("a %s execution fails the workflow even next to a success", (status) => {
    const wf04 = WORKFLOW_FILES.find((f) => f.startsWith("04"))!;
    const rows = evaluate([...allGood(), ok(wf04, { status, finished: 0, startedAt: "2026-12-04 10:10:00.000", stoppedAt: "2026-12-04 10:10:02.000" })]);
    expect(byFile(rows, "04")).toMatchObject({ ok: false, successes: 1 });
    expect(byFile(rows, "04").detail).toContain(status);
  });

  it("unfinished executions (running, or success without finished/stoppedAt) do not count and fail the workflow", () => {
    const wf02 = WORKFLOW_FILES.find((f) => f.startsWith("02"))!;
    const wf03 = WORKFLOW_FILES.find((f) => f.startsWith("03"))!;
    const execs = allGood().filter((e) => e.workflowId !== ids[wf02] && e.workflowId !== ids[wf03]);
    execs.push(ok(wf02, { status: "running", finished: 0, stoppedAt: null }), ok(wf03, { finished: 0 }));
    const rows = evaluate(execs);
    expect(byFile(rows, "02")).toMatchObject({ ok: false, successes: 0 });
    expect(byFile(rows, "03")).toMatchObject({ ok: false, successes: 0 });
    expect(byFile(rows, "02").detail).toContain("unfinished");
  });

  it("an execution that exceeded the execution deadline is not evidence", () => {
    const wf05 = WORKFLOW_FILES.find((f) => f.startsWith("05"))!;
    const slow = ok(wf05, { startedAt: "2026-12-04 10:05:00.000", stoppedAt: new Date(Date.parse("2026-12-04T10:05:00Z") + MAX_EXECUTION_MS + 1000).toISOString() });
    const rows = evaluate([...allGood().filter((e) => e.workflowId !== ids[wf05]), slow]);
    expect(byFile(rows, "05")).toMatchObject({ ok: false, successes: 0 });
    expect(byFile(rows, "05").detail).toContain("execution deadline");
  });

  it("executions from before the run window or in the wrong mode do not count", () => {
    const wf01 = WORKFLOW_FILES.find((f) => f.startsWith("01"))!;
    const wf07 = WORKFLOW_FILES.find((f) => f.startsWith("07"))!;
    const execs = allGood().filter((e) => e.workflowId !== ids[wf01] && e.workflowId !== ids[wf07]);
    execs.push(ok(wf01, { mode: "manual" }), ok(wf07, { startedAt: "2026-12-04 09:59:59.000", stoppedAt: "2026-12-04 10:00:00.500" }));
    const rows = evaluate(execs);
    expect(byFile(rows, "01")).toMatchObject({ ok: false, successes: 0 });
    expect(byFile(rows, "07")).toMatchObject({ ok: false, successes: 0, detail: "no execution recorded" });
  });

  it("a workflow that was never imported fails", () => {
    const { ["12-knowledge-base-sync.json"]: _dropped, ...partial } = ids;
    const rows = evaluate(allGood(), partial);
    expect(byFile(rows, "12")).toMatchObject({ ok: false, detail: "not imported" });
  });

  it("requires a valid run-window start", () => {
    expect(() => evaluateWorkflowExecutions({ workflowIds: ids, executions: [], since: "" })).toThrow(/since/);
  });

  it("parses n8n's SQLite UTC timestamps, ISO strings and Dates alike", () => {
    const t = Date.parse("2026-12-04T10:05:00.000Z");
    expect(parseN8nTime("2026-12-04 10:05:00.000")).toBe(t);
    expect(parseN8nTime("2026-12-04T10:05:00.000Z")).toBe(t);
    expect(parseN8nTime(new Date(t))).toBe(t);
    expect(Number.isNaN(parseN8nTime(null))).toBe(true);
  });
});

describe("final verdict", () => {
  it("an empty report never passes", () => {
    expect(finalVerdict([]).ok).toBe(false);
  });
  it("a required check that never ran (aborted stage) fails even if every recorded check passed", () => {
    const verdict = finalVerdict([{ name: "all 12 workflow definitions imported and published", ok: true }], REQUIRED);
    expect(verdict.ok).toBe(false);
    expect(verdict.missing).toHaveLength(12);
  });
  it("any failed check fails the stage", () => {
    expect(finalVerdict([{ name: "a", ok: true }, { name: "b", ok: false }]).ok).toBe(false);
  });
});
