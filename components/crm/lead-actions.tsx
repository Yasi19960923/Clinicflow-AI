"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore } from "lucide-react";
import { mutate } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { STAGES } from "@/components/crm/leads-views";

type Opt = { value: string; label: string };
const label = (s: string) => s.replaceAll("_", " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

export function LeadControls({ leadId, stage, assignedTo, serviceId, branchId, nextFollowUpAt, archived, team, services, branches, tags, tagIds, canWrite }: {
  leadId: string; stage: string; assignedTo: string | null; serviceId: string | null; branchId: string | null; nextFollowUpAt: string | null; archived: boolean;
  team: Opt[]; services: Opt[]; branches: Opt[]; tags: Opt[]; tagIds: string[]; canWrite: boolean;
}) {
  const router = useRouter();
  const patch = async (body: Record<string, unknown>, success = "Lead updated") => {
    if (await mutate(`/api/leads/${leadId}`, body, { method: "PATCH", success })) router.refresh();
  };
  const dis = !canWrite;
  return (
    <div className="grid gap-3">
      <Field label="Pipeline stage" htmlFor="stage">
        <NativeSelect id="stage" value={stage} disabled={dis} onChange={(e) => {
          const v = e.target.value; let lostReason: string | null = null;
          if (v === "LOST") { lostReason = window.prompt("Lost reason (required)"); if (!lostReason) return; }
          patch({ stage: v, lostReason }, `Moved to ${label(v)}`);
        }}>{STAGES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</NativeSelect>
      </Field>
      <Field label="Assigned to" htmlFor="assignee"><NativeSelect id="assignee" value={assignedTo ?? ""} disabled={dis} onChange={(e) => patch({ assignedTo: e.target.value || null }, "Assignment updated")}><option value="">Unassigned</option>{team.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</NativeSelect></Field>
      <Field label="Service of interest" htmlFor="svc"><NativeSelect id="svc" value={serviceId ?? ""} disabled={dis} onChange={(e) => patch({ serviceId: e.target.value || null })}><option value="">—</option>{services.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</NativeSelect></Field>
      <Field label="Branch" htmlFor="br"><NativeSelect id="br" value={branchId ?? ""} disabled={dis} onChange={(e) => patch({ branchId: e.target.value || null })}><option value="">—</option>{branches.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</NativeSelect></Field>
      <Field label="Next follow-up" htmlFor="nfu"><Input id="nfu" type="datetime-local" disabled={dis} defaultValue={nextFollowUpAt ? new Date(new Date(nextFollowUpAt).getTime() + 4 * 3600_000).toISOString().slice(0, 16) : ""}
        onBlur={(e) => patch({ nextFollowUpAt: e.target.value ? new Date(`${e.target.value}:00+04:00`).toISOString() : null }, "Follow-up date saved")} /></Field>
      <fieldset className="grid gap-1.5"><legend className="mb-1 text-sm font-medium">Tags</legend>
        <div className="flex flex-wrap gap-2">{tags.map((t) => {
          const on = tagIds.includes(t.value);
          return <label key={t.value} className="flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs"><input type="checkbox" disabled={dis} checked={on} onChange={() => patch({ tagIds: on ? tagIds.filter((x) => x !== t.value) : [...tagIds, t.value] }, "Tags updated")} />{t.label}</label>;
        })}</div>
      </fieldset>
      {canWrite && <Button variant="outline" size="sm" onClick={() => { if (archived || window.confirm("Archive this lead? It will be hidden from the pipeline but kept for reporting.")) patch({ archived: !archived }, archived ? "Lead restored" : "Lead archived"); }}>{archived ? <><ArchiveRestore />Restore lead</> : <><Archive />Archive lead</>}</Button>}
    </div>
  );
}

export function ScoreOverride({ leadId, current }: { leadId: string; current: number | null }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline" size="sm">Manual override</Button></DialogTrigger>
      <DialogContent title="Override engagement score" description="Overrides are audited. Never base a score on medical conditions or protected characteristics.">
        <form className="grid gap-3" onSubmit={async (e) => {
          e.preventDefault(); const f = new FormData(e.currentTarget); const v = String(f.get("value") ?? "");
          if (await mutate(`/api/leads/${leadId}`, { scoreOverride: { value: v === "" ? null : Number(v), reason: f.get("reason") } }, { method: "PATCH", success: "Score override saved" })) { setOpen(false); router.refresh(); }
        }}>
          <Field label="Score (0–100, empty to clear)" htmlFor="value"><Input id="value" name="value" type="number" min={0} max={100} defaultValue={current ?? ""} /></Field>
          <Field label="Reason" htmlFor="reason"><Input id="reason" name="reason" required minLength={3} maxLength={200} /></Field>
          <div className="flex justify-end"><Button type="submit">Save override</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function NoteForm({ leadId }: { leadId: string }) {
  const router = useRouter();
  const [body, setBody] = React.useState("");
  const [pending, setPending] = React.useState(false);
  return (
    <form className="grid gap-2" onSubmit={async (e) => {
      e.preventDefault(); setPending(true);
      if (await mutate(`/api/leads/${leadId}/notes`, { body }, { success: "Note added" })) { setBody(""); router.refresh(); }
      setPending(false);
    }}>
      <label htmlFor="note" className="sr-only">Administrative note</label>
      <Textarea id="note" value={body} onChange={(e) => setBody(e.target.value)} placeholder="Administrative note (no medical details)…" rows={3} maxLength={4000} />
      <div className="flex justify-end"><Button size="sm" type="submit" disabled={!body.trim()} loading={pending}>Add note</Button></div>
    </form>
  );
}
