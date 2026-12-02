"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore } from "lucide-react";
import { useTranslations } from "next-intl";
import { statusLabeler } from "@/lib/i18n/labels";
import { mutate } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { STAGES } from "@/components/crm/leads-views";

type Opt = { value: string; label: string };

export function LeadControls({ leadId, stage, assignedTo, serviceId, branchId, nextFollowUpAt, archived, team, services, branches, tags, tagIds, canWrite }: {
  leadId: string; stage: string; assignedTo: string | null; serviceId: string | null; branchId: string | null; nextFollowUpAt: string | null; archived: boolean;
  team: Opt[]; services: Opt[]; branches: Opt[]; tags: Opt[]; tagIds: string[]; canWrite: boolean;
}) {
  const t = useTranslations("leads");
  const label = statusLabeler(useTranslations("status"));
  const router = useRouter();
  const patch = async (body: Record<string, unknown>, success = t("updatedToast")) => {
    if (await mutate(`/api/leads/${leadId}`, body, { method: "PATCH", success })) router.refresh();
  };
  const dis = !canWrite;
  return (
    <div className="grid gap-3">
      <Field label={t("pipelineStage")} htmlFor="stage">
        <NativeSelect id="stage" value={stage} disabled={dis} onChange={(e) => {
          const v = e.target.value; let lostReason: string | null = null;
          if (v === "LOST") { lostReason = window.prompt(t("lostPrompt")); if (!lostReason) return; }
          patch({ stage: v, lostReason }, t("movedToStage", { stage: label(v) }));
        }}>{STAGES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</NativeSelect>
      </Field>
      <Field label={t("assignedTo")} htmlFor="assignee"><NativeSelect id="assignee" value={assignedTo ?? ""} disabled={dis} onChange={(e) => patch({ assignedTo: e.target.value || null }, t("assignmentUpdated"))}><option value="">{t("unassigned")}</option>{team.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</NativeSelect></Field>
      <Field label={t("serviceOfInterest")} htmlFor="svc"><NativeSelect id="svc" value={serviceId ?? ""} disabled={dis} onChange={(e) => patch({ serviceId: e.target.value || null })}><option value="">—</option>{services.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</NativeSelect></Field>
      <Field label={t("branch")} htmlFor="br"><NativeSelect id="br" value={branchId ?? ""} disabled={dis} onChange={(e) => patch({ branchId: e.target.value || null })}><option value="">—</option>{branches.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</NativeSelect></Field>
      <Field label={t("colFollowUp")} htmlFor="nfu"><Input id="nfu" type="datetime-local" disabled={dis} defaultValue={nextFollowUpAt ? new Date(new Date(nextFollowUpAt).getTime() + 4 * 3600_000).toISOString().slice(0, 16) : ""}
        onBlur={(e) => patch({ nextFollowUpAt: e.target.value ? new Date(`${e.target.value}:00+04:00`).toISOString() : null }, t("followUpSaved"))} /></Field>
      <fieldset className="grid gap-1.5"><legend className="mb-1 text-sm font-medium">{t("tags")}</legend>
        <div className="flex flex-wrap gap-2">{tags.map((tag) => {
          const on = tagIds.includes(tag.value);
          return <label key={tag.value} className="flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs"><input type="checkbox" disabled={dis} checked={on} onChange={() => patch({ tagIds: on ? tagIds.filter((x) => x !== tag.value) : [...tagIds, tag.value] }, t("tagsUpdated"))} />{tag.label}</label>;
        })}</div>
      </fieldset>
      {canWrite && <Button variant="outline" size="sm" onClick={() => { if (archived || window.confirm(t("archiveConfirm"))) patch({ archived: !archived }, archived ? t("restoredToast") : t("archivedToast")); }}>{archived ? <><ArchiveRestore />{t("restore")}</> : <><Archive />{t("archive")}</>}</Button>}
    </div>
  );
}

export function ScoreOverride({ leadId, current }: { leadId: string; current: number | null }) {
  const t = useTranslations("leads");
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline" size="sm">{t("overrideButton")}</Button></DialogTrigger>
      <DialogContent title={t("overrideTitle")} description={t("overrideDescription")}>
        <form className="grid gap-3" onSubmit={async (e) => {
          e.preventDefault(); const f = new FormData(e.currentTarget); const v = String(f.get("value") ?? "");
          if (await mutate(`/api/leads/${leadId}`, { scoreOverride: { value: v === "" ? null : Number(v), reason: f.get("reason") } }, { method: "PATCH", success: t("overrideSaved") })) { setOpen(false); router.refresh(); }
        }}>
          <Field label={t("overrideScore")} htmlFor="value"><Input id="value" name="value" type="number" min={0} max={100} defaultValue={current ?? ""} /></Field>
          <Field label={t("overrideReason")} htmlFor="reason"><Input id="reason" name="reason" required minLength={3} maxLength={200} /></Field>
          <div className="flex justify-end"><Button type="submit">{t("overrideSave")}</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function NoteForm({ leadId }: { leadId: string }) {
  const t = useTranslations("leads");
  const router = useRouter();
  const [body, setBody] = React.useState("");
  const [pending, setPending] = React.useState(false);
  return (
    <form className="grid gap-2" onSubmit={async (e) => {
      e.preventDefault(); setPending(true);
      if (await mutate(`/api/leads/${leadId}/notes`, { body }, { success: t("noteAdded") })) { setBody(""); router.refresh(); }
      setPending(false);
    }}>
      <label htmlFor="note" className="sr-only">{t("noteLabel")}</label>
      <Textarea id="note" value={body} onChange={(e) => setBody(e.target.value)} dir="auto" placeholder={t("notePlaceholder")} rows={3} maxLength={4000} />
      <div className="flex justify-end"><Button size="sm" type="submit" disabled={!body.trim()} loading={pending}>{t("addNote")}</Button></div>
    </form>
  );
}
