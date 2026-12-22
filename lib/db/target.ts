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
 *
 * A host name can lie (an SSH tunnel on localhost, a hosts-file alias such as `db`, a CNAME), so the URL check is
 * backed by a server fingerprint (`looksLikeHostedSupabase`): every destructive command and every direct `auth.users`
 * write first asks the server itself, and refuses when it carries Supabase-managed objects.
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

/** Supavisor (Supabase pooler) tenant-qualified user name: `<role>.<20-char project ref>`, whatever the host alias. */
const SUPAVISOR_USER = /^[a-z0-9_]+\.[a-z0-9]{20}$/i;

export function classifyDatabaseUrl(url: string, override?: string | null): DatabaseTarget {
  if (override === "local" || override === "supabase" || override === "remote") return override;
  const host = hostOf(url);
  if (!host) return "remote"; // unparseable → treat as not-local (fail safe)
  let user = "";
  try {
    user = decodeURIComponent(new URL(url).username);
  } catch {
    user = "";
  }
  if (SUPAVISOR_USER.test(user)) return "supabase"; // pooler reached through a tunnel or alias
  if (LOCAL_HOSTS.has(host)) return "local";
  if (host === "supabase.co" || host.endsWith(".supabase.co") || host === "supabase.com" || host.endsWith(".supabase.com")) return "supabase";
  return "remote";
}

/**
 * Server-side fingerprint of a hosted Supabase project (also matches a `supabase start` stack): roles and the GoTrue
 * migrations table that Supabase creates and the local shim never does. Cluster roles are visible from any database.
 */
export const SERVER_FINGERPRINT_SQL = `select
  (select count(*)::int from pg_roles where rolname in ('supabase_admin', 'supabase_auth_admin')) as "supabaseRoles",
  to_regclass('auth.schema_migrations') is not null as "gotrueMigrations"`;

export type ServerFingerprint = { supabaseRoles: number; gotrueMigrations: boolean };

export function looksLikeHostedSupabase(fp: ServerFingerprint): boolean {
  return fp.supabaseRoles > 0 || fp.gotrueMigrations;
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
  opts: { allowRemote?: boolean; supabaseAdminConfigured?: boolean; seedPasswordExplicit?: boolean; serverLooksHosted?: boolean } = {},
): ToolingDecision {
  if (opts.serverLooksHosted && target !== "supabase") {
    return { allowed: false, reason: `The server identifies as a hosted Supabase project (Supabase roles or auth.schema_migrations present) although the URL was classified as ${target} — a tunnel, alias or custom domain. "${cmd}" is refused. Use pnpm db:push:hosted for migrations; set DATABASE_TARGET=supabase for a custom domain.` };
  }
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
 * Policy for scripts/ai-budget.ts (writes to the AI spend ledger). A database that is not local — by URL, by
 * DATABASE_TARGET, or because the server itself identifies as hosted Supabase (a tunnel or alias with a local-looking
 * URL) — is a production ledger: the command needs CONFIRM_HOSTED_LEDGER_WRITE set to exactly that host. A server
 * that could not be identified is refused.
 */
export function ledgerToolDecision(opts: { target: DatabaseTarget; serverLooksHosted: boolean | null; host: string | null; confirmHost?: string | null }): ToolingDecision {
  if (opts.serverLooksHosted === null) return { allowed: false, reason: `cannot reach ${opts.host ?? "the database"} to verify what kind of server it is.` };
  if (opts.target === "local" && !opts.serverLooksHosted) return { allowed: true };
  if (opts.host && opts.confirmHost === opts.host) return { allowed: true };
  const why = opts.target === "local" ? "the server identifies as a hosted Supabase project although the URL looks local (a tunnel or alias)" : `${opts.host ?? "the host"} is not a local database`;
  return { allowed: false, reason: `${why}. Set CONFIRM_HOSTED_LEDGER_WRITE=${opts.host ?? "<host>"} only with the owner's approval for this change.` };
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
