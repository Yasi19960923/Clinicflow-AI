/**
 * Local database tooling (PostgreSQL 16 + pgvector).
 *   pnpm db:migrate   apply pending migrations (and the local auth shim)
 *   pnpm db:reset     drop app schemas, re-apply shim + migrations, seed
 *   pnpm db:seed      load deterministic synthetic demo data
 *   pnpm test:db      run SQL policy tests in supabase/tests against a fresh test DB
 *
 * Every command is checked against the target database first (lib/db/target.ts):
 * hosted Supabase refuses migrate/reset/test (they would apply the local auth shim
 * or drop the auth schema) — use `pnpm db:push:hosted` (Supabase CLI) instead.
 * Seeding a hosted project creates users through the Supabase Auth Admin API only.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import { classifyDatabaseUrl, hostOf, looksLikeHostedSupabase, SERVER_FINGERPRINT_SQL, toolingDecision, type DbCommand, type ServerFingerprint } from "../lib/db/target";
import { identityAdmin, supabaseAdminConfigured } from "../lib/auth/identity";

const root = join(__dirname, "..");
const url = process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/clinicflow";

async function applyShim(sql: postgres.Sql) {
  await sql.unsafe(readFileSync(join(root, "supabase/bootstrap/local-shim.sql"), "utf8"));
}

async function migrate(sql: postgres.Sql) {
  await applyShim(sql);
  await sql.unsafe(`create schema if not exists cf_meta;
    create table if not exists cf_meta.schema_migrations (version text primary key, applied_at timestamptz not null default now());`);
  const applied = new Set((await sql<{ version: string }[]>`select version from cf_meta.schema_migrations`).map((r) => r.version));
  const files = readdirSync(join(root, "supabase/migrations")).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    const version = file.replace(/\.sql$/, "");
    if (applied.has(version)) continue;
    const content = readFileSync(join(root, "supabase/migrations", file), "utf8");
    await sql.begin(async (tx) => {
      await tx.unsafe(content);
      await tx`insert into cf_meta.schema_migrations (version) values (${version})`;
    });
    console.log(`applied ${file}`);
  }
}

async function dropAll(sql: postgres.Sql) {
  await sql.unsafe(`
    drop schema if exists public cascade;
    drop schema if exists app cascade;
    drop schema if exists private cascade;
    drop schema if exists cf_meta cascade;
    drop schema if exists auth cascade;
    create schema public;
    grant usage on schema public to public;
  `);
}

async function runSqlTests(baseUrl: string) {
  // Fresh, isolated database for policy tests.
  const admin = postgres(baseUrl.replace(/\/[^/]+$/, "/postgres"), { onnotice: () => {} });
  const testDb = "clinicflow_sqltest";
  await admin.unsafe(`drop database if exists ${testDb} with (force)`);
  await admin.unsafe(`create database ${testDb}`);
  await admin.end();
  const testUrl = baseUrl.replace(/\/[^/]+$/, `/${testDb}`);
  const sql = postgres(testUrl, { onnotice: () => {} });
  await migrate(sql);
  const files = readdirSync(join(root, "supabase/tests")).filter((f) => f.endsWith(".sql")).sort();
  let failed = 0;
  for (const file of files) {
    try {
      await sql.unsafe(readFileSync(join(root, "supabase/tests", file), "utf8"));
      console.log(`PASS ${file}`);
    } catch (err) {
      failed++;
      console.error(`FAIL ${file}: ${(err as Error).message}`);
    }
  }
  await sql.end();
  if (failed > 0) {
    console.error(`${failed} SQL test file(s) failed`);
    process.exit(1);
  }
  console.log(`${files.length} SQL test file(s) passed`);
}

async function ensureDatabase(dbUrl: string) {
  const name = dbUrl.split("/").pop()!.split("?")[0]!;
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error("Unexpected database name");
  const admin = postgres(dbUrl.replace(/\/[^/]+$/, "/postgres"), { onnotice: () => {} });
  try {
    if ((await admin`select 1 from pg_database where datname = ${name}`).length === 0) await admin.unsafe(`create database ${name}`);
  } finally {
    await admin.end();
  }
}

/**
 * Ask the SERVER whether it is a hosted Supabase project, whatever the URL says (tunnels, aliases, custom domains).
 * Reads the target database, or the maintenance database when the target does not exist yet. Returns null when the
 * server cannot be reached at all (the command could not run either).
 */
async function serverFingerprint(dbUrl: string): Promise<ServerFingerprint | null> {
  for (const candidate of [dbUrl, dbUrl.replace(/\/[^/?]+(\?.*)?$/, "/postgres$1")]) {
    const probe = postgres(candidate, { onnotice: () => {}, max: 1, connect_timeout: 10 });
    try {
      const [fp] = await probe.unsafe<ServerFingerprint[]>(SERVER_FINGERPRINT_SQL);
      if (fp) return fp;
    } catch {
      // try the next candidate
    } finally {
      await probe.end({ timeout: 2 });
    }
  }
  return null;
}

async function guard(cmd: DbCommand) {
  const target = classifyDatabaseUrl(url, process.env.DATABASE_TARGET);
  const fp = await serverFingerprint(url);
  if (!fp) {
    console.error(`Refused: db ${cmd}: cannot reach ${hostOf(url) ?? "unparseable URL"} to verify what kind of server it is.`);
    process.exit(2);
  }
  const decision = toolingDecision(cmd, target, {
    allowRemote: process.env.ALLOW_REMOTE_DB_TOOLING === "1",
    supabaseAdminConfigured: supabaseAdminConfigured(),
    seedPasswordExplicit: Boolean(process.env.SEED_USER_PASSWORD) && process.env.SEED_USER_PASSWORD !== "ClinicFlow-Local-Only-2026!",
    serverLooksHosted: looksLikeHostedSupabase(fp),
  });
  if (!decision.allowed) {
    console.error(`Refused: db ${cmd} on ${target} database (${hostOf(url) ?? "unparseable URL"}).\n${decision.reason}`);
    process.exit(2);
  }
  if (target !== "local") console.warn(`db ${cmd}: target is ${target} (${hostOf(url)}).`);
}

async function main() {
  const cmd = process.argv[2];
  if (cmd === "migrate" || cmd === "reset" || cmd === "seed" || cmd === "test") await guard(cmd);
  if (cmd === "test") return runSqlTests(url);
  if (cmd === "migrate" || cmd === "reset") await ensureDatabase(url).catch(() => undefined); // hosted DBs: may lack CREATEDB, ignore
  const sql = postgres(url, { onnotice: () => {} });
  try {
    if (cmd === "migrate") await migrate(sql);
    else if (cmd === "reset") {
      await dropAll(sql);
      await migrate(sql);
      const { seedAll } = await import("../features/demo/seed");
      await seedAll(sql, identityAdmin());
    } else if (cmd === "seed") {
      const { seedAll } = await import("../features/demo/seed");
      await seedAll(sql, identityAdmin());
    } else {
      console.error("usage: tsx scripts/db.ts <migrate|reset|seed|test>");
      process.exitCode = 1;
    }
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
