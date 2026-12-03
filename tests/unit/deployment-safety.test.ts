/** Deployment safety switches that a hosted preview relies on (docs/deployment.md §2). */
import { afterEach, describe, expect, it } from "vitest";
import { env, liveMessagingAllowed, resetEnvCache, sessionSecret } from "@/lib/env";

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

describe("session signing secret", () => {
  const pooler = "postgresql://postgres.abcdefghijklmnopqrst:pw@aws-0-eu-central-1.pooler.supabase.com:6543/postgres";
  it("uses the dev-only fallback only against a local database", () => {
    withEnv({ APP_MODE: "demo", APP_SESSION_SECRET: undefined, DATABASE_TARGET: undefined, DATABASE_URL: "postgres://postgres:postgres@localhost:5432/clinicflow" });
    expect(sessionSecret()).toMatch(/^dev-only/);
  });
  it("is required on a hosted (Supabase or other remote) database, even in demo mode", () => {
    withEnv({ APP_MODE: "demo", APP_SESSION_SECRET: undefined, DATABASE_TARGET: undefined, DATABASE_URL: pooler });
    expect(() => sessionSecret()).toThrow(/APP_SESSION_SECRET/);
    withEnv({ APP_MODE: "demo", APP_SESSION_SECRET: undefined, DATABASE_URL: "postgres://u:p@db.example.net:5432/app" });
    expect(() => sessionSecret()).toThrow(/APP_SESSION_SECRET/);
    withEnv({ APP_MODE: "demo", APP_SESSION_SECRET: undefined, DATABASE_URL: "postgres://postgres:postgres@localhost:5432/clinicflow", DATABASE_TARGET: "supabase" });
    expect(() => sessionSecret()).toThrow(/APP_SESSION_SECRET/);
  });
  it("must be at least 32 characters on a hosted database", () => {
    withEnv({ APP_MODE: "demo", APP_SESSION_SECRET: "short-secret", DATABASE_TARGET: undefined, DATABASE_URL: pooler });
    expect(() => sessionSecret()).toThrow(/32 characters/);
    withEnv({ APP_MODE: "demo", APP_SESSION_SECRET: "x".repeat(32), DATABASE_URL: pooler });
    expect(sessionSecret()).toBe("x".repeat(32));
  });
});

describe("AI spend cap", () => {
  it("defaults to $0.50/day and accepts 0 (blocks every live call)", () => {
    withEnv({ APP_MODE: "demo", OPENAI_DAILY_SPEND_CAP_USD: undefined });
    expect(env().OPENAI_DAILY_SPEND_CAP_USD).toBe(0.5);
    withEnv({ APP_MODE: "demo", OPENAI_DAILY_SPEND_CAP_USD: "0" });
    expect(env().OPENAI_DAILY_SPEND_CAP_USD).toBe(0);
    withEnv({ APP_MODE: "demo", OPENAI_DAILY_SPEND_CAP_USD: "-1" });
    expect(() => env()).toThrow();
  });
});

describe("live AI model and access defaults", () => {
  it("defaults to gpt-5.4-mini + text-embedding-3-small; the deprecated gpt-5-mini is not a default", () => {
    withEnv({ APP_MODE: "demo", OPENAI_MODEL: undefined, OPENAI_EMBEDDING_MODEL: undefined });
    expect(env().OPENAI_MODEL).toBe("gpt-5.4-mini");
    expect(env().OPENAI_EMBEDDING_MODEL).toBe("text-embedding-3-small");
  });
  it("authorizes no organization for live AI unless listed", () => {
    withEnv({ APP_MODE: "demo", LIVE_AI_ORGANIZATION_IDS: undefined });
    expect(env().LIVE_AI_ORGANIZATION_IDS).toEqual([]);
    withEnv({ APP_MODE: "demo", LIVE_AI_ORGANIZATION_IDS: " 10000000-0000-0000-0000-0000000000AA , ,10000000-0000-0000-0000-0000000000bb" });
    expect(env().LIVE_AI_ORGANIZATION_IDS).toEqual(["10000000-0000-0000-0000-0000000000aa", "10000000-0000-0000-0000-0000000000bb"]);
    withEnv({ APP_MODE: "demo", LIVE_AI_ORGANIZATION_IDS: "nova-aesthetic-clinic" });
    expect(() => env()).toThrow(/LIVE_AI_ORGANIZATION_IDS/);
  });
});
