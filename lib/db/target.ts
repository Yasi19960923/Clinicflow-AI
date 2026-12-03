/**
 * Classifies a PostgreSQL connection string so that destructive local tooling and direct writes to the
 * `auth` schema are never pointed at a hosted Supabase project by mistake. Pure and dependency-free:
 * used by the app (lib/auth/identity.ts) and by scripts/db.ts.
 *
 * - `local`    — a developer/CI database where the local auth shim is expected (localhost, Docker service names).
 * - `supabase` — a hosted Supabase project (direct host or Supavisor pooler). Its `auth` schema belongs to
 *                Supabase Auth (GoTrue): never apply the shim, never drop it, never insert users directly.
 * - `remote`   — any other host (self-managed PostgreSQL). Destructive tooling needs an explicit opt-in.
 *
 * `DATABASE_TARGET` (trusted operator env) overrides detection, e.g. for a Supabase project behind a custom domain.
 */
export type DatabaseTarget = "local" | "supabase" | "remote";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "postgres", "db", "database", "host.docker.internal"]);

export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

export function classifyDatabaseUrl(url: string, override?: string | null): DatabaseTarget {
  if (override === "local" || override === "supabase" || override === "remote") return override;
  const host = hostOf(url);
  if (!host) return "remote"; // unparseable → treat as not-local (fail safe)
  if (LOCAL_HOSTS.has(host)) return "local";
  if (host === "supabase.co" || host.endsWith(".supabase.co") || host === "supabase.com" || host.endsWith(".supabase.com")) return "supabase";
  return "remote";
}

/** Commands of scripts/db.ts and whether they may run against each target. */
export type DbCommand = "migrate" | "reset" | "seed" | "test";

export type ToolingDecision = { allowed: true } | { allowed: false; reason: string };

/**
 * Policy for scripts/db.ts:
 * - migrate/reset/test apply `supabase/bootstrap/local-shim.sql` (creates roles, `auth.users`, `auth.uid()`),
 *   reset drops the `auth` schema, and test creates/drops databases → local only. Self-managed remote hosts
 *   need ALLOW_REMOTE_DB_TOOLING=1; hosted Supabase is always refused (use the Supabase CLI: `pnpm db:push:hosted`).
 * - seed only inserts synthetic tenant data; on Supabase it must create users through the Supabase Auth Admin API
 *   (SUPABASE_SECRET_KEY) and use an explicitly chosen SEED_USER_PASSWORD.
 */
export function toolingDecision(
  cmd: DbCommand,
  target: DatabaseTarget,
  opts: { allowRemote?: boolean; supabaseAdminConfigured?: boolean; seedPasswordExplicit?: boolean } = {},
): ToolingDecision {
  if (target === "local") return { allowed: true };
  if (target === "supabase") {
    if (cmd === "seed") {
      if (!opts.supabaseAdminConfigured) {
        return { allowed: false, reason: "Seeding a hosted Supabase project requires NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY so users are created through the Supabase Auth Admin API (never by writing auth.users directly)." };
      }
      if (!opts.seedPasswordExplicit) return { allowed: false, reason: "Set a strong, unique SEED_USER_PASSWORD explicitly before seeding a hosted project (the documented local default is refused)." };
      return { allowed: true };
    }
    return { allowed: false, reason: `"${cmd}" is refused for a hosted Supabase database: it would apply the local auth shim${cmd === "reset" ? " and drop the auth schema" : ""}${cmd === "test" ? " and create/drop databases" : ""}. Apply migrations with the Supabase CLI instead: pnpm db:push:hosted.` };
  }
  if (cmd === "seed") return { allowed: true };
  if (opts.allowRemote) return { allowed: true };
  return { allowed: false, reason: `"${cmd}" targets a non-local database host. It applies the local auth shim${cmd === "reset" ? " and drops schemas" : ""}. Set ALLOW_REMOTE_DB_TOOLING=1 only for a disposable, self-managed PostgreSQL server (never Supabase).` };
}

/**
 * TLS default for the app's connection pool: non-local databases require TLS unless the URL (sslmode=/ssl=) or
 * PGSSLMODE says otherwise explicitly. The postgres driver would otherwise connect without TLS.
 */
export function defaultSslMode(url: string, target: DatabaseTarget, pgSslMode?: string | null): "require" | undefined {
  if (target === "local") return undefined;
  if (pgSslMode || /[?&](sslmode|ssl)=/i.test(url)) return undefined;
  return "require";
}
