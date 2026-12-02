import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { asUiLocale, enumLabeler, statusLabeler } from "@/lib/i18n/labels";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { can } from "@/lib/permissions";
import { PageHeader, StatusBadge, formatDateTime } from "@/components/shared/page";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AppointmentActions } from "@/components/appointments/booking-dialog";

export async function generateMetadata() {
  return { title: (await getTranslations("appointments"))("metaTitle") };
}

export default async function AppointmentDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const ctx = await requirePage("appointments:read");
  const locale = asUiLocale(await getLocale());
  const t = await getTranslations("appointments");
  const label = enumLabeler(await getTranslations("enums"));
  const statusLabel = statusLabeler(await getTranslations("status"));
  const d = await withUser(ctx.userId, async (tx) => {
    const [a] = await tx<Array<{ id: string; reference: string; starts_at: Date; ends_at: Date; status: string; version: number; admin_notes: string | null; cancellation_reason: string | null; calendar_sync_status: string; external_calendar_event_id: string | null; source_channel: string; service_id: string; branch_id: string; provider_id: string; contact_id: string; lead_id: string | null; contact: string; phone_e164: string | null; service: string; branch: string; provider: string; created_at: Date; started: boolean }>>`
      select a.*, a.starts_at < now() as started, c.full_name as contact, c.phone_e164, s.name as service, b.name as branch, p.display_name as provider
      from appointments a join contacts c on c.id = a.contact_id join services s on s.id = a.service_id join branches b on b.id = a.branch_id join providers p on p.id = a.provider_id
      where a.id = ${id} and a.organization_id = ${ctx.orgId}`;
    if (!a) return null;
    const [history, jobs, confirmations] = await Promise.all([
      tx<Array<{ from_status: string | null; to_status: string; change_source: string; note: string | null; created_at: Date; name: string | null }>>`select h.from_status, h.to_status, h.change_source, h.note, h.created_at, p.full_name as name from appointment_status_history h left join profiles p on p.id = h.changed_by where h.appointment_id = ${id} order by h.created_at desc`,
      can(ctx.role, "automations:retry") ? tx<Array<{ id: string; job_type: string; status: string; run_at: Date; dedup_key: string; last_error_code: string | null }>>`select id, job_type, status, run_at, dedup_key, last_error_code from jobs where organization_id = ${ctx.orgId} and payload->>'appointmentId' = ${id} order by run_at` : Promise.resolve([]),
      tx<Array<{ channel: string; status: string; created_at: Date }>>`select channel, status, created_at from booking_confirmations where appointment_id = ${id} order by created_at desc`,
    ]);
    return { a, history, jobs, confirmations };
  });
  if (!d) notFound();
  const { a } = d;
  return (
    <div className="mx-auto max-w-6xl">
      <Link href="/appointments" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4 rtl:rotate-180" />{t("title")}</Link>
      <PageHeader title={`${a.service} — ${a.contact}`} description={t("detailDescription", { ref: a.reference, date: formatDateTime(a.starts_at, locale, { dateStyle: "full", timeStyle: "short" }) })} actions={<StatusBadge value={a.status} />} />
      <Card className="mb-4"><CardContent className="pt-4">
        <AppointmentActions id={a.id} status={a.status} serviceId={a.service_id} branchId={a.branch_id} providerId={a.provider_id} version={a.version} canWrite={can(ctx.role, "appointments:write")} startsInPast={a.started} />
      </CardContent></Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card><CardHeader><CardTitle>{t("details")}</CardTitle></CardHeader><CardContent className="grid gap-2 text-sm">
          <p><span className="text-muted-foreground">{t("contactLabel")} </span><Link className="text-primary hover:underline" href={`/contacts/${a.contact_id}`}>{a.contact}</Link> {a.phone_e164 && <span className="text-muted-foreground" dir="ltr">({a.phone_e164})</span>}</p>
          {a.lead_id && <p><span className="text-muted-foreground">{t("leadLabel")} </span><Link className="text-primary hover:underline" href={`/leads/${a.lead_id}`}>{t("viewLead")}</Link></p>}
          <p><span className="text-muted-foreground">{t("providerLabel")} </span>{a.provider}</p>
          <p><span className="text-muted-foreground">{t("branchLabel")} </span>{a.branch}</p>
          <p><span className="text-muted-foreground">{t("timeLabel")} </span>{formatDateTime(a.starts_at, locale, { timeStyle: "short" })} – {formatDateTime(a.ends_at, locale, { timeStyle: "short" })}</p>
          <p><span className="text-muted-foreground">{t("bookedVia")} </span>{label("channel", a.source_channel)}</p>
          <p><span className="text-muted-foreground">{t("calendarSync")} </span><Badge tone={a.calendar_sync_status === "FAILED" ? "danger" : "info"}>{statusLabel(a.calendar_sync_status)}</Badge> {a.calendar_sync_status === "SIMULATED" && <span className="text-xs text-muted-foreground">{t("mockCalendar")}</span>}</p>
          {a.admin_notes && <p><span className="text-muted-foreground">{t("adminNotes")} </span><span dir="auto">{a.admin_notes}</span></p>}
          {a.cancellation_reason && <p className="text-danger">{t("cancellationReason")} <span dir="auto">{a.cancellation_reason}</span></p>}
          {d.confirmations.map((c, i) => <p key={i} className="text-xs text-muted-foreground">{t("confirmationVia", { channel: label("channel", c.channel), status: statusLabel(c.status), date: formatDateTime(c.created_at, locale) })}</p>)}
        </CardContent></Card>
        <Card><CardHeader><CardTitle>{t("statusHistory")}</CardTitle></CardHeader><CardContent>
          <ul className="space-y-2 text-sm">{d.history.map((h, i) => <li key={i}>{h.from_status && <><StatusBadge value={h.from_status} /> <span aria-hidden className="inline-block rtl:-scale-x-100">→</span> </>}<StatusBadge value={h.to_status} /><p className="text-xs text-muted-foreground">{label("changeSource", h.change_source)}{h.name ? ` · ${h.name}` : ""} · {formatDateTime(h.created_at, locale)}{h.note ? ` · ${h.note}` : ""}</p></li>)}</ul>
        </CardContent></Card>
        {d.jobs.length > 0 && <Card className="lg:col-span-2"><CardHeader><CardTitle>{t("automationJobs")}</CardTitle></CardHeader><CardContent>
          <ul className="divide-y divide-border text-sm">{d.jobs.map((j) => <li key={j.id} className="flex items-center justify-between gap-2 py-2"><span><span className="font-medium">{label("jobType", j.job_type)}</span><span className="block text-xs text-muted-foreground">{t("runs", { date: formatDateTime(j.run_at, locale) })} · <span dir="ltr">{j.dedup_key}{j.last_error_code ? ` · ${j.last_error_code}` : ""}</span></span></span><StatusBadge value={j.status} /></li>)}</ul>
        </CardContent></Card>}
      </div>
    </div>
  );
}
