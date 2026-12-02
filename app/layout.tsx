import type { Metadata, Viewport } from "next";
import { cookies, headers } from "next/headers";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { I18nBridge } from "@/components/shared/i18n-bridge";
import { Toaster } from "sonner";
import Script from "next/script";
import "./globals.css";

const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(appUrl),
  title: { default: "ClinicFlow AI — AI customer service, CRM & booking for clinics", template: "%s · ClinicFlow AI" },
  description: "ClinicFlow AI connects WhatsApp, website chat, CRM, appointment booking and n8n automation for aesthetic, dermatology and dental clinics in the UAE. Portfolio project with synthetic data.",
  applicationName: "ClinicFlow AI",
  openGraph: { type: "website", siteName: "ClinicFlow AI", url: appUrl },
  twitter: { card: "summary_large_image" },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#F8FAFC" }, { media: "(prefers-color-scheme: dark)", color: "#0B1220" }],
  width: "device-width",
  initialScale: 1,
  interactiveWidget: "resizes-content",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  const t = await getTranslations("common");
  const theme = (await cookies()).get("cf_theme")?.value;
  // Per-request CSP nonce from proxy.ts (inline scripts without it are blocked by the policy).
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang={locale} dir={locale === "ar" ? "rtl" : "ltr"} className={`${GeistSans.variable} ${GeistMono.variable} ${theme === "dark" ? "dark" : ""}`} suppressHydrationWarning>
      <body className="min-h-dvh font-sans">
        {!theme && (
          // Applies the OS dark-mode preference before paint when the user has not chosen a theme.
          <Script id="cf-theme" strategy="beforeInteractive" nonce={nonce}>{"try{if(matchMedia('(prefers-color-scheme: dark)').matches)document.documentElement.classList.add('dark')}catch(e){}"}</Script>
        )}
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-[100] focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:shadow">{t("skipToContent")}</a>
        <NextIntlClientProvider><I18nBridge />{children}</NextIntlClientProvider>
        <Toaster richColors closeButton position={locale === "ar" ? "top-left" : "top-right"} />
      </body>
    </html>
  );
}
