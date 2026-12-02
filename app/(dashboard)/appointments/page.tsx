import Link from "next/link";
import { CalendarClock } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { asUiLocale, enumLabeler, statusLabeler } from "@/lib/i18n/labels";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { can } from "@/lib/permissions";
import { PageHeader, EmptyState, StatusBadge, formatDateTime } from "@/components/shared/page";
import { Card } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { NewAppointmentDialog } from "@/components/appointments/booking-dialog";
import { Badge } from "@/components/ui/badge";

export async function generateMetadata() {
  return { title: (await getTranslations("nav"))("appointments") };
}
const STATUSES = ["REQUESTED", "PENDING_CONFIRMATION", "CONFIRMED", "CHECKED_IN", "COMPLETED", "CANCELLED", "NO_SHOW"];

export default async function AppointmentsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const ctx = await requirePage("appointments:read");
  const locale = asUiLocale(await getLocale());
  const t = await getTranslations("appointments");
  const label = enumLabeler(await getTranslations("enums"));
  const statusLabel = statusLabeler(await getTranslations("status"));
  const when = sp.when === "past" ? "past" : "upcoming";
  const status = sp.status && STATUSES.includes(sp.status) ? sp.status : null;
  const branch = sp.branch && /^[0-9a-f-]{36}$/.test(sp.branch) ? sp.branch : null;
  const d = await withUser(ctx.userId, async (tx) => {
    const rows = await tx<Array<{ id: string; reference: string; starts_at: Date; status: string; contact: string; service: string; branch: string; provider: string; source_channel: string; calendar_sync_status: string }>>`
      select a.id, a.reference, a.starts_at, a.status, c.full_name as contact, s.name as service, b.name as branch, p.display_name as provider, a.source_channel, a.calendar_sync_status
      from appointments a join contacts c on c.id = a.contact_id join services s on s.id = a.service_id join branches b on b.id = a.branch_id join providers p on p.id = a.provider_id
      where a.organization_id = ${ctx.orgId} and ${when === "past" ? tx`a.starts_at < now()` : tx`a.starts_at >= now() - interval '2 hours'`}
        and (${status}::text is null or a.status = ${status}) and (${branch}::uuid is null or a.branch_id = ${branch}::uuid)
      order by a.starts_at ${when === "past" ? tx`desc` : tx`asc`} limit 100`;
    const services = await tx<{ id: string; name: string }[]>`select id, name from services where organization_id = ${ctx.orgId} and is_active order by name`;
    const branches = await tx<{ id: string; name: string }[]>`select id, name from branches where organization_id = ${ctx.orgId} and is_active order by name`;
    const [contact] = sp.contact && /^[0-9a-f-]{36}$/.test(sp.contact) ? await tx<{ id: string; full_name: string }[]>`select id, full_name from contacts where id = ${sp.contact} and organization_id = ${ctx.orgId}` : [];
    return { rows, services, branches, contact };
  });
  const link = (k: string, v: string | null) => { const n = new URLSearchParams(Object.entries(sp).filter(([, x]) => x) as [string, string][]); if (v) n.set(k, v); else n.delete(k); n.delete("new"); return `?${n.toString()}`; };
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title={t("title")} description={t("description")} actions={<>
        <Link href="/calendar" className="text-sm text-primary hover:underline">{t("calendarView")}</Link>
        {can(ctx.role, "appointments:write") && <NewAppointmentDialog services={d.services.map((s) => ({ value: s.id, label: s.name }))} branches={d.branches.map((s) => ({ value: s.id, label: s.name }))} initialContact={d.contact ? { id: d.contact.id, name: d.contact.full_name } : null} />}
      </>} />
      <nav aria-label={t("filters")} className="mb-4 flex flex-wrap gap-2 text-xs">
        {(["upcoming", "past"] as const).map((w) => <Link key={w} href={link("when", w)} aria-current={when === w ? "page" : undefined} className={`rounded-full border px-3 py-1 ${when === w ? "border-primary bg-accent-soft text-primary" : "border-border"}`}>{w === "upcoming" ? t("upcoming") : t("past")}</Link>)}
        <span aria-hidden className="mx-1 text-border">|</span>
        <Link href={link("status", null)} className={`rounded-full border px-3 py-1 ${!status ? "border-primary bg-accent-soft text-primary" : "border-border"}`}>{t("allStatuses")}</Link>
        {STATUSES.map((s) => <Link key={s} href={link("status", s)} className={`rounded-full border px-3 py-1 ${status === s ? "border-primary bg-accent-soft text-primary" : "border-border"}`}>{statusLabel(s)}</Link>)}
        <span aria-hidden className="mx-1 text-border">|</span>
        {d.branches.map((b) => <Link key={b.id} href={link("branch", branch === b.id ? null : b.id)} className={`rounded-full border px-3 py-1 ${branch === b.id ? "border-primary bg-accent-soft text-primary" : "border-border"}`}>{b.name}</Link>)}
      </nav>
      {d.rows.length === 0 ? <EmptyState icon={<CalendarClock />} title={t("empty")} description={t("emptyDescription")} /> : (
        <Card><Table>
          <THead><tr><TH>{t("when")}</TH><TH>{t("contact")}</TH><TH className="hidden md:table-cell">{t("service")}</TH><TH className="hidden lg:table-cell">{t("provider")}</TH><TH className="hidden md:table-cell">{t("branch")}</TH><TH>{t("status")}</TH><TH className="hidden lg:table-cell">{t("calendar")}</TH></tr></THead>
          <TBody>{d.rows.map((a) => <TR key={a.id}>
            <TD className="whitespace-nowrap"><Link href={`/appointments/${a.id}`} className="font-medium hover:text-primary">{formatDateTime(a.starts_at, locale, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })}</Link><div className="text-xs text-muted-foreground">{a.reference}</div></TD>
            <TD>{a.contact}<div className="text-xs text-muted-foreground">{t("via", { channel: label("channel", a.source_channel) })}</div></TD>
            <TD className="hidden md:table-cell">{a.service}</TD><TD className="hidden lg:table-cell">{a.provider}</TD><TD className="hidden md:table-cell">{a.branch}</TD>
            <TD><StatusBadge value={a.status} /></TD>
            <TD className="hidden lg:table-cell"><Badge tone={a.calendar_sync_status === "FAILED" ? "danger" : a.calendar_sync_status === "SIMULATED" ? "info" : "neutral"}>{statusLabel(a.calendar_sync_status)}</Badge></TD>
          </TR>)}</TBody>
        </Table></Card>
      )}
    </div>
  );
}
