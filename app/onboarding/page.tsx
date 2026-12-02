import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/session";
import { Wordmark } from "@/components/brand/logo";
import { OnboardingWizard } from "@/components/onboarding/wizard";

export const metadata = { title: "Set up your clinic", robots: { index: false } };

export default async function OnboardingPage() {
  if (!(await getSessionUser())) redirect("/login");
  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <Wordmark />
      <h1 className="mt-8 text-2xl font-semibold tracking-tight">Set up your clinic workspace</h1>
      <p className="mb-6 text-sm text-muted-foreground">Eight quick steps. You can change everything later in Settings.</p>
      <main id="main" className="rounded-xl border border-border bg-card p-6"><OnboardingWizard /></main>
    </div>
  );
}
