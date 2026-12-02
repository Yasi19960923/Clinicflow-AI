import type { Tx } from "@/lib/db";
import { AppError } from "@/lib/api/errors";
import { emitEvent } from "@/features/automations/outbox";
import { writeAudit } from "@/features/audit/log";
import { SCORING_RULES, clampScore, type ScoringRule } from "@/features/leads/scoring";

export const LEAD_STAGES = ["NEW", "CONTACTED", "QUALIFIED", "APPOINTMENT_REQUESTED", "BOOKED", "ATTENDED", "CONVERTED", "LOST"] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];
export const LEAD_SOURCES = ["WHATSAPP", "WEBSITE", "INSTAGRAM", "FACEBOOK", "EMAIL", "PHONE", "WALK_IN", "GOOGLE_ADS", "META_ADS", "REFERRAL", "MANUAL"] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

const STAGE_RANK: Record<LeadStage, number> = { NEW: 0, CONTACTED: 1, QUALIFIED: 2, APPOINTMENT_REQUESTED: 3, BOOKED: 4, ATTENDED: 5, CONVERTED: 6, LOST: -1 };

/** Automated (AI/automation) stage changes only move a lead forward, never backward or out of LOST/CONVERTED. */
export function shouldAutoAdvance(current: LeadStage, target: LeadStage): boolean {
  if (current === "LOST" || current === "CONVERTED") return false;
  return STAGE_RANK[target] > STAGE_RANK[current];
}

export type Actor = { userId: string | null; source: "USER" | "AI" | "AUTOMATION" | "SYSTEM" | "IMPORT" };

export async function createLead(tx: Tx, orgId: string, input: {
  contactId: string; source: LeadSource; serviceId?: string | null; branchId?: string | null; assignedTo?: string | null;
  utm?: { source?: string | null; medium?: string | null; campaign?: string | null }; communicationPreference?: string | null;
}, actor: Actor, correlationId?: string): Promise<{ id: string; reference: string }> {
  const [lead] = await tx<{ id: string; reference: string }[]>`
    insert into leads (organization_id, contact_id, source, service_id, branch_id, assigned_to, utm_source, utm_medium, utm_campaign, communication_preference, last_interaction_at)
    values (${orgId}, ${input.contactId}, ${input.source}, ${input.serviceId ?? null}, ${input.branchId ?? null}, ${input.assignedTo ?? null},
            ${input.utm?.source ?? null}, ${input.utm?.medium ?? null}, ${input.utm?.campaign ?? null}, ${input.communicationPreference ?? null}, now())
    returning id, reference`;
  await tx`insert into lead_stage_history (organization_id, lead_id, from_stage, to_stage, changed_by, change_source)
           values (${orgId}, ${lead!.id}, null, 'NEW', ${actor.userId}, ${actor.source === "IMPORT" ? "IMPORT" : actor.source})`;
  await emitEvent(tx, { orgId, type: "lead.created", aggregateType: "lead", aggregateId: lead!.id, payload: { leadId: lead!.id, source: input.source }, idempotencyKey: `lead.created:${lead!.id}`, correlationId });
  if (actor.userId) await writeAudit(tx, orgId, { userId: actor.userId }, "lead.created", "lead", lead!.id, { source: input.source }, correlationId);
  return lead!;
}

export async function changeLeadStage(tx: Tx, orgId: string, leadId: string, to: LeadStage, actor: Actor, opts: { lostReason?: string | null; onlyForward?: boolean; correlationId?: string } = {}) {
  const [lead] = await tx<{ stage: LeadStage }[]>`select stage from leads where id = ${leadId} and organization_id = ${orgId} for update`;
  if (!lead) throw new AppError("NOT_FOUND", "Lead not found.");
  if (lead.stage === to) return { changed: false };
  if (opts.onlyForward && !shouldAutoAdvance(lead.stage, to)) return { changed: false };
  if (to === "LOST" && !opts.lostReason && actor.source === "USER") throw new AppError("VALIDATION_FAILED", "A lost reason is required.");
  await tx`update leads set stage = ${to}, lost_reason = ${to === "LOST" ? opts.lostReason ?? null : null}, last_interaction_at = now() where id = ${leadId}`;
  await tx`insert into lead_stage_history (organization_id, lead_id, from_stage, to_stage, changed_by, change_source)
           values (${orgId}, ${leadId}, ${lead.stage}, ${to}, ${actor.userId}, ${actor.source === "IMPORT" ? "IMPORT" : actor.source})`;
  if (to === "QUALIFIED") await emitEvent(tx, { orgId, type: "lead.qualified", aggregateType: "lead", aggregateId: leadId, idempotencyKey: `lead.qualified:${leadId}:${Date.now()}`, correlationId: opts.correlationId });
  if (actor.userId) await writeAudit(tx, orgId, { userId: actor.userId }, "lead.stage_changed", "lead", leadId, { from: lead.stage, to }, opts.correlationId);
  return { changed: true, from: lead.stage };
}

/** Apply scoring rules (each fires at most once per lead) and recompute the score. */
export async function applyScoringRules(tx: Tx, orgId: string, leadId: string, rules: ScoringRule[], actorId: string | null = null): Promise<number> {
  for (const rule of new Set(rules)) {
    const def = SCORING_RULES[rule];
    await tx`insert into lead_score_events (organization_id, lead_id, rule_key, points, reason, score_after, actor_id)
             values (${orgId}, ${leadId}, ${rule}, ${def.points}, ${def.label}, 0, ${actorId})
             on conflict (lead_id, rule_key) do nothing`;
  }
  const [row] = await tx<{ total: number }[]>`
    select coalesce(sum(points), 0)::int as total from lead_score_events where lead_id = ${leadId} and rule_key not like 'MANUAL_OVERRIDE:%'`;
  const score = clampScore(row?.total ?? 0);
  await tx`update lead_score_events set score_after = ${score} where lead_id = ${leadId} and score_after = 0 and rule_key not like 'MANUAL_OVERRIDE:%'`;
  await tx`update leads set score = ${score} where id = ${leadId} and organization_id = ${orgId}`;
  return score;
}

export async function overrideScore(tx: Tx, orgId: string, leadId: string, value: number | null, reason: string, actorId: string) {
  const v = value == null ? null : clampScore(value);
  await tx`update leads set score_override = ${v} where id = ${leadId} and organization_id = ${orgId}`;
  await tx`insert into lead_score_events (organization_id, lead_id, rule_key, points, reason, score_after, actor_id)
           values (${orgId}, ${leadId}, ${"MANUAL_OVERRIDE:" + crypto.randomUUID()}, 0, ${reason}, ${v ?? 0}, ${actorId})`;
  await writeAudit(tx, orgId, { userId: actorId }, "lead.score_overridden", "lead", leadId, { value: v });
}
