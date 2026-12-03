import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { Contact } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { asUiLocale, enumLabeler } from "@/lib/i18n/labels";
import { PageHeader, EmptyState, relativeTime } from "@/components/shared/page";
import { Card } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Pagination } from "@/components/crm/leads-views";

export async function generateMetadata() {
  return { title: (await getTranslations("nav"))("contacts") };
}

export default async function ContactsPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const sp = await searchParams;
  const ctx = await requirePage("leads:read");
  const locale = asUiLocale(await getLocale());
  const t = await getTranslations("contacts");
  const label = enumLabeler(await getTranslations("enums"));
  const page = Math.max(1, Number(sp.page) || 1);
  const q = (sp.q ?? "").slice(0, 100);
  const s = q ? `%${q.replace(/[%_\\]/g, "\\$&")}%` : null;
  const { rows, total } = await withUser(ctx.userId, async (tx) => {
    const rows = await tx<Array<{ id: string; full_name: string; phone_e164: string | null; email: string | null; preferred_language: string; last_inbound_at: Date | null; created_at: Date; leads: number; appts: number }>>`
      select c.id, c.full_name, c.phone_e164, c.email, c.preferred_language, c.last_inbound_at, c.created_at,
        (select count(*)::int from leads l where l.contact_id = c.id) as leads, (select count(*)::int from appointments a where a.contact_id = c.id) as appts
      from contacts c where c.organization_id = ${ctx.orgId} and c.merged_into_id is null and c.archived_at is null
        and (${s}::text is null or c.full_name ilike ${s} or c.phone_e164 ilike ${s} or c.email ilike ${s})
      order by c.created_at desc limit 25 offset ${(page - 1) * 25}`;
    const [n] = await tx<{ n: number }[]>`select count(*)::int as n from contacts c where c.organization_id = ${ctx.orgId} and c.merged_into_id is null and c.archived_at is null and (${s}::text is null or c.full_name ilike ${s} or c.phone_e164 ilike ${s} or c.email ilike ${s})`;
    return { rows, total: n?.n ?? 0 };
  });
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title={t("title")} description={t("description")} />
      <form className="mb-4 flex gap-2" role="search"><Input name="q" defaultValue={q} aria-label={t("searchLabel")} placeholder={t("searchPlaceholder")} className="h-8 max-w-sm" /><Button size="sm" variant="outline" type="submit">{t("search")}</Button></form>
      {rows.length === 0 ? <EmptyState icon={<Contact />} title={t("empty")} /> : (
        <Card><Table>
          <THead><tr><TH>{t("name")}</TH><TH>{t("phone")}</TH><TH className="hidden md:table-cell">{t("email")}</TH><TH className="hidden sm:table-cell">{t("language")}</TH><TH>{t("leads")}</TH><TH className="hidden sm:table-cell">{t("appointments")}</TH><TH className="hidden md:table-cell">{t("lastInbound")}</TH></tr></THead>
          <TBody>{rows.map((c) => <TR key={c.id}>
            <TD><Link href={`/contacts/${c.id}`} className="font-medium hover:text-primary">{c.full_name}</Link></TD>
            <TD className="tabular-nums"><span dir="ltr">{c.phone_e164 ?? "—"}</span></TD><TD className="hidden md:table-cell"><span dir="ltr">{c.email ?? "—"}</span></TD><TD className="hidden sm:table-cell">{label("language", c.preferred_language)}</TD>
            <TD>{c.leads}</TD><TD className="hidden sm:table-cell">{c.appts}</TD><TD className="hidden text-xs text-muted-foreground md:table-cell">{relativeTime(c.last_inbound_at, locale)}</TD>
          </TR>)}</TBody>
        </Table></Card>
      )}
      <Pagination page={page} total={total} pageSize={25} />
    </div>
  );
}
