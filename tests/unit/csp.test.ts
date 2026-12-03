import { describe, expect, it } from "vitest";
import { buildCsp, createNonce, widgetFrameAncestors } from "@/lib/security/csp";

describe("Content-Security-Policy", () => {
  it("uses a nonce + strict-dynamic for scripts and never allows inline scripts", () => {
    const nonce = createNonce();
    const csp = buildCsp({ nonce });
    const script = csp.split("; ").find((d) => d.startsWith("script-src"))!;
    expect(script).toContain(`'nonce-${nonce}'`);
    expect(script).toContain("'strict-dynamic'");
    expect(script).not.toContain("'unsafe-inline'");
    expect(script).not.toContain("'unsafe-eval'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
  });

  it("allows eval only in development", () => {
    expect(buildCsp({ nonce: createNonce(), dev: true })).toContain("'unsafe-eval'");
  });

  it("creates unique, sufficiently long nonces", () => {
    const set = new Set(Array.from({ length: 200 }, createNonce));
    expect(set.size).toBe(200);
    for (const n of set) expect(Buffer.from(n, "base64").length).toBe(16);
  });

  it("rejects malformed nonces (header injection)", () => {
    expect(() => buildCsp({ nonce: "abc'; script-src *" })).toThrow();
    expect(() => buildCsp({ nonce: "short" })).toThrow();
  });

  it("only accepts well-formed widget embed origins", () => {
    expect(widgetFrameAncestors(undefined)).toBe("'self'");
    expect(widgetFrameAncestors("https://clinic.example, javascript:alert(1), *, https://a.example:8443")).toBe("'self' https://clinic.example https://a.example:8443");
  });
});
