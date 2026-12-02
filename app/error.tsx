"use client";
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main id="main" role="alert" className="flex min-h-[60dvh] flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-xl font-semibold">Something went wrong</h1>
      <p className="max-w-md text-sm text-muted-foreground">An unexpected error occurred. {error.digest ? `Reference: ${error.digest}` : ""}</p>
      <button type="button" onClick={reset} className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted">Try again</button>
    </main>
  );
}
