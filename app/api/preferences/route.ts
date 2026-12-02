import { cookies } from "next/headers";
import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withUser } from "@/lib/db";
import { ORG_COOKIE } from "@/lib/auth/session";
import { LOCALE_COOKIE } from "@/lib/i18n/request";
import { AppError } from "@/lib/api/errors";

const schema = z.object({ locale: z.enum(["en", "ar"]).optional(), theme: z.enum(["light", "dark"]).optional(), orgId: z.string().uuid().optional() });

export const POST = authed({}, async (req, ctx) => {
  const body = await readJson(req, schema);
  const jar = await cookies();
  const opts = { httpOnly: false, sameSite: "lax" as const, path: "/", maxAge: 60 * 60 * 24 * 365, secure: process.env.NODE_ENV === "production" };
  if (body.locale) {
    jar.set(LOCALE_COOKIE, body.locale, opts);
    await withUser(ctx.userId, (tx) => tx`update profiles set preferred_locale = ${body.locale!} where id = ${ctx.userId}`);
  }
  if (body.theme) jar.set("cf_theme", body.theme, opts);
  if (body.orgId) {
    // Only switch to organizations where the user holds an ACTIVE membership.
    if (!ctx.memberships.some((m) => m.organizationId === body.orgId)) throw new AppError("FORBIDDEN", "Not a member of that organization.");
    jar.set(ORG_COOKIE, body.orgId, { ...opts, httpOnly: true });
  }
  return ok({ updated: true });
});
