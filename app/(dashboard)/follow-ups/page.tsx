import Link from "next/link";
import { ListTodo } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { can } from "@/lib/permissions";
import { PageHeader, StatusBadge, formatDateTime, EmptyState } from "@/components/shared/page";
import { Card } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { FollowUpActions } from "@/components/crm/followup-actions";
import { RunDueJobsButton } from "@/components/ai/automation-client";

export const metadata = { title: "Follow-ups" };
const STATUSES = ["SCHEDULED", "PENDING_APPROVAL", "SENT", "COMPLETED", "SKIPPED", "CANCELLED", "FAILED"];

export default async function FollowUpsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const sp = await searchParams;
  const ctx = await requirePage("inbox:read");
  const status = STATUSES.includes(sp.status ?? "") ? sp.status! : null;
  const rows = await withUser(ctx.userId, (tx) => tx<Array<{ id: string; title: string; kind: string; status: string; due_at: Date; channel: string; template_key: string | null; sequence_step: number; skip_reason: string | null; contact: string; contact_id: string; lead_id: string | null; assignee: string | null }>>`
    select f.id, f.title, f.kind, f.status, f.due_at, f.channel, f.template_key, f.sequence_step, f.skip_reason, c.full_name as contact, c.id as contact_id, f.lead_id, p.full_name as assignee
    from follow_up_tasks f join contacts c on c.id = f.contact_id left join profiles p on p.id = f.assigned_to
    where f.organization_id = ${ctx.orgId} and (${status}::text is null and f.status in ('SCHEDULED','PENDING_APPROVAL','FAILED') or f.status = ${status})
    order by f.due_at limit 100`);
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Follow-up queue" description="Configurable sequence (default 24h → 72h → 7 days). Sends only with consent, stops on reply, booking, opt-out or human handling. No bulk broadcast." actions={can(ctx.role, "automations:retry") ? <RunDueJobsButton /> : undefined} />
      <div className="mb-4 flex flex-wrap gap-2 text-xs">
        <Link href="?" className={`rounded-full border px-3 py-1 ${!status ? "border-primary bg-accent-soft text-primary" : "border-border"}`}>Open</Link>
        {STATUSES.map((s) => <Link key={s} href={`?status=${s}`} className={`rounded-full border px-3 py-1 ${status === s ? "border-primary bg-accent-soft text-primary" : "border-border"}`}>{s.replaceAll("_", " ").toLowerCase()}</Link>)}
      </div>
      {rows.length === 0 ? <EmptyState icon={<ListTodo />} title="No follow-ups here" /> : (
        <Card><Table>
          <THead><tr><TH>Due</TH><TH>Contact</TH><TH>Task</TH><TH className="hidden md:table-cell">Channel / template</TH><TH className="hidden lg:table-cell">Assigned</TH><TH>Status</TH><TH><span className="sr-only">Actions</span></TH></tr></THead>
          <TBody>{rows.map((f) => <TR key={f.id}>
            <TD className="whitespace-nowrap text-xs">{formatDateTime(f.due_at)}</TD>
            <TD>{f.lead_id ? <Link href={`/leads/${f.lead_id}`} className="font-medium hover:text-primary">{f.contact}</Link> : <Link href={`/contacts/${f.contact_id}`} className="font-medium hover:text-primary">{f.contact}</Link>}</TD>
            <TD>{f.title}<div className="text-xs text-muted-foreground">{f.kind.replaceAll("_", " ").toLowerCase()} · step {f.sequence_step}{f.skip_reason ? ` · ${f.skip_reason}` : ""}</div></TD>
            <TD className="hidden text-xs md:table-cell">{f.channel.toLowerCase()} · {f.template_key ?? "—"}</TD>
            <TD className="hidden text-xs lg:table-cell">{f.assignee ?? "—"}</TD>
            <TD><StatusBadge value={f.status} /></TD>
            <TD>{can(ctx.role, "followups:manage") && <FollowUpActions id={f.id} status={f.status} />}</TD>
          </TR>)}</TBody>
        </Table></Card>
      )}
    </div>
  );
}
