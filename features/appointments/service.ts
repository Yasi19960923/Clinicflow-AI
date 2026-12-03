import type { Tx } from "@/lib/db";
import { PG, pgErrorCode } from "@/lib/db";
import { AppError } from "@/lib/api/errors";
import { cancelJobs, emitEvent, enqueueJob } from "@/features/automations/outbox";
import { writeAudit } from "@/features/audit/log";
import { applyScoringRules, changeLeadStage } from "@/features/leads/service";
import { computeSlots, localDateString, type Slot } from "@/features/appointments/availability";

export const APPOINTMENT_STATUSES = ["REQUESTED", "PENDING_CONFIRMATION", "CONFIRMED", "CHECKED_IN", "COMPLETED", "CANCELLED", "NO_SHOW"] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];
const ACTIVE: AppointmentStatus[] = ["REQUESTED", "PENDING_CONFIRMATION", "CONFIRMED", "CHECKED_IN"];

const ALLOWED_TRANSITIONS: Record<AppointmentStatus, AppointmentStatus[]> = {
  REQUESTED: ["PENDING_CONFIRMATION", "CONFIRMED", "CANCELLED"],
  PENDING_CONFIRMATION: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["CHECKED_IN", "COMPLETED", "NO_SHOW", "CANCELLED"],
  CHECKED_IN: ["COMPLETED"],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
};

export function canTransition(from: AppointmentStatus, to: AppointmentStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export type BookingActor = { userId: string | null; source: "USER" | "AI" | "AUTOMATION" | "SYSTEM" };

type BookingSettings = { minNoticeMinutes: number; maxHorizonDays: number; slotIntervalMinutes: number; reminderOffsetsHours: number[] };

async function bookingSettings(tx: Tx, orgId: string): Promise<BookingSettings & { timezone: string }> {
  const [org] = await tx<{ settings: { booking?: Partial<BookingSettings>; reminders?: { offsetsHours?: number[] } }; timezone: string }[]>`
    select settings, timezone from organizations where id = ${orgId}`;
  if (!org) throw new AppError("NOT_FOUND", "Organization not found.");
  return {
    timezone: org.timezone,
    minNoticeMinutes: org.settings.booking?.minNoticeMinutes ?? 120,
    maxHorizonDays: org.settings.booking?.maxHorizonDays ?? 60,
    slotIntervalMinutes: org.settings.booking?.slotIntervalMinutes ?? 15,
    reminderOffsetsHours: org.settings.reminders?.offsetsHours ?? [24, 2],
  };
}

export type AvailabilityQuery = { serviceId: string; branchId: string; providerId?: string | null; fromDate?: string; days?: number; now?: Date; excludeAppointmentId?: string; staffBooking?: boolean };

export async function getAvailableSlots(tx: Tx, orgId: string, q: AvailabilityQuery): Promise<{ slots: Slot[]; timezone: string; durationMinutes: number }> {
  const now = q.now ?? new Date();
  const settings = await bookingSettings(tx, orgId);
  const [service] = await tx<{ id: string; duration_minutes: number; buffer_minutes: number; is_active: boolean }[]>`
    select id, duration_minutes, buffer_minutes, is_active from services where id = ${q.serviceId} and organization_id = ${orgId}`;
  if (!service || !service.is_active) throw new AppError("NOT_FOUND", "Service not found.");
  const [branch] = await tx<{ id: string; timezone: string }[]>`select id, timezone from branches where id = ${q.branchId} and organization_id = ${orgId} and is_active`;
  if (!branch) throw new AppError("NOT_FOUND", "Branch not found.");
  const providers = await tx<{ id: string }[]>`
    select p.id from providers p join provider_services ps on ps.provider_id = p.id
    where p.organization_id = ${orgId} and ps.service_id = ${q.serviceId} and p.is_active
      and exists (select 1 from provider_availability pa where pa.provider_id = p.id and pa.branch_id = ${q.branchId})
      and (${q.providerId ?? null}::uuid is null or p.id = ${q.providerId ?? null}::uuid)`;
  if (providers.length === 0) return { slots: [], timezone: branch.timezone, durationMinutes: service.duration_minutes };
  const ids = providers.map((p) => p.id);
  const days = Math.min(Math.max(q.days ?? 7, 1), 31);
  const fromDate = q.fromDate ?? localDateString(now, branch.timezone);
  const rangeStart = new Date(`${fromDate}T00:00:00Z`);
  const rangeEnd = new Date(rangeStart.getTime() + (days + 1) * 86_400_000);
  const [hours, holidays, windows, timeOff, busy] = await Promise.all([
    tx<{ weekday: number; opens_at: string | null; closes_at: string | null; is_closed: boolean }[]>`
      select weekday, opens_at::text, closes_at::text, is_closed from branch_operating_hours where branch_id = ${q.branchId}`,
    tx<{ d: string }[]>`select holiday_date::text as d from branch_holidays where branch_id = ${q.branchId}`,
    tx<{ provider_id: string; weekday: number; starts_at: string; ends_at: string; break_starts_at: string | null; break_ends_at: string | null }[]>`
      select provider_id, weekday, starts_at::text, ends_at::text, break_starts_at::text, break_ends_at::text
      from provider_availability where branch_id = ${q.branchId} and provider_id = any (${ids}::uuid[])`,
    tx<{ provider_id: string; starts_at: Date; ends_at: Date }[]>`
      select provider_id, starts_at, ends_at from provider_time_off
      where provider_id = any (${ids}::uuid[]) and ends_at > ${rangeStart} and starts_at < ${rangeEnd}`,
    tx<{ provider_id: string; starts_at: Date; blocked_until: Date }[]>`
      select provider_id, starts_at, blocked_until from appointments
      where provider_id = any (${ids}::uuid[]) and status = any (${ACTIVE}::text[])
        and blocked_until > ${rangeStart} and starts_at < ${rangeEnd}
        and (${q.excludeAppointmentId ?? null}::uuid is null or id <> ${q.excludeAppointmentId ?? null}::uuid)`,
  ]);
  const slots = computeSlots({
    now, timezone: branch.timezone, fromDate, days, durationMinutes: service.duration_minutes, bufferMinutes: service.buffer_minutes,
    slotIntervalMinutes: settings.slotIntervalMinutes, minNoticeMinutes: q.staffBooking ? 0 : settings.minNoticeMinutes, maxHorizonDays: settings.maxHorizonDays,
    branchHours: hours.map((h) => ({ weekday: h.weekday, opens: h.opens_at?.slice(0, 5) ?? null, closes: h.closes_at?.slice(0, 5) ?? null, closed: h.is_closed })),
    holidays: holidays.map((h) => h.d),
    providers: ids.map((id) => ({
      id,
      windows: windows.filter((w) => w.provider_id === id).map((w) => ({ weekday: w.weekday, start: w.starts_at.slice(0, 5), end: w.ends_at.slice(0, 5), breakStart: w.break_starts_at?.slice(0, 5), breakEnd: w.break_ends_at?.slice(0, 5) })),
      timeOff: timeOff.filter((t) => t.provider_id === id).map((t) => ({ start: t.starts_at, end: t.ends_at })),
      busy: busy.filter((b) => b.provider_id === id).map((b) => ({ start: b.starts_at, end: b.blocked_until })),
    })),
  });
  return { slots, timezone: branch.timezone, durationMinutes: service.duration_minutes };
}

export type BookInput = {
  contactId: string; leadId?: string | null; serviceId: string; branchId: string; providerId?: string | null; startsAt: Date;
  status?: "REQUESTED" | "CONFIRMED"; sourceChannel?: string; adminNotes?: string | null; idempotencyKey?: string | null; correlationId?: string;
};

async function scheduleReminders(tx: Tx, orgId: string, appointmentId: string, version: number, startsAt: Date, offsets: number[], correlationId?: string | null) {
  for (const hrs of offsets) {
    const runAt = new Date(startsAt.getTime() - hrs * 3_600_000);
    if (runAt.getTime() <= Date.now()) continue;
    await enqueueJob(tx, { orgId, jobType: "appointment_reminder", workflowKey: "wf04_appointment_reminder", payload: { appointmentId, offsetHours: hrs, version }, dedupKey: `reminder:${appointmentId}:v${version}:${hrs}h`, runAt, correlationId });
  }
}

/**
 * The only statement inside the booking/reschedule savepoint is the write checked by the exclusion constraint. When
 * concurrent transactions write overlapping rows, PostgreSQL either reports the exclusion violation or, if each waits
 * on the other's uncommitted row, aborts one of them with a deadlock. Both mean "another booking holds this time".
 */
function isSlotConflict(err: unknown): boolean {
  const code = pgErrorCode(err);
  return code === PG.EXCLUSION_VIOLATION || code === PG.DEADLOCK_DETECTED;
}

/**
 * Transactional booking. Availability is re-validated server-side and the
 * database exclusion constraint guarantees that concurrent requests for an
 * overlapping slot cannot both succeed.
 */
export async function bookAppointment(tx: Tx, orgId: string, input: BookInput, actor: BookingActor) {
  if (input.idempotencyKey) {
    const [existing] = await tx<{ id: string; reference: string; status: string; starts_at: Date }[]>`
      select id, reference, status, starts_at from appointments where organization_id = ${orgId} and idempotency_key = ${input.idempotencyKey}`;
    if (existing) return { ...existing, duplicate: true };
  }
  const [contact] = await tx<{ id: string }[]>`select id from contacts where id = ${input.contactId} and organization_id = ${orgId} and archived_at is null`;
  if (!contact) throw new AppError("NOT_FOUND", "Contact not found.");
  const settings = await bookingSettings(tx, orgId);
  const { slots } = await getAvailableSlots(tx, orgId, {
    serviceId: input.serviceId, branchId: input.branchId, providerId: input.providerId, staffBooking: actor.source === "USER",
    fromDate: localDateString(input.startsAt, settings.timezone), days: 1,
  });
  const slot = slots.find((s) => s.startsAt.getTime() === input.startsAt.getTime() && (!input.providerId || s.providerId === input.providerId));
  if (!slot) throw new AppError("SLOT_UNAVAILABLE", "That time is no longer available. Please choose another slot.");
  const status = input.status ?? "CONFIRMED";
  let appt: { id: string; reference: string; status: string; starts_at: Date; version: number } | undefined;
  try {
    await tx`savepoint book_attempt`;
    [appt] = await tx<{ id: string; reference: string; status: string; starts_at: Date; version: number }[]>`
      insert into appointments (organization_id, contact_id, lead_id, branch_id, service_id, provider_id, starts_at, ends_at, blocked_until,
        status, source_channel, admin_notes, created_by, idempotency_key, calendar_sync_status)
      values (${orgId}, ${input.contactId}, ${input.leadId ?? null}, ${input.branchId}, ${input.serviceId}, ${slot.providerId},
        ${slot.startsAt}, ${slot.endsAt}, ${slot.blockedUntil}, ${status}, ${input.sourceChannel ?? "MANUAL"}, ${input.adminNotes ?? null},
        ${actor.userId}, ${input.idempotencyKey ?? null}, 'PENDING')
      returning id, reference, status, starts_at, version`;
    await tx`release savepoint book_attempt`;
  } catch (err) {
    await tx`rollback to savepoint book_attempt`;
    if (isSlotConflict(err)) throw new AppError("SLOT_UNAVAILABLE", "That time was just booked by someone else. Please choose another slot.");
    throw err;
  }
  await tx`insert into appointment_status_history (organization_id, appointment_id, from_status, to_status, changed_by, change_source)
           values (${orgId}, ${appt!.id}, null, ${status}, ${actor.userId}, ${actor.source})`;
  if (input.leadId) {
    await changeLeadStage(tx, orgId, input.leadId, status === "CONFIRMED" ? "BOOKED" : "APPOINTMENT_REQUESTED", { userId: actor.userId, source: actor.source }, { onlyForward: true, correlationId: input.correlationId });
    await applyScoringRules(tx, orgId, input.leadId, ["APPOINTMENT_REQUEST", "CONSULTATION_INTEREST"], actor.userId);
  }
  await emitEvent(tx, {
    orgId, type: status === "CONFIRMED" ? "appointment.confirmed" : "appointment.requested", aggregateType: "appointment", aggregateId: appt!.id,
    payload: { appointmentId: appt!.id }, idempotencyKey: `appointment.${status.toLowerCase()}:${appt!.id}`, correlationId: input.correlationId,
  });
  if (status === "CONFIRMED") await scheduleReminders(tx, orgId, appt!.id, appt!.version, slot.startsAt, settings.reminderOffsetsHours, input.correlationId);
  if (actor.userId) await writeAudit(tx, orgId, { userId: actor.userId }, "appointment.created", "appointment", appt!.id, { status, source: actor.source }, input.correlationId);
  return { ...appt!, duplicate: false };
}

/**
 * Atomic reschedule: the row is updated in place inside one transaction. If the
 * new time conflicts (exclusion violation) the transaction fails and the
 * original appointment is preserved unchanged.
 */
export async function rescheduleAppointment(tx: Tx, orgId: string, appointmentId: string, input: { startsAt: Date; providerId?: string | null; expectedVersion?: number; correlationId?: string }, actor: BookingActor) {
  const [appt] = await tx<{ id: string; status: AppointmentStatus; service_id: string; branch_id: string; provider_id: string; starts_at: Date; version: number; lead_id: string | null }[]>`
    select id, status, service_id, branch_id, provider_id, starts_at, version, lead_id from appointments
    where id = ${appointmentId} and organization_id = ${orgId} for update`;
  if (!appt) throw new AppError("NOT_FOUND", "Appointment not found.");
  if (!["REQUESTED", "PENDING_CONFIRMATION", "CONFIRMED"].includes(appt.status)) throw new AppError("CONFLICT", `A ${appt.status.toLowerCase()} appointment cannot be rescheduled.`);
  if (input.expectedVersion != null && input.expectedVersion !== appt.version) throw new AppError("CONFLICT", "This appointment was changed by someone else. Refresh and try again.");
  const settings = await bookingSettings(tx, orgId);
  const providerId = input.providerId ?? appt.provider_id;
  const { slots } = await getAvailableSlots(tx, orgId, {
    serviceId: appt.service_id, branchId: appt.branch_id, providerId, excludeAppointmentId: appt.id, staffBooking: actor.source === "USER",
    fromDate: localDateString(input.startsAt, settings.timezone), days: 1,
  });
  const slot = slots.find((s) => s.startsAt.getTime() === input.startsAt.getTime());
  if (!slot) throw new AppError("SLOT_UNAVAILABLE", "The new time is not available. Your original appointment is unchanged.");
  let updated: { version: number; reference: string } | undefined;
  try {
    await tx`savepoint reschedule_attempt`;
    [updated] = await tx<{ version: number; reference: string }[]>`
      update appointments set starts_at = ${slot.startsAt}, ends_at = ${slot.endsAt}, blocked_until = ${slot.blockedUntil}, provider_id = ${slot.providerId},
        rescheduled_from_id = null, version = version + 1, calendar_sync_status = case when calendar_sync_status = 'NOT_CONFIGURED' then 'NOT_CONFIGURED' else 'PENDING' end
      where id = ${appt.id} returning version, reference`;
    await tx`release savepoint reschedule_attempt`;
  } catch (err) {
    await tx`rollback to savepoint reschedule_attempt`;
    if (isSlotConflict(err)) throw new AppError("SLOT_UNAVAILABLE", "The new time was just taken. Your original appointment is unchanged.");
    throw err;
  }
  await tx`insert into appointment_status_history (organization_id, appointment_id, from_status, to_status, changed_by, change_source, note)
           values (${orgId}, ${appt.id}, ${appt.status}, ${appt.status}, ${actor.userId}, ${actor.source}, ${`Rescheduled from ${appt.starts_at.toISOString()}`})`;
  await cancelJobs(tx, orgId, `reminder:${appt.id}:`);
  if (appt.status === "CONFIRMED") await scheduleReminders(tx, orgId, appt.id, updated!.version, slot.startsAt, settings.reminderOffsetsHours, input.correlationId);
  await emitEvent(tx, { orgId, type: "appointment.rescheduled", aggregateType: "appointment", aggregateId: appt.id, payload: { appointmentId: appt.id, version: updated!.version }, idempotencyKey: `appointment.rescheduled:${appt.id}:v${updated!.version}`, correlationId: input.correlationId });
  if (actor.userId) await writeAudit(tx, orgId, { userId: actor.userId }, "appointment.rescheduled", "appointment", appt.id, { from: appt.starts_at.toISOString(), to: slot.startsAt.toISOString() }, input.correlationId);
  return { id: appt.id, reference: updated!.reference, startsAt: slot.startsAt, version: updated!.version };
}

export async function cancelAppointment(tx: Tx, orgId: string, appointmentId: string, reason: string, actor: BookingActor, correlationId?: string) {
  const [appt] = await tx<{ status: AppointmentStatus; reference: string }[]>`select status, reference from appointments where id = ${appointmentId} and organization_id = ${orgId} for update`;
  if (!appt) throw new AppError("NOT_FOUND", "Appointment not found.");
  if (!canTransition(appt.status, "CANCELLED")) throw new AppError("CONFLICT", `A ${appt.status.toLowerCase()} appointment cannot be cancelled.`);
  await tx`update appointments set status = 'CANCELLED', cancellation_reason = ${reason.slice(0, 300)}, version = version + 1 where id = ${appointmentId}`;
  await tx`insert into appointment_status_history (organization_id, appointment_id, from_status, to_status, changed_by, change_source, note)
           values (${orgId}, ${appointmentId}, ${appt.status}, 'CANCELLED', ${actor.userId}, ${actor.source}, ${reason.slice(0, 300)})`;
  await cancelJobs(tx, orgId, `reminder:${appointmentId}:`);
  await emitEvent(tx, { orgId, type: "appointment.cancelled", aggregateType: "appointment", aggregateId: appointmentId, payload: { appointmentId }, idempotencyKey: `appointment.cancelled:${appointmentId}`, correlationId });
  if (actor.userId) await writeAudit(tx, orgId, { userId: actor.userId }, "appointment.cancelled", "appointment", appointmentId, { reason: "provided" }, correlationId);
  return { id: appointmentId, reference: appt.reference, status: "CANCELLED" as const };
}

export async function setAppointmentStatus(tx: Tx, orgId: string, appointmentId: string, to: AppointmentStatus, actor: BookingActor, correlationId?: string) {
  if (to === "CANCELLED") throw new AppError("BAD_REQUEST", "Use the cancel action.");
  const [appt] = await tx<{ status: AppointmentStatus; lead_id: string | null; starts_at: Date; version: number }[]>`
    select status, lead_id, starts_at, version from appointments where id = ${appointmentId} and organization_id = ${orgId} for update`;
  if (!appt) throw new AppError("NOT_FOUND", "Appointment not found.");
  if (!canTransition(appt.status, to)) throw new AppError("CONFLICT", `Cannot change status from ${appt.status} to ${to}.`);
  if (to === "NO_SHOW" && appt.starts_at.getTime() > Date.now()) throw new AppError("CONFLICT", "An appointment can only be marked as a no-show after its start time.");
  await tx`update appointments set status = ${to}, version = version + 1 where id = ${appointmentId}`;
  await tx`insert into appointment_status_history (organization_id, appointment_id, from_status, to_status, changed_by, change_source)
           values (${orgId}, ${appointmentId}, ${appt.status}, ${to}, ${actor.userId}, ${actor.source})`;
  if (to === "CONFIRMED") {
    const settings = await bookingSettings(tx, orgId);
    await scheduleReminders(tx, orgId, appointmentId, appt.version + 1, appt.starts_at, settings.reminderOffsetsHours, correlationId);
    await emitEvent(tx, { orgId, type: "appointment.confirmed", aggregateType: "appointment", aggregateId: appointmentId, payload: { appointmentId }, idempotencyKey: `appointment.confirmed:${appointmentId}`, correlationId });
    if (appt.lead_id) await changeLeadStage(tx, orgId, appt.lead_id, "BOOKED", { userId: actor.userId, source: actor.source }, { onlyForward: true });
  }
  if (to === "COMPLETED" && appt.lead_id) await changeLeadStage(tx, orgId, appt.lead_id, "ATTENDED", { userId: actor.userId, source: actor.source }, { onlyForward: true });
  if (to === "NO_SHOW") {
    await cancelJobs(tx, orgId, `reminder:${appointmentId}:`);
    await emitEvent(tx, { orgId, type: "appointment.no_show", aggregateType: "appointment", aggregateId: appointmentId, payload: { appointmentId }, idempotencyKey: `appointment.no_show:${appointmentId}`, correlationId });
  }
  if (actor.userId) await writeAudit(tx, orgId, { userId: actor.userId }, "appointment.status_changed", "appointment", appointmentId, { from: appt.status, to }, correlationId);
  return { id: appointmentId, status: to };
}
