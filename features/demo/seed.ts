/**
 * Deterministic synthetic data generator. Used by `pnpm db:seed` (two base
 * tenants with local login users) and by public demo sessions (one isolated,
 * expiring sandbox organization per visitor). All data is fictional.
 */
import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { chunkDocument } from "@/features/knowledge-base/chunking";
import { MOCK_EMBEDDING_SPACE, mockEmbed, toPgVector } from "@/features/knowledge-base/embeddings";
import { computeScore, type ScoringRule } from "@/features/leads/scoring";
import { createRng, type Rng } from "@/lib/utils";
import { LocalShimIdentityAdmin, STAFF_EMAIL_DOMAIN, type IdentityAdmin } from "@/lib/auth/identity";
import {
  CRESCENT_BRANCHES, CRESCENT_KNOWLEDGE, CRESCENT_PROVIDERS, CRESCENT_SERVICES, DIALOGUES, FIRST_NAMES, LAST_NAMES,
  NOVA_BRANCHES, NOVA_KNOWLEDGE, NOVA_PROVIDERS, NOVA_SERVICES, STAFF_SEED, STANDARD_HOURS, TEMPLATE_SEEDS,
  WORKFLOW_DEFINITIONS, type BranchSeed, type DialogueTurn, type KnowledgeSeed, type ProviderSeed, type ServiceSeed,
} from "./seed-content";

type Tx = postgres.TransactionSql | postgres.Sql;
type Row = Record<string, unknown>;

const DUBAI_OFFSET_H = 4; // Asia/Dubai has no DST.
const HOUR = 3_600_000;
const DAY = 86_400_000;

/** UTC instant for a Dubai-local wall-clock time `dayOffset` days from `anchor`'s Dubai date. */
export function dubaiTime(anchor: Date, dayOffset: number, hour: number, minute = 0): Date {
  const local = new Date(anchor.getTime() + DUBAI_OFFSET_H * HOUR);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + dayOffset, hour - DUBAI_OFFSET_H, minute));
}

async function insert(tx: Tx, table: string, rows: Row[], chunk = 200) {
  // Multi-row inserts need identical columns: group rows by key signature so that
  // omitted columns keep their database defaults. undefined -> null.
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const clean = Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined));
    const sig = Object.keys(clean).sort().join(",");
    if (!groups.has(sig)) groups.set(sig, []);
    groups.get(sig)!.push(clean);
  }
  for (const group of groups.values()) {
    for (let i = 0; i < group.length; i += chunk) {
      const slice = group.slice(i, i + chunk);
      await tx`insert into ${tx(table)} ${tx(slice as Record<string, postgres.ParameterOrJSON<never>>[])}`;
    }
  }
}

export type SeedSize = "full" | "small";

export type SeedOptions = {
  variant: "nova" | "crescent";
  orgId?: string;
  name: string;
  slug: string;
  ownerUserId: string;
  /** Existing auth user ids per staff key (owner excluded). Missing ones are created without passwords. */
  staffUsers?: Partial<Record<string, string>>;
  emailNamespace: string;
  isDemo: boolean;
  demoExpiresAt?: Date;
  seed: number;
  now?: Date;
  /** How synthetic staff users are created (local shim or Supabase Auth Admin API). Defaults to the local shim. */
  identity?: IdentityAdmin;
  /** Receives ids of auth users created here, so callers can compensate if their transaction fails. */
  createdUsers?: string[];
};

export async function seedOrganization(tx: Tx, opts: SeedOptions): Promise<{ orgId: string; summary: Record<string, number> }> {
  const now = opts.now ?? new Date();
  const rng = createRng(opts.seed);
  const orgId = opts.orgId ?? randomUUID();
  const small = opts.variant === "crescent";
  const services: ServiceSeed[] = small ? CRESCENT_SERVICES : NOVA_SERVICES;
  const branchesSeed: BranchSeed[] = small ? CRESCENT_BRANCHES : NOVA_BRANCHES;
  const providersSeed: ProviderSeed[] = small ? CRESCENT_PROVIDERS : NOVA_PROVIDERS;
  const knowledge: KnowledgeSeed[] = small ? CRESCENT_KNOWLEDGE : NOVA_KNOWLEDGE;

  await insert(tx, "organizations", [{
    id: orgId, name: opts.name, slug: opts.slug, legal_name: `${opts.name} (fictional)`, is_demo: opts.isDemo,
    demo_expires_at: opts.demoExpiresAt ?? null, onboarding_completed_at: now,
    settings: tx.json({ booking: { minNoticeMinutes: 120, maxHorizonDays: 60, slotIntervalMinutes: 15 }, followUp: { delaysHours: [24, 72, 168], maxSteps: 3 }, reminders: { offsetsHours: [24, 2] } }),
  }]);

  // ---- Staff users & memberships ------------------------------------------------
  const staffIds: Record<string, string> = { owner: opts.ownerUserId };
  const profiles: Row[] = [];
  const identity = opts.identity ?? new LocalShimIdentityAdmin();
  for (const s of STAFF_SEED) {
    if (s.key === "owner") continue;
    const existing = opts.staffUsers?.[s.key];
    if (existing) { staffIds[s.key] = existing; continue; }
    // Passwordless synthetic staff (never sign in); created through the identity backend, never by raw auth.users writes.
    const id = await identity.createUser(tx, { email: `${s.key}.${opts.emailNamespace}@${STAFF_EMAIL_DOMAIN}`, metadata: { synthetic: true, full_name: s.name } });
    opts.createdUsers?.push(id);
    staffIds[s.key] = id;
    profiles.push({ id, full_name: s.name, preferred_locale: "en" });
  }
  if (profiles.length) await insert(tx, "profiles", profiles);
  const staffList = small ? STAFF_SEED.slice(0, 4) : STAFF_SEED;
  await insert(tx, "organization_memberships", staffList.map((s) => ({ organization_id: orgId, user_id: staffIds[s.key], role: s.role })));
  const clinicStaff = staffList.slice(0, 6).map((s) => ({ id: randomUUID(), organization_id: orgId, user_id: staffIds[s.key], display_name: s.name, job_title: s.title }));
  await insert(tx, "clinic_staff", clinicStaff);
  const agentPool = small ? [staffIds.owner!] : [staffIds.reception!, staffIds.agent!, staffIds.manager!];

  // ---- Branches & hours ---------------------------------------------------------
  const branchIds: Record<string, string> = {};
  await insert(tx, "branches", branchesSeed.map((b) => {
    const id = randomUUID();
    branchIds[b.key] = id;
    return { id, organization_id: orgId, name: b.name, name_ar: b.nameAr, address: b.address, address_ar: b.addressAr, city: b.city, phone: b.phone, email: b.email };
  }));
  const hoursRows: Row[] = [];
  for (const key of Object.keys(branchIds)) {
    for (const h of STANDARD_HOURS) {
      const closed = small && h.weekday === 0;
      hoursRows.push({ organization_id: orgId, branch_id: branchIds[key], weekday: h.weekday, opens_at: closed ? null : small ? "08:00" : h.opens, closes_at: closed ? null : small ? "16:00" : h.closes, is_closed: closed });
    }
  }
  await insert(tx, "branch_operating_hours", hoursRows);

  // ---- Services -------------------------------------------------------------------
  const serviceIds: Record<string, string> = {};
  await insert(tx, "services", services.map((s) => {
    const id = randomUUID();
    serviceIds[s.slug] = id;
    return {
      id, organization_id: orgId, name: s.name, name_ar: s.nameAr, slug: s.slug, description: s.description, description_ar: s.descriptionAr,
      category: s.category, requires_consultation: s.requiresConsultation, duration_minutes: s.duration, buffer_minutes: s.buffer,
      price_min_fils: s.priceMin, price_max_fils: s.priceMax, price_is_approved: s.priceApproved, is_published: s.published,
      admin_faq: tx.json([]),
    };
  }));

  // ---- Providers & availability ------------------------------------------------------
  const providerRows: Row[] = [];
  const providerMeta: Array<{ id: string; branchId: string; services: string[] }> = [];
  for (const p of providersSeed) {
    const id = randomUUID();
    const branchId = branchIds[p.branch]!;
    providerRows.push({ id, organization_id: orgId, display_name: p.name, display_name_ar: p.nameAr, title: p.title, primary_branch_id: branchId, color: p.color });
    providerMeta.push({ id, branchId, services: p.services });
  }
  await insert(tx, "providers", providerRows);
  const availability: Row[] = [];
  const provServices: Row[] = [];
  const serviceBranches = new Map<string, Set<string>>();
  for (const p of providerMeta) {
    for (const h of STANDARD_HOURS) {
      if (small && h.weekday === 0) continue;
      const start = small ? "08:00" : h.opens!;
      const end = small ? "16:00" : h.closes!;
      const long = Number(end.slice(0, 2)) - Number(start.slice(0, 2)) >= 8;
      availability.push({ organization_id: orgId, provider_id: p.id, branch_id: p.branchId, weekday: h.weekday, starts_at: start, ends_at: end, break_starts_at: long ? "13:00" : null, break_ends_at: long ? "14:00" : null });
    }
    for (const slug of p.services) {
      provServices.push({ organization_id: orgId, provider_id: p.id, service_id: serviceIds[slug] });
      if (!serviceBranches.has(slug)) serviceBranches.set(slug, new Set());
      serviceBranches.get(slug)!.add(p.branchId);
    }
  }
  await insert(tx, "provider_availability", availability);
  await insert(tx, "provider_services", provServices);
  const sbRows: Row[] = [];
  for (const [slug, set] of serviceBranches) for (const b of set) sbRows.push({ organization_id: orgId, service_id: serviceIds[slug], branch_id: b });
  await insert(tx, "service_branches", sbRows);

  // ---- Templates, AI config, integrations, retention, tags ----------------------------
  const templateRows: Row[] = [];
  for (const t of TEMPLATE_SEEDS) {
    for (const lang of ["en", "ar"] as const) {
      templateRows.push({ organization_id: orgId, key: t.key, purpose: t.purpose, channel: "ANY", language: lang, body: lang === "en" ? t.en : t.ar, provider_template_name: null, provider_approved: false });
    }
  }
  await insert(tx, "communication_templates", templateRows);
  const promptVersionId = randomUUID();
  await insert(tx, "ai_prompt_versions", [{ id: promptVersionId, organization_id: orgId, base_prompt_version: "flow-assistant/2026-12-02.1", custom_instructions: "Use a warm, concise tone. Mention that consultations can be booked in chat.", created_by: staffIds.owner, note: "Initial configuration" }]);
  await insert(tx, "ai_configurations", [{ organization_id: orgId, custom_instructions: "Use a warm, concise tone. Mention that consultations can be booked in chat.", active_prompt_version_id: promptVersionId, daily_request_budget: opts.isDemo ? 60 : 500 }]);
  await insert(tx, "integration_connections", [
    { organization_id: orgId, provider: "WHATSAPP", status: "DEMO_MODE", mode: "MOCK", config: tx.json({ simulator: true }) },
    { organization_id: orgId, provider: "EMAIL", status: "DEMO_MODE", mode: "MOCK", config: tx.json({ provider: "mock" }) },
    { organization_id: orgId, provider: "INSTAGRAM", status: "DEMO_MODE", mode: "MOCK", config: tx.json({}) },
    { organization_id: orgId, provider: "FACEBOOK", status: "NOT_CONFIGURED", mode: "MOCK", config: tx.json({}) },
    { organization_id: orgId, provider: "GOOGLE_CALENDAR", status: "DEMO_MODE", mode: "MOCK", config: tx.json({ calendar: "mock" }) },
    { organization_id: orgId, provider: "EXTERNAL_CRM", status: "DEMO_MODE", mode: "MOCK", config: tx.json({ fieldMapping: { full_name: "name", phone_e164: "phone", stage: "lifecycle_stage" } }) },
    { organization_id: orgId, provider: "N8N", status: "NOT_CONFIGURED", mode: "MOCK", config: tx.json({}) },
    { organization_id: orgId, provider: "OPENAI", status: "DEMO_MODE", mode: "MOCK", config: tx.json({ provider: "mock" }) },
  ]);
  await insert(tx, "retention_policies", [{ organization_id: orgId }]);
  const tagNames = ["VIP", "Returning", "Price-sensitive", "Arabic-speaking", "Corporate"];
  const tagIds = tagNames.map(() => randomUUID());
  await insert(tx, "tags", tagNames.map((name, i) => ({ id: tagIds[i], organization_id: orgId, name, color: ["#D97706", "#0F766E", "#2563EB", "#9333EA", "#64748B"][i] })));

  // ---- Contacts -------------------------------------------------------------------
  const contactCount = small ? 10 : 80;
  const contacts: Array<{ id: string; name: string; lang: "en" | "ar"; phone: string; email: string | null }> = [];
  const contactRows: Row[] = [];
  const prefRows: Row[] = [];
  const consentRows: Row[] = [];
  for (let i = 0; i < contactCount; i++) {
    const first = rng.pick(FIRST_NAMES);
    const last = rng.pick(LAST_NAMES);
    const lang: "en" | "ar" = rng.chance(0.3) ? "ar" : "en";
    const id = randomUUID();
    // Clearly synthetic numbers in a reserved-looking block; delivery is blocked in demo mode regardless.
    const phone = `+9715000${String(small ? 5000 + i : 10000 + i).padStart(5, "0")}`;
    const email = rng.chance(0.7) ? `${first}.${last}.${i}`.toLowerCase().replace(/[^a-z0-9.]/g, "") + "@example.com" : null;
    const created = new Date(now.getTime() - rng.int(1, 90) * DAY - rng.int(0, 23) * HOUR);
    contacts.push({ id, name: `${first} ${last}`, lang, phone, email });
    contactRows.push({ id, organization_id: orgId, full_name: `${first} ${last}`, phone_e164: phone, email, preferred_language: lang, preferred_channel: rng.pick(["WHATSAPP", "WHATSAPP", "EMAIL", "WEBSITE", "PHONE"]), whatsapp_wa_id: phone.slice(1), created_at: created, updated_at: created });
    const optedOut = i % 23 === 7;
    prefRows.push({ organization_id: orgId, contact_id: id, channel: "WHATSAPP", marketing_opt_in: !optedOut && rng.chance(0.6), service_messages_opt_in: !optedOut, opted_out_at: optedOut ? created : null });
    if (email) prefRows.push({ organization_id: orgId, contact_id: id, channel: "EMAIL", marketing_opt_in: rng.chance(0.5), service_messages_opt_in: true });
    consentRows.push({ organization_id: orgId, contact_id: id, channel: "WHATSAPP", event_type: "PRIVACY_NOTICE_SHOWN", source: "seed", created_at: created });
    if (optedOut) consentRows.push({ organization_id: orgId, contact_id: id, channel: "WHATSAPP", event_type: "OPT_OUT", source: "whatsapp_keyword", created_at: created });
  }
  await insert(tx, "contacts", contactRows);
  await insert(tx, "contact_preferences", prefRows);
  await insert(tx, "consent_events", consentRows);

  // ---- Leads ----------------------------------------------------------------------
  const leadCount = small ? 10 : 100;
  const stageWeights: Array<[string, number]> = [["NEW", 18], ["CONTACTED", 16], ["QUALIFIED", 14], ["APPOINTMENT_REQUESTED", 10], ["BOOKED", 16], ["ATTENDED", 8], ["CONVERTED", 8], ["LOST", 10]];
  const stageOrder = ["NEW", "CONTACTED", "QUALIFIED", "APPOINTMENT_REQUESTED", "BOOKED", "ATTENDED", "CONVERTED"];
  const sources = ["WHATSAPP", "WHATSAPP", "WHATSAPP", "WEBSITE", "WEBSITE", "INSTAGRAM", "FACEBOOK", "EMAIL", "PHONE", "WALK_IN", "GOOGLE_ADS", "META_ADS", "REFERRAL", "MANUAL"];
  const pickStage = (r: Rng) => {
    const total = stageWeights.reduce((s, [, w]) => s + w, 0);
    let x = r.next() * total;
    for (const [stage, w] of stageWeights) { x -= w; if (x <= 0) return stage; }
    return "NEW";
  };
  const leads: Array<{ id: string; contactIdx: number; stage: string; serviceSlug: string; branchKey: string; created: Date; source: string }> = [];
  const leadRows: Row[] = [];
  const stageHistory: Row[] = [];
  const scoreEvents: Row[] = [];
  const leadTags: Row[] = [];
  const noteRows: Row[] = [];
  const branchKeys = Object.keys(branchIds);
  for (let i = 0; i < leadCount; i++) {
    const contactIdx = i < contactCount ? i : rng.int(0, contactCount - 1);
    const stage = pickStage(rng);
    const svc = rng.pick(services).slug;
    const branchKey = rng.pick(branchKeys);
    const created = new Date(now.getTime() - rng.int(0, 89) * DAY - rng.int(0, 20) * HOUR);
    const source = rng.pick(sources);
    const id = randomUUID();
    leads.push({ id, contactIdx, stage, serviceSlug: svc, branchKey, created, source });
    // Scoring: derive fired rules from the stage reached.
    const stageIdx = stageOrder.indexOf(stage);
    const fired: ScoringRule[] = ["CONTACT_INFO_PROVIDED", "SERVICE_INQUIRY"];
    if (stageIdx >= 1 || stage === "LOST") fired.push("CONTACT_PREFERENCE_CONFIRMED");
    if (stageIdx >= 2) fired.push("CONSULTATION_INTEREST");
    if (stageIdx >= 3) fired.push("APPOINTMENT_REQUEST");
    if (stageIdx >= 4 && rng.chance(0.6)) fired.push("REPEAT_ENGAGEMENT");
    if (stageIdx >= 1 && rng.chance(0.4)) fired.push("FOLLOW_UP_RESPONSE");
    let running = 0;
    fired.forEach((rule, k) => {
      const pts = ({ APPOINTMENT_REQUEST: 30, CONSULTATION_INTEREST: 20, CONTACT_INFO_PROVIDED: 15, SERVICE_INQUIRY: 10, FOLLOW_UP_RESPONSE: 10, REPEAT_ENGAGEMENT: 10, CONTACT_PREFERENCE_CONFIRMED: 5 } as const)[rule];
      running = Math.min(100, running + pts);
      scoreEvents.push({ organization_id: orgId, lead_id: id, rule_key: rule, points: pts, reason: rule.replaceAll("_", " ").toLowerCase(), score_after: running, created_at: new Date(Math.min(now.getTime(), created.getTime() + k * HOUR)) });
    });
    const lastInteraction = new Date(Math.min(now.getTime(), created.getTime() + rng.int(1, 72) * HOUR));
    const nextFollowUp = ["NEW", "CONTACTED", "QUALIFIED"].includes(stage) ? new Date(now.getTime() + rng.int(-24, 96) * HOUR) : null;
    leadRows.push({
      id, organization_id: orgId, contact_id: contacts[contactIdx]!.id, branch_id: branchIds[branchKey], service_id: serviceIds[svc],
      assigned_to: rng.chance(0.8) ? rng.pick(agentPool) : null, source, stage, score: computeScore(fired),
      lost_reason: stage === "LOST" ? rng.pick(["No response", "Chose another provider", "Price", "Timing not suitable"]) : null,
      communication_preference: rng.pick(["WHATSAPP", "EMAIL", "PHONE"]), last_interaction_at: lastInteraction, next_follow_up_at: nextFollowUp,
      utm_source: ["GOOGLE_ADS", "META_ADS"].includes(source) ? (source === "GOOGLE_ADS" ? "google" : "meta") : null,
      utm_medium: ["GOOGLE_ADS", "META_ADS"].includes(source) ? "cpc" : null,
      utm_campaign: ["GOOGLE_ADS", "META_ADS"].includes(source) ? rng.pick(["consultation-q4", "laser-awareness", "dental-checkup"]) : null,
      created_at: created, updated_at: lastInteraction,
    });
    const path = stage === "LOST" ? ["NEW", "CONTACTED", "LOST"] : stageOrder.slice(0, stageIdx + 1);
    path.forEach((s, k) => stageHistory.push({ organization_id: orgId, lead_id: id, from_stage: k === 0 ? null : path[k - 1], to_stage: s, changed_by: k === 0 ? null : rng.pick(agentPool), change_source: k === 0 ? "SYSTEM" : rng.pick(["USER", "AI", "AUTOMATION"]), created_at: new Date(Math.min(now.getTime() - (path.length - k) * 60_000, created.getTime() + k * 6 * HOUR)) }));
    if (rng.chance(0.3)) leadTags.push({ organization_id: orgId, lead_id: id, tag_id: rng.pick(tagIds) });
    if (rng.chance(0.25)) noteRows.push({ organization_id: orgId, lead_id: id, author_id: rng.pick(agentPool), body: rng.pick(["Prefers evening appointments.", "Asked about parking at Jumeirah.", "Requested a call back after 5pm.", "Interested in a package — reception to confirm pricing.", "Prefers Arabic-speaking staff."]), created_at: new Date(created.getTime() + 2 * HOUR) });
  }
  await insert(tx, "leads", leadRows);
  await insert(tx, "lead_stage_history", stageHistory);
  await insert(tx, "lead_score_events", scoreEvents);
  await insert(tx, "lead_tags", leadTags);
  await insert(tx, "lead_notes", noteRows);

  // ---- Appointments (non-overlapping per provider) ---------------------------------------
  const apptCount = small ? 5 : 60;
  const apptRows: Row[] = [];
  const apptHistory: Row[] = [];
  const reminderJobs: Row[] = [];
  const nextFree = new Map<string, number>(); // `${provider}|${day}` -> minutes since midnight
  const bookedLeads = leads.filter((l) => ["BOOKED", "ATTENDED", "CONVERTED"].includes(l.stage));
  const appointmentsMeta: Array<{ id: string; status: string; startsAt: Date; contactId: string }> = [];
  for (let i = 0; i < apptCount; i++) {
    const past = i < apptCount / 2;
    const dayOffset = past ? -rng.int(1, 45) : rng.int(1, 21);
    const prov = providerMeta[i % providerMeta.length]!;
    const svcSlug = prov.services[i % prov.services.length]!;
    const svc = services.find((s) => s.slug === svcSlug)!;
    const key = `${prov.id}|${dayOffset}`;
    const startMin = nextFree.get(key) ?? rng.pick([14 * 60 + 30, 15 * 60, 16 * 60, 17 * 60]); // inside every weekday's hours (Fri opens 14:00, Sun closes 18:00)
    nextFree.set(key, startMin + svc.duration + svc.buffer + 15);
    const startsAt = dubaiTime(now, dayOffset, Math.floor(startMin / 60), startMin % 60);
    const endsAt = new Date(startsAt.getTime() + svc.duration * 60_000);
    const blocked = new Date(endsAt.getTime() + svc.buffer * 60_000);
    const lead = bookedLeads[i % Math.max(1, bookedLeads.length)];
    const contactId = lead ? contacts[lead.contactIdx]!.id : contacts[i % contacts.length]!.id;
    let status: string;
    if (past) status = rng.pick(["COMPLETED", "COMPLETED", "COMPLETED", "COMPLETED", "NO_SHOW", "CANCELLED"]);
    else status = rng.pick(["CONFIRMED", "CONFIRMED", "CONFIRMED", "CONFIRMED", "PENDING_CONFIRMATION", "REQUESTED", "CANCELLED"]);
    const id = randomUUID();
    appointmentsMeta.push({ id, status, startsAt, contactId });
    apptRows.push({
      id, organization_id: orgId, contact_id: contactId, lead_id: lead?.id ?? null, branch_id: prov.branchId, service_id: serviceIds[svcSlug], provider_id: prov.id,
      starts_at: startsAt, ends_at: endsAt, blocked_until: blocked, status, source_channel: rng.pick(["WHATSAPP", "WEBSITE", "PHONE", "MANUAL"]),
      admin_notes: rng.chance(0.2) ? "Prefers a reminder by WhatsApp." : null, cancellation_reason: status === "CANCELLED" ? "Customer request" : null,
      created_by: rng.pick(agentPool), calendar_sync_status: status === "CONFIRMED" ? "SIMULATED" : "NOT_CONFIGURED",
      created_at: new Date(startsAt.getTime() - rng.int(2, 10) * DAY),
    });
    apptHistory.push({ organization_id: orgId, appointment_id: id, from_status: null, to_status: "REQUESTED", change_source: "SYSTEM", created_at: new Date(startsAt.getTime() - 9 * DAY) });
    if (status !== "REQUESTED") apptHistory.push({ organization_id: orgId, appointment_id: id, from_status: "REQUESTED", to_status: status === "PENDING_CONFIRMATION" ? status : "CONFIRMED", change_source: "USER", created_at: new Date(startsAt.getTime() - 8 * DAY) });
    if (["COMPLETED", "NO_SHOW", "CANCELLED"].includes(status)) apptHistory.push({ organization_id: orgId, appointment_id: id, from_status: "CONFIRMED", to_status: status, change_source: "USER", created_at: status === "CANCELLED" ? new Date(startsAt.getTime() - 2 * DAY) : endsAt });
    if (status === "CONFIRMED") {
      for (const hrs of [24, 2]) {
        const runAt = new Date(startsAt.getTime() - hrs * HOUR);
        reminderJobs.push({ organization_id: orgId, job_type: "appointment_reminder", workflow_key: "wf04_appointment_reminder", payload: tx.json({ appointmentId: id, offsetHours: hrs }), dedup_key: `reminder:${id}:${hrs}h`, run_at: runAt, status: runAt < now ? "SUCCEEDED" : "PENDING", completed_at: runAt < now ? runAt : null, attempts: runAt < now ? 1 : 0 });
      }
    }
  }
  await insert(tx, "appointments", apptRows);
  await insert(tx, "appointment_status_history", apptHistory);
  await insert(tx, "jobs", reminderJobs);

  // ---- Conversations & messages ------------------------------------------------------------
  const convCount = small ? 3 : 40;
  const channels = ["WHATSAPP", "WHATSAPP", "WHATSAPP", "WEBSITE", "WEBSITE", "EMAIL", "INSTAGRAM", "FACEBOOK"] as const;
  const convRows: Row[] = [];
  const msgRows: Row[] = [];
  const handoverRows: Row[] = [];
  const aiInteractions: Row[] = [];
  const aiUsage: Row[] = [];
  const usedChannelPerContact = new Set<string>();
  for (let i = 0; i < convCount; i++) {
    const dialogue = small ? DIALOGUES[i % 3]! : DIALOGUES[i % DIALOGUES.length]!;
    // Prefer a contact whose language matches the dialogue.
    let contactIdx = i % contacts.length;
    for (let k = 0; k < contacts.length; k++) {
      const idx = (i * 7 + k) % contacts.length;
      if (contacts[idx]!.lang === dialogue.language) { contactIdx = idx; break; }
    }
    let channel: string = channels[i % channels.length]!;
    if (usedChannelPerContact.has(`${contactIdx}|${channel}`)) {
      channel = channels.find((c) => !usedChannelPerContact.has(`${contactIdx}|${c}`)) ?? "EMAIL";
    }
    usedChannelPerContact.add(`${contactIdx}|${channel}`);
    const contact = contacts[contactIdx]!;
    const id = randomUUID();
    const lead = leads.find((l) => l.contactIdx === contactIdx);
    const startedAt = new Date(now.getTime() - rng.int(0, 20) * DAY - rng.int(1, 20) * HOUR);
    let t = startedAt.getTime();
    let firstResponse: Date | null = null;
    let lastInbound: Date | null = null;
    let lastPreview = "";
    const closing: DialogueTurn[] = dialogue.handover || dialogue.intent === "opt_out" ? [] : dialogue.language === "ar"
      ? [{ from: "CUSTOMER", text: "شكراً جزيلاً على المساعدة" }, { from: "AI", text: "على الرحب والسعة! أنا هنا إذا احتجت أي مساعدة أخرى." }]
      : [{ from: "CUSTOMER", text: rng.pick(["Thanks for your help!", "Great, thank you.", "Perfect, thanks!"]) }, { from: "AI", text: "You're welcome! I'm here if you need anything else." }];
    for (const turn of [...dialogue.turns, ...closing]) {
      t += rng.int(1, 4) * 60_000;
      const at = new Date(t);
      const isCustomer = turn.from === "CUSTOMER";
      if (isCustomer) lastInbound = at;
      if (!isCustomer && !firstResponse && turn.from !== "NOTE") firstResponse = at;
      const msgId = randomUUID();
      let aiInteractionId: string | null = null;
      if (turn.from === "AI") {
        aiInteractionId = randomUUID();
        const inTok = rng.int(900, 1600), outTok = rng.int(60, 180);
        aiInteractions.push({ id: aiInteractionId, organization_id: orgId, conversation_id: id, channel, provider: "mock", model: "mock-flow-assistant", prompt_version: "flow-assistant/2026-12-02.1", intent: dialogue.intent, detected_language: dialogue.language, safety_category: dialogue.handover ? (dialogue.handover === "URGENT_HEALTH_CONCERN" ? "URGENT" : dialogue.handover === "CLINICAL_QUESTION" ? "CLINICAL" : "NONE") : "NONE", requires_human: Boolean(dialogue.handover), handover_reason: dialogue.handover ?? null, outcome: dialogue.handover ? "HANDOVER" : "REPLIED", tool_calls: tx.json([]), retrieval_hits: rng.int(0, 4), latency_ms: rng.int(300, 1800), created_at: at });
        aiUsage.push({ organization_id: orgId, interaction_id: aiInteractionId, provider: "mock", model: "mock-flow-assistant", kind: "RESPONSE", input_tokens: inTok, output_tokens: outTok, estimated_cost_micro_usd: 0, pricing_assumption: tx.json({ note: "Mock provider: no cost" }), usage_source: "MOCK", created_at: at });
      }
      msgRows.push({
        id: msgId, organization_id: orgId, conversation_id: id,
        direction: isCustomer ? "INBOUND" : turn.from === "NOTE" ? "INTERNAL" : "OUTBOUND",
        sender_type: isCustomer ? "CUSTOMER" : turn.from === "AI" ? "AI" : turn.from === "AGENT" ? "AGENT" : "SYSTEM",
        sender_user_id: turn.from === "AGENT" ? staffIds.reception ?? staffIds.owner : null,
        body: turn.text, content_type: turn.from === "NOTE" ? "NOTE" : "TEXT", language: dialogue.language,
        delivery_status: isCustomer || turn.from === "NOTE" ? "NONE" : "DELIVERED", delivery_source: isCustomer || turn.from === "NOTE" ? "INTERNAL" : "SIMULATED",
        external_message_id: isCustomer && channel === "WHATSAPP" ? `wamid.SEED${id.slice(0, 8)}${msgRows.length}` : null,
        ai_interaction_id: aiInteractionId, created_at: at,
      });
      if (turn.from !== "NOTE") lastPreview = turn.text;
    }
    const isHuman = ["HUMAN_HANDOVER", "ASSIGNED"].includes(dialogue.status);
    convRows.push({
      id, organization_id: orgId, contact_id: contact.id, lead_id: lead?.id ?? null, channel, status: dialogue.status,
      owner_type: isHuman ? "HUMAN" : "AI", assigned_to: dialogue.status === "ASSIGNED" ? staffIds.reception ?? staffIds.owner : null,
      priority: dialogue.handover === "URGENT_HEALTH_CONCERN" ? "URGENT" : dialogue.handover ? "HIGH" : "NORMAL",
      unread_count: dialogue.status === "RESOLVED" ? 0 : rng.int(0, 2), last_message_at: new Date(t), last_message_preview: lastPreview.slice(0, 140),
      last_inbound_at: lastInbound, first_response_at: firstResponse, resolved_at: dialogue.status === "RESOLVED" ? new Date(t + 60_000) : null,
      resolved_by_ai: dialogue.status === "RESOLVED" ? !dialogue.handover : null, created_at: startedAt,
      summary: dialogue.handover ? `${dialogue.intent.replaceAll("_", " ")} — needs staff follow-up` : null,
    });
    if (dialogue.handover) {
      handoverRows.push({
        organization_id: orgId, conversation_id: id, reason: dialogue.handover,
        status: dialogue.status === "ASSIGNED" ? "ASSIGNED" : i % 2 === 0 || small ? "PENDING" : "RESOLVED",
        priority: dialogue.handover === "URGENT_HEALTH_CONCERN" ? "URGENT" : "HIGH",
        summary: `Customer ${dialogue.intent.replaceAll("_", " ")} via ${channel.toLowerCase()}. No clinical advice was given by AI.`,
        requires_clinician: ["CLINICAL_QUESTION", "URGENT_HEALTH_CONCERN"].includes(dialogue.handover),
        assigned_to: dialogue.status === "ASSIGNED" ? staffIds.reception ?? staffIds.owner : null,
        requested_by: dialogue.handover === "CUSTOMER_REQUEST" ? "CUSTOMER" : "AI", created_at: new Date(t),
      });
    }
  }
  // A resolved handover cannot keep the conversation in HUMAN_HANDOVER: align statuses.
  for (const h of handoverRows) {
    if (h.status === "RESOLVED") {
      const conv = convRows.find((c) => c.id === h.conversation_id)!;
      conv.status = "RESOLVED"; conv.owner_type = "AI"; conv.resolved_at = h.created_at; conv.resolved_by_ai = false;
      h.resolved_at = h.created_at; h.resolved_by = staffIds.owner; h.resolution_note = "Called customer back; resolved.";
    }
  }
  await insert(tx, "conversations", convRows);
  await insert(tx, "ai_interactions", aiInteractions);
  await insert(tx, "messages", msgRows);
  await insert(tx, "human_handovers", handoverRows);
  await insert(tx, "ai_usage_events", aiUsage);

  // ---- Follow-up tasks ---------------------------------------------------------------------
  const fuRows: Row[] = [];
  const openLeads = leads.filter((l) => ["NEW", "CONTACTED", "QUALIFIED"].includes(l.stage)).slice(0, small ? 3 : 18);
  openLeads.forEach((l, k) => {
    const due = new Date(now.getTime() + (k % 3 === 0 ? -2 : k % 3 === 1 ? 6 : 30) * HOUR);
    fuRows.push({ organization_id: orgId, lead_id: l.id, contact_id: contacts[l.contactIdx]!.id, kind: "LEAD_FOLLOW_UP", sequence_step: 1, channel: "WHATSAPP", template_key: "consultation_follow_up", title: "Consultation follow-up (step 1)", assigned_to: rng.pick(agentPool), status: k % 5 === 4 ? "SENT" : k % 7 === 6 ? "PENDING_APPROVAL" : "SCHEDULED", requires_approval: k % 7 === 6, due_at: due, completed_at: k % 5 === 4 ? due : null });
  });
  for (const a of appointmentsMeta.filter((x) => x.status === "NO_SHOW").slice(0, 3)) {
    fuRows.push({ organization_id: orgId, contact_id: a.contactId, appointment_id: a.id, kind: "NO_SHOW_RECOVERY", sequence_step: 1, channel: "WHATSAPP", template_key: "no_show_recovery", title: "No-show recovery: offer rescheduling", status: "SCHEDULED", due_at: new Date(now.getTime() + 3 * HOUR) });
  }
  await insert(tx, "follow_up_tasks", fuRows);

  // ---- Knowledge base -------------------------------------------------------------------------
  const kbRows: Row[] = [];
  const kbVersions: Row[] = [];
  const kbChunks: Row[] = [];
  for (const doc of knowledge) {
    const id = randomUUID();
    const published = doc.status === "PUBLISHED";
    kbRows.push({ id, organization_id: orgId, title: doc.title, category: doc.category, language: doc.language, status: doc.status, body: doc.body, created_by: staffIds.manager ?? staffIds.owner, approved_by: published ? staffIds.owner : null, published_at: published ? new Date(now.getTime() - 30 * DAY) : null, index_status: published ? "INDEXED" : "NOT_INDEXED", usage_count: published ? rng.int(0, 40) : 0 });
    kbVersions.push({ organization_id: orgId, document_id: id, version: 1, title: doc.title, body: doc.body, status: doc.status, edited_by: staffIds.manager ?? staffIds.owner });
    if (published) {
      chunkDocument(`${doc.title}\n\n${doc.body}`).forEach((content, idx) => {
        kbChunks.push({ organization_id: orgId, document_id: id, document_version: 1, chunk_index: idx, content, language: doc.language, embedding: toPgVector(mockEmbed(content)), embedding_model: MOCK_EMBEDDING_SPACE.model, embedding_provider: MOCK_EMBEDDING_SPACE.provider, embedding_dimensions: MOCK_EMBEDDING_SPACE.dimensions, embedding_version: MOCK_EMBEDDING_SPACE.version });
      });
    }
  }
  await insert(tx, "knowledge_documents", kbRows);
  await insert(tx, "knowledge_document_versions", kbVersions);
  await insert(tx, "knowledge_chunks", kbChunks, 50);

  // ---- Automation workflows & execution history ----------------------------------------------
  const wfIds: Record<string, string> = {};
  await insert(tx, "automation_workflows", WORKFLOW_DEFINITIONS.map((w) => {
    const id = randomUUID();
    wfIds[w.key] = id;
    return { id, organization_id: orgId, key: w.key, name: w.name, description: w.description, trigger_description: w.trigger, trigger_event_types: w.events, schedule_description: w.schedule ?? null, executor: "BUILT_IN", n8n_workflow_file: `n8n/workflows/${w.file}`, settings: tx.json({}) };
  }));
  const execRows: Row[] = [];
  const failedJobs: Row[] = [];
  for (const w of WORKFLOW_DEFINITIONS) {
    const n = small ? 2 : rng.int(4, 12);
    for (let k = 0; k < n; k++) {
      const started = new Date(now.getTime() - rng.int(0, 13) * DAY - rng.int(0, 23) * HOUR);
      const failed = w.key === "wf10_integration_failure_recovery" ? k % 3 === 0 : rng.chance(0.08);
      const dur = rng.int(40, 2400);
      execRows.push({
        organization_id: orgId, workflow_id: wfIds[w.key], executor: "BUILT_IN", status: failed ? "FAILED" : "SUCCEEDED", attempt: 1,
        correlation_id: randomUUID(), input_summary: tx.json({ seeded: true }), output_summary: tx.json(failed ? {} : { result: "ok" }),
        steps: tx.json([{ step: "validate", status: "ok" }, { step: "execute", status: failed ? "error" : "ok" }]),
        error_code: failed ? rng.pick(["PROVIDER_TIMEOUT", "CALENDAR_SYNC_FAILED", "RATE_LIMITED"]) : null,
        error_message: failed ? "Simulated provider failure (demo data)" : null,
        started_at: started, finished_at: new Date(started.getTime() + dur), duration_ms: dur,
      });
    }
  }
  if (!small) {
    // Scenario F material: a retryable failed job and an exhausted (dead-letter) job.
    const confirmed = appointmentsMeta.find((a) => a.status === "CONFIRMED");
    failedJobs.push({ organization_id: orgId, job_type: "calendar_sync", workflow_key: "wf10_integration_failure_recovery", status: "FAILED", payload: tx.json({ appointmentId: confirmed?.id ?? null, simulateFailures: 0 }), dedup_key: `calendar_sync:seed:${orgId}`, attempts: 2, max_attempts: 5, run_at: new Date(now.getTime() - 10 * 60_000), last_error_code: "CALENDAR_SYNC_FAILED", last_error_message: "Simulated calendar API timeout" });
    failedJobs.push({ organization_id: orgId, job_type: "crm_sync", workflow_key: "wf10_integration_failure_recovery", status: "DEAD_LETTER", payload: tx.json({ entity: "LEAD", simulateFailures: 99 }), dedup_key: `crm_sync:seed:${orgId}`, attempts: 5, max_attempts: 5, run_at: new Date(now.getTime() - 2 * DAY), last_error_code: "EXTERNAL_CRM_UNAVAILABLE", last_error_message: "Simulated CRM endpoint unavailable" });
  }
  await insert(tx, "automation_executions", execRows);
  await insert(tx, "jobs", failedJobs);

  // ---- Notifications & audit ---------------------------------------------------------------
  const notifs: Row[] = [
    { organization_id: orgId, recipient_roles: ["OWNER", "ADMIN", "MANAGER", "CLINICIAN"], category: "HUMAN_HANDOVER", title: "Clinical question awaiting review", body: "A customer asked a treatment suitability question.", link_path: "/handover", created_at: new Date(now.getTime() - 2 * HOUR) },
    { organization_id: orgId, recipient_roles: ["OWNER", "ADMIN", "MANAGER", "RECEPTIONIST"], category: "NEW_LEAD", title: "New website lead", body: "A new consultation inquiry arrived via the website.", link_path: "/leads", created_at: new Date(now.getTime() - 3 * HOUR) },
    { organization_id: orgId, recipient_roles: ["OWNER", "ADMIN", "MANAGER"], category: "AUTOMATION_FAILED", title: "Calendar sync failed (retry scheduled)", body: "Integration Failure Recovery will retry automatically.", link_path: "/automations", created_at: new Date(now.getTime() - 5 * HOUR) },
    { organization_id: orgId, recipient_roles: ["OWNER", "ADMIN"], category: "RETRY_EXHAUSTED", title: "CRM sync moved to dead-letter", body: "Manual retry required.", link_path: "/automations", created_at: new Date(now.getTime() - DAY) },
    { organization_id: orgId, recipient_roles: [], category: "APPOINTMENT_BOOKED", title: "Appointment booked via WhatsApp", body: "Laser Treatment Consultation — Nova Downtown.", link_path: "/appointments", created_at: new Date(now.getTime() - 6 * HOUR) },
  ];
  await insert(tx, "notifications", notifs);
  await insert(tx, "audit_logs", [
    { organization_id: orgId, actor_user_id: staffIds.owner, actor_type: "SYSTEM", action: "organization.seeded", entity_type: "organization", entity_id: orgId, metadata: tx.json({ variant: opts.variant, demo: opts.isDemo }) },
  ]);

  return {
    orgId,
    summary: { contacts: contactRows.length, leads: leadRows.length, appointments: apptRows.length, conversations: convRows.length, messages: msgRows.length, knowledgeDocs: kbRows.length, workflows: WORKFLOW_DEFINITIONS.length, executions: execRows.length },
  };
}

/** Sign-in user for the seeded base tenants (local shim: pgcrypto bcrypt; hosted: Supabase Auth Admin API). */
async function createSeedUser(tx: Tx, identity: IdentityAdmin, created: string[], email: string, password: string, fullName: string): Promise<string> {
  const id = await identity.createUser(tx, { email, password, metadata: { full_name: fullName, synthetic: true } });
  created.push(id);
  await tx`insert into profiles (id, full_name) values (${id}, ${fullName})`;
  return id;
}

/** Documented local-only default; refused for hosted databases (see lib/db/target.ts). */
export const DEFAULT_LOCAL_SEED_PASSWORD = "ClinicFlow-Local-Only-2026!";
export const LOCAL_SEED_PASSWORD = process.env.SEED_USER_PASSWORD ?? DEFAULT_LOCAL_SEED_PASSWORD;

/** Seeds the two base tenants with sign-in users. Local shim by default; pass the Supabase identity backend for hosted projects. */
export async function seedAll(sql: postgres.Sql, identity: IdentityAdmin = new LocalShimIdentityAdmin()) {
  const now = new Date();
  const created: string[] = [];
  try {
    await seedBaseTenants(sql, identity, created, now);
  } catch (err) {
    // Supabase-created users are not rolled back with the transaction: delete them again.
    if (identity.kind === "supabase-admin-api" && created.length) await identity.deleteUsers(null, created).catch(() => undefined);
    throw err;
  }
}

async function seedBaseTenants(sql: postgres.Sql, identity: IdentityAdmin, created: string[], now: Date) {
  await sql.begin(async (tx) => {
    await tx`select set_config('role', 'service_role', true)`;
    const existing = await tx`select 1 from organizations where slug = 'nova-aesthetic-clinic'`;
    if (existing.length > 0) {
      console.log("seed: base tenants already present — skipping (use pnpm db:reset to rebuild)");
      return;
    }
    const staffUsers: Record<string, string> = {};
    for (const s of STAFF_SEED) {
      staffUsers[s.key] = await createSeedUser(tx, identity, created, `${s.key}@nova-demo.example`, LOCAL_SEED_PASSWORD, s.name);
    }
    const nova = await seedOrganization(tx, { variant: "nova", name: "Nova Aesthetic Clinic", slug: "nova-aesthetic-clinic", ownerUserId: staffUsers.owner!, staffUsers, emailNamespace: "nova", isDemo: false, seed: 20261202, now, identity, createdUsers: created });
    const crescentOwner = await createSeedUser(tx, identity, created, "owner@crescent-demo.example", LOCAL_SEED_PASSWORD, "Rami Haddad");
    const crescent = await seedOrganization(tx, { variant: "crescent", name: "Crescent Dental Studio", slug: "crescent-dental-studio", ownerUserId: crescentOwner, emailNamespace: "crescent", isDemo: false, seed: 4242, now, identity, createdUsers: created });
    console.log("seed: Nova Aesthetic Clinic", nova.summary);
    console.log("seed: Crescent Dental Studio", crescent.summary);
    console.log(`seed: local users <role>@nova-demo.example and owner@crescent-demo.example (password from SEED_USER_PASSWORD; local only)`);
  });
}
