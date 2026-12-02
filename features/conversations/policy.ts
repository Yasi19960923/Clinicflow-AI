/**
 * Deterministic outbound messaging policy (pure). Enforced server-side before
 * any message is handed to a channel provider — live or simulated.
 */
export type Channel = "WEBSITE" | "WHATSAPP" | "EMAIL" | "INSTAGRAM" | "FACEBOOK";
export type OutboundKind = "REPLY" | "SERVICE_NOTIFICATION" | "FOLLOW_UP";

export type ChannelPreference = { marketingOptIn: boolean; serviceOptIn: boolean; optedOutAt: Date | null } | null;

export type PolicyInput = {
  channel: Channel;
  kind: OutboundKind;
  now: Date;
  lastInboundAt: Date | null;
  preference: ChannelPreference;
  template: { key: string; providerApproved: boolean } | null;
  liveMode: boolean;
};

export type PolicyDecision =
  | { allowed: true; requiresTemplate: boolean; note?: string }
  | { allowed: false; reason: "OPTED_OUT" | "NO_CONSENT" | "OUTSIDE_SERVICE_WINDOW" | "TEMPLATE_NOT_APPROVED" | "CHANNEL_REQUIRES_INBOUND" };

export const WHATSAPP_SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

export function withinServiceWindow(lastInboundAt: Date | null, now: Date): boolean {
  return lastInboundAt != null && now.getTime() - lastInboundAt.getTime() < WHATSAPP_SERVICE_WINDOW_MS;
}

export function evaluateOutboundPolicy(input: PolicyInput): PolicyDecision {
  const pref = input.preference;
  const optedOut = Boolean(pref?.optedOutAt);

  if (input.kind === "FOLLOW_UP") {
    if (optedOut) return { allowed: false, reason: "OPTED_OUT" };
    if (!pref?.marketingOptIn) return { allowed: false, reason: "NO_CONSENT" };
  }
  if (input.kind === "SERVICE_NOTIFICATION") {
    if (optedOut || pref?.serviceOptIn === false) return { allowed: false, reason: "OPTED_OUT" };
  }

  if (input.channel === "WHATSAPP") {
    const inWindow = withinServiceWindow(input.lastInboundAt, input.now);
    if (inWindow && input.kind === "REPLY") return { allowed: true, requiresTemplate: false };
    if (!inWindow || input.kind !== "REPLY") {
      // Outside the customer service window (or proactive): an approved template is required.
      if (!input.template) return { allowed: false, reason: "OUTSIDE_SERVICE_WINDOW" };
      if (input.liveMode && !input.template.providerApproved) return { allowed: false, reason: "TEMPLATE_NOT_APPROVED" };
      return { allowed: true, requiresTemplate: true, note: input.liveMode ? undefined : "Simulated: example template (not Meta-approved)" };
    }
  }

  if ((input.channel === "INSTAGRAM" || input.channel === "FACEBOOK") && input.kind !== "REPLY") {
    // Meta messaging policies restrict proactive messages; only replies within the window are allowed.
    if (!withinServiceWindow(input.lastInboundAt, input.now)) return { allowed: false, reason: "CHANNEL_REQUIRES_INBOUND" };
  }
  if (input.channel === "WEBSITE" && input.kind !== "REPLY") {
    return { allowed: false, reason: "CHANNEL_REQUIRES_INBOUND" };
  }
  return { allowed: true, requiresTemplate: false };
}

/** Deterministic opt-out keyword detection (EN + AR). */
export function isOptOutMessage(text: string): boolean {
  const t = text.trim().toLowerCase();
  return /^(stop|unsubscribe|opt[ -]?out|stop all|cancel messages)\.?$/.test(t) || /^(إيقاف|ايقاف|إلغاء الاشتراك|الغاء الاشتراك|توقف)$/.test(t);
}

export function renderTemplate(body: string, vars: Record<string, string>): string {
  return body.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? "");
}
