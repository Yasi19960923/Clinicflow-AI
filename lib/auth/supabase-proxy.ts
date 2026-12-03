import { createServerClient } from "@supabase/ssr";
import type { NextRequest, NextResponse } from "next/server";

/**
 * Supabase Auth session refresh for `proxy.ts` (per @supabase/ssr guidance): validates the access token and, when it
 * has expired, refreshes it and writes the rotated cookies to both the forwarded request (so Server Components see the
 * fresh session) and the response. A no-op unless NEXT_PUBLIC_SUPABASE_URL and the publishable key are set.
 * Implemented against @supabase/ssr; NOT live-tested in this repository (no hosted project).
 */
export function supabaseProxyConfigured(e: Record<string, string | undefined> = process.env): boolean {
  return Boolean(e.NEXT_PUBLIC_SUPABASE_URL && e.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
}

export async function refreshSupabaseSession(request: NextRequest, requestHeaders: Headers, makeResponse: () => NextResponse): Promise<NextResponse> {
  let response = makeResponse();
  if (!supabaseProxyConfigured()) return response;
  try {
    const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookiesToSet, headers) => {
          for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
          requestHeaders.set("cookie", request.cookies.toString());
          response = makeResponse();
          for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
          for (const [k, v] of Object.entries(headers ?? {})) response.headers.set(k, v);
        },
      },
    });
    await supabase.auth.getClaims();
  } catch {
    // Never block page rendering on a refresh failure; getSessionUser() re-validates with Supabase Auth.
  }
  return response;
}
