import { NextResponse, type NextRequest } from "next/server";
import { buildCsp, createNonce, widgetFrameAncestors } from "@/lib/security/csp";

/**
 * Per-request nonce-based Content-Security-Policy (Next.js 16 `proxy.ts`, formerly middleware).
 * The nonce is forwarded to rendering via the `x-nonce` request header and the CSP request header,
 * which Next.js reads to stamp its own inline/bootstrap scripts.
 */
export function proxy(request: NextRequest) {
  const nonce = createNonce();
  const isWidget = request.nextUrl.pathname.startsWith("/widget/");
  const csp = buildCsp({
    nonce,
    dev: process.env.NODE_ENV === "development",
    frameAncestors: isWidget ? widgetFrameAncestors(process.env.WIDGET_ALLOWED_ORIGINS) : "'none'",
  });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  if (!isWidget) response.headers.set("X-Frame-Options", "DENY");
  return response;
}

export const config = {
  matcher: [
    {
      // Pages only: API routes return JSON (strict CSP set in next.config.ts); static assets need no CSP.
      source: "/((?!api|_next/static|_next/image|favicon.ico|icon.svg|apple-icon|opengraph-image|robots.txt|sitemap.xml|widget.js).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
