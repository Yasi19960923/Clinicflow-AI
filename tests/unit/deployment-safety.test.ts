/** Deployment safety switches that a hosted preview relies on (docs/deployment.md §2). */
import { afterEach, describe, expect, it } from "vitest";
import { env, liveMessagingAllowed, resetEnvCache } from "@/lib/env";

const saved = { ...process.env };
function withEnv(vars: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetEnvCache();
}
afterEach(() => {
  process.env = { ...saved };
  resetEnvCache();
});

describe("live external messaging", () => {
  it("is off by default", () => {
    withEnv({ APP_MODE: "demo", DEMO_MODE: undefined, LIVE_MESSAGING_ENABLED: undefined });
    expect(liveMessagingAllowed()).toBe(false);
  });
  it("stays off in demo mode even when explicitly enabled", () => {
    withEnv({ APP_MODE: "demo", LIVE_MESSAGING_ENABLED: "true" });
    expect(liveMessagingAllowed()).toBe(false);
    withEnv({ APP_MODE: "development", DEMO_MODE: "true", LIVE_MESSAGING_ENABLED: "true" });
    expect(liveMessagingAllowed()).toBe(false);
  });
});

describe("real patient data", () => {
  it("refuses to start when REAL_PATIENT_DATA_ENABLED is true", () => {
    withEnv({ APP_MODE: "demo", REAL_PATIENT_DATA_ENABLED: "true" });
    expect(() => env()).toThrow(/REAL_PATIENT_DATA_ENABLED/);
  });
});

describe("AI spend cap", () => {
  it("defaults to $2/day and accepts 0 (blocks every live call)", () => {
    withEnv({ APP_MODE: "demo", OPENAI_DAILY_SPEND_CAP_USD: undefined });
    expect(env().OPENAI_DAILY_SPEND_CAP_USD).toBe(2);
    withEnv({ APP_MODE: "demo", OPENAI_DAILY_SPEND_CAP_USD: "0" });
    expect(env().OPENAI_DAILY_SPEND_CAP_USD).toBe(0);
    withEnv({ APP_MODE: "demo", OPENAI_DAILY_SPEND_CAP_USD: "-1" });
    expect(() => env()).toThrow();
  });
});
