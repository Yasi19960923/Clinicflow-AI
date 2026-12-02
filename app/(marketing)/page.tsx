import Link from "next/link";
import { getTranslations } from "next-intl/server";
import {
  ArrowRight, Bot, CalendarCheck, CheckCircle2, Clock, GitBranch, Headset, Inbox, Lock, MessageCircle, MessagesSquare, Repeat, ShieldCheck, Sparkles, Users, Workflow, XCircle,
} from "lucide-react";
import { Wordmark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DemoButton } from "@/components/auth/forms";
import { LocaleToggle } from "@/components/shared/locale-toggle";
import { env } from "@/lib/env";

export const metadata = {
  title: { absolute: "ClinicFlow AI — AI customer service, CRM & appointment automation for clinics" },
  description: "Automate patient communication across WhatsApp and website chat, manage leads in a clinic CRM, and book consultations with an AI assistant that hands clinical questions to humans. Portfolio project with synthetic data.",
  alternates: { canonical: "/" },
};

const capabilities = [
  { icon: MessagesSquare, title: "Omnichannel inbox", body: "WhatsApp, website chat, email, Instagram and Facebook in one three-column inbox with AI drafts, notes and assignment." },
  { icon: Bot, title: "Flow Assistant (AI)", body: "Answers administrative FAQs from approved knowledge only, quotes approved prices, and books consultations after explicit confirmation." },
  { icon: Users, title: "Clinic CRM", body: "Lead pipeline with explainable engagement scoring, stage history, duplicate detection, CSV import/export and follow-up tasks." },
  { icon: CalendarCheck, title: "Booking engine", body: "Provider availability, buffers, holidays and database-enforced double-booking protection, with atomic rescheduling." },
  { icon: Workflow, title: "n8n automations", body: "Twelve importable workflows plus a built-in executor: reminders, follow-ups, no-show recovery, handovers and failure recovery." },
  { icon: ShieldCheck, title: "Tenant isolation", body: "PostgreSQL Row Level Security on every table, composite tenant foreign keys and server-side permission checks." },
];

const problems = [
  { icon: Clock, title: "Slow replies lose consultations", body: "Inquiries arrive on WhatsApp at 11pm and wait until reception opens." },
  { icon: Repeat, title: "Repetitive questions", body: "Prices, opening hours and locations consume most front-desk time." },
  { icon: XCircle, title: "Missed follow-ups and no-shows", body: "Interested leads go cold and reminders are sent manually, if at all." },
  { icon: Inbox, title: "Scattered channels", body: "Website, WhatsApp, Instagram and email live in separate apps with no shared history." },
];

const steps = [
  { n: "1", title: "Customer asks", body: "A message arrives on WhatsApp or the website widget. The webhook is signature-verified and de-duplicated." },
  { n: "2", title: "Safety first", body: "Deterministic rules detect urgent, clinical and prompt-injection messages before any AI call." },
  { n: "3", title: "AI answers from approved data", body: "Flow Assistant uses scoped tools — knowledge base, services, availability — never free-form database access." },
  { n: "4", title: "Server confirms bookings", body: "Bookings execute only after an explicit YES, inside a transaction protected by an exclusion constraint." },
  { n: "5", title: "Automations take over", body: "Confirmation, reminders, calendar sync and CRM updates run as idempotent, retryable jobs." },
];

const faqs = [
  { q: "Is this used by a real clinic?", a: "No. ClinicFlow AI is an independent portfolio project. Nova Aesthetic Clinic is fictional and every record in the demo is synthetic." },
  { q: "Does the AI give medical advice?", a: "No. It handles administrative tasks only. Clinical, medication, suitability and urgent questions are routed to humans with fixed safety replies, enforced by deterministic rules rather than the model." },
  { q: "Does the demo send real WhatsApp messages?", a: "No. Demo mode uses a WhatsApp simulator that exercises the same webhook parser and pipeline as the live adapter. Live messaging is disabled by default." },
  { q: "Which integrations are live?", a: "None are live-tested in this build. WhatsApp Cloud API, OpenAI, email, calendar and CRM adapters are implemented with mock providers; docs/integrations.md lists each status honestly." },
  { q: "Is it compliant with UAE health-data regulations?", a: "No compliance is claimed. Real patient use would require an independent regulatory, privacy, security and clinical assessment (see the privacy documentation)." },
];

export default async function LandingPage() {
  const t = await getTranslations("landing");
  const repo = env().GITHUB_REPOSITORY_URL;
  const validRepo = repo && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(repo) ? repo : null;
  const jsonLd = {
    "@context": "https://schema.org", "@type": "SoftwareApplication", name: "ClinicFlow AI", applicationCategory: "BusinessApplication", operatingSystem: "Web",
    description: "AI-powered healthcare customer communication, CRM, appointment management and automation (portfolio project).",
  };
  return (
    <div className="min-h-dvh">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <header className="sticky top-0 z-40 border-b border-border/70 bg-background/85 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4">
          <Link href="/" aria-label="ClinicFlow AI home"><Wordmark /></Link>
          <nav aria-label="Marketing" className="ms-6 hidden gap-5 text-sm text-muted-foreground md:flex">
            <a href="#capabilities" className="hover:text-foreground">Capabilities</a><a href="#how" className="hover:text-foreground">How it works</a>
            <a href="#security" className="hover:text-foreground">Security</a><a href="#faq" className="hover:text-foreground">FAQ</a>
          </nav>
          <div className="ms-auto flex items-center gap-2">
            <LocaleToggle />
            <Button variant="ghost" size="sm" asChild><Link href="/login">Sign in</Link></Button>
          </div>
        </div>
      </header>

      <main id="main">
        <section className="relative overflow-hidden">
          <div className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_80%_60%_at_50%_-10%,var(--accent-soft),transparent)]" />
          <div className="mx-auto grid max-w-6xl gap-10 px-4 pb-16 pt-14 lg:grid-cols-[1.05fr_1fr] lg:items-center lg:pt-20">
            <div>
              <Badge tone="primary" className="mb-4">Connect. Automate. Convert.</Badge>
              <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl">{t("heroTitle")}</h1>
              <p className="mt-4 max-w-xl text-lg text-muted-foreground text-pretty">{t("heroSubtitle")}</p>
              <div className="mt-7 flex flex-wrap items-start gap-3">
                <DemoButton size="lg" />
                {validRepo && <Button variant="outline" size="lg" asChild><a href={validRepo} rel="noopener noreferrer" target="_blank"><GitBranch />{t("ctaGithub")}</a></Button>}
              </div>
              <p className="mt-4 text-xs text-muted-foreground">{t("portfolioNote")} Each visitor gets an isolated sandbox that expires after 4 hours.</p>
            </div>
            <ProductPreview />
          </div>
        </section>

        <section aria-labelledby="problems" className="border-y border-border bg-card/60">
          <div className="mx-auto max-w-6xl px-4 py-14">
            <h2 id="problems" className="text-2xl font-semibold tracking-tight">The front desk is the bottleneck</h2>
            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {problems.map((p) => (
                <div key={p.title} className="rounded-lg border border-border bg-card p-4"><p.icon className="size-5 text-warning" aria-hidden /><h3 className="mt-3 text-sm font-semibold">{p.title}</h3><p className="mt-1 text-sm text-muted-foreground">{p.body}</p></div>
              ))}
            </div>
          </div>
        </section>

        <section id="capabilities" aria-labelledby="cap-title" className="mx-auto max-w-6xl px-4 py-16">
          <h2 id="cap-title" className="text-2xl font-semibold tracking-tight">One connected workspace</h2>
          <p className="mt-2 max-w-2xl text-muted-foreground">Every capability below is implemented in this repository and works in the demo with mock providers.</p>
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {capabilities.map((c) => (
              <div key={c.title} className="rounded-lg border border-border bg-card p-5"><div className="flex size-9 items-center justify-center rounded-md bg-accent-soft text-primary"><c.icon className="size-5" aria-hidden /></div><h3 className="mt-3 font-semibold">{c.title}</h3><p className="mt-1 text-sm text-muted-foreground">{c.body}</p></div>
            ))}
          </div>
        </section>

        <section id="how" aria-labelledby="how-title" className="border-y border-border bg-card/60">
          <div className="mx-auto max-w-6xl px-4 py-16">
            <h2 id="how-title" className="text-2xl font-semibold tracking-tight">How ClinicFlow AI works</h2>
            <ol className="mt-8 grid gap-4 md:grid-cols-5">
              {steps.map((s) => (
                <li key={s.n} className="relative rounded-lg border border-border bg-card p-4"><span className="flex size-7 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{s.n}</span><h3 className="mt-3 text-sm font-semibold">{s.title}</h3><p className="mt-1 text-xs text-muted-foreground">{s.body}</p></li>
              ))}
            </ol>
          </div>
        </section>

        <section aria-labelledby="ai-title" className="mx-auto grid max-w-6xl gap-10 px-4 py-16 lg:grid-cols-2 lg:items-center">
          <div>
            <h2 id="ai-title" className="text-2xl font-semibold tracking-tight">An AI assistant that knows its limits</h2>
            <ul className="mt-6 space-y-3 text-sm">
              {["Identifies itself as an AI in every new conversation", "Quotes only approved prices from the service catalog", "Never confirms a booking the backend hasn't confirmed", "Routes clinical and urgent questions to humans with fixed safety replies", "Ignores prompt-injection attempts in messages and documents", "Replies in English or Arabic"].map((x) => (
                <li key={x} className="flex gap-2"><CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />{x}</li>
              ))}
            </ul>
          </div>
          <div className="rounded-xl border border-border bg-card p-4 shadow-sm" aria-label="Example conversation">
            <ChatBubble side="in">Is laser hair removal safe during pregnancy?</ChatBubble>
            <ChatBubble side="out">I&apos;m an AI assistant, so I can&apos;t give medical advice or assess whether a treatment is suitable for you. I&apos;ve asked a member of our clinical team to follow up with you.</ChatBubble>
            <div className="my-2 flex items-center gap-2 text-xs text-warning"><Headset className="size-3.5" />Handover created · AI paused for this conversation</div>
            <ChatBubble side="in">How much is a dermatology consultation?</ChatBubble>
            <ChatBubble side="out">A Dermatology Consultation is AED 350 (approved clinic price). Would you like me to check available times?</ChatBubble>
          </div>
        </section>

        <section aria-labelledby="auto-title" className="border-y border-border bg-card/60">
          <div className="mx-auto max-w-6xl px-4 py-16">
            <h2 id="auto-title" className="text-2xl font-semibold tracking-tight">Automation workflows</h2>
            <div className="mt-6 flex flex-wrap gap-2">
              {["Incoming WhatsApp message", "Website lead capture", "Booking confirmation", "24h & 2h reminders", "Rescheduling", "Lead follow-up", "No-show recovery", "AI human handover", "Daily operations summary", "Failure recovery", "Contact opt-out", "Knowledge sync"].map((w, i) => (
                <span key={w} className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-sm"><span className="font-mono text-xs text-muted-foreground">{String(i + 1).padStart(2, "0")}</span>{w}</span>
              ))}
            </div>
            <p className="mt-4 text-sm text-muted-foreground">Each workflow ships as importable n8n JSON and runs on the built-in executor when n8n isn&apos;t connected — with real execution history, retries with backoff and a dead-letter queue.</p>
          </div>
        </section>

        <section id="security" aria-labelledby="sec-title" className="mx-auto max-w-6xl px-4 py-16">
          <h2 id="sec-title" className="text-2xl font-semibold tracking-tight">Security and privacy approach</h2>
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {[
              { icon: Lock, t: "Defense in depth", b: "Server-side permission checks plus deny-by-default RLS on every tenant table. Client-supplied organization IDs are never trusted." },
              { icon: ShieldCheck, t: "Verified webhooks", b: "X-Hub-Signature-256 over the raw body, timing-safe comparison, dedup keys, idempotent status processing." },
              { icon: MessageCircle, t: "Synthetic data only", b: "Live messaging and real patient data are disabled by default. No healthcare compliance certification is claimed." },
            ].map((s) => <div key={s.t} className="rounded-lg border border-border bg-card p-5"><s.icon className="size-5 text-primary" aria-hidden /><h3 className="mt-3 font-semibold">{s.t}</h3><p className="mt-1 text-sm text-muted-foreground">{s.b}</p></div>)}
          </div>
        </section>

        <section id="faq" aria-labelledby="faq-title" className="border-t border-border bg-card/60">
          <div className="mx-auto max-w-3xl px-4 py-16">
            <h2 id="faq-title" className="text-2xl font-semibold tracking-tight">FAQ</h2>
            <div className="mt-6 divide-y divide-border rounded-lg border border-border bg-card">
              {faqs.map((f) => (
                <details key={f.q} className="group p-4"><summary className="cursor-pointer list-none font-medium marker:hidden">{f.q}</summary><p className="mt-2 text-sm text-muted-foreground">{f.a}</p></details>
              ))}
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-16 text-center">
          <h2 className="text-2xl font-semibold tracking-tight">See the full journey in two minutes</h2>
          <p className="mx-auto mt-2 max-w-xl text-muted-foreground">Send a simulated WhatsApp message, watch Flow Assistant book a consultation, and follow the reminder workflow.</p>
          <div className="mt-6 flex justify-center"><DemoButton size="lg" /></div>
          <p className="mt-3 text-sm"><Link href="/demo-site" className="inline-flex items-center gap-1 text-primary hover:underline">Try the website chat widget on a fictional clinic site <ArrowRight className="size-4 rtl:rotate-180" /></Link></p>
        </section>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-8 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <Wordmark />
          <p>Independent portfolio project · Nova Aesthetic Clinic is fictional · All data synthetic · Not for real patient use.</p>
          <nav aria-label="Footer" className="flex gap-4"><Link href="/privacy" className="hover:text-foreground">Privacy</Link><Link href="/login" className="hover:text-foreground">Sign in</Link></nav>
        </div>
      </footer>
    </div>
  );
}

function ChatBubble({ side, children }: { side: "in" | "out"; children: React.ReactNode }) {
  return <div className={`my-1.5 max-w-[85%] rounded-2xl px-3 py-2 text-sm ${side === "in" ? "bg-muted" : "ms-auto bg-primary text-primary-foreground"}`}>{children}</div>;
}

/** Static preview built from the same UI primitives as the real inbox (not a screenshot of nonexistent features). */
function ProductPreview() {
  const rows = [["Mariam Al Suwaidi", "WhatsApp", "Booked laser consultation", "Booked"], ["Rohan Patel", "Website", "Asked about dermatology prices", "AI replied"], ["Hessa Al Ketbi", "WhatsApp", "Clinical question", "Handover"], ["Emma Walker", "Instagram", "Opening hours (Arabic)", "Resolved"]];
  return (
    <div className="rounded-xl border border-border bg-card shadow-xl shadow-primary/5" aria-label="Product preview: inbox">
      <div className="flex items-center gap-1.5 border-b border-border px-3 py-2"><span className="size-2.5 rounded-full bg-danger/60" /><span className="size-2.5 rounded-full bg-warning/60" /><span className="size-2.5 rounded-full bg-success/60" /><span className="ms-3 text-xs text-muted-foreground">Inbox · Nova Aesthetic Clinic (fictional)</span></div>
      <ul className="divide-y divide-border">
        {rows.map(([name, ch, preview, st]) => (
          <li key={name} className="flex items-center gap-3 px-4 py-3">
            <span className="flex size-8 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-primary">{name!.split(" ").map((w) => w[0]).slice(0, 2).join("")}</span>
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{name}</span><span className="block truncate text-xs text-muted-foreground">{ch} · {preview}</span></span>
            <Badge tone={st === "Handover" ? "warning" : st === "Booked" ? "success" : st === "Resolved" ? "neutral" : "primary"}>{st}</Badge>
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-2 border-t border-border p-3 text-xs text-muted-foreground"><Sparkles className="size-3.5 text-primary" />Flow Assistant drafted 3 replies · 1 handover awaiting a clinician</div>
    </div>
  );
}
