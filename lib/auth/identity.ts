/**
 * Identity administration: the ONLY place that creates or deletes rows in the `auth` schema.
 *
 * - `local-shim`        — local development / CI database with `supabase/bootstrap/local-shim.sql`: users are
 *                         inserted into `auth.users` inside the caller's transaction (atomic with tenant data).
 * - `supabase-admin-api` — hosted Supabase: users are created and deleted through the Supabase Auth Admin API
 *                         (GoTrue) with the server-only secret key. The app never writes `auth.users` directly,
 *                         so GoTrue's schema, triggers and invariants stay intact.
 *
 * On a hosted Supabase database without Admin API credentials every operation is refused (fail closed).
 * Deliberately free of `server-only`/Next imports so scripts (pnpm db:seed) can use it.
 */
import type postgres from "postgres";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { classifyDatabaseUrl, looksLikeHostedSupabase, SERVER_FINGERPRINT_SQL, type DatabaseTarget, type ServerFingerprint } from "@/lib/db/target";

/** Any transaction-capable handle (TransactionSql extends Sql). */
type Tx = postgres.TransactionSql | postgres.Sql;

export type NewIdentity = {
  email: string;
  /** Omit for passwordless users (public demo visitors sign in only through their sandbox session cookie). */
  password?: string;
  metadata?: Record<string, unknown>;
  /** Public demo visitor (marks the user so expired sandboxes can be cleaned up). */
  demo?: boolean;
};

/** True when an identity looks like one this app created synthetically (demo visitor or seeded staff). */
export function isSyntheticIdentity(u: { email?: string | null; is_anonymous?: boolean | null; app_metadata?: Record<string, unknown> | null }): boolean {
  const email = (u.email ?? "").toLowerCase();
  if (u.app_metadata?.clinicflow_demo === true || u.app_metadata?.clinicflow_synthetic === true) return true;
  if (u.is_anonymous) return true;
  return email.endsWith(`@${DEMO_EMAIL_DOMAIN}`) || email.endsWith(`@${STAFF_EMAIL_DOMAIN}`);
}

export interface IdentityAdmin {
  readonly kind: "local-shim" | "supabase-admin-api";
  /**
   * Creates a confirmed user and returns its id.
   * local-shim: inside `tx` (rolls back with it). supabase-admin-api: committed by GoTrue immediately — callers
   * must delete it again if their own transaction fails (see `withCompensation`).
   */
  createUser(tx: Tx, user: NewIdentity): Promise<string>;
  /** `tx` is required for local-shim (same transaction); the Admin API backend ignores it. */
  deleteUsers(tx: Tx | null, ids: string[]): Promise<void>;
  /**
   * Deletes only those ids that are synthetic (demo visitors / seeded staff, see `isSyntheticIdentity`), so a real
   * account that was invited into a demo sandbox is never removed. Returns the number deleted.
   */
  deleteSyntheticUsers(tx: Tx | null, ids: string[]): Promise<number>;
}

export class IdentityConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IdentityConfigError";
  }
}

export const DEMO_EMAIL_DOMAIN = "demo.clinicflow.example";
export const STAFF_EMAIL_DOMAIN = "staff.clinicflow.example";

/**
 * Defence in depth for the local shim: before writing `auth.users` directly, ask the server whether its `auth` schema
 * is Supabase-managed (the URL may point at a hosted project through a tunnel or alias). Fails closed.
 */
async function assertShimAuthSchema(tx: Tx): Promise<void> {
  const [fp] = await tx.unsafe<ServerFingerprint[]>(SERVER_FINGERPRINT_SQL);
  if (!fp || looksLikeHostedSupabase(fp)) {
    throw new IdentityConfigError("This database's auth schema is managed by Supabase Auth: direct writes to auth.users are refused. Set DATABASE_TARGET=supabase and configure NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY.");
  }
}

export class LocalShimIdentityAdmin implements IdentityAdmin {
  readonly kind = "local-shim" as const;
  async createUser(tx: Tx, u: NewIdentity): Promise<string> {
    await assertShimAuthSchema(tx);
    const meta = tx.json({ ...(u.metadata ?? {}), ...(u.demo ? { demo: true } : {}) } as postgres.JSONValue);
    const [row] = u.password
      ? await tx<{ id: string }[]>`insert into auth.users (email, encrypted_password, email_confirmed_at, is_anonymous, raw_user_meta_data)
          values (${u.email}, crypt(${u.password}, gen_salt('bf', 10)), now(), ${Boolean(u.demo)}, ${meta}) returning id`
      : await tx<{ id: string }[]>`insert into auth.users (email, email_confirmed_at, is_anonymous, raw_user_meta_data)
          values (${u.email}, now(), ${Boolean(u.demo)}, ${meta}) returning id`;
    return row!.id;
  }
  async deleteUsers(tx: Tx | null, ids: string[]): Promise<void> {
    if (!tx) throw new Error("local-shim deleteUsers requires a transaction");
    if (!ids.length) return;
    await assertShimAuthSchema(tx);
    await tx`delete from auth.users where id = any (${ids}::uuid[])`;
  }
  async deleteSyntheticUsers(tx: Tx | null, ids: string[]): Promise<number> {
    if (!tx) throw new Error("local-shim deleteSyntheticUsers requires a transaction");
    if (!ids.length) return 0;
    await assertShimAuthSchema(tx);
    const rows = await tx<{ id: string }[]>`delete from auth.users u where u.id = any (${ids}::uuid[])
      and (u.is_anonymous or lower(u.email) like ${"%@" + DEMO_EMAIL_DOMAIN} or lower(u.email) like ${"%@" + STAFF_EMAIL_DOMAIN})
      and not exists (select 1 from organization_memberships m where m.user_id = u.id)
      returning u.id`;
    return rows.length;
  }
}

export class SupabaseAdminIdentityAdmin implements IdentityAdmin {
  readonly kind = "supabase-admin-api" as const;
  private readonly client: SupabaseClient;
  constructor(url: string, secretKey: string) {
    this.client = createClient(url, secretKey, { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } });
  }
  async createUser(_tx: Tx, u: NewIdentity): Promise<string> {
    const { data, error } = await this.client.auth.admin.createUser({
      email: u.email,
      password: u.password,
      email_confirm: true,
      user_metadata: u.metadata ?? {},
      // app_metadata is only writable with the secret key, so the synthetic markers cannot be forged by users.
      app_metadata: { clinicflow_synthetic: Boolean(u.metadata?.synthetic) || Boolean(u.demo), ...(u.demo ? { clinicflow_demo: true } : {}) },
    });
    if (error || !data.user) throw new Error(`Supabase Auth admin createUser failed (${error?.status ?? "no user"})`); // never include keys or payloads
    return data.user.id;
  }
  async deleteUsers(_tx: Tx | null, ids: string[]): Promise<void> {
    for (const id of ids) {
      const { error } = await this.client.auth.admin.deleteUser(id);
      if (error && error.status !== 404) throw new Error(`Supabase Auth admin deleteUser failed (${error.status ?? "unknown"})`);
    }
  }
  /** Must be called AFTER the caller's transaction has committed (GoTrue's delete cascades into rows it may lock). */
  async deleteSyntheticUsers(_tx: Tx | null, ids: string[]): Promise<number> {
    let n = 0;
    for (const id of ids) {
      const { data, error } = await this.client.auth.admin.getUserById(id);
      if (error?.status === 404 || !data?.user) continue;
      if (error) throw new Error(`Supabase Auth admin getUserById failed (${error.status ?? "unknown"})`);
      if (!isSyntheticIdentity({ email: data.user.email, is_anonymous: data.user.is_anonymous, app_metadata: data.user.app_metadata })) continue;
      await this.deleteUsers(null, [id]);
      n++;
    }
    return n;
  }
}

export type IdentityEnv = Partial<Record<"DATABASE_URL" | "DATABASE_TARGET" | "NEXT_PUBLIC_SUPABASE_URL" | "SUPABASE_SECRET_KEY", string | undefined>> & Record<string, string | undefined>;

export function databaseTargetFromEnv(e: IdentityEnv = process.env): DatabaseTarget {
  return classifyDatabaseUrl(e.DATABASE_URL ?? "postgres://localhost/clinicflow", e.DATABASE_TARGET);
}

export function supabaseAdminConfigured(e: IdentityEnv = process.env): boolean {
  return Boolean(e.NEXT_PUBLIC_SUPABASE_URL && e.SUPABASE_SECRET_KEY);
}

/**
 * Picks the identity backend from the DATABASE target (users must live in the same database as the tenant rows that
 * reference them):
 * - hosted Supabase → Supabase Auth Admin API (required; direct `auth` writes are refused, fail closed);
 * - local / self-managed (shim applied) → local shim, even if Supabase variables happen to be set.
 */
export function identityAdmin(e: IdentityEnv = process.env): IdentityAdmin {
  if (databaseTargetFromEnv(e) !== "supabase") return new LocalShimIdentityAdmin();
  if (!supabaseAdminConfigured(e)) {
    throw new IdentityConfigError("This database is a hosted Supabase project: configure NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY so users are managed through Supabase Auth. Direct writes to auth.users are disabled.");
  }
  return new SupabaseAdminIdentityAdmin(e.NEXT_PUBLIC_SUPABASE_URL!, e.SUPABASE_SECRET_KEY!);
}

/** True when password auth must go through Supabase Auth instead of the built-in local provider. */
export function localPasswordAuthAllowed(e: IdentityEnv = process.env): boolean {
  return databaseTargetFromEnv(e) !== "supabase";
}

/**
 * Runs `fn` and, if it throws, deletes users created through a non-transactional backend (Supabase Admin API)
 * so a failed sandbox/seed never leaves orphaned auth users behind. Local-shim users roll back with the transaction.
 */
export async function withCompensation<T>(admin: IdentityAdmin, fn: (created: string[]) => Promise<T>): Promise<T> {
  const created: string[] = [];
  try {
    return await fn(created);
  } catch (err) {
    if (admin.kind === "supabase-admin-api" && created.length) await admin.deleteUsers(null, created).catch(() => undefined);
    throw err;
  }
}
