"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { api, errorMessage } from "@/lib/api/client";
import { enumLabeler } from "@/lib/i18n/labels";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";

export type ServiceValue = { id?: string; name: string; nameAr: string | null; description: string; category: string; durationMinutes: number; bufferMinutes: number; priceMinAed: number | null; priceMaxAed: number | null; priceApproved: boolean; requiresConsultation: boolean; isActive: boolean; isPublished: boolean; branchIds: string[]; providerIds: string[] };
type Opt = { value: string; label: string };

export function ServiceDialog({ value, branches, providers }: { value?: ServiceValue; branches: Opt[]; providers: Opt[] }) {
  const t = useTranslations("services");
  const label = enumLabeler(useTranslations("enums"));
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const v = value;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{v ? <Button variant="ghost" size="icon-sm" aria-label={t("editNamed", { name: v.name })}><Pencil /></Button> : <Button><Plus />{t("newService")}</Button>}</DialogTrigger>
      <DialogContent title={v ? t("editService") : t("newService")} description={t("formDescription")} className="max-w-2xl">
        <form className="grid gap-3" onSubmit={async (e) => {
          e.preventDefault(); const f = new FormData(e.currentTarget); setPending(true); setErr(null);
          const num = (k: string) => (f.get(k) === "" || f.get(k) == null ? null : Number(f.get(k)));
          const body = {
            name: f.get("name"), nameAr: f.get("nameAr") || null, description: f.get("description") ?? "", category: f.get("category"),
            durationMinutes: Number(f.get("duration")), bufferMinutes: Number(f.get("buffer")), priceMinAed: num("pmin"), priceMaxAed: num("pmax"),
            priceApproved: f.get("approved") === "on", requiresConsultation: f.get("consult") === "on", isActive: f.get("active") === "on", isPublished: f.get("published") === "on",
            branchIds: f.getAll("branch"), providerIds: f.getAll("provider"),
          };
          try { await api(v ? `/api/services/${v.id}` : "/api/services", { method: v ? "PATCH" : "POST", body }); toast.success(v ? t("updatedToast") : t("createdToast")); setOpen(false); router.refresh(); }
          catch (ex) { setErr(errorMessage(ex)); } finally { setPending(false); }
        }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("nameEn")} htmlFor="name"><Input id="name" name="name" dir="ltr" required defaultValue={v?.name} /></Field>
            <Field label={t("nameAr")} htmlFor="nameAr"><Input id="nameAr" name="nameAr" dir="rtl" defaultValue={v?.nameAr ?? ""} /></Field>
            <Field label={t("category")} htmlFor="category"><NativeSelect id="category" name="category" defaultValue={v?.category ?? "GENERAL"}>{["DERMATOLOGY", "AESTHETIC", "LASER", "SKIN_CARE", "DENTAL", "GENERAL"].map((c) => <option key={c} value={c}>{label("category", c)}</option>)}</NativeSelect></Field>
            <div className="grid grid-cols-2 gap-3"><Field label={t("durationMin")} htmlFor="duration"><Input id="duration" name="duration" type="number" min={5} max={480} required defaultValue={v?.durationMinutes ?? 30} /></Field><Field label={t("bufferMin")} htmlFor="buffer"><Input id="buffer" name="buffer" type="number" min={0} max={120} defaultValue={v?.bufferMinutes ?? 10} /></Field></div>
            <Field label={t("priceFrom")} htmlFor="pmin"><Input id="pmin" name="pmin" type="number" min={0} step="0.01" defaultValue={v?.priceMinAed ?? ""} /></Field>
            <Field label={t("priceTo")} htmlFor="pmax"><Input id="pmax" name="pmax" type="number" min={0} step="0.01" defaultValue={v?.priceMaxAed ?? ""} /></Field>
          </div>
          <Field label={t("adminDescription")} htmlFor="description" hint={t("adminDescriptionHint")}><Textarea id="description" dir="auto" name="description" rows={3} defaultValue={v?.description} /></Field>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" name="approved" defaultChecked={v?.priceApproved} />{t("priceApprovedLabel")}</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="consult" defaultChecked={v?.requiresConsultation} />{t("requiresConsultation")}</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="active" defaultChecked={v?.isActive ?? true} />{t("active")}</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="published" defaultChecked={v?.isPublished} />{t("published")}</label>
          </div>
          <fieldset><legend className="mb-1 text-sm font-medium">{t("branches")}</legend><div className="flex flex-wrap gap-3 text-sm">{branches.map((b) => <label key={b.value} className="flex items-center gap-1.5"><input type="checkbox" name="branch" value={b.value} defaultChecked={v?.branchIds.includes(b.value)} />{b.label}</label>)}</div></fieldset>
          <fieldset><legend className="mb-1 text-sm font-medium">{t("providers")}</legend><div className="flex flex-wrap gap-3 text-sm">{providers.map((b) => <label key={b.value} className="flex items-center gap-1.5"><input type="checkbox" name="provider" value={b.value} defaultChecked={v?.providerIds.includes(b.value)} />{b.label}</label>)}</div></fieldset>
          {err && <p role="alert" className="text-sm text-danger">{err}</p>}
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>{t("cancel")}</Button><Button type="submit" loading={pending}>{t("save")}</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
