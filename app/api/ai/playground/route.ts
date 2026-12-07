import { z } from "zod";
import { authed, ok, readJson } from "@/lib/api/handler";
import { withService } from "@/lib/db";
import { runAgentTurn } from "@/features/ai-agent/agent";
import { limitMessage } from "@/features/ai-budget/messages";

const schema = z.object({ message: z.string().trim().min(1).max(1000) });

/** Test conversation playground: same agent + safety policy; mutating tools disabled; no messages sent. */
export const POST = authed({ permission: "ai:playground", rateLimit: { limit: 30, windowSeconds: 60 } }, async (req, ctx) => {
  const b = await readJson(req, schema);
  const r = await withService((tx) => runAgentTurn(tx, { orgId: ctx.orgId, conversationId: null, contactId: null, channel: "WEBSITE", message: b.message, playground: true, correlationId: ctx.correlationId }));
  // A limit is explained to the staff member using the playground (the decision itself carries the customer-safe reply).
  return ok({ decision: r.decision, outcome: r.outcome, toolCalls: r.toolCalls, provider: r.provider, model: r.model, limitReason: r.limitReason, limit: r.outcome === "BUDGET_EXCEEDED" ? limitMessage(r.limitReason) : null });
});

/** Upper bound for serverless platforms (Vercel): model calls, sandbox seeding or job batches. */
export const maxDuration = 30;
