import { z } from "zod";

export const serviceSchema = z.object({
  name: z.string().trim().min(2).max(120),
  nameAr: z.string().trim().max(120).nullable().optional(),
  description: z.string().trim().max(2000).default(""),
  category: z.enum(["DERMATOLOGY", "AESTHETIC", "LASER", "SKIN_CARE", "DENTAL", "GENERAL"]),
  durationMinutes: z.number().int().min(5).max(480),
  bufferMinutes: z.number().int().min(0).max(120).default(10),
  priceMinAed: z.number().min(0).max(1_000_000).nullable().optional(),
  priceMaxAed: z.number().min(0).max(1_000_000).nullable().optional(),
  priceApproved: z.boolean().default(false),
  requiresConsultation: z.boolean().default(false),
  isActive: z.boolean().default(true),
  isPublished: z.boolean().default(false),
  branchIds: z.array(z.string().uuid()).max(20).default([]),
  providerIds: z.array(z.string().uuid()).max(50).default([]),
}).refine((v) => v.priceMinAed == null || v.priceMaxAed == null || v.priceMinAed <= v.priceMaxAed, { message: "Minimum price must not exceed maximum price", path: ["priceMaxAed"] });

export const toFils = (aed: number | null | undefined) => (aed == null ? null : Math.round(aed * 100));
export const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70) || "service";

