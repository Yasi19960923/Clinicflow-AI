/**
 * Hosted-identity path without a hosted project: a stub of the Supabase Auth (GoTrue) Admin API backed by the local
 * shim's auth.users table. Verifies that demo sandboxes on the Supabase path create and delete users ONLY through the
 * Admin API (secret key required), delete them after the tenant transaction commits, never delete real accounts, and
 * compensate when provisioning fails. Not a substitute for a live Supabase test (documented in docs/testing.md).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, withService } from "@/lib/db";
import { SupabaseAdminIdentityAdmin } from "@/lib/auth/identity";
import { cleanupExpiredDemos, createDemoWorkspace, resetDemoWorkspace } from "@/features/demo/session";

const SECRET = "sb_secret_stub_for_tests_only";
const sql = postgres(process.env.DATABASE_URL!, { onnotice: () => {}, max: 2 });

type StubUser = { id: string; email: string; app_metadata: Record<string, unknown>; user_metadata: Record<string, unknown>; is_anonymous: boolean };
const stub = { created: new Map<string, StubUser>(), deleted: [] as string[], unauthorized: 0, failCreateAfter: Infinity, creates: 0 };
let server: Server;
let identity: SupabaseAdminIdentityAdmin;

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

function send(res: ServerResponse, status: number, payload: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(payload));
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const auth = req.headers.authorization;
  if (req.headers.apikey !== SECRET || (auth !== undefined && auth !== `Bearer ${SECRET}`)) {
    stub.unauthorized++;
    return send(res, 401, { code: 401, error_code: "no_authorization", msg: "invalid key" });
  }
  const url = new URL(req.url ?? "/", "http://stub");
  const m = /^\/auth\/v1\/admin\/users(?:\/([0-9a-f-]{36}))?$/.exec(url.pathname);
  if (!m) return send(res, 404, { code: 404, msg: "not found" });
  const id = m[1];
  if (req.method === "POST" && !id) {
    const b = await body(req);
    if (++stub.creates > stub.failCreateAfter) return send(res, 500, { code: 500, msg: "stub failure" });
    const appMeta = (b.app_metadata ?? {}) as Record<string, unknown>;
    const userMeta = (b.user_metadata ?? {}) as Record<string, unknown>;
    const isAnon = appMeta.clinicflow_demo === true;
    // GoTrue commits immediately, outside the caller's transaction.
    const [row] = await sql<{ id: string }[]>`insert into auth.users (email, email_confirmed_at, is_anonymous, raw_user_meta_data)
      values (${String(b.email)}, now(), ${isAnon}, ${sql.json(userMeta as postgres.JSONValue)}) returning id`;
    const user: StubUser = { id: row!.id, email: String(b.email), app_metadata: appMeta, user_metadata: userMeta, is_anonymous: isAnon };
    stub.created.set(user.id, user);
    return send(res, 200, { ...user, aud: "authenticated", role: "authenticated", email_confirmed_at: new Date().toISOString() });
  }
  if (req.method === "GET" && id) {
    const user = stub.created.get(id);
    const [row] = await sql<{ email: string; is_anonymous: boolean }[]>`select email, is_anonymous from auth.users where id = ${id}`;
    if (!row) return send(res, 404, { code: 404, error_code: "user_not_found", msg: "User not found" });
    return send(res, 200, { id, email: row.email, is_anonymous: row.is_anonymous, app_metadata: user?.app_metadata ?? {}, user_metadata: user?.user_metadata ?? {}, aud: "authenticated" });
  }
  if (req.method === "DELETE" && id) {
    const rows = await sql`delete from auth.users where id = ${id} returning id`;
    if (rows.length === 0) return send(res, 404, { code: 404, error_code: "user_not_found", msg: "User not found" });
    stub.deleted.push(id);
    stub.created.delete(id);
    return send(res, 200, {});
  }
  return send(res, 405, { code: 405, msg: "method not allowed" });
}

beforeAll(async () => {
  server = createServer((req, res) => { handle(req, res).catch((e) => send(res, 500, { msg: String(e) })); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  identity = new SupabaseAdminIdentityAdmin(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, SECRET);
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await sql.end();
  await closeDb();
});

beforeEach(() => {
  stub.deleted = [];
  stub.unauthorized = 0;
  stub.failCreateAfter = Infinity;
  stub.creates = 0;
});

const members = (orgId: string) => withService((tx) => tx<{ user_id: string }[]>`select user_id from organization_memberships where organization_id = ${orgId}`);
const usersExist = async (ids: string[]) => (await sql<{ id: string }[]>`select id from auth.users where id = any (${ids}::uuid[])`).map((r) => r.id);

describe("Supabase Auth Admin API identity backend (stub GoTrue)", () => {
  it("creates every sandbox user through the Admin API and marks them synthetic", async () => {
    const ws = await createDemoWorkspace("ip-hash-supabase-1", identity);
    const ids = (await members(ws.orgId)).map((m) => m.user_id);
    expect(ids.length).toBeGreaterThan(1);
    for (const id of ids) {
      const u = stub.created.get(id);
      expect(u, `member ${id} was not created through the Admin API`).toBeDefined();
      expect(u!.app_metadata.clinicflow_synthetic).toBe(true);
    }
    expect(stub.created.get(ws.userId)!.app_metadata.clinicflow_demo).toBe(true);
    expect(stub.unauthorized).toBe(0);
  });

  it("deletes expired sandbox users after commit, but never a real account invited into the sandbox", async () => {
    const ws = await createDemoWorkspace("ip-hash-supabase-2", identity);
    const synthetic = (await members(ws.orgId)).map((m) => m.user_id);
    const [real] = await sql<{ id: string }[]>`insert into auth.users (email, email_confirmed_at) values (${`real-${Date.now()}@clinic.example`}, now()) returning id`;
    await withService((tx) => tx`insert into profiles (id, full_name) values (${real!.id}, 'Real Person')`);
    await withService((tx) => tx`insert into organization_memberships (organization_id, user_id, role) values (${ws.orgId}, ${real!.id}, 'VIEWER')`);
    await withService((tx) => tx`update organizations set demo_expires_at = now() - interval '1 minute' where id = ${ws.orgId}`);

    expect(await cleanupExpiredDemos(identity)).toBeGreaterThanOrEqual(1);
    expect(await usersExist(synthetic)).toEqual([]);
    expect(stub.deleted).toEqual(expect.arrayContaining(synthetic));
    expect(await usersExist([real!.id])).toEqual([real!.id]);
    expect(stub.deleted).not.toContain(real!.id);
    await sql`delete from auth.users where id = ${real!.id}`;
  });

  it("reset replaces the sandbox and removes the old staff users through the Admin API", async () => {
    const ws = await createDemoWorkspace("ip-hash-supabase-3", identity);
    const oldStaff = (await members(ws.orgId)).map((m) => m.user_id).filter((id) => id !== ws.userId);
    const { orgId } = await resetDemoWorkspace(ws.userId, ws.orgId, identity);
    expect(orgId).not.toBe(ws.orgId);
    expect(await usersExist(oldStaff)).toEqual([]);
    expect(await usersExist([ws.userId])).toEqual([ws.userId]);
    const newMembers = (await members(orgId)).map((m) => m.user_id);
    expect(newMembers).toContain(ws.userId);
    for (const id of newMembers) expect(stub.created.has(id)).toBe(true);
  });

  it("compensates: users created before a provisioning failure are deleted again and no tenant data remains", async () => {
    stub.failCreateAfter = 3;
    const before = stub.created.size;
    const orgsBefore = (await withService((tx) => tx<{ n: number }[]>`select count(*)::int as n from organizations where is_demo`))[0]?.n;
    await expect(createDemoWorkspace("ip-hash-supabase-4", identity)).rejects.toThrow(/createUser failed/);
    expect(stub.deleted.length).toBe(3);
    expect(await usersExist(stub.deleted)).toEqual([]);
    expect(stub.created.size).toBe(before);
    const orgsAfter = (await withService((tx) => tx<{ n: number }[]>`select count(*)::int as n from organizations where is_demo`))[0]?.n;
    expect(orgsAfter).toBe(orgsBefore);
  });

  it("is rejected by the Admin API without the secret key", async () => {
    const wrong = new SupabaseAdminIdentityAdmin(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, "sb_secret_wrong");
    await expect(createDemoWorkspace("ip-hash-supabase-5", wrong)).rejects.toThrow(/createUser failed \(401\)/);
    expect(stub.unauthorized).toBeGreaterThan(0);
  });
});
