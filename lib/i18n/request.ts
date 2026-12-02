import { cookies, headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";

export const LOCALES = ["en", "ar"] as const;
export type Locale = (typeof LOCALES)[number];
export const LOCALE_COOKIE = "NEXT_LOCALE";

export function isLocale(v: unknown): v is Locale {
  return v === "en" || v === "ar";
}

/** Locale from cookie, else Accept-Language, else English. No locale-prefixed routes. */
export default getRequestConfig(async () => {
  const jar = await cookies();
  let locale: Locale = "en";
  const fromCookie = jar.get(LOCALE_COOKIE)?.value;
  if (isLocale(fromCookie)) locale = fromCookie;
  else {
    const accept = (await headers()).get("accept-language") ?? "";
    if (/^ar\b/i.test(accept)) locale = "ar";
  }
  const messages = (await import(`../../messages/${locale}.json`)).default;
  return { locale, messages, timeZone: "Asia/Dubai" };
});
