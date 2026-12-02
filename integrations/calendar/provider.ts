/**
 * Calendar sync adapter. ClinicFlow's database is the scheduling source of
 * truth; external events are a best-effort mirror. Event content is minimal
 * (service + reference only — no personal or clinical details).
 */
import { randomUUID } from "node:crypto";
import { env } from "@/lib/env";
import { ProviderError, type IntegrationHealth } from "@/integrations/types";

export type CalendarEventInput = { reference: string; serviceName: string; branchName: string; startsAt: Date; endsAt: Date; timezone: string };

export interface CalendarProvider {
  readonly mode: "MOCK" | "LIVE";
  createEvent(input: CalendarEventInput): Promise<{ externalId: string }>;
  updateEvent(externalId: string, input: CalendarEventInput): Promise<void>;
  cancelEvent(externalId: string): Promise<void>;
  getIntegrationHealth(): Promise<IntegrationHealth>;
}

export function calendarEventSummary(input: CalendarEventInput): { summary: string; description: string } {
  return { summary: `${input.serviceName} — ${input.reference}`, description: `ClinicFlow appointment ${input.reference} at ${input.branchName}. Details in ClinicFlow.` };
}

/** Mock calendar. `failuresBeforeSuccess` lets demos/tests simulate transient outages. */
export class MockCalendarProvider implements CalendarProvider {
  readonly mode = "MOCK" as const;
  constructor(private readonly shouldFail = false) {}
  async createEvent(): Promise<{ externalId: string }> {
    if (this.shouldFail) throw new ProviderError("CALENDAR_SYNC_FAILED", true, "Simulated calendar API timeout");
    return { externalId: `mockcal_${randomUUID()}` };
  }
  async updateEvent(): Promise<void> {
    if (this.shouldFail) throw new ProviderError("CALENDAR_SYNC_FAILED", true);
  }
  async cancelEvent(): Promise<void> {
    if (this.shouldFail) throw new ProviderError("CALENDAR_SYNC_FAILED", true);
  }
  async getIntegrationHealth(): Promise<IntegrationHealth> {
    return { provider: "GOOGLE_CALENDAR", status: "DEMO_MODE", mode: "MOCK", detail: "Mock calendar — events are simulated.", verified: false };
  }
}

/**
 * Google Calendar adapter (events.insert/patch/delete, scope
 * https://www.googleapis.com/auth/calendar.events). The OAuth connect flow is
 * NOT implemented in this build; the adapter is a documented contract only.
 */
export class GoogleCalendarProvider implements CalendarProvider {
  readonly mode = "LIVE" as const;
  constructor(private readonly accessToken: string, private readonly calendarId = "primary") {}
  private url(path = "") {
    return `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(this.calendarId)}/events${path}`;
  }
  private body(input: CalendarEventInput) {
    const { summary, description } = calendarEventSummary(input);
    return JSON.stringify({ summary, description, start: { dateTime: input.startsAt.toISOString(), timeZone: input.timezone }, end: { dateTime: input.endsAt.toISOString(), timeZone: input.timezone } });
  }
  async createEvent(input: CalendarEventInput) {
    const res = await fetch(this.url(), { method: "POST", headers: { Authorization: `Bearer ${this.accessToken}`, "Content-Type": "application/json" }, body: this.body(input) });
    if (!res.ok) throw new ProviderError(`GOOGLE_CALENDAR_${res.status}`, res.status >= 500 || res.status === 429);
    return { externalId: ((await res.json()) as { id: string }).id };
  }
  async updateEvent(externalId: string, input: CalendarEventInput) {
    const res = await fetch(this.url(`/${encodeURIComponent(externalId)}`), { method: "PATCH", headers: { Authorization: `Bearer ${this.accessToken}`, "Content-Type": "application/json" }, body: this.body(input) });
    if (!res.ok) throw new ProviderError(`GOOGLE_CALENDAR_${res.status}`, res.status >= 500 || res.status === 429);
  }
  async cancelEvent(externalId: string) {
    const res = await fetch(this.url(`/${encodeURIComponent(externalId)}`), { method: "DELETE", headers: { Authorization: `Bearer ${this.accessToken}` } });
    if (!res.ok && res.status !== 410) throw new ProviderError(`GOOGLE_CALENDAR_${res.status}`, res.status >= 500 || res.status === 429);
  }
  async getIntegrationHealth(): Promise<IntegrationHealth> {
    return { provider: "GOOGLE_CALENDAR", status: "NOT_CONFIGURED", mode: "LIVE", detail: "OAuth connection flow not implemented in this build.", verified: false };
  }
}

export function getCalendarProvider(opts: { simulateFailure?: boolean } = {}): CalendarProvider {
  void env();
  return new MockCalendarProvider(Boolean(opts.simulateFailure));
}
