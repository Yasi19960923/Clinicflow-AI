import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { can } from "@/lib/permissions";
import { PageHeader, StatusBadge, formatDateTime } from "@/components/shared/page";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AppointmentActions } from "@/components/appointments/booking-dialog";

export const metadata = { title: "Appointment" };

export default async function AppointmentDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const ctx = await requirePage("appointments:read");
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
      <Link href="/appointments" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4 rtl:rotate-180" />Appointments</Link>
      <PageHeader title={`${a.service} — ${a.contact}`} description={`${a.reference} · ${formatDateTime(a.starts_at, "en", { dateStyle: "full", timeStyle: "short" })} (Asia/Dubai)`} actions={<StatusBadge value={a.status} />} />
      <Card className="mb-4"><CardContent className="pt-4">
        <AppointmentActions id={a.id} status={a.status} serviceId={a.service_id} branchId={a.branch_id} providerId={a.provider_id} version={a.version} canWrite={can(ctx.role, "appointments:write")} startsInPast={a.started} />
      </CardContent></Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card><CardHeader><CardTitle>Details</CardTitle></CardHeader><CardContent className="grid gap-2 text-sm">
          <p><span className="text-muted-foreground">Contact: </span><Link className="text-primary hover:underline" href={`/contacts/${a.contact_id}`}>{a.contact}</Link> {a.phone_e164 && <span className="text-muted-foreground">({a.phone_e164})</span>}</p>
          {a.lead_id && <p><span className="text-muted-foreground">Lead: </span><Link className="text-primary hover:underline" href={`/leads/${a.lead_id}`}>View lead</Link></p>}
          <p><span className="text-muted-foreground">Provider: </span>{a.provider}</p>
          <p><span className="text-muted-foreground">Branch: </span>{a.branch}</p>
          <p><span className="text-muted-foreground">Time: </span>{formatDateTime(a.starts_at, "en", { timeStyle: "short" })} – {formatDateTime(a.ends_at, "en", { timeStyle: "short" })}</p>
          <p><span className="text-muted-foreground">Booked via: </span>{a.source_channel.toLowerCase()}</p>
          <p><span className="text-muted-foreground">Calendar sync: </span><Badge tone={a.calendar_sync_status === "FAILED" ? "danger" : "info"}>{a.calendar_sync_status.toLowerCase()}</Badge> {a.calendar_sync_status === "SIMULATED" && <span className="text-xs text-muted-foreground">mock calendar — not a real Google Calendar event</span>}</p>
          {a.admin_notes && <p><span className="text-muted-foreground">Admin notes: </span>{a.admin_notes}</p>}
          {a.cancellation_reason && <p className="text-danger">Cancellation reason: {a.cancellation_reason}</p>}
          {d.confirmations.map((c, i) => <p key={i} className="text-xs text-muted-foreground">Confirmation via {c.channel.toLowerCase()}: {c.status.toLowerCase()} · {formatDateTime(c.created_at)}</p>)}
        </CardContent></Card>
        <Card><CardHeader><CardTitle>Status history</CardTitle></CardHeader><CardContent>
          <ul className="space-y-2 text-sm">{d.history.map((h, i) => <li key={i}>{h.from_status && <><StatusBadge value={h.from_status} /> → </>}<StatusBadge value={h.to_status} /><p className="text-xs text-muted-foreground">{h.change_source.toLowerCase()}{h.name ? ` · ${h.name}` : ""} · {formatDateTime(h.created_at)}{h.note ? ` · ${h.note}` : ""}</p></li>)}</ul>
        </CardContent></Card>
        {d.jobs.length > 0 && <Card className="lg:col-span-2"><CardHeader><CardTitle>Automation jobs</CardTitle></CardHeader><CardContent>
          <ul className="divide-y divide-border text-sm">{d.jobs.map((j) => <li key={j.id} className="flex items-center justify-between gap-2 py-2"><span><span className="font-medium">{j.job_type.replaceAll("_", " ")}</span><span className="block text-xs text-muted-foreground">runs {formatDateTime(j.run_at)} · {j.dedup_key}{j.last_error_code ? ` · ${j.last_error_code}` : ""}</span></span><StatusBadge value={j.status} /></li>)}</ul>
        </CardContent></Card>}
      </div>
    </div>
  );
}
