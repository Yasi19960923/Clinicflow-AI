import { getLocale, getTranslations } from "next-intl/server";
import { requirePage } from "@/lib/auth/context";
import { asUiLocale, enumLabeler } from "@/lib/i18n/labels";
import { withUser } from "@/lib/db";
import { can } from "@/lib/permissions";
import { formatPriceRange } from "@/lib/utils";
import { PageHeader } from "@/components/shared/page";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { ServiceDialog } from "@/components/settings/service-form";

export async function generateMetadata() {
  return { title: (await getTranslations("nav"))("services") };
}

export default async function ServicesPage() {
  const ctx = await requirePage();
  const locale = asUiLocale(await getLocale());
  const t = await getTranslations("services");
  const label = enumLabeler(await getTranslations("enums"));
  const d = await withUser(ctx.userId, async (tx) => ({
    services: await tx<Array<{ id: string; name: string; name_ar: string | null; description: string; category: string; duration_minutes: number; buffer_minutes: number; price_min_fils: number | null; price_max_fils: number | null; price_is_approved: boolean; requires_consultation: boolean; is_active: boolean; is_published: boolean; branch_ids: string[]; provider_ids: string[] }>>`
      select s.*, coalesce((select array_agg(branch_id) from service_branches sb where sb.service_id = s.id), '{}') as branch_ids,
        coalesce((select array_agg(provider_id) from provider_services ps where ps.service_id = s.id), '{}') as provider_ids
      from services s where s.organization_id = ${ctx.orgId} order by s.category, s.name`,
    branches: await tx<{ id: string; name: string }[]>`select id, name from branches where organization_id = ${ctx.orgId} order by name`,
    providers: await tx<{ id: string; display_name: string }[]>`select id, display_name from providers where organization_id = ${ctx.orgId} order by display_name`,
  }));
  const canManage = can(ctx.role, "services:manage");
  const branches = d.branches.map((b) => ({ value: b.id, label: b.name }));
  const providers = d.providers.map((p) => ({ value: p.id, label: p.display_name }));
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title={t("title")} description={t("description")} synthetic actions={canManage ? <ServiceDialog branches={branches} providers={providers} /> : undefined} />
      <Card><Table>
        <THead><tr><TH>{t("service")}</TH><TH>{t("category")}</TH><TH className="hidden md:table-cell">{t("duration")}</TH><TH>{t("price")}</TH><TH>{t("status")}</TH><TH className="hidden lg:table-cell">{t("branchesProviders")}</TH>{canManage && <TH><span className="sr-only">{t("edit")}</span></TH>}</tr></THead>
        <TBody>{d.services.map((s) => <TR key={s.id}>
          <TD><span className="font-medium" dir="auto">{locale === "ar" && s.name_ar ? s.name_ar : s.name}</span>{s.name_ar && <span dir="auto" className="block text-xs text-muted-foreground">{locale === "ar" ? s.name : s.name_ar}</span>}{s.requires_consultation && <Badge tone="info" className="mt-1">{t("consultationRequired")}</Badge>}</TD>
          <TD className="text-xs">{label("category", s.category)}</TD>
          <TD className="hidden md:table-cell">{t("minutes", { n: s.duration_minutes })} <span className="text-xs text-muted-foreground">{t("buffer", { n: s.buffer_minutes })}</span></TD>
          <TD><span className="tabular-nums">{formatPriceRange(s.price_min_fils, s.price_max_fils, locale)}</span><span className="block">{s.price_is_approved ? <Badge tone="success">{t("approved")}</Badge> : <Badge tone="warning">{t("notApproved")}</Badge>}</span></TD>
          <TD className="space-x-1">{s.is_published ? <Badge tone="success">{t("published")}</Badge> : <Badge>{t("draft")}</Badge>}{!s.is_active && <Badge tone="danger">{t("inactive")}</Badge>}</TD>
          <TD className="hidden text-xs text-muted-foreground lg:table-cell">{t("counts", { branches: s.branch_ids.length, providers: s.provider_ids.length })}</TD>
          {canManage && <TD><ServiceDialog branches={branches} providers={providers} value={{ id: s.id, name: s.name, nameAr: s.name_ar, description: s.description, category: s.category, durationMinutes: s.duration_minutes, bufferMinutes: s.buffer_minutes, priceMinAed: s.price_min_fils == null ? null : s.price_min_fils / 100, priceMaxAed: s.price_max_fils == null ? null : s.price_max_fils / 100, priceApproved: s.price_is_approved, requiresConsultation: s.requires_consultation, isActive: s.is_active, isPublished: s.is_published, branchIds: s.branch_ids, providerIds: s.provider_ids }} /></TD>}
        </TR>)}</TBody>
      </Table></Card>
    </div>
  );
}
