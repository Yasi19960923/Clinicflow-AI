/**
 * Application permission matrix. Server code checks these BEFORE executing an
 * operation; PostgreSQL RLS enforces the same boundaries independently
 * (defense in depth). UI visibility is never the security boundary.
 */
export const ROLES = ["OWNER", "ADMIN", "MANAGER", "RECEPTIONIST", "AGENT", "CLINICIAN", "MARKETER", "VIEWER"] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = {
  "org:manage": ["OWNER", "ADMIN"],
  "team:manage": ["OWNER", "ADMIN"],
  "team:view": ["OWNER", "ADMIN", "MANAGER"],
  "settings:manage": ["OWNER", "ADMIN", "MANAGER"],
  "integrations:manage": ["OWNER", "ADMIN"],
  "integrations:view": ["OWNER", "ADMIN", "MANAGER"],
  "leads:read": ["OWNER", "ADMIN", "MANAGER", "RECEPTIONIST", "AGENT", "CLINICIAN", "MARKETER", "VIEWER"],
  "leads:write": ["OWNER", "ADMIN", "MANAGER", "RECEPTIONIST", "AGENT"],
  "leads:import": ["OWNER", "ADMIN", "MANAGER", "RECEPTIONIST"],
  "leads:export": ["OWNER", "ADMIN", "MANAGER", "MARKETER"],
  "leads:score_override": ["OWNER", "ADMIN", "MANAGER"],
  "contacts:merge": ["OWNER", "ADMIN", "MANAGER"],
  "inbox:read": ["OWNER", "ADMIN", "MANAGER", "RECEPTIONIST", "AGENT", "CLINICIAN", "VIEWER"],
  "inbox:reply": ["OWNER", "ADMIN", "MANAGER", "RECEPTIONIST", "AGENT", "CLINICIAN"],
  "inbox:assign": ["OWNER", "ADMIN", "MANAGER", "RECEPTIONIST"],
  "handover:clinical": ["OWNER", "ADMIN", "MANAGER", "CLINICIAN"],
  "handover:resolve": ["OWNER", "ADMIN", "MANAGER", "RECEPTIONIST", "AGENT", "CLINICIAN"],
  "appointments:read": ["OWNER", "ADMIN", "MANAGER", "RECEPTIONIST", "AGENT", "CLINICIAN", "MARKETER", "VIEWER"],
  "appointments:write": ["OWNER", "ADMIN", "MANAGER", "RECEPTIONIST", "AGENT"],
  "services:manage": ["OWNER", "ADMIN", "MANAGER"],
  "knowledge:write": ["OWNER", "ADMIN", "MANAGER", "MARKETER"],
  "knowledge:publish": ["OWNER", "ADMIN", "MANAGER"],
  "ai:configure": ["OWNER", "ADMIN"],
  "ai:monitor": ["OWNER", "ADMIN", "MANAGER"],
  "ai:playground": ["OWNER", "ADMIN", "MANAGER", "RECEPTIONIST", "AGENT"],
  "automations:view": ["OWNER", "ADMIN", "MANAGER", "RECEPTIONIST", "AGENT", "VIEWER"],
  "automations:retry": ["OWNER", "ADMIN", "MANAGER"],
  "automations:configure": ["OWNER", "ADMIN"],
  "followups:manage": ["OWNER", "ADMIN", "MANAGER", "RECEPTIONIST", "AGENT"],
  "analytics:view": ["OWNER", "ADMIN", "MANAGER", "MARKETER", "VIEWER"],
  "analytics:export": ["OWNER", "ADMIN", "MANAGER", "MARKETER"],
  "audit:view": ["OWNER", "ADMIN", "MANAGER"],
  "privacy:manage": ["OWNER", "ADMIN"],
  "demo:reset": ["OWNER"],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role | null | undefined, permission: Permission): boolean {
  if (!role) return false;
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  OWNER: "Organization administration, billing-level decisions and all settings.",
  ADMIN: "Users, integrations, AI configuration and settings.",
  MANAGER: "Operational reporting, team management, services and knowledge publishing.",
  RECEPTIONIST: "Booking and administrative lead management.",
  AGENT: "Inbox and assigned conversations.",
  CLINICIAN: "Authorized clinical handover queue access.",
  MARKETER: "Lead source analytics and consented campaign operations (no message content).",
  VIEWER: "Read-only access to authorized operational data.",
};
