import "server-only";
import { randomUUID } from "node:crypto";
import { withService } from "@/lib/db";
import { AppError } from "@/lib/api/errors";
import { log } from "@/lib/observability/logger";
import { seedOrganization } from "@/features/demo/seed";

export const DEMO_TTL_HOURS = 4;
export const MAX_ACTIVE_DEMOS = 200;

/**
 * Provision an ISOLATED sandbox organization for a public visitor: a fresh
 * synthetic tenant, a passwordless demo user (OWNER of that tenant only), an
 * expiry, and AI request quotas. Visitors never share data or credentials.
 */
export async function createDemoWorkspace(ipHash: string): Promise<{ userId: string; orgId: string; expiresAt: Date }> {
  const expiresAt = new Date(Date.now() + DEMO_TTL_HOURS * 3_600_000);
  return withService(async (tx) => {
    const [active] = await tx<{ n: number }[]>`select count(*)::int as n from organizations where is_demo and demo_expires_at > now()`;
    if ((active?.n ?? 0) >= MAX_ACTIVE_DEMOS) throw new AppError("UNAVAILABLE", "The demo is at capacity. Please try again later.");
    const userId = randomUUID();
    const short = userId.slice(0, 8);
    await tx`insert into auth.users (id, email, email_confirmed_at, is_anonymous, raw_user_meta_data) values (${userId}, ${`visitor-${short}@demo.clinicflow.example`}, now(), true, ${tx.json({ demo: true })})`;
    await tx`insert into profiles (id, full_name) values (${userId}, 'Demo Visitor')`;
    const { orgId } = await seedOrganization(tx, {
      variant: "nova", name: "Nova Aesthetic Clinic (Demo)", slug: `nova-demo-${short}`, ownerUserId: userId, emailNamespace: `demo-${short}`,
      isDemo: true, demoExpiresAt: expiresAt, seed: 20261202,
    });
    await tx`insert into demo_sessions (organization_id, user_id, ip_hash, expires_at) values (${orgId}, ${userId}, ${ipHash}, ${expiresAt})`;
    log.info("demo.created", { orgId });
    return { userId, orgId, expiresAt };
  });
}

/** Reset the caller's own sandbox: delete it and provision a fresh one for the same demo user. */
export async function resetDemoWorkspace(userId: string, orgId: string): Promise<{ orgId: string }> {
  return withService(async (tx) => {
    const [own] = await tx<{ ip_hash: string; expires_at: Date }[]>`select ip_hash, expires_at from demo_sessions where user_id = ${userId} and organization_id = ${orgId}`;
    if (!own) throw new AppError("FORBIDDEN", "Only your own demo sandbox can be reset.");
    const staff = await tx<{ user_id: string }[]>`select user_id from organization_memberships where organization_id = ${orgId} and user_id <> ${userId}`;
    await tx`delete from organizations where id = ${orgId} and is_demo`;
    if (staff.length) await tx`delete from auth.users where id = any (${staff.map((s) => s.user_id)}::uuid[]) and email like '%@staff.clinicflow.example'`;
    const short = randomUUID().slice(0, 8);
    const { orgId: newOrg } = await seedOrganization(tx, { variant: "nova", name: "Nova Aesthetic Clinic (Demo)", slug: `nova-demo-${short}`, ownerUserId: userId, emailNamespace: `demo-${short}`, isDemo: true, demoExpiresAt: own.expires_at, seed: 20261202 });
    await tx`insert into demo_sessions (organization_id, user_id, ip_hash, expires_at) values (${newOrg}, ${userId}, ${own.ip_hash}, ${own.expires_at})`;
    return { orgId: newOrg };
  });
}

/** Delete expired sandboxes (cascades to all tenant data) and their synthetic users. */
export async function cleanupExpiredDemos(): Promise<number> {
  return withService(async (tx) => {
    const expired = await tx<{ id: string }[]>`select id from organizations where is_demo and demo_expires_at < now()`;
    if (expired.length === 0) return 0;
    const ids = expired.map((e) => e.id);
    const users = await tx<{ user_id: string }[]>`select user_id from organization_memberships where organization_id = any (${ids}::uuid[])`;
    await tx`delete from organizations where id = any (${ids}::uuid[])`;
    if (users.length) {
      await tx`delete from auth.users u where u.id = any (${users.map((x) => x.user_id)}::uuid[])
        and (u.is_anonymous or u.email like '%@staff.clinicflow.example')
        and not exists (select 1 from organization_memberships m where m.user_id = u.id)`;
    }
    return ids.length;
  });
}
