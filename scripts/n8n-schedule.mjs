/**
 * n8n execution schedules: named profiles, per-workflow overrides and an executions-per-month calculator.
 * Pure (no I/O); used by scripts/generate-n8n-workflows.mjs and unit-tested in tests/unit/n8n-schedule.test.ts.
 *
 * Every trigger of a workflow is one n8n execution (n8n Cloud plans are metered per execution), so the schedule is
 * the main cost lever. Monthly figures assume a 31-day month (worst case).
 */

/** Workflows that only tick the ClinicFlow scheduler; these are the ones activated in every deployment. */
export const SCHEDULER_WORKFLOWS = ["wf04_appointment_reminder", "wf06_lead_follow_up", "wf09_daily_operations_summary", "wf10_integration_failure_recovery"];

/** Event executors poll for jobs; only activate them after switching a job type to the n8n executor in ClinicFlow. */
export const EXECUTOR_WORKFLOWS = [
  "wf02_website_lead_capture", "wf03_booking_confirmation", "wf05_appointment_rescheduling", "wf07_no_show_recovery",
  "wf08_ai_human_handover", "wf11_contact_opt_out", "wf12_knowledge_sync",
];

const exec = (cron) => Object.fromEntries(EXECUTOR_WORKFLOWS.map((k) => [k, cron]));

export const SCHEDULE_PROFILES = {
  /** Self-hosted n8n (unlimited executions): responsive reminders and near-real-time executors. */
  standard: {
    description: "Self-hosted n8n — unlimited executions",
    schedules: {
      wf04_appointment_reminder: "*/5 * * * *",
      wf06_lead_follow_up: "0 * * * *",
      wf09_daily_operations_summary: "0 3 * * *",
      wf10_integration_failure_recovery: "*/10 * * * *",
      ...exec("* * * * *"),
    },
  },
  /** Hosted preview on n8n Cloud Pro (~10k executions/month): scheduler workflows only, relaxed cadence. */
  preview: {
    description: "Preview on n8n Cloud Pro (10,000 executions/month)",
    schedules: {
      wf04_appointment_reminder: "*/15 * * * *",
      wf06_lead_follow_up: "0 * * * *",
      wf09_daily_operations_summary: "0 3 * * *",
      wf10_integration_failure_recovery: "*/30 * * * *",
      ...exec("*/15 * * * *"),
    },
  },
  /** Smallest footprint, fits n8n Cloud Starter (~2,500 executions/month) with the scheduler workflows only. */
  minimal: {
    description: "n8n Cloud Starter (2,500 executions/month)",
    schedules: {
      wf04_appointment_reminder: "*/30 * * * *",
      wf06_lead_follow_up: "0 */4 * * *",
      wf09_daily_operations_summary: "0 3 * * *",
      wf10_integration_failure_recovery: "0 * * * *",
      ...exec("*/30 * * * *"),
    },
  },
};

const DAYS_PER_MONTH = 31;

/** Expands one cron field (`*`, `*\/n`, `a`, `a-b`, `a-b/n`, comma lists) to the set of matching values. */
export function expandField(field, min, max) {
  const values = new Set();
  for (const part of String(field).split(",")) {
    const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part.trim());
    if (!m) throw new Error(`Unsupported cron field "${field}"`);
    const step = m[4] ? Number(m[4]) : 1;
    if (step < 1) throw new Error(`Invalid step in "${field}"`);
    let lo = min;
    let hi = max;
    if (m[1] !== "*") {
      lo = Number(m[2]);
      hi = m[3] !== undefined ? Number(m[3]) : m[4] ? max : lo;
    }
    if (lo < min || hi > max || lo > hi) throw new Error(`Out-of-range cron field "${field}" (${min}-${max})`);
    for (let v = lo; v <= hi; v += step) values.add(v);
  }
  return values;
}

/**
 * Parses a 5-field cron. Minute and hour may use any supported syntax; day-of-month, month and day-of-week must be
 * `*` (daily-repeating schedules), which keeps the monthly estimate exact and is all the workflows need.
 */
export function parseCron(cron) {
  const f = String(cron).trim().split(/\s+/);
  if (f.length !== 5) throw new Error(`Cron "${cron}" must have 5 fields`);
  if (f[2] !== "*" || f[3] !== "*" || f[4] !== "*") throw new Error(`Cron "${cron}": only daily-repeating schedules are supported (day/month/weekday must be *)`);
  return { minutes: expandField(f[0], 0, 59), hours: expandField(f[1], 0, 23) };
}

export function runsPerDay(cron) {
  const { minutes, hours } = parseCron(cron);
  return minutes.size * hours.size;
}

export function runsPerMonth(cron) {
  return runsPerDay(cron) * DAYS_PER_MONTH;
}

/**
 * Resolves the schedule for every workflow from a profile plus optional overrides (`{"wf04_appointment_reminder": "*\/10 * * * *"}`).
 * Unknown profiles, unknown workflow keys and invalid crons are rejected.
 */
export function resolveSchedules(profileName = "standard", overrides = {}) {
  const profile = SCHEDULE_PROFILES[profileName];
  if (!profile) throw new Error(`Unknown schedule profile "${profileName}" (use: ${Object.keys(SCHEDULE_PROFILES).join(", ")})`);
  const schedules = { ...profile.schedules };
  for (const [key, cron] of Object.entries(overrides ?? {})) {
    if (!(key in schedules)) throw new Error(`Unknown workflow key in overrides: ${key}`);
    schedules[key] = cron;
  }
  for (const cron of Object.values(schedules)) parseCron(cron);
  return schedules;
}

/** Executions per month for the always-on scheduler workflows and, separately, for the optional event executors. */
export function executionReport(schedules) {
  const rows = Object.entries(schedules).map(([key, cron]) => ({ key, cron, perMonth: runsPerMonth(cron), kind: SCHEDULER_WORKFLOWS.includes(key) ? "scheduler" : "executor" }));
  const sum = (kind) => rows.filter((r) => r.kind === kind).reduce((n, r) => n + r.perMonth, 0);
  return { rows, schedulerTotal: sum("scheduler"), executorTotal: sum("executor") };
}
