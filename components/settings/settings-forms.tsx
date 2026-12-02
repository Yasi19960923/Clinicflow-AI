"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { api, mutate, type ApiError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/misc";

const nums = (s: string) => s.split(",").map((x) => Number(x.trim())).filter((n) => Number.isFinite(n) && n > 0);

export function OrgSettingsForm({ initial, canEdit }: { initial: { name: string; defaultLocale: string; booking: { minNoticeMinutes: number; maxHorizonDays: number; slotIntervalMinutes: number }; followUp: { delaysHours: number[]; maxSteps: number }; reminders: { offsetsHours: number[] } }; canEdit: boolean }) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  return (
    <form className="grid gap-4" onSubmit={async (e) => {
      e.preventDefault(); const f = new FormData(e.currentTarget); setPending(true);
      try {
        await api("/api/settings/organization", { method: "PATCH", body: {
          name: f.get("name"), defaultLocale: f.get("locale"),
          booking: { minNoticeMinutes: Number(f.get("notice")), maxHorizonDays: Number(f.get("horizon")), slotIntervalMinutes: Number(f.get("interval")) },
          followUp: { delaysHours: nums(String(f.get("delays"))), maxSteps: Number(f.get("steps")) },
          reminders: { offsetsHours: nums(String(f.get("reminders"))) },
        } });
        toast.success("Settings saved"); router.refresh();
      } catch (ex) { toast.error((ex as ApiError).message); } finally { setPending(false); }
    }}>
      <fieldset disabled={!canEdit} className="grid gap-3 sm:grid-cols-2">
        <Field label="Organization name" htmlFor="name"><Input id="name" name="name" defaultValue={initial.name} required /></Field>
        <Field label="Default language" htmlFor="locale"><NativeSelect id="locale" name="locale" defaultValue={initial.defaultLocale}><option value="en">English</option><option value="ar">Arabic</option></NativeSelect></Field>
        <Field label="Minimum booking notice (minutes)" htmlFor="notice"><Input id="notice" name="notice" type="number" min={0} defaultValue={initial.booking.minNoticeMinutes} /></Field>
        <Field label="Maximum booking horizon (days)" htmlFor="horizon"><Input id="horizon" name="horizon" type="number" min={1} max={365} defaultValue={initial.booking.maxHorizonDays} /></Field>
        <Field label="Slot interval (minutes)" htmlFor="interval"><NativeSelect id="interval" name="interval" defaultValue={String(initial.booking.slotIntervalMinutes)}>{[5, 10, 15, 20, 30, 60].map((n) => <option key={n} value={n}>{n}</option>)}</NativeSelect></Field>
        <Field label="Reminder offsets (hours before)" htmlFor="reminders" hint="Comma-separated, e.g. 24, 2"><Input id="reminders" name="reminders" defaultValue={initial.reminders.offsetsHours.join(", ")} /></Field>
        <Field label="Follow-up delays (hours)" htmlFor="delays" hint="Demonstration defaults: 24, 72, 168"><Input id="delays" name="delays" defaultValue={initial.followUp.delaysHours.join(", ")} /></Field>
        <Field label="Maximum follow-up steps" htmlFor="steps"><Input id="steps" name="steps" type="number" min={1} max={5} defaultValue={initial.followUp.maxSteps} /></Field>
      </fieldset>
      {canEdit && <div><Button type="submit" loading={pending}>Save settings</Button></div>}
    </form>
  );
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export function BranchHoursForm({ branchId, hours, canEdit }: { branchId: string; hours: Array<{ weekday: number; opens: string | null; closes: string | null; closed: boolean }>; canEdit: boolean }) {
  const router = useRouter();
  const [h, setH] = React.useState(DAYS.map((_, i) => hours.find((x) => x.weekday === i) ?? { weekday: i, opens: "09:00", closes: "18:00", closed: true }));
  return (
    <div className="grid gap-2">
      {h.map((d, i) => (
        <div key={i} className="grid grid-cols-[6rem_1fr_1fr_auto] items-center gap-2 text-sm">
          <span>{DAYS[i]}</span>
          <Input aria-label={`${DAYS[i]} opens`} type="time" className="h-8" disabled={!canEdit || d.closed} value={d.opens ?? ""} onChange={(e) => setH((x) => x.map((y, j) => j === i ? { ...y, opens: e.target.value } : y))} />
          <Input aria-label={`${DAYS[i]} closes`} type="time" className="h-8" disabled={!canEdit || d.closed} value={d.closes ?? ""} onChange={(e) => setH((x) => x.map((y, j) => j === i ? { ...y, closes: e.target.value } : y))} />
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" disabled={!canEdit} checked={d.closed} onChange={(e) => setH((x) => x.map((y, j) => j === i ? { ...y, closed: e.target.checked, opens: y.opens ?? "09:00", closes: y.closes ?? "18:00" } : y))} />Closed</label>
        </div>
      ))}
      {canEdit && <div><Button size="sm" onClick={async () => { if (await mutate(`/api/settings/branches/${branchId}/hours`, { hours: h.map((d) => ({ ...d, opens: d.opens?.slice(0, 5) ?? null, closes: d.closes?.slice(0, 5) ?? null })) }, { method: "PUT", success: "Hours saved" })) router.refresh(); }}>Save hours</Button></div>}
    </div>
  );
}

export function InviteForm() {
  const router = useRouter();
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => { e.preventDefault(); const f = new FormData(e.currentTarget); if (await mutate("/api/settings/invitations", { email: f.get("email"), role: f.get("role") }, { success: "Invitation sent (see Email outbox in demo mode)" })) { (e.target as HTMLFormElement).reset(); router.refresh(); } }}>
      <Field label="Email" htmlFor="invemail"><Input id="invemail" name="email" type="email" required className="w-64" /></Field>
      <Field label="Role" htmlFor="invrole"><NativeSelect id="invrole" name="role" defaultValue="RECEPTIONIST">{["ADMIN", "MANAGER", "RECEPTIONIST", "AGENT", "CLINICIAN", "MARKETER", "VIEWER"].map((r) => <option key={r} value={r}>{r.toLowerCase()}</option>)}</NativeSelect></Field>
      <Button type="submit">Send invitation</Button>
    </form>
  );
}

export function MemberControls({ userId, role, status, canEdit }: { userId: string; role: string; status: string; canEdit: boolean }) {
  const router = useRouter();
  if (!canEdit || role === "OWNER") return <Badge>{role.toLowerCase()}</Badge>;
  const patch = async (b: Record<string, string>, s: string) => { if (await mutate(`/api/settings/members/${userId}`, b, { method: "PATCH", success: s })) router.refresh(); };
  return (
    <div className="flex items-center gap-2">
      <NativeSelect aria-label="Role" className="h-7 w-36 text-xs" value={role} onChange={(e) => patch({ role: e.target.value }, "Role updated")}>{["ADMIN", "MANAGER", "RECEPTIONIST", "AGENT", "CLINICIAN", "MARKETER", "VIEWER"].map((r) => <option key={r} value={r}>{r.toLowerCase()}</option>)}</NativeSelect>
      <Button size="sm" variant="ghost" onClick={() => patch({ status: status === "ACTIVE" ? "SUSPENDED" : "ACTIVE" }, status === "ACTIVE" ? "Member suspended" : "Member reactivated")}>{status === "ACTIVE" ? "Suspend" : "Reactivate"}</Button>
    </div>
  );
}

export function TemplateEditor({ t, canEdit }: { t: { id: string; key: string; language: string; body: string; provider_template_name: string | null; provider_approved: boolean; is_active: boolean }; canEdit: boolean }) {
  const router = useRouter();
  const [body, setBody] = React.useState(t.body);
  const [name, setName] = React.useState(t.provider_template_name ?? "");
  const [approved, setApproved] = React.useState(t.provider_approved);
  const [active, setActive] = React.useState(t.is_active);
  return (
    <div className="grid gap-2 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-medium">{t.key.replaceAll("_", " ")} <Badge>{t.language}</Badge></span>{t.provider_approved ? <Badge tone="success">Marked Meta-approved: {t.provider_template_name}</Badge> : <Badge tone="warning">Example template — not Meta-approved</Badge>}</div>
      <Textarea aria-label={`${t.key} body`} dir="auto" rows={2} value={body} disabled={!canEdit} onChange={(e) => setBody(e.target.value)} />
      {canEdit && <div className="flex flex-wrap items-center gap-3 text-xs">
        <Input aria-label="Meta template name" className="h-7 w-56" placeholder="Approved Meta template name" value={name} onChange={(e) => setName(e.target.value)} />
        <label className="flex items-center gap-1"><input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} />Approved in Meta Business Manager</label>
        <label className="flex items-center gap-1"><Switch checked={active} onCheckedChange={setActive} aria-label="Active" />Active</label>
        <Button size="sm" variant="outline" onClick={async () => { if (await mutate(`/api/settings/templates/${t.id}`, { body, providerTemplateName: name || null, providerApproved: approved, isActive: active }, { method: "PATCH", success: "Template saved" })) router.refresh(); }}>Save</Button>
      </div>}
    </div>
  );
}

export function IntegrationCard({ provider, status, mode, hint, externalAccountId, lastChecked, verified, canManage, description }: { provider: string; status: string; mode: string; hint: string | null; externalAccountId: string | null; lastChecked: string | null; verified: boolean; canManage: boolean; description: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [result, setResult] = React.useState<string | null>(null);
  return (
    <div className="grid gap-2 rounded-lg border border-border p-4">
      <div className="flex items-center justify-between gap-2"><span className="font-medium">{provider.replace("_", " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}</span><span className="flex gap-1"><Badge tone={status === "CONNECTED" ? "success" : status === "DEMO_MODE" ? "info" : status === "ERROR" ? "danger" : status === "DEGRADED" ? "warning" : "neutral"}>{status.replace("_", " ").toLowerCase()}</Badge><Badge>{mode.toLowerCase()}</Badge></span></div>
      <p className="text-xs text-muted-foreground">{description}</p>
      <p className="text-xs text-muted-foreground">Saved configuration: {externalAccountId ? `account ${externalAccountId}` : "none"}{hint ? ` · secret ${hint}` : ""} · {verified ? "connectivity verified" : "connectivity not verified"}{lastChecked ? ` · checked ${new Date(lastChecked).toLocaleString("en-AE", { timeZone: "Asia/Dubai" })}` : ""}</p>
      {result && <p className="rounded-md bg-muted p-2 text-xs">{result}</p>}
      {canManage && <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={async () => { try { const r = await api<{ status: string; detail: string; verified: boolean }>(`/api/settings/integrations/${provider}`, { method: "POST", body: {} }); setResult(`${r.status}: ${r.detail}${r.verified ? "" : " (not verified)"}`); router.refresh(); } catch (e) { toast.error((e as ApiError).message); } }}>Check connection</Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen((o) => !o)}>{open ? "Close" : "Configure"}</Button>
      </div>}
      {open && (
        <form className="grid gap-2" onSubmit={async (e) => { e.preventDefault(); const f = new FormData(e.currentTarget);
          const body: Record<string, string> = {}; for (const k of ["externalAccountId", "webhookUrl", "inboundAddress", "secret"]) { const v = String(f.get(k) ?? ""); if (v) body[k] = v; }
          if (await mutate(`/api/settings/integrations/${provider}`, body, { method: "PUT", success: "Saved (not yet verified)" })) { setOpen(false); router.refresh(); } }}>
          <Field label="Provider account / phone number ID" htmlFor={`${provider}-acc`}><Input id={`${provider}-acc`} name="externalAccountId" defaultValue={externalAccountId ?? ""} /></Field>
          {provider === "EXTERNAL_CRM" && <Field label="Webhook URL (https, public host only)" htmlFor={`${provider}-url`}><Input id={`${provider}-url`} name="webhookUrl" type="url" /></Field>}
          {provider === "EMAIL" && <Field label="Inbound address" htmlFor={`${provider}-in`}><Input id={`${provider}-in`} name="inboundAddress" type="email" /></Field>}
          <Field label="Secret / token (write-only)" htmlFor={`${provider}-sec`} hint="Encrypted with AES-256-GCM; never displayed again."><Input id={`${provider}-sec`} name="secret" type="password" autoComplete="off" /></Field>
          <div><Button size="sm" type="submit">Save configuration</Button></div>
        </form>
      )}
    </div>
  );
}

export function RetentionForm({ initial, canEdit }: { initial: Record<string, number>; canEdit: boolean }) {
  const router = useRouter();
  const fields = [["messageRetentionDays", "Messages (days)"], ["webhookPayloadRetentionDays", "Webhook payloads (days)"], ["aiInteractionRetentionDays", "AI interaction logs (days)"], ["auditLogRetentionDays", "Audit logs (days)"]] as const;
  return (
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={async (e) => { e.preventDefault(); const f = new FormData(e.currentTarget); if (await mutate("/api/settings/retention", Object.fromEntries(fields.map(([k]) => [k, Number(f.get(k))])), { method: "PATCH", success: "Retention saved" })) router.refresh(); }}>
      {fields.map(([k, l]) => <Field key={k} label={l} htmlFor={k}><Input id={k} name={k} type="number" defaultValue={initial[k]} disabled={!canEdit} /></Field>)}
      {canEdit && <div className="sm:col-span-2"><Button type="submit" size="sm">Save retention policy</Button></div>}
    </form>
  );
}

export function PrivacyTools() {
  const [q, setQ] = React.useState("");
  const [rows, setRows] = React.useState<Array<{ id: string; full_name: string; phone_e164: string | null }>>([]);
  const router = useRouter();
  return (
    <div className="grid gap-2">
      <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); try { const r = await api<{ rows: typeof rows }>(`/api/contacts?q=${encodeURIComponent(q)}&pageSize=10`); setRows(r.rows); } catch (ex) { toast.error((ex as ApiError).message); } }}>
        <Input aria-label="Find contact" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a contact by name, phone or email" className="h-8" /><Button size="sm" type="submit">Find</Button>
      </form>
      <ul className="divide-y divide-border text-sm">{rows.map((r) => <li key={r.id} className="flex items-center justify-between gap-2 py-2"><span>{r.full_name} <span className="text-xs text-muted-foreground">{r.phone_e164}</span></span><span className="flex gap-2">
        <Button size="sm" variant="outline" asChild><a href={`/api/privacy/contacts/${r.id}/export`} download>Export data</a></Button>
        <Button size="sm" variant="destructive" onClick={async () => { if (window.prompt(`Type ERASE to anonymize ${r.full_name}. This cannot be undone.`) === "ERASE") { if (await mutate(`/api/privacy/contacts/${r.id}/erase`, { confirm: "ERASE" }, { success: "Contact anonymized" })) { setRows((x) => x.filter((y) => y.id !== r.id)); router.refresh(); } } }}>Erase</Button>
      </span></li>)}</ul>
    </div>
  );
}
