import { describe, expect, it } from "vitest";
import { classifyDatabaseUrl, defaultSslMode, ledgerToolDecision, looksLikeHostedSupabase, toolingDecision, type DbCommand } from "@/lib/db/target";
import { IdentityConfigError, identityAdmin, isSyntheticIdentity, localPasswordAuthAllowed } from "@/lib/auth/identity";
import { safeNextPath } from "@/lib/auth/redirect";

describe("classifyDatabaseUrl", () => {
  it.each([
    ["postgres://postgres:postgres@localhost:5432/clinicflow", "local"],
    ["postgres://postgres:postgres@127.0.0.1/clinicflow", "local"],
    ["postgres://postgres:postgres@[::1]:5432/clinicflow", "local"],
    ["postgres://postgres:postgres@postgres:5432/clinicflow", "local"], // docker compose / CI service
    ["postgresql://postgres:pw@db.abcdefghijklmnop.supabase.co:5432/postgres", "supabase"],
    ["postgres://postgres.abcdefghijklmnop:pw@aws-0-eu-central-1.pooler.supabase.com:6543/postgres", "supabase"],
    ["postgres://u:p@db.example.net:5432/app", "remote"],
    ["postgres://u:p@localhost.attacker.example/app", "remote"],
    ["postgres://u:p@notsupabase.co/app", "remote"],
    ["not a url", "remote"],
    // Supavisor pooler reached through an SSH tunnel, a hosts-file alias or a custom domain: the tenant-qualified
    // user name still identifies a hosted project.
    ["postgres://postgres.abcdefghijklmnopqrst:pw@localhost:6543/postgres", "supabase"],
    ["postgres://postgres.abcdefghijklmnopqrst:pw@db:6543/postgres", "supabase"],
    ["postgres://postgres.abcdefghijklmnopqrst:pw@pg.my-company.example:5432/postgres", "supabase"],
    ["postgres://app.user:pw@localhost:5432/clinicflow", "local"], // a dotted user that is not a project ref
  ])("%s → %s", (url, expected) => {
    expect(classifyDatabaseUrl(url)).toBe(expected);
  });

  it("honours an explicit operator override and ignores unknown values", () => {
    expect(classifyDatabaseUrl("postgres://u:p@db.custom-domain.example/app", "supabase")).toBe("supabase");
    expect(classifyDatabaseUrl("postgres://u:p@localhost/app", "bogus")).toBe("local");
  });
});

describe("toolingDecision", () => {
  const all: DbCommand[] = ["migrate", "reset", "seed", "test"];
  it("allows everything locally", () => {
    for (const c of all) expect(toolingDecision(c, "local").allowed).toBe(true);
  });
  it("never applies the shim, drops auth or creates databases on hosted Supabase — even with the remote opt-in", () => {
    for (const c of ["migrate", "reset", "test"] as const) {
      const d = toolingDecision(c, "supabase", { allowRemote: true, supabaseAdminConfigured: true, seedPasswordExplicit: true });
      expect(d.allowed).toBe(false);
      if (!d.allowed) expect(d.reason).toContain("db:push:hosted");
    }
  });
  it("seeds hosted Supabase only through the Admin API with an explicit password", () => {
    expect(toolingDecision("seed", "supabase").allowed).toBe(false);
    expect(toolingDecision("seed", "supabase", { supabaseAdminConfigured: true }).allowed).toBe(false);
    expect(toolingDecision("seed", "supabase", { supabaseAdminConfigured: true, seedPasswordExplicit: true }).allowed).toBe(true);
  });
  it("refuses every command when the SERVER identifies as hosted Supabase behind a local or remote alias", () => {
    for (const target of ["local", "remote"] as const) {
      for (const c of all) {
        const d = toolingDecision(c, target, { allowRemote: true, supabaseAdminConfigured: true, seedPasswordExplicit: true, serverLooksHosted: true });
        expect(d.allowed).toBe(false);
      }
    }
    // Correctly classified hosted projects keep the normal hosted policy (seed via the Admin API only).
    expect(toolingDecision("seed", "supabase", { supabaseAdminConfigured: true, seedPasswordExplicit: true, serverLooksHosted: true }).allowed).toBe(true);
    expect(toolingDecision("reset", "supabase", { serverLooksHosted: true }).allowed).toBe(false);
  });
  it("fingerprints hosted Supabase by its roles or GoTrue migrations table", () => {
    expect(looksLikeHostedSupabase({ supabaseRoles: 0, gotrueMigrations: false })).toBe(false);
    expect(looksLikeHostedSupabase({ supabaseRoles: 2, gotrueMigrations: false })).toBe(true);
    expect(looksLikeHostedSupabase({ supabaseRoles: 0, gotrueMigrations: true })).toBe(true);
  });
  it("requires an explicit opt-in for destructive tooling on other remote hosts", () => {
    expect(toolingDecision("reset", "remote").allowed).toBe(false);
    expect(toolingDecision("migrate", "remote").allowed).toBe(false);
    expect(toolingDecision("reset", "remote", { allowRemote: true }).allowed).toBe(true);
    expect(toolingDecision("seed", "remote").allowed).toBe(true);
  });
});

describe("ledgerToolDecision (pnpm ai:budget)", () => {
  it("runs on a local server without confirmation", () => {
    expect(ledgerToolDecision({ target: "local", serverLooksHosted: false, host: "localhost" }).allowed).toBe(true);
  });
  it("refuses a hosted project behind a local-looking tunnel or alias unless that host is confirmed", () => {
    const d = ledgerToolDecision({ target: "local", serverLooksHosted: true, host: "localhost" });
    expect(d.allowed).toBe(false);
    if (!d.allowed) expect(d.reason).toContain("tunnel or alias");
    expect(ledgerToolDecision({ target: "local", serverLooksHosted: true, host: "localhost", confirmHost: "localhost" }).allowed).toBe(true);
  });
  it("needs the exact host confirmed for Supabase and other remote databases", () => {
    for (const target of ["supabase", "remote"] as const) {
      expect(ledgerToolDecision({ target, serverLooksHosted: false, host: "db.example.supabase.co" }).allowed).toBe(false);
      expect(ledgerToolDecision({ target, serverLooksHosted: false, host: "db.example.supabase.co", confirmHost: "other.example" }).allowed).toBe(false);
      expect(ledgerToolDecision({ target, serverLooksHosted: false, host: "db.example.supabase.co", confirmHost: "db.example.supabase.co" }).allowed).toBe(true);
    }
    expect(ledgerToolDecision({ target: "remote", serverLooksHosted: false, host: null, confirmHost: "" }).allowed).toBe(false);
  });
  it("refuses when the server cannot be identified", () => {
    expect(ledgerToolDecision({ target: "local", serverLooksHosted: null, host: "localhost" }).allowed).toBe(false);
    expect(ledgerToolDecision({ target: "supabase", serverLooksHosted: null, host: "h", confirmHost: "h" }).allowed).toBe(false);
  });
});

describe("identity backend selection", () => {
  const supabaseDb = "postgres://postgres:pw@db.abcdefghijklmnop.supabase.co:5432/postgres";
  it("uses the local shim for local databases, even when Supabase variables are set", () => {
    expect(identityAdmin({ DATABASE_URL: "postgres://localhost/clinicflow" }).kind).toBe("local-shim");
    expect(identityAdmin({ DATABASE_URL: "postgres://localhost/clinicflow", NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test" }).kind).toBe("local-shim");
  });
  it("uses the Supabase Auth Admin API for hosted projects and fails closed without credentials", () => {
    expect(identityAdmin({ DATABASE_URL: supabaseDb, NEXT_PUBLIC_SUPABASE_URL: "https://abcdefghijklmnop.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test" }).kind).toBe("supabase-admin-api");
    expect(() => identityAdmin({ DATABASE_URL: supabaseDb })).toThrow(IdentityConfigError);
  });
  it("disables the built-in password provider on hosted Supabase", () => {
    expect(localPasswordAuthAllowed({ DATABASE_URL: "postgres://localhost/clinicflow" })).toBe(true);
    expect(localPasswordAuthAllowed({ DATABASE_URL: supabaseDb })).toBe(false);
  });
});

describe("isSyntheticIdentity", () => {
  it("recognises demo visitors and seeded staff only", () => {
    expect(isSyntheticIdentity({ email: "visitor-1@demo.clinicflow.example" })).toBe(true);
    expect(isSyntheticIdentity({ email: "nurse.demo-1@STAFF.clinicflow.example" })).toBe(true);
    expect(isSyntheticIdentity({ email: "someone@gmail.example", is_anonymous: true })).toBe(true);
    expect(isSyntheticIdentity({ email: "someone@clinic.example", app_metadata: { clinicflow_demo: true } })).toBe(true);
    expect(isSyntheticIdentity({ email: "owner@clinic.example" })).toBe(false);
    expect(isSyntheticIdentity({ email: "x@demo.clinicflow.example.attacker.example" })).toBe(false);
    expect(isSyntheticIdentity({ email: "owner@clinic.example", app_metadata: { clinicflow_demo: "true" } })).toBe(false);
  });
});

describe("safeNextPath", () => {
  it.each([
    ["/onboarding", "/onboarding"],
    ["/reset-password?x=1", "/reset-password?x=1"],
    [null, "/dashboard"],
    ["https://evil.example", "/dashboard"],
    ["//evil.example", "/dashboard"],
    ["/\\evil.example", "/dashboard"],
    ["/ok\u0000", "/dashboard"],
    ["dashboard", "/dashboard"],
  ])("%s → %s", (raw, expected) => {
    expect(safeNextPath(raw)).toBe(expected);
  });
});

describe("defaultSslMode", () => {
  it("requires TLS for hosted databases unless configured explicitly", () => {
    expect(defaultSslMode("postgres://localhost/x", "local")).toBeUndefined();
    expect(defaultSslMode("postgres://u:p@db.ref.supabase.co:5432/postgres", "supabase")).toBe("require");
    expect(defaultSslMode("postgres://u:p@db.example.net/app", "remote")).toBe("require");
    expect(defaultSslMode("postgres://u:p@db.ref.supabase.co/postgres?sslmode=verify-full", "supabase")).toBeUndefined();
    expect(defaultSslMode("postgres://u:p@db.example.net/app", "remote", "disable")).toBeUndefined();
  });
});
