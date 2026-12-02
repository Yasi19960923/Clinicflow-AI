import { notFound } from "next/navigation";
import { withService } from "@/lib/db";
import { env } from "@/lib/env";

export const metadata = { title: "Development mailbox", robots: { index: false } };
export const dynamic = "force-dynamic";

/**
 * Local development only (APP_MODE=development): shows organization-less emails
 * from the mock provider (verification, password reset) so the local auth flow
 * can be completed without a real email service. Returns 404 in demo/production,
 * because these links grant account access.
 */
export default async function DevMailbox() {
  if (env().APP_MODE !== "development") notFound();
  const rows = await withService((tx) => tx<Array<{ id: string; to_address: string; subject: string; body: string; created_at: Date }>>`
    select id, to_address, subject, body, created_at from mock_email_outbox where organization_id is null order by created_at desc limit 30`);
  return (
    <main id="main" className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-semibold">Development mailbox</h1>
      <p className="mb-6 text-sm text-muted-foreground">Mock emails for local authentication flows. Disabled outside APP_MODE=development.</p>
      {rows.length === 0 && <p className="text-sm text-muted-foreground">No emails yet.</p>}
      <ul className="space-y-3">
        {rows.map((m) => (
          <li key={m.id} className="rounded-lg border border-border bg-card p-4 text-sm">
            <p className="font-medium">{m.subject}</p>
            <p className="text-xs text-muted-foreground">to {m.to_address} · {m.created_at.toISOString()}</p>
            <p className="mt-2 whitespace-pre-wrap break-all">{m.body}</p>
          </li>
        ))}
      </ul>
    </main>
  );
}
