import { describe, expect, it } from "vitest";
import { computeSlots, localDateString, localInstant, type AvailabilityInput } from "@/features/appointments/availability";

const base = (over: Partial<AvailabilityInput> = {}): AvailabilityInput => ({
  now: new Date("2030-01-06T00:00:00Z"), // Sunday 04:00 Dubai
  timezone: "Asia/Dubai", fromDate: "2030-01-07", days: 1, durationMinutes: 30, bufferMinutes: 10, slotIntervalMinutes: 15, minNoticeMinutes: 120, maxHorizonDays: 60,
  branchHours: [1, 2, 3, 4].map((weekday) => ({ weekday, opens: "09:00", closes: "12:00", closed: false })).concat([{ weekday: 5, opens: null as unknown as string, closes: null as unknown as string, closed: true }]),
  holidays: [],
  providers: [{ id: "p1", windows: [{ weekday: 1, start: "09:00", end: "12:00", breakStart: "10:00", breakEnd: "10:30" }], timeOff: [], busy: [] }],
  ...over,
});

describe("availability engine", () => {
  it("converts Asia/Dubai wall-clock to UTC (UTC+4, no DST)", () => {
    expect(localInstant("2030-01-07", 9 * 60, "Asia/Dubai").toISOString()).toBe("2030-01-07T05:00:00.000Z");
    expect(localDateString(new Date("2030-01-06T21:30:00Z"), "Asia/Dubai")).toBe("2030-01-07");
  });
  it("produces slots inside working hours, skipping the break", () => {
    const slots = computeSlots(base());
    const times = slots.map((s) => s.startsAt.toISOString().slice(11, 16));
    expect(times[0]).toBe("05:00"); // 09:00 local
    expect(times).not.toContain("06:00"); // 10:00 local is inside the break
    expect(times).not.toContain("05:45"); // 09:45–10:15 overlaps the break
    expect(slots.every((s) => s.endsAt.getTime() - s.startsAt.getTime() === 30 * 60_000)).toBe(true);
    expect(slots.at(-1)!.startsAt.toISOString().slice(11, 16)).toBe("07:30"); // 11:30 local, ends at 12:00
  });
  it("blocks slots overlapping existing bookings including buffer", () => {
    const busyStart = localInstant("2030-01-07", 9 * 60, "Asia/Dubai");
    const slots = computeSlots(base({ providers: [{ id: "p1", windows: [{ weekday: 1, start: "09:00", end: "12:00" }], timeOff: [], busy: [{ start: busyStart, end: new Date(busyStart.getTime() + 40 * 60_000) }] }] }));
    const first = slots[0]!.startsAt;
    expect(first.getTime()).toBeGreaterThanOrEqual(busyStart.getTime() + 40 * 60_000);
  });
  it("respects minimum notice and horizon", () => {
    const now = localInstant("2030-01-07", 9 * 60, "Asia/Dubai");
    const slots = computeSlots(base({ now }));
    expect(slots[0]!.startsAt.getTime()).toBeGreaterThanOrEqual(now.getTime() + 120 * 60_000);
    expect(computeSlots(base({ now: new Date("2029-01-01T00:00:00Z") }))).toHaveLength(0);
  });
  it("skips holidays, closed days and time off", () => {
    expect(computeSlots(base({ holidays: ["2030-01-07"] }))).toHaveLength(0);
    expect(computeSlots(base({ fromDate: "2030-01-11" }))).toHaveLength(0); // Friday closed
    const off = { start: localInstant("2030-01-07", 0, "Asia/Dubai"), end: localInstant("2030-01-08", 0, "Asia/Dubai") };
    expect(computeSlots(base({ providers: [{ id: "p1", windows: [{ weekday: 1, start: "09:00", end: "12:00" }], timeOff: [off], busy: [] }] }))).toHaveLength(0);
  });
  it("clips provider windows to branch hours", () => {
    const slots = computeSlots(base({ providers: [{ id: "p1", windows: [{ weekday: 1, start: "07:00", end: "20:00" }], timeOff: [], busy: [] }] }));
    expect(slots[0]!.startsAt.toISOString().slice(11, 16)).toBe("05:00");
    expect(slots.at(-1)!.startsAt.toISOString().slice(11, 16)).toBe("07:30");
  });
});
