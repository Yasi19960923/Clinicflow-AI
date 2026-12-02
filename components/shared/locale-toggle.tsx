"use client";
import { useLocale } from "next-intl";
import { useRouter } from "next/navigation";
import { Languages } from "lucide-react";
import { Button } from "@/components/ui/button";

export function LocaleToggle() {
  const locale = useLocale();
  const router = useRouter();
  return (
    <Button variant="ghost" size="sm" aria-label={locale === "ar" ? "Switch to English" : "التبديل إلى العربية"} onClick={async () => {
      await fetch("/api/locale", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ locale: locale === "ar" ? "en" : "ar" }) });
      router.refresh();
    }}><Languages />{locale === "ar" ? "English" : "العربية"}</Button>
  );
}
