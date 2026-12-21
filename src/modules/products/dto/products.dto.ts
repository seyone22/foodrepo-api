import { z } from "zod";
import { createZodDto } from "nestjs-zod";

export const searchProductsQuerySchema = z.object({
  query: z.string().max(120).optional().default(""),
  page: z
    .string()
    .optional()
    .transform((val) => {
      const n = val ? parseInt(val, 10) : 1;
      if (!Number.isFinite(n) || n < 1) return 1;
      return Math.min(n, 50);
    }),
  limit: z
    .string()
    .optional()
    .transform((val) => {
      const n = val ? parseInt(val, 10) : 25;
      if (!Number.isFinite(n) || n < 1) return 25;
      return Math.min(n, 50);
    }),
});

export class SearchProductsQueryDto extends createZodDto(
  searchProductsQuerySchema,
) {}

export const fetchProductsByIdsSchema = z.object({
  ids: z.array(z.string()).min(1).max(50),
});

export class FetchProductsByIdsDto extends createZodDto(
  fetchProductsByIdsSchema,
) {}

export const randomUnmappedProductsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional().default(1),
  claimMinutes: z.coerce.number().int().min(1).max(120).optional(),
  excludeNonFood: z
    .string()
    .optional()
    .transform((val) => val === "true" || val === "1"),
  excludeCategories: z.string().optional(),
});

export class RandomUnmappedProductsQueryDto extends createZodDto(
  randomUnmappedProductsQuerySchema,
) {}
