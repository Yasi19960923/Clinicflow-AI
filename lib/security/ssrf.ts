import { isIP } from "node:net";
import { AppError } from "@/lib/api/errors";

/**
 * SSRF guard for admin-configured outbound URLs (e.g. CRM webhook, n8n base URL).
 * Requires https, a public DNS hostname, no credentials, no IP literals, no
 * internal/metadata names, and default port. DNS-rebinding protection would
 * additionally require resolving and pinning the IP (documented limitation).
 */
const BLOCKED_HOST = /(^localhost$|\.local$|\.internal$|\.localdomain$|^metadata\.google\.internal$|^instance-data$)/i;

export function assertSafeOutboundUrl(raw: string, opts: { allowHttpLocalhost?: boolean } = {}): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AppError("VALIDATION_FAILED", "Invalid URL.");
  }
  const isLocalDev = opts.allowHttpLocalhost && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
  if (isLocalDev) return url;
  if (url.protocol !== "https:") throw new AppError("VALIDATION_FAILED", "Only https URLs are allowed.");
  if (url.username || url.password) throw new AppError("VALIDATION_FAILED", "URLs with credentials are not allowed.");
  if (url.port && url.port !== "443") throw new AppError("VALIDATION_FAILED", "Non-standard ports are not allowed.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) throw new AppError("VALIDATION_FAILED", "IP address destinations are not allowed.");
  if (BLOCKED_HOST.test(host) || !host.includes(".")) throw new AppError("VALIDATION_FAILED", "Internal hostnames are not allowed.");
  return url;
}
