import "dotenv/config";
import * as fs from "fs";
import * as path from "path";
import { eq, inArray, sql } from "drizzle-orm";
import { db } from "../src/database/database.module";
import {
  ingredientNutritionLinks,
  ingredients,
  regionalNutritionFoods,
  usdaFoods,
} from "../src/database/schema";
import {
  isValidRegionalNutritionSource,
  type RegionalNutritionSource,
} from "../src/common/utils/nutrition-resolver.util";

interface MultiSourceEntry {
  ingredientId: string;
  ingredientName: string;
  usdaFdcId?: number | null;
  usdaDescription?: string | null;
  regionalLinks?: Array<{
    source: RegionalNutritionSource;
    regionalNutritionId: string;
    sourceCode?: string;
  }>;
  rationale?: string;
}

async function main() {
  const dir = "C:/Users/SGSey/.gemini/antigravity/brain/9fff2d8e-d8ba-4205-bece-1b994cae7e30/scratch/supermarket_missing_shards";
  const files = fs
    .readdirSync(dir)
    .filter((f) => /^shard_\d+_mapped\.json$/i.test(f))
    .sort();

  const entries: MultiSourceEntry[] = [];
  const seenIng = new Set<string>();
  const errors: string[] = [];

  for (const file of files) {
    const data = JSON.parse(fs.readFileSync(path.join(dir, file), "utf-8")) as MultiSourceEntry[];
    for (const row of data) {
      if (seenIng.has(row.ingredientId)) {
        errors.push(`Duplicate ingredientId ${row.ingredientId} (${row.ingredientName}) in ${file}`);
        continue;
      }
      seenIng.add(row.ingredientId);
      entries.push(row);
    }
  }

  // Verify all FKs against live Postgres
  const ingIds = entries.map((e) => e.ingredientId);
  const fdcIds = Array.from(
    new Set(entries.map((e) => e.usdaFdcId).filter((x): x is number => typeof x === "number" && Number.isFinite(x))),
  );
  const regIds = Array.from(
    new Set(entries.flatMap((e) => (e.regionalLinks ?? []).map((r) => r.regionalNutritionId))),
  );

  const dbIngs = await db.select({ id: ingredients.id, name: ingredients.name }).from(ingredients).where(inArray(ingredients.id, ingIds));
  const dbUsda = fdcIds.length > 0
    ? await db.select({ fdcId: usdaFoods.fdcId }).from(usdaFoods).where(inArray(usdaFoods.fdcId, fdcIds))
    : [];
  const dbReg = regIds.length > 0
    ? await db.select({ id: regionalNutritionFoods.id, source: regionalNutritionFoods.source }).from(regionalNutritionFoods).where(inArray(regionalNutritionFoods.id, regIds))
    : [];

  const ingSet = new Set(dbIngs.map((x) => x.id));
  const usdaSet = new Set(dbUsda.map((x) => x.fdcId));
  const regMap = new Map(dbReg.map((x) => [x.id, x.source]));

  for (const e of entries) {
    if (!ingSet.has(e.ingredientId)) errors.push(`Missing ingredientId ${e.ingredientId} (${e.ingredientName})`);
    if (e.usdaFdcId !== null && e.usdaFdcId !== undefined && !usdaSet.has(e.usdaFdcId)) {
      errors.push(`Missing usdaFdcId ${e.usdaFdcId} for ${e.ingredientName}`);
    }
    const seenSrc = new Set<string>();
    for (const rl of e.regionalLinks ?? []) {
      if (!isValidRegionalNutritionSource(rl.source)) {
        errors.push(`Invalid source ${rl.source} for ${e.ingredientName}`);
      }
      if (seenSrc.has(rl.source)) {
        errors.push(`Duplicate source ${rl.source} on ${e.ingredientName}`);
      }
      seenSrc.add(rl.source);
      const actualSrc = regMap.get(rl.regionalNutritionId);
      if (!actualSrc) {
        errors.push(`Missing regionalNutritionId ${rl.regionalNutritionId} for ${e.ingredientName}`);
      } else if (actualSrc !== rl.source) {
        errors.push(`Source mismatch for ${rl.regionalNutritionId}: expected ${rl.source}, got ${actualSrc}`);
      }
    }
  }

  if (errors.length > 0) {
    console.error("Validation errors:", errors);
    process.exit(1);
  }

  const now = new Date();
  let usdaUpdated = 0;
  let regionalUpserted = 0;

  for (const e of entries) {
    if (typeof e.usdaFdcId === "number") {
      await db
        .update(ingredients)
        .set({ fdcId: e.usdaFdcId, updatedAt: now })
        .where(eq(ingredients.id, e.ingredientId));
      usdaUpdated++;
    }
    for (const rl of e.regionalLinks ?? []) {
      await db
        .insert(ingredientNutritionLinks)
        .values({
          ingredientId: e.ingredientId,
          regionalNutritionId: rl.regionalNutritionId,
          source: rl.source,
          confidence: 1.0,
          method: "manual",
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [ingredientNutritionLinks.ingredientId, ingredientNutritionLinks.source],
          set: {
            regionalNutritionId: rl.regionalNutritionId,
            confidence: 1.0,
            method: "manual",
            updatedAt: now,
          },
        });
      regionalUpserted++;
    }
  }

  // Recompute supermarket & overall nutrition coverage
  const [stats] = await db.execute(sql`
    WITH reg AS (
      SELECT DISTINCT ingredient_id FROM foodrepo.ingredient_nutrition_links
    ),
    mapped_prods AS (
      SELECT ing_id AS ingredient_id, COUNT(*)::int AS prod_count
      FROM foodrepo.mappings, unnest(matched_ingredients) AS ing_id
      GROUP BY ing_id
    )
    SELECT
      COUNT(*)::int AS total_ingredients,
      COUNT(*) FILTER (WHERE i.fdc_id IS NOT NULL OR r.ingredient_id IS NOT NULL)::int AS has_nutrition,
      COUNT(*) FILTER (WHERE mp.prod_count > 0)::int AS has_products,
      COUNT(*) FILTER (WHERE mp.prod_count > 0 AND (i.fdc_id IS NOT NULL OR r.ingredient_id IS NOT NULL))::int AS supermarket_with_nutrition,
      COUNT(*) FILTER (WHERE mp.prod_count > 0 AND i.fdc_id IS NULL AND r.ingredient_id IS NULL)::int AS supermarket_missing_nutrition,
      SUM(CASE WHEN mp.prod_count > 0 AND (i.fdc_id IS NOT NULL OR r.ingredient_id IS NOT NULL) THEN mp.prod_count ELSE 0 END)::int AS skus_with_nutrition,
      SUM(COALESCE(mp.prod_count, 0))::int AS total_mapped_skus
    FROM foodrepo.ingredients i
    LEFT JOIN reg r ON r.ingredient_id = i.id
    LEFT JOIN mapped_prods mp ON mp.ingredient_id = i.id
  `);

  console.log(`\n[DONE] Applied ${entries.length} curated high-SKU ingredients (${usdaUpdated} USDA links + ${regionalUpserted} regional links, 0 errors).`);
  console.log("UPDATED COVERAGE STATS:", stats);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
