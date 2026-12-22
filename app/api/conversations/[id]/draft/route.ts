import { authed, ok } from "@/lib/api/handler";
import { withService, withUser } from "@/lib/db";
import { AppError, notFound } from "@/lib/api/errors";
import { runAgentTurn } from "@/features/ai-agent/agent";
import { limitMessage } from "@/features/ai-budget/messages";

/** AI-generated administrative DRAFT for a human agent (never auto-sent; mutating tools disabled). */
export const POST = authed<{ id: string }>({ permission: "inbox:reply", rateLimit: { limit: 20, windowSeconds: 60 } }, async (_req, ctx, p) => {
  const [last] = await withUser(ctx.userId, (tx) => tx<{ body: string; channel: string }[]>`
    select m.body, c.channel from messages m join conversations c on c.id = m.conversation_id
    where c.id = ${p.id} and c.organization_id = ${ctx.orgId} and m.direction = 'INBOUND' order by m.created_at desc limit 1`);
  if (!last) throw notFound("Customer message");
  const r = await withService((tx) => runAgentTurn(tx, { orgId: ctx.orgId, conversationId: null, contactId: null, channel: last.channel, message: last.body, playground: true, correlationId: ctx.correlationId }));
  if (r.outcome === "BUDGET_EXCEEDED") throw new AppError("BUDGET_EXCEEDED", limitMessage(r.limitReason), { reason: r.limitReason });
  return ok({ draft: r.decision.reply, intent: r.decision.intent, requiresHuman: r.decision.requires_human, safety: r.decision.safety_category });
});

/** Upper bound for serverless platforms (Vercel): model calls, sandbox seeding or job batches. */
export const maxDuration = 30;
