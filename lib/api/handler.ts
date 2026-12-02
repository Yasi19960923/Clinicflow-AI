import "server-only";
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z, type ZodType } from "zod";
import { AppError } from "@/lib/api/errors";
import { requireAuth, type OrgAuthContext } from "@/lib/auth/context";
import { env } from "@/lib/env";
import { log, errorCode } from "@/lib/observability/logger";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { hashIdentifier } from "@/lib/security/crypto";
import type { Permission } from "@/lib/permissions";

export type Json = Record<string, unknown> | unknown[];

export function ok<T>(data: T, init?: { status?: number; correlationId?: string }) {
  return NextResponse.json({ data }, { status: init?.status ?? 200, headers: init?.correlationId ? { "x-correlation-id": init.correlationId } : undefined });
}

export function errorResponse(err: unknown, correlationId: string) {
  if (err instanceof AppError) {
    return NextResponse.json(
      { error: { code: err.code, message: err.message, details: err.details ?? undefined, correlationId } },
      { status: err.status, headers: { "x-correlation-id": correlationId } },
    );
  }
  log.error("api.unhandled_error", { correlationId, code: errorCode(err), message: err instanceof Error ? err.message : String(err) });
  return NextResponse.json(
    { error: { code: "INTERNAL_ERROR", message: "Something went wrong. Please try again.", correlationId } },
    { status: 500, headers: { "x-correlation-id": correlationId } },
  );
}

export function clientIp(req: NextRequest): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
}

export function ipHash(req: NextRequest) {
  return hashIdentifier(clientIp(req), "ip");
}

/** CSRF defence for cookie-authenticated mutations: require a same-origin request. */
export function assertSameOrigin(req: NextRequest) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return;
  const origin = req.headers.get("origin");
  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") throw new AppError("CSRF_REJECTED", "Cross-site request rejected.");
  if (origin) {
    const allowed = new Set([new URL(env().NEXT_PUBLIC_APP_URL).origin, req.nextUrl.origin]);
    if (!allowed.has(origin)) throw new AppError("CSRF_REJECTED", "Cross-site request rejected.");
  }
}

export async function readJson<T>(req: NextRequest, schema: ZodType<T>, maxBytes = 64 * 1024): Promise<T> {
  const lengthHeader = Number(req.headers.get("content-length") ?? "0");
  if (lengthHeader > maxBytes) throw new AppError("PAYLOAD_TOO_LARGE", "Request body too large.");
  const text = await req.text();
  if (Buffer.byteLength(text) > maxBytes) throw new AppError("PAYLOAD_TOO_LARGE", "Request body too large.");
  let raw: unknown;
  try {
    raw = text.length ? JSON.parse(text) : {};
  } catch {
    throw new AppError("BAD_REQUEST", "Invalid JSON body.");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new AppError("VALIDATION_FAILED", "Request validation failed.", z.flattenError(parsed.error));
  return parsed.data;
}

export function parseQuery<T>(req: NextRequest, schema: ZodType<T>): T {
  const parsed = schema.safeParse(Object.fromEntries(req.nextUrl.searchParams.entries()));
  if (!parsed.success) throw new AppError("VALIDATION_FAILED", "Invalid query parameters.", z.flattenError(parsed.error));
  return parsed.data;
}

type RouteCtx<P> = { params: Promise<P> };

/**
 * Wrapper for authenticated, organization-scoped route handlers: correlation
 * id, CSRF check, permission check, per-user rate limit and error sanitization.
 */
export function authed<P = Record<string, string>>(
  options: { permission?: Permission; rateLimit?: { limit: number; windowSeconds: number } },
  fn: (req: NextRequest, ctx: OrgAuthContext & { correlationId: string }, params: P) => Promise<Response>,
) {
  return async (req: NextRequest, route: RouteCtx<P>) => {
    const correlationId = req.headers.get("x-correlation-id")?.match(/^[0-9a-f-]{36}$/i)?.[0] ?? randomUUID();
    const started = Date.now();
    try {
      assertSameOrigin(req);
      const auth = await requireAuth(options.permission);
      const rl = options.rateLimit ?? { limit: 240, windowSeconds: 60 };
      await enforceRateLimit(`user:${auth.userId}:${req.nextUrl.pathname.split("/").slice(0, 4).join("/")}`, rl.limit, rl.windowSeconds);
      const params = (await route.params) as P;
      const res = await fn(req, { ...auth, correlationId }, params);
      res.headers.set("x-correlation-id", correlationId);
      log.info("api.request", { correlationId, method: req.method, path: req.nextUrl.pathname, status: res.status, durationMs: Date.now() - started, orgId: auth.orgId });
      return res;
    } catch (err) {
      return errorResponse(err, correlationId);
    }
  };
}

/** Wrapper for public or machine-authenticated handlers (webhooks, widget, internal). */
export function publicHandler<P = Record<string, string>>(
  fn: (req: NextRequest, ctx: { correlationId: string }, params: P) => Promise<Response>,
) {
  return async (req: NextRequest, route: RouteCtx<P>) => {
    const correlationId = randomUUID();
    try {
      const params = (await route.params) as P;
      const res = await fn(req, { correlationId }, params);
      res.headers.set("x-correlation-id", correlationId);
      return res;
    } catch (err) {
      return errorResponse(err, correlationId);
    }
  };
}
