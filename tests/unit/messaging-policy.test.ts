import { describe, expect, it } from "vitest";
import { evaluateOutboundPolicy, isOptOutMessage, renderTemplate, withinServiceWindow } from "@/features/conversations/policy";

const now = new Date("2030-01-01T12:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
const pref = { marketingOptIn: true, serviceOptIn: true, optedOutAt: null };

describe("outbound messaging policy", () => {
  it("allows free-form WhatsApp replies inside the 24h window", () => {
    expect(evaluateOutboundPolicy({ channel: "WHATSAPP", kind: "REPLY", now, lastInboundAt: hoursAgo(23), preference: pref, template: null, liveMode: true })).toEqual({ allowed: true, requiresTemplate: false });
  });
  it("requires a template outside the window", () => {
    expect(evaluateOutboundPolicy({ channel: "WHATSAPP", kind: "REPLY", now, lastInboundAt: hoursAgo(25), preference: pref, template: null, liveMode: true })).toEqual({ allowed: false, reason: "OUTSIDE_SERVICE_WINDOW" });
  });
  it("requires a Meta-approved template in live mode", () => {
    expect(evaluateOutboundPolicy({ channel: "WHATSAPP", kind: "SERVICE_NOTIFICATION", now, lastInboundAt: null, preference: pref, template: { key: "appointment_reminder", providerApproved: false }, liveMode: true })).toEqual({ allowed: false, reason: "TEMPLATE_NOT_APPROVED" });
    const sim = evaluateOutboundPolicy({ channel: "WHATSAPP", kind: "SERVICE_NOTIFICATION", now, lastInboundAt: null, preference: pref, template: { key: "appointment_reminder", providerApproved: false }, liveMode: false });
    expect(sim.allowed).toBe(true);
  });
  it("blocks proactive messages to opted-out or non-consenting contacts", () => {
    expect(evaluateOutboundPolicy({ channel: "WHATSAPP", kind: "FOLLOW_UP", now, lastInboundAt: hoursAgo(1), preference: { ...pref, optedOutAt: hoursAgo(2) }, template: { key: "x", providerApproved: true }, liveMode: true })).toEqual({ allowed: false, reason: "OPTED_OUT" });
    expect(evaluateOutboundPolicy({ channel: "EMAIL", kind: "FOLLOW_UP", now, lastInboundAt: null, preference: { ...pref, marketingOptIn: false }, template: null, liveMode: true })).toEqual({ allowed: false, reason: "NO_CONSENT" });
    expect(evaluateOutboundPolicy({ channel: "EMAIL", kind: "SERVICE_NOTIFICATION", now, lastInboundAt: null, preference: { ...pref, serviceOptIn: false }, template: null, liveMode: true })).toEqual({ allowed: false, reason: "OPTED_OUT" });
  });
  it("never sends proactive website or social messages", () => {
    expect(evaluateOutboundPolicy({ channel: "WEBSITE", kind: "FOLLOW_UP", now, lastInboundAt: hoursAgo(1), preference: pref, template: null, liveMode: false })).toMatchObject({ allowed: false });
    expect(evaluateOutboundPolicy({ channel: "INSTAGRAM", kind: "SERVICE_NOTIFICATION", now, lastInboundAt: hoursAgo(48), preference: pref, template: null, liveMode: false })).toEqual({ allowed: false, reason: "CHANNEL_REQUIRES_INBOUND" });
  });
  it("detects opt-out keywords in English and Arabic", () => {
    for (const t of ["STOP", "stop", "Unsubscribe", "opt out", "إلغاء الاشتراك", "إيقاف"]) expect(isOptOutMessage(t)).toBe(true);
    for (const t of ["please don't stop the reminders", "stop by tomorrow?"]) expect(isOptOutMessage(t)).toBe(false);
  });
  it("renders templates without leaking unknown placeholders", () => {
    expect(renderTemplate("Hi {{first_name}}, {{unknown}}ok", { first_name: "Sara" })).toBe("Hi Sara, ok");
  });
  it("computes the window boundary strictly", () => {
    expect(withinServiceWindow(hoursAgo(24), now)).toBe(false);
    expect(withinServiceWindow(null, now)).toBe(false);
  });
});
