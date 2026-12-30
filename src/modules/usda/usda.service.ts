import { Injectable } from "@nestjs/common";
import { db } from "@/database/database.module";
import { regionalNutritionFoods, usdaFoods } from "@/database/schema";
import {
  normalizeRegionalRow,
  normalizeUsdaRow,
  type ResolvedNutrition,
} from "@/common/utils/nutrition-resolver.util";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";

@Injectable()
export class UsdaService {
  async searchFoods(
    query: string = "",
    limit: number = 30,
    source: "all" | "usda" | "aseanfoods" | "mri_sl" | "ifct_2017" = "usda",
  ): Promise<ResolvedNutrition[]> {
    const clean = query.trim();
    if (!clean || clean.length < 2) {
      return [];
    }

    const tokens = clean.split(/\s+/).filter(Boolean);
    const out: ResolvedNutrition[] = [];

    if (source === "usda" || source === "all") {
      const whereClause =
        tokens.length > 1
          ? and(...tokens.map((t) => ilike(usdaFoods.description, `%${t}%`)))
          : ilike(usdaFoods.description, `%${clean}%`);

      const isStartsWith = sql<number>`CASE WHEN ${usdaFoods.description} ILIKE ${clean + "%"} THEN 1 ELSE 0 END`;

      const usdaRows = await db
        .select({
          fdcId: usdaFoods.fdcId,
          description: usdaFoods.description,
          foodCategory: usdaFoods.foodCategory,
          caloriesKcal: usdaFoods.caloriesKcal,
          proteinG: usdaFoods.proteinG,
          fatG: usdaFoods.fatG,
          carbsG: usdaFoods.carbsG,
          fiberG: usdaFoods.fiberG,
          sodiumMg: usdaFoods.sodiumMg,
          sugarG: usdaFoods.sugarG,
        })
        .from(usdaFoods)
        .where(whereClause)
        .orderBy(desc(isStartsWith), usdaFoods.description)
        .limit(limit);

      for (const r of usdaRows) {
        out.push(normalizeUsdaRow(r));
      }
    }

    if (source !== "usda") {
      try {
        const textMatches =
          tokens.length > 1
            ? and(
                ...tokens.map((t) =>
                  or(
                    ilike(regionalNutritionFoods.description, `%${t}%`),
                    ilike(regionalNutritionFoods.scientificName, `%${t}%`),
                    sql`EXISTS (SELECT 1 FROM unnest(coalesce(${regionalNutritionFoods.localNames}, ARRAY[]::text[])) ln WHERE ln ILIKE ${`%${t}%`})`,
                  ),
                ),
              )
            : or(
                ilike(regionalNutritionFoods.description, `%${clean}%`),
                ilike(regionalNutritionFoods.scientificName, `%${clean}%`),
                sql`EXISTS (SELECT 1 FROM unnest(coalesce(${regionalNutritionFoods.localNames}, ARRAY[]::text[])) ln WHERE ln ILIKE ${`%${clean}%`})`,
              );

        const whereClause =
          source === "all"
            ? textMatches
            : and(eq(regionalNutritionFoods.source, source), textMatches);

        const isStartsWith = sql<number>`CASE WHEN ${regionalNutritionFoods.description} ILIKE ${clean + "%"} THEN 1 ELSE 0 END`;

        const regionalRows = await db
          .select()
          .from(regionalNutritionFoods)
          .where(whereClause)
          .orderBy(desc(isStartsWith), regionalNutritionFoods.description)
          .limit(limit);

        for (const r of regionalRows) {
          const normalized = normalizeRegionalRow(r);
          if (normalized) out.push(normalized);
        }
      } catch {
        // Table may not exist yet prior to migration
      }
    }

    return out.slice(0, limit);
  }
}
