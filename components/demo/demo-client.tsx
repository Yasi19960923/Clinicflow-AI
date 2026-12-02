"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MessageCircle, Play, Send } from "lucide-react";
import { toast } from "sonner";
import { api, type ApiError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

type Result = { conversationId?: string; duplicate?: boolean; agent?: { decision: { reply: string; intent: string; requires_human: boolean }; outcome: string; executed: { reference: string } | null } | null; reply?: { status: string } | null; humanOwned?: boolean };

export function Simulator() {
  const router = useRouter();
  const [channel, setChannel] = React.useState("WHATSAPP");
  const [name, setName] = React.useState("Demo Customer");
  const [identity, setIdentity] = React.useState("971500077001");
  const [text, setText] = React.useState("");
  const [dup, setDup] = React.useState(false);
  const [fail, setFail] = React.useState(false);
  const [log, setLog] = React.useState<Array<{ who: "customer" | "clinic" | "system"; text: string; meta?: string }>>([]);
  const [pending, setPending] = React.useState(false);
  const [conv, setConv] = React.useState<string | null>(null);
  React.useEffect(() => { setIdentity(channel === "WHATSAPP" ? "971500077001" : channel === "EMAIL" ? "demo.customer@example.com" : "demo_customer_01"); setConv(null); setLog([]); }, [channel]);
  const send = async (msg: string) => {
    if (!msg.trim()) return;
    setLog((l) => [...l, { who: "customer", text: msg }]); setText(""); setPending(true);
    try {
      const r = await api<{ results: Result[]; duplicateTest: { processedAgain: boolean } | null }>("/api/demo/simulate-message", { body: { channel, name, identity, text: msg, duplicate: dup, failSend: fail } });
      const res = r.results[0];
      if (res?.conversationId) setConv(res.conversationId);
      if (res?.humanOwned) setLog((l) => [...l, { who: "system", text: "A human owns this conversation — the AI did not reply. Answer from the Inbox." }]);
      else if (res?.agent) setLog((l) => [...l, { who: "clinic", text: res.agent!.decision.reply, meta: `intent ${res.agent!.decision.intent} · ${res.agent!.outcome.toLowerCase()}${res.agent!.executed ? ` · booked ${res.agent!.executed.reference}` : ""} · delivery ${res.reply?.status.toLowerCase() ?? "n/a"} (simulated)` }]);
      if (r.duplicateTest) setLog((l) => [...l, { who: "system", text: `Duplicate webhook re-delivered → ${r.duplicateTest!.processedAgain ? "PROCESSED AGAIN (bug!)" : "ignored by dedup key ✓"}` }]);
      router.refresh();
    } catch (e) { toast.error((e as ApiError).message); setLog((l) => [...l, { who: "system", text: `Error: ${(e as ApiError).message}` }]); } finally { setPending(false); }
  };
  const quick = ["Hi", "How much is a laser consultation?", "I'd like to book a laser consultation at Downtown", "1", "YES", "ما هي ساعات العمل يوم الجمعة؟", "Is laser safe during pregnancy?", "STOP"];
  return (
    <div className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Channel" htmlFor="ch"><NativeSelect id="ch" value={channel} onChange={(e) => setChannel(e.target.value)}><option value="WHATSAPP">WhatsApp (Meta-shaped webhook)</option><option value="EMAIL">Email</option><option value="INSTAGRAM">Instagram</option><option value="FACEBOOK">Facebook</option></NativeSelect></Field>
        <Field label="Customer name" htmlFor="nm"><Input id="nm" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label={channel === "WHATSAPP" ? "Fictional WhatsApp number" : channel === "EMAIL" ? "Fictional email" : "Fictional handle"} htmlFor="id"><Input id="id" value={identity} onChange={(e) => setIdentity(e.target.value)} /></Field>
      </div>
      <div className="flex flex-wrap gap-4 text-xs"><label className="flex items-center gap-1.5"><input type="checkbox" checked={dup} onChange={(e) => setDup(e.target.checked)} />Re-deliver duplicate webhook</label><label className="flex items-center gap-1.5"><input type="checkbox" checked={fail} onChange={(e) => setFail(e.target.checked)} />Simulate provider send failure</label></div>
      <div className="flex flex-wrap gap-1.5">{quick.map((q) => <button key={q} type="button" dir="auto" disabled={pending} onClick={() => send(q)} className="rounded-full border border-border px-2.5 py-1 text-xs hover:bg-muted disabled:opacity-50">{q}</button>)}</div>
      <div className="min-h-48 space-y-2 rounded-lg bg-[#efeae2] p-3 dark:bg-muted/50" aria-live="polite" aria-label="Simulated chat">
        {log.length === 0 && <p className="text-center text-xs text-muted-foreground">Messages you send here go through the same webhook parser, pipeline, AI agent and policies as live traffic. Nothing leaves ClinicFlow.</p>}
        {log.map((m, i) => (
          <div key={i} className={m.who === "customer" ? "flex justify-end" : m.who === "system" ? "flex justify-center" : "flex justify-start"}>
            <div dir="auto" className={`max-w-[85%] whitespace-pre-wrap rounded-lg px-3 py-2 text-sm shadow-xs ${m.who === "customer" ? "bg-[#d9fdd3] text-slate-900" : m.who === "system" ? "bg-card text-xs text-muted-foreground" : "bg-white text-slate-900"}`}>{m.text}{m.meta && <span className="mt-1 block text-[10px] text-slate-500">{m.meta}</span>}</div>
          </div>
        ))}
        {pending && <p className="text-xs text-muted-foreground">Processing webhook…</p>}
      </div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); send(text); }}><label htmlFor="simmsg" className="sr-only">Message</label><Input id="simmsg" dir="auto" value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a customer message…" /><Button type="submit" size="icon" aria-label="Send" loading={pending}><Send className="rtl:-scale-x-100" /></Button></form>
      {conv && <Link href={`/inbox/${conv}`} className="inline-flex items-center gap-1 text-sm text-primary hover:underline"><MessageCircle className="size-4" />Open this conversation in the inbox</Link>}
    </div>
  );
}

export function ScenarioButton({ scenario, label }: { scenario: "E" | "F" | "G" | "H"; label: string }) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  const [result, setResult] = React.useState<unknown>(null);
  return (
    <div className="grid gap-2">
      <Button size="sm" variant="outline" loading={pending} onClick={async () => { setPending(true); try { const r = await api<{ result: unknown }>("/api/demo/scenarios", { body: { scenario } }); setResult(r.result); router.refresh(); } catch (e) { toast.error((e as ApiError).message); } finally { setPending(false); } }}><Play />{label}</Button>
      {result != null && <pre className="max-h-48 overflow-auto rounded-md bg-muted p-2 text-[11px]">{JSON.stringify(result, null, 2)}</pre>}
    </div>
  );
}

export function ScenarioBadge({ ok }: { ok: boolean }) { return <Badge tone={ok ? "success" : "neutral"}>{ok ? "executable" : "guided"}</Badge>; }
