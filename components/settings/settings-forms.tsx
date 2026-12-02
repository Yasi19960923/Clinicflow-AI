"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useLocale, useTranslations } from "next-intl";
import { enumLabeler, statusLabeler } from "@/lib/i18n/labels";
import { api, mutate, toastError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/misc";

const nums = (s: string) => s.split(",").map((x) => Number(x.trim())).filter((n) => Number.isFinite(n) && n > 0);

export function OrgSettingsForm({ initial, canEdit }: { initial: { name: string; defaultLocale: string; booking: { minNoticeMinutes: number; maxHorizonDays: number; slotIntervalMinutes: number }; followUp: { delaysHours: number[]; maxSteps: number }; reminders: { offsetsHours: number[] } }; canEdit: boolean }) {
  const t = useTranslations("settings");
  const label = enumLabeler(useTranslations("enums"));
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
        toast.success(t("savedToast")); router.refresh();
      } catch (ex) { toastError(ex); } finally { setPending(false); }
    }}>
      <fieldset disabled={!canEdit} className="grid gap-3 sm:grid-cols-2">
        <Field label={t("orgName")} htmlFor="name"><Input id="name" name="name" defaultValue={initial.name} required /></Field>
        <Field label={t("defaultLanguage")} htmlFor="locale"><NativeSelect id="locale" name="locale" defaultValue={initial.defaultLocale}><option value="en">{label("language", "en")}</option><option value="ar">{label("language", "ar")}</option></NativeSelect></Field>
        <Field label={t("minNotice")} htmlFor="notice"><Input id="notice" name="notice" type="number" min={0} defaultValue={initial.booking.minNoticeMinutes} /></Field>
        <Field label={t("maxHorizon")} htmlFor="horizon"><Input id="horizon" name="horizon" type="number" min={1} max={365} defaultValue={initial.booking.maxHorizonDays} /></Field>
        <Field label={t("slotInterval")} htmlFor="interval"><NativeSelect id="interval" name="interval" defaultValue={String(initial.booking.slotIntervalMinutes)}>{[5, 10, 15, 20, 30, 60].map((n) => <option key={n} value={n}>{n}</option>)}</NativeSelect></Field>
        <Field label={t("reminderOffsets")} htmlFor="reminders" hint={t("reminderOffsetsHint")}><Input id="reminders" dir="ltr" name="reminders" defaultValue={initial.reminders.offsetsHours.join(", ")} /></Field>
        <Field label={t("followUpDelays")} htmlFor="delays" hint={t("followUpDelaysHint")}><Input id="delays" dir="ltr" name="delays" defaultValue={initial.followUp.delaysHours.join(", ")} /></Field>
        <Field label={t("maxSteps")} htmlFor="steps"><Input id="steps" name="steps" type="number" min={1} max={5} defaultValue={initial.followUp.maxSteps} /></Field>
      </fieldset>
      {canEdit && <div><Button type="submit" loading={pending}>{t("saveSettings")}</Button></div>}
    </form>
  );
}

const DAYS = [0, 1, 2, 3, 4, 5, 6];
/** Weekday name for 0=Sunday … 6=Saturday (2023-01-01 was a Sunday). */
const dayName = (i: number, locale: string) => new Intl.DateTimeFormat(locale === "ar" ? "ar-AE" : "en-AE", { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2023, 0, 1 + i)));
export function BranchHoursForm({ branchId, hours, canEdit }: { branchId: string; hours: Array<{ weekday: number; opens: string | null; closes: string | null; closed: boolean }>; canEdit: boolean }) {
  const t = useTranslations("settings");
  const locale = useLocale();
  const router = useRouter();
  const [h, setH] = React.useState(DAYS.map((_, i) => hours.find((x) => x.weekday === i) ?? { weekday: i, opens: "09:00", closes: "18:00", closed: true }));
  return (
    <div className="grid gap-2">
      {h.map((d, i) => (
        <div key={i} className="grid grid-cols-[6rem_1fr_1fr_auto] items-center gap-2 text-sm">
          <span>{dayName(i, locale)}</span>
          <Input aria-label={t("opensOn", { day: dayName(i, locale) })} type="time" className="h-8" disabled={!canEdit || d.closed} value={d.opens ?? ""} onChange={(e) => setH((x) => x.map((y, j) => j === i ? { ...y, opens: e.target.value } : y))} />
          <Input aria-label={t("closesOn", { day: dayName(i, locale) })} type="time" className="h-8" disabled={!canEdit || d.closed} value={d.closes ?? ""} onChange={(e) => setH((x) => x.map((y, j) => j === i ? { ...y, closes: e.target.value } : y))} />
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" disabled={!canEdit} checked={d.closed} onChange={(e) => setH((x) => x.map((y, j) => j === i ? { ...y, closed: e.target.checked, opens: y.opens ?? "09:00", closes: y.closes ?? "18:00" } : y))} />{t("closed")}</label>
        </div>
      ))}
      {canEdit && <div><Button size="sm" onClick={async () => { if (await mutate(`/api/settings/branches/${branchId}/hours`, { hours: h.map((d) => ({ ...d, opens: d.opens?.slice(0, 5) ?? null, closes: d.closes?.slice(0, 5) ?? null })) }, { method: "PUT", success: t("hoursSaved") })) router.refresh(); }}>{t("saveHours")}</Button></div>}
    </div>
  );
}

export function InviteForm() {
  const t = useTranslations("settings");
  const label = enumLabeler(useTranslations("enums"));
  const router = useRouter();
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => { e.preventDefault(); const f = new FormData(e.currentTarget); if (await mutate("/api/settings/invitations", { email: f.get("email"), role: f.get("role") }, { success: t("inviteSent") })) { (e.target as HTMLFormElement).reset(); router.refresh(); } }}>
      <Field label={t("email")} htmlFor="invemail"><Input id="invemail" name="email" type="email" dir="ltr" required className="w-64" /></Field>
      <Field label={t("role")} htmlFor="invrole"><NativeSelect id="invrole" name="role" defaultValue="RECEPTIONIST">{["ADMIN", "MANAGER", "RECEPTIONIST", "AGENT", "CLINICIAN", "MARKETER", "VIEWER"].map((r) => <option key={r} value={r}>{label("role", r)}</option>)}</NativeSelect></Field>
      <Button type="submit">{t("sendInvite")}</Button>
    </form>
  );
}

export function MemberControls({ userId, role, status, canEdit }: { userId: string; role: string; status: string; canEdit: boolean }) {
  const t = useTranslations("settings");
  const label = enumLabeler(useTranslations("enums"));
  const router = useRouter();
  if (!canEdit || role === "OWNER") return <Badge>{label("role", role)}</Badge>;
  const patch = async (b: Record<string, string>, s: string) => { if (await mutate(`/api/settings/members/${userId}`, b, { method: "PATCH", success: s })) router.refresh(); };
  return (
    <div className="flex items-center gap-2">
      <NativeSelect aria-label={t("role")} className="h-7 w-36 text-xs" value={role} onChange={(e) => patch({ role: e.target.value }, t("roleUpdated"))}>{["ADMIN", "MANAGER", "RECEPTIONIST", "AGENT", "CLINICIAN", "MARKETER", "VIEWER"].map((r) => <option key={r} value={r}>{label("role", r)}</option>)}</NativeSelect>
      <Button size="sm" variant="ghost" onClick={() => patch({ status: status === "ACTIVE" ? "SUSPENDED" : "ACTIVE" }, status === "ACTIVE" ? t("suspendedToast") : t("reactivatedToast"))}>{status === "ACTIVE" ? t("suspend") : t("reactivate")}</Button>
    </div>
  );
}

export function TemplateEditor({ t: tpl, canEdit }: { t: { id: string; key: string; language: string; body: string; provider_template_name: string | null; provider_approved: boolean; is_active: boolean }; canEdit: boolean }) {
  const t = useTranslations("settings");
  const label = enumLabeler(useTranslations("enums"));
  const router = useRouter();
  const [body, setBody] = React.useState(tpl.body);
  const [name, setName] = React.useState(tpl.provider_template_name ?? "");
  const [approved, setApproved] = React.useState(tpl.provider_approved);
  const [active, setActive] = React.useState(tpl.is_active);
  return (
    <div className="grid gap-2 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-medium"><span dir="ltr">{tpl.key}</span> <Badge>{label("language", tpl.language)}</Badge></span>{tpl.provider_approved ? <Badge tone="success">{t("metaApproved", { name: tpl.provider_template_name ?? "" })}</Badge> : <Badge tone="warning">{t("exampleTemplate")}</Badge>}</div>
      <Textarea aria-label={t("templateBody", { key: tpl.key })} dir="auto" rows={2} value={body} disabled={!canEdit} onChange={(e) => setBody(e.target.value)} />
      {canEdit && <div className="flex flex-wrap items-center gap-3 text-xs">
        <Input aria-label={t("metaTemplateName")} dir="ltr" className="h-7 w-56" placeholder={t("metaTemplateName")} value={name} onChange={(e) => setName(e.target.value)} />
        <label className="flex items-center gap-1"><input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} />{t("approvedInMeta")}</label>
        <label className="flex items-center gap-1"><Switch checked={active} onCheckedChange={setActive} aria-label={t("active")} />{t("active")}</label>
        <Button size="sm" variant="outline" onClick={async () => { if (await mutate(`/api/settings/templates/${tpl.id}`, { body, providerTemplateName: name || null, providerApproved: approved, isActive: active }, { method: "PATCH", success: t("templateSaved") })) router.refresh(); }}>{t("save")}</Button>
      </div>}
    </div>
  );
}

export function IntegrationCard({ provider, status, mode, hint, externalAccountId, lastChecked, verified, canManage, description }: { provider: string; status: string; mode: string; hint: string | null; externalAccountId: string | null; lastChecked: string | null; verified: boolean; canManage: boolean; description: string }) {
  const t = useTranslations("settings");
  const label = enumLabeler(useTranslations("enums"));
  const statusLabel = statusLabeler(useTranslations("status"));
  const locale = useLocale();
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [result, setResult] = React.useState<string | null>(null);
  return (
    <div className="grid gap-2 rounded-lg border border-border p-4">
      <div className="flex items-center justify-between gap-2"><span className="font-medium">{label("provider", provider)}</span><span className="flex gap-1"><Badge tone={status === "CONNECTED" ? "success" : status === "DEMO_MODE" ? "info" : status === "ERROR" ? "danger" : status === "DEGRADED" ? "warning" : "neutral"}>{statusLabel(status)}</Badge><Badge>{statusLabel(mode)}</Badge></span></div>
      <p className="text-xs text-muted-foreground">{description}</p>
      <p className="text-xs text-muted-foreground">{t("savedConfig")} {externalAccountId ? t("account", { id: externalAccountId }) : t("noneConfigured")}{hint ? ` · ${t("secretHint", { hint })}` : ""} · {verified ? t("verified") : t("notVerified")}{lastChecked ? ` · ${t("checkedAt", { date: new Date(lastChecked).toLocaleString(locale === "ar" ? "ar-AE" : "en-AE", { timeZone: "Asia/Dubai" }) })}` : ""}</p>
      {result && <p dir="auto" className="rounded-md bg-muted p-2 text-xs">{result}</p>}
      {canManage && <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={async () => { try { const r = await api<{ status: string; detail: string; verified: boolean }>(`/api/settings/integrations/${provider}`, { method: "POST", body: {} }); setResult(`${statusLabel(r.status)}: ${r.detail}${r.verified ? "" : ` (${t("notVerified")})`}`); router.refresh(); } catch (e) { toastError(e); } }}>{t("checkConnection")}</Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen((o) => !o)}>{open ? t("close") : t("configure")}</Button>
      </div>}
      {open && (
        <form className="grid gap-2" onSubmit={async (e) => { e.preventDefault(); const f = new FormData(e.currentTarget);
          const body: Record<string, string> = {}; for (const k of ["externalAccountId", "webhookUrl", "inboundAddress", "secret"]) { const v = String(f.get(k) ?? ""); if (v) body[k] = v; }
          if (await mutate(`/api/settings/integrations/${provider}`, body, { method: "PUT", success: t("savedNotVerified") })) { setOpen(false); router.refresh(); } }}>
          <Field label={t("accountId")} htmlFor={`${provider}-acc`}><Input id={`${provider}-acc`} dir="ltr" name="externalAccountId" defaultValue={externalAccountId ?? ""} /></Field>
          {provider === "EXTERNAL_CRM" && <Field label={t("webhookUrl")} htmlFor={`${provider}-url`}><Input id={`${provider}-url`} dir="ltr" name="webhookUrl" type="url" /></Field>}
          {provider === "EMAIL" && <Field label={t("inboundAddress")} htmlFor={`${provider}-in`}><Input id={`${provider}-in`} dir="ltr" name="inboundAddress" type="email" /></Field>}
          <Field label={t("secret")} htmlFor={`${provider}-sec`} hint={t("secretHintText")}><Input id={`${provider}-sec`} dir="ltr" name="secret" type="password" autoComplete="off" /></Field>
          <div><Button size="sm" type="submit">{t("saveConfig")}</Button></div>
        </form>
      )}
    </div>
  );
}

export function RetentionForm({ initial, canEdit }: { initial: Record<string, number>; canEdit: boolean }) {
  const t = useTranslations("settings");
  const router = useRouter();
  const fields = ["messageRetentionDays", "webhookPayloadRetentionDays", "aiInteractionRetentionDays", "auditLogRetentionDays"] as const;
  return (
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={async (e) => { e.preventDefault(); const f = new FormData(e.currentTarget); if (await mutate("/api/settings/retention", Object.fromEntries(fields.map((k) => [k, Number(f.get(k))])), { method: "PATCH", success: t("retentionSaved") })) router.refresh(); }}>
      {fields.map((k) => <Field key={k} label={t(`retention.${k}`)} htmlFor={k}><Input id={k} name={k} type="number" defaultValue={initial[k]} disabled={!canEdit} /></Field>)}
      {canEdit && <div className="sm:col-span-2"><Button type="submit" size="sm">{t("saveRetention")}</Button></div>}
    </form>
  );
}

export function PrivacyTools() {
  const t = useTranslations("settings");
  const [q, setQ] = React.useState("");
  const [rows, setRows] = React.useState<Array<{ id: string; full_name: string; phone_e164: string | null }>>([]);
  const router = useRouter();
  return (
    <div className="grid gap-2">
      <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); try { const r = await api<{ rows: typeof rows }>(`/api/contacts?q=${encodeURIComponent(q)}&pageSize=10`); setRows(r.rows); } catch (ex) { toastError(ex); } }}>
        <Input aria-label={t("findContact")} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("findContactPlaceholder")} className="h-8" /><Button size="sm" type="submit">{t("find")}</Button>
      </form>
      <ul className="divide-y divide-border text-sm">{rows.map((r) => <li key={r.id} className="flex items-center justify-between gap-2 py-2"><span>{r.full_name} <span className="text-xs text-muted-foreground" dir="ltr">{r.phone_e164}</span></span><span className="flex gap-2">
        <Button size="sm" variant="outline" asChild><a href={`/api/privacy/contacts/${r.id}/export`} download>{t("exportData")}</a></Button>
        <Button size="sm" variant="destructive" onClick={async () => { if (window.prompt(t("erasePrompt", { name: r.full_name })) === "ERASE") { if (await mutate(`/api/privacy/contacts/${r.id}/erase`, { confirm: "ERASE" }, { success: t("erasedToast") })) { setRows((x) => x.filter((y) => y.id !== r.id)); router.refresh(); } } }}>{t("erase")}</Button>
      </span></li>)}</ul>
    </div>
  );
}
