import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Wordmark } from "@/components/brand/logo";
import { LocaleToggle } from "@/components/shared/locale-toggle";

export const metadata = { robots: { index: false } };

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const t = await getTranslations("auth");
  const ts = await getTranslations("shell");
  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-center bg-[radial-gradient(ellipse_at_top,var(--accent-soft),transparent_60%)] px-4 py-10">
      <div className="absolute end-3 top-3"><LocaleToggle /></div>
      <Link href="/" className="mb-8" aria-label={ts("home")}><Wordmark /></Link>
      <main id="main" className="w-full max-w-sm rounded-xl border border-border bg-card p-6 shadow-sm">{children}</main>
      <p className="mt-6 max-w-sm text-center text-xs text-muted-foreground">{t("footer")}</p>
    </div>
  );
}
