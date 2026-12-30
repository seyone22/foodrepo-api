import { z } from "zod";
import { recipePricingOptionsSchema } from "./recipePricing.dto";

export const recipeAnalyzeRequestSchema = z
  .object({
    url: z.string().url("Invalid recipe URL").optional(),
    rawText: z.string().min(3).max(15000).optional(),
    ingredients: z.array(z.string().min(1)).max(100).optional(),
    servings: z.number().positive().max(200).optional(),
    includePricing: z.boolean().optional().default(true),
    preferredNutritionSource: z
      .enum(["usda", "aseanfoods", "mri_sl", "ifct_2017"])
      .optional(),
    options: recipePricingOptionsSchema.optional(),
  })
  .refine(
    (d) =>
      Boolean(
        d.url || d.rawText || (Array.isArray(d.ingredients) && d.ingredients.length > 0),
      ),
    {
      message: "Provide at least one of 'url', 'rawText', or 'ingredients'.",
    },
  );

export type RecipeAnalyzeRequest = z.infer<typeof recipeAnalyzeRequestSchema>;
