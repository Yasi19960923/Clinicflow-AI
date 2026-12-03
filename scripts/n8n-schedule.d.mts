/** Types for scripts/n8n-schedule.mjs (plain ESM, imported by the generator and by unit tests). */
export declare const SCHEDULER_WORKFLOWS: string[];
export declare const EXECUTOR_WORKFLOWS: string[];
export declare const SCHEDULE_PROFILES: Record<string, { description: string; schedules: Record<string, string> }>;
export declare function expandField(field: string, min: number, max: number): Set<number>;
export declare function parseCron(cron: string): { minutes: Set<number>; hours: Set<number> };
export declare function runsPerDay(cron: string): number;
export declare function runsPerMonth(cron: string): number;
export declare function resolveSchedules(profileName?: string, overrides?: Record<string, string>): Record<string, string>;
export declare function executionReport(schedules: Record<string, string>): {
  rows: Array<{ key: string; cron: string; perMonth: number; kind: "scheduler" | "executor" }>;
  schedulerTotal: number;
  executorTotal: number;
};
