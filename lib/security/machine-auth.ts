import type { NextRequest } from "next/server";
import { AppError } from "@/lib/api/errors";
import { hmacSha256Hex, safeEqual } from "@/lib/security/crypto";

export const SIGNATURE_HEADER = "x-clinicflow-signature";
export const TIMESTAMP_HEADER = "x-clinicflow-timestamp";
const MAX_SKEW_SECONDS = 300;

export function signMachineRequest(secret: string, rawBody: string, timestamp = Math.floor(Date.now() / 1000)) {
  return { timestamp: String(timestamp), signature: `sha256=${hmacSha256Hex(secret, `${timestamp}.${rawBody}`)}` };
}

/**
 * Verify an HMAC-signed machine request: signature over "<timestamp>.<raw body>"
 * with a ±5 minute window (replay protection) and timing-safe comparison.
 */
export function verifyMachineRequest(req: NextRequest, rawBody: string, secret: string | undefined, now = Date.now()) {
  if (!secret) throw new AppError("UNAVAILABLE", "Machine authentication is not configured.");
  const ts = req.headers.get(TIMESTAMP_HEADER) ?? "";
  const sig = req.headers.get(SIGNATURE_HEADER) ?? "";
  if (!/^\d{9,11}$/.test(ts) || !/^sha256=[a-f0-9]{64}$/.test(sig)) throw new AppError("INVALID_SIGNATURE", "Missing or malformed signature.");
  if (Math.abs(now / 1000 - Number(ts)) > MAX_SKEW_SECONDS) throw new AppError("INVALID_SIGNATURE", "Request timestamp outside the allowed window.");
  const expected = `sha256=${hmacSha256Hex(secret, `${ts}.${rawBody}`)}`;
  if (!safeEqual(expected, sig)) throw new AppError("INVALID_SIGNATURE", "Invalid signature.");
}

/** Bearer secret check for cron-style triggers (Vercel Cron sends Authorization: Bearer <CRON_SECRET>). */
export function verifyBearer(req: NextRequest, secret: string | undefined) {
  if (!secret) throw new AppError("UNAVAILABLE", "Scheduler secret is not configured.");
  const header = req.headers.get("authorization") ?? "";
  if (!safeEqual(header, `Bearer ${secret}`)) throw new AppError("UNAUTHENTICATED", "Invalid scheduler credentials.");
}
