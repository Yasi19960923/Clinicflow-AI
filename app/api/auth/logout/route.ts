import { publicHandler, ok, assertSameOrigin } from "@/lib/api/handler";
import { destroySession } from "@/lib/auth/session";

export const POST = publicHandler(async (req) => {
  assertSameOrigin(req);
  await destroySession();
  return ok({ signedOut: true });
});
