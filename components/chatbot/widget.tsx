"use client";
import * as React from "react";
import { MessageCircle, Send, X, Bot, ShieldCheck, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";

type Msg = { id: string; from: "customer" | "clinic" | "staff" | "system"; text: string; failed?: boolean };
const T = {
  en: { title: "Chat with us", subtitle: "Flow Assistant · AI assistant", placeholder: "Type your message…", send: "Send", disclosure: "You're chatting with an AI assistant. It can't give medical advice. A human can join at any time.", privacy: "Please don't share ID numbers, card details or medical records.", typing: "Flow Assistant is typing…", error: "Not sent — tap to retry", qr: ["View services", "Ask about prices", "Book a consultation", "Opening hours", "Contact reception"], qrMsg: ["What services do you offer?", "What are your consultation prices?", "I'd like to book a consultation", "What are your opening hours?", "I'd like to speak to a receptionist"], welcome: (c: string) => `Hello! I'm Flow Assistant, the AI assistant for ${c}. How can I help today?`, staff: "Clinic team", open: "Open chat", close: "Close chat", expired: "Chat session expired." },
  ar: { title: "تحدث معنا", subtitle: "Flow Assistant · مساعد ذكاء اصطناعي", placeholder: "اكتب رسالتك…", send: "إرسال", disclosure: "أنت تتحدث مع مساعد ذكاء اصطناعي لا يقدم نصائح طبية. يمكن لموظف الانضمام في أي وقت.", privacy: "يرجى عدم مشاركة أرقام الهوية أو بيانات البطاقات أو السجلات الطبية.", typing: "المساعد يكتب…", error: "لم يتم الإرسال — اضغط لإعادة المحاولة", qr: ["عرض الخدمات", "الاستفسار عن الأسعار", "حجز استشارة", "ساعات العمل", "التواصل مع الاستقبال"], qrMsg: ["ما هي الخدمات التي تقدمونها؟", "كم سعر الاستشارة؟", "أريد حجز موعد استشارة", "ما هي ساعات العمل؟", "أريد التحدث مع موظف الاستقبال"], welcome: (c: string) => `مرحباً! أنا Flow Assistant، المساعد الذكي لـ${c}. كيف يمكنني مساعدتك؟`, staff: "فريق العيادة", open: "فتح الدردشة", close: "إغلاق الدردشة", expired: "انتهت جلسة الدردشة." },
};

export function ChatWidget({ org, clinicName, embedded = false, initialLocale = "en" }: { org: string; clinicName: string; embedded?: boolean; initialLocale?: "en" | "ar" }) {
  const [open, setOpen] = React.useState(embedded);
  const [locale, setLocale] = React.useState<"en" | "ar">(initialLocale);
  const [token, setToken] = React.useState<string | null>(null);
  const [msgs, setMsgs] = React.useState<Msg[]>([]);
  const [text, setText] = React.useState("");
  const [typing, setTyping] = React.useState(false);
  const [lastAt, setLastAt] = React.useState<string | null>(null);
  const seen = React.useRef(new Set<string>());
  const t = T[locale];
  const endRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [msgs.length, typing]);

  const ensureSession = React.useCallback(async (): Promise<string | null> => {
    if (token) return token;
    let stored: string | null = null;
    try { stored = sessionStorage.getItem(`cf_widget_${org}`); } catch { /* storage blocked */ }
    if (stored) { setToken(stored); return stored; }
    const res = await fetch("/api/chat/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ org, locale }) });
    if (!res.ok) return null;
    const j = await res.json();
    try { sessionStorage.setItem(`cf_widget_${org}`, j.data.token); } catch { /* ignore */ }
    setToken(j.data.token);
    return j.data.token as string;
  }, [token, org, locale]);

  // Poll for staff replies (human agents answering from the inbox).
  React.useEffect(() => {
    if (!open || !token) return;
    const id = setInterval(async () => {
      const res = await fetch(`/api/chat/messages${lastAt ? `?after=${encodeURIComponent(lastAt)}` : ""}`, { headers: { Authorization: `Bearer ${token}` } });
      if (res.status === 401) { try { sessionStorage.removeItem(`cf_widget_${org}`); } catch { /* ignore */ } setToken(null); return; }
      if (!res.ok) return;
      const j = await res.json() as { data: { messages: Array<{ id: string; direction: string; sender_type: string; body: string; created_at: string }> } };
      const fresh = j.data.messages.filter((m) => !seen.current.has(m.id));
      if (j.data.messages.length) setLastAt(j.data.messages[j.data.messages.length - 1]!.created_at);
      fresh.forEach((m) => seen.current.add(m.id));
      const staff = fresh.filter((m) => m.direction === "OUTBOUND" && m.sender_type === "AGENT");
      if (staff.length) setMsgs((x) => [...x, ...staff.map((m) => ({ id: m.id, from: "staff" as const, text: m.body }))]);
    }, 5000);
    return () => clearInterval(id);
  }, [open, token, lastAt, org]);

  const send = async (body: string, retryId?: string) => {
    const msg = body.trim();
    if (!msg) return;
    const id = retryId ?? crypto.randomUUID();
    setMsgs((x) => retryId ? x.map((m) => (m.id === id ? { ...m, failed: false } : m)) : [...x, { id, from: "customer", text: msg }]);
    setText(""); setTyping(true);
    try {
      const tok = await ensureSession();
      if (!tok) throw new Error("session");
      const utm = Object.fromEntries(new URLSearchParams(window.location.search).entries());
      const res = await fetch("/api/chat/message", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` }, body: JSON.stringify({ text: msg, utm: { source: utm.utm_source, medium: utm.utm_medium, campaign: utm.utm_campaign } }) });
      const j = await res.json();
      if (!res.ok) {
        if (res.status === 401) { try { sessionStorage.removeItem(`cf_widget_${org}`); } catch { /* ignore */ } setToken(null); }
        throw new Error(j.error?.message ?? "error");
      }
      // Mark everything up to now as seen so polling doesn't duplicate the AI reply.
      setLastAt(new Date().toISOString());
      if (j.data.reply) setMsgs((x) => [...x, { id: crypto.randomUUID(), from: "clinic", text: j.data.reply }]);
      else if (j.data.humanOwned) setMsgs((x) => [...x, { id: crypto.randomUUID(), from: "system", text: locale === "ar" ? "تم استلام رسالتك. سيرد عليك أحد أعضاء الفريق هنا." : "Message received. A team member will reply here." }]);
    } catch {
      setMsgs((x) => x.map((m) => (m.id === id ? { ...m, failed: true } : m)));
    } finally { setTyping(false); }
  };

  const panel = (
    <section dir={locale === "ar" ? "rtl" : "ltr"} lang={locale} aria-label={t.title} className={cn("flex flex-col overflow-hidden bg-card text-foreground", embedded ? "h-dvh w-full" : "fixed bottom-20 end-4 z-50 h-[min(36rem,calc(100dvh-7rem))] w-[min(24rem,calc(100vw-2rem))] rounded-2xl border border-border shadow-2xl")}>
      <header className="flex items-center gap-3 bg-primary px-4 py-3 text-primary-foreground">
        <span className="flex size-9 items-center justify-center rounded-full bg-white/15"><Bot className="size-5" aria-hidden /></span>
        <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{clinicName}</p><p className="text-xs opacity-80">{t.subtitle}</p></div>
        <select aria-label="Language" value={locale} onChange={(e) => setLocale(e.target.value as "en")} className="rounded-md bg-white/15 px-1.5 py-1 text-xs text-primary-foreground [&>option]:text-foreground"><option value="en">EN</option><option value="ar">ع</option></select>
        {!embedded && <button type="button" onClick={() => setOpen(false)} aria-label={t.close} className="rounded-md p-1 hover:bg-white/15"><X className="size-4" /></button>}
      </header>
      <div className="flex items-start gap-2 border-b border-border bg-accent-soft/60 px-4 py-2 text-[11px] text-muted-foreground"><ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden /><span>{t.disclosure} {t.privacy}</span></div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3" aria-live="polite">
        <div className="max-w-[85%] rounded-2xl rounded-bl-sm bg-muted px-3 py-2 text-sm">{t.welcome(clinicName)}</div>
        {msgs.map((m) => (
          <div key={m.id} className={cn("flex", m.from === "customer" ? "justify-end" : m.from === "system" ? "justify-center" : "justify-start")}>
            {m.failed ? (
              <button type="button" onClick={() => send(m.text, m.id)} className="max-w-[85%] rounded-2xl border border-danger/40 px-3 py-2 text-start text-sm"><span dir="auto">{m.text}</span><span className="mt-1 flex items-center gap-1 text-[11px] text-danger"><RotateCcw className="size-3" />{t.error}</span></button>
            ) : (
              <div dir="auto" className={cn("max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm", m.from === "customer" ? "rounded-br-sm bg-primary text-primary-foreground" : m.from === "system" ? "bg-transparent text-xs text-muted-foreground" : "rounded-bl-sm bg-muted")}>
                {m.from === "staff" && <span className="mb-0.5 block text-[10px] font-semibold text-primary">{t.staff}</span>}{m.text}
              </div>
            )}
          </div>
        ))}
        {typing && <div className="flex items-center gap-1 px-1 text-xs text-muted-foreground" aria-label={t.typing}><span className="cf-typing-dot size-1.5 rounded-full bg-muted-foreground" /><span className="cf-typing-dot size-1.5 rounded-full bg-muted-foreground" /><span className="cf-typing-dot size-1.5 rounded-full bg-muted-foreground" /><span className="ms-1">{t.typing}</span></div>}
        <div ref={endRef} />
      </div>
      <div className="flex gap-1.5 overflow-x-auto border-t border-border px-3 py-2">{t.qr.map((q, i) => <button key={q} type="button" onClick={() => send(t.qrMsg[i]!)} disabled={typing} className="shrink-0 rounded-full border border-border px-2.5 py-1 text-xs hover:bg-muted disabled:opacity-50">{q}</button>)}</div>
      <form className="flex gap-2 border-t border-border p-3" onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <label htmlFor="cfw-input" className="sr-only">{t.placeholder}</label>
        <input id="cfw-input" dir="auto" value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} placeholder={t.placeholder} className="h-10 flex-1 rounded-full border border-input bg-background px-4 text-sm" />
        <button type="submit" disabled={!text.trim() || typing} aria-label={t.send} className="flex size-10 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-50"><Send className="size-4 rtl:-scale-x-100" /></button>
      </form>
    </section>
  );

  if (embedded) return panel;
  return (
    <>
      {open && panel}
      <button type="button" onClick={() => setOpen((o) => !o)} aria-label={open ? t.close : t.open} aria-expanded={open} className="fixed bottom-4 end-4 z-50 flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xl transition-transform hover:scale-105">
        {open ? <X className="size-6" /> : <MessageCircle className="size-6" />}
      </button>
    </>
  );
}
