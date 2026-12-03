import { BookOpen } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { asUiLocale, enumLabeler, statusLabeler } from "@/lib/i18n/labels";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { can } from "@/lib/permissions";
import { PageHeader, StatusBadge, formatDateTime, EmptyState } from "@/components/shared/page";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { DocEditor, DocWorkflow, RetrievalTester } from "@/components/knowledge/kb-client";

export async function generateMetadata() {
  return { title: (await getTranslations("nav"))("knowledgeBase") };
}

export default async function KnowledgeBasePage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  const sp = await searchParams;
  const ctx = await requirePage();
  const locale = asUiLocale(await getLocale());
  const t = await getTranslations("knowledge");
  const label = enumLabeler(await getTranslations("enums"));
  const statusLabel = statusLabeler(await getTranslations("status"));
  const s = sp.q ? `%${sp.q.slice(0, 80).replace(/[%_\\]/g, "\\$&")}%` : null;
  const status = ["DRAFT", "IN_REVIEW", "PUBLISHED", "ARCHIVED"].includes(sp.status ?? "") ? sp.status! : null;
  const docs = await withUser(ctx.userId, (tx) => tx<Array<{ id: string; title: string; category: string; language: string; status: string; current_version: number; body: string; updated_at: Date; usage_count: number; index_status: string; chunks: number; versions: Array<{ version: number; status: string; created_at: string }> }>>`
    select d.id, d.title, d.category, d.language, d.status, d.current_version, d.body, d.updated_at, d.usage_count, d.index_status,
      (select count(*)::int from knowledge_chunks c where c.document_id = d.id and c.is_active) as chunks,
      coalesce((select json_agg(json_build_object('version', v.version, 'status', v.status, 'created_at', v.created_at) order by v.version desc) from knowledge_document_versions v where v.document_id = d.id), '[]') as versions
    from knowledge_documents d where d.organization_id = ${ctx.orgId} and (${s}::text is null or d.title ilike ${s} or d.body ilike ${s}) and (${status}::text is null or d.status = ${status})
    order by d.status = 'PUBLISHED' desc, d.updated_at desc`);
  const canWrite = can(ctx.role, "knowledge:write");
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title={t("title")} description={t("description")} actions={canWrite ? <DocEditor /> : undefined} />
      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <div className="grid content-start gap-3">
          <form className="flex flex-wrap gap-2" role="search">
            <input name="q" defaultValue={sp.q} aria-label={t("searchLabel")} placeholder={t("searchPlaceholder")} className="h-8 flex-1 rounded-md border border-input bg-card px-3 text-sm" />
            <select name="status" defaultValue={status ?? ""} aria-label={t("status")} className="h-8 rounded-md border border-input bg-card px-2 text-sm"><option value="">{t("allStatuses")}</option>{["DRAFT", "IN_REVIEW", "PUBLISHED", "ARCHIVED"].map((v) => <option key={v} value={v}>{statusLabel(v)}</option>)}</select>
            <button type="submit" className="h-8 rounded-md border border-border px-3 text-sm">{t("filter")}</button>
          </form>
          {docs.length === 0 && <EmptyState icon={<BookOpen />} title={t("empty")} />}
          {docs.map((d) => (
            <Card key={d.id}>
              <CardContent className="pt-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 dir="auto" className="font-semibold">{d.title}</h2>
                    <p className="text-xs text-muted-foreground">{label("kbCategory", d.category)} · {label("language", d.language)} · v{d.current_version} · {t("updatedAt", { date: formatDateTime(d.updated_at, locale) })}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1"><StatusBadge value={d.status} />{d.status === "PUBLISHED" && <Badge tone={d.index_status === "INDEXED" ? "success" : "warning"}>{t("indexBadge", { status: statusLabel(d.index_status), n: d.chunks })}</Badge>}<Badge>{t("used", { n: d.usage_count })}</Badge></div>
                </div>
                <details className="mt-2"><summary className="cursor-pointer text-xs text-primary">{t("previewVersions")}</summary>
                  <pre dir="auto" className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 font-sans text-xs">{d.body}</pre>
                  <ul className="mt-2 text-xs text-muted-foreground">{d.versions.map((v) => <li key={v.version}>v{v.version} — {statusLabel(v.status)} — {formatDateTime(v.created_at, locale)}</li>)}</ul>
                </details>
                {canWrite && <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3"><DocWorkflow id={d.id} status={d.status} canPublish={can(ctx.role, "knowledge:publish")} />{d.status !== "ARCHIVED" && <DocEditor doc={{ id: d.id, title: d.title, body: d.body, category: d.category, language: d.language }} />}</div>}
              </CardContent>
            </Card>
          ))}
        </div>
        <Card className="h-fit lg:sticky lg:top-20"><CardHeader><CardTitle>{t("testRetrieval")}</CardTitle><p className="text-xs text-muted-foreground">{t("testRetrievalDescription")}</p></CardHeader><CardContent><RetrievalTester /></CardContent></Card>
      </div>
    </div>
  );
}
