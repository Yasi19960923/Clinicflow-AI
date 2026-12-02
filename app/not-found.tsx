import Link from "next/link";
export default function NotFound() {
  return <main id="main" className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center"><h1 className="text-2xl font-semibold">Page not found</h1><p className="text-sm text-muted-foreground">The page you requested doesn&apos;t exist or you don&apos;t have access to it.</p><Link href="/" className="text-sm text-primary hover:underline">Go home</Link></main>;
}
