"use client";
import { useTranslations } from "next-intl";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useTranslations("errors");
  const c = useTranslations("common");
  return (
    <main id="main" role="alert" className="flex min-h-[60dvh] flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-xl font-semibold">{t("pageTitle")}</h1>
      <p className="max-w-md text-sm text-muted-foreground">{t("pageBody")} {error.digest ? t("reference", { ref: error.digest }) : ""}</p>
      <button type="button" onClick={reset} className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted">{c("tryAgain")}</button>
    </main>
  );
}
