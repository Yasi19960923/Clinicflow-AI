import { z } from "zod";
import type { Tx } from "@/lib/db";
import { LEAD_SOURCES, LEAD_STAGES } from "@/features/leads/service";

export const leadListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  stage: z.enum(LEAD_STAGES).optional(),
  source: z.enum(LEAD_SOURCES).optional(),
  assigned: z.union([z.literal("me"), z.literal("unassigned"), z.string().uuid()]).optional(),
  band: z.enum(["LOW", "MEDIUM", "HIGH"]).optional(),
  archived: z.enum(["1"]).optional(),
  sort: z.enum(["created_desc", "created_asc", "score_desc", "last_interaction_desc", "follow_up_asc"]).default("created_desc"),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(10).max(200).default(25),
});
export type LeadListQuery = z.infer<typeof leadListQuery>;

export type LeadRow = {
  id: string; reference: string; stage: string; source: string; score: number; score_override: number | null; created_at: Date; last_interaction_at: Date | null;
  next_follow_up_at: Date | null; contact_id: string; contact_name: string; phone_e164: string | null; email: string | null; preferred_language: string;
  service_name: string | null; branch_name: string | null; assigned_name: string | null; assigned_to: string | null; archived_at: Date | null;
};

export async function listLeads(tx: Tx, orgId: string, userId: string, q: LeadListQuery) {
  const offset = (q.page - 1) * q.pageSize;
  const search = q.q ? `%${q.q.replace(/[%_\\]/g, "\\$&")}%` : null;
  const order = {
    created_desc: tx`l.created_at desc`, created_asc: tx`l.created_at asc`, score_desc: tx`coalesce(l.score_override, l.score) desc, l.created_at desc`,
    last_interaction_desc: tx`l.last_interaction_at desc nulls last`, follow_up_asc: tx`l.next_follow_up_at asc nulls last`,
  }[q.sort];
  const assigned = q.assigned === "me" ? userId : q.assigned;
  const where = tx`
    l.organization_id = ${orgId}
    and ${q.archived ? tx`l.archived_at is not null` : tx`l.archived_at is null`}
    and (${q.stage ?? null}::text is null or l.stage = ${q.stage ?? null})
    and (${q.source ?? null}::text is null or l.source = ${q.source ?? null})
    and (${assigned ?? null}::text is null or (${assigned ?? null} = 'unassigned' and l.assigned_to is null) or l.assigned_to::text = ${assigned ?? null})
    and (${q.band ?? null}::text is null
      or (${q.band ?? null} = 'HIGH' and coalesce(l.score_override, l.score) >= 70)
      or (${q.band ?? null} = 'MEDIUM' and coalesce(l.score_override, l.score) between 40 and 69)
      or (${q.band ?? null} = 'LOW' and coalesce(l.score_override, l.score) < 40))
    and (${search}::text is null or c.full_name ilike ${search} or c.phone_e164 ilike ${search} or c.email ilike ${search} or l.reference ilike ${search})`;
  const [rows, [count]] = await Promise.all([
    tx<LeadRow[]>`
      select l.id, l.reference, l.stage, l.source, l.score, l.score_override, l.created_at, l.last_interaction_at, l.next_follow_up_at, l.archived_at,
        c.id as contact_id, c.full_name as contact_name, c.phone_e164, c.email, c.preferred_language, s.name as service_name, b.name as branch_name,
        p.full_name as assigned_name, l.assigned_to
      from leads l join contacts c on c.id = l.contact_id left join services s on s.id = l.service_id left join branches b on b.id = l.branch_id
      left join profiles p on p.id = l.assigned_to
      where ${where} order by ${order} limit ${q.pageSize} offset ${offset}`,
    tx<{ n: number }[]>`select count(*)::int as n from leads l join contacts c on c.id = l.contact_id where ${where}`,
  ]);
  return { rows, total: count?.n ?? 0, page: q.page, pageSize: q.pageSize };
}

export async function teamMembers(tx: Tx, orgId: string) {
  return tx<Array<{ user_id: string; full_name: string; role: string }>>`
    select m.user_id, p.full_name, m.role from organization_memberships m join profiles p on p.id = m.user_id
    where m.organization_id = ${orgId} and m.status = 'ACTIVE' order by p.full_name`;
}
