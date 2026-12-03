import { NextResponse, type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { env } from "@/lib/env";
import { log } from "@/lib/observability/logger";
import { verifyChallenge, verifySignature } from "@/integrations/whatsapp/webhook";
import { ingestWhatsAppPayload } from "@/features/integrations/whatsapp-ingest";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { ipHash } from "@/lib/api/handler";

export const dynamic = "force-dynamic";
const MAX_BODY = 256 * 1024;

/** Meta webhook verification challenge. */
export async function GET(req: NextRequest) {
  const challenge = verifyChallenge(req.nextUrl.searchParams, env().WHATSAPP_VERIFY_TOKEN);
  if (!challenge) return new NextResponse("Forbidden", { status: 403 });
  return new NextResponse(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
}

/** Signed webhook notifications (X-Hub-Signature-256 over the RAW body). */
export async function POST(req: NextRequest) {
  const correlationId = randomUUID();
  try {
    await enforceRateLimit(`wa-webhook:${ipHash(req)}`, 600, 60);
  } catch {
    return new NextResponse("Too Many Requests", { status: 429 });
  }
  const raw = await req.text();
  if (Buffer.byteLength(raw) > MAX_BODY) return new NextResponse("Payload Too Large", { status: 413 });
  if (!verifySignature(raw, req.headers.get("x-hub-signature-256"), env().WHATSAPP_APP_SECRET)) {
    log.warn("whatsapp.invalid_signature", { correlationId });
    return new NextResponse("Invalid signature", { status: 401 });
  }
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return new NextResponse("Bad Request", { status: 400 });
  }
  try {
    // Persist-then-process; dedup keys make Meta's at-least-once retries safe.
    await ingestWhatsAppPayload(payload, { source: "WHATSAPP", correlationId });
  } catch (err) {
    log.error("whatsapp.ingest_failed", { correlationId, message: err instanceof Error ? err.name : "unknown" });
    // Schema-invalid payloads are acknowledged (no retry storm) but logged.
    if (err instanceof Error && err.name === "ZodError") return NextResponse.json({ received: true, ignored: true });
    return new NextResponse("Processing error", { status: 500 });
  }
  return NextResponse.json({ received: true });
}

/** Upper bound for serverless platforms (Vercel): model calls, sandbox seeding or job batches. */
export const maxDuration = 30;
