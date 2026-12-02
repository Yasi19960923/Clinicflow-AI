import Link from "next/link";
import { Users } from "lucide-react";
import { requireAuth } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { can } from "@/lib/permissions";
import { listLeads, leadListQuery, teamMembers } from "@/features/leads/queries";
import { PageHeader, EmptyState, StatusBadge, formatDateTime, relativeTime } from "@/components/shared/page";
import { Card } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { NewLeadDialog, ImportDialog, ExportButton } from "@/components/crm/lead-dialogs";
import { KanbanBoard, LeadFilters, Pagination, ScoreBadge } from "@/components/crm/leads-views";
import { cn } from "@/lib/utils";

export const metadata = { title: "Leads" };

export default async function LeadsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const ctx = await requireAuth("leads:read");
  const view = sp.view === "pipeline" ? "pipeline" : "table";
  const parsed = leadListQuery.safeParse(sp);
  const q = parsed.success ? parsed.data : leadListQuery.parse({});
  const data = await withUser(ctx.userId, async (tx) => {
    const list = await listLeads(tx, ctx.orgId, ctx.userId, view === "pipeline" ? { ...q, page: 1, pageSize: 200 } : q);
    const [services, branches, team] = await Promise.all([
      tx<{ id: string; name: string }[]>`select id, name from services where organization_id = ${ctx.orgId} and is_active order by name`,
      tx<{ id: string; name: string }[]>`select id, name from branches where organization_id = ${ctx.orgId} order by name`,
      teamMembers(tx, ctx.orgId),
    ]);
    return { list, services, branches, team };
  });
  const canWrite = can(ctx.role, "leads:write");
  const tabHref = (v: string) => { const n = new URLSearchParams(sp); n.set("view", v); n.delete("page"); return `?${n.toString()}`; };
  const team = data.team.map((t) => ({ value: t.user_id, label: t.full_name }));
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Leads" description="Administrative lead pipeline. Scores are explainable engagement heuristics, not medical priority." actions={<>
        {can(ctx.role, "leads:export") && <ExportButton />}
        {can(ctx.role, "leads:import") && <ImportDialog />}
        {canWrite && <NewLeadDialog services={data.services.map((s) => ({ value: s.id, label: s.name }))} branches={data.branches.map((s) => ({ value: s.id, label: s.name }))} team={team} />}
      </>} />
      <div className="mb-3 inline-flex rounded-lg bg-muted p-1 text-xs" role="tablist" aria-label="View">
        {(["table", "pipeline"] as const).map((v) => <Link key={v} role="tab" aria-selected={view === v} href={tabHref(v)} className={cn("rounded-md px-3 py-1.5 font-medium", view === v ? "bg-card shadow-xs" : "text-muted-foreground")}>{v === "table" ? "Table" : "Pipeline"}</Link>)}
      </div>
      <LeadFilters team={team} />
      {view === "pipeline" ? (
        <KanbanBoard canWrite={canWrite} leads={data.list.rows.map((r) => ({ ...r, score: r.score_override ?? r.score, created_at: r.created_at.toISOString(), next_follow_up_at: r.next_follow_up_at?.toISOString() ?? null }))} />
      ) : data.list.rows.length === 0 ? (
        <EmptyState icon={<Users />} title="No leads match these filters" description="Adjust the filters, or create a lead manually." />
      ) : (
        <Card>
          <Table>
            <THead><tr><TH>Contact</TH><TH>Stage</TH><TH>Score</TH><TH className="hidden md:table-cell">Service</TH><TH className="hidden lg:table-cell">Source</TH><TH className="hidden lg:table-cell">Assigned</TH><TH className="hidden md:table-cell">Next follow-up</TH><TH>Created</TH></tr></THead>
            <TBody>
              {data.list.rows.map((l) => (
                <TR key={l.id}>
                  <TD><Link href={`/leads/${l.id}`} className="font-medium hover:text-primary">{l.contact_name}</Link><div className="text-xs text-muted-foreground">{l.reference} · {l.phone_e164 ?? l.email ?? "—"}</div></TD>
                  <TD><StatusBadge value={l.stage} /></TD>
                  <TD><ScoreBadge score={l.score_override ?? l.score} />{l.score_override != null && <span className="ms-1 text-[10px] text-muted-foreground">override</span>}</TD>
                  <TD className="hidden max-w-48 truncate md:table-cell">{l.service_name ?? "—"}</TD>
                  <TD className="hidden lg:table-cell">{l.source.replace("_", " ").toLowerCase()}</TD>
                  <TD className="hidden lg:table-cell">{l.assigned_name ?? <span className="text-muted-foreground">Unassigned</span>}</TD>
                  <TD className="hidden md:table-cell">{l.next_follow_up_at ? formatDateTime(l.next_follow_up_at) : "—"}</TD>
                  <TD className="text-xs text-muted-foreground">{relativeTime(l.created_at)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
      {view === "table" && <Pagination page={data.list.page} total={data.list.total} pageSize={data.list.pageSize} />}
    </div>
  );
}
