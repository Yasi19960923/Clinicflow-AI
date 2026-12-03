import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { asUiLocale, enumLabeler } from "@/lib/i18n/labels";
import { ArrowLeft, AtSign, Globe, Inbox as InboxIcon, Mail, MessageCircle, MessagesSquare, Bot, UserRound } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { can } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { listConversations, listMessages } from "@/features/conversations/queries";
import { teamMembers } from "@/features/leads/queries";
import { withinServiceWindow } from "@/features/conversations/policy";
import { EmptyState, StatusBadge, formatDateTime, relativeTime } from "@/components/shared/page";
import { Badge } from "@/components/ui/badge";
import { Thread } from "@/components/inbox/thread";
import { InboxSearch } from "@/components/inbox/inbox-search";

const CHANNEL_ICON = { WHATSAPP: MessageCircle, WEBSITE: Globe, EMAIL: Mail, INSTAGRAM: AtSign, FACEBOOK: MessagesSquare } as const;

export async function InboxView({ conversationId, sp }: { conversationId?: string; sp: Record<string, string | undefined> }) {
  const ctx = await requirePage("inbox:read");
  const data = await withUser(ctx.userId, async (tx) => {
    const list = await listConversations(tx, ctx.orgId, { status: sp.status, q: sp.q, mine: sp.mine, userId: ctx.userId });
    if (!conversationId || !/^[0-9a-f-]{36}$/.test(conversationId)) return { list, detail: null };
    const [conv] = await tx<Array<{ id: string; channel: string; status: string; owner_type: string; assigned_to: string | null; priority: string; summary: string | null; last_inbound_at: Date | null; contact_id: string; full_name: string; phone_e164: string | null; email: string | null; preferred_language: string }>>`
      select c.id, c.channel, c.status, c.owner_type, c.assigned_to, c.priority, c.summary, c.last_inbound_at, ct.id as contact_id, ct.full_name, ct.phone_e164, ct.email, ct.preferred_language
      from conversations c join contacts ct on ct.id = c.contact_id where c.id = ${conversationId} and c.organization_id = ${ctx.orgId}`;
    if (!conv) return { list, detail: null };
    const [messages, lead, appts, prefs, handover, templates, team] = await Promise.all([
      listMessages(tx, ctx.orgId, conv.id),
      tx<Array<{ id: string; reference: string; stage: string; score: number; service: string | null }>>`select l.id, l.reference, l.stage, coalesce(l.score_override, l.score) as score, s.name as service from leads l left join services s on s.id = l.service_id where l.contact_id = ${conv.contact_id} and l.archived_at is null order by l.created_at desc limit 1`,
      tx<Array<{ id: string; reference: string; starts_at: Date; status: string; service: string }>>`select a.id, a.reference, a.starts_at, a.status, s.name as service from appointments a join services s on s.id = a.service_id where a.contact_id = ${conv.contact_id} order by a.starts_at desc limit 4`,
      tx<Array<{ channel: string; marketing_opt_in: boolean; opted_out_at: Date | null }>>`select channel, marketing_opt_in, opted_out_at from contact_preferences where contact_id = ${conv.contact_id}`,
      tx<Array<{ reason: string; status: string; priority: string; created_at: Date; requires_clinician: boolean; summary: string }>>`select reason, status, priority, created_at, requires_clinician, summary from human_handovers where conversation_id = ${conv.id} order by created_at desc limit 1`,
      tx<Array<{ key: string; body: string }>>`select distinct on (key) key, body from communication_templates where organization_id = ${ctx.orgId} and is_active and language = ${conv.preferred_language === "ar" ? "ar" : "en"} and channel in ('ANY', ${conv.channel}) order by key`,
      teamMembers(tx, ctx.orgId),
    ]);
    return { list, detail: { conv, messages, lead: lead[0] ?? null, appts, prefs, handover: handover[0] ?? null, templates, team } };
  });
  const d = data.detail;
  const locale = asUiLocale(await getLocale());
  const t = await getTranslations("inbox");
  const label = enumLabeler(await getTranslations("enums"));
  return (
    <div className="-m-3 flex h-[calc(100dvh-3.5rem)] sm:-m-6">
      {/* Left: conversation list */}
      <section aria-label={t("conversations")} className={cn("flex w-full flex-col border-e border-border bg-card md:w-80 md:shrink-0", d && "hidden md:flex")}>
        <div className="border-b border-border p-3"><h1 className="mb-2 text-base font-semibold">{t("title")}</h1><InboxSearch /></div>
        <ul className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
          {data.list.length === 0 && <li className="p-6 text-center text-sm text-muted-foreground">{t("noConversations")}</li>}
          {data.list.map((c) => {
            const Icon = CHANNEL_ICON[c.channel as keyof typeof CHANNEL_ICON] ?? InboxIcon;
            const qs = new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][]).toString();
            return (
              <li key={c.id}>
                <Link href={`/inbox/${c.id}${qs ? `?${qs}` : ""}`} aria-current={c.id === conversationId ? "page" : undefined}
                  className={cn("flex gap-3 border-b border-border px-3 py-3 hover:bg-muted/60", c.id === conversationId && "bg-accent-soft/60")}>
                  <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-label={label("channel", c.channel)} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2"><span className={cn("truncate text-sm", c.unread_count > 0 ? "font-semibold" : "font-medium")}>{c.contact_name}</span><span className="shrink-0 text-[11px] text-muted-foreground">{relativeTime(c.last_message_at, locale)}</span></span>
                    <span dir="auto" className="block truncate text-xs text-muted-foreground">{c.last_message_preview}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-1">
                      {c.owner_type === "HUMAN" ? <Badge tone="warning"><UserRound className="size-3" />{t("human")}</Badge> : <Badge tone="primary"><Bot className="size-3" />{t("ai")}</Badge>}
                      {c.priority === "URGENT" && <Badge tone="danger">{t("urgent")}</Badge>}{c.priority === "HIGH" && <Badge tone="warning">{t("high")}</Badge>}
                      {c.status === "RESOLVED" && <Badge>{t("resolved")}</Badge>}
                      {c.unread_count > 0 && <span className="ms-auto flex size-5 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground" aria-label={t("unread", { count: c.unread_count })}>{c.unread_count}</span>}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      {/* Center: thread */}
      <section aria-label={t("conversation")} className={cn("min-w-0 flex-1 flex-col bg-background", d ? "flex" : "hidden md:flex")}>
        {d ? (
          <>
            <div className="flex items-center gap-2 border-b border-border bg-card px-3 py-2.5">
              <Link href="/inbox" className="md:hidden" aria-label={t("backToList")}><ArrowLeft className="size-5 rtl:rotate-180" /></Link>
              <div className="min-w-0"><h2 className="truncate text-sm font-semibold">{d.conv.full_name}</h2><p className="text-xs text-muted-foreground">{label("channel", d.conv.channel)} · <span dir="ltr">{d.conv.phone_e164 ?? d.conv.email ?? t("websiteVisitor")}</span></p></div>
              {d.conv.channel === "WHATSAPP" && <Badge className="ms-auto" tone={withinServiceWindow(d.conv.last_inbound_at, new Date()) ? "success" : "warning"}>{withinServiceWindow(d.conv.last_inbound_at, new Date()) ? t("windowOpen") : t("windowClosed")}</Badge>}
            </div>
            <div className="min-h-0 flex-1">
              <Thread key={d.conv.id} conversationId={d.conv.id} locale={locale} canReply={can(ctx.role, "inbox:reply")} canAssign={can(ctx.role, "inbox:assign")}
                initialMessages={d.messages.map((m) => ({ ...m, created_at: m.created_at.toISOString() }))}
                initialState={{ status: d.conv.status, owner_type: d.conv.owner_type, assigned_to: d.conv.assigned_to, priority: d.conv.priority }}
                templates={d.templates} team={d.team.filter((t) => t.role !== "VIEWER" && t.role !== "MARKETER").map((t) => ({ value: t.user_id, label: t.full_name }))} />
            </div>
          </>
        ) : <div className="m-auto p-6"><EmptyState icon={<InboxIcon />} title={t("selectTitle")} description={t("selectDescription")} /></div>}
      </section>

      {/* Right: context panel */}
      {d && (
        <aside aria-label={t("contactDetails")} className="hidden w-80 shrink-0 overflow-y-auto border-s border-border bg-card p-4 text-sm xl:block">
          <h3 className="font-semibold">{d.conv.full_name}</h3>
          <p className="text-xs text-muted-foreground" dir="ltr">{d.conv.phone_e164 ?? "—"} · {d.conv.email ?? "—"}</p>
          <p className="text-xs text-muted-foreground">{t("language")} {label("language", d.conv.preferred_language)}</p>
          <Link href={`/contacts/${d.conv.contact_id}`} className="mt-1 inline-block text-xs text-primary hover:underline">{t("openContact")}</Link>
          {d.handover && (
            <div className={cn("mt-4 rounded-md border p-3", d.handover.status === "RESOLVED" ? "border-border" : "border-warning/50 bg-warning/5")}>
              <p className="flex items-center justify-between text-xs font-semibold">{t("handover")} <StatusBadge value={d.handover.status} /></p>
              <p className="mt-1 text-xs">{label("handoverReason", d.handover.reason)}{d.handover.requires_clinician ? ` · ${t("clinicianReview")}` : ""}</p>
              <p dir="auto" className="mt-1 text-xs text-muted-foreground">{d.handover.summary}</p>
              <p className="mt-1 text-[11px] text-muted-foreground">{t("waitingSince", { time: relativeTime(d.handover.created_at, locale) })}</p>
            </div>
          )}
          {d.conv.summary && <div className="mt-4"><p className="text-xs font-semibold">{t("summary")}</p><p dir="auto" className="text-xs text-muted-foreground">{d.conv.summary}</p></div>}
          <div className="mt-4"><p className="text-xs font-semibold">{t("lead")}</p>
            {d.lead ? <Link href={`/leads/${d.lead.id}`} className="mt-1 flex items-center justify-between rounded-md border border-border p-2 hover:bg-muted"><span><span className="block text-xs">{d.lead.reference}</span><span className="text-xs text-muted-foreground">{d.lead.service ?? t("noServiceYet")} · {t("score", { score: d.lead.score })}</span></span><StatusBadge value={d.lead.stage} /></Link> : <p className="text-xs text-muted-foreground">{t("noLead")}</p>}
          </div>
          <div className="mt-4"><p className="text-xs font-semibold">{t("appointments")}</p>
            {d.appts.length === 0 ? <p className="text-xs text-muted-foreground">{t("none")}</p> : <ul className="mt-1 space-y-1">{d.appts.map((a) => <li key={a.id}><Link href={`/appointments/${a.id}`} className="flex items-center justify-between text-xs hover:text-primary"><span>{a.service}<span className="block text-muted-foreground">{formatDateTime(a.starts_at, locale)}</span></span><StatusBadge value={a.status} /></Link></li>)}</ul>}
            <Link href={`/appointments?new=1&contact=${d.conv.contact_id}`} className="mt-2 inline-block text-xs text-primary hover:underline">{t("bookAppointment")}</Link>
          </div>
          <div className="mt-4"><p className="text-xs font-semibold">{t("consent")}</p><div className="mt-1 flex flex-wrap gap-1">{d.prefs.map((p) => <Badge key={p.channel} tone={p.opted_out_at ? "danger" : p.marketing_opt_in ? "success" : "neutral"}>{label("channel", p.channel)}: {p.opted_out_at ? t("optedOut") : p.marketing_opt_in ? t("followUpsOk") : t("serviceOnly")}</Badge>)}</div></div>
        </aside>
      )}
    </div>
  );
}
