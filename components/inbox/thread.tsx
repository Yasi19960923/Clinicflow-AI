"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Bot, Check, CheckCheck, Lock, Send, Sparkles, StickyNote, UserRound, AlertCircle, Clock } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { api, mutate, toastError } from "@/lib/api/client";
import { statusLabeler } from "@/lib/i18n/labels";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Textarea, NativeSelect } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

export type Msg = { id: string; direction: string; sender_type: string; body: string; content_type: string; template_key: string | null; delivery_status: string; delivery_source: string; created_at: string; sender_name: string | null };
type ConvState = { status: string; owner_type: string; assigned_to: string | null; priority: string };

function Delivery({ m }: { m: Msg }) {
  const t = useTranslations("inbox");
  const status = statusLabeler(useTranslations("status"));
  if (m.direction !== "OUTBOUND") return null;
  const simulated = m.delivery_source === "SIMULATED";
  const label = `${status(m.delivery_status)}${simulated ? ` (${t("deliverySimulated")})` : m.delivery_source === "PROVIDER" ? ` (${t("deliveryProvider")})` : ""}`;
  const Icon = m.delivery_status === "FAILED" ? AlertCircle : m.delivery_status === "QUEUED" ? Clock : ["DELIVERED", "READ"].includes(m.delivery_status) ? CheckCheck : Check;
  return <span title={label} aria-label={label} className={cn("inline-flex items-center gap-0.5", m.delivery_status === "FAILED" && "text-danger")}><Icon className="size-3" />{simulated && <span className="text-[10px]">{t("sim")}</span>}</span>;
}

export function Thread({ conversationId, initialMessages, initialState, templates, team, canReply, canAssign, locale }: {
  conversationId: string; initialMessages: Msg[]; initialState: ConvState; templates: Array<{ key: string; body: string }>; team: Array<{ value: string; label: string }>; canReply: boolean; canAssign: boolean; locale: "en" | "ar";
}) {
  const t = useTranslations("inbox");
  const status = statusLabeler(useTranslations("status"));
  const router = useRouter();
  const [messages, setMessages] = React.useState(initialMessages);
  const [state, setState] = React.useState(initialState);
  const [mode, setMode] = React.useState<"REPLY" | "NOTE">("REPLY");
  const [text, setText] = React.useState("");
  const [template, setTemplate] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const [drafting, setDrafting] = React.useState(false);
  const endRef = React.useRef<HTMLDivElement>(null);
  const lastAt = messages[messages.length - 1]?.created_at;

  React.useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [messages.length]);
  React.useEffect(() => { mutate(`/api/conversations/${conversationId}`, { markRead: true }, { method: "PATCH" }); }, [conversationId]);

  // Realtime fallback: poll for new messages (Supabase Realtime replaces this when configured).
  React.useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      try {
        const r = await api<{ conversation: ConvState; messages: Msg[] }>(`/api/conversations/${conversationId}${lastAt ? `?after=${encodeURIComponent(lastAt)}` : ""}`);
        if (cancelled) return;
        setState(r.conversation);
        if (r.messages.length) setMessages((prev) => { const seen = new Set(prev.map((m) => m.id)); return [...prev, ...r.messages.filter((m) => !seen.has(m.id))]; });
      } catch { /* transient */ }
    };
    const id = setInterval(tick, 4000);
    return () => { cancelled = true; clearInterval(id); };
  }, [conversationId, lastAt]);

  const refreshNow = async () => {
    const r = await api<{ conversation: ConvState; messages: Msg[] }>(`/api/conversations/${conversationId}`);
    setMessages(r.messages); setState(r.conversation); router.refresh();
  };

  const send = async () => {
    if (!text.trim() && !template) return;
    setSending(true);
    try {
      await api(`/api/conversations/${conversationId}/messages`, { body: { kind: mode, body: text.trim() || undefined, templateKey: mode === "REPLY" && template ? template : undefined } });
      setText(""); setTemplate("");
      toast.success(mode === "NOTE" ? t("noteAdded") : t("replySent"));
      await refreshNow();
    } catch (e) { toastError(e); } finally { setSending(false); }
  };

  const action = async (path: string, body: unknown, success: string, method = "POST") => { if (await mutate(path, body, { method, success })) await refreshNow(); };
  const human = state.owner_type === "HUMAN";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <Badge tone={human ? "warning" : "primary"}>{human ? <><UserRound className="size-3" />{t("humanOwns")}</> : <><Bot className="size-3" />{t("aiActive")}</>}</Badge>
        <Badge tone="outline">{status(state.status)}</Badge>
        <div className="ms-auto flex flex-wrap items-center gap-1.5">
          {canAssign && <NativeSelect aria-label={t("assignLabel")} className="h-8 w-36 text-xs" value={state.assigned_to ?? ""} onChange={(e) => action(`/api/conversations/${conversationId}`, { assignedTo: e.target.value || null }, t("assignmentUpdated"), "PATCH")}><option value="">{t("unassigned")}</option>{team.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</NativeSelect>}
          {canReply && state.status === "HUMAN_HANDOVER" && <Button size="sm" variant="outline" onClick={() => { const note = window.prompt(t("resolutionPrompt")) ?? ""; const re = window.confirm(t("returnToAiConfirm")); action(`/api/conversations/${conversationId}/handover`, { action: "resolve", note, reactivateAi: re }, t("handoverResolved")); }}>{t("resolveHandover")}</Button>}
          {canReply && human && state.status !== "HUMAN_HANDOVER" && <Button size="sm" variant="outline" onClick={() => action(`/api/conversations/${conversationId}/handover`, { action: "reactivate_ai" }, t("aiReactivated"))}><Bot />{t("returnToAi")}</Button>}
          {canReply && !human && <Button size="sm" variant="outline" onClick={() => action(`/api/conversations/${conversationId}/handover`, { action: "request", reason: "CUSTOMER_REQUEST", summary: "Taken over by staff" }, t("takeOverDone"))}><UserRound />{t("takeOver")}</Button>}
          {canReply && state.status !== "RESOLVED" && <Button size="sm" variant="secondary" onClick={() => action(`/api/conversations/${conversationId}`, { status: "RESOLVED" }, t("conversationResolved"), "PATCH")}>{t("resolve")}</Button>}
          {canReply && state.status === "RESOLVED" && <Button size="sm" variant="secondary" onClick={() => action(`/api/conversations/${conversationId}`, { status: "OPEN" }, t("conversationReopened"), "PATCH")}>{t("reopen")}</Button>}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4 scrollbar-thin" aria-live="polite" aria-label={t("messages")}>
        <ol className="flex flex-col gap-2">
          {messages.map((m) => {
            const inbound = m.direction === "INBOUND";
            const note = m.direction === "INTERNAL";
            return (
              <li key={m.id} className={cn("flex flex-col", inbound ? "items-start" : "items-end")}>
                <div dir="auto" className={cn("max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm sm:max-w-[70%]",
                  inbound && "rounded-es-sm bg-muted", note && "rounded-ee-sm border border-dashed border-warning/60 bg-warning/5",
                  !inbound && !note && m.sender_type === "AI" && "rounded-ee-sm bg-accent-soft text-foreground",
                  !inbound && !note && m.sender_type !== "AI" && "rounded-ee-sm bg-primary text-primary-foreground")}>
                  {note && <span className="mb-1 flex items-center gap-1 text-[11px] font-medium text-warning"><Lock className="size-3" />{t("noteBanner")}</span>}
                  {m.body}
                </div>
                <span className="mt-0.5 flex items-center gap-1.5 px-1 text-[10px] text-muted-foreground">
                  {m.sender_type === "AI" ? <><Sparkles className="size-3" />Flow Assistant</> : m.sender_type === "AGENT" ? m.sender_name ?? t("agent") : m.sender_type === "SYSTEM" ? (m.template_key ? t("automationTemplate", { key: m.template_key }) : t("system")) : t("customer")}
                  · {new Date(m.created_at).toLocaleTimeString(locale === "ar" ? "ar-AE" : "en-AE", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Dubai" })}
                  <Delivery m={m} />
                </span>
              </li>
            );
          })}
        </ol>
        <div ref={endRef} />
      </div>

      {canReply ? (
        <form className="border-t border-border p-3" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-md bg-muted p-0.5 text-xs" role="radiogroup" aria-label={t("messageType")}>
              <button type="button" role="radio" aria-checked={mode === "REPLY"} onClick={() => setMode("REPLY")} className={cn("rounded px-2.5 py-1", mode === "REPLY" && "bg-card shadow-xs")}>{t("reply")}</button>
              <button type="button" role="radio" aria-checked={mode === "NOTE"} onClick={() => setMode("NOTE")} className={cn("flex items-center gap-1 rounded px-2.5 py-1", mode === "NOTE" && "bg-card shadow-xs")}><StickyNote className="size-3" />{t("internalNote")}</button>
            </div>
            {mode === "REPLY" && <NativeSelect aria-label={t("templateLabel")} className="h-7 w-48 text-xs" value={template} onChange={(e) => { setTemplate(e.target.value); const t = templates.find((x) => x.key === e.target.value); if (t) setText(""); }}><option value="">{t("noTemplate")}</option>{templates.map((t) => <option key={t.key} value={t.key}>{t.key.replaceAll("_", " ")}</option>)}</NativeSelect>}
            {mode === "REPLY" && <Button type="button" size="sm" variant="ghost" loading={drafting} onClick={async () => {
              setDrafting(true);
              try { const r = await api<{ draft: string; requiresHuman: boolean }>(`/api/conversations/${conversationId}/draft`, { method: "POST", body: {} }); setText(r.draft); setTemplate(""); if (r.requiresHuman) toast.warning(t("draftFlagged")); }
              catch (e) { toastError(e); } finally { setDrafting(false); }
            }}><Sparkles />{t("aiDraft")}</Button>}
          </div>
          {template && <p className="mb-2 rounded-md bg-muted p-2 text-xs text-muted-foreground">{t("templatePreview")} {templates.find((t) => t.key === template)?.body}</p>}
          <div className="flex items-end gap-2">
            <label htmlFor="composer" className="sr-only">{mode === "NOTE" ? t("internalNote") : t("reply")}</label>
            <Textarea id="composer" dir="auto" rows={2} value={text} onChange={(e) => setText(e.target.value)} disabled={!!template} placeholder={mode === "NOTE" ? t("notePlaceholder") : template ? t("templateSelected") : t("replyPlaceholder")} className="min-h-12 resize-none"
              onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } }} />
            <Button type="submit" size="icon" aria-label={t("send")} loading={sending} disabled={!text.trim() && !template}><Send className="rtl:-scale-x-100" /></Button>
          </div>
        </form>
      ) : <p className="border-t border-border p-3 text-xs text-muted-foreground">{t("readOnly")}</p>}
    </div>
  );
}
