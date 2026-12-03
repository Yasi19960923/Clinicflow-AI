/**
 * Hosted Supabase migrations through the official Supabase CLI (pinned), never through scripts/db.ts.
 *
 *   pnpm db:push:hosted                 dry run: lists the migrations that WOULD be applied (default)
 *   pnpm db:push:hosted --apply         applies them; requires CONFIRM_HOSTED_MIGRATION=<database host>
 *   pnpm db:rehearse:hosted             local rehearsal: fresh local database with the auth shim standing in for the
 *                                       Supabase-managed auth schema, `supabase db push`, then the SQL policy tests
 *
 * Connection: SUPABASE_DB_URL (preferred; the project's direct or session-pooler connection string) or DATABASE_URL.
 * The URL contains the database password: it is passed to the CLI as an argument and never printed (host only).
 * The CLI records applied versions in supabase_migrations.schema_migrations (the local cf_meta table is not used).
 * Nothing here touches the auth schema; supabase/bootstrap/local-shim.sql is only ever applied to the rehearsal DB.
 */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import { classifyDatabaseUrl, hostOf } from "../lib/db/target";

export const SUPABASE_CLI_VERSION = "3.2.0";
const root = join(__dirname, "..");

function cli(args: string[]): number {
  const bin = process.env.SUPABASE_CLI_BIN; // optional preinstalled binary (same pinned version)
  const [cmd, full] = bin ? [bin, args] : ["npx", ["--yes", `supabase@${SUPABASE_CLI_VERSION}`, ...args]];
  const r = spawnSync(cmd, [...full, "--workdir", root, "--agent", "no"], { stdio: "inherit", env: { ...process.env, SUPABASE_YES: "" } });
  return r.status ?? 1;
}

function fail(message: string): never {
  console.error(`Refused: ${message}`);
  process.exit(2);
}

async function push(apply: boolean) {
  const url = process.env.SUPABASE_DB_URL ?? process.env.DATABASE_URL;
  if (!url) fail("set SUPABASE_DB_URL (or DATABASE_URL) to the hosted project's connection string.");
  const target = classifyDatabaseUrl(url, process.env.DATABASE_TARGET);
  const host = hostOf(url) ?? "unparseable";
  if (target !== "supabase") fail(`${host} is not a hosted Supabase database (target: ${target}). For local databases use pnpm db:migrate; to rehearse use pnpm db:rehearse:hosted. Set DATABASE_TARGET=supabase only for a Supabase project behind a custom domain.`);
  if (apply && process.env.CONFIRM_HOSTED_MIGRATION !== host) {
    fail(`applying migrations to ${host} requires CONFIRM_HOSTED_MIGRATION=${host} (take a backup / confirm PITR first; see docs/deployment.md).`);
  }
  console.log(`${apply ? "Applying" : "Dry run of"} supabase/migrations to ${host} with Supabase CLI ${SUPABASE_CLI_VERSION}.`);
  const status = cli(["db", "push", `--remote=${url}`, ...(apply ? ["--yes"] : ["--dry-run"])]);
  process.exit(status);
}

/** Rehearses the hosted path on a disposable LOCAL database (refuses any non-local host). */
async function rehearse() {
  const base = process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/clinicflow";
  if (classifyDatabaseUrl(base, process.env.DATABASE_TARGET) !== "local") fail("the rehearsal only runs against a local PostgreSQL server.");
  const dbName = "clinicflow_hosted_rehearsal";
  const adminUrl = base.replace(/\/[^/?]+(\?.*)?$/, "/postgres");
  const testUrl = base.replace(/\/[^/?]+(\?.*)?$/, `/${dbName}`);
  const admin = postgres(adminUrl, { onnotice: () => {} });
  await admin.unsafe(`drop database if exists ${dbName} with (force)`);
  await admin.unsafe(`create database ${dbName}`);
  await admin.end();
  const sql = postgres(testUrl, { onnotice: () => {} });
  let failed = 0;
  try {
    // Stand-in for what Supabase provides on a hosted project (roles, auth.users, auth.uid()).
    await sql.unsafe(readFileSync(join(root, "supabase/bootstrap/local-shim.sql"), "utf8"));
    if (cli(["db", "push", `--remote=${testUrl}`, "--dry-run"]) !== 0) throw new Error("supabase db push --dry-run failed");
    if (cli(["db", "push", `--remote=${testUrl}`, "--yes"]) !== 0) throw new Error("supabase db push failed");
    const files = readdirSync(join(root, "supabase/migrations")).filter((f) => f.endsWith(".sql"));
    const n = (await sql<{ n: number }[]>`select count(*)::int as n from supabase_migrations.schema_migrations`)[0]?.n ?? 0;
    if (n !== files.length) throw new Error(`expected ${files.length} recorded migrations, found ${n}`);
    console.log(`PASS migrations recorded by the Supabase CLI: ${n}/${files.length}`);
    if (cli(["db", "push", `--remote=${testUrl}`, "--dry-run"]) !== 0) throw new Error("second dry run failed");
    for (const file of readdirSync(join(root, "supabase/tests")).filter((f) => f.endsWith(".sql")).sort()) {
      try {
        await sql.unsafe(readFileSync(join(root, "supabase/tests", file), "utf8"));
        console.log(`PASS ${file}`);
      } catch (err) {
        failed++;
        console.error(`FAIL ${file}: ${(err as Error).message}`);
      }
    }
  } finally {
    await sql.end();
    const cleanup = postgres(adminUrl, { onnotice: () => {} });
    await cleanup.unsafe(`drop database if exists ${dbName} with (force)`);
    await cleanup.end();
  }
  if (failed) {
    console.error(`${failed} SQL test file(s) failed after the Supabase CLI push`);
    process.exit(1);
  }
  console.log("Hosted migration rehearsal passed.");
}

const cmd = process.argv[2];
if (cmd === "push") push(process.argv.includes("--apply")).catch((e) => fail((e as Error).message));
else if (cmd === "rehearse") rehearse().catch((e) => { console.error((e as Error).message); process.exit(1); });
else {
  console.error("usage: tsx scripts/db-hosted.ts <push [--apply]|rehearse>");
  process.exit(1);
}
