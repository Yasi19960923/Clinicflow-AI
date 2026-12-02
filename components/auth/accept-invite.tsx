"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { api, type ApiError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";

export function AcceptInvite() {
  const token = useSearchParams().get("token") ?? "";
  const router = useRouter();
  const [err, setErr] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);
  return (
    <div className="grid gap-3">
      <h1 className="text-lg font-semibold">Join your clinic workspace</h1>
      <p className="text-sm text-muted-foreground">Sign in (or create an account) with the invited email address, then accept the invitation.</p>
      {err && <p role="alert" className="text-sm text-danger">{err}</p>}
      <Button loading={pending} disabled={!token} onClick={async () => { setPending(true); setErr(null); try { const r = await api<{ redirect: string }>("/api/invitations/accept", { body: { token } }); router.push(r.redirect); router.refresh(); } catch (e) { setErr((e as ApiError).message); } finally { setPending(false); } }}>Accept invitation</Button>
      <div className="flex justify-between text-xs"><Link href="/login" className="text-primary hover:underline">Sign in</Link><Link href="/register" className="text-primary hover:underline">Create account</Link></div>
    </div>
  );
}
