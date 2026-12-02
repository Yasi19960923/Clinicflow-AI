/**
 * Locale-aware labels for database enum values (statuses, channels, roles, …).
 * Works with both `useTranslations()` (client / sync server components) and `getTranslations()` (async server components).
 * Unknown values fall back to a humanized form so new enum values never render as raw keys.
 */
type Translator = { (key: string, values?: Record<string, string | number>): string; has(key: string): boolean };

export type UiLocale = "en" | "ar";

export function asUiLocale(v: string | undefined | null): UiLocale {
  return v === "ar" ? "ar" : "en";
}

export function humanize(value: string): string {
  const s = value.replaceAll("_", " ").toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** `label("channel", "WHATSAPP")` → "WhatsApp" / "واتساب". Expects a translator for the `enums` namespace. */
export function enumLabeler(t: Translator) {
  return (group: string, value: string | null | undefined): string => {
    if (value == null || value === "") return "—";
    const key = `${group}.${value}`;
    return t.has(key) ? t(key) : humanize(value);
  };
}
export type EnumLabel = ReturnType<typeof enumLabeler>;

/** Translator for the `status` namespace with a humanized fallback. */
export function statusLabeler(t: Translator) {
  return (value: string | null | undefined): string => (value == null || value === "" ? "—" : t.has(value) ? t(value) : humanize(value));
}
