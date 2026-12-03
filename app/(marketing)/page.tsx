import Link from "next/link";
import { headers } from "next/headers";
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

export async function generateMetadata() {
  const t = await getTranslations("marketing");
  return { title: { absolute: t("metaTitle") }, description: t("metaDescription"), alternates: { canonical: "/" } };
}

type Item = { title: string; body: string };
const PROBLEM_ICONS = [Clock, Repeat, XCircle, Inbox];
const CAPABILITY_ICONS = [MessagesSquare, Bot, Users, CalendarCheck, Workflow, ShieldCheck];
const SECURITY_ICONS = [Lock, ShieldCheck, MessageCircle];

export default async function LandingPage() {
  const t = await getTranslations("landing");
  const m = await getTranslations("marketing");
  const tb = await getTranslations("brand");
  const ts = await getTranslations("shell");
  // Per-request CSP nonce set by proxy.ts; inline scripts without it are blocked.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const repo = env().GITHUB_REPOSITORY_URL;
  const validRepo = repo && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(repo) ? repo : null;
  const jsonLd = {
    "@context": "https://schema.org", "@type": "SoftwareApplication", name: "ClinicFlow AI", applicationCategory: "BusinessApplication", operatingSystem: "Web",
    description: m("jsonLdDescription"),
  };
  const problems = m.raw("problems") as Item[];
  const capabilities = m.raw("capabilities") as Item[];
  const steps = m.raw("steps") as Item[];
  const security = m.raw("security") as Item[];
  const faqs = m.raw("faqs") as Array<{ q: string; a: string }>;
  return (
    <div className="min-h-dvh">
      <script type="application/ld+json" nonce={nonce} dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <header className="sticky top-0 z-40 border-b border-border/70 bg-background/85 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4">
          <Link href="/" aria-label={ts("home")}><Wordmark /></Link>
          <nav aria-label={m("nav")} className="ms-6 hidden gap-5 text-sm text-muted-foreground md:flex">
            <a href="#capabilities" className="hover:text-foreground">{m("navCapabilities")}</a><a href="#how" className="hover:text-foreground">{m("navHow")}</a>
            <a href="#security" className="hover:text-foreground">{m("navSecurity")}</a><a href="#faq" className="hover:text-foreground">{m("navFaq")}</a>
          </nav>
          <div className="ms-auto flex items-center gap-2">
            <LocaleToggle />
            <Button variant="ghost" size="sm" asChild><Link href="/login">{m("signIn")}</Link></Button>
          </div>
        </div>
      </header>

      <main id="main">
        <section className="relative overflow-hidden">
          <div className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_80%_60%_at_50%_-10%,var(--accent-soft),transparent)]" />
          <div className="mx-auto grid max-w-6xl gap-10 px-4 pb-16 pt-14 lg:grid-cols-[1.05fr_1fr] lg:items-center lg:pt-20">
            <div>
              <Badge tone="primary" className="mb-4">{tb("tagline")}</Badge>
              <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl">{t("heroTitle")}</h1>
              <p className="mt-4 max-w-xl text-lg text-muted-foreground text-pretty">{t("heroSubtitle")}</p>
              <div className="mt-7 flex flex-wrap items-start gap-3">
                <DemoButton size="lg" />
                {validRepo && <Button variant="outline" size="lg" asChild><a href={validRepo} rel="noopener noreferrer" target="_blank"><GitBranch />{t("ctaGithub")}</a></Button>}
              </div>
              <p className="mt-4 text-xs text-muted-foreground">{t("portfolioNote")} {m("sandboxNote")}</p>
            </div>
            <ProductPreview />
          </div>
        </section>

        <section aria-labelledby="problems" className="border-y border-border bg-card/60">
          <div className="mx-auto max-w-6xl px-4 py-14">
            <h2 id="problems" className="text-2xl font-semibold tracking-tight">{m("problemsTitle")}</h2>
            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {problems.map((p, i) => {
                const Icon = PROBLEM_ICONS[i] ?? Clock;
                return <div key={p.title} className="rounded-lg border border-border bg-card p-4"><Icon className="size-5 text-warning" aria-hidden /><h3 className="mt-3 text-sm font-semibold">{p.title}</h3><p className="mt-1 text-sm text-muted-foreground">{p.body}</p></div>;
              })}
            </div>
          </div>
        </section>

        <section id="capabilities" aria-labelledby="cap-title" className="mx-auto max-w-6xl px-4 py-16">
          <h2 id="cap-title" className="text-2xl font-semibold tracking-tight">{m("capTitle")}</h2>
          <p className="mt-2 max-w-2xl text-muted-foreground">{m("capSubtitle")}</p>
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {capabilities.map((c, i) => {
              const Icon = CAPABILITY_ICONS[i] ?? Bot;
              return <div key={c.title} className="rounded-lg border border-border bg-card p-5"><div className="flex size-9 items-center justify-center rounded-md bg-accent-soft text-primary"><Icon className="size-5" aria-hidden /></div><h3 className="mt-3 font-semibold">{c.title}</h3><p className="mt-1 text-sm text-muted-foreground">{c.body}</p></div>;
            })}
          </div>
        </section>

        <section id="how" aria-labelledby="how-title" className="border-y border-border bg-card/60">
          <div className="mx-auto max-w-6xl px-4 py-16">
            <h2 id="how-title" className="text-2xl font-semibold tracking-tight">{m("howTitle")}</h2>
            <ol className="mt-8 grid gap-4 md:grid-cols-5">
              {steps.map((s, i) => (
                <li key={s.title} className="relative rounded-lg border border-border bg-card p-4"><span className="flex size-7 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{i + 1}</span><h3 className="mt-3 text-sm font-semibold">{s.title}</h3><p className="mt-1 text-xs text-muted-foreground">{s.body}</p></li>
              ))}
            </ol>
          </div>
        </section>

        <section aria-labelledby="ai-title" className="mx-auto grid max-w-6xl gap-10 px-4 py-16 lg:grid-cols-2 lg:items-center">
          <div>
            <h2 id="ai-title" className="text-2xl font-semibold tracking-tight">{m("aiTitle")}</h2>
            <ul className="mt-6 space-y-3 text-sm">
              {(m.raw("aiPoints") as string[]).map((x) => (
                <li key={x} className="flex gap-2"><CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />{x}</li>
              ))}
            </ul>
          </div>
          <div className="rounded-xl border border-border bg-card p-4 shadow-sm" role="group" aria-label={m("exampleLabel")}>
            <ChatBubble side="in">{m("example1")}</ChatBubble>
            <ChatBubble side="out">{m("example2")}</ChatBubble>
            <div className="my-2 flex items-center gap-2 text-xs text-warning"><Headset className="size-3.5" />{m("exampleHandover")}</div>
            <ChatBubble side="in">{m("example3")}</ChatBubble>
            <ChatBubble side="out">{m("example4")}</ChatBubble>
          </div>
        </section>

        <section aria-labelledby="auto-title" className="border-y border-border bg-card/60">
          <div className="mx-auto max-w-6xl px-4 py-16">
            <h2 id="auto-title" className="text-2xl font-semibold tracking-tight">{m("autoTitle")}</h2>
            <div className="mt-6 flex flex-wrap gap-2">
              {(m.raw("workflows") as string[]).map((w, i) => (
                <span key={w} className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-sm"><span className="font-mono text-xs text-muted-foreground">{String(i + 1).padStart(2, "0")}</span>{w}</span>
              ))}
            </div>
            <p className="mt-4 text-sm text-muted-foreground">{m("autoNote")}</p>
          </div>
        </section>

        <section id="security" aria-labelledby="sec-title" className="mx-auto max-w-6xl px-4 py-16">
          <h2 id="sec-title" className="text-2xl font-semibold tracking-tight">{m("secTitle")}</h2>
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {security.map((s, i) => {
              const Icon = SECURITY_ICONS[i] ?? Lock;
              return <div key={s.title} className="rounded-lg border border-border bg-card p-5"><Icon className="size-5 text-primary" aria-hidden /><h3 className="mt-3 font-semibold">{s.title}</h3><p className="mt-1 text-sm text-muted-foreground">{s.body}</p></div>;
            })}
          </div>
        </section>

        <section id="faq" aria-labelledby="faq-title" className="border-t border-border bg-card/60">
          <div className="mx-auto max-w-3xl px-4 py-16">
            <h2 id="faq-title" className="text-2xl font-semibold tracking-tight">{m("faqTitle")}</h2>
            <div className="mt-6 divide-y divide-border rounded-lg border border-border bg-card">
              {faqs.map((f) => (
                <details key={f.q} className="group p-4"><summary className="cursor-pointer list-none font-medium marker:hidden">{f.q}</summary><p className="mt-2 text-sm text-muted-foreground">{f.a}</p></details>
              ))}
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-16 text-center">
          <h2 className="text-2xl font-semibold tracking-tight">{m("ctaTitle")}</h2>
          <p className="mx-auto mt-2 max-w-xl text-muted-foreground">{m("ctaBody")}</p>
          <div className="mt-6 flex justify-center"><DemoButton size="lg" /></div>
          <p className="mt-3 text-sm"><Link href="/demo-site" className="inline-flex items-center gap-1 text-primary hover:underline">{m("ctaWidget")} <ArrowRight className="size-4 rtl:rotate-180" /></Link></p>
        </section>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-8 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <Wordmark />
          <p>{m("footerNote")}</p>
          <nav aria-label={m("footerNav")} className="flex gap-4"><Link href="/privacy" className="hover:text-foreground">{m("privacy")}</Link><Link href="/login" className="hover:text-foreground">{m("signIn")}</Link></nav>
        </div>
      </footer>
    </div>
  );
}

function ChatBubble({ side, children }: { side: "in" | "out"; children: React.ReactNode }) {
  return <div dir="auto" className={`my-1.5 max-w-[85%] rounded-2xl px-3 py-2 text-sm ${side === "in" ? "bg-muted" : "ms-auto bg-primary text-primary-foreground"}`}>{children}</div>;
}

/** Static preview built from the same UI primitives as the real inbox (not a screenshot of nonexistent features). */
async function ProductPreview() {
  const m = await getTranslations("marketing");
  const rows = m.raw("previewRows") as Array<{ name: string; channel: string; preview: string; status: string; tone: "success" | "primary" | "warning" | "neutral" }>;
  return (
    <div className="rounded-xl border border-border bg-card shadow-xl shadow-primary/5" role="group" aria-label={m("previewLabel")}>
      <div className="flex items-center gap-1.5 border-b border-border px-3 py-2"><span className="size-2.5 rounded-full bg-danger/60" /><span className="size-2.5 rounded-full bg-warning/60" /><span className="size-2.5 rounded-full bg-success/60" /><span className="ms-3 text-xs text-muted-foreground">{m("previewHeader")}</span></div>
      <ul className="divide-y divide-border">
        {rows.map((r) => (
          <li key={r.name} className="flex items-center gap-3 px-4 py-3">
            <span className="flex size-8 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-primary">{r.name.split(" ").map((w) => w[0]).slice(0, 2).join("")}</span>
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{r.name}</span><span className="block truncate text-xs text-muted-foreground">{r.channel} · {r.preview}</span></span>
            <Badge tone={r.tone}>{r.status}</Badge>
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-2 border-t border-border p-3 text-xs text-muted-foreground"><Sparkles className="size-3.5 text-primary" />{m("previewFooter")}</div>
    </div>
  );
}
