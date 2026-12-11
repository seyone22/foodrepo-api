import { createZodDto } from "nestjs-zod";
import { z } from "zod";

export const MARKET_TYPES = [
  "economic_centre",
  "wholesale_hub",
  "municipal_market",
  "sunday_pola",
  "regional_aggregate",
  "farm_gate",
] as const;

export const TRADE_TYPES = ["wholesale", "retail", "farm_gate"] as const;

export const SUBMISSION_CHANNELS = [
  "web_form",
  "whatsapp",
  "voice_note",
  "photo_ocr",
  "field_agent",
] as const;

export const SUBMISSION_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "flagged_outlier",
] as const;

export const listMarketsQuerySchema = z.object({
  type: z.enum(MARKET_TYPES).optional(),
  district: z.string().trim().min(1).optional(),
  province: z.string().trim().min(1).optional(),
  search: z.string().trim().min(1).optional(),
  activeOnly: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => (v === undefined ? true : v !== "false" && v !== false)),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export class ListMarketsQueryDto extends createZodDto(listMarketsQuerySchema) {}

export const marketPricesQuerySchema = z.object({
  tradeType: z.enum(TRADE_TYPES).optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")
    .optional(),
  search: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export class MarketPricesQueryDto extends createZodDto(
  marketPricesQuerySchema,
) {}

export const ingredientMarketPricesQuerySchema = z.object({
  tradeType: z.enum(TRADE_TYPES).optional(),
  marketType: z.enum(MARKET_TYPES).optional(),
  marketSlug: z.string().trim().min(1).optional(),
  days: z.coerce.number().int().min(1).max(10000).default(90),
  includeHistory: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => (v === undefined ? true : v !== "false" && v !== false)),
  historyLimit: z.coerce.number().int().min(1).max(1000).default(200),
});

export class IngredientMarketPricesQueryDto extends createZodDto(
  ingredientMarketPricesQuerySchema,
) {}

export const createPolaSubmissionSchema = z
  .object({
    marketId: z.string().uuid().optional(),
    marketSlug: z.string().trim().min(1).optional(),
    ingredientId: z.string().uuid().optional(),
    rawItemName: z.string().trim().min(1).max(200),
    variety: z.string().trim().max(120).optional(),
    price: z.coerce.number().positive(),
    quantity: z.coerce.number().positive().default(1),
    unit: z
      .enum(["kg", "g", "L", "ml", "each", "bunch", "100_leaves", "100_nuts"])
      .default("kg"),
    inputChannel: z.enum(SUBMISSION_CHANNELS).default("web_form"),
    evidenceUrl: z.string().url().optional(),
    rawTranscript: z.string().max(2000).optional(),
    reporterId: z.string().trim().max(120).optional(),
    latitude: z.coerce.number().min(-90).max(90).optional(),
    longitude: z.coerce.number().min(-180).max(180).optional(),
    observedAt: z.string().datetime().optional(),
  })
  .refine((d) => Boolean(d.marketId || d.marketSlug), {
    message: "Either marketId or marketSlug is required",
    path: ["marketSlug"],
  });

export class CreatePolaSubmissionDto extends createZodDto(
  createPolaSubmissionSchema,
) {}

export const listPolaSubmissionsQuerySchema = z.object({
  status: z.enum(SUBMISSION_STATUSES).optional(),
  marketSlug: z.string().trim().min(1).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export class ListPolaSubmissionsQueryDto extends createZodDto(
  listPolaSubmissionsQuerySchema,
) {}
