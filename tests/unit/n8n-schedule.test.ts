import { describe, expect, it } from "vitest";
import { EXECUTOR_WORKFLOWS, SCHEDULER_WORKFLOWS, SCHEDULE_PROFILES, executionReport, resolveSchedules, runsPerDay, runsPerMonth } from "../../scripts/n8n-schedule.mjs";

describe("n8n schedule calculator", () => {
  it.each([
    ["* * * * *", 1440],
    ["*/5 * * * *", 288],
    ["*/15 * * * *", 96],
    ["0 * * * *", 24],
    ["0 */4 * * *", 6],
    ["0 3 * * *", 1],
    ["0,30 8-17 * * *", 20],
    ["15-45/15 * * * *", 72],
  ])("%s runs %i times a day", (cron, perDay) => {
    expect(runsPerDay(cron)).toBe(perDay);
    expect(runsPerMonth(cron)).toBe(perDay * 31);
  });

  it.each(["* * * *", "61 * * * *", "0 24 * * *", "0 3 * * 1", "*/0 * * * *", "a * * * *", "5-1 * * * *"])("rejects %s", (cron) => {
    expect(() => runsPerDay(cron)).toThrow();
  });
});

describe("schedule profiles", () => {
  it("cover every workflow key in every profile", () => {
    for (const p of Object.values(SCHEDULE_PROFILES)) {
      expect(Object.keys(p.schedules).sort()).toEqual([...SCHEDULER_WORKFLOWS, ...EXECUTOR_WORKFLOWS].sort());
    }
  });

  it("fit the documented n8n quotas with the always-on scheduler workflows", () => {
    expect(executionReport(resolveSchedules("standard")).schedulerTotal).toBe(14_167); // self-hosted: unlimited
    expect(executionReport(resolveSchedules("preview")).schedulerTotal).toBeLessThanOrEqual(10_000); // n8n Cloud Pro
    expect(executionReport(resolveSchedules("minimal")).schedulerTotal).toBeLessThanOrEqual(2_500); // n8n Cloud Starter
  });

  it("applies validated per-workflow overrides", () => {
    const s = resolveSchedules("preview", { wf04_appointment_reminder: "*/10 * * * *" });
    expect(s.wf04_appointment_reminder).toBe("*/10 * * * *");
    expect(() => resolveSchedules("preview", { wf99_unknown: "* * * * *" })).toThrow(/Unknown workflow key/);
    expect(() => resolveSchedules("preview", { wf04_appointment_reminder: "every minute" })).toThrow();
    expect(() => resolveSchedules("nightly")).toThrow(/Unknown schedule profile/);
  });
});
