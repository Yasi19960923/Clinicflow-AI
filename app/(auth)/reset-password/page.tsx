import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { ResetForm } from "@/components/auth/forms";
import { supabaseAuthConfigured } from "@/lib/env";
export async function generateMetadata() {
  return { title: (await getTranslations("auth"))("metaReset") };
}
export default function Page() { return <Suspense><ResetForm sessionRecovery={supabaseAuthConfigured()} /></Suspense>; }
