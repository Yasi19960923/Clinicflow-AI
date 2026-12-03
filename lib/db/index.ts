import postgres from "postgres";
import { env } from "@/lib/env";
import { classifyDatabaseUrl, defaultSslMode } from "@/lib/db/target";

export type Sql = postgres.Sql;
export type Tx = postgres.TransactionSql;

declare global {
  var __clinicflowSql: Sql | undefined;
  var __clinicflowLedgerSql: Sql | undefined;
}

/**
 * Single shared connection pool. `prepare: false` keeps us compatible with
 * transaction-mode poolers (e.g. Supabase Supavisor). Non-local hosts default to TLS (lib/db/target.ts).
 */
export function db(): Sql {
  if (!globalThis.__clinicflowSql) {
    const e = env();
    const ssl = defaultSslMode(e.DATABASE_URL, classifyDatabaseUrl(e.DATABASE_URL, process.env.DATABASE_TARGET), process.env.PGSSLMODE);
    globalThis.__clinicflowSql = postgres(e.DATABASE_URL, {
      max: e.DATABASE_POOL_MAX, // serverless (Vercel): 1–2 per instance behind the Supavisor transaction pooler
      ...(ssl ? { ssl } : {}),
      prepare: false,
      idle_timeout: 20,
      connect_timeout: 10,
      onnotice: () => {},
      transform: { undefined: null },
    });
  }
  return globalThis.__clinicflowSql;
}

/**
 * A second, small pool used ONLY by the AI spend ledger (features/ai-agent/spend.ts). A spend reservation must commit
 * on its own — before the paid request is sent — so that every other request on every instance sees it, even though
 * the AI call itself runs inside a longer request transaction. A separate pool also means reserving cannot deadlock
 * waiting for a connection held by that outer transaction (serverless DATABASE_POOL_MAX can be 1).
 */
function ledgerDb(): Sql {
  if (!globalThis.__clinicflowLedgerSql) {
    const e = env();
    const ssl = defaultSslMode(e.DATABASE_URL, classifyDatabaseUrl(e.DATABASE_URL, process.env.DATABASE_TARGET), process.env.PGSSLMODE);
    globalThis.__clinicflowLedgerSql = postgres(e.DATABASE_URL, {
      max: 1,
      ...(ssl ? { ssl } : {}),
      prepare: false,
      idle_timeout: 20,
      connect_timeout: 10,
      onnotice: () => {},
      transform: { undefined: null },
    });
  }
  return globalThis.__clinicflowLedgerSql;
}

/** Short, independently committed service_role transaction on the ledger pool. Never hold it across a network call. */
export async function withLedger<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return ledgerDb().begin(async (tx) => {
    await tx`select set_config('role', 'service_role', true), set_config('request.jwt.claims', '{"role":"service_role"}', true)`;
    return fn(tx);
  }) as Promise<T>;
}

export async function closeDb() {
  if (globalThis.__clinicflowSql) {
    await globalThis.__clinicflowSql.end({ timeout: 5 });
    globalThis.__clinicflowSql = undefined;
  }
  if (globalThis.__clinicflowLedgerSql) {
    await globalThis.__clinicflowLedgerSql.end({ timeout: 5 });
    globalThis.__clinicflowLedgerSql = undefined;
  }
}

/**
 * Run `fn` inside a transaction as the `authenticated` role with the user's JWT
 * claims set — identical to how PostgREST executes Supabase requests — so that
 * every query is subject to Row Level Security.
 */
export async function withUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const claims = JSON.stringify({ sub: userId, role: "authenticated" });
  return db().begin(async (tx) => {
    await tx`select set_config('role', 'authenticated', true), set_config('request.jwt.claims', ${claims}, true)`;
    return fn(tx);
  }) as Promise<T>;
}

/**
 * Privileged context (service_role, bypasses RLS). Use ONLY for verified
 * webhooks, background jobs, demo provisioning and authentication. Callers must
 * scope every statement by an organization id they have independently verified.
 */
export async function withService<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db().begin(async (tx) => {
    await tx`select set_config('role', 'service_role', true), set_config('request.jwt.claims', '{"role":"service_role"}', true)`;
    return fn(tx);
  }) as Promise<T>;
}

/** Postgres error helpers. */
export function pgErrorCode(err: unknown): string | undefined {
  if (typeof err === "object" && err !== null && "code" in err) {
    const code = (err as { code: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

export function pgConstraint(err: unknown): string | undefined {
  if (typeof err === "object" && err !== null && "constraint_name" in err) {
    const c = (err as { constraint_name: unknown }).constraint_name;
    return typeof c === "string" ? c : undefined;
  }
  return undefined;
}

export const PG = {
  UNIQUE_VIOLATION: "23505",
  EXCLUSION_VIOLATION: "23P01",
  FOREIGN_KEY_VIOLATION: "23503",
  CHECK_VIOLATION: "23514",
  INSUFFICIENT_PRIVILEGE: "42501",
  SERIALIZATION_FAILURE: "40001",
  DEADLOCK_DETECTED: "40P01",
} as const;

/**
 * Run `fn` with service_role privileges INSIDE the caller's transaction, then
 * restore the caller's role. Used only for system tables that end users must
 * never write directly (outbox_events, jobs, notifications) as a side effect of
 * a business mutation that has ALREADY passed RLS in the same transaction.
 * Keeps the event/job atomic with the business change (transactional outbox).
 */
export async function asSystem<T>(tx: Tx, fn: () => Promise<T>): Promise<T> {
  const [prev] = await tx<{ role: string }[]>`select current_setting('role') as role`;
  await tx`select set_config('role', 'service_role', true)`;
  try {
    return await fn();
  } finally {
    await tx`select set_config('role', ${prev?.role && prev.role !== "none" ? prev.role : "authenticated"}, true)`;
  }
}
