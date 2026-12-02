import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { LOCALE_COOKIE } from "@/lib/i18n/request";
import { assertSameOrigin, errorResponse } from "@/lib/api/handler";

/** Public locale switch (marketing pages, widget). */
export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req);
    const { locale } = (await req.json().catch(() => ({}))) as { locale?: string };
    if (locale !== "en" && locale !== "ar") return NextResponse.json({ error: { code: "VALIDATION_FAILED", message: "Invalid locale" } }, { status: 422 });
    (await cookies()).set(LOCALE_COOKIE, locale, { sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 365 });
    return NextResponse.json({ data: { locale } });
  } catch (err) {
    return errorResponse(err, crypto.randomUUID());
  }
}
