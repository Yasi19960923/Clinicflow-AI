import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Mail, MessageSquare, Phone } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { asUiLocale, enumLabeler } from "@/lib/i18n/labels";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { can } from "@/lib/permissions";
import { teamMembers } from "@/features/leads/queries";
import { scoreBand } from "@/features/leads/scoring";
import { PageHeader, StatusBadge, formatDateTime, relativeTime, EmptyState } from "@/components/shared/page";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { LeadControls, NoteForm, ScoreOverride } from "@/components/crm/lead-actions";

export async function generateMetadata() {
  return { title: (await getTranslations("leads"))("metaTitle") };
}

export default async function LeadDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const ctx = await requirePage("leads:read");
  const locale = asUiLocale(await getLocale());
  const t = await getTranslations("leads");
  const label = enumLabeler(await getTranslations("enums"));
  const d = await withUser(ctx.userId, async (tx) => {
    const [lead] = await tx<Array<{ id: string; reference: string; stage: string; source: string; score: number; score_override: number | null; assigned_to: string | null; service_id: string | null; branch_id: string | null; next_follow_up_at: Date | null; archived_at: Date | null; created_at: Date; lost_reason: string | null; utm_source: string | null; utm_medium: string | null; utm_campaign: string | null; contact_id: string; full_name: string; phone_e164: string | null; email: string | null; preferred_language: string }>>`
      select l.*, c.full_name, c.phone_e164, c.email, c.preferred_language from leads l join contacts c on c.id = l.contact_id where l.id = ${id} and l.organization_id = ${ctx.orgId}`;
    if (!lead) return null;
    const [history, score, notes, tags, leadTags, conversations, appointments, followUps, services, branches, team, prefs] = await Promise.all([
      tx<Array<{ from_stage: string | null; to_stage: string; change_source: string; created_at: Date; name: string | null }>>`select h.from_stage, h.to_stage, h.change_source, h.created_at, p.full_name as name from lead_stage_history h left join profiles p on p.id = h.changed_by where h.lead_id = ${id} order by h.created_at desc`,
      tx<Array<{ rule_key: string; points: number; reason: string; score_after: number; created_at: Date }>>`select rule_key, points, reason, score_after, created_at from lead_score_events where lead_id = ${id} order by created_at`,
      tx<Array<{ id: string; body: string; created_at: Date; name: string | null }>>`select n.id, n.body, n.created_at, p.full_name as name from lead_notes n left join profiles p on p.id = n.author_id where n.lead_id = ${id} order by n.created_at desc`,
      tx<{ id: string; name: string }[]>`select id, name from tags where organization_id = ${ctx.orgId} order by name`,
      tx<{ tag_id: string }[]>`select tag_id from lead_tags where lead_id = ${id}`,
      tx<Array<{ id: string; channel: string; status: string; last_message_at: Date | null; last_message_preview: string | null }>>`select id, channel, status, last_message_at, last_message_preview from conversations where contact_id = ${lead.contact_id} and organization_id = ${ctx.orgId} order by last_message_at desc nulls last`,
      tx<Array<{ id: string; reference: string; starts_at: Date; status: string; service: string }>>`select a.id, a.reference, a.starts_at, a.status, s.name as service from appointments a join services s on s.id = a.service_id where a.contact_id = ${lead.contact_id} and a.organization_id = ${ctx.orgId} order by a.starts_at desc`,
      tx<Array<{ id: string; title: string; status: string; due_at: Date; channel: string }>>`select id, title, status, due_at, channel from follow_up_tasks where (lead_id = ${id} or contact_id = ${lead.contact_id}) and organization_id = ${ctx.orgId} order by due_at desc limit 10`,
      tx<{ id: string; name: string }[]>`select id, name from services where organization_id = ${ctx.orgId} and is_active order by name`,
      tx<{ id: string; name: string }[]>`select id, name from branches where organization_id = ${ctx.orgId} order by name`,
      teamMembers(tx, ctx.orgId),
      tx<Array<{ channel: string; marketing_opt_in: boolean; service_messages_opt_in: boolean; opted_out_at: Date | null }>>`select channel, marketing_opt_in, service_messages_opt_in, opted_out_at from contact_preferences where contact_id = ${lead.contact_id}`,
    ]);
    return { lead, history, score, notes, tags, tagIds: leadTags.map((x) => x.tag_id), conversations, appointments, followUps, services, branches, team, prefs };
  });
  if (!d) notFound();
  const { lead } = d;
  const effective = lead.score_override ?? lead.score;
  const ruleEvents = d.score.filter((s) => !s.rule_key.startsWith("MANUAL_OVERRIDE"));
  const overrides = d.score.filter((s) => s.rule_key.startsWith("MANUAL_OVERRIDE"));
  return (
    <div className="mx-auto max-w-7xl">
      <Link href="/leads" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4 rtl:rotate-180" />{t("title")}</Link>
      <PageHeader title={lead.full_name} description={t("detailDescription", { ref: lead.reference, source: label("source", lead.source), date: formatDateTime(lead.created_at, locale) })} actions={<><StatusBadge value={lead.stage} />{lead.archived_at && <Badge>{t("archived")}</Badge>}<Link href={`/contacts/${lead.contact_id}`} className="text-sm text-primary hover:underline">{t("contactProfile")}</Link></>} />
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="grid gap-4">
          <Card>
            <CardHeader className="flex-row items-start justify-between"><div><CardTitle>{t("scoreTitleCard")}</CardTitle><p className="text-xs text-muted-foreground">{t("scoreExplainer")}</p></div>{can(ctx.role, "leads:score_override") && <ScoreOverride leadId={lead.id} current={lead.score_override} />}</CardHeader>
            <CardContent>
              <div className="flex items-baseline gap-3"><span className="text-3xl font-semibold tabular-nums">{effective}</span><Badge tone={scoreBand(effective) === "HIGH" ? "success" : scoreBand(effective) === "MEDIUM" ? "warning" : "neutral"}>{t(`engagementBand.${scoreBand(effective)}`)}</Badge>{lead.score_override != null && <span className="text-xs text-muted-foreground">{t("manualOverride", { score: lead.score })}</span>}</div>
              <ul className="mt-3 divide-y divide-border text-sm">
                {ruleEvents.map((s) => <li key={s.rule_key} className="flex justify-between py-1.5"><span>{t.has(`rule.${s.rule_key}`) ? t(`rule.${s.rule_key}`) : s.reason}</span><span className="tabular-nums text-success">+{s.points}</span></li>)}
                {ruleEvents.length === 0 && <li className="py-2 text-muted-foreground">{t("noScoreEvents")}</li>}
              </ul>
              {overrides.length > 0 && <div className="mt-3 text-xs text-muted-foreground"><p className="font-medium">{t("overrideHistory")}</p>{overrides.map((o) => <p key={o.rule_key}>{t("overrideEntry", { date: formatDateTime(o.created_at, locale), score: o.score_after })} <span dir="auto">{o.reason}</span></p>)}</div>}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>{t("notes")}</CardTitle></CardHeader>
            <CardContent className="grid gap-3">
              {can(ctx.role, "leads:write") && <NoteForm leadId={lead.id} />}
              {d.notes.length === 0 ? <p className="text-sm text-muted-foreground">{t("noNotes")}</p> : d.notes.map((n) => <div key={n.id} className="rounded-md bg-muted/50 p-3 text-sm"><p dir="auto" className="whitespace-pre-wrap">{n.body}</p><p className="mt-1 text-xs text-muted-foreground">{n.name ?? t("system")} · {relativeTime(n.created_at, locale)}</p></div>)}
            </CardContent>
          </Card>
          <div className="grid gap-4 md:grid-cols-2">
            <Card><CardHeader><CardTitle>{t("conversations")}</CardTitle></CardHeader><CardContent>
              {d.conversations.length === 0 ? <p className="text-sm text-muted-foreground">{t("noConversations")}</p> : <ul className="divide-y divide-border">{d.conversations.map((c) => <li key={c.id}><Link href={`/inbox/${c.id}`} className="flex items-center justify-between gap-2 py-2 text-sm hover:text-primary"><span className="min-w-0"><span className="flex items-center gap-1 font-medium"><MessageSquare className="size-3.5" />{label("channel", c.channel)}</span><span dir="auto" className="block truncate text-xs text-muted-foreground">{c.last_message_preview}</span></span><StatusBadge value={c.status} /></Link></li>)}</ul>}
            </CardContent></Card>
            <Card><CardHeader><CardTitle>{t("appointments")}</CardTitle></CardHeader><CardContent>
              {d.appointments.length === 0 ? <p className="text-sm text-muted-foreground">{t("noAppointments")}</p> : <ul className="divide-y divide-border">{d.appointments.map((a) => <li key={a.id}><Link href={`/appointments/${a.id}`} className="flex items-center justify-between gap-2 py-2 text-sm hover:text-primary"><span><span className="block font-medium">{a.service}</span><span className="text-xs text-muted-foreground">{a.reference} · {formatDateTime(a.starts_at, locale)}</span></span><StatusBadge value={a.status} /></Link></li>)}</ul>}
            </CardContent></Card>
          </div>
          <Card><CardHeader><CardTitle>{t("stageHistory")}</CardTitle></CardHeader><CardContent>
            <ol className="relative ms-2 border-s border-border">{d.history.map((h, i) => <li key={i} className="mb-3 ms-4"><span className="absolute -start-1.5 mt-1.5 size-3 rounded-full border-2 border-card bg-primary" /><p className="text-sm">{h.from_stage ? <><StatusBadge value={h.from_stage} /> <span aria-hidden className="inline-block rtl:-scale-x-100">→</span> </> : null}<StatusBadge value={h.to_stage} /></p><p className="text-xs text-muted-foreground">{label("changeSource", h.change_source)}{h.name ? ` · ${h.name}` : ""} · {formatDateTime(h.created_at, locale)}</p></li>)}</ol>
            {lead.lost_reason && <p className="text-sm text-danger">{t("lostReason")} <span dir="auto">{lead.lost_reason}</span></p>}
          </CardContent></Card>
        </div>
        <aside className="grid content-start gap-4">
          <Card><CardHeader><CardTitle>{t("contact")}</CardTitle></CardHeader><CardContent className="grid gap-2 text-sm">
            <p className="flex items-center gap-2"><Phone className="size-4 text-muted-foreground" /><span dir="ltr">{lead.phone_e164 ?? "—"}</span></p>
            <p className="flex items-center gap-2"><Mail className="size-4 text-muted-foreground" /><span dir="ltr">{lead.email ?? "—"}</span></p>
            <p className="text-xs text-muted-foreground">{t("preferredLanguage")} {label("language", lead.preferred_language)}</p>
            <div className="mt-1 flex flex-wrap gap-1">{d.prefs.map((p) => <Badge key={p.channel} tone={p.opted_out_at ? "danger" : p.marketing_opt_in ? "success" : "neutral"}>{label("channel", p.channel)}: {p.opted_out_at ? t("optedOut") : p.marketing_opt_in ? t("followUpsOk") : t("serviceOnly")}</Badge>)}</div>
            {(lead.utm_source || lead.utm_campaign) && <p className="text-xs text-muted-foreground">UTM: <span dir="ltr">{[lead.utm_source, lead.utm_medium, lead.utm_campaign].filter(Boolean).join(" / ")}</span></p>}
          </CardContent></Card>
          <Card><CardHeader><CardTitle>{t("leadDetails")}</CardTitle></CardHeader><CardContent>
            <LeadControls leadId={lead.id} stage={lead.stage} assignedTo={lead.assigned_to} serviceId={lead.service_id} branchId={lead.branch_id} nextFollowUpAt={lead.next_follow_up_at?.toISOString() ?? null} archived={Boolean(lead.archived_at)}
              team={d.team.map((m) => ({ value: m.user_id, label: m.full_name }))} services={d.services.map((s) => ({ value: s.id, label: s.name }))} branches={d.branches.map((s) => ({ value: s.id, label: s.name }))}
              tags={d.tags.map((x) => ({ value: x.id, label: x.name }))} tagIds={d.tagIds} canWrite={can(ctx.role, "leads:write")} />
          </CardContent></Card>
          <Card><CardHeader><CardTitle>{t("followUpTasks")}</CardTitle></CardHeader><CardContent>
            {d.followUps.length === 0 ? <EmptyState title={t("noFollowUps")} /> : <ul className="space-y-2 text-sm">{d.followUps.map((f) => <li key={f.id} className="flex items-center justify-between gap-2"><span><span dir="auto" className="block">{f.title}</span><span className="text-xs text-muted-foreground">{formatDateTime(f.due_at, locale)} · {label("channel", f.channel)}</span></span><StatusBadge value={f.status} /></li>)}</ul>}
          </CardContent></Card>
        </aside>
      </div>
    </div>
  );
}
