import Link from "next/link";
import { Wordmark } from "@/components/brand/logo";

export const metadata = { title: "Privacy notice", description: "How the ClinicFlow AI portfolio demo handles data.", alternates: { canonical: "/privacy" } };

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <Link href="/" aria-label="Home"><Wordmark /></Link>
      <h1 className="mt-8 text-3xl font-semibold tracking-tight">Privacy notice</h1>
      <div className="mt-6 space-y-4 text-sm leading-relaxed text-muted-foreground">
        <p><strong className="text-foreground">Portfolio project, synthetic data only.</strong> ClinicFlow AI is an independent engineering portfolio project. “Nova Aesthetic Clinic” and all people, phone numbers, appointments and prices in the demo are fictional. Do not enter real personal or health information.</p>
        <p><strong className="text-foreground">Demo workspaces.</strong> Each visitor receives an isolated, temporary sandbox organization that is deleted automatically after about 4 hours. We store only what you type into the demo, plus a hashed IP address used for rate limiting.</p>
        <p><strong className="text-foreground">AI assistant.</strong> The demo uses a deterministic mock AI provider unless the operator configures an OpenAI key. If configured, requests use <code>store: false</code>; this minimizes application-state storage but does not guarantee zero provider retention.</p>
        <p><strong className="text-foreground">No external messaging.</strong> In demo mode no WhatsApp, email or social messages are sent; delivery states are labeled “simulated”.</p>
        <p><strong className="text-foreground">Cookies.</strong> Strictly necessary cookies only: a signed session cookie, the selected workspace, language and theme.</p>
        <p><strong className="text-foreground">No compliance claims.</strong> This software is not certified under DHA, DoH, MOHAP, HIPAA, GDPR or UAE health-data regulations and must not be used for real patient data without an independent regulatory, privacy, security and clinical assessment.</p>
      </div>
    </div>
  );
}
