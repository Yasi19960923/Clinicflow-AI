"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { enumLabeler, statusLabeler } from "@/lib/i18n/labels";
import { mutate } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import { Input, NativeSelect } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export type LeadCard = { id: string; reference: string; stage: string; source: string; score: number; contact_name: string; service_name: string | null; assigned_name: string | null; created_at: string; next_follow_up_at: string | null; phone_e164: string | null };
export const STAGES = ["NEW", "CONTACTED", "QUALIFIED", "APPOINTMENT_REQUESTED", "BOOKED", "ATTENDED", "CONVERTED", "LOST"] as const;

export function ScoreBadge({ score }: { score: number }) {
  const t = useTranslations("leads");
  const tone = score >= 70 ? "success" : score >= 40 ? "warning" : "neutral";
  return <Badge tone={tone} title={t("scoreTitle", { score, band: t(score >= 70 ? "bandHigh" : score >= 40 ? "bandMedium" : "bandLow") })}>{score}</Badge>;
}

export function LeadFilters({ team }: { team: Array<{ value: string; label: string }> }) {
  const t = useTranslations("leads");
  const stageLabel = statusLabeler(useTranslations("status"));
  const enumLabel = enumLabeler(useTranslations("enums"));
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [q, setQ] = React.useState(params.get("q") ?? "");
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(params.toString());
    if (v) n.set(k, v); else n.delete(k);
    n.delete("page");
    router.replace(`${pathname}?${n.toString()}`, { scroll: false });
  };
  React.useEffect(() => {
    const timer = setTimeout(() => { if ((params.get("q") ?? "") !== q) set("q", q); }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2" role="search">
      <Input aria-label={t("searchLabel")} placeholder={t("searchPlaceholder")} value={q} onChange={(e) => setQ(e.target.value)} className="h-8 w-full sm:w-72" />
      <NativeSelect aria-label={t("colStage")} className="h-8 w-40" value={params.get("stage") ?? ""} onChange={(e) => set("stage", e.target.value)}><option value="">{t("allStages")}</option>{STAGES.map((s) => <option key={s} value={s}>{stageLabel(s)}</option>)}</NativeSelect>
      <NativeSelect aria-label={t("colSource")} className="h-8 w-36" value={params.get("source") ?? ""} onChange={(e) => set("source", e.target.value)}><option value="">{t("allSources")}</option>{["WHATSAPP", "WEBSITE", "INSTAGRAM", "FACEBOOK", "EMAIL", "PHONE", "WALK_IN", "GOOGLE_ADS", "META_ADS", "REFERRAL", "MANUAL"].map((s) => <option key={s} value={s}>{enumLabel("source", s)}</option>)}</NativeSelect>
      <NativeSelect aria-label={t("engagement")} className="h-8 w-36" value={params.get("band") ?? ""} onChange={(e) => set("band", e.target.value)}><option value="">{t("anyEngagement")}</option><option value="HIGH">{t("engHigh")}</option><option value="MEDIUM">{t("engMedium")}</option><option value="LOW">{t("engLow")}</option></NativeSelect>
      <NativeSelect aria-label={t("assignee")} className="h-8 w-40" value={params.get("assigned") ?? ""} onChange={(e) => set("assigned", e.target.value)}><option value="">{t("anyone")}</option><option value="me">{t("assignedToMe")}</option><option value="unassigned">{t("unassigned")}</option>{team.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</NativeSelect>
      <NativeSelect aria-label={t("sort")} className="h-8 w-44" value={params.get("sort") ?? "created_desc"} onChange={(e) => set("sort", e.target.value)}><option value="created_desc">{t("sortNewest")}</option><option value="created_asc">{t("sortOldest")}</option><option value="score_desc">{t("sortScore")}</option><option value="last_interaction_desc">{t("sortInteraction")}</option><option value="follow_up_asc">{t("sortFollowUp")}</option></NativeSelect>
      <label className="flex items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" checked={params.get("archived") === "1"} onChange={(e) => set("archived", e.target.checked ? "1" : "")} />{t("archived")}</label>
    </div>
  );
}

export function KanbanBoard({ leads, canWrite }: { leads: LeadCard[]; canWrite: boolean }) {
  const t = useTranslations("leads");
  const label = statusLabeler(useTranslations("status"));
  const enumLabel = enumLabeler(useTranslations("enums"));
  const router = useRouter();
  const [items, setItems] = React.useState(leads);
  const [dragId, setDragId] = React.useState<string | null>(null);
  const [prevLeads, setPrevLeads] = React.useState(leads);
  if (prevLeads !== leads) {
    // Sync with fresh server data (render-phase update pattern; no effect needed).
    setPrevLeads(leads);
    setItems(leads);
  }

  const move = async (id: string, stage: string) => {
    const lead = items.find((l) => l.id === id);
    if (!lead || lead.stage === stage) return;
    let lostReason: string | null = null;
    if (stage === "LOST") {
      lostReason = window.prompt(t("lostPrompt"));
      if (!lostReason) return;
    }
    const prev = items;
    setItems((it) => it.map((l) => (l.id === id ? { ...l, stage } : l))); // optimistic; reverted on failure
    const r = await mutate(`/api/leads/${id}`, { stage, lostReason }, { method: "PATCH" });
    if (!r) { setItems(prev); return; }
    toast.success(t("movedToast", { name: lead.contact_name, stage: label(stage) }), { action: { label: t("undo"), onClick: async () => { await mutate(`/api/leads/${id}`, { stage: lead.stage }, { method: "PATCH" }); router.refresh(); } } });
    router.refresh();
  };

  return (
    <div className="flex gap-3 overflow-x-auto pb-4 scrollbar-thin" role="region" aria-label={t("pipeline")}>
      {STAGES.map((stage) => {
        const col = items.filter((l) => l.stage === stage);
        return (
          <section key={stage} aria-label={`${label(stage)} (${col.length})`}
            onDragOver={(e) => { if (canWrite) e.preventDefault(); }}
            onDrop={(e) => { e.preventDefault(); if (dragId) move(dragId, stage); setDragId(null); }}
            className="flex w-64 shrink-0 flex-col rounded-lg border border-border bg-muted/40">
            <header className="flex items-center justify-between px-3 py-2 text-xs font-semibold"><span>{label(stage)}</span><Badge>{col.length}</Badge></header>
            <ul className="flex min-h-24 flex-col gap-2 p-2">
              {col.map((l) => (
                <li key={l.id} draggable={canWrite} onDragStart={() => setDragId(l.id)} className={cn("rounded-md border border-border bg-card p-3 text-sm shadow-xs", canWrite && "cursor-grab active:cursor-grabbing")}>
                  <div className="flex items-start justify-between gap-2"><Link href={`/leads/${l.id}`} className="font-medium hover:text-primary">{l.contact_name}</Link><ScoreBadge score={l.score} /></div>
                  <p className="mt-1 truncate text-xs text-muted-foreground">{l.service_name ?? t("noServiceYet")} · {enumLabel("source", l.source)}</p>
                  <p className="mt-1 text-[11px] text-muted-foreground">{l.reference}{l.assigned_name ? ` · ${l.assigned_name}` : ""}</p>
                  {canWrite && (
                    <NativeSelect aria-label={t("moveLabel", { name: l.contact_name })} className="mt-2 h-7 text-xs" value={l.stage} onChange={(e) => move(l.id, e.target.value)}>
                      {STAGES.map((s) => <option key={s} value={s}>{label(s)}</option>)}
                    </NativeSelect>
                  )}
                </li>
              ))}
              {col.length === 0 && <li className="py-6 text-center text-xs text-muted-foreground">{t("noLeads")}</li>}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export function Pagination({ page, total, pageSize }: { page: number; total: number; pageSize: number }) {
  const t = useTranslations("leads");
  const params = useSearchParams();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const href = (p: number) => { const n = new URLSearchParams(params.toString()); n.set("page", String(p)); return `?${n.toString()}`; };
  return (
    <nav aria-label={t("pagination")} className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
      <span>{t("pageSummary", { total, page, pages })}</span>
      <span className="flex gap-2">
        <Button variant="outline" size="sm" asChild disabled={page <= 1}>{page > 1 ? <Link href={href(page - 1)}>{t("previous")}</Link> : <span aria-disabled>{t("previous")}</span>}</Button>
        <Button variant="outline" size="sm" asChild disabled={page >= pages}>{page < pages ? <Link href={href(page + 1)}>{t("next")}</Link> : <span aria-disabled>{t("next")}</span>}</Button>
      </span>
    </nav>
  );
}
