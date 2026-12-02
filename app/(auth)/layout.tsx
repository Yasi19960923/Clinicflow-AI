import Link from "next/link";
import { Wordmark } from "@/components/brand/logo";

export const metadata = { robots: { index: false } };

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-[radial-gradient(ellipse_at_top,var(--accent-soft),transparent_60%)] px-4 py-10">
      <Link href="/" className="mb-8" aria-label="ClinicFlow AI home"><Wordmark /></Link>
      <main id="main" className="w-full max-w-sm rounded-xl border border-border bg-card p-6 shadow-sm">{children}</main>
      <p className="mt-6 max-w-sm text-center text-xs text-muted-foreground">Portfolio project · synthetic data only · not for real patient use.</p>
    </div>
  );
}
