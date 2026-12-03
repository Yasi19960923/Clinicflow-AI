import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Wordmark } from "@/components/brand/logo";
import { LocaleToggle } from "@/components/shared/locale-toggle";

export async function generateMetadata() {
  const m = await getTranslations("marketing");
  return { title: m("privacyMetaTitle"), description: m("privacyMetaDescription"), alternates: { canonical: "/privacy" } };
}

export default async function PrivacyPage() {
  const m = await getTranslations("marketing");
  const ts = await getTranslations("shell");
  const sections = m.raw("privacySections") as Array<{ title: string; body: string }>;
  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <div className="flex items-center justify-between"><Link href="/" aria-label={ts("home")}><Wordmark /></Link><LocaleToggle /></div>
      <main id="main">
        <h1 className="mt-8 text-3xl font-semibold tracking-tight">{m("privacyTitle")}</h1>
        <div className="mt-6 space-y-4 text-sm leading-relaxed text-muted-foreground">
          {sections.map((s) => <p key={s.title}><strong className="text-foreground">{s.title}</strong> {s.body}</p>)}
        </div>
      </main>
    </div>
  );
}
