/**
 * Content-Security-Policy builder (pure; unit-tested).
 *
 * Scripts: per-request nonce + 'strict-dynamic' — no 'unsafe-inline'. Next.js adds the nonce to its own
 * bootstrap scripts automatically when the request carries a nonce-bearing CSP header (set by proxy.ts).
 * Styles: 'unsafe-inline' is kept deliberately. Radix positioning, Recharts and sonner set inline style
 * attributes, which a nonce cannot authorize; style injection is far lower risk than script injection.
 */
export type CspOptions = { nonce: string; dev?: boolean; frameAncestors?: string };

export function buildCsp({ nonce, dev = false, frameAncestors = "'none'" }: CspOptions): string {
  if (!/^[A-Za-z0-9+/=_-]{16,}$/.test(nonce)) throw new Error("Invalid CSP nonce");
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    `frame-ancestors ${frameAncestors}`,
    "upgrade-insecure-requests",
  ].join("; ");
}

/** Origins allowed to embed /widget/* in an iframe (space-separated CSP source list). */
export function widgetFrameAncestors(env: string | undefined): string {
  const origins = (env ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(s));
  return origins.length ? `'self' ${origins.join(" ")}` : "'self'";
}

/** 128-bit random nonce, base64-encoded. */
export function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}
