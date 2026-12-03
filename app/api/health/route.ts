import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAuthContext } from "@/lib/auth/context";
import { can } from "@/lib/permissions";
import { env, isDemoMode, liveMessagingAllowed } from "@/lib/env";
import { modelStatus } from "@/lib/openai/client";

export const dynamic = "force-dynamic";

/** Public: minimal status. Authorized admins additionally get non-secret diagnostics. */
export async function GET() {
  const started = Date.now();
  let dbOk = false;
  try {
    await db()`select 1`;
    dbOk = true;
  } catch {
    dbOk = false;
  }
  const body: Record<string, unknown> = { status: dbOk ? "ok" : "degraded", time: new Date().toISOString() };
  try {
    const ctx = await getAuthContext();
    if (ctx && can(ctx.role, "integrations:view")) {
      const e = env();
      body.diagnostics = {
        dbLatencyMs: Date.now() - started, appMode: e.APP_MODE, demoMode: isDemoMode(), liveMessaging: liveMessagingAllowed(),
        aiProvider: e.OPENAI_API_KEY ? (e.LIVE_AI_ORGANIZATION_IDS.length ? "openai-authorized-orgs-only" : "mock (no organization authorized)") : "mock",
        aiModel: e.OPENAI_MODEL, aiModelStatus: modelStatus(e.OPENAI_MODEL), whatsapp: e.WHATSAPP_ACCESS_TOKEN ? "credentials-present" : "simulator", n8n: e.N8N_BASE_URL ? "configured" : "not-configured",
      };
    }
  } catch {
    /* diagnostics are optional */
  }
  return NextResponse.json(body, { status: dbOk ? 200 : 503 });
}
