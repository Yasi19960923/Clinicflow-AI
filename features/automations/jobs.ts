import { withService, type Tx } from "@/lib/db";
import { backoffMs } from "@/lib/queue/backoff";
import { BUILT_IN_ONLY_WORKFLOW_KEYS } from "@/features/automations/executor-policy";

export type JobRow = {
  id: string; organization_id: string; job_type: string; workflow_key: string | null; executor: string; status: string;
  payload: Record<string, unknown>; dedup_key: string; correlation_id: string | null; attempts: number; max_attempts: number;
  run_at: Date; locked_by: string | null; lease_expires_at: Date | null;
};

/**
 * Atomically claim due jobs (FOR UPDATE SKIP LOCKED) with a processing lease.
 * Abandoned PROCESSING jobs whose lease expired are reclaimed.
 */
export async function claimJobs(opts: { executor: "BUILT_IN" | "N8N"; workerId: string; limit: number; leaseSeconds?: number; orgId?: string; jobTypes?: string[] }): Promise<JobRow[]> {
  const lease = opts.leaseSeconds ?? 120;
  return withService((tx) => tx<JobRow[]>`
    update jobs j set status = 'PROCESSING', locked_by = ${opts.workerId}, lease_expires_at = now() + make_interval(secs => ${lease}),
      attempts = j.attempts + 1, updated_at = now()
    where j.id in (
      select id from jobs
      where executor = ${opts.executor}
        and ((status in ('PENDING','FAILED') and run_at <= now()) or (status = 'PROCESSING' and lease_expires_at < now()))
        and (${opts.orgId ?? null}::uuid is null or organization_id = ${opts.orgId ?? null}::uuid)
        and (${opts.jobTypes ?? null}::text[] is null or job_type = any (${opts.jobTypes ?? null}::text[]))
      order by run_at
      limit ${opts.limit}
      for update skip locked
    )
    returning j.*`);
}

export async function completeJob(tx: Tx, jobId: string, workerId: string): Promise<boolean> {
  const rows = await tx`update jobs set status = 'SUCCEEDED', completed_at = now(), lease_expires_at = null, locked_by = null, updated_at = now(),
    last_error_code = null, last_error_message = null
    where id = ${jobId} and locked_by = ${workerId} and status = 'PROCESSING' returning id`;
  return rows.length > 0;
}

export async function failJob(tx: Tx, job: JobRow, workerId: string, errorCode: string, message: string, retryable: boolean): Promise<"FAILED" | "DEAD_LETTER" | "STALE"> {
  const exhausted = !retryable || job.attempts >= job.max_attempts;
  const nextRun = new Date(Date.now() + backoffMs(job.attempts));
  const rows = await tx<{ status: string }[]>`
    update jobs set status = ${exhausted ? "DEAD_LETTER" : "FAILED"}, run_at = ${exhausted ? job.run_at : nextRun},
      last_error_code = ${errorCode}, last_error_message = ${message.slice(0, 500)}, lease_expires_at = null, locked_by = null, updated_at = now()
    where id = ${job.id} and locked_by = ${workerId} and status = 'PROCESSING' returning status`;
  if (rows.length === 0) return "STALE";
  if (exhausted) {
    await tx`insert into notifications (organization_id, recipient_roles, category, title, body, link_path, dedup_key)
      values (${job.organization_id}, ${["OWNER", "ADMIN", "MANAGER"]}, 'RETRY_EXHAUSTED', ${`Job moved to dead-letter: ${job.job_type}`},
              ${`Error ${errorCode}. Manual retry available in the Automation Center.`}, '/automations', ${`dlq:${job.id}`})
      on conflict do nothing`;
  }
  return exhausted ? "DEAD_LETTER" : "FAILED";
}

/** Authorized manual retry: re-queue a FAILED or DEAD_LETTER job immediately with a fresh attempt budget. */
/**
 * Manual retry. A job of a built-in-only workflow is re-stamped BUILT_IN: an N8N job of such a workflow (left from a
 * misconfiguration before the executor policy) would otherwise be retried into a PENDING job that nothing claims.
 */
export async function retryJob(tx: Tx, orgId: string, jobId: string): Promise<boolean> {
  const rows = await tx`update jobs set status = 'PENDING', run_at = now(), attempts = 0, last_error_code = null, last_error_message = null, updated_at = now(),
      executor = case when workflow_key = any (${[...BUILT_IN_ONLY_WORKFLOW_KEYS]}::text[]) then 'BUILT_IN' else executor end
    where id = ${jobId} and organization_id = ${orgId} and status in ('FAILED','DEAD_LETTER') returning id`;
  return rows.length > 0;
}
