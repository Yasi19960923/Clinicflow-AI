import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { withService, withUser } from "@/lib/db";
import { getSessionUser, ORG_COOKIE } from "@/lib/auth/session";
import { AppError, forbidden, unauthenticated } from "@/lib/api/errors";
import { can, isRole, type Permission, type Role } from "@/lib/permissions";

export type Membership = { organizationId: string; organizationName: string; slug: string; role: Role; isDemo: boolean; demoExpiresAt: Date | null; timezone: string };

export type AuthContext = {
  userId: string;
  orgId: string;
  role: Role;
  org: Membership | null;
  memberships: Membership[];
  fullName: string;
  locale: "en" | "ar";
};

/**
 * Resolve the authenticated user and their ACTIVE organization. The org is
 * taken from the cf_org cookie only if the user is an active member (checked
 * under RLS); a client-supplied organization id is never trusted.
 */
export const getAuthContext = cache(async (): Promise<AuthContext | null> => {
  const user = await getSessionUser();
  if (!user) return null;
  if (user.provider === "supabase") await ensureProfile(user.userId, user.supabase?.fullName ?? null, user.supabase?.email ?? null);
  const { memberships, profile } = await withUser(user.userId, async (tx) => {
    const memberships = await tx<Array<{ organization_id: string; name: string; slug: string; role: string; is_demo: boolean; demo_expires_at: Date | null; timezone: string }>>`
      select m.organization_id, o.name, o.slug, m.role, o.is_demo, o.demo_expires_at, o.timezone
      from organization_memberships m join organizations o on o.id = m.organization_id
      where m.user_id = ${user.userId} and m.status = 'ACTIVE' and o.archived_at is null
        and (not o.is_demo or o.demo_expires_at > now()) -- an expired sandbox is never reachable, even before cleanup runs
      order by o.is_demo desc, o.created_at`;
    const [profile] = await tx<Array<{ full_name: string; preferred_locale: string }>>`select full_name, preferred_locale from profiles where id = ${user.userId}`;
    return { memberships, profile };
  });
  const list: Membership[] = memberships
    .filter((m) => isRole(m.role))
    .map((m) => ({ organizationId: m.organization_id, organizationName: m.name, slug: m.slug, role: m.role as Role, isDemo: m.is_demo, demoExpiresAt: m.demo_expires_at, timezone: m.timezone }));
  const jar = await cookies();
  const requested = jar.get(ORG_COOKIE)?.value;
  const active = list.find((m) => m.organizationId === requested) ?? list[0];
  if (!active) {
    return { userId: user.userId, orgId: "", role: "VIEWER", org: null, memberships: [], fullName: profile?.full_name ?? "", locale: (profile?.preferred_locale as "en" | "ar") ?? "en" };
  }
  return {
    userId: user.userId,
    orgId: active.organizationId,
    role: active.role,
    org: active,
    memberships: list,
    fullName: profile?.full_name ?? "User",
    locale: profile?.preferred_locale === "ar" ? "ar" : "en",
  };
});

/**
 * Supabase Auth users get their `profiles` row on first authenticated request (hosted projects have no trigger on
 * auth.users, and this app never writes the auth schema). Scoped to the id verified by Supabase Auth.
 */
async function ensureProfile(userId: string, fullName: string | null, email: string | null) {
  const name = (fullName?.trim() || email?.split("@")[0] || "User").slice(0, 120);
  await withService((tx) => tx`insert into profiles (id, full_name) values (${userId}, ${name}) on conflict (id) do nothing`);
}

/** Require an authenticated member (optionally with a permission). Throws AppError. */
export type OrgAuthContext = AuthContext & { org: Membership };

export async function requireAuth(permission?: Permission): Promise<OrgAuthContext> {
  const ctx = await getAuthContext();
  if (!ctx) throw unauthenticated();
  if (!ctx.orgId || !ctx.org) throw new AppError("FORBIDDEN", "No active organization membership. Complete onboarding first.");
  if (permission && !can(ctx.role, permission)) throw forbidden();
  return ctx as OrgAuthContext;
}

/**
 * Page-level guard for Server Components: redirects instead of throwing
 * (layouts and pages render in parallel, so the page must not throw on auth).
 */
export async function requirePage(permission?: Permission): Promise<OrgAuthContext> {
  const ctx = await getAuthContext();
  if (!ctx) redirect("/login");
  if (!ctx.orgId || !ctx.org) redirect("/onboarding");
  if (permission && !can(ctx.role, permission)) redirect("/dashboard?denied=1");
  return ctx as OrgAuthContext;
}
