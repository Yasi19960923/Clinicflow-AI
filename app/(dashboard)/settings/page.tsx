import Link from "next/link";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { can, PERMISSIONS, ROLES, ROLE_DESCRIPTIONS } from "@/lib/permissions";
import { PageHeader, formatDateTime, relativeTime } from "@/components/shared/page";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { BranchHoursForm, IntegrationCard, InviteForm, MemberControls, OrgSettingsForm, PrivacyTools, RetentionForm, TemplateEditor } from "@/components/settings/settings-forms";
import { DemoResetButton } from "@/components/settings/demo-reset";

export const metadata = { title: "Settings" };

const TABS = [
  ["organization", "Organization & booking"], ["branches", "Branches & hours"], ["team", "Team"], ["roles", "Roles & permissions"], ["providers", "Providers"],
  ["integrations", "Integrations"], ["templates", "Message templates"], ["privacy", "Privacy & retention"], ["audit", "Audit logs"], ["outbox", "Email outbox (mock)"],
] as const;

const INTEGRATION_DESC: Record<string, string> = {
  WHATSAPP: "Meta WhatsApp Cloud API. Live sending requires a verified business, approved templates, credentials and LIVE_MESSAGING_ENABLED=true.",
  EMAIL: "Provider-independent email adapter (Resend adapter implemented). Demo mode stores emails in the mock outbox.",
  INSTAGRAM: "Instagram messaging requires an approved Meta app and webhook subscription. Simulated only.",
  FACEBOOK: "Messenger requires an approved Meta app and page subscription. Simulated only.",
  GOOGLE_CALENDAR: "One-way sync of confirmed appointments (minimal event content). OAuth connect flow not implemented; mock calendar active.",
  EXTERNAL_CRM: "Generic HMAC-signed REST webhook connector with field mapping. Mock external CRM in demo.",
  N8N: "Separately hosted n8n claims N8N-executor jobs via signed internal APIs.",
  OPENAI: "OpenAI Responses API for Flow Assistant; deterministic mock provider without an API key.",
};

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const sp = await searchParams;
  const ctx = await requirePage();
  const tab = TABS.some(([k]) => k === sp.tab) ? sp.tab! : "organization";
  const data = await withUser(ctx.userId, async (tx) => {
    switch (tab) {
      case "organization": { const [o] = await tx<Array<{ name: string; default_locale: string; settings: Record<string, never> }>>`select name, default_locale, settings from organizations where id = ${ctx.orgId}`; return { org: o }; }
      case "branches": return { branches: await tx<Array<{ id: string; name: string; address: string | null; phone: string | null; hours: Array<{ weekday: number; opens: string | null; closes: string | null; closed: boolean }> }>>`
        select b.id, b.name, b.address, b.phone, coalesce((select json_agg(json_build_object('weekday', h.weekday, 'opens', to_char(h.opens_at, 'HH24:MI'), 'closes', to_char(h.closes_at, 'HH24:MI'), 'closed', h.is_closed)) from branch_operating_hours h where h.branch_id = b.id), '[]') as hours
        from branches b where b.organization_id = ${ctx.orgId} order by b.name` };
      case "team": return {
        members: await tx<Array<{ user_id: string; full_name: string; role: string; status: string; created_at: Date }>>`select m.user_id, p.full_name, m.role, m.status, m.created_at from organization_memberships m join profiles p on p.id = m.user_id where m.organization_id = ${ctx.orgId} order by m.role, p.full_name`,
        invites: can(ctx.role, "team:view") ? await tx<Array<{ email: string; role: string; status: string; expires_at: Date }>>`select email, role, status, expires_at from organization_invitations where organization_id = ${ctx.orgId} order by created_at desc limit 20` : [],
      };
      case "providers": return { providers: await tx<Array<{ id: string; display_name: string; title: string; branch: string; color: string; services: string[] }>>`select p.id, p.display_name, p.title, b.name as branch, p.color, coalesce((select array_agg(s.name) from provider_services ps join services s on s.id = ps.service_id where ps.provider_id = p.id), '{}') as services from providers p join branches b on b.id = p.primary_branch_id where p.organization_id = ${ctx.orgId} order by p.display_name` };
      case "integrations": return { integrations: can(ctx.role, "integrations:view") ? await tx<Array<{ provider: string; status: string; mode: string; secret_hint: string | null; external_account_id: string | null; last_checked_at: Date | null; verified_at: Date | null }>>`select provider, status, mode, secret_hint, external_account_id, last_checked_at, verified_at from integration_connections where organization_id = ${ctx.orgId} order by provider` : [] };
      case "templates": return { templates: await tx<Array<{ id: string; key: string; language: string; body: string; provider_template_name: string | null; provider_approved: boolean; is_active: boolean }>>`select id, key, language, body, provider_template_name, provider_approved, is_active from communication_templates where organization_id = ${ctx.orgId} order by key, language` };
      case "privacy": { const [r] = can(ctx.role, "settings:manage") ? await tx<Array<Record<string, number>>>`select message_retention_days as "messageRetentionDays", webhook_payload_retention_days as "webhookPayloadRetentionDays", ai_interaction_retention_days as "aiInteractionRetentionDays", audit_log_retention_days as "auditLogRetentionDays" from retention_policies where organization_id = ${ctx.orgId}` : []; return { retention: r }; }
      case "audit": return { audit: can(ctx.role, "audit:view") ? await tx<Array<{ id: number; action: string; entity_type: string; entity_id: string | null; actor_type: string; created_at: Date; actor: string | null; metadata: Record<string, unknown> }>>`select a.id, a.action, a.entity_type, a.entity_id, a.actor_type, a.created_at, p.full_name as actor, a.metadata from audit_logs a left join profiles p on p.id = a.actor_user_id where a.organization_id = ${ctx.orgId} order by a.created_at desc limit 100` : [] };
      case "outbox": return { outbox: can(ctx.role, "org:manage") ? await tx<Array<{ id: string; to_address: string; subject: string; body: string; purpose: string; created_at: Date }>>`select id, to_address, subject, body, purpose, created_at from mock_email_outbox where organization_id = ${ctx.orgId} order by created_at desc limit 50` : [] };
      default: return {};
    }
  });
  type D = {
    org?: { name: string; default_locale: string; settings: Record<string, never> };
    branches?: Array<{ id: string; name: string; address: string | null; phone: string | null; hours: Array<{ weekday: number; opens: string | null; closes: string | null; closed: boolean }> }>;
    members?: Array<{ user_id: string; full_name: string; role: string; status: string; created_at: Date }>;
    invites?: Array<{ email: string; role: string; status: string; expires_at: Date }>;
    providers?: Array<{ id: string; display_name: string; title: string; branch: string; color: string; services: string[] }>;
    integrations?: Array<{ provider: string; status: string; mode: string; secret_hint: string | null; external_account_id: string | null; last_checked_at: Date | null; verified_at: Date | null }>;
    templates?: Array<{ id: string; key: string; language: string; body: string; provider_template_name: string | null; provider_approved: boolean; is_active: boolean }>;
    retention?: Record<string, number>;
    audit?: Array<{ id: number; action: string; entity_type: string; entity_id: string | null; actor_type: string; created_at: Date; actor: string | null; metadata: Record<string, unknown> }>;
    outbox?: Array<{ id: string; to_address: string; subject: string; body: string; purpose: string; created_at: Date }>;
  };
  const d = data as unknown as D;
  const st = (d.org?.settings ?? {}) as { booking?: { minNoticeMinutes: number; maxHorizonDays: number; slotIntervalMinutes: number }; followUp?: { delaysHours: number[]; maxSteps: number }; reminders?: { offsetsHours: number[] } };
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Settings" description={`${ctx.org.organizationName} · your role: ${ctx.role.toLowerCase()}`} actions={ctx.org.isDemo && can(ctx.role, "demo:reset") ? <DemoResetButton /> : undefined} />
      <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
        <nav aria-label="Settings sections" className="flex gap-1 overflow-x-auto lg:flex-col">
          {TABS.map(([k, label]) => <Link key={k} href={`?tab=${k}`} aria-current={tab === k ? "page" : undefined} className={cn("whitespace-nowrap rounded-md px-3 py-2 text-sm", tab === k ? "bg-accent-soft font-medium text-primary" : "text-muted-foreground hover:bg-muted")}>{label}</Link>)}
        </nav>
        <div className="grid content-start gap-4">
          {tab === "organization" && d.org && <Card><CardHeader><CardTitle>Organization, appointments & automation defaults</CardTitle></CardHeader><CardContent>
            <OrgSettingsForm canEdit={can(ctx.role, "settings:manage")} initial={{ name: d.org.name, defaultLocale: d.org.default_locale, booking: st.booking ?? { minNoticeMinutes: 120, maxHorizonDays: 60, slotIntervalMinutes: 15 }, followUp: st.followUp ?? { delaysHours: [24, 72, 168], maxSteps: 3 }, reminders: st.reminders ?? { offsetsHours: [24, 2] } }} />
            <p className="mt-4 text-xs text-muted-foreground">Currency: AED (amounts stored in fils) · Timezone: Asia/Dubai · Notification preferences: in-app, role-targeted (email/push delivery not implemented).</p>
          </CardContent></Card>}
          {tab === "branches" && (d.branches as Array<{ id: string; name: string; address: string | null; phone: string | null; hours: Array<{ weekday: number; opens: string | null; closes: string | null; closed: boolean }> }>).map((b) => (
            <Card key={b.id}><CardHeader><CardTitle>{b.name}</CardTitle><p className="text-xs text-muted-foreground">{b.address} · {b.phone}</p></CardHeader><CardContent><BranchHoursForm branchId={b.id} hours={b.hours} canEdit={can(ctx.role, "settings:manage")} /></CardContent></Card>
          ))}
          {tab === "team" && <Card><CardHeader><CardTitle>Team members</CardTitle></CardHeader><CardContent className="grid gap-4">
            {can(ctx.role, "team:manage") && <InviteForm />}
            <ul className="divide-y divide-border">{(d.members ?? []).map((m) => <li key={m.user_id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"><span>{m.full_name} {m.status !== "ACTIVE" && <Badge tone="danger">{m.status.toLowerCase()}</Badge>}{m.user_id === ctx.userId && <Badge tone="primary">you</Badge>}</span><MemberControls userId={m.user_id} role={m.role} status={m.status} canEdit={can(ctx.role, "team:manage") && m.user_id !== ctx.userId} /></li>)}</ul>
            {(d.invites ?? []).length > 0 && <div><p className="mb-1 text-xs font-medium text-muted-foreground">Invitations</p><ul className="text-xs">{(d.invites ?? []).map((i, k) => <li key={k}>{i.email} · {i.role.toLowerCase()} · {i.status.toLowerCase()} · expires {formatDateTime(i.expires_at)}</li>)}</ul></div>}
          </CardContent></Card>}
          {tab === "roles" && <Card><CardHeader><CardTitle>Permission matrix</CardTitle><p className="text-xs text-muted-foreground">Enforced on the server for every request and independently by PostgreSQL Row Level Security.</p></CardHeader><CardContent>
            <ul className="mb-4 grid gap-1 text-sm sm:grid-cols-2">{ROLES.map((r) => <li key={r}><b>{r.toLowerCase()}</b> — <span className="text-muted-foreground">{ROLE_DESCRIPTIONS[r]}</span></li>)}</ul>
            <div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr><th className="py-1 text-start">Permission</th>{ROLES.map((r) => <th key={r} className="px-1 text-center font-medium">{r.slice(0, 5).toLowerCase()}</th>)}</tr></thead>
              <tbody>{Object.entries(PERMISSIONS).map(([p, roles]) => <tr key={p} className="border-t border-border"><td className="py-1 font-mono">{p}</td>{ROLES.map((r) => <td key={r} className="text-center">{(roles as readonly string[]).includes(r) ? <span className="text-success" aria-label="allowed">●</span> : <span className="text-muted-foreground" aria-label="denied">·</span>}</td>)}</tr>)}</tbody></table></div>
          </CardContent></Card>}
          {tab === "providers" && <Card><CardHeader><CardTitle>Providers (fictional)</CardTitle></CardHeader><CardContent><ul className="divide-y divide-border text-sm">{(d.providers ?? []).map((p) => <li key={p.id} className="flex items-start gap-3 py-2"><span className="mt-1 size-3 rounded-full" style={{ background: p.color }} /><span><span className="font-medium">{p.display_name}</span> · {p.title} · {p.branch}<span className="block text-xs text-muted-foreground">{p.services.join(", ")}</span></span></li>)}</ul></CardContent></Card>}
          {tab === "integrations" && <div className="grid gap-3 md:grid-cols-2">{(d.integrations ?? []).map((i) => <IntegrationCard key={i.provider} provider={i.provider} status={i.status} mode={i.mode} hint={i.secret_hint} externalAccountId={i.external_account_id} lastChecked={i.last_checked_at?.toISOString() ?? null} verified={Boolean(i.verified_at)} canManage={can(ctx.role, "integrations:manage")} description={INTEGRATION_DESC[i.provider] ?? ""} />)}{!can(ctx.role, "integrations:view") && <p className="text-sm text-muted-foreground">Your role cannot view integrations.</p>}</div>}
          {tab === "templates" && <Card><CardHeader><CardTitle>Message templates</CardTitle><p className="text-xs text-muted-foreground">Seeded templates are EXAMPLES and are not approved by Meta. Outside the 24-hour WhatsApp window the live adapter only sends templates explicitly mapped to an approved Meta template.</p></CardHeader><CardContent className="grid gap-3">{(d.templates ?? []).map((t) => <TemplateEditor key={t.id} t={t} canEdit={can(ctx.role, "settings:manage")} />)}</CardContent></Card>}
          {tab === "privacy" && <>
            <Card><CardHeader><CardTitle>Retention policy</CardTitle><p className="text-xs text-muted-foreground">Configured retention windows. Automated purging and backup/log deletion are documented limitations (docs/privacy-and-compliance.md).</p></CardHeader><CardContent>{d.retention ? <RetentionForm initial={d.retention} canEdit={can(ctx.role, "privacy:manage")} /> : <p className="text-sm text-muted-foreground">Not available for your role.</p>}</CardContent></Card>
            {can(ctx.role, "privacy:manage") && <Card><CardHeader><CardTitle>Data export & erasure</CardTitle></CardHeader><CardContent><PrivacyTools /></CardContent></Card>}
            <Card><CardContent className="pt-4 text-xs text-muted-foreground">Synthetic-data portfolio build. No DHA, DoH, MOHAP, HIPAA or GDPR compliance is claimed. See the <Link href="/privacy" className="text-primary underline">privacy notice</Link>.</CardContent></Card>
          </>}
          {tab === "audit" && <Card><CardHeader><CardTitle>Audit log</CardTitle><p className="text-xs text-muted-foreground">Append-only; updates are rejected by a database trigger. Metadata is redacted.</p></CardHeader><CardContent>
            {(d.audit ?? []).length === 0 ? <p className="text-sm text-muted-foreground">No entries or no permission.</p> : <ul className="divide-y divide-border text-xs">{(d.audit ?? []).map((a) => <li key={a.id} className="grid gap-0.5 py-2"><span><b>{a.action}</b> · {a.entity_type} · {a.actor ?? a.actor_type.toLowerCase()} · {relativeTime(a.created_at)}</span><code className="truncate text-muted-foreground">{JSON.stringify(a.metadata)}</code></li>)}</ul>}
          </CardContent></Card>}
          {tab === "outbox" && <Card><CardHeader><CardTitle>Mock email outbox</CardTitle><p className="text-xs text-muted-foreground">Emails “sent” by the mock email provider are stored here. Nothing is delivered externally.</p></CardHeader><CardContent>
            {(d.outbox ?? []).length === 0 ? <p className="text-sm text-muted-foreground">No emails yet (or no permission).</p> : <ul className="divide-y divide-border text-sm">{(d.outbox ?? []).map((m) => <li key={m.id} className="py-2"><p className="font-medium">{m.subject}</p><p className="text-xs text-muted-foreground">to {m.to_address} · {m.purpose.toLowerCase()} · {relativeTime(m.created_at)}</p><p className="mt-1 whitespace-pre-wrap text-xs">{m.body}</p></li>)}</ul>}
          </CardContent></Card>}
        </div>
      </div>
    </div>
  );
}
