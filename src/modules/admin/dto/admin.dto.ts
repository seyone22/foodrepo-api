import { z } from "zod";
import { createZodDto } from "nestjs-zod";

export const getAuditLogsQuerySchema = z.object({
  type: z.string().optional(),
  tag: z.string().optional(),
  status: z.string().optional(),
  page: z
    .string()
    .optional()
    .transform((val) => (val ? parseInt(val, 10) : 1)),
  limit: z
    .string()
    .optional()
    .transform((val) => (val ? parseInt(val, 10) : 50)),
});

export class GetAuditLogsQueryDto extends createZodDto(getAuditLogsQuerySchema) {}

export const getUsageQuerySchema = z.object({
  days: z
    .string()
    .optional()
    .transform((val) => {
      const parsed = val ? parseInt(val, 10) : 30;
      if (isNaN(parsed) || parsed < 1) return 30;
      return Math.min(parsed, 365);
    }),
});

export class GetUsageQueryDto extends createZodDto(getUsageQuerySchema) {}
