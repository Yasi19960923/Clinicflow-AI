/**
 * Pure availability engine (no I/O). All wall-clock inputs are local to the
 * branch timezone (default Asia/Dubai); all outputs are UTC instants.
 */
import { TZDate } from "@date-fns/tz";

export type WeeklyWindow = { weekday: number; start: string; end: string; breakStart?: string | null; breakEnd?: string | null };
export type Range = { start: Date; end: Date };

export type AvailabilityInput = {
  now: Date;
  timezone: string;
  fromDate: string; // YYYY-MM-DD (local)
  days: number;
  durationMinutes: number;
  bufferMinutes: number;
  slotIntervalMinutes: number;
  minNoticeMinutes: number;
  maxHorizonDays: number;
  branchHours: Array<{ weekday: number; opens: string | null; closes: string | null; closed: boolean }>;
  holidays: string[]; // YYYY-MM-DD
  providers: Array<{ id: string; windows: WeeklyWindow[]; timeOff: Range[]; busy: Range[] }>;
};

export type Slot = { providerId: string; startsAt: Date; endsAt: Date; blockedUntil: Date };

export function parseHm(hm: string): number {
  const [h, m] = hm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export function localInstant(date: string, minutes: number, tz: string): Date {
  const [y, mo, d] = date.split("-").map(Number);
  return new Date(new TZDate(y!, (mo ?? 1) - 1, d ?? 1, Math.floor(minutes / 60), minutes % 60, 0, tz).getTime());
}

export function localDateString(instant: Date, tz: string): string {
  const z = new TZDate(instant.getTime(), tz);
  return `${z.getFullYear()}-${String(z.getMonth() + 1).padStart(2, "0")}-${String(z.getDate()).padStart(2, "0")}`;
}

export function addDaysToDateString(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, (m ?? 1) - 1, (d ?? 1) + days));
  return dt.toISOString().slice(0, 10);
}

function weekdayOf(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1)).getUTCDay();
}

export function overlaps(a: Range, b: Range): boolean {
  return a.start < b.end && b.start < a.end;
}

export function computeSlots(input: AvailabilityInput): Slot[] {
  const slots: Slot[] = [];
  const earliest = new Date(input.now.getTime() + input.minNoticeMinutes * 60_000);
  const latest = new Date(input.now.getTime() + input.maxHorizonDays * 86_400_000);
  const holidays = new Set(input.holidays);
  for (let i = 0; i < input.days; i++) {
    const date = addDaysToDateString(input.fromDate, i);
    if (holidays.has(date)) continue;
    const wd = weekdayOf(date);
    const bh = input.branchHours.find((h) => h.weekday === wd);
    if (!bh || bh.closed || !bh.opens || !bh.closes) continue;
    const branchOpen = parseHm(bh.opens);
    const branchClose = parseHm(bh.closes);
    for (const p of input.providers) {
      for (const w of p.windows.filter((x) => x.weekday === wd)) {
        const winStart = Math.max(parseHm(w.start), branchOpen);
        const winEnd = Math.min(parseHm(w.end), branchClose);
        const brk = w.breakStart && w.breakEnd ? { s: parseHm(w.breakStart), e: parseHm(w.breakEnd) } : null;
        // Align the first slot to the interval grid.
        let m = Math.ceil(winStart / input.slotIntervalMinutes) * input.slotIntervalMinutes;
        for (; m + input.durationMinutes <= winEnd; m += input.slotIntervalMinutes) {
          const apptEnd = m + input.durationMinutes;
          const blockedEnd = apptEnd + input.bufferMinutes;
          if (brk && m < brk.e && brk.s < apptEnd) continue;
          const startsAt = localInstant(date, m, input.timezone);
          if (startsAt < earliest || startsAt > latest) continue;
          const endsAt = localInstant(date, apptEnd, input.timezone);
          const blockedUntil = localInstant(date, blockedEnd, input.timezone);
          const candidate = { start: startsAt, end: blockedUntil };
          if (p.timeOff.some((r) => overlaps(candidate, r))) continue;
          if (p.busy.some((r) => overlaps(candidate, r))) continue;
          slots.push({ providerId: p.id, startsAt, endsAt, blockedUntil });
        }
      }
    }
  }
  return slots.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.providerId.localeCompare(b.providerId));
}

export function formatSlotLocal(instant: Date, tz: string, locale: "en" | "ar" = "en"): string {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-AE" : "en-AE", {
    timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(instant);
}
