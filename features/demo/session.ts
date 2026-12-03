import "server-only";
import { randomUUID } from "node:crypto";
import { withService } from "@/lib/db";
import { AppError } from "@/lib/api/errors";
import { log } from "@/lib/observability/logger";
import { seedOrganization } from "@/features/demo/seed";
import { DEMO_EMAIL_DOMAIN, identityAdmin, withCompensation, type IdentityAdmin } from "@/lib/auth/identity";

export const DEMO_TTL_HOURS = 4;
export const MAX_ACTIVE_DEMOS = 200;

/**
 * Provision an ISOLATED sandbox organization for a public visitor: a fresh
 * synthetic tenant, a passwordless demo user (OWNER of that tenant only), an
 * expiry, and AI request quotas. Visitors never share data or credentials.
 *
 * Users are created through the identity backend (local shim or Supabase Auth Admin API); on a hosted project the
 * app never writes `auth.users` itself. If provisioning fails, Admin-API users are deleted again (compensation).
 */
export async function createDemoWorkspace(ipHash: string, identity: IdentityAdmin = identityAdmin()): Promise<{ userId: string; orgId: string; expiresAt: Date }> {
  const expiresAt = new Date(Date.now() + DEMO_TTL_HOURS * 3_600_000);
  return withCompensation(identity, (created) =>
    withService(async (tx) => {
      const [active] = await tx<{ n: number }[]>`select count(*)::int as n from organizations where is_demo and demo_expires_at > now()`;
      if ((active?.n ?? 0) >= MAX_ACTIVE_DEMOS) throw new AppError("UNAVAILABLE", "The demo is at capacity. Please try again later.");
      const short = randomUUID().slice(0, 8);
      const userId = await identity.createUser(tx, { email: `visitor-${short}@${DEMO_EMAIL_DOMAIN}`, demo: true, metadata: { synthetic: true, full_name: "Demo Visitor" } });
      created.push(userId);
      await tx`insert into profiles (id, full_name) values (${userId}, 'Demo Visitor')`;
      const { orgId } = await seedOrganization(tx, {
        variant: "nova", name: "Nova Aesthetic Clinic (Demo)", slug: `nova-demo-${short}`, ownerUserId: userId, emailNamespace: `demo-${short}`,
        isDemo: true, demoExpiresAt: expiresAt, seed: 20261202, identity, createdUsers: created,
      });
      await tx`insert into demo_sessions (organization_id, user_id, ip_hash, expires_at) values (${orgId}, ${userId}, ${ipHash}, ${expiresAt})`;
      log.info("demo.created", { orgId, identity: identity.kind });
      return { userId, orgId, expiresAt };
    }),
  );
}

/**
 * Admin-API backends delete users only after the tenant transaction has committed: GoTrue's delete cascades into
 * rows that the open transaction may still lock. Users that still belong to any organization are kept.
 */
async function deleteOrphanedSyntheticUsersAfterCommit(identity: IdentityAdmin, candidates: string[]): Promise<number> {
  if (identity.kind === "local-shim" || candidates.length === 0) return 0;
  const orphaned = await withService((tx) => tx<{ id: string }[]>`
    select c.id from unnest(${candidates}::uuid[]) as c(id)
    where not exists (select 1 from organization_memberships m where m.user_id = c.id)`);
  try {
    return await identity.deleteSyntheticUsers(null, orphaned.map((r) => r.id));
  } catch (err) {
    // Tenant data is already gone; the orphaned synthetic identities hold no tenant data and are reported here for manual cleanup in the Supabase dashboard.
    log.warn("demo.identity_cleanup_failed", { count: orphaned.length, error: (err as Error).message });
    return 0;
  }
}

/** Reset the caller's own sandbox: delete it and provision a fresh one for the same demo user. */
export async function resetDemoWorkspace(userId: string, orgId: string, identity: IdentityAdmin = identityAdmin()): Promise<{ orgId: string }> {
  let staffIds: string[] = [];
  const result = await withCompensation(identity, (created) =>
    withService(async (tx) => {
      const [own] = await tx<{ ip_hash: string; expires_at: Date; ai_requests_used: number }[]>`select ip_hash, expires_at, ai_requests_used from demo_sessions where user_id = ${userId} and organization_id = ${orgId}`;
      if (!own) throw new AppError("FORBIDDEN", "Only your own demo sandbox can be reset.");
      const staff = await tx<{ user_id: string }[]>`select user_id from organization_memberships where organization_id = ${orgId} and user_id <> ${userId}`;
      staffIds = staff.map((s) => s.user_id);
      await tx`delete from organizations where id = ${orgId} and is_demo`;
      if (identity.kind === "local-shim") await identity.deleteSyntheticUsers(tx, staffIds);
      const short = randomUUID().slice(0, 8);
      const { orgId: newOrg } = await seedOrganization(tx, {
        variant: "nova", name: "Nova Aesthetic Clinic (Demo)", slug: `nova-demo-${short}`, ownerUserId: userId, emailNamespace: `demo-${short}`,
        isDemo: true, demoExpiresAt: own.expires_at, seed: 20261202, identity, createdUsers: created,
      });
      // The AI quota and the expiry carry over: resetting a sandbox never grants more AI requests or more time.
      await tx`insert into demo_sessions (organization_id, user_id, ip_hash, expires_at, ai_requests_used) values (${newOrg}, ${userId}, ${own.ip_hash}, ${own.expires_at}, ${own.ai_requests_used})`;
      return { orgId: newOrg };
    }),
  );
  await deleteOrphanedSyntheticUsersAfterCommit(identity, staffIds);
  return result;
}

/** Delete expired sandboxes (cascades to all tenant data) and their synthetic users. */
export async function cleanupExpiredDemos(identity: IdentityAdmin = identityAdmin()): Promise<number> {
  let userIds: string[] = [];
  const removed = await withService(async (tx) => {
    const expired = await tx<{ id: string }[]>`select id from organizations where is_demo and demo_expires_at < now()`;
    if (expired.length === 0) return 0;
    const ids = expired.map((e) => e.id);
    const users = await tx<{ user_id: string }[]>`select user_id from organization_memberships where organization_id = any (${ids}::uuid[])`;
    userIds = users.map((u) => u.user_id);
    await tx`delete from organizations where id = any (${ids}::uuid[])`;
    if (identity.kind === "local-shim") await identity.deleteSyntheticUsers(tx, userIds);
    return ids.length;
  });
  await deleteOrphanedSyntheticUsersAfterCommit(identity, userIds);
  return removed;
}
