/** Types for scripts/n8n-verify-evidence.mjs (plain ESM, imported by the n8n verifier and by unit tests). */
export type N8nExecutionRow = { workflowId: string; mode: string; status: string; finished: unknown; startedAt: unknown; stoppedAt: unknown };
export type WorkflowEvidence = { file: string; workflowId: string | null; name: string; ok: boolean; successes: number; detail: string };
export declare const WORKFLOW_EVIDENCE: Readonly<Record<string, string[]>>;
export declare const WORKFLOW_FILES: readonly string[];
export declare const LIVE_WORKFLOW_FILES: readonly string[];
export declare const MAX_EXECUTION_MS: number;
export declare function workflowCheckName(file: string): string;
export declare function parseN8nTime(value: unknown): number;
export declare function evaluateWorkflowExecutions(input: {
  workflowIds: Record<string, string>;
  executions: N8nExecutionRow[];
  since: unknown;
  files?: readonly string[];
  maxExecutionMs?: number;
}): WorkflowEvidence[];
export declare function finalVerdict(
  results: Array<{ name: string; ok: boolean }>,
  required?: readonly string[],
): { ok: boolean; passed: number; total: number; failed: string[]; missing: string[] };
