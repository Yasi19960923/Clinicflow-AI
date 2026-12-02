import { afterAll, describe, expect, it } from "vitest";
import { closeDb, withService } from "@/lib/db";
import { authenticateLocal, registerLocalUser, requestPasswordReset, resetPassword, verifyEmailToken } from "@/features/auth/local-auth";
import { purgeExpiredData } from "@/features/privacy/retention";
import { orgBySlug } from "../support/fixtures";

afterAll(closeDb);

async function latestToken(email: string, path: string) {
  const [m] = await withService((tx) => tx<{ body: string }[]>`select body from mock_email_outbox where to_address = ${email} and body like ${`%/${path}?token=%`} order by created_at desc limit 1`);
  return /token=([A-Za-z0-9_-]+)/.exec(m?.body ?? "")?.[1] ?? null;
}

describe("local authentication journey", () => {
  it("register → cannot sign in until verified → verify (single-use) → sign in → reset password", async () => {
    const email = `new.user.${Date.now()}@example.com`;
    await registerLocalUser(email, "Str0ng-Passw0rd!", "New User");
    expect(await authenticateLocal(email, "Str0ng-Passw0rd!")).toEqual({ error: "UNVERIFIED" });
    const token = await latestToken(email, "verify-email");
    expect(token).toBeTruthy();
    expect(await verifyEmailToken(token!)).toBe(true);
    expect(await verifyEmailToken(token!)).toBe(false); // single use
    const ok = await authenticateLocal(email, "Str0ng-Passw0rd!");
    expect(ok).toHaveProperty("userId");
    expect(await authenticateLocal(email, "wrong-password-1")).toEqual({ error: "INVALID" });

    await requestPasswordReset(email);
    const reset = await latestToken(email, "reset-password");
    await expect(resetPassword(reset!, "short")).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    await resetPassword(reset!, "N3w-Secure-Passw0rd");
    await expect(resetPassword(reset!, "Another-Passw0rd-9")).rejects.toMatchObject({ code: "BAD_REQUEST" }); // single use
    expect(await authenticateLocal(email, "N3w-Secure-Passw0rd")).toHaveProperty("userId");
  });

  it("does not reveal whether an email is registered", async () => {
    await expect(registerLocalUser("owner@nova-demo.example", "Str0ng-Passw0rd!", "Dup")).resolves.toEqual({ ok: true });
    await expect(requestPasswordReset("nobody-here@example.com")).resolves.toEqual({ ok: true });
  });
});

describe("retention policy enforcement", () => {
  it("purges expired webhook payloads and AI logs and redacts expired message bodies", async () => {
    const orgId = await orgBySlug("crescent-dental-studio");
    const ids = await withService(async (tx) => {
      await tx`update retention_policies set message_retention_days = 30, webhook_payload_retention_days = 7, ai_interaction_retention_days = 30 where organization_id = ${orgId}`;
      const [w] = await tx<{ id: string }[]>`insert into webhook_events (organization_id, provider, event_kind, dedup_key, signature_valid, payload, received_at)
        values (${orgId}, 'SIMULATOR', 'message', ${`old-${Date.now()}`}, true, '{}', now() - interval '10 days') returning id`;
      const [conv] = await tx<{ id: string }[]>`select id from conversations where organization_id = ${orgId} limit 1`;
      const [m] = await tx<{ id: string }[]>`insert into messages (organization_id, conversation_id, direction, sender_type, body, created_at)
        values (${orgId}, ${conv!.id}, 'INBOUND', 'CUSTOMER', 'old synthetic message', now() - interval '40 days') returning id`;
      const [fresh] = await tx<{ id: string }[]>`insert into messages (organization_id, conversation_id, direction, sender_type, body) values (${orgId}, ${conv!.id}, 'INBOUND', 'CUSTOMER', 'fresh message') returning id`;
      return { w: w!.id, m: m!.id, fresh: fresh!.id };
    });
    const r = await purgeExpiredData({ orgId });
    expect(r.webhookEvents).toBeGreaterThanOrEqual(1);
    expect(r.messagesRedacted).toBeGreaterThanOrEqual(1);
    const [w] = await withService((tx) => tx`select 1 from webhook_events where id = ${ids.w}`);
    expect(w).toBeUndefined();
    const msgs = await withService((tx) => tx<{ id: string; body: string }[]>`select id, body from messages where id in (${ids.m}, ${ids.fresh})`);
    expect(msgs.find((x) => x.id === ids.m)!.body).toBe("[expired per retention policy]");
    expect(msgs.find((x) => x.id === ids.fresh)!.body).toBe("fresh message");
    const [audit] = await withService((tx) => tx<{ n: number }[]>`select count(*)::int as n from audit_logs where organization_id = ${orgId} and action = 'privacy.retention_purge'`);
    expect(audit!.n).toBeGreaterThanOrEqual(1);
  });
});
