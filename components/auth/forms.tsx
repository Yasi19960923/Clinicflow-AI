"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Sparkles } from "lucide-react";
import { api, errorMessage } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";

function useSubmit() {
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setPending(true); setError(null); setMessage(null);
    try { await fn(); } catch (e) { setError(errorMessage(e)); } finally { setPending(false); }
  };
  return { pending, error, message, setMessage, run };
}

export function DemoButton({ className, size = "default" }: { className?: string; size?: "default" | "lg" }) {
  const router = useRouter();
  const t = useTranslations("landing");
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  return (
    <div className="grid gap-2">
      <Button size={size} className={className} loading={pending} onClick={async () => {
        setPending(true); setError(null);
        try { const r = await api<{ redirect: string }>("/api/demo/session", { method: "POST", body: {} }); router.push(r.redirect); router.refresh(); }
        catch (e) { setError(errorMessage(e)); setPending(false); }
      }}><Sparkles />{t("ctaDemo")}</Button>
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    </div>
  );
}

export function LoginForm() {
  const t = useTranslations("auth");
  const router = useRouter();
  const s = useSubmit();
  return (
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); s.run(async () => {
      const r = await api<{ redirect: string }>("/api/auth/login", { body: { email: f.get("email"), password: f.get("password") } });
      router.push(r.redirect); router.refresh();
    }); }}>
      <h1 className="text-lg font-semibold">{t("signIn")}</h1>
      <Field label={t("email")} htmlFor="email"><Input id="email" name="email" type="email" dir="ltr" autoComplete="email" required /></Field>
      <Field label={t("password")} htmlFor="password"><Input id="password" name="password" type="password" autoComplete="current-password" required /></Field>
      {s.error && <p role="alert" className="text-sm text-danger">{s.error}</p>}
      <Button type="submit" loading={s.pending}>{t("signIn")}</Button>
      <div className="flex justify-between text-xs"><Link href="/forgot-password" className="text-primary hover:underline">{t("forgot")}</Link><Link href="/register" className="text-primary hover:underline">{t("signUp")}</Link></div>
      <div className="border-t border-border pt-4"><p className="mb-2 text-xs text-muted-foreground">{t("tryDemo")}</p><DemoButton className="w-full" /></div>
    </form>
  );
}

export function RegisterForm() {
  const t = useTranslations("auth");
  const locale = useLocale();
  const s = useSubmit();
  return (
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); s.run(async () => {
      const r = await api<{ message: string }>("/api/auth/register", { body: { email: f.get("email"), password: f.get("password"), fullName: f.get("fullName") } });
      s.setMessage(locale === "en" ? r.message : t("registerDone"));
    }); }}>
      <h1 className="text-lg font-semibold">{t("signUp")}</h1>
      <Field label={t("fullName")} htmlFor="fullName"><Input id="fullName" name="fullName" autoComplete="name" required minLength={2} /></Field>
      <Field label={t("email")} htmlFor="email"><Input id="email" name="email" type="email" dir="ltr" autoComplete="email" required /></Field>
      <Field label={t("password")} htmlFor="password" hint={t("passwordHint")}><Input id="password" name="password" type="password" autoComplete="new-password" required minLength={10} /></Field>
      {s.error && <p role="alert" className="text-sm text-danger">{s.error}</p>}
      {s.message && <p role="status" className="rounded-md bg-accent-soft p-3 text-sm text-primary">{s.message}</p>}
      <Button type="submit" loading={s.pending}>{t("signUp")}</Button>
      <p className="text-xs">{t("haveAccount")} <Link href="/login" className="text-primary hover:underline">{t("signIn")}</Link></p>
    </form>
  );
}

export function ForgotForm() {
  const t = useTranslations("auth");
  const locale = useLocale();
  const s = useSubmit();
  return (
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); s.run(async () => {
      const r = await api<{ message: string }>("/api/auth/forgot-password", { body: { email: f.get("email") } }); s.setMessage(locale === "en" ? r.message : t("resetSent"));
    }); }}>
      <h1 className="text-lg font-semibold">{t("reset")}</h1>
      <Field label={t("email")} htmlFor="email"><Input id="email" name="email" type="email" dir="ltr" autoComplete="email" required /></Field>
      {s.error && <p role="alert" className="text-sm text-danger">{s.error}</p>}
      {s.message && <p role="status" className="rounded-md bg-accent-soft p-3 text-sm text-primary">{s.message}</p>}
      <Button type="submit" loading={s.pending}>{t("sendReset")}</Button>
      <Link href="/login" className="text-xs text-primary hover:underline">{t("signIn")}</Link>
    </form>
  );
}

/** `sessionRecovery`: Supabase Auth recovery — the session established by /auth/callback authorizes the reset (no token). */
export function ResetForm({ sessionRecovery = false }: { sessionRecovery?: boolean }) {
  const t = useTranslations("auth");
  const locale = useLocale();
  const token = useSearchParams().get("token") ?? "";
  const canSubmit = sessionRecovery || Boolean(token);
  const s = useSubmit();
  return (
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); s.run(async () => {
      const r = await api<{ message: string }>("/api/auth/reset-password", { body: { ...(token ? { token } : {}), password: f.get("password") } }); s.setMessage(locale === "en" ? r.message : t("resetDone"));
    }); }}>
      <h1 className="text-lg font-semibold">{t("reset")}</h1>
      {!canSubmit && <p role="alert" className="text-sm text-danger">{t("missingToken")}</p>}
      <Field label={t("newPassword")} htmlFor="password" hint={t("passwordHint")}><Input id="password" name="password" type="password" autoComplete="new-password" required minLength={10} /></Field>
      {s.error && <p role="alert" className="text-sm text-danger">{s.error}</p>}
      {s.message && <p role="status" className="rounded-md bg-accent-soft p-3 text-sm text-primary">{s.message} <Link href="/login" className="underline">{t("signIn")}</Link></p>}
      <Button type="submit" loading={s.pending} disabled={!canSubmit}>{t("reset")}</Button>
    </form>
  );
}
