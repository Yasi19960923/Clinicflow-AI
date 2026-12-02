/** Rebuilds the integration test database (shim + migrations + seed) once per run. */
import postgres from "postgres";
import { execFileSync } from "node:child_process";

export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/clinicflow_test";
  const admin = postgres(url.replace(/\/[^/]+$/, "/postgres"), { onnotice: () => {} });
  const name = url.split("/").pop()!.split("?")[0]!;
  const exists = await admin`select 1 from pg_database where datname = ${name}`;
  if (exists.length === 0) await admin.unsafe(`create database ${name}`);
  await admin.end();
  execFileSync("npx", ["tsx", "scripts/db.ts", "reset"], { env: { ...process.env, DATABASE_URL: url }, stdio: "inherit" });
}
