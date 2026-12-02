import { describe, expect, it } from "vitest";
import { buildSimulatedPayload, parseIncomingWebhook, signPayload, verifyChallenge, verifySignature } from "@/integrations/whatsapp/webhook";
import { decryptSecret, encryptSecret, safeEqual } from "@/lib/security/crypto";
import { assertSafeOutboundUrl } from "@/lib/security/ssrf";
import { redact } from "@/lib/observability/logger";
import { signMachineRequest, verifyMachineRequest } from "@/lib/security/machine-auth";
import type { NextRequest } from "next/server";

const SECRET = "app-secret";

describe("WhatsApp webhook security", () => {
  const body = JSON.stringify(buildSimulatedPayload({ phoneNumberId: "123456", waId: "971500000001", name: "Test", text: "Hi", externalId: "wamid.1" }));
  it("accepts a valid X-Hub-Signature-256 over the raw body", () => {
    expect(verifySignature(body, signPayload(body, SECRET), SECRET)).toBe(true);
  });
  it("rejects invalid, missing, malformed and re-serialized signatures", () => {
    expect(verifySignature(body, signPayload(body, "wrong"), SECRET)).toBe(false);
    expect(verifySignature(body, null, SECRET)).toBe(false);
    expect(verifySignature(body, "sha1=abc", SECRET)).toBe(false);
    expect(verifySignature(JSON.stringify(JSON.parse(body), null, 2), signPayload(body, SECRET), SECRET)).toBe(false);
    expect(verifySignature(body, signPayload(body, SECRET), undefined)).toBe(false);
  });
  it("verifies the subscription challenge with the verify token", () => {
    expect(verifyChallenge(new URLSearchParams("hub.mode=subscribe&hub.verify_token=tok&hub.challenge=12345"), "tok")).toBe("12345");
    expect(verifyChallenge(new URLSearchParams("hub.mode=subscribe&hub.verify_token=bad&hub.challenge=12345"), "tok")).toBeNull();
    expect(verifyChallenge(new URLSearchParams("hub.mode=subscribe&hub.verify_token=tok&hub.challenge=<script>"), "tok")).toBeNull();
  });
  it("parses messages/statuses and rejects invalid payload schemas", () => {
    expect(parseIncomingWebhook(JSON.parse(body)).messages[0]).toMatchObject({ waId: "971500000001", text: "Hi", externalId: "wamid.1", phoneNumberId: "123456" });
    expect(() => parseIncomingWebhook({ object: "page", entry: [] })).toThrow();
    expect(() => parseIncomingWebhook({ object: "whatsapp_business_account", entry: [{ id: "1", changes: [{ field: "messages", value: { metadata: { phone_number_id: "1" }, messages: [{ from: "abc", id: "x", timestamp: "1", type: "text" }] } }] }] })).toThrow();
  });
});

describe("secrets and comparisons", () => {
  const key = Buffer.alloc(32, 1).toString("base64");
  it("round-trips AES-256-GCM and detects tampering", () => {
    const env = encryptSecret("whatsapp-token", key);
    expect(env).not.toContain("whatsapp-token");
    expect(decryptSecret(env, key)).toBe("whatsapp-token");
    const parts = env.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => decryptSecret(parts.join("."), key)).toThrow();
  });
  it("compares in constant time semantics", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});

describe("SSRF guard for admin-configured URLs", () => {
  it.each(["http://example.com/x", "https://localhost/x", "https://127.0.0.1/x", "https://[::1]/x", "https://169.254.169.254/latest", "https://metadata.google.internal/", "https://user:pw@example.com", "https://example.com:8443/", "https://intranet/x"])("rejects %s", (u) => {
    expect(() => assertSafeOutboundUrl(u)).toThrow();
  });
  it("allows a public https host", () => {
    expect(assertSafeOutboundUrl("https://hooks.example.com/clinicflow").hostname).toBe("hooks.example.com");
  });
});

describe("machine authentication (HMAC + timestamp)", () => {
  const mkReq = (h: Record<string, string>) => ({ headers: new Headers(h) }) as unknown as NextRequest;
  it("accepts a fresh signed request and rejects replays outside the window", () => {
    const body = '{"a":1}';
    const { timestamp, signature } = signMachineRequest("s3cret", body);
    expect(() => verifyMachineRequest(mkReq({ "x-clinicflow-timestamp": timestamp, "x-clinicflow-signature": signature }), body, "s3cret")).not.toThrow();
    expect(() => verifyMachineRequest(mkReq({ "x-clinicflow-timestamp": timestamp, "x-clinicflow-signature": signature }), body, "s3cret", Date.now() + 10 * 60_000)).toThrow();
    expect(() => verifyMachineRequest(mkReq({ "x-clinicflow-timestamp": timestamp, "x-clinicflow-signature": signature }), '{"a":2}', "s3cret")).toThrow();
    expect(() => verifyMachineRequest(mkReq({}), body, undefined)).toThrow();
  });
});

describe("log redaction", () => {
  it("never logs secrets or message content", () => {
    const out = redact({ authorization: "Bearer x", body: "I have a rash", nested: { api_key: "k", phone: "+9715", ok: 1 } }) as Record<string, unknown>;
    expect(JSON.stringify(out)).not.toMatch(/Bearer x|rash|\+9715|"k"/);
    expect((out.nested as Record<string, unknown>).ok).toBe(1);
  });
});
