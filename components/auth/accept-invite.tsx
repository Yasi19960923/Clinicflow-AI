"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { api, errorMessage } from "@/lib/api/client";
import { Button } from "@/components/ui/button";

export function AcceptInvite() {
  const t = useTranslations("auth");
  const token = useSearchParams().get("token") ?? "";
  const router = useRouter();
  const [err, setErr] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);
  return (
    <div className="grid gap-3">
      <h1 className="text-lg font-semibold">{t("inviteTitle")}</h1>
      <p className="text-sm text-muted-foreground">{t("inviteBody")}</p>
      {err && <p role="alert" className="text-sm text-danger">{err}</p>}
      <Button loading={pending} disabled={!token} onClick={async () => { setPending(true); setErr(null); try { const r = await api<{ redirect: string }>("/api/invitations/accept", { body: { token } }); router.push(r.redirect); router.refresh(); } catch (e) { setErr(errorMessage(e)); } finally { setPending(false); } }}>{t("acceptInvite")}</Button>
      <div className="flex justify-between text-xs"><Link href="/login" className="text-primary hover:underline">{t("signIn")}</Link><Link href="/register" className="text-primary hover:underline">{t("signUp")}</Link></div>
    </div>
  );
}
