import { publicHandler, ok } from "@/lib/api/handler";
import { withService } from "@/lib/db";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { assertWidgetOrigin, resolveWidgetSession } from "@/features/conversations/widget";

/** Poll the session's own conversation (customer-visible messages only — never internal notes). */
export const GET = publicHandler(async (req) => {
  assertWidgetOrigin(req);
  const s = await resolveWidgetSession(req);
  await enforceRateLimit(`widget-poll:${s.id}`, 60, 60);
  if (!s.conversation_id) return ok({ messages: [] });
  const afterRaw = req.nextUrl.searchParams.get("after");
  const after = afterRaw && !Number.isNaN(Date.parse(afterRaw)) ? new Date(afterRaw) : null;
  const messages = await withService((tx) => tx`
    select id, direction, sender_type, body, created_at from messages
    where conversation_id = ${s.conversation_id} and organization_id = ${s.organization_id} and direction <> 'INTERNAL'
      and (${after}::timestamptz is null or created_at > ${after}::timestamptz)
    order by created_at, id limit 100`);
  return ok({ messages });
});
