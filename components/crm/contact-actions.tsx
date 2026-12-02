"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { mutate } from "@/lib/api/client";
import { enumLabeler } from "@/lib/i18n/labels";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect } from "@/components/ui/input";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";

type Pref = { channel: string; marketingOptIn: boolean; serviceOptIn: boolean; optedOut: boolean };

export function ContactEditor({ id, fullName, phone, email, language, prefs, canWrite }: { id: string; fullName: string; phone: string | null; email: string | null; language: string; prefs: Pref[]; canWrite: boolean }) {
  const t = useTranslations("contacts");
  const label = enumLabeler(useTranslations("enums"));
  const router = useRouter();
  const [state, setState] = React.useState(prefs);
  const save = async (body: Record<string, unknown>, success: string) => { if (await mutate(`/api/contacts/${id}`, body, { method: "PATCH", success })) router.refresh(); };
  return (
    <div className="grid gap-4">
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); save({ fullName: f.get("fullName"), phone: f.get("phone") || null, email: f.get("email") || null, preferredLanguage: f.get("lang") }, t("savedToast")); }}>
        <Field label={t("fullName")} htmlFor="fullName"><Input id="fullName" name="fullName" defaultValue={fullName} disabled={!canWrite} required /></Field>
        <Field label={t("preferredLanguage")} htmlFor="lang"><NativeSelect id="lang" name="lang" defaultValue={language} disabled={!canWrite}><option value="en">{label("language", "en")}</option><option value="ar">{label("language", "ar")}</option></NativeSelect></Field>
        <Field label={t("mobile")} htmlFor="phone"><Input id="phone" name="phone" dir="ltr" defaultValue={phone ?? ""} disabled={!canWrite} /></Field>
        <Field label={t("email")} htmlFor="email"><Input id="email" name="email" type="email" dir="ltr" defaultValue={email ?? ""} disabled={!canWrite} /></Field>
        {canWrite && <div className="sm:col-span-2"><Button type="submit" size="sm">{t("save")}</Button></div>}
      </form>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">{t("prefsTitle")}</legend>
        <div className="relative overflow-x-auto"><table className="w-full text-sm"><thead className="text-xs text-muted-foreground"><tr><th scope="col" className="py-1 text-start">{t("channel")}</th><th scope="col" className="py-1 text-start">{t("followUpConsent")}</th><th scope="col" className="py-1 text-start">{t("serviceMessages")}</th><th scope="col" className="py-1 text-start">{t("status")}</th></tr></thead>
          <tbody>{state.map((p, i) => (
            <tr key={p.channel} className="border-t border-border">
              <td className="py-1.5">{label("channel", p.channel)}</td>
              <td><input type="checkbox" aria-label={t("followUpConsentFor", { channel: label("channel", p.channel) })} disabled={!canWrite} checked={p.marketingOptIn} onChange={(e) => setState((s) => s.map((x, j) => j === i ? { ...x, marketingOptIn: e.target.checked } : x))} /></td>
              <td><input type="checkbox" aria-label={t("serviceMessagesFor", { channel: label("channel", p.channel) })} disabled={!canWrite} checked={p.serviceOptIn} onChange={(e) => setState((s) => s.map((x, j) => j === i ? { ...x, serviceOptIn: e.target.checked } : x))} /></td>
              <td className="text-xs">{p.optedOut ? <span className="text-danger">{t("optedOut")}</span> : t("active")}</td>
            </tr>))}</tbody></table></div>
        {canWrite && <div><Button size="sm" variant="outline" onClick={() => save({ preferences: state.map(({ channel, marketingOptIn, serviceOptIn }) => ({ channel, marketingOptIn, serviceOptIn })) }, t("prefsSavedToast"))}>{t("savePrefs")}</Button></div>}
      </fieldset>
    </div>
  );
}

export function MergeDialog({ primaryId, candidates }: { primaryId: string; candidates: Array<{ id: string; label: string; reason: string }> }) {
  const t = useTranslations("contacts");
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [dupId, setDupId] = React.useState(candidates[0]?.id ?? "");
  const [ack, setAck] = React.useState(false);
  if (candidates.length === 0) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline" size="sm">{t("reviewDuplicates", { count: candidates.length })}</Button></DialogTrigger>
      <DialogContent title={t("mergeTitle")} description={t("mergeDescription")}>
        <Field label={t("mergeField")} htmlFor="dup"><NativeSelect id="dup" value={dupId} onChange={(e) => setDupId(e.target.value)}>{candidates.map((c) => <option key={c.id} value={c.id}>{c.label} — {c.reason}</option>)}</NativeSelect></Field>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-1" />{t("mergeAck")}</label>
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setOpen(false)}>{t("cancel")}</Button><Button variant="destructive" disabled={!ack || !dupId} onClick={async () => { if (await mutate("/api/contacts/merge", { primaryId, duplicateId: dupId, confirm: true }, { success: t("mergedToast") })) { setOpen(false); router.refresh(); } }}>{t("mergeButton")}</Button></div>
      </DialogContent>
    </Dialog>
  );
}
