/**
 * A hosted Supabase project reached through an alias (SSH tunnel on localhost, hosts-file name, CNAME) is classified
 * "local" by its URL. The server fingerprint must still stop destructive tooling and direct auth.users writes.
 * Simulated with a throwaway local database that carries the GoTrue marker table auth.schema_migrations.
 */
import { afterAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import postgres from "postgres";
import { closeDb, withService } from "@/lib/db";
import { IdentityConfigError, LocalShimIdentityAdmin } from "@/lib/auth/identity";

const base = process.env.DATABASE_URL!;
const aliasDb = "clinicflow_alias_guard";
const aliasUrl = base.replace(/\/[^/?]+(\?.*)?$/, `/${aliasDb}`);
const maintenance = base.replace(/\/[^/?]+(\?.*)?$/, "/postgres");

afterAll(async () => {
  await closeDb();
  const admin = postgres(maintenance, { onnotice: () => {} });
  await admin.unsafe(`drop database if exists ${aliasDb} with (force)`);
  await admin.end();
});

describe("hosted Supabase behind a local alias", () => {
  it("db:reset and db:migrate refuse and leave the Supabase-managed auth schema untouched", async () => {
    const admin = postgres(maintenance, { onnotice: () => {} });
    await admin.unsafe(`drop database if exists ${aliasDb} with (force)`);
    await admin.unsafe(`create database ${aliasDb}`);
    await admin.end();
    const sql = postgres(aliasUrl, { onnotice: () => {} });
    await sql.unsafe(`create schema auth; create table auth.schema_migrations (version text primary key); insert into auth.schema_migrations values ('gotrue-1');`);
    for (const cmd of ["reset", "migrate", "seed"]) {
      const r = spawnSync("npx", ["tsx", "scripts/db.ts", cmd], { env: { ...process.env, DATABASE_URL: aliasUrl, DATABASE_TARGET: "" }, encoding: "utf8" });
      expect(r.status, `${cmd}: ${r.stderr}`).toBe(2);
      expect(r.stderr).toContain("identifies as a hosted Supabase project");
    }
    const [row] = await sql<{ n: number }[]>`select count(*)::int as n from auth.schema_migrations`;
    expect(row!.n).toBe(1);
    const [noShim] = await sql<{ t: string | null }[]>`select to_regclass('auth.users')::text as t`;
    expect(noShim!.t).toBeNull();
    await sql.end();
  });

  it("the local-shim identity backend refuses to write auth.users on a Supabase-managed auth schema", async () => {
    const owner = postgres(base, { onnotice: () => {}, max: 1 });
    await expect(
      owner.begin(async (tx) => {
        await tx`create table auth.schema_migrations (version text primary key)`;
        await new LocalShimIdentityAdmin().createUser(tx, { email: "alias-check@demo.clinicflow.example", demo: true });
        throw new Error("ROLLBACK: the write was not refused"); // never commit the marker table, even if the guard fails
      }),
    ).rejects.toBeInstanceOf(IdentityConfigError);
    await owner.end();
    const [t] = await withService((tx) => tx<{ t: string | null }[]>`select to_regclass('auth.schema_migrations')::text as t`);
    expect(t!.t).toBeNull();
  });
});
