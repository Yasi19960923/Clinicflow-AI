import { z } from "zod";
import { publicHandler, ok, readJson, assertSameOrigin, ipHash } from "@/lib/api/handler";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { resetPassword } from "@/features/auth/local-auth";

const schema = z.object({ token: z.string().min(20).max(200), password: z.string().min(1).max(128) });

export const POST = publicHandler(async (req) => {
  assertSameOrigin(req);
  const body = await readJson(req, schema, 2048);
  await enforceRateLimit(`reset:ip:${ipHash(req)}`, 10, 3600);
  await resetPassword(body.token, body.password);
  return ok({ message: "Password updated. You can now sign in." });
});
