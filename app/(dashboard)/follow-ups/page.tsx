import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { ListTodo } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { can } from "@/lib/permissions";
import { asUiLocale, enumLabeler, statusLabeler } from "@/lib/i18n/labels";
import { PageHeader, StatusBadge, formatDateTime, EmptyState } from "@/components/shared/page";
import { Card } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { FollowUpActions } from "@/components/crm/followup-actions";
import { RunDueJobsButton } from "@/components/ai/automation-client";

export async function generateMetadata() {
  return { title: (await getTranslations("nav"))("followUps") };
}
const STATUSES = ["SCHEDULED", "PENDING_APPROVAL", "SENT", "COMPLETED", "SKIPPED", "CANCELLED", "FAILED"];

export default async function FollowUpsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const sp = await searchParams;
  const ctx = await requirePage("inbox:read");
  const locale = asUiLocale(await getLocale());
  const t = await getTranslations("followUps");
  const label = enumLabeler(await getTranslations("enums"));
  const statusLabel = statusLabeler(await getTranslations("status"));
  const status = STATUSES.includes(sp.status ?? "") ? sp.status! : null;
  const rows = await withUser(ctx.userId, (tx) => tx<Array<{ id: string; title: string; kind: string; status: string; due_at: Date; channel: string; template_key: string | null; sequence_step: number; skip_reason: string | null; contact: string; contact_id: string; lead_id: string | null; assignee: string | null }>>`
    select f.id, f.title, f.kind, f.status, f.due_at, f.channel, f.template_key, f.sequence_step, f.skip_reason, c.full_name as contact, c.id as contact_id, f.lead_id, p.full_name as assignee
    from follow_up_tasks f join contacts c on c.id = f.contact_id left join profiles p on p.id = f.assigned_to
    where f.organization_id = ${ctx.orgId} and (${status}::text is null and f.status in ('SCHEDULED','PENDING_APPROVAL','FAILED') or f.status = ${status})
    order by f.due_at limit 100`);
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title={t("title")} description={t("description")} actions={can(ctx.role, "automations:retry") ? <RunDueJobsButton /> : undefined} />
      <nav aria-label={t("statusFilter")} className="mb-4 flex flex-wrap gap-2 text-xs">
        <Link href="?" aria-current={!status ? "page" : undefined} className={`rounded-full border px-3 py-1 ${!status ? "border-primary bg-accent-soft text-primary" : "border-border"}`}>{t("open")}</Link>
        {STATUSES.map((s) => <Link key={s} href={`?status=${s}`} aria-current={status === s ? "page" : undefined} className={`rounded-full border px-3 py-1 ${status === s ? "border-primary bg-accent-soft text-primary" : "border-border"}`}>{statusLabel(s)}</Link>)}
      </nav>
      {rows.length === 0 ? <EmptyState icon={<ListTodo />} title={t("empty")} /> : (
        <Card><Table>
          <THead><tr><TH>{t("due")}</TH><TH>{t("contact")}</TH><TH>{t("task")}</TH><TH className="hidden md:table-cell">{t("channelTemplate")}</TH><TH className="hidden lg:table-cell">{t("assigned")}</TH><TH>{t("status")}</TH><TH><span className="sr-only">{t("actions")}</span></TH></tr></THead>
          <TBody>{rows.map((f) => <TR key={f.id}>
            <TD className="whitespace-nowrap text-xs">{formatDateTime(f.due_at, locale)}</TD>
            <TD>{f.lead_id ? <Link href={`/leads/${f.lead_id}`} className="font-medium hover:text-primary">{f.contact}</Link> : <Link href={`/contacts/${f.contact_id}`} className="font-medium hover:text-primary">{f.contact}</Link>}</TD>
            <TD><span dir="auto">{f.title}</span><div className="text-xs text-muted-foreground">{label("taskKind", f.kind)} · {t("step", { n: f.sequence_step })}{f.skip_reason ? ` · ${f.skip_reason}` : ""}</div></TD>
            <TD className="hidden text-xs md:table-cell">{label("channel", f.channel)} · <span dir="ltr">{f.template_key ?? "—"}</span></TD>
            <TD className="hidden text-xs lg:table-cell">{f.assignee ?? "—"}</TD>
            <TD><StatusBadge value={f.status} /></TD>
            <TD>{can(ctx.role, "followups:manage") && <FollowUpActions id={f.id} status={f.status} />}</TD>
          </TR>)}</TBody>
        </Table></Card>
      )}
    </div>
  );
}
