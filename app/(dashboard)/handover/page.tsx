import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { Headset } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { can } from "@/lib/permissions";
import { asUiLocale, enumLabeler } from "@/lib/i18n/labels";
import { PageHeader, StatusBadge, formatDateTime, relativeTime, EmptyState } from "@/components/shared/page";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export async function generateMetadata() {
  return { title: (await getTranslations("nav"))("handover") };
}

export default async function HandoverPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const sp = await searchParams;
  const ctx = await requirePage("inbox:read");
  const locale = asUiLocale(await getLocale());
  const t = await getTranslations("handover");
  const label = enumLabeler(await getTranslations("enums"));
  const resolved = sp.show === "resolved";
  const clinicalOnly = ctx.role === "CLINICIAN";
  const rows = await withUser(ctx.userId, (tx) => tx<Array<{ id: string; conversation_id: string; reason: string; status: string; priority: string; summary: string; requires_clinician: boolean; created_at: Date; resolved_at: Date | null; contact: string; channel: string; assignee: string | null; requested_by: string }>>`
    select h.id, h.conversation_id, h.reason, h.status, h.priority, h.summary, h.requires_clinician, h.created_at, h.resolved_at, ct.full_name as contact, c.channel, p.full_name as assignee, h.requested_by
    from human_handovers h join conversations c on c.id = h.conversation_id join contacts ct on ct.id = c.contact_id left join profiles p on p.id = h.assigned_to
    where h.organization_id = ${ctx.orgId} and ${resolved ? tx`h.status in ('RESOLVED','CANCELLED')` : tx`h.status in ('PENDING','ASSIGNED')`}
      and (${clinicalOnly} = false or h.requires_clinician)
    order by (h.priority = 'URGENT') desc, (h.priority = 'HIGH') desc, h.created_at ${resolved ? tx`desc` : tx`asc`} limit 100`);
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title={t("title")} description={clinicalOnly ? t("descriptionClinician") : t("description")} />
      <div className="mb-4 flex gap-2 text-xs">
        <Link href="?" aria-current={!resolved ? "page" : undefined} className={`rounded-full border px-3 py-1 ${!resolved ? "border-primary bg-accent-soft text-primary" : "border-border"}`}>{t("waiting")}</Link>
        <Link href="?show=resolved" aria-current={resolved ? "page" : undefined} className={`rounded-full border px-3 py-1 ${resolved ? "border-primary bg-accent-soft text-primary" : "border-border"}`}>{t("resolved")}</Link>
      </div>
      {rows.length === 0 ? <EmptyState icon={<Headset />} title={resolved ? t("emptyResolved") : t("emptyWaiting")} description={t("emptyDescription")} /> : (
        <div className="grid gap-3">{rows.map((h) => (
          <Card key={h.id} className={h.priority === "URGENT" ? "border-danger/50" : undefined}><CardContent className="flex flex-col gap-2 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2"><span className="font-semibold">{h.contact}</span><StatusBadge value={h.priority} /><Badge tone={h.requires_clinician ? "danger" : "neutral"}>{label("handoverReason", h.reason)}</Badge>{h.requires_clinician && <Badge tone="warning">{t("clinicianReview")}</Badge>}</div>
              <p dir="auto" className="mt-1 text-sm text-muted-foreground">{h.summary}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {label("channel", h.channel)} · {t("requestedBy", { who: label("requestedBy", h.requested_by) })} · {resolved ? t("resolvedAt", { time: formatDateTime(h.resolved_at, locale) }) : t("waitingFor", { time: relativeTime(h.created_at, locale) })} · {h.assignee ? t("assignedTo", { name: h.assignee }) : t("unassigned")}
              </p>
            </div>
            <div className="flex items-center gap-2"><StatusBadge value={h.status} />{can(ctx.role, "inbox:read") && <Link href={`/inbox/${h.conversation_id}`} className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted">{t("openConversation")}</Link>}</div>
          </CardContent></Card>
        ))}</div>
      )}
    </div>
  );
}
