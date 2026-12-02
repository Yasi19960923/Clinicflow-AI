import { z } from "zod";
import { publicHandler, ok, readJson, ipHash } from "@/lib/api/handler";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { assertWidgetOrigin, createWidgetSession } from "@/features/conversations/widget";

const schema = z.object({ org: z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/), locale: z.enum(["en", "ar"]).default("en") });

/** Create a scoped, expiring anonymous chat session for one clinic (tenant resolved server-side from the slug). */
export const POST = publicHandler(async (req) => {
  assertWidgetOrigin(req);
  await enforceRateLimit(`widget-session:${ipHash(req)}`, 20, 3600);
  const b = await readJson(req, schema, 1024);
  return ok(await createWidgetSession(b.org, b.locale, req.headers.get("origin")), { status: 201 });
});
