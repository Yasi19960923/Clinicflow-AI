"use client";
import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Plus, Upload, Download, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { api, type ApiError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

export type Opt = { value: string; label: string };
const SOURCES = ["MANUAL", "WHATSAPP", "WEBSITE", "INSTAGRAM", "FACEBOOK", "EMAIL", "PHONE", "WALK_IN", "GOOGLE_ADS", "META_ADS", "REFERRAL"];

export function NewLeadDialog({ services, branches, team }: { services: Opt[]; branches: Opt[]; team: Opt[] }) {
  const router = useRouter();
  const params = useSearchParams();
  const [open, setOpen] = React.useState(params.get("new") === "1");
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<ApiError | null>(null);
  const [dups, setDups] = React.useState<Array<{ id: string; name?: string; confidence: string; reasons: string[] }> | null>(null);
  const formRef = React.useRef<HTMLFormElement>(null);

  const submit = async (ignoreDuplicates = false, existingContactId?: string) => {
    const f = new FormData(formRef.current!);
    setPending(true); setError(null);
    try {
      const res = await fetch("/api/leads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        fullName: f.get("fullName"), phone: f.get("phone") || null, email: f.get("email") || null, preferredLanguage: f.get("lang"), source: f.get("source"),
        serviceId: f.get("serviceId") || null, branchId: f.get("branchId") || null, assignedTo: f.get("assignedTo") || null, consentWhatsApp: f.get("consent") === "on", ignoreDuplicates, existingContactId,
      }) });
      const json = await res.json();
      if (res.status === 409 && json.data?.requiresConfirmation) { setDups(json.data.duplicates); return; }
      if (!res.ok) throw json.error;
      toast.success(`Lead ${json.data.reference} created`);
      setOpen(false); setDups(null); router.refresh();
    } catch (e) { setError(e as ApiError); } finally { setPending(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setDups(null); setError(null); } }}>
      <DialogTrigger asChild><Button><Plus />New lead</Button></DialogTrigger>
      <DialogContent title="New lead" description="Only collect administrative details. Never record medical information here.">
        <form ref={formRef} className="grid gap-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <Field label="Full name" htmlFor="fullName"><Input id="fullName" name="fullName" required maxLength={120} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Mobile number" htmlFor="phone" hint="E.164 or UAE local format"><Input id="phone" name="phone" inputMode="tel" placeholder="+971 50 000 0000" /></Field>
            <Field label="Email" htmlFor="email"><Input id="email" name="email" type="email" /></Field>
            <Field label="Source" htmlFor="source"><NativeSelect id="source" name="source" defaultValue="MANUAL">{SOURCES.map((s) => <option key={s} value={s}>{s.replace("_", " ").toLowerCase()}</option>)}</NativeSelect></Field>
            <Field label="Preferred language" htmlFor="lang"><NativeSelect id="lang" name="lang"><option value="en">English</option><option value="ar">Arabic</option></NativeSelect></Field>
            <Field label="Service of interest" htmlFor="serviceId"><NativeSelect id="serviceId" name="serviceId"><option value="">—</option>{services.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</NativeSelect></Field>
            <Field label="Branch" htmlFor="branchId"><NativeSelect id="branchId" name="branchId"><option value="">—</option>{branches.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</NativeSelect></Field>
            <Field label="Assign to" htmlFor="assignedTo" className="sm:col-span-2"><NativeSelect id="assignedTo" name="assignedTo"><option value="">Unassigned</option>{team.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</NativeSelect></Field>
          </div>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="consent" className="mt-1" /><span>Customer consented to WhatsApp follow-up messages</span></label>
          {dups && (
            <div className="rounded-md border border-warning/40 bg-warning/5 p-3 text-sm" role="alert">
              <p className="flex items-center gap-2 font-medium text-warning"><AlertTriangle className="size-4" />Possible duplicates found</p>
              <ul className="mt-2 space-y-2">
                {dups.map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-2">
                    <span>{d.name} <Badge tone={d.confidence === "EXACT" ? "danger" : "warning"}>{d.confidence.toLowerCase()}</Badge> <span className="text-xs text-muted-foreground">{d.reasons.join(", ")}</span></span>
                    <Button type="button" size="sm" variant="outline" onClick={() => submit(true, d.id)}>Use this contact</Button>
                  </li>
                ))}
              </ul>
              {dups.every((d) => d.confidence !== "EXACT") && <Button type="button" size="sm" variant="ghost" className="mt-2" onClick={() => submit(true)}>Create a new contact anyway</Button>}
            </div>
          )}
          {error && <p role="alert" className="text-sm text-danger">{error.message}</p>}
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" loading={pending}>Create lead</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type PreviewRow = { line: number; fullName: string; phone: string | null; email: string | null; source: string; errors: string[]; duplicateOf: string | null };

export function ImportDialog() {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [csv, setCsv] = React.useState("");
  const [preview, setPreview] = React.useState<{ rows: PreviewRow[]; summary: { total: number; valid: number; invalid: number; duplicates: number } } | null>(null);
  const [pending, setPending] = React.useState(false);
  const run = async (mode: "preview" | "commit") => {
    setPending(true);
    try {
      const r = await api<typeof preview & { created?: number; skipped?: number }>("/api/leads/import", { body: { csv, mode } });
      if (mode === "preview") setPreview(r);
      else { toast.success(`Imported ${r?.created ?? 0} leads (${r?.skipped ?? 0} skipped)`); setOpen(false); setPreview(null); setCsv(""); router.refresh(); }
    } catch (e) { toast.error((e as ApiError).message); } finally { setPending(false); }
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button variant="outline"><Upload />Import CSV</Button></DialogTrigger>
      <DialogContent title="Import leads from CSV" description="Columns: full_name, phone, email, source, language. Nothing is saved until you confirm the preview." className="max-w-2xl">
        <Field label="CSV file" htmlFor="csvfile"><Input id="csvfile" type="file" accept=".csv,text/csv" onChange={async (e) => { const file = e.target.files?.[0]; if (file) { if (file.size > 450_000) { toast.error("File too large (max ~450 KB)."); return; } setCsv(await file.text()); setPreview(null); } }} /></Field>
        <Field label="…or paste CSV" htmlFor="csvtext"><Textarea id="csvtext" value={csv} onChange={(e) => { setCsv(e.target.value); setPreview(null); }} rows={5} placeholder={"full_name,phone,email,source,language\nLayla Example,+971500000999,layla@example.com,WEBSITE,en"} /></Field>
        {preview && (
          <div className="grid gap-2">
            <div className="flex flex-wrap gap-2 text-xs"><Badge>{preview.summary.total} rows</Badge><Badge tone="success">{preview.summary.valid} valid</Badge><Badge tone="danger">{preview.summary.invalid} invalid</Badge><Badge tone="warning">{preview.summary.duplicates} duplicates</Badge></div>
            <div className="max-h-56 overflow-auto rounded-md border border-border text-xs">
              <table className="w-full"><thead className="bg-muted/60"><tr><th className="px-2 py-1 text-start">Line</th><th className="px-2 py-1 text-start">Name</th><th className="px-2 py-1 text-start">Phone / email</th><th className="px-2 py-1 text-start">Result</th></tr></thead>
                <tbody>{preview.rows.map((r) => <tr key={r.line} className="border-t border-border"><td className="px-2 py-1">{r.line}</td><td className="px-2 py-1">{r.fullName}</td><td className="px-2 py-1">{r.phone ?? r.email}</td><td className="px-2 py-1">{r.errors.length ? <span className="text-danger">{r.errors.join(", ")}</span> : r.duplicateOf ? <span className="text-warning">Duplicate — skipped</span> : <span className="text-success">Will import</span>}</td></tr>)}</tbody></table>
            </div>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => run("preview")} disabled={!csv} loading={pending && !preview}>Validate & preview</Button>
          <Button onClick={() => run("commit")} disabled={!preview || preview.summary.valid === 0} loading={pending && !!preview}>Import {preview?.summary.valid ?? 0} leads</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ExportButton() {
  const params = useSearchParams();
  const qs = new URLSearchParams(params.toString());
  qs.delete("view"); qs.delete("page");
  return <Button variant="outline" asChild><a href={`/api/leads/export?${qs.toString()}`} download><Download />Export</a></Button>;
}
