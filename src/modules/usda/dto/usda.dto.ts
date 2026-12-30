import { z } from "zod";
import { createZodDto } from "nestjs-zod";

export const searchUsdaQuerySchema = z.object({
  query: z.string().optional().default(""),
  limit: z
    .string()
    .optional()
    .transform((val) => (val ? parseInt(val, 10) : 30)),
  source: z
    .enum(["all", "usda", "aseanfoods", "mri_sl", "ifct_2017"])
    .optional()
    .default("usda"),
});

export class SearchUsdaQueryDto extends createZodDto(searchUsdaQuerySchema) {}
