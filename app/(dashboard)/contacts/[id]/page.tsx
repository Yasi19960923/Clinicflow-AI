import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { can } from "@/lib/permissions";
import { asUiLocale, enumLabeler, humanize } from "@/lib/i18n/labels";
import { findDuplicates } from "@/features/contacts/phone";
import { PageHeader, StatusBadge, formatDateTime } from "@/components/shared/page";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ContactEditor, MergeDialog } from "@/components/crm/contact-actions";

export async function generateMetadata() {
  return { title: (await getTranslations("contacts"))("metaTitle") };
}

export default async function ContactDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const ctx = await requirePage("leads:read");
  const locale = asUiLocale(await getLocale());
  const t = await getTranslations("contacts");
  const label = enumLabeler(await getTranslations("enums"));
  const d = await withUser(ctx.userId, async (tx) => {
    const [c] = await tx<Array<{ id: string; full_name: string; phone_e164: string | null; email: string | null; preferred_language: string; created_at: Date; merged_into_id: string | null }>>`select id, full_name, phone_e164, email, preferred_language, created_at, merged_into_id from contacts where id = ${id} and organization_id = ${ctx.orgId}`;
    if (!c) return null;
    const [prefs, consent, leads, convs, appts, candidates] = await Promise.all([
      tx<Array<{ channel: string; marketing_opt_in: boolean; service_messages_opt_in: boolean; opted_out_at: Date | null }>>`select channel, marketing_opt_in, service_messages_opt_in, opted_out_at from contact_preferences where contact_id = ${id} order by channel`,
      tx<Array<{ channel: string; event_type: string; source: string; created_at: Date }>>`select channel, event_type, source, created_at from consent_events where contact_id = ${id} order by created_at desc limit 20`,
      tx<Array<{ id: string; reference: string; stage: string; created_at: Date }>>`select id, reference, stage, created_at from leads where contact_id = ${id} order by created_at desc`,
      tx<Array<{ id: string; channel: string; status: string }>>`select id, channel, status from conversations where contact_id = ${id} order by created_at desc`,
      tx<Array<{ id: string; reference: string; status: string; starts_at: Date }>>`select id, reference, status, starts_at from appointments where contact_id = ${id} order by starts_at desc`,
      tx<Array<{ id: string; full_name: string; phone_e164: string | null; email: string | null }>>`select id, full_name, phone_e164, email from contacts where organization_id = ${ctx.orgId} and id <> ${id} and merged_into_id is null and archived_at is null
        and (lower(full_name) = lower(${c.full_name}) or (phone_e164 is not null and phone_e164 = ${c.phone_e164}) or (email is not null and lower(email) = lower(${c.email ?? ""}))) limit 5`,
    ]);
    const dups = findDuplicates({ fullName: c.full_name, phone: c.phone_e164, email: c.email }, candidates.map((x) => ({ id: x.id, fullName: x.full_name, phone: x.phone_e164, email: x.email })));
    return { c, prefs, consent, leads, convs, appts, dups: dups.map((x) => ({ ...x, name: candidates.find((cand) => cand.id === x.id)?.full_name ?? "" })) };
  });
  if (!d) notFound();
  const dups = d.dups.map((x) => ({ id: x.id, label: x.name, reason: `${t(`dupConfidence.${x.confidence}`)}: ${x.reasons.map((r) => (t.has(`dupReason.${r}`) ? t(`dupReason.${r}`) : r)).join(t("listSeparator"))}` }));
  const channels = ["WHATSAPP", "EMAIL", "PHONE"];
  const prefs = channels.map((ch) => { const p = d.prefs.find((x) => x.channel === ch); return { channel: ch, marketingOptIn: p?.marketing_opt_in ?? false, serviceOptIn: p?.service_messages_opt_in ?? true, optedOut: Boolean(p?.opted_out_at) }; });
  return (
    <div className="mx-auto max-w-6xl">
      <Link href="/contacts" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4 rtl:rotate-180" />{t("title")}</Link>
      <PageHeader title={d.c.full_name} description={t("since", { date: formatDateTime(d.c.created_at, locale, { dateStyle: "medium" }) })} actions={can(ctx.role, "contacts:merge") ? <MergeDialog primaryId={d.c.id} candidates={dups} /> : undefined} />
      {d.c.merged_into_id && <p className="mb-4 rounded-md bg-warning/10 p-3 text-sm text-warning">{t("mergedNotice")} <Link className="underline" href={`/contacts/${d.c.merged_into_id}`}>{t("mergedLink")}</Link></p>}
      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <Card><CardHeader><CardTitle>{t("profile")}</CardTitle></CardHeader><CardContent>
          <ContactEditor id={d.c.id} fullName={d.c.full_name} phone={d.c.phone_e164} email={d.c.email} language={d.c.preferred_language} prefs={prefs} canWrite={can(ctx.role, "leads:write")} />
        </CardContent></Card>
        <aside className="grid content-start gap-4">
          <Card><CardHeader><CardTitle>{t("leads")}</CardTitle></CardHeader><CardContent className="space-y-2 text-sm">{d.leads.map((l) => <Link key={l.id} href={`/leads/${l.id}`} className="flex justify-between hover:text-primary"><span>{l.reference}</span><StatusBadge value={l.stage} /></Link>)}{d.leads.length === 0 && <p className="text-muted-foreground">{t("none")}</p>}</CardContent></Card>
          <Card><CardHeader><CardTitle>{t("convsAndAppts")}</CardTitle></CardHeader><CardContent className="space-y-2 text-sm">
            {d.convs.map((c) => <Link key={c.id} href={`/inbox/${c.id}`} className="flex justify-between hover:text-primary"><span>{t("channelConversation", { channel: label("channel", c.channel) })}</span><StatusBadge value={c.status} /></Link>)}
            {d.appts.map((a) => <Link key={a.id} href={`/appointments/${a.id}`} className="flex justify-between hover:text-primary"><span>{a.reference} · {formatDateTime(a.starts_at, locale, { dateStyle: "short" })}</span><StatusBadge value={a.status} /></Link>)}
          </CardContent></Card>
          <Card><CardHeader><CardTitle>{t("consentHistory")}</CardTitle></CardHeader><CardContent><ul className="space-y-1 text-xs">{d.consent.map((e, i) => <li key={i}><span className="font-medium">{t.has(`consentEvent.${e.event_type}`) ? t(`consentEvent.${e.event_type}`) : humanize(e.event_type)}</span> · {label("channel", e.channel)} · <span dir="auto">{e.source}</span> · {formatDateTime(e.created_at, locale)}</li>)}{d.consent.length === 0 && <li className="text-muted-foreground">{t("noConsent")}</li>}</ul></CardContent></Card>
        </aside>
      </div>
    </div>
  );
}
