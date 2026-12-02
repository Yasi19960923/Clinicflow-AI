import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { getLocale } from "next-intl/server";
import { getAuthContext } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { can, type Permission } from "@/lib/permissions";
import { isDemoMode } from "@/lib/env";
import { AppShell, type NavItem } from "@/components/layout/app-shell";

export const metadata: Metadata = { robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const NAV: Array<Omit<NavItem, "badge"> & { permission?: Permission; demoOnly?: boolean }> = [
  { href: "/dashboard", key: "dashboard", icon: "dashboard", group: "groupInsights" },
  { href: "/analytics", key: "analytics", icon: "analytics", group: "groupInsights", permission: "analytics:view" },
  { href: "/inbox", key: "inbox", icon: "inbox", group: "groupEngage", permission: "inbox:read" },
  { href: "/handover", key: "handover", icon: "handover", group: "groupEngage", permission: "inbox:read" },
  { href: "/leads", key: "leads", icon: "leads", group: "groupCrm", permission: "leads:read" },
  { href: "/contacts", key: "contacts", icon: "contacts", group: "groupCrm", permission: "leads:read" },
  { href: "/follow-ups", key: "followUps", icon: "followUps", group: "groupCrm", permission: "inbox:read" },
  { href: "/appointments", key: "appointments", icon: "appointments", group: "groupSchedule", permission: "appointments:read" },
  { href: "/calendar", key: "calendar", icon: "calendar", group: "groupSchedule", permission: "appointments:read" },
  { href: "/services", key: "services", icon: "services", group: "groupSchedule" },
  { href: "/ai-agent", key: "aiAgent", icon: "aiAgent", group: "groupAutomate" },
  { href: "/knowledge-base", key: "knowledgeBase", icon: "knowledgeBase", group: "groupAutomate" },
  { href: "/automations", key: "automations", icon: "automations", group: "groupAutomate", permission: "automations:view" },
  { href: "/demo", key: "demo", icon: "demo", group: "groupAutomate", demoOnly: true },
  { href: "/settings", key: "settings", icon: "settings", group: "groupAutomate" },
];

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getAuthContext();
  if (!ctx) redirect("/login");
  if (!ctx.org) redirect("/onboarding");
  const counts = await withUser(ctx.userId, async (tx) => {
    const [c] = await tx<{ handovers: number; unread_conv: number; notifications: number }[]>`
      select
        (select count(*)::int from human_handovers where organization_id = ${ctx.orgId} and status in ('PENDING','ASSIGNED')) as handovers,
        (select count(*)::int from conversations where organization_id = ${ctx.orgId} and unread_count > 0 and status not in ('RESOLVED','ARCHIVED')) as unread_conv,
        (select count(*)::int from notifications n where n.organization_id = ${ctx.orgId}
           and not exists (select 1 from notification_reads r where r.notification_id = n.id and r.user_id = ${ctx.userId})) as notifications`;
    return c ?? { handovers: 0, unread_conv: 0, notifications: 0 };
  });
  const demoVisible = isDemoMode() || ctx.org.isDemo;
  const nav: NavItem[] = NAV.filter((n) => (!n.permission || can(ctx.role, n.permission)) && (!n.demoOnly || demoVisible)).map(({ permission: _p, demoOnly: _d, ...n }) => ({
    ...n,
    badge: n.icon === "handover" ? counts.handovers : n.icon === "inbox" ? counts.unread_conv : undefined,
  }));
  const locale = (await getLocale()) === "ar" ? "ar" : "en";
  return (
    <AppShell
      nav={nav}
      user={{ name: ctx.fullName, role: ctx.role }}
      org={{ id: ctx.orgId, name: ctx.org.organizationName, isDemo: ctx.org.isDemo, demoExpiresAt: ctx.org.demoExpiresAt?.toISOString() ?? null }}
      orgs={ctx.memberships.map((m) => ({ id: m.organizationId, name: m.organizationName, role: m.role }))}
      unreadNotifications={counts.notifications}
      locale={locale}
    >
      {children}
    </AppShell>
  );
}
