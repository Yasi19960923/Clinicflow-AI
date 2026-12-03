"use client";
import * as React from "react";
import { useLocale, useTranslations } from "next-intl";
import { registerErrorTranslator } from "@/lib/api/client";

/** Registers the `errors` translator for non-hook code (API error toasts). Renders nothing. */
export function I18nBridge() {
  const locale = useLocale();
  const t = useTranslations("errors");
  React.useEffect(() => {
    registerErrorTranslator({ locale, t: (k, v) => t(k, v), has: (k) => t.has(k) });
    return () => registerErrorTranslator(null);
  }, [locale, t]);
  return null;
}
