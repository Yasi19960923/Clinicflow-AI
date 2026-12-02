import { requireAuth } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { can } from "@/lib/permissions";
import { formatPriceRange } from "@/lib/utils";
import { PageHeader } from "@/components/shared/page";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { ServiceDialog } from "@/components/settings/service-form";

export const metadata = { title: "Services" };

export default async function ServicesPage() {
  const ctx = await requireAuth();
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
      <PageHeader title="Services" description="Fictional demonstration catalog and prices (AED). Questions about individual suitability always go to a human consultation." synthetic actions={canManage ? <ServiceDialog branches={branches} providers={providers} /> : undefined} />
      <Card><Table>
        <THead><tr><TH>Service</TH><TH>Category</TH><TH className="hidden md:table-cell">Duration</TH><TH>Price</TH><TH>Status</TH><TH className="hidden lg:table-cell">Branches / providers</TH>{canManage && <TH><span className="sr-only">Edit</span></TH>}</tr></THead>
        <TBody>{d.services.map((s) => <TR key={s.id}>
          <TD><span className="font-medium">{s.name}</span>{s.name_ar && <span dir="rtl" className="block text-xs text-muted-foreground">{s.name_ar}</span>}{s.requires_consultation && <Badge tone="info" className="mt-1">Consultation required</Badge>}</TD>
          <TD className="text-xs">{s.category.replace("_", " ").toLowerCase()}</TD>
          <TD className="hidden md:table-cell">{s.duration_minutes} min <span className="text-xs text-muted-foreground">+{s.buffer_minutes} buffer</span></TD>
          <TD><span className="tabular-nums">{formatPriceRange(s.price_min_fils, s.price_max_fils)}</span><span className="block">{s.price_is_approved ? <Badge tone="success">Approved</Badge> : <Badge tone="warning">Not approved — AI won&apos;t quote</Badge>}</span></TD>
          <TD className="space-x-1">{s.is_published ? <Badge tone="success">Published</Badge> : <Badge>Draft</Badge>}{!s.is_active && <Badge tone="danger">Inactive</Badge>}</TD>
          <TD className="hidden text-xs text-muted-foreground lg:table-cell">{s.branch_ids.length} branches · {s.provider_ids.length} providers</TD>
          {canManage && <TD><ServiceDialog branches={branches} providers={providers} value={{ id: s.id, name: s.name, nameAr: s.name_ar, description: s.description, category: s.category, durationMinutes: s.duration_minutes, bufferMinutes: s.buffer_minutes, priceMinAed: s.price_min_fils == null ? null : s.price_min_fils / 100, priceMaxAed: s.price_max_fils == null ? null : s.price_max_fils / 100, priceApproved: s.price_is_approved, requiresConsultation: s.requires_consultation, isActive: s.is_active, isPublished: s.is_published, branchIds: s.branch_ids, providerIds: s.provider_ids }} /></TD>}
        </TR>)}</TBody>
      </Table></Card>
    </div>
  );
}
