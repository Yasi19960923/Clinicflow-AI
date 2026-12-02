import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { verifyEmailToken } from "@/features/auth/local-auth";

export async function generateMetadata() {
  return { title: (await getTranslations("auth"))("metaVerify") };
}
export const dynamic = "force-dynamic";

export default async function VerifyEmailPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const t = await getTranslations("auth");
  const ok = token && /^[A-Za-z0-9_-]{20,200}$/.test(token) ? await verifyEmailToken(token) : false;
  return (
    <div className="grid gap-3 text-center">
      <h1 className="text-lg font-semibold">{ok ? t("verifiedTitle") : t("verifyInvalidTitle")}</h1>
      <p className="text-sm text-muted-foreground">{ok ? t("verifiedBody") : t("verifyInvalidBody")}</p>
      <Link href="/login" className="text-sm text-primary hover:underline">{t("goToSignIn")}</Link>
    </div>
  );
}
