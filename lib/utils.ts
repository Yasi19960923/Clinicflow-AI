import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Deterministic PRNG (mulberry32) for reproducible synthetic data. */
export function createRng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min: number, max: number) => Math.floor(next() * (max - min + 1)) + min,
    pick: <T,>(arr: readonly T[]): T => {
      if (arr.length === 0) throw new Error("pick from empty array");
      return arr[Math.floor(next() * arr.length)] as T;
    },
    chance: (p: number) => next() < p,
  };
}
export type Rng = ReturnType<typeof createRng>;

export function formatAed(fils: number | null | undefined, locale: "en" | "ar" = "en"): string {
  if (fils == null) return "—";
  return new Intl.NumberFormat(locale === "ar" ? "ar-AE" : "en-AE", {
    style: "currency",
    currency: "AED",
    maximumFractionDigits: fils % 100 === 0 ? 0 : 2,
  }).format(fils / 100);
}

export function formatPriceRange(min: number | null, max: number | null, locale: "en" | "ar" = "en"): string {
  if (min == null && max == null) return locale === "ar" ? "السعر غير متاح" : "Price not available";
  if (min != null && max != null && min !== max) return `${formatAed(min, locale)} – ${formatAed(max, locale)}`;
  return formatAed(min ?? max, locale);
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

export function safeDivide(n: number, d: number): number | null {
  return d === 0 ? null : n / d;
}

export function pct(value: number | null, digits = 1): string {
  return value == null ? "—" : `${(value * 100).toFixed(digits)}%`;
}
