"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { FilePlus2, Pencil, Search } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { enumLabeler } from "@/lib/i18n/labels";
import { api, mutate, toastError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

const CATS = ["CLINIC_INFORMATION", "BRANCH_LOCATIONS", "OPENING_HOURS", "SERVICES", "ADMIN_FAQ", "PRICING", "CONSULTATION_POLICY", "BOOKING_POLICY", "CANCELLATION_POLICY", "CONTACT_DETAILS", "PATIENT_INFORMATION"];

export function DocEditor({ doc }: { doc?: { id: string; title: string; body: string; category: string; language: string } }) {
  const t = useTranslations("knowledge");
  const label = enumLabeler(useTranslations("enums"));
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{doc ? <Button size="sm" variant="ghost"><Pencil />{t("edit")}</Button> : <Button><FilePlus2 />{t("newDocument")}</Button>}</DialogTrigger>
      <DialogContent title={doc ? t("editTitle") : t("newTitle")} description={doc ? t("editDescription") : t("newDescription")} className="max-w-3xl">
        <form className="grid gap-3" onSubmit={async (e) => {
          e.preventDefault(); const f = new FormData(e.currentTarget); setPending(true);
          try {
            if (doc) await api(`/api/knowledge/${doc.id}`, { method: "PATCH", body: { action: "edit", title: f.get("title"), body: f.get("body") } });
            else await api("/api/knowledge", { body: { title: f.get("title"), body: f.get("body"), category: f.get("category"), language: f.get("language") } });
            toast.success(doc ? t("versionSaved") : t("draftCreated")); setOpen(false); router.refresh();
          } catch (ex) { toastError(ex); } finally { setPending(false); }
        }}>
          <Field label={t("docTitle")} htmlFor="title"><Input id="title" name="title" dir="auto" required defaultValue={doc?.title} /></Field>
          {!doc && <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("category")} htmlFor="category"><NativeSelect id="category" name="category">{CATS.map((c) => <option key={c} value={c}>{label("kbCategory", c)}</option>)}</NativeSelect></Field>
            <Field label={t("language")} htmlFor="language"><NativeSelect id="language" name="language"><option value="en">{label("language", "en")}</option><option value="ar">{label("language", "ar")}</option></NativeSelect></Field>
          </div>}
          <Field label={t("content")} htmlFor="body" hint={t("contentHint")}><Textarea id="body" name="body" required rows={14} dir="auto" defaultValue={doc?.body} className="font-mono text-xs" /></Field>
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>{t("cancel")}</Button><Button type="submit" loading={pending}>{t("saveDraft")}</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function DocWorkflow({ id, status, canPublish }: { id: string; status: string; canPublish: boolean }) {
  const t = useTranslations("knowledge");
  const router = useRouter();
  const act = async (action: string, success: string) => { if (await mutate(`/api/knowledge/${id}`, { action }, { method: "PATCH", success })) router.refresh(); };
  return (
    <div className="flex flex-wrap gap-1.5">
      {status === "DRAFT" && <Button size="sm" variant="outline" onClick={() => act("submit", t("submittedToast"))}>{t("submit")}</Button>}
      {canPublish && ["DRAFT", "IN_REVIEW"].includes(status) && <Button size="sm" onClick={() => act("publish", t("publishedToast"))}>{t("publish")}</Button>}
      {canPublish && status !== "ARCHIVED" && <Button size="sm" variant="ghost" onClick={() => { if (window.confirm(t("archiveConfirm"))) act("archive", t("archivedToast")); }}>{t("archive")}</Button>}
    </div>
  );
}

type Hit = { chunkId: string; documentId: string; title: string; content: string; score: number; method: string };

export function RetrievalTester() {
  const t = useTranslations("knowledge");
  const [q, setQ] = React.useState(() => t("retrievalDefault"));
  const [res, setRes] = React.useState<{ provider: string; model: string; results: Hit[] } | null>(null);
  const [pending, setPending] = React.useState(false);
  return (
    <div className="grid gap-3">
      <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); setPending(true); try { setRes(await api("/api/knowledge/search", { body: { query: q } })); } catch (ex) { toastError(ex); } finally { setPending(false); } }}>
        <label htmlFor="rq" className="sr-only">{t("testQuery")}</label>
        <Input id="rq" value={q} onChange={(e) => setQ(e.target.value)} dir="auto" />
        <Button type="submit" loading={pending}><Search />{t("testRetrieval")}</Button>
      </form>
      {res && (
        <div className="grid gap-2">
          <p className="text-xs text-muted-foreground">{t("embeddingProvider", { provider: res.provider, model: res.model })}{res.provider === "mock" && ` — ${t("mockEmbedding")}`}</p>
          {res.results.length === 0 && <p className="text-sm text-muted-foreground">{t("noMatch")}</p>}
          {res.results.map((r) => <div key={r.chunkId} className="rounded-md border border-border p-3 text-sm"><div className="mb-1 flex items-center justify-between gap-2"><span dir="auto" className="font-medium">{r.title}</span><span className="flex gap-1"><Badge>{r.method}</Badge><Badge tone="primary">{r.score.toFixed(3)}</Badge></span></div><p dir="auto" className="whitespace-pre-wrap text-xs text-muted-foreground">{r.content.slice(0, 500)}</p></div>)}
        </div>
      )}
    </div>
  );
}
