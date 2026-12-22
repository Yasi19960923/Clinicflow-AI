import { z } from "zod";
import { classifyDatabaseUrl } from "@/lib/db/target";

/**
 * Server-side environment validation. The application must boot in demo mode
 * with no live-provider credentials; live providers are only enabled when their
 * full credential set is present AND live messaging is explicitly enabled.
 */
const bool = z
  .enum(["true", "false", "1", "0", ""])
  .optional()
  .transform((v) => v === "true" || v === "1");

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined));

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_MODE: z.enum(["demo", "development", "production"]).default("demo"),
  DEMO_MODE: bool,
  LIVE_MESSAGING_ENABLED: bool,
  REAL_PATIENT_DATA_ENABLED: bool,
  NEXT_PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),

  DATABASE_URL: z.string().min(1).default("postgres://postgres:postgres@localhost:5432/clinicflow"),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
  APP_SESSION_SECRET: optionalString,

  NEXT_PUBLIC_SUPABASE_URL: optionalString,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: optionalString,
  SUPABASE_SECRET_KEY: optionalString,

  OPENAI_API_KEY: optionalString,
  /** Live response model; must have verified pricing in lib/openai/client.ts (gpt-5-mini is deprecated: shutdown 2026-12-11). */
  OPENAI_MODEL: z.string().default("gpt-5.4-mini"),
  OPENAI_EMBEDDING_MODEL: z.string().default("text-embedding-3-small"),
  OPENAI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(64).max(4000).default(600),
  OPENAI_ORG_DAILY_BUDGET: z.coerce.number().int().min(0).default(500),
  OPENAI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(20000),
  /** Deployment-wide estimated USD per UTC day for live OpenAI calls; 0 blocks live calls (features/ai-agent/spend.ts). */
  OPENAI_DAILY_SPEND_CAP_USD: z.coerce.number().min(0).max(1000).default(0.5),
  /**
   * Paid OpenAI requests one organization may START per rolling minute (each agent round and each embedding counts),
   * enforced in the spend ledger so one clinic cannot monopolize the shared API key's capacity.
   */
  AI_ORG_LIVE_REQUESTS_PER_MINUTE: z.coerce.number().int().min(1).max(10000).default(60),
  /**
   * Organizations allowed to use LIVE AI (comma-separated UUIDs). Empty (default): every organization uses the mock
   * provider even when OPENAI_API_KEY is set. Demo sandboxes always use the mock (features/ai-agent/live-access.ts).
   */
  LIVE_AI_ORGANIZATION_IDS: z
    .string()
    .optional()
    .transform((v) => (v ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean))
    .pipe(z.array(z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, "LIVE_AI_ORGANIZATION_IDS must be comma-separated organization UUIDs")).max(20)),

  WHATSAPP_ACCESS_TOKEN: optionalString,
  WHATSAPP_PHONE_NUMBER_ID: optionalString,
  WHATSAPP_BUSINESS_ACCOUNT_ID: optionalString,
  WHATSAPP_VERIFY_TOKEN: optionalString,
  WHATSAPP_APP_SECRET: optionalString,
  WHATSAPP_GRAPH_API_VERSION: z.string().regex(/^v\d+\.\d+$/).default("v23.0"),

  N8N_BASE_URL: optionalString,
  N8N_WEBHOOK_SECRET: optionalString,

  GOOGLE_CLIENT_ID: optionalString,
  GOOGLE_CLIENT_SECRET: optionalString,
  GOOGLE_REDIRECT_URI: optionalString,

  EMAIL_PROVIDER: z.enum(["mock", "resend"]).default("mock"),
  EMAIL_API_KEY: optionalString,
  EMAIL_FROM_ADDRESS: optionalString,
  EMAIL_WEBHOOK_SECRET: optionalString,

  SOCIAL_APP_ID: optionalString,
  SOCIAL_APP_SECRET: optionalString,

  CRM_WEBHOOK_URL: optionalString,
  CRM_WEBHOOK_SECRET: optionalString,

  CRON_SECRET: optionalString,
  INTERNAL_API_SECRET: optionalString,
  INTEGRATION_ENCRYPTION_KEY: optionalString,
  WIDGET_ALLOWED_ORIGINS: optionalString,

  GITHUB_REPOSITORY_URL: optionalString,
});

export type Env = z.infer<typeof schema>;

const DEV_ONLY_SECRET = "dev-only-insecure-session-secret-change-me-0123456789";

function load(): Env {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  const env = parsed.data;
  if (env.APP_MODE === "production") {
    const missing = (["APP_SESSION_SECRET", "INTERNAL_API_SECRET", "CRON_SECRET", "INTEGRATION_ENCRYPTION_KEY"] as const).filter(
      (k) => !env[k],
    );
    if (missing.length > 0) throw new Error(`Missing required production variables: ${missing.join(", ")}`);
    if (env.APP_SESSION_SECRET && env.APP_SESSION_SECRET.length < 32) throw new Error("APP_SESSION_SECRET must be at least 32 characters");
  }
  if (env.REAL_PATIENT_DATA_ENABLED) {
    // Portfolio build: real patient data is never permitted.
    throw new Error("REAL_PATIENT_DATA_ENABLED=true is not supported by this portfolio build. See docs/privacy-and-compliance.md.");
  }
  return env;
}

let cached: Env | undefined;
export function env(): Env {
  cached ??= load();
  return cached;
}

/** Reset the cached env (tests only). */
export function resetEnvCache() {
  cached = undefined;
}

/**
 * Session signing key. The public dev-only fallback is used only against a LOCAL database: a deployment whose
 * DATABASE_URL points at Supabase or any other remote host (e.g. a demo-mode hosted preview) must set a real
 * APP_SESSION_SECRET of at least 32 characters, otherwise anyone could forge sessions with the published fallback.
 */
export function sessionSecret(): string {
  const e = env();
  const hosted = classifyDatabaseUrl(e.DATABASE_URL, process.env.DATABASE_TARGET) !== "local";
  if (e.APP_SESSION_SECRET) {
    if (hosted && e.APP_SESSION_SECRET.length < 32) throw new Error("APP_SESSION_SECRET must be at least 32 characters on a hosted database");
    return e.APP_SESSION_SECRET;
  }
  if (e.APP_MODE === "production") throw new Error("APP_SESSION_SECRET is required in production");
  if (hosted) throw new Error("APP_SESSION_SECRET is required when DATABASE_URL is not a local database");
  return DEV_ONLY_SECRET;
}

export function isDemoMode(): boolean {
  const e = env();
  return e.APP_MODE === "demo" || e.DEMO_MODE;
}

/** Live external messaging is OFF unless explicitly enabled and not in demo mode. */
export function liveMessagingAllowed(): boolean {
  const e = env();
  return e.LIVE_MESSAGING_ENABLED && !isDemoMode();
}

export function supabaseAuthConfigured(): boolean {
  const e = env();
  return Boolean(e.NEXT_PUBLIC_SUPABASE_URL && e.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
}
