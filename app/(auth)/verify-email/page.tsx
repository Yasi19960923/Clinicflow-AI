import Link from "next/link";
import { verifyEmailToken } from "@/features/auth/local-auth";

export const metadata = { title: "Verify email" };
export const dynamic = "force-dynamic";

export default async function VerifyEmailPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const ok = token && /^[A-Za-z0-9_-]{20,200}$/.test(token) ? await verifyEmailToken(token) : false;
  return (
    <div className="grid gap-3 text-center">
      <h1 className="text-lg font-semibold">{ok ? "Email verified" : "Verification link invalid"}</h1>
      <p className="text-sm text-muted-foreground">{ok ? "Your email address is confirmed. You can now sign in." : "This link has expired or was already used. Sign in to request a new one."}</p>
      <Link href="/login" className="text-sm text-primary hover:underline">Go to sign in</Link>
    </div>
  );
}
