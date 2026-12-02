import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getSessionUser } from "@/lib/auth/session";
import { Wordmark } from "@/components/brand/logo";
import { LocaleToggle } from "@/components/shared/locale-toggle";
import { OnboardingWizard } from "@/components/onboarding/wizard";

export async function generateMetadata() {
  return { title: (await getTranslations("onboarding"))("metaTitle"), robots: { index: false } };
}

export default async function OnboardingPage() {
  if (!(await getSessionUser())) redirect("/login");
  const t = await getTranslations("onboarding");
  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <div className="flex items-center justify-between"><Wordmark /><LocaleToggle /></div>
      <h1 className="mt-8 text-2xl font-semibold tracking-tight">{t("title")}</h1>
      <p className="mb-6 text-sm text-muted-foreground">{t("subtitle")}</p>
      <main id="main" className="rounded-xl border border-border bg-card p-6"><OnboardingWizard /></main>
    </div>
  );
}
