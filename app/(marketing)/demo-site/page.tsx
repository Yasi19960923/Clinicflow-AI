import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { MapPin, Clock, Phone } from "lucide-react";
import { getAuthContext } from "@/lib/auth/context";
import { withService } from "@/lib/db";
import { ChatWidget } from "@/components/chatbot/widget";
import { DemoButton } from "@/components/auth/forms";

export async function generateMetadata() {
  return { title: (await getTranslations("marketing"))("demoSiteMeta"), robots: { index: false } };
}
export const dynamic = "force-dynamic";

/** A fictional clinic website with the ClinicFlow chat widget. Uses the visitor's own isolated sandbox tenant. */
export default async function DemoSite() {
  const ctx = await getAuthContext();
  const m = await getTranslations("marketing");
  const locale = (await getLocale()) === "ar" ? "ar" : "en";
  const org = ctx?.org?.isDemo || (ctx?.org && process.env.APP_MODE !== "production") ? ctx.org : null;
  const services = org ? await withService((tx) => tx<{ name: string; description: string }[]>`select name, description from services where organization_id = ${org.organizationId} and is_published and is_active order by name limit 6`) : [];
  return (
    <div className="min-h-dvh bg-[#fbfaf8] text-slate-900">
      <div className="bg-slate-900 px-4 py-2 text-center text-xs text-white">{m("demoSiteBanner")} <Link href="/" className="underline">{m("demoSiteBack")}</Link></div>
      <header dir="ltr" lang="en" className="mx-auto flex max-w-5xl items-center justify-between px-4 py-6"><span className="font-serif text-2xl tracking-wide">NOVA <span className="text-teal-700">Aesthetic Clinic</span></span><nav className="hidden gap-6 text-sm text-slate-600 sm:flex"><span>Treatments</span><span>Our clinics</span><span>Contact</span></nav></header>
      <main id="main" className="mx-auto max-w-5xl px-4 pb-24">
        <section dir="ltr" lang="en" className="grid gap-8 py-10 md:grid-cols-2 md:items-center">
          <div><h1 className="font-serif text-4xl leading-tight">Thoughtful aesthetic and dermatology care in Dubai &amp; Abu Dhabi</h1><p className="mt-4 text-slate-600">Book a consultation with our team. Questions about suitability are always answered by a qualified practitioner during your consultation.</p></div>
          <div className="rounded-2xl bg-teal-700/10 p-6 text-sm text-slate-700"><p className="flex items-center gap-2"><Clock className="size-4" />Mon–Thu 09:00–21:00 · Fri 14:00–21:00 · Sat 10:00–20:00 · Sun 10:00–18:00</p><p className="mt-2 flex items-center gap-2"><MapPin className="size-4" />Jumeirah · Downtown Dubai · Al Reem Island</p><p className="mt-2 flex items-center gap-2"><Phone className="size-4" />+971 4 000 0101 (fictional)</p></div>
        </section>
        {services.length > 0 && <section className="grid gap-4 sm:grid-cols-3">{services.map((s) => <div key={s.name} className="rounded-xl border border-slate-200 bg-white p-4"><h2 className="font-medium">{s.name}</h2><p className="mt-1 text-sm text-slate-600">{s.description}</p></div>)}</section>}
        {!org && <div className="mt-10 rounded-xl border border-slate-200 bg-white p-6 text-center"><p className="mb-3 text-sm text-slate-600">{m("demoSiteStart")}</p><div className="flex justify-center"><DemoButton /></div></div>}
      </main>
      {org && <ChatWidget org={org.slug} clinicName="Nova Aesthetic Clinic" initialLocale={locale} />}
    </div>
  );
}
