import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { isDemoMode } from "@/lib/env";
import { scenarioConcurrentBooking, scenarioCrossTenant, scenarioFailureRecovery, scenarioReminder } from "@/features/demo/scenarios";

const schema = z.object({ scenario: z.enum(["E", "F", "G", "H"]) });

/** Executable demo scenarios (demo mode / demo sandboxes only). */
export const POST = authed({ permission: "appointments:write", rateLimit: { limit: 20, windowSeconds: 300 } }, async (req, ctx) => {
  if (!isDemoMode() && !ctx.org.isDemo) throw new AppError("FORBIDDEN", "Scenarios are only available in demo mode.");
  const { scenario } = await readJson(req, schema);
  const c = { userId: ctx.userId, orgId: ctx.orgId };
  const result = scenario === "E" ? await scenarioReminder(c) : scenario === "F" ? await scenarioFailureRecovery(c) : scenario === "G" ? await scenarioConcurrentBooking(c) : await scenarioCrossTenant(c);
  return ok({ scenario, result });
});
