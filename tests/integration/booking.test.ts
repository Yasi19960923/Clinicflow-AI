import { afterAll, describe, expect, it } from "vitest";
import { closeDb, withService, withUser } from "@/lib/db";
import { AppError } from "@/lib/api/errors";
import { bookAppointment, cancelAppointment, getAvailableSlots, rescheduleAppointment } from "@/features/appointments/service";
import { orgBySlug, userByEmail } from "../support/fixtures";

afterAll(closeDb);

async function setup() {
  const orgId = await orgBySlug("nova-aesthetic-clinic");
  const userId = await userByEmail("reception@nova-demo.example");
  const t = await withService(async (tx) => {
    const [svc] = await tx<{ service_id: string; branch_id: string; provider_id: string }[]>`
      select ps.service_id, pa.branch_id, ps.provider_id from provider_services ps join provider_availability pa on pa.provider_id = ps.provider_id
      join services s on s.id = ps.service_id where ps.organization_id = ${orgId} and s.slug = 'dermatology-consultation' limit 1`;
    const contacts = await tx<{ id: string }[]>`select id from contacts where organization_id = ${orgId} and archived_at is null and merged_into_id is null limit 6`;
    return { ...svc!, contacts };
  });
  return { orgId, userId, ...t };
}

describe("transactional booking engine", () => {
  it("lets exactly one of several concurrent bookings for the same slot succeed", async () => {
    const s = await setup();
    // Several rounds: concurrent writers to an exclusion constraint can also end in a PostgreSQL deadlock instead of an
    // exclusion violation, which must surface as the same SLOT_UNAVAILABLE (it was an intermittent raw 40P01 before).
    for (let round = 0; round < 3; round++) {
      const { slots } = await withService((tx) => getAvailableSlots(tx, s.orgId, { serviceId: s.service_id, branchId: s.branch_id, providerId: s.provider_id, days: 14, staffBooking: true }));
      const slot = slots[10]!; // re-read each round: the previous round's booking removes its slot and any overlapping ones
      const results = await Promise.allSettled(s.contacts.slice(0, 6).map((c) => withUser(s.userId, (tx) =>
        bookAppointment(tx, s.orgId, { contactId: c.id, serviceId: s.service_id, branchId: s.branch_id, providerId: slot.providerId, startsAt: slot.startsAt, status: "CONFIRMED" }, { userId: s.userId, source: "USER" }))));
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      for (const r of results.filter((x) => x.status === "rejected")) {
        expect((r as PromiseRejectedResult).reason).toBeInstanceOf(AppError);
        expect(((r as PromiseRejectedResult).reason as AppError).code).toBe("SLOT_UNAVAILABLE");
      }
    }
  });

  it("schedules reminders, is idempotent per key, and cancels reminders on cancellation", async () => {
    const s = await setup();
    const { slots } = await withService((tx) => getAvailableSlots(tx, s.orgId, { serviceId: s.service_id, branchId: s.branch_id, providerId: s.provider_id, days: 14, staffBooking: true }));
    const slot = slots.find((x) => x.startsAt.getTime() > Date.now() + 2 * 86_400_000)!;
    const key = `test-idem-${Date.now()}`;
    const input = { contactId: s.contacts[0]!.id, serviceId: s.service_id, branchId: s.branch_id, providerId: slot.providerId, startsAt: slot.startsAt, status: "CONFIRMED" as const, idempotencyKey: key };
    const a = await withUser(s.userId, (tx) => bookAppointment(tx, s.orgId, input, { userId: s.userId, source: "USER" }));
    const again = await withUser(s.userId, (tx) => bookAppointment(tx, s.orgId, input, { userId: s.userId, source: "USER" }));
    expect(again.id).toBe(a.id);
    expect(again.duplicate).toBe(true);
    const jobs = await withService((tx) => tx<{ dedup_key: string; status: string }[]>`select dedup_key, status from jobs where dedup_key like ${`reminder:${a.id}:%`}`);
    expect(jobs.map((j) => j.dedup_key).sort()).toEqual([`reminder:${a.id}:v1:24h`, `reminder:${a.id}:v1:2h`].sort());
    await withUser(s.userId, (tx) => cancelAppointment(tx, s.orgId, a.id, "test", { userId: s.userId, source: "USER" }));
    const after = await withService((tx) => tx<{ status: string }[]>`select status from jobs where dedup_key like ${`reminder:${a.id}:%`}`);
    expect(after.every((j) => j.status === "CANCELLED")).toBe(true);
  });

  it("preserves the original appointment when a reschedule target is taken", async () => {
    const s = await setup();
    const { slots } = await withService((tx) => getAvailableSlots(tx, s.orgId, { serviceId: s.service_id, branchId: s.branch_id, providerId: s.provider_id, days: 14, staffBooking: true }));
    const [s1, s2] = [slots[20]!, slots[30]!];
    const a = await withUser(s.userId, (tx) => bookAppointment(tx, s.orgId, { contactId: s.contacts[1]!.id, serviceId: s.service_id, branchId: s.branch_id, providerId: s1.providerId, startsAt: s1.startsAt, status: "CONFIRMED" }, { userId: s.userId, source: "USER" }));
    await withUser(s.userId, (tx) => bookAppointment(tx, s.orgId, { contactId: s.contacts[2]!.id, serviceId: s.service_id, branchId: s.branch_id, providerId: s2.providerId, startsAt: s2.startsAt, status: "CONFIRMED" }, { userId: s.userId, source: "USER" }));
    await expect(withUser(s.userId, (tx) => rescheduleAppointment(tx, s.orgId, a.id, { startsAt: s2.startsAt, providerId: s2.providerId }, { userId: s.userId, source: "USER" }))).rejects.toMatchObject({ code: "SLOT_UNAVAILABLE" });
    const [row] = await withService((tx) => tx<{ starts_at: Date; status: string; version: number }[]>`select starts_at, status, version from appointments where id = ${a.id}`);
    expect(row!.starts_at.getTime()).toBe(s1.startsAt.getTime());
    expect(row!.status).toBe("CONFIRMED");
    expect(row!.version).toBe(1);
  });

  it("rejects bookings by a viewer (RLS) and outside availability", async () => {
    const s = await setup();
    const viewer = await userByEmail("viewer@nova-demo.example");
    const { slots } = await withService((tx) => getAvailableSlots(tx, s.orgId, { serviceId: s.service_id, branchId: s.branch_id, providerId: s.provider_id, days: 14, staffBooking: true }));
    await expect(withUser(viewer, (tx) => bookAppointment(tx, s.orgId, { contactId: s.contacts[3]!.id, serviceId: s.service_id, branchId: s.branch_id, providerId: slots[40]!.providerId, startsAt: slots[40]!.startsAt }, { userId: viewer, source: "USER" }))).rejects.toThrow();
    const midnight = new Date(Date.UTC(2031, 0, 5, 20, 0)); // 00:00 Dubai — outside hours
    await expect(withUser(s.userId, (tx) => bookAppointment(tx, s.orgId, { contactId: s.contacts[3]!.id, serviceId: s.service_id, branchId: s.branch_id, startsAt: midnight }, { userId: s.userId, source: "USER" }))).rejects.toMatchObject({ code: "SLOT_UNAVAILABLE" });
  });
});
