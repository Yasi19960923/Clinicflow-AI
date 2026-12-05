import "server-only";
import type { NextRequest } from "next/server";
import { withService, type Tx } from "@/lib/db";
import { AppError } from "@/lib/api/errors";
import { env } from "@/lib/env";
import { isLiveAiOrganization } from "@/features/ai-agent/live-access";
import { randomToken, sha256Hex } from "@/lib/security/crypto";

export const WIDGET_SESSION_TTL_MIN = 120;
export const WIDGET_MAX_MESSAGES = 60;

/** Origin allowlist for widget APIs: same origin always; others only if listed in WIDGET_ALLOWED_ORIGINS. */
export function assertWidgetOrigin(req: NextRequest) {
  const origin = req.headers.get("origin");
  if (!origin) return; // same-origin navigations/fetch from the iframe page
  const allowed = new Set([new URL(env().NEXT_PUBLIC_APP_URL).origin, req.nextUrl.origin, ...(env().WIDGET_ALLOWED_ORIGINS?.split(",").map((s) => s.trim()).filter(Boolean) ?? [])]);
  if (!allowed.has(origin)) throw new AppError("FORBIDDEN", "Origin not allowed for this widget.");
}

/**
 * Private organizations never get an anonymous widget. Two independent markers close it:
 *  - `settings.privateShowcase` (set by scripts/sql/showcase-conversion.sql), which closes it from the moment of the
 *    conversion, before live AI is activated;
 *  - the LIVE_AI_ORGANIZATION_IDS allowlist (below).
 * Organizations authorized for LIVE (paid) AI are private showcases: the anonymous website widget is refused for them,
 * so no anonymous visitor can open a chat with, or spend the AI budget of, a live organization (the slug and the
 * Origin header are not secrets). Such an organization is reachable only by its own signed-in members (AI playground,
 * channel simulator) and by machine-authenticated webhooks. The answer is the same as for an unknown clinic, so the
 * check does not reveal which organizations are live.
 */
export function isWidgetBlockedForLiveAi(orgId: string): boolean {
  return isLiveAiOrganization(orgId);
}

/**
 * The organization behind a public widget slug, or undefined: unknown, archived, an expired sandbox, a private
 * showcase or a live-AI organization all look the same, so the answer reveals nothing about private organizations.
 */
export async function findWidgetClinic(tx: Tx, orgSlug: string): Promise<{ id: string; name: string } | undefined> {
  const [o] = await tx<{ id: string; name: string }[]>`select id, name from organizations where slug = ${orgSlug} and archived_at is null and (not is_demo or demo_expires_at > now())
    and not coalesce((settings->>'privateShowcase')::boolean, false)`;
  return o && !isWidgetBlockedForLiveAi(o.id) ? o : undefined;
}

export async function createWidgetSession(orgSlug: string, locale: "en" | "ar", origin: string | null) {
  const token = randomToken();
  const org = await withService(async (tx) => {
    const o = await findWidgetClinic(tx, orgSlug);
    if (!o) throw new AppError("NOT_FOUND", "Clinic not found.");
    await tx`insert into widget_sessions (organization_id, token_hash, origin, locale, expires_at) values (${o.id}, ${sha256Hex(token)}, ${origin}, ${locale}, now() + make_interval(mins => ${WIDGET_SESSION_TTL_MIN}))`;
    return o;
  });
  return { token, clinicName: org.name, expiresInMinutes: WIDGET_SESSION_TTL_MIN };
}

export type WidgetSession = { id: string; organization_id: string; contact_id: string | null; conversation_id: string | null; locale: string; message_count: number };

export async function resolveWidgetSession(req: NextRequest): Promise<WidgetSession> {
  const auth = req.headers.get("authorization") ?? "";
  const token = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(auth)?.[1];
  if (!token) throw new AppError("UNAUTHENTICATED", "Chat session missing.");
  const [s] = await withService((tx) => tx<WidgetSession[]>`
    select s.id, s.organization_id, s.contact_id, s.conversation_id, s.locale, s.message_count from widget_sessions s join organizations o on o.id = s.organization_id
    where s.token_hash = ${sha256Hex(token)} and s.expires_at > now() and not coalesce((o.settings->>'privateShowcase')::boolean, false)`);
  // A session opened before its organization was authorized for live AI stops working too.
  if (!s || isWidgetBlockedForLiveAi(s.organization_id)) throw new AppError("UNAUTHENTICATED", "Chat session expired. Please refresh to start a new chat.");
  return s;
}
