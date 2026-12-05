/**
 * Public demo safety with a key configured: live (paid) AI only for explicitly authorized organizations; public demo
 * sandboxes and every other organization stay on the mock. No request is sent anywhere in this file — the key is a
 * placeholder and only provider SELECTION is checked (the live provider is never invoked).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, withService, withUser } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { liveAccessFor } from "@/features/ai-agent/live-access";
import { getAgentProvider, runAgentTurn } from "@/features/ai-agent/agent";
import { getEmbeddingProvider } from "@/features/knowledge-base/openai-embeddings";
import { createDemoWorkspace } from "@/features/demo/session";
import { createWidgetSession, resolveWidgetSession } from "@/features/conversations/widget";
import { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { signMachineRequest } from "@/lib/security/machine-auth";
import { POST as internalMessages } from "@/app/api/internal/messages/route";
import { POST as internalEvents } from "@/app/api/internal/events/route";
import { orgBySlug, userByEmail } from "../support/fixtures";

const saved = { key: process.env.OPENAI_API_KEY, ids: process.env.LIVE_AI_ORGANIZATION_IDS };
let nova = "";
let crescent = "";
let demo = "";

beforeAll(async () => {
  nova = await orgBySlug("nova-aesthetic-clinic");
  crescent = await orgBySlug("crescent-dental-studio");
  demo = (await createDemoWorkspace("ip-hash-live-ai-access")).orgId;
  process.env.OPENAI_API_KEY = "sk-placeholder-never-sent";
  process.env.LIVE_AI_ORGANIZATION_IDS = `${nova},${demo}`; // the demo id is listed on purpose: it must still be refused
  resetEnvCache();
});
afterAll(async () => {
  if (saved.key === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = saved.key;
  if (saved.ids === undefined) delete process.env.LIVE_AI_ORGANIZATION_IDS;
  else process.env.LIVE_AI_ORGANIZATION_IDS = saved.ids;
  resetEnvCache();
  await closeDb();
});

describe("live AI access with an API key configured", () => {
  it("grants live AI only to the authorized, non-demo organization", async () => {
    expect(await withService((tx) => liveAccessFor(tx, nova))).toEqual({ live: true });
    expect(await withService((tx) => liveAccessFor(tx, crescent))).toEqual({ live: false, reason: "NOT_AUTHORIZED" });
    expect(await withService((tx) => liveAccessFor(tx, demo))).toEqual({ live: false, reason: "DEMO_SANDBOX" });
  });

  it("reads the organization under the caller's RLS role (no service-role elevation)", async () => {
    const novaOwner = await userByEmail("owner@nova-demo.example");
    expect(await withUser(novaOwner, (tx) => liveAccessFor(tx, nova))).toEqual({ live: true });
    // A user who is not a member cannot see the organization, so it is treated as unknown (mock), never elevated.
    expect(await withUser(novaOwner, (tx) => liveAccessFor(tx, demo))).toEqual({ live: false, reason: "UNKNOWN_ORGANIZATION" });
  });

  it("selects response and embedding providers from the same decision", async () => {
    const live = await withService((tx) => liveAccessFor(tx, nova));
    expect(getAgentProvider(live)).toMatchObject({ name: "openai", model: "gpt-5.4-mini" });
    expect(getEmbeddingProvider(live).space).toMatchObject({ provider: "openai", model: "text-embedding-3-small" });
    const sandbox = await withService((tx) => liveAccessFor(tx, demo));
    expect(getAgentProvider(sandbox).name).toBe("mock");
    expect(getEmbeddingProvider(sandbox).space.provider).toBe("mock");
  });

  it("answers anonymous demo-sandbox visitors with the mock — no paid request, no reservation", async () => {
    const r = await withService((tx) => runAgentTurn(tx, { orgId: demo, conversationId: null, contactId: null, channel: "WEBSITE", message: "What are your opening hours?", playground: true }));
    expect(r.provider).toBe("mock");
    expect(r.outcome).toBe("REPLIED");
    const [n] = await withService((tx) => tx<{ n: number }[]>`select count(*)::int as n from private.ai_spend_reservations where organization_id = ${demo}`);
    expect(n!.n).toBe(0);
  });
});

describe("anonymous website widget and live-AI organizations", () => {
  const widgetRequest = (token: string) => new NextRequest("http://localhost/api/chat/message", { method: "POST", headers: { authorization: `Bearer ${token}` } });

  it("refuses to open an anonymous chat with a live-AI organization, with the same answer as an unknown clinic", async () => {
    await expect(createWidgetSession("nova-aesthetic-clinic", "en", null)).rejects.toMatchObject({ code: "NOT_FOUND", message: "Clinic not found." });
    await expect(createWidgetSession("no-such-clinic", "en", null)).rejects.toMatchObject({ code: "NOT_FOUND", message: "Clinic not found." });
    const [n] = await withService((tx) => tx<{ n: number }[]>`select count(*)::int as n from widget_sessions where organization_id = ${nova}`);
    expect(n!.n).toBe(0);
  });

  it("still serves organizations that are not live (they stay on the mock)", async () => {
    const s = await createWidgetSession("crescent-dental-studio", "en", null);
    expect((await resolveWidgetSession(widgetRequest(s.token))).organization_id).toBe(crescent);
  });

  it("stops a chat session opened before its organization was authorized for live AI", async () => {
    const s = await createWidgetSession("crescent-dental-studio", "en", null);
    process.env.LIVE_AI_ORGANIZATION_IDS = `${nova},${crescent}`;
    resetEnvCache();
    try {
      await expect(resolveWidgetSession(widgetRequest(s.token))).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    } finally {
      process.env.LIVE_AI_ORGANIZATION_IDS = `${nova},${demo}`;
      resetEnvCache();
    }
  });
});

describe("machine ingestion endpoints and live-AI organizations (body-supplied organization ids)", () => {
  const signed = (path: string, body: object) => {
    const raw = JSON.stringify(body);
    const { timestamp, signature } = signMachineRequest(process.env.INTERNAL_API_SECRET!, raw);
    return new NextRequest(`http://localhost${path}`, { method: "POST", body: raw, headers: { "content-type": "application/json", "x-clinicflow-timestamp": timestamp, "x-clinicflow-signature": signature } });
  };
  const route = { params: Promise.resolve({}) };
  const message = (organizationId: string, externalId: string) => ({ organizationId, channel: "WHATSAPP", from: "971500000123", name: "Synthetic Visitor", text: "What are your opening hours?", externalId });
  const event = (organizationId: string) => ({ organizationId, type: "knowledge.published", aggregateType: "knowledge_document", aggregateId: randomUUID(), idempotencyKey: `test-${randomUUID()}` });

  it("/api/internal/messages refuses a live-AI organization exactly like an unknown one, and stores nothing", async () => {
    const externalId = `wamid.live-refused-${randomUUID()}`;
    const live = await internalMessages(signed("/api/internal/messages", message(nova, externalId)), route);
    const unknown = await internalMessages(signed("/api/internal/messages", message(randomUUID(), `wamid.unknown-${randomUUID()}`)), route);
    expect(live.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect((await live.json()).error).toMatchObject({ code: "NOT_FOUND", message: "Organization not found." });
    expect((await unknown.json()).error).toMatchObject({ code: "NOT_FOUND", message: "Organization not found." });
    const [n] = await withService((tx) => tx<{ n: number }[]>`select count(*)::int as n from messages where external_message_id = ${externalId}`);
    expect(n!.n).toBe(0);
    const [r] = await withService((tx) => tx<{ n: number }[]>`select count(*)::int as n from private.ai_spend_reservations where organization_id = ${nova}`);
    expect(r!.n).toBe(0);
  });

  it("/api/internal/messages still serves organizations that are not live (mock)", async () => {
    const res = await internalMessages(signed("/api/internal/messages", message(crescent, `wamid.not-live-${randomUUID()}`)), route);
    expect(res.status).toBe(200);
  });

  it("/api/internal/events refuses a live-AI organization (no knowledge re-index, no live embeddings)", async () => {
    const live = await internalEvents(signed("/api/internal/events", event(nova)), route);
    expect(live.status).toBe(404);
    expect((await live.json()).error).toMatchObject({ code: "NOT_FOUND", message: "Organization not found." });
    const ok = await internalEvents(signed("/api/internal/events", event(crescent)), route);
    expect(ok.status).toBe(201);
  });

  it("an unsigned request never reaches the organization check", async () => {
    const res = await internalMessages(new NextRequest("http://localhost/api/internal/messages", { method: "POST", body: JSON.stringify(message(nova, "wamid.unsigned-1")) }), route);
    expect(res.status).toBe(401);
  });
});

describe("mock mode without credentials", () => {
  it("keeps every organization on the mock and fully answering when no key is set", async () => {
    const key = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    resetEnvCache();
    try {
      expect(await withService((tx) => liveAccessFor(tx, nova))).toEqual({ live: false, reason: "NO_API_KEY" });
      const r = await withService((tx) => runAgentTurn(tx, { orgId: nova, conversationId: null, contactId: null, channel: "WEBSITE", message: "What are your opening hours?", playground: true }));
      expect(r).toMatchObject({ provider: "mock", outcome: "REPLIED" });
    } finally {
      process.env.OPENAI_API_KEY = key;
      resetEnvCache();
    }
  });
});
