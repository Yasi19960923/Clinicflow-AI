"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus } from "lucide-react";
import { api, type ApiError } from "@/lib/api/client";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";

export type ServiceValue = { id?: string; name: string; nameAr: string | null; description: string; category: string; durationMinutes: number; bufferMinutes: number; priceMinAed: number | null; priceMaxAed: number | null; priceApproved: boolean; requiresConsultation: boolean; isActive: boolean; isPublished: boolean; branchIds: string[]; providerIds: string[] };
type Opt = { value: string; label: string };

export function ServiceDialog({ value, branches, providers }: { value?: ServiceValue; branches: Opt[]; providers: Opt[] }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const v = value;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{v ? <Button variant="ghost" size="icon-sm" aria-label={`Edit ${v.name}`}><Pencil /></Button> : <Button><Plus />New service</Button>}</DialogTrigger>
      <DialogContent title={v ? "Edit service" : "New service"} description="Only published services with approved prices are quoted by the AI assistant." className="max-w-2xl">
        <form className="grid gap-3" onSubmit={async (e) => {
          e.preventDefault(); const f = new FormData(e.currentTarget); setPending(true); setErr(null);
          const num = (k: string) => (f.get(k) === "" || f.get(k) == null ? null : Number(f.get(k)));
          const body = {
            name: f.get("name"), nameAr: f.get("nameAr") || null, description: f.get("description") ?? "", category: f.get("category"),
            durationMinutes: Number(f.get("duration")), bufferMinutes: Number(f.get("buffer")), priceMinAed: num("pmin"), priceMaxAed: num("pmax"),
            priceApproved: f.get("approved") === "on", requiresConsultation: f.get("consult") === "on", isActive: f.get("active") === "on", isPublished: f.get("published") === "on",
            branchIds: f.getAll("branch"), providerIds: f.getAll("provider"),
          };
          try { await api(v ? `/api/services/${v.id}` : "/api/services", { method: v ? "PATCH" : "POST", body }); toast.success(v ? "Service updated" : "Service created"); setOpen(false); router.refresh(); }
          catch (ex) { setErr((ex as ApiError).message); } finally { setPending(false); }
        }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name (English)" htmlFor="name"><Input id="name" name="name" required defaultValue={v?.name} /></Field>
            <Field label="Name (Arabic)" htmlFor="nameAr"><Input id="nameAr" name="nameAr" dir="rtl" defaultValue={v?.nameAr ?? ""} /></Field>
            <Field label="Category" htmlFor="category"><NativeSelect id="category" name="category" defaultValue={v?.category ?? "GENERAL"}>{["DERMATOLOGY", "AESTHETIC", "LASER", "SKIN_CARE", "DENTAL", "GENERAL"].map((c) => <option key={c} value={c}>{c.replace("_", " ").toLowerCase()}</option>)}</NativeSelect></Field>
            <div className="grid grid-cols-2 gap-3"><Field label="Duration (min)" htmlFor="duration"><Input id="duration" name="duration" type="number" min={5} max={480} required defaultValue={v?.durationMinutes ?? 30} /></Field><Field label="Buffer (min)" htmlFor="buffer"><Input id="buffer" name="buffer" type="number" min={0} max={120} defaultValue={v?.bufferMinutes ?? 10} /></Field></div>
            <Field label="Price from (AED)" htmlFor="pmin"><Input id="pmin" name="pmin" type="number" min={0} step="0.01" defaultValue={v?.priceMinAed ?? ""} /></Field>
            <Field label="Price to (AED)" htmlFor="pmax"><Input id="pmax" name="pmax" type="number" min={0} step="0.01" defaultValue={v?.priceMaxAed ?? ""} /></Field>
          </div>
          <Field label="Administrative description" htmlFor="description" hint="No treatment recommendations or outcome claims."><Textarea id="description" name="description" rows={3} defaultValue={v?.description} /></Field>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" name="approved" defaultChecked={v?.priceApproved} />Price approved for customers</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="consult" defaultChecked={v?.requiresConsultation} />Requires consultation</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="active" defaultChecked={v?.isActive ?? true} />Active</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="published" defaultChecked={v?.isPublished} />Published</label>
          </div>
          <fieldset><legend className="mb-1 text-sm font-medium">Branches</legend><div className="flex flex-wrap gap-3 text-sm">{branches.map((b) => <label key={b.value} className="flex items-center gap-1.5"><input type="checkbox" name="branch" value={b.value} defaultChecked={v?.branchIds.includes(b.value)} />{b.label}</label>)}</div></fieldset>
          <fieldset><legend className="mb-1 text-sm font-medium">Providers</legend><div className="flex flex-wrap gap-3 text-sm">{providers.map((b) => <label key={b.value} className="flex items-center gap-1.5"><input type="checkbox" name="provider" value={b.value} defaultChecked={v?.providerIds.includes(b.value)} />{b.label}</label>)}</div></fieldset>
          {err && <p role="alert" className="text-sm text-danger">{err}</p>}
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" loading={pending}>Save service</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
