import type { Tx } from "@/lib/db";

export type ConversationListItem = {
  id: string; channel: string; status: string; owner_type: string; priority: string; unread_count: number; last_message_at: Date | null;
  last_message_preview: string | null; contact_name: string; assigned_name: string | null;
};

export async function listConversations(tx: Tx, orgId: string, f: { status?: string; q?: string; mine?: string; userId: string }) {
  const s = f.q ? `%${f.q.slice(0, 80).replace(/[%_\\]/g, "\\$&")}%` : null;
  const status = f.status && f.status !== "ALL" ? f.status : null;
  return tx<ConversationListItem[]>`
    select c.id, c.channel, c.status, c.owner_type, c.priority, c.unread_count, c.last_message_at, c.last_message_preview,
      ct.full_name as contact_name, p.full_name as assigned_name
    from conversations c join contacts ct on ct.id = c.contact_id left join profiles p on p.id = c.assigned_to
    where c.organization_id = ${orgId}
      and (${status}::text is null and c.status <> 'ARCHIVED' or c.status = ${status})
      and (${f.mine === "1"} = false or c.assigned_to = ${f.userId})
      and (${s}::text is null or ct.full_name ilike ${s} or c.last_message_preview ilike ${s})
    order by (c.priority = 'URGENT') desc, c.last_message_at desc nulls last limit 60`;
}

export type MessageRow = { id: string; direction: string; sender_type: string; body: string; content_type: string; template_key: string | null; delivery_status: string; delivery_source: string; created_at: Date; sender_name: string | null };

export async function listMessages(tx: Tx, orgId: string, conversationId: string, after?: Date) {
  return tx<MessageRow[]>`
    select m.id, m.direction, m.sender_type, m.body, m.content_type, m.template_key, m.delivery_status, m.delivery_source, m.created_at, p.full_name as sender_name
    from messages m left join profiles p on p.id = m.sender_user_id
    where m.organization_id = ${orgId} and m.conversation_id = ${conversationId} and (${after ?? null}::timestamptz is null or m.created_at > ${after ?? null}::timestamptz)
    order by m.created_at, m.id limit 300`;
}
