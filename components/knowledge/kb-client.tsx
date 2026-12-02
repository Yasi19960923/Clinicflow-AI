"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { FilePlus2, Pencil, Search } from "lucide-react";
import { toast } from "sonner";
import { api, mutate, type ApiError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

const CATS = ["CLINIC_INFORMATION", "BRANCH_LOCATIONS", "OPENING_HOURS", "SERVICES", "ADMIN_FAQ", "PRICING", "CONSULTATION_POLICY", "BOOKING_POLICY", "CANCELLATION_POLICY", "CONTACT_DETAILS", "PATIENT_INFORMATION"];

export function DocEditor({ doc }: { doc?: { id: string; title: string; body: string; category: string; language: string } }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{doc ? <Button size="sm" variant="ghost"><Pencil />Edit</Button> : <Button><FilePlus2 />New document</Button>}</DialogTrigger>
      <DialogContent title={doc ? "Edit document" : "New knowledge document"} description={doc ? "Saving creates a new version. Published documents return to draft and must be re-approved." : "New documents start as drafts and are never auto-published. Markdown or plain text only."} className="max-w-3xl">
        <form className="grid gap-3" onSubmit={async (e) => {
          e.preventDefault(); const f = new FormData(e.currentTarget); setPending(true);
          try {
            if (doc) await api(`/api/knowledge/${doc.id}`, { method: "PATCH", body: { action: "edit", title: f.get("title"), body: f.get("body") } });
            else await api("/api/knowledge", { body: { title: f.get("title"), body: f.get("body"), category: f.get("category"), language: f.get("language") } });
            toast.success(doc ? "New version saved as draft" : "Draft created"); setOpen(false); router.refresh();
          } catch (ex) { toast.error((ex as ApiError).message); } finally { setPending(false); }
        }}>
          <Field label="Title" htmlFor="title"><Input id="title" name="title" required defaultValue={doc?.title} /></Field>
          {!doc && <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Category" htmlFor="category"><NativeSelect id="category" name="category">{CATS.map((c) => <option key={c} value={c}>{c.replaceAll("_", " ").toLowerCase()}</option>)}</NativeSelect></Field>
            <Field label="Language" htmlFor="language"><NativeSelect id="language" name="language"><option value="en">English</option><option value="ar">Arabic</option></NativeSelect></Field>
          </div>}
          <Field label="Content (Markdown)" htmlFor="body" hint="Approved patient-facing administrative information only. No medical advice or real patient data."><Textarea id="body" name="body" required rows={14} dir="auto" defaultValue={doc?.body} className="font-mono text-xs" /></Field>
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" loading={pending}>Save draft</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function DocWorkflow({ id, status, canPublish }: { id: string; status: string; canPublish: boolean }) {
  const router = useRouter();
  const act = async (action: string, success: string) => { if (await mutate(`/api/knowledge/${id}`, { action }, { method: "PATCH", success })) router.refresh(); };
  return (
    <div className="flex flex-wrap gap-1.5">
      {status === "DRAFT" && <Button size="sm" variant="outline" onClick={() => act("submit", "Submitted for review")}>Submit for review</Button>}
      {canPublish && ["DRAFT", "IN_REVIEW"].includes(status) && <Button size="sm" onClick={() => act("publish", "Published and indexed")}>Approve & publish</Button>}
      {canPublish && status !== "ARCHIVED" && <Button size="sm" variant="ghost" onClick={() => { if (window.confirm("Archive this document? It will no longer be used by the AI.")) act("archive", "Archived"); }}>Archive</Button>}
    </div>
  );
}

type Hit = { chunkId: string; documentId: string; title: string; content: string; score: number; method: string };

export function RetrievalTester() {
  const [q, setQ] = React.useState("What are your opening hours on Friday?");
  const [res, setRes] = React.useState<{ provider: string; model: string; results: Hit[] } | null>(null);
  const [pending, setPending] = React.useState(false);
  return (
    <div className="grid gap-3">
      <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); setPending(true); try { setRes(await api("/api/knowledge/search", { body: { query: q } })); } catch (ex) { toast.error((ex as ApiError).message); } finally { setPending(false); } }}>
        <label htmlFor="rq" className="sr-only">Test query</label>
        <Input id="rq" value={q} onChange={(e) => setQ(e.target.value)} dir="auto" />
        <Button type="submit" loading={pending}><Search />Test retrieval</Button>
      </form>
      {res && (
        <div className="grid gap-2">
          <p className="text-xs text-muted-foreground">Embedding provider: {res.provider} ({res.model}){res.provider === "mock" && " — deterministic lexical hashing, not semantic"}</p>
          {res.results.length === 0 && <p className="text-sm text-muted-foreground">No published content matched. The AI would say it cannot verify this and offer a receptionist.</p>}
          {res.results.map((r) => <div key={r.chunkId} className="rounded-md border border-border p-3 text-sm"><div className="mb-1 flex items-center justify-between gap-2"><span className="font-medium">{r.title}</span><span className="flex gap-1"><Badge>{r.method}</Badge><Badge tone="primary">{r.score.toFixed(3)}</Badge></span></div><p dir="auto" className="whitespace-pre-wrap text-xs text-muted-foreground">{r.content.slice(0, 500)}</p></div>)}
        </div>
      )}
    </div>
  );
}
