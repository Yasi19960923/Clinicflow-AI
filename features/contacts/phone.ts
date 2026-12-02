import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js";

/** Normalize to E.164 using libphonenumber (default region AE). Returns null when invalid. */
export function normalizePhone(raw: string | null | undefined, defaultCountry: CountryCode = "AE"): string | null {
  if (!raw) return null;
  const cleaned = raw.trim();
  if (!cleaned) return null;
  const withPlus = /^\d{11,15}$/.test(cleaned) && cleaned.startsWith("971") ? `+${cleaned}` : cleaned;
  const parsed = parsePhoneNumberFromString(withPlus, defaultCountry);
  if (!parsed || !parsed.isPossible()) return null;
  return parsed.number;
}

export function normalizeEmail(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const e = raw.trim().toLowerCase();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && e.length <= 254 ? e : null;
}

/** Normalize a name for duplicate comparison (case/diacritics/spacing-insensitive). */
export function normalizeName(name: string): string {
  return name.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export type DuplicateCandidate = { id: string; fullName: string; phone: string | null; email: string | null };
export type DuplicateMatch = { id: string; confidence: "EXACT" | "POSSIBLE"; reasons: string[] };

/**
 * Duplicate detection. EXACT = same normalized phone or email; POSSIBLE = same
 * normalized name only. Records are NEVER merged automatically — a human must
 * confirm (uncertain matches are only suggested).
 */
export function findDuplicates(input: { fullName: string; phone: string | null; email: string | null }, candidates: DuplicateCandidate[]): DuplicateMatch[] {
  const phone = normalizePhone(input.phone);
  const email = normalizeEmail(input.email);
  const name = normalizeName(input.fullName);
  const out: DuplicateMatch[] = [];
  for (const c of candidates) {
    const reasons: string[] = [];
    if (phone && c.phone && normalizePhone(c.phone) === phone) reasons.push("Same phone number");
    if (email && c.email && normalizeEmail(c.email) === email) reasons.push("Same email");
    if (reasons.length) out.push({ id: c.id, confidence: "EXACT", reasons });
    else if (name && normalizeName(c.fullName) === name) out.push({ id: c.id, confidence: "POSSIBLE", reasons: ["Same name"] });
  }
  return out;
}
