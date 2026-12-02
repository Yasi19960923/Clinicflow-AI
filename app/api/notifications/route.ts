import { authed, ok } from "@/lib/api/handler";
import { withUser } from "@/lib/db";

export const GET = authed({}, async (req, ctx) => {
  const countOnly = req.nextUrl.searchParams.get("countOnly") === "1";
  return withUser(ctx.userId, async (tx) => {
    const [c] = await tx<{ n: number }[]>`select count(*)::int as n from notifications n where n.organization_id = ${ctx.orgId}
      and not exists (select 1 from notification_reads r where r.notification_id = n.id and r.user_id = ${ctx.userId})`;
    if (countOnly) return ok({ unread: c?.n ?? 0 });
    const items = await tx`select n.id, n.title, n.body, n.category, n.link_path, n.created_at,
        exists (select 1 from notification_reads r where r.notification_id = n.id and r.user_id = ${ctx.userId}) as read
      from notifications n where n.organization_id = ${ctx.orgId} order by n.created_at desc limit 30`;
    return ok({ items, unread: c?.n ?? 0 });
  });
});
