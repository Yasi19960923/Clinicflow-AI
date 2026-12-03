/** Live (paid) AI is granted only to explicitly authorized, non-demo organizations when a key is configured. */
import { describe, expect, it } from "vitest";
import { decideLiveAccess } from "@/features/ai-agent/live-access";

const ORG = "10000000-0000-0000-0000-0000000000aa";
const cfg = (over: Partial<{ apiKeyConfigured: boolean; allowedOrgIds: string[] }> = {}) => ({ apiKeyConfigured: true, allowedOrgIds: [ORG], ...over });

describe("live AI access", () => {
  it("is granted to an authorized, non-demo organization with a key", () => {
    expect(decideLiveAccess(cfg(), { id: ORG, isDemo: false })).toEqual({ live: true });
    expect(decideLiveAccess(cfg(), { id: ORG.toUpperCase(), isDemo: false })).toEqual({ live: true });
  });
  it("keeps public demo sandboxes on the mock even if their id were listed", () => {
    expect(decideLiveAccess(cfg(), { id: ORG, isDemo: true })).toEqual({ live: false, reason: "DEMO_SANDBOX" });
  });
  it("keeps every unlisted organization on the mock", () => {
    expect(decideLiveAccess(cfg({ allowedOrgIds: [] }), { id: ORG, isDemo: false })).toEqual({ live: false, reason: "NOT_AUTHORIZED" });
    expect(decideLiveAccess(cfg(), { id: "10000000-0000-0000-0000-0000000000bb", isDemo: false })).toEqual({ live: false, reason: "NOT_AUTHORIZED" });
  });
  it("needs a key and a known organization", () => {
    expect(decideLiveAccess(cfg({ apiKeyConfigured: false }), { id: ORG, isDemo: false })).toEqual({ live: false, reason: "NO_API_KEY" });
    expect(decideLiveAccess(cfg(), null)).toEqual({ live: false, reason: "UNKNOWN_ORGANIZATION" });
  });
});
